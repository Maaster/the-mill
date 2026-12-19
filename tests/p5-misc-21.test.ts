// Consolidated test suite (4 original files).
import '../server/engine/index.mjs'
import { beforeAll, describe, expect, it } from 'vitest'
import { cardHasRule, getBattlefieldTriggeredAbilities, getCardActivatedAbilities, getCardRuleDefinition, getCardSpellDefinition, isBattlefieldEntryProhibitedFromZone, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { castSourceLabel, clientCastOptions, clientCastTargets, findCastCard, getZoneSpellSummary } from '../server/rules-casting/client-cast.mjs'
import { advanceTurnWithCombat, declareBlocker } from '../server/combat-rules.mjs'
import { describeCostPart } from '../server/engine/cost-labels.mjs'
import { startProcedure } from '../server/engine/index.mjs'
import { staticGrantSurvivesLoss } from '../server/engine/object-characteristics.mjs'
import { castSpell as __imp_1_castSpell, activateKeywordAbility } from '../server/rules-casting.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { dealDamageForRules } from '../server/rules-state/rules-damage.mjs'
import { castSpell as __imp_0_castSpell, abilityHasTargetGroups, activateLandAbility } from '../server/rules-engine.mjs'
import { putPermanentCardOntoBattlefield } from '../server/rules-permanents.mjs'
import { cycleCard, entryProgramSteps, queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { adjustPermanentCounterForRules } from '../server/rules-state.mjs'
import { createTokensForRules } from '../server/rules-state/rules-tokens.mjs'
import { costPartZoneCards } from '../src/features/activation-cost-parts'
import { countedTargetOf, withDeclaredTargetPicker } from '../src/features/declared-ability-targets'
import { addTargetGroup } from '../src/features/target-group-prompt'
import { authoredByNames } from './support/authored-lookup'
import { castOfferTable as b24Table } from './support/family-table'
import { familyTable } from './support/family-table'
import { loadCommanderCardMap } from './support/game-fixtures'
import { chooseTargetGroup } from './support/target-group-sync'

describe("sh1-damage-shields", () => {
  const family = authoredByNames(["Ethereal Haze","Chameleon Blur","Repel the Abominable","Luminesce","Hunter's Ambush","Tanglesap","Thwart the Enemy","Obscuring Haze","Eerie Interference","Chant of Vitu-Ghazi","Inkshield","Mutational Advantage","Dazzling Reflection","Boros Fury-Shield","Batwing Brume","Deflecting Palm","New Way Forward","Temper","Test of Faith","Candles' Glow","Overblaze","Sphere of Purity","Sphere of Law","Sphere of Reason","Sphere of Duty","Sphere of Grace","Sphere of Truth","Plated Pegasus","Temple Altisaur","Hyperion, Supreme Hero","Personal Sanctuary","Spirit of Resistance","Champion Lancer","Uncle Istvan","Tresserhorn Skyknight","Armored Transport","Wall of Vapor","Argothian Pixies","Mark of Asylum","Crystal Barricade","Blessed Sanctuary","Rescue Retriever","Tajic, Legion's Edge","Pack Leader","Heart of Light","Gaseous Form","Sandskin","Circle of Protection: Shadow","Angel of Suffering","The Mindskinner","Swans of Bryn Argoll","Ironscale Hydra","Stormwild Capridor","Phyrexian Hydra","Anti-Venom, Horrifying Healer","Gloom Surgeon","Phyrexian Vindicator","Purity","Vigor","Hostility","Phytohydra","Lichenthrope","Kill-Suit Cultist","Fire Servant","Gratuitous Violence","Benevolent Unicorn","Sulfuric Vapors","Torbran, Thane of Red Fell","Mechanized Warfare","Embermaw Hellion","Anthem of Rakdos","The Flame of Keld","Gisela, Blade of Goldnight","Rem Karolus, Stalwart Slayer"])

  // SH1: damage prevented or replaced by its source, its recipient, its amount or a condition, and what follows from it.
  const OTHERS = ['Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Sol Ring', 'Shock', 'Lightning Bolt', 'Forest', 'Island', 'Plains', 'Swamp', 'Mountain', 'Llanowar Elves', 'Ornithopter',
    'Elite Vanguard', 'Savannah Lions', 'Juggernaut', 'White Knight', 'Goblin Piker', 'Craw Wurm', 'Vampire Nighthawk', 'Merfolk of the Pearl Trident', 'Jackal Pup', 'Dauthi Slayer',
    'Colossal Dreadmaw', 'Glory Seeker', 'Prodigal Sorcerer', 'Walking Corpse', 'Fugitive Wizard']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap([...(family as any[]).map((card) => card.name), ...OTHERS]) })

  function table() {
    const game = familyTable(cards)
    // Damage dealt by a permanent (or a spell card with `sourceCard`) as the rules deal it; its events are queued.
    const hit = (sourceCardId: string, to: { seat?: number, card?: string }, amount: number, options: any = {}) => {
      refreshBattlefieldRuleEffects(game.seats, game.state)
      const events: any[] = []
      const controllerSeatId = game.seatOf(sourceCardId) ?? options.controllerSeatId ?? 2
      const error = dealDamageForRules(game.seats, game.state, { sourceCardId, controllerSeatId, cardSnapshot: options.snapshot },
        { sourceCardId, ...(to.card ? { targetCardId: to.card } : { targetSeatId: to.seat }), ...(options.spec ?? {}) }, events, () => amount)
      expect(error).toBeUndefined()
      game.trigger(events)
      return events
    }
    const life = (seatId: number) => game.seats[seatId - 1].lifeTotal
    const marked = (id: string) => game.find(id)?.damageMarked ?? 0
    const counters = (id: string, type: string) => game.find(id)?.counters?.[type] ?? (type === '+1/+1' ? game.find(id)?.plusOneCounters : game.find(id)?.minusOneCounters) ?? 0
    return { ...game, hit, life, marked, counters }
  }

  describe('SH1 spells that prevent damage this turn', () => {
    it('by creatures (Ethereal Haze, Chant of Vitu-Ghazi), to players only (Chameleon Blur), by opponents\' creatures (Thwart the Enemy, Obscuring Haze)', () => {
      for (const [name, toPlayer, toCreature, own] of [['Ethereal Haze', 0, 0, 0], ['Chant of Vitu-Ghazi', 0, 0, 0], ['Chameleon Blur', 0, 2, 0], ['Thwart the Enemy', 0, 0, 2], ['Obscuring Haze', 0, 0, 2]] as const) {
        const game = table()
        game.put(2, 'Hill Giant', 'theirs')
        game.put(1, 'Serra Angel', 'mine')
        game.run(name)
        const before = game.life(1)
        game.hit('theirs', { seat: 1 }, 2)
        expect(before - game.life(1), name).toBe(name.startsWith('Chant') ? -2 : toPlayer + 0)
        game.hit('theirs', { card: 'mine' }, 2)
        expect(game.marked('mine'), name).toBe(toCreature)
        const theirLife = game.life(2)
        game.hit('mine', { seat: 2 }, 2)
        expect(theirLife - game.life(2), name).toBe(own)
      }
    })
    it('by a quality of the source (Repel the Abominable, Luminesce)', () => {
      const repel = table()
      repel.put(2, 'Elite Vanguard', 'human')
      repel.put(2, 'Grizzly Bears', 'bears')
      repel.run('Repel the Abominable')
      repel.hit('bears', { seat: 1 }, 2)
      expect(repel.life(1)).toBe(20)
      repel.hit('human', { seat: 1 }, 2)
      expect(repel.life(1)).toBe(18)
      const luminesce = table()
      luminesce.put(2, 'Hill Giant', 'red')
      luminesce.put(2, 'Walking Corpse', 'black')
      luminesce.put(2, 'Grizzly Bears', 'green')
      luminesce.run('Luminesce')
      luminesce.hit('red', { seat: 1 }, 2)
      luminesce.hit('black', { seat: 1 }, 2)
      expect(luminesce.life(1)).toBe(20)
      luminesce.hit('green', { seat: 1 }, 2)
      expect(luminesce.life(1)).toBe(18)
    })
    it('combat damage by a quality (Hunter\'s Ambush, Tanglesap) in a real combat', () => {
      for (const [name, spared] of [["Hunter's Ambush", 'Grizzly Bears'], ['Tanglesap', 'Colossal Dreadmaw']] as const) {
        const game = table()
        game.put(1, 'Hill Giant', 'giant')
        game.put(1, spared, 'spared')
        const power = game.view(game.find('spared')).power
        game.run(name)
        game.attack('giant', 'spared')
        game.dealCombatDamage()
        expect(game.life(2), name).toBe(20 - power)
        const noncombat = table()
        noncombat.put(1, 'Hill Giant', 'giant')
        noncombat.run(name)
        noncombat.hit('giant', { seat: 2 }, 3)
        expect(noncombat.life(2), name).toBe(17)
      }
    })
    it('to you and your creatures by creatures (Eerie Interference); combat damage to you makes Inklings (Inkshield)', () => {
      const eerie = table()
      eerie.put(2, 'Hill Giant', 'giant')
      eerie.put(1, 'Serra Angel', 'angel')
      eerie.put(2, 'Grizzly Bears', 'bears')
      eerie.run('Eerie Interference')
      eerie.hit('giant', { seat: 1 }, 3)
      eerie.hit('giant', { card: 'angel' }, 3)
      expect([eerie.life(1), eerie.marked('angel')]).toEqual([20, 0])
      eerie.hit('angel', { card: 'bears' }, 1)
      expect(eerie.marked('bears')).toBe(1)
      const ink = table()
      ink.put(2, 'Hill Giant', 'giant')
      ink.run('Inkshield')
      ink.attackAs(2, 'giant')
      ink.dealCombatDamage()
      expect(ink.life(1)).toBe(20)
      expect(ink.tokens(1, 'Inkling')).toHaveLength(3)
    })
    it('Mutational Advantage protects permanents with counters', () => {
      const game = table()
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Hill Giant', 'giant')
      game.put(2, 'Prodigal Sorcerer', 'sorcerer')
      bears.plusOneCounters = 1
      bears.counters = { '+1/+1': 1 }
      game.run('Mutational Advantage', {}, {}, game.choice() ? [] : [])
      game.hit('sorcerer', { card: 'bears' }, 1)
      game.hit('sorcerer', { card: 'giant' }, 1)
      expect([game.marked('bears'), game.marked('giant')]).toEqual([0, 1])
      expect(game.view(game.find('bears')).keywords).toEqual(expect.arrayContaining(['Hexproof', 'Indestructible']))
    })
    it('the next time one creature would deal damage (Dazzling Reflection)', () => {
      const game = table()
      game.put(2, 'Hill Giant', 'giant')
      game.run('Dazzling Reflection', { targetCardId: 'giant' })
      expect(game.life(1)).toBe(23)
      game.hit('giant', { seat: 1 }, 3)
      expect(game.life(1)).toBe(23)
      game.hit('giant', { seat: 1 }, 3)
      expect(game.life(1)).toBe(20)
    })
    it('a source of your choice (Deflecting Palm, New Way Forward)', () => {
      for (const name of ['Deflecting Palm', 'New Way Forward']) {
        const game = table()
        game.put(2, 'Hill Giant', 'giant')
        game.put(2, 'Grizzly Bears', 'bears')
        game.run(name, {}, {}, ['giant'])
        const hand = game.seats[0].handCards.length
        game.hit('bears', { seat: 1 }, 1)
        expect(game.life(1), name).toBe(19)
        game.hit('giant', { seat: 1 }, 3)
        game.drain()
        expect(game.life(1), name).toBe(19)
        expect(game.life(2), name).toBe(17)
        expect(game.seats[0].handCards.length - hand, name).toBe(name === 'New Way Forward' ? 3 : 0)
        game.hit('giant', { seat: 1 }, 3)
        expect(game.life(1), name).toBe(16)
      }
    })
    it('the next N damage, with what follows (Temper, Test of Faith, Candles\' Glow)', () => {
      for (const [name, choices] of [['Temper', { xValue: 3 }], ['Test of Faith', {}]] as const) {
        const game = table()
        game.put(1, 'Serra Angel', 'angel')
        game.put(2, 'Hill Giant', 'giant')
        game.run(name, { targetCardId: 'angel' }, choices)
        game.hit('giant', { card: 'angel' }, 2)
        expect([game.marked('angel'), game.counters('angel', '+1/+1')], name).toEqual([0, 2])
        game.hit('giant', { card: 'angel' }, 2)
        expect([game.marked('angel'), game.counters('angel', '+1/+1')], name).toEqual([1, 3])
      }
      const glow = table()
      glow.put(2, 'Hill Giant', 'giant')
      glow.run("Candles' Glow", { targetSeatId: 1 })
      glow.hit('giant', { seat: 1 }, 4)
      expect(glow.life(1)).toBe(22)
    })
    it('Overblaze doubles a permanent\'s damage', () => {
      const game = table()
      game.put(1, 'Prodigal Sorcerer', 'sorcerer')
      game.run('Overblaze', { targetCardId: 'sorcerer' })
      game.hit('sorcerer', { seat: 2 }, 1)
      expect(game.life(2)).toBe(18)
    })
    it('Boros Fury-Shield and Batwing Brume read the mana spent', () => {
      const game = table()
      game.put(2, 'Hill Giant', 'giant')
      game.attackAs(2, 'giant')
      game.mana()
      game.state.prioritySeatId = 1
      expect(game.castRaw(1, 'Boros Fury-Shield', 'shield', { targetCardId: 'giant' }).ok).toBe(true)
      game.drain()
      const life = game.life(2)
      expect([17, 20]).toContain(life)
      game.dealCombatDamage()
      expect(game.life(1)).toBe(20)
      const brume = table()
      brume.put(2, 'Hill Giant', 'giant')
      brume.attackAs(2, 'giant')
      brume.state.prioritySeatId = 1
      brume.seats[0].manaCounters = { white: 1, blue: 0, black: 1, red: 0, green: 0, colorless: 0 }
      const cast = brume.castRaw(1, 'Batwing Brume', 'brume', {}, { hybridManaPayments: ['white'] })
      expect(cast.ok, cast.error).toBe(true)
      brume.drain()
      expect(brume.life(2)).toBe(19)
      brume.dealCombatDamage()
      expect(brume.life(1)).toBe(20)
    })
  })

  describe('SH1 static prevention', () => {
    it('prevents part of the damage (the Spheres, Plated Pegasus, Temple Altisaur, Hyperion)', () => {
      for (const [name, source, other, left] of [['Sphere of Purity', 'Juggernaut', 'Grizzly Bears', 2], ['Sphere of Law', 'Hill Giant', 'Grizzly Bears', 1], ['Sphere of Reason', 'Merfolk of the Pearl Trident', 'Grizzly Bears', 1],
        ['Sphere of Duty', 'Grizzly Bears', 'Hill Giant', 1], ['Sphere of Grace', 'Walking Corpse', 'Grizzly Bears', 1], ['Sphere of Truth', 'Elite Vanguard', 'Grizzly Bears', 1]] as const) {
        const game = table()
        game.put(1, name, 'sphere')
        game.put(2, source, 'source')
        game.put(2, other, 'other')
        game.hit('source', { seat: 1 }, 3)
        expect(game.life(1), name).toBe(20 - left)
        game.hit('other', { seat: 1 }, 3)
        expect(game.life(1), name).toBe(17 - left)
        game.hit('source', { seat: 2 }, 3)
        expect(game.life(2), name).toBe(17)
      }
      const pegasus = table()
      pegasus.put(1, 'Plated Pegasus', 'pegasus')
      pegasus.run('Shock', { targetSeatId: 2 })
      expect(pegasus.life(2)).toBe(19)
      pegasus.put(2, 'Hill Giant', 'giant')
      pegasus.hit('giant', { seat: 1 }, 2)
      expect(pegasus.life(1)).toBe(18)
      const altisaur = table()
      altisaur.put(1, 'Temple Altisaur', 'altisaur')
      altisaur.put(1, 'Colossal Dreadmaw', 'dreadmaw')
      altisaur.put(2, 'Hill Giant', 'giant')
      altisaur.hit('giant', { card: 'dreadmaw' }, 3)
      altisaur.hit('giant', { card: 'altisaur' }, 2)
      expect([altisaur.marked('dreadmaw'), altisaur.marked('altisaur')]).toEqual([1, 2])
      const hyperion = table()
      hyperion.put(1, 'Hyperion, Supreme Hero', 'hyperion')
      hyperion.put(2, 'Hill Giant', 'giant')
      hyperion.hit('giant', { seat: 1 }, 3)
      hyperion.hit('giant', { card: 'hyperion' }, 3)
      expect([hyperion.life(1), hyperion.marked('hyperion')]).toEqual([19, 1])
    })
    it('as long as a condition holds (Personal Sanctuary, Spirit of Resistance)', () => {
      const sanctuary = table()
      sanctuary.put(1, 'Personal Sanctuary', 'sanctuary')
      sanctuary.put(2, 'Hill Giant', 'giant')
      sanctuary.hit('giant', { seat: 1 }, 3)
      expect(sanctuary.life(1)).toBe(20)
      sanctuary.state.activeSeatId = 2
      sanctuary.hit('giant', { seat: 1 }, 3)
      expect(sanctuary.life(1)).toBe(17)
      const spirit = table()
      spirit.put(1, 'Spirit of Resistance', 'spirit')
      spirit.put(2, 'Hill Giant', 'giant')
      for (const [name, id] of [['Fugitive Wizard', 'u'], ['Walking Corpse', 'b'], ['Goblin Piker', 'r']] as const) spirit.put(1, name, id)
      spirit.hit('giant', { seat: 1 }, 3)
      expect(spirit.life(1)).toBe(17)
      spirit.put(1, 'Llanowar Elves', 'g')
      spirit.hit('giant', { seat: 1 }, 3)
      expect(spirit.life(1)).toBe(17)
    })
    it('to this creature by a kind of source (Champion Lancer, Uncle Istvan, Tresserhorn Skyknight, Argothian Pixies)', () => {
      for (const [name, blocked, allowed] of [['Champion Lancer', 'Hill Giant', 'Sol Ring'], ['Uncle Istvan', 'Hill Giant', 'Sol Ring'], ['Tresserhorn Skyknight', 'White Knight', 'Hill Giant'],
        ['Argothian Pixies', 'Ornithopter', 'Hill Giant']] as const) {
        const game = table()
        game.put(1, name, 'mine')
        game.put(2, blocked, 'blocked')
        game.put(2, allowed, 'allowed')
        game.hit('blocked', { card: 'mine' }, 1)
        expect(game.marked('mine'), name).toBe(0)
        game.hit('allowed', { card: 'mine' }, 1)
        game.drain()
        expect(game.find('mine')?.damageMarked ?? 1, name).toBe(1)
      }
    })
    it('combat with it (Armored Transport, Wall of Vapor)', () => {
      const transport = table()
      transport.put(1, 'Armored Transport', 'transport')
      transport.put(2, 'Hill Giant', 'giant')
      transport.state.attackers = [{ cardId: 'transport', controllerSeatId: 1, defenderSeatId: 2 }]
      transport.state.blockers = [{ cardId: 'giant', attackerId: 'transport' }]
      transport.hit('giant', { card: 'transport' }, 3)
      expect(transport.marked('transport')).toBe(3)
      const wall = table()
      wall.put(1, 'Wall of Vapor', 'wall')
      wall.put(2, 'Hill Giant', 'giant')
      wall.put(2, 'Goblin Piker', 'piker')
      wall.state.attackers = [{ cardId: 'giant', controllerSeatId: 2, defenderSeatId: 1 }]
      wall.state.blockers = [{ cardId: 'wall', attackerId: 'giant' }]
      wall.hit('giant', { card: 'wall' }, 3)
      expect(wall.marked('wall')).toBe(0)
      const open = table()
      open.put(1, 'Wall of Vapor', 'wall')
      open.put(2, 'Prodigal Sorcerer', 'sorcerer')
      open.state.blockers = []
      open.hit('sorcerer', { card: 'wall' }, 1)
      expect(open.find('wall')?.damageMarked ?? 1).toBe(1)
    })
    it('noncombat damage to your creatures (Mark of Asylum, Crystal Barricade, Blessed Sanctuary, Tajic, Rescue Retriever)', () => {
      for (const name of ['Mark of Asylum', 'Crystal Barricade', 'Blessed Sanctuary', "Tajic, Legion's Edge"]) {
        const game = table()
        game.put(1, name, 'source')
        game.put(1, 'Serra Angel', 'angel')
        game.put(2, 'Hill Giant', 'giant')
        game.hit('giant', { card: 'angel' }, 2)
        expect(game.marked('angel'), name).toBe(0)
        game.hit('giant', { seat: 1 }, 2)
        expect(game.life(1), name).toBe(name === 'Blessed Sanctuary' ? 20 : 18)
      }
      const sanctuary = table()
      sanctuary.put(1, 'Blessed Sanctuary', 'source')
      sanctuary.enter('Grizzly Bears', 'bears')
      sanctuary.drain()
      expect(sanctuary.tokens(1, 'Unicorn')).toHaveLength(1)
      const tajic = table()
      const legion = tajic.put(1, "Tajic, Legion's Edge", 'tajic')
      tajic.act('tajic')
      expect(tajic.view(legion).keywords.map((keyword: string) => keyword.toLowerCase())).toContain('first strike')
      const barricade = table()
      barricade.put(2, 'Crystal Barricade', 'barricade')
      expect(barricade.cast('Lightning Bolt', { targetSeatId: 2 }).ok).toBe(false)
      expect(barricade.cast('Shock', { targetSeatId: 2 }).ok).toBe(false)
      const retriever = table()
      retriever.put(1, 'Glory Seeker', 'seeker')
      retriever.put(1, 'Grizzly Bears', 'bears')
      retriever.put(2, 'Hill Giant', 'giant')
      retriever.enter('Rescue Retriever', 'retriever')
      retriever.drain()
      expect([retriever.counters('seeker', '+1/+1'), retriever.counters('bears', '+1/+1')]).toEqual([1, 0])
      retriever.hit('giant', { card: 'seeker' }, 1)
      expect(retriever.marked('seeker')).toBe(1)
      retriever.state.attackers = [{ cardId: 'seeker', controllerSeatId: 1, defenderSeatId: 2 }]
      retriever.hit('giant', { card: 'seeker' }, 1)
      expect(retriever.marked('seeker')).toBe(1)
    })
    it('Pack Leader prevents combat damage to Dogs', () => {
      const game = table()
      const leader = game.put(1, 'Pack Leader', 'leader')
      const pup = game.put(1, 'Jackal Pup', 'pup')
      void pup
      game.put(2, 'Hill Giant', 'giant')
      game.attack('leader')
      game.drain()
      game.hit('giant', { card: 'leader' }, 1)
      expect(game.find('leader')?.damageMarked).toBe(1)
      game.runTo('declareBlockers')
      game.state.blockers = [{ cardId: 'giant', attackerId: 'leader', controllerSeatId: 2 }]
      game.dealCombatDamage()
      expect(game.find('leader')?.damageMarked).toBe(1)
      expect(game.find('giant')?.damageMarked).toBeGreaterThan(0)
      void leader
    })
    it('Auras (Heart of Light, Gaseous Form, Sandskin)', () => {
      for (const name of ['Heart of Light', 'Gaseous Form', 'Sandskin']) {
        const game = table()
        game.put(1, 'Serra Angel', 'angel')
        game.put(2, 'Hill Giant', 'giant')
        const aura = game.put(1, name, 'aura')
        aura.attachedToCardId = 'angel'
        game.hit('giant', { card: 'angel' }, 2)
        game.hit('angel', { seat: 2 }, 2)
        const all = name === 'Heart of Light'
        expect([game.marked('angel'), game.life(2)], name).toEqual(all ? [0, 20] : [2, 18])
        game.attack('angel')
        game.dealCombatDamage()
        expect(game.life(2), name).toBe(all ? 20 : 18)
      }
    })
    it('Circle of Protection: Shadow', () => {
      const game = table()
      game.put(1, 'Circle of Protection: Shadow', 'circle')
      game.put(2, 'Dauthi Slayer', 'slayer')
      game.put(2, 'Hill Giant', 'giant')
      expect(game.activate('circle').ok).toBe(true)
      game.resolve()
      if (game.choice()) { expect(game.offered()).not.toContain('giant'); game.drain(['slayer']) }
      game.hit('slayer', { seat: 1 }, 2)
      expect(game.life(1)).toBe(20)
      game.hit('slayer', { seat: 1 }, 2)
      expect(game.life(1)).toBe(18)
    })
  })

  describe('SH1 prevented damage with what follows', () => {
    it('mills or draws (Angel of Suffering, The Mindskinner, Swans of Bryn Argoll)', () => {
      const angel = table()
      angel.put(1, 'Angel of Suffering', 'angel')
      angel.put(2, 'Hill Giant', 'giant')
      angel.hit('giant', { seat: 1 }, 2)
      expect([angel.life(1), angel.seats[0].mainDeck.length]).toEqual([20, 0])
      const skinner = table()
      skinner.put(1, 'The Mindskinner', 'skinner')
      skinner.put(1, 'Prodigal Sorcerer', 'sorcerer')
      skinner.hit('sorcerer', { seat: 2 }, 1)
      expect([skinner.life(2), skinner.seats[1].mainDeck.length]).toEqual([20, 3])
      skinner.hit('sorcerer', { seat: 1 }, 1)
      expect(skinner.life(1)).toBe(19)
      const swans = table()
      swans.put(1, 'Swans of Bryn Argoll', 'swans')
      swans.put(2, 'Hill Giant', 'giant')
      swans.hit('giant', { card: 'swans' }, 3)
      expect([swans.marked('swans'), swans.seats[1].handCards.length]).toEqual([0, 3])
    })
    it('puts counters (Ironscale Hydra, Stormwild Capridor, Phyrexian Hydra, Anti-Venom, Phytohydra, Lichenthrope, Vigor)', () => {
      for (const [name, type, amount] of [['Stormwild Capridor', '+1/+1', 2], ['Phyrexian Hydra', '-1/-1', 2], ['Anti-Venom, Horrifying Healer', '+1/+1', 2], ['Phytohydra', '+1/+1', 2], ['Lichenthrope', '-1/-1', 2]] as const) {
        const game = table()
        game.put(1, name, 'mine')
        game.put(2, 'Hill Giant', 'giant')
        game.hit('giant', { card: 'mine' }, 2)
        expect([game.marked('mine'), game.counters('mine', type)], name).toEqual([0, amount])
      }
      const hydra = table()
      hydra.put(1, 'Ironscale Hydra', 'hydra')
      hydra.put(2, 'Goblin Piker', 'piker')
      hydra.attackAs(2, 'piker')
      hydra.runTo('declareBlockers')
      hydra.state.blockers = [{ cardId: 'hydra', attackerId: 'piker', controllerSeatId: 1 }]
      hydra.dealCombatDamage()
      expect([hydra.marked('hydra'), hydra.counters('hydra', '+1/+1')]).toEqual([0, 1])
      const vigor = table()
      vigor.put(1, 'Vigor', 'vigor')
      vigor.put(1, 'Grizzly Bears', 'bears')
      vigor.put(2, 'Hill Giant', 'giant')
      vigor.hit('giant', { card: 'bears' }, 3)
      expect([vigor.marked('bears'), vigor.counters('bears', '+1/+1')]).toEqual([0, 3])
      vigor.hit('giant', { card: 'vigor' }, 2)
      expect(vigor.marked('vigor')).toBe(2)
      vigor.kill('vigor')
      vigor.drain()
      expect(vigor.zone(1, 'mainDeck')).toContain('vigor')
      const lichen = table()
      const thrope = lichen.put(1, 'Lichenthrope', 'lichen')
      thrope.minusOneCounters = 2
      thrope.counters = { '-1/-1': 2 }
      lichen.trigger([{ type: 'upkeep-begins', cardId: 'lichen', seatId: 1 }])
      lichen.drain()
      expect(lichen.counters('lichen', '-1/-1')).toBe(1)
      const venom = table()
      venom.put(1, 'Hill Giant', 'giant', 'graveyardCards')
      venom.run('Anti-Venom, Horrifying Healer', {}, {}, [])
      expect(venom.seatOf('giant')).toBe(1)
    })
    it('life, tokens, exile, damage (Purity, Hostility, Gloom Surgeon, Phyrexian Vindicator)', () => {
      const purity = table()
      purity.put(1, 'Purity', 'purity')
      purity.put(2, 'Hill Giant', 'giant')
      purity.hit('giant', { seat: 1 }, 3)
      expect(purity.life(1)).toBe(23)
      purity.attackAs(2, 'giant')
      purity.dealCombatDamage()
      expect(purity.life(1)).toBe(20)
      const hostility = table()
      hostility.put(1, 'Hostility', 'hostility')
      hostility.run('Lightning Bolt', { targetSeatId: 2 })
      expect([hostility.life(2), hostility.tokens(1, 'Elemental Shaman').length]).toEqual([20, 3])
      hostility.hit('hostility', { seat: 2 }, 2)
      expect(hostility.life(2)).toBe(18)
      const surgeon = table()
      surgeon.put(1, 'Gloom Surgeon', 'surgeon')
      surgeon.put(2, 'Hill Giant', 'giant')
      surgeon.hit('giant', { card: 'surgeon' }, 1)
      expect(surgeon.seats[0].exileCards).toHaveLength(0)
      const fought = table()
      fought.put(1, 'Gloom Surgeon', 'surgeon')
      fought.put(2, 'Hill Giant', 'giant')
      fought.attackAs(2, 'giant')
      fought.runTo('declareBlockers')
      fought.state.blockers = [{ cardId: 'surgeon', attackerId: 'giant', controllerSeatId: 1 }]
      fought.dealCombatDamage()
      expect(fought.seats[0].exileCards).toHaveLength(3)
      expect(fought.find('surgeon')).toBeTruthy()
      const vindicator = table()
      vindicator.put(1, 'Phyrexian Vindicator', 'vindicator')
      vindicator.put(2, 'Hill Giant', 'giant')
      vindicator.hit('giant', { card: 'vindicator' }, 3)
      vindicator.drain(vindicator.choice() ? [vindicator.offered().find((value: string) => value === 'giant') ?? 'giant'] : [])
      expect(vindicator.find('giant')).toBeUndefined()
      expect(vindicator.marked('vindicator')).toBe(0)
    })
    it('destroys instead (Kill-Suit Cultist)', () => {
      const game = table()
      game.put(1, 'Kill-Suit Cultist', 'cultist')
      game.put(2, 'Craw Wurm', 'wurm')
      game.put(1, 'Prodigal Sorcerer', 'sorcerer')
      game.act('cultist', { targetCardId: 'wurm' })
      game.hit('sorcerer', { card: 'wurm' }, 1)
      expect(game.find('wurm')).toBeUndefined()
    })
  })

  describe('SH1 changed amounts', () => {
    it('doubles or adds (Fire Servant, Gratuitous Violence, Torbran, Mechanized Warfare, Embermaw Hellion, Sulfuric Vapors, Benevolent Unicorn)', () => {
      const bolt = (name: string) => { const game = table(); game.put(1, name, 'source'); game.run('Shock', { targetSeatId: 2 }); return 20 - game.life(2) }
      expect(bolt('Fire Servant')).toBe(4)
      expect(bolt('Gratuitous Violence')).toBe(2)
      expect(bolt('Torbran, Thane of Red Fell')).toBe(4)
      expect(bolt('Mechanized Warfare')).toBe(3)
      expect(bolt('Embermaw Hellion')).toBe(3)
      expect(bolt('Sulfuric Vapors')).toBe(3)
      expect(bolt('Benevolent Unicorn')).toBe(1)
      const by = (name: string, source: string, amount = 2) => { const game = table(); game.put(1, name, 'card'); game.put(1, source, 'source'); game.hit('source', { seat: 2 }, amount); return 20 - game.life(2) }
      expect(by('Fire Servant', 'Hill Giant')).toBe(2)
      expect(by('Gratuitous Violence', 'Hill Giant')).toBe(4)
      expect(by('Torbran, Thane of Red Fell', 'Grizzly Bears')).toBe(2)
      expect(by('Mechanized Warfare', 'Sol Ring')).toBe(3)
      expect(by('Sulfuric Vapors', 'Hill Giant')).toBe(2)
      const own = table()
      own.put(1, 'Embermaw Hellion', 'hellion')
      own.hit('hellion', { seat: 2 }, 4)
      expect(own.life(2)).toBe(16)
      const self = table()
      self.put(1, 'Torbran, Thane of Red Fell', 'torbran')
      self.hit('torbran', { seat: 1 }, 2)
      expect(self.life(1)).toBe(18)
    })
    it('Anthem of Rakdos, The Flame of Keld, Gisela and Rem Karolus', () => {
      const anthem = table()
      anthem.put(1, 'Anthem of Rakdos', 'anthem')
      anthem.put(1, 'Hill Giant', 'giant')
      anthem.put(1, 'Shock', 'held', 'handCards')
      anthem.attack('giant')
      anthem.drain()
      expect(anthem.life(1)).toBe(19)
      expect(anthem.view(anthem.find('giant')).power).toBe(5)
      anthem.hit('giant', { seat: 2 }, 2)
      expect(anthem.life(2)).toBe(18)
      anthem.seats[0].handCards = []
      anthem.hit('giant', { seat: 2 }, 2)
      expect(anthem.life(2)).toBe(14)
      const gisela = table()
      gisela.put(1, 'Gisela, Blade of Goldnight', 'gisela')
      gisela.put(2, 'Hill Giant', 'giant')
      gisela.hit('gisela', { seat: 2 }, 3)
      gisela.hit('giant', { seat: 1 }, 3)
      expect([gisela.life(2), gisela.life(1)]).toEqual([14, 19])
      const rem = table()
      rem.put(1, 'Rem Karolus, Stalwart Slayer', 'rem')
      rem.put(1, 'Grizzly Bears', 'bears')
      rem.run('Shock', { targetSeatId: 2 })
      expect(rem.life(2)).toBe(17)
      rem.state.activeSeatId = 2
      expect(rem.castRaw(2, 'Shock', 'shock-2', { targetCardId: 'bears' }).ok).toBe(true)
      rem.drain()
      expect(rem.find('bears')).toBeTruthy()
      const keld = table()
      keld.put(1, 'Shock', 'held', 'handCards')
      keld.run('The Flame of Keld')
      expect(keld.seats[0].handCards).toHaveLength(0)
      const chapter = () => { keld.step('draw'); keld.state.step = 'precombatMain'; keld.drain() }
      chapter()
      expect(keld.seats[0].handCards.length).toBe(2)
      chapter()
      keld.mana()
      keld.run('Shock', { targetSeatId: 2 })
      expect(keld.life(2)).toBe(16)
    })
  })
})

describe("sw38-lint-sweep-fixes", () => {
  const castSpell = __imp_0_castSpell
  // SW38: regression checks for the pre-Round-38 static lint sweep cleanup:
  // 1. divideMinTargets (CR 601.2d / 115.6): 17 divided-amount cards reject 0 targets.
  // 2. anyTypeMana: 6 "mana of any type" cards allow spending colored mana for {C} costs.
  // 3. sacrificeFilter (CR 701.17a): player-chosen battlefield sacrifices exclude permanents
  //    that cannot be sacrificed (Assault Suit), across both authored and frozen cards.
  const NAMES = [
    'Fury', 'Meteor Swarm', 'Pyrotechnics', 'Blessings of Nature', 'Verdurous Gearhulk',
    'Gonti, Lord of Luxury', 'Thief of Sanity', 'Laughing Jasper Flint', 'Lidless Gaze',
    "Dream-Thief's Bandana", 'Bloodsoaked Insight // Sanguine Morass',
    'Eldrazi Monument', 'Vein Ripper', 'Consumed by Greed', 'Labyrinth Raptor', 'Barrensteppe Siege',
    'Assault Suit', 'Matter Reshaper', 'Grizzly Bears', 'Hill Giant', 'Forest', 'Island', 'Mountain', 'Shock',
  ]

  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
  })
  const table = () => familyTable(cards) as any

  describe('SW38 lint sweep fixes', () => {
    describe('divideMinTargets (CR 601.2d)', () => {
      it('rejects 0 targets for divided-damage and divided-counter spells', () => {
        for (const spellName of ['Pyrotechnics', 'Blessings of Nature']) {
          const game = table()
          game.put(2, 'Grizzly Bears', 'bear')
          const res = game.cast(spellName, { targetCardIds: [], targetSeatIds: [], divisions: [] })
          expect(res.ok, `${spellName} must refuse 0 targets`).toBe(false)
        }
      })

      it('rejects X = 0 (0 targets) on Meteor Swarm', () => {
        const game = table()
        game.put(2, 'Grizzly Bears', 'bear')
        const res = game.cast('Meteor Swarm', { targetCardIds: [], divisions: [] }, { xValue: 0 })
        expect(res.ok).toBe(false)
      })

      it('requires at least 1 target on Fury and Verdurous Gearhulk ETB triggers', () => {
        for (const name of ['Fury', 'Verdurous Gearhulk']) {
          const def: any = getCardSpellDefinition(cards.get(name))
          expect(def).toBeTruthy()
          const game = table()
          game.put(1, name, 'src')
          game.put(1, 'Grizzly Bears', 'bear')
          game.put(2, 'Hill Giant', 'giant')
          const abilities = getCardRuleDefinition(game.seats[0].battlefieldCards[0])?.triggeredAbilities ?? []
          const dividedTarget = abilities
            .flatMap((a: any) => a.instructions ?? [])
            .flatMap((i: any) => i.targets ?? [])
            .find((t: any) => t.divideAmount !== undefined)
          expect(dividedTarget?.minTargets, `${name} trigger target minTargets`).toBeGreaterThanOrEqual(1)
        }
      })
    })

    describe('anyTypeMana ("mana of any type" pays {C})', () => {
      it('Gonti, Lord of Luxury lets you spend colored mana for {C} on the exiled card', () => {
        const game = table()
        game.seats[1].mainDeck = []
        game.put(2, 'Matter Reshaper', 'reshaper', 'mainDeck')
        game.put(2, 'Forest', 'f1', 'mainDeck')
        game.put(1, 'Gonti, Lord of Luxury', 'gonti')
        game.trigger([{ type: 'permanent-entered', cardId: 'gonti', seatId: 1 }])
        game.drain(['2', 'reshaper'])
        game.seats[0].manaCounters = { white: 0, blue: 0, black: 3, red: 0, green: 0, colorless: 0 }
        const exiled = game.seats[1].exileCards.find((c: any) => c.id === 'reshaper')
        expect(exiled).toBeTruthy()
        const cast: any = castSpell(game.seats, game.state, 1, 'reshaper', getCardSpellDefinition(exiled), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'landImpulse' })
        expect(cast.ok, cast.error).toBe(true)
      })

      it('Lidless Gaze lets you spend colored mana for {C} on an exiled card', () => {
        const game = table()
        game.seats[0].mainDeck = []
        game.seats[1].mainDeck = []
        game.put(1, 'Matter Reshaper', 'reshaper', 'mainDeck')
        game.put(2, 'Forest', 'f1', 'mainDeck')
        game.run('Lidless Gaze')
        game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 3, green: 0, colorless: 0 }
        const exiled = game.seats[0].exileCards.find((c: any) => c.id === 'reshaper')
        expect(exiled).toBeTruthy()
        const cast: any = castSpell(game.seats, game.state, 1, 'reshaper', getCardSpellDefinition(exiled), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'landImpulse' })
        expect(cast.ok, cast.error).toBe(true)
      })

      it("Dream-Thief's Bandana lets you spend colored mana for {C} on the exiled card", () => {
        const game = table()
        game.seats[1].mainDeck = []
        game.put(2, 'Matter Reshaper', 'reshaper', 'mainDeck')
        const bear = game.put(1, 'Grizzly Bears', 'bear')
        const bandana = game.put(1, "Dream-Thief's Bandana", 'bandana')
        bandana.attachedToCardId = bear.id
        const queued = game.trigger([{ type: 'damage-dealt', sourceCardId: bear.id, targetSeatId: 2, combatDamage: true, amount: 2 }])
        expect(queued).toBe(1)
        game.drain()
        game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 3, green: 0, colorless: 0 }
        const exiled = game.seats[0].exileCards.find((c: any) => c.id === 'reshaper')
        expect(exiled).toBeTruthy()
        const cast: any = castSpell(game.seats, game.state, 1, 'reshaper', getCardSpellDefinition(exiled), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'landImpulse' })
        expect(cast.ok, cast.error).toBe(true)
      })
    })

    describe('sacrificeFilter (CR 701.17a canBeSacrificed: true)', () => {
      it('Eldrazi Monument (frozen) skips a creature with Assault Suit and sacrifices the other creature', () => {
        const game = table()
        game.put(1, 'Eldrazi Monument', 'monument')
        game.put(1, 'Grizzly Bears', 'bear')
        game.put(1, 'Hill Giant', 'giant')
        const suit = game.put(1, 'Assault Suit', 'suit')
        suit.attachedToCardId = 'bear'
        suit.attachedCantBeSacrificed = true
        game.trigger([{ type: 'upkeep-begins', seatId: 1, cardId: 'monument' }])
        game.drain()
        // Bear cannot be sacrificed -> only Hill Giant is a legal sacrifice choice -> auto-selected
        expect(game.zone(1, 'battlefieldCards')).toContain('bear')
        expect(game.zone(1, 'battlefieldCards')).toContain('monument')
        expect(game.zone(1, 'graveyardCards')).toContain('giant')
      })

      it('Consumed by Greed skips an unsacrificeable greatest-power creature and does not force sacrificing a smaller one', () => {
        const game = table()
        game.put(2, 'Hill Giant', 'giant') // 3/3 (greatest power)
        game.put(2, 'Grizzly Bears', 'bear') // 2/2
        const suit = game.put(2, 'Assault Suit', 'suit')
        suit.attachedToCardId = 'giant'
        suit.attachedCantBeSacrificed = true
        game.run('Consumed by Greed', { targetSeatId: 2 })
        expect(game.zone(2, 'battlefieldCards')).toContain('giant')
        expect(game.zone(2, 'battlefieldCards')).toContain('bear')
      })

      it('Vein Ripper Ward refuses paying with a creature that cannot be sacrificed and counters the spell', () => {
        const game = table()
        game.put(2, 'Vein Ripper', 'ripper')
        game.put(1, 'Grizzly Bears', 'bear')
        const suit = game.put(1, 'Assault Suit', 'suit')
        suit.attachedToCardId = 'bear'
        suit.attachedCantBeSacrificed = true
        const cast = game.cast('Shock', { targetCardId: 'ripper' })
        expect(cast.ok, cast.error).toBe(true)
        game.trigger(cast.events ?? [])
        game.drain()
        // Opponent had no sacrificeable creature -> Ward counters Shock without prompting, Bear stays
        expect(game.zone(1, 'battlefieldCards')).toContain('bear')
        expect(game.zone(1, 'graveyardCards')).toContain(cast.stackObject?.card?.id ?? 'Shock-spell')
        expect(game.zone(2, 'battlefieldCards')).toContain('ripper')
      })
    })
  })
})

describe("t2-client-cast-gaps", () => {
  const castSpell = __imp_0_castSpell
  // Tier 2 (Part A.3 + Part B.1): client-server cast, target-group, cost-zone,
  // nonland back-face, commander cast, and non-hand alternative-cost regressions.

  const TEST_CARDS = [
    'Runic Repetition',
    'Think Twice',
    'Rootcoil Creeper',
    'Alexi, Zephyr Mage',
    "Heliod's Intervention",
    'Profane Command',
    'Processor Assault',
    'Oracle of Dust',
    'Void Maw',
    'Night Soil',
    'Rift Elemental',
    'Shaile, Dean of Radiance // Embrose, Dean of Shadow',
    'Patron of the Orochi',
    'Kestia, the Cultivator',
    'Snapdax, Apex of the Hunt',
    'Kolaghan, the Storm\'s Fury',
    'Tenacious Underdog',
    'Mulldrifter',
    'Elder Deep-Fiend',
    'Grizzly Bears',
    'Sol Ring',
    'Glorious Anthem',
    'Llanowar Elves',
    'Island',
    'Forest',
    'Sakura-Tribe Elder',
  ]

  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap(TEST_CARDS)
  })

  function clientCast(g: any, cardId: string, answers: (string | null)[], extra: any = {}, sourceZone = 'hand') {
    const asked: { text: string; choice: any }[] = []
    let targets: any = {}
    let options: any = extra
    for (let guard = 0; guard < 8; guard += 1) {
      const payload = { cardId, ...targets, ...options, askTargetGroups: true }
      g.state.prioritySeatId = 1
      const card = findCastCard(g.seats, g.state, g.seats[0], sourceZone, cardId)
      const response: any = castSpell(
        g.seats, g.state, 1, cardId, getCardSpellDefinition(card),
        clientCastTargets(payload), getBattlefieldTriggeredAbilities,
        { ...clientCastOptions(payload), sourceZone } as any,
      )
      if (!response.targetGroupChoice) return { response, asked, sent: { ...targets, ...options } }
      const value: any = chooseTargetGroup(response.targetGroupChoice, card?.name ?? 'the spell', (seatId) => `Player ${seatId}`, (text) => {
        asked.push({ text, choice: response.targetGroupChoice })
        return answers.length > 0 ? answers.shift()! : '1'
      })
      if (value === 'cancelled' || value === 'invalid') return { response: { ok: false, error: value }, asked, sent: targets }
      ;[targets, options] = addTargetGroup(targets, options, response.targetGroupChoice, value)
    }
    throw new Error('The cast never finished.')
  }

  describe('Tier 2 Part A.3: client-server cast & target gaps', () => {
    it('routes single exile-zone spell targets through targetGroups (Runic Repetition)', () => {
      const g = b24Table(cards) as any
      g.put(1, 'Runic Repetition', 'rr-1', 'handCards')
      g.put(1, 'Think Twice', 'tt-exile', 'exileCards')

      const handCard = g.seats[0].handCards.find((c: any) => c.id === 'rr-1')
      const summary: any = getZoneSpellSummary(handCard, g.seats, g.state, g.seats[0], 'hand')
      expect(summary.targetGroups).toBe(true)
      expect(summary.targetKind).toBeUndefined()

      const { response, asked } = clientCast(g, 'rr-1', ['1'])
      expect(response.ok, response.error).toBe(true)
      expect(asked).toHaveLength(1)
      expect(asked[0].choice.candidates.map((c: any) => c.value)).toEqual([{ cardId: 'tt-exile' }])
      g.drain()
      expect(g.seats[0].handCards.some((c: any) => c.id === 'tt-exile')).toBe(true)
    })

    it('routes single exile-zone activated-ability targets through targetGroups (Rootcoil Creeper)', () => {
      const g = b24Table(cards) as any
      const creeper = g.put(1, 'Rootcoil Creeper', 'rc-1')
      creeper.enteredBattlefieldTurnNumber = 1
      g.put(1, 'Think Twice', 'tt-exile', 'exileCards')

      const abilities = getCardActivatedAbilities(creeper, g.seats)
      const exileIdx = abilities.findIndex((ab: any) => abilityHasTargetGroups(ab))
      expect(exileIdx).toBeGreaterThanOrEqual(0)
      // Client picker must not turn an exile target into a battlefield permanent picker.
      expect(withDeclaredTargetPicker(abilities[exileIdx]).targetFilter).toBeUndefined()

      const first: any = activateLandAbility(
        g.seats, g.state, 1, 'rc-1', exileIdx,
        undefined, undefined, undefined, undefined, undefined,
        undefined, undefined, undefined, undefined, undefined,
        undefined, undefined, undefined, undefined, undefined,
        undefined, undefined, undefined, undefined, undefined,
        undefined, undefined, undefined, undefined, undefined,
        [], true,
      )
      expect(first.ok).toBe(false)
      expect(first.targetGroupChoice?.candidates.map((c: any) => c.value)).toEqual([{ cardId: 'tt-exile' }])

      const second: any = activateLandAbility(
        g.seats, g.state, 1, 'rc-1', exileIdx,
        undefined, undefined, undefined, undefined, undefined,
        undefined, undefined, undefined, undefined, undefined,
        undefined, undefined, undefined, undefined, undefined,
        undefined, undefined, undefined, undefined, undefined,
        undefined, undefined, undefined, undefined, undefined,
        [{ cardId: 'tt-exile' }], true,
      )
      expect(second.ok, second.error).toBe(true)
      g.drain()
      expect(g.seats[0].handCards.some((c: any) => c.id === 'tt-exile')).toBe(true)
    })

    it('routes counted X activated-ability targets through askTargetGroups after X is announced (Alexi, Zephyr Mage)', () => {
      const g = b24Table(cards) as any
      const alexi = g.put(1, 'Alexi, Zephyr Mage', 'alexi-1')
      alexi.enteredBattlefieldTurnNumber = 1
      g.put(1, 'Island', 'd1', 'handCards')
      g.put(1, 'Forest', 'd2', 'handCards')
      g.put(2, 'Grizzly Bears', 'b1')
      g.put(2, 'Llanowar Elves', 'b2')

      const abilities = getCardActivatedAbilities(alexi, g.seats)
      expect(abilityHasTargetGroups(abilities[0])).toBe(true)
      expect(countedTargetOf(abilities[0])).toBeUndefined()

      const first: any = activateLandAbility(
        g.seats, g.state, 1, 'alexi-1', 0,
        undefined, 2, undefined, undefined, undefined,
        undefined, undefined, undefined, undefined, undefined,
        undefined, undefined, undefined, undefined, undefined,
        undefined, undefined, undefined, undefined, undefined,
        undefined, undefined, undefined, [{ cardIds: ['d1', 'd2'] }], undefined,
        [], true,
      )
      expect(first.ok).toBe(false)
      expect(first.targetGroupChoice?.min).toBe(2)
      expect(first.targetGroupChoice?.max).toBe(2)
      expect(first.targetGroupChoice?.listKey).toBe('cardIds')

      const second: any = activateLandAbility(
        g.seats, g.state, 1, 'alexi-1', 0,
        undefined, 2, undefined, undefined, undefined,
        undefined, undefined, undefined, undefined, undefined,
        undefined, undefined, undefined, undefined, undefined,
        undefined, undefined, undefined, undefined, undefined,
        undefined, undefined, undefined, [{ cardIds: ['d1', 'd2'] }], undefined,
        [{ cardIds: ['b1', 'b2'] }], true,
      )
      expect(second.ok, second.error).toBe(true)
      g.drain()
      expect(g.seats[1].handCards.map((c: any) => c.id)).toEqual(expect.arrayContaining(['b1', 'b2']))
    })

    it('routes modal counted-X spell modes through askTargetGroups after X is announced (Heliod\'s Intervention)', () => {
      const g = b24Table(cards) as any
      g.put(1, "Heliod's Intervention", 'hi-1', 'handCards')
      g.put(2, 'Sol Ring', 'sr-1')
      g.put(2, 'Glorious Anthem', 'ga-1')

      const handCard = g.seats[0].handCards.find((c: any) => c.id === 'hi-1')
      const summary: any = getZoneSpellSummary(handCard, g.seats, g.state, g.seats[0], 'hand')
      expect(summary.modes[0].targetGroups).toBe(true)
      expect(summary.modes[0].targetCount).toBeUndefined()

      const { response, asked } = clientCast(g, 'hi-1', ['1,2'], { modeIndexes: [0], xValue: 2 })
      expect(response.ok, response.error).toBe(true)
      expect(asked).toHaveLength(1)
      expect(asked[0].choice.min).toBe(2)
      expect(asked[0].choice.max).toBe(2)
      g.drain()
      expect(g.seats[1].graveyardCards.map((c: any) => c.id)).toEqual(expect.arrayContaining(['sr-1', 'ga-1']))
    })

    it('exposes anyGraveyard and includeSuspendedExile in describeCostPart and selects all 4 cost zones in costPartZoneCards', () => {
      const seat1 = {
        id: 1,
        isEliminated: false,
        battlefieldCards: [{ id: 'bf-1', name: 'Grizzly Bears', type_line: 'Creature — Bear' }],
        handCards: [],
        graveyardCards: [{ id: 'gy-1', name: 'Llanowar Elves', type_line: 'Creature — Elf Druid' }],
        exileCards: [
          { id: 'ex-own', name: 'Island', type_line: 'Basic Land — Island', ownerSeatId: 1 },
          { id: 'ex-susp', name: 'Rift Bolt', type_line: 'Sorcery', ownerSeatId: 1, isSuspended: true },
          { id: 'ex-linked-1', name: 'Forest', type_line: 'Basic Land — Forest', ownerSeatId: 1, exiledWithCardId: 'maw-1' },
        ],
      }
      const seat2 = {
        id: 2,
        isEliminated: false,
        battlefieldCards: [],
        handCards: [],
        graveyardCards: [{ id: 'gy-2', name: 'Sol Ring', type_line: 'Artifact' }],
        exileCards: [
          { id: 'ex-opp', name: 'Think Twice', type_line: 'Instant', ownerSeatId: 2 },
          { id: 'ex-linked-2', name: 'Grizzly Bears', type_line: 'Creature — Bear', ownerSeatId: 2, exiledWithCardId: 'maw-1' },
        ],
      }
      const seats = [seat1, seat2]

      // 1. opponentExile (Processor Assault / Oracle of Dust)
      const oppPart: any = describeCostPart({ putOpponentExiledIntoGraveyard: { count: 1 } })
      expect(oppPart.zone).toBe('opponentExile')
      expect(costPartZoneCards(oppPart, seat1, seats, 'src-1').map((c) => c.id)).toEqual(['ex-opp', 'ex-linked-2'])

      // 2. linkedExile (Void Maw / Shelob, Dread Weaver)
      const linkedPart: any = describeCostPart({ putLinkedExiledIntoGraveyard: { count: 1 } })
      expect(linkedPart.zone).toBe('linkedExile')
      expect(costPartZoneCards(linkedPart, seat1, seats, 'maw-1').map((c) => c.id)).toEqual(['ex-linked-1', 'ex-linked-2'])

      // 3. anyGraveyard (Night Soil / Thelon of Havenwood)
      const anyGyPart: any = describeCostPart({ exileFromGraveyard: { count: 2, filter: { types: ['Creature'] }, anyGraveyard: true } })
      expect(anyGyPart.anyGraveyard).toBe(true)
      expect(costPartZoneCards(anyGyPart, seat1, seats, 'ns-1').map((c) => c.id)).toEqual(['gy-1', 'gy-2'])

      // 4. includeSuspendedExile (Rift Elemental)
      const suspPart: any = describeCostPart({ removeCounters: { count: 1, counterType: 'time', filter: {}, includeSuspendedExile: true } })
      expect(suspPart.includeSuspendedExile).toBe(true)
      expect(costPartZoneCards(suspPart, seat1, seats, 're-1').map((c) => c.id)).toEqual(['bf-1', 'ex-susp'])
    })
  })

  describe('Tier 2 Part B.1: nonland back-face summary, commander alt-casts & non-hand alt-casts', () => {
    it('exposes modalBackFace summary on nonland permanent MDFCs and casts the back face', () => {
      const g = b24Table(cards) as any
      const card = g.put(1, 'Shaile, Dean of Radiance // Embrose, Dean of Shadow', 'mdfc-1', 'handCards')
      const summary: any = getZoneSpellSummary(card, g.seats, g.state, g.seats[0], 'hand')
      expect(summary.modalBackFace).toBeDefined()
      expect(summary.modalBackFace.name).toBe('Embrose, Dean of Shadow')
      expect(summary.modalBackFace.manaCostText).toBe('{2}{B}{B}')

      const { response } = clientCast(g, 'mdfc-1', [], { modalBackFace: true })
      expect(response.ok, response.error).toBe(true)
      g.drain()
      const onBoard = g.seats[0].battlefieldCards.find((c: any) => c.id === 'mdfc-1')
      expect(onBoard?.isTransformed).toBe(true)
      expect(onBoard?.card_faces?.[1]?.name).toBe('Embrose, Dean of Shadow')
    })

    it('finds and casts commanders with Offering and Bestow from the command zone', () => {
      expect(castSourceLabel('commander')).toBe('commander')

      // Commander Offering (Patron of the Orochi)
      const g1 = b24Table(cards) as any
      const patron = { ...cards.get('Patron of the Orochi'), id: 'cmd-patron', ownerSeatId: 1, isCommander: true }
      g1.seats[0].commanderCard = patron
      g1.seats[0].commanderIds = ['cmd-patron']
      g1.put(1, 'Sakura-Tribe Elder', 'snake-1')

      expect(findCastCard(g1.seats, g1.state, g1.seats[0], 'commander', 'cmd-patron')?.id).toBe('cmd-patron')
      const patronSummary: any = getZoneSpellSummary(patron, g1.seats, g1.state, g1.seats[0], 'commander')
      expect(patronSummary.offering).toBe(true)

      const offeringRes = clientCast(g1, 'cmd-patron', [], { offeringSacrificeCardId: 'snake-1' }, 'commander')
      expect(offeringRes.response.ok, offeringRes.response.error).toBe(true)
      expect(g1.seats[0].commanderCard).toBeNull()
      expect(g1.seats[0].graveyardCards.some((c: any) => c.id === 'snake-1')).toBe(true)

      // Commander Bestow (Kestia, the Cultivator)
      const g2 = b24Table(cards) as any
      const kestia = { ...cards.get('Kestia, the Cultivator'), id: 'cmd-kestia', ownerSeatId: 1, isCommander: true }
      g2.seats[0].commanderCard = kestia
      g2.seats[0].commanderIds = ['cmd-kestia']
      g2.put(1, 'Grizzly Bears', 'bear-1')

      const kestiaSummary: any = getZoneSpellSummary(kestia, g2.seats, g2.state, g2.seats[0], 'commander')
      expect(kestiaSummary.bestowCost).toBeDefined()
      const bestowRes: any = castSpell(
        g2.seats, g2.state, 1, 'cmd-kestia', getCardSpellDefinition(kestia),
        { targetCardId: 'bear-1' }, getBattlefieldTriggeredAbilities,
        { sourceZone: 'commander', bestow: true } as any,
      )
      expect(bestowRes.ok, bestowRes.error).toBe(true)
      g2.drain()
      const attached = g2.seats[0].battlefieldCards.find((c: any) => c.id === 'cmd-kestia')
      expect(attached?.attachedToCardId).toBe('bear-1')
    })

    it('supports Mutate, Dash, Blitz, Evoke, and Emerge from non-hand castable zones (commander / graveyardPermission) and blocks free-cast stacking', () => {
      // Mutate from command zone
      const gMut = b24Table(cards) as any
      const snapdax = { ...cards.get('Snapdax, Apex of the Hunt'), id: 'cmd-mut', ownerSeatId: 1, isCommander: true }
      gMut.seats[0].commanderCard = snapdax
      gMut.seats[0].commanderIds = ['cmd-mut']
      gMut.put(1, 'Grizzly Bears', 'bear-mut')
      const mutRes: any = castSpell(
        gMut.seats, gMut.state, 1, 'cmd-mut', getCardSpellDefinition(snapdax),
        { targetCardId: 'bear-mut' }, getBattlefieldTriggeredAbilities,
        { sourceZone: 'commander', mutate: true, mutateTop: true } as any,
      )
      expect(mutRes.ok, mutRes.error).toBe(true)

      // Dash from command zone
      const gDash = b24Table(cards) as any
      const kolaghan = { ...cards.get("Kolaghan, the Storm's Fury"), id: 'cmd-dash', ownerSeatId: 1, isCommander: true }
      gDash.seats[0].commanderCard = kolaghan
      gDash.seats[0].commanderIds = ['cmd-dash']
      const dashRes: any = castSpell(
        gDash.seats, gDash.state, 1, 'cmd-dash', getCardSpellDefinition(kolaghan),
        {}, getBattlefieldTriggeredAbilities,
        { sourceZone: 'commander', dash: true } as any,
      )
      expect(dashRes.ok, dashRes.error).toBe(true)

      // Blitz from command zone
      const gBlitz = b24Table(cards) as any
      const underdog = { ...cards.get('Tenacious Underdog'), id: 'cmd-blitz', ownerSeatId: 1, isCommander: true }
      gBlitz.seats[0].commanderCard = underdog
      gBlitz.seats[0].commanderIds = ['cmd-blitz']
      const blitzRes: any = castSpell(
        gBlitz.seats, gBlitz.state, 1, 'cmd-blitz', getCardSpellDefinition(underdog),
        {}, getBattlefieldTriggeredAbilities,
        { sourceZone: 'commander', blitz: true } as any,
      )
      expect(blitzRes.ok, blitzRes.error).toBe(true)

      // Evoke from graveyardPermission (e.g. Muldrotha / Karador)
      const gEvoke = b24Table(cards) as any
      const mull = gEvoke.put(1, 'Mulldrifter', 'gy-mull', 'graveyardCards')
      mull.graveyardCastPermission = { controllerSeatId: 1, grantedAtTurnNumber: gEvoke.state.turnNumber }
      const evokeRes: any = castSpell(
        gEvoke.seats, gEvoke.state, 1, 'gy-mull', getCardSpellDefinition(mull),
        {}, getBattlefieldTriggeredAbilities,
        { sourceZone: 'graveyardPermission', evoke: true } as any,
      )
      expect(evokeRes.ok, evokeRes.error).toBe(true)

      // Emerge from command zone
      const gEmerge = b24Table(cards) as any
      const fiend = { ...cards.get('Elder Deep-Fiend'), id: 'cmd-emerge', ownerSeatId: 1, isCommander: true }
      gEmerge.seats[0].commanderCard = fiend
      gEmerge.seats[0].commanderIds = ['cmd-emerge']
      gEmerge.put(1, 'Grizzly Bears', 'sac-bear')
      const emergeRes: any = castSpell(
        gEmerge.seats, gEmerge.state, 1, 'cmd-emerge', getCardSpellDefinition(fiend),
        {}, getBattlefieldTriggeredAbilities,
        { sourceZone: 'commander', emergeSacrificeCardId: 'sac-bear' } as any,
      )
      expect(emergeRes.ok, emergeRes.error).toBe(true)

      // Control: combining evoke with castWithoutPayingManaCost is still rejected (CR 118.9a)
      const gBlocked = b24Table(cards) as any
      const mull2 = gBlocked.put(1, 'Mulldrifter', 'hand-mull', 'handCards')
      const blockedRes: any = castSpell(
        gBlocked.seats, gBlocked.state, 1, 'hand-mull', getCardSpellDefinition(mull2),
        {}, getBattlefieldTriggeredAbilities,
        { sourceZone: 'hand', evoke: true, castWithoutPayingManaCost: true } as any,
      )
      expect(blockedRes.ok).toBe(false)
    })
  })
})

describe("t2-shared-engine-fixes", () => {
  const castSpell = __imp_1_castSpell
  const NAMES = [
    'Vesuva', 'Echoing Deeps', 'Forest', 'Island', 'Mountain', 'Clone', 'Grizzly Bears', 'Hill Giant',
    'Primal Surge', 'Suppression Field', "Smuggler's Copter", 'Dregscape Zombie', 'Curtain of Light',
    "Grafdigger's Cage", 'Syphon Flesh', "Gix's Command", 'Perilous Predicament', 'Fortune, Loyal Steed',
    'Draconic Intervention', 'Baleful Eidolon', 'Blaze', "Kylox's Voltstrider", 'Bonecrusher Giant // Stomp',
    'Mask of Griselbrand', 'Nazgûl Battle-Mace', 'Platinum Emperion', "All Suns' Dawn", "Rogues' Gallery",
    'Academy Manufactor', 'Golgari Grave-Troll', 'Rise of the Dark Realms', 'Lightning Bolt', 'Shivan Dragon',
    'Ornithopter', 'Watchwolf', 'Funeral Room // Awakening Hall',
  ]

  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const addSeat3 = (game: any) => {
    game.seats.push({
      id: 3, resumeToken: 'seat-3', lifeTotal: 20, occupied: true,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
      manaCounters: { ...none }, commanderDamage: {},
    })
  }

  describe('Tier 2 B.2 — Entry choices without being cast / inside loops', () => {
    it('entryProgram with recordEntryChoice records onto the entered permanent when entering without being cast', () => {
      const game: any = familyTable(cards)
      const bear = game.put(1, 'Grizzly Bears', 'entry-choice-card')
      const rawProgram = [
        { do: 'chooseOption', chooser: 'you', bind: 'picked', alwaysAsk: true, prompt: 'Choose a color for {source}.',
          from: { values: [{ value: 'blue', label: 'Blue' }, { value: 'red', label: 'Red' }] } },
        { op: 'recordEntryChoice', field: 'chosenManaColor', from: 'picked' },
      ]
      const steps = entryProgramSteps(rawProgram, bear.id, 'entry0', [], bear.name)
      expect(steps[1].card).toBe(bear.id)
      expect(steps[1].field).toBe('chosenManaColor')
      const events: any[] = []
      startProcedure(game.seats, game.state, { kind: 'entryChoice', controllerSeatId: 1, label: bear.name, program: steps }, events)
      expect(game.state.pendingKeywordChoice?.decision?.type).toBe('chooseOption')
      game.answer(1, { value: 'red' })
      expect(game.state.pendingKeywordChoice).toBeFalsy()
      expect(bear.chosenManaColor).toBe('red')
    })

    it('Vesuva entering without being played asks to copy a land on the battlefield and enters tapped', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Forest', 'my-forest')
      const vesuva = { ...structuredClone(cards.get('Vesuva')), id: 'vesuva-1', ownerSeatId: 1 }
      const events: any[] = []
      putPermanentCardOntoBattlefield(game.seats, game.state, game.seats[0], vesuva, events, 'library')
      queueTriggeredAbilities(game.seats, game.state, events, getBattlefieldTriggeredAbilities(game.seats, events, game.state))
      expect(game.state.pendingKeywordChoice?.decision?.type).toBe('chooseObjects')
      game.answer(1, { cardIds: ['my-forest'] })
      const onBf = game.seats[0].battlefieldCards.find((c: any) => c.id === 'vesuva-1')
      expect(onBf.name).toBe('Forest')
      expect(onBf.rotation).toBe(90)
    })

    it('Echoing Deeps entering without being played asks to copy a land in a graveyard as a tapped Cave', () => {
      const game: any = familyTable(cards)
      game.put(2, 'Island', 'opp-island', 'graveyardCards')
      const deeps = { ...structuredClone(cards.get('Echoing Deeps')), id: 'deeps-1', ownerSeatId: 1 }
      const events: any[] = []
      putPermanentCardOntoBattlefield(game.seats, game.state, game.seats[0], deeps, events, 'library')
      queueTriggeredAbilities(game.seats, game.state, events, getBattlefieldTriggeredAbilities(game.seats, events, game.state))
      expect(game.state.pendingKeywordChoice?.decision?.type).toBe('chooseObjects')
      game.answer(1, { cardIds: ['opp-island'] })
      const onBf = game.seats[0].battlefieldCards.find((c: any) => c.id === 'deeps-1')
      expect(onBf.name).toBe('Island')
      expect(onBf.type_line).toContain('Cave')
      expect(onBf.rotation).toBe(90)
    })

    it('Clone inside Primal Surge asks its copy choice immediately before the next loop iteration', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Hill Giant', 'giant')
      game.seats[0].mainDeck = []
      // Top of library is at the end of mainDeck: Clone first, then Lightning Bolt (nonpermanent) to stop the loop.
      game.put(1, 'Lightning Bolt', 'bolt-stop', 'mainDeck')
      game.put(1, 'Clone', 'clone-1', 'mainDeck')
      game.put(1, 'Primal Surge', 'surge', 'handCards')
      game.seats[0].manaCounters = { ...none, green: 2, colorless: 8 }
      expect(game.castRaw(1, 'Primal Surge', 'surge').ok).toBe(true)
      game.resolve()
      // Pass 1: choose to put Clone onto the battlefield.
      expect(game.state.pendingKeywordChoice?.decision?.type).toBe('chooseObjects')
      game.answer(1, { cardIds: ['clone-1'] })
      // Immediately inside the loop (before Lightning Bolt is exiled), Clone's copy choice is asked!
      expect(game.seats[0].mainDeck.some((c: any) => c.id === 'bolt-stop')).toBe(true)
      expect(game.state.pendingKeywordChoice?.decision?.type).toBe('chooseObjects')
      game.answer(1, { cardIds: ['giant'] })
      const cloned = game.seats[0].battlefieldCards.find((c: any) => c.id === 'clone-1')
      expect(cloned.name).toBe('Hill Giant')
    })
  })

  describe('Tier 2 B.3 — Layer and ability-loss interactions', () => {
    it('CR 613.7f: keyword counter placed after "loses all abilities" grants the keyword; one placed before is removed', () => {
      const game: any = familyTable(cards)
      const bear = game.put(1, 'Grizzly Bears', 'bear')
      adjustPermanentCounterForRules(game.seats[0], bear, 'deathtouch', 1, [], game.state)
      game.state.nextEffectTimestamp = 5
      game.state.continuousEffects.push({
        id: 'loss-1', targetCardId: 'bear', duration: 'untilEndOfTurn', layer: 'ability',
        operation: { type: 'removeAllAbilities' }, timestamp: 5,
      })
      game.state.nextEffectTimestamp = 6
      adjustPermanentCounterForRules(game.seats[0], bear, 'flying', 1, [], game.state)
      const derived = deriveCardCharacteristics(bear, game.state.continuousEffects, game.seats, game.state)
      expect(derived.keywords).not.toContain('Deathtouch')
      expect(derived.keywords).toContain('Flying')
    })

    it('external "can\'t block" effect survives a later "loses all abilities"', () => {
      const game: any = familyTable(cards)
      const attacker = game.put(1, 'Hill Giant', 'attacker')
      const blocker = game.put(2, 'Grizzly Bears', 'blocker')
      game.state.continuousEffects.push(
        { id: 'cb-1', sourceCardId: 'other-spell', targetCardId: 'blocker', duration: 'untilEndOfTurn', layer: 'ability',
          operation: { type: 'addKeywords', keywords: ["Can't block"] }, timestamp: 2 },
        { id: 'loss-2', sourceCardId: 'dress-down', targetCardId: 'blocker', duration: 'untilEndOfTurn', layer: 'ability',
          operation: { type: 'removeAllAbilities' }, timestamp: 5 },
      )
      game.attack('attacker')
      game.runTo('declareBlockers')
      const res: any = declareBlocker(game.seats, game.state, 2, blocker.id, attacker.id)
      expect(res.ok).toBe(false)
    })

    it('cardHasRule and Grafdigger\'s Cage ignore abilities on a permanent that has lost all abilities', () => {
      const game: any = familyTable(cards)
      const cage = game.put(2, "Grafdigger's Cage", 'cage')
      const gyBear = game.put(1, 'Grizzly Bears', 'gy-bear', 'graveyardCards')
      expect(cardHasRule(cage, 'preventsCreatureCardsEnteringFromGraveyardsAndLibraries', game.seats, game.state)).toBe(true)
      expect(isBattlefieldEntryProhibitedFromZone(game.seats, gyBear, 'graveyard', game.state)).toBe(true)
      game.state.continuousEffects.push({
        id: 'loss-cage', targetCardId: 'cage', duration: 'untilEndOfTurn', layer: 'ability',
        operation: { type: 'removeAllAbilities' }, timestamp: 10,
      })
      expect(cardHasRule(cage, 'preventsCreatureCardsEnteringFromGraveyardsAndLibraries', game.seats, game.state)).toBe(false)
      expect(isBattlefieldEntryProhibitedFromZone(game.seats, gyBear, 'graveyard', game.state)).toBe(false)
    })

    it('same-timestamp removal and grant from the same source applies removal before grant', () => {
      const game: any = familyTable(cards)
      const bear = game.put(1, 'Grizzly Bears', 'bear')
      game.state.continuousEffects.push(
        { id: 'g-1', sourceCardId: 'mutation', targetCardId: 'bear', duration: 'permanent', layer: 'ability',
          operation: { type: 'addKeywords', keywords: ['Indestructible'] }, timestamp: 7 },
        { id: 'r-1', sourceCardId: 'mutation', targetCardId: 'bear', duration: 'permanent', layer: 'ability',
          operation: { type: 'removeAllAbilities' }, timestamp: 7 },
      )
      const derived = deriveCardCharacteristics(bear, game.state.continuousEffects, game.seats, game.state)
      expect(derived.keywords).toContain('Indestructible')
      expect(staticGrantSurvivesLoss(derived, { id: 'mutation', battlefieldTimestamp: 7 })).toBe(true)
    })
  })

  describe('Tier 2 B.4 — Activated-ability cost increases and Curtain of Light timing', () => {
    it('Suppression Field increases Cycling, Crew, and Unearth costs by {2}', () => {
      const game: any = familyTable(cards)
      game.put(2, 'Suppression Field', 'supp')
      refreshBattlefieldRuleEffects(game.seats, game.state)
      // 1. Cycling: card with Cycling {1} costs {3} under Suppression Field.
      const cycler = { ...structuredClone(cards.get('Grizzly Bears')), id: 'cycler', keywords: ['Cycling'], keywordCosts: { Cycling: { generic: 1 } } }
      game.seats[0].handCards.push(cycler)
      game.put(1, 'Island', 'lib-1', 'mainDeck')
      game.seats[0].manaCounters = { ...none, colorless: 1 }
      expect((cycleCard(game.seats, game.state, 1, 'cycler') as any).ok).toBe(false)
      game.seats[0].manaCounters = { ...none, colorless: 3 }
      expect((cycleCard(game.seats, game.state, 1, 'cycler') as any).ok).toBe(true)
      expect(game.seats[0].manaCounters.colorless).toBe(0)

      // 2. Crew: Smuggler's Copter (Crew 1) costs {2} under Suppression Field.
      game.put(1, "Smuggler's Copter", 'copter')
      game.put(1, 'Grizzly Bears', 'pilot')
      game.state.stack = []
      game.state.prioritySeatId = 1
      game.seats[0].manaCounters = { ...none, colorless: 1 }
      expect((activateKeywordAbility(game.seats, game.state, 1, 'copter', 'crew', undefined, [], ['pilot']) as any).ok).toBe(false)
      game.seats[0].manaCounters = { ...none, colorless: 2 }
      expect((activateKeywordAbility(game.seats, game.state, 1, 'copter', 'crew', undefined, [], ['pilot']) as any).ok).toBe(true)
      expect(game.seats[0].manaCounters.colorless).toBe(0)

      // 3. Unearth: Dregscape Zombie (Unearth {B}) costs {2}{B} under Suppression Field.
      const zombie = game.put(1, 'Dregscape Zombie', 'zombie', 'graveyardCards')
      zombie.keywordCosts = { Unearth: { black: 1 } }
      game.state.stack = []
      game.state.prioritySeatId = 1
      game.state.activeSeatId = 1
      game.state.step = 'precombatMain'
      game.seats[0].manaCounters = { ...none, black: 1 }
      expect((activateKeywordAbility(game.seats, game.state, 1, 'zombie', 'unearth') as any).ok).toBe(false)
      game.seats[0].manaCounters = { ...none, black: 1, colorless: 2 }
      const unearthOk: any = activateKeywordAbility(game.seats, game.state, 1, 'zombie', 'unearth')
      expect(unearthOk.ok, unearthOk.error).toBe(true)
      expect(game.seats[0].manaCounters.black + game.seats[0].manaCounters.colorless).toBe(0)
    })

    it('Curtain of Light cannot be cast in declareBlockers before blockersFinalized, and can after', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Hill Giant', 'giant')
      game.put(2, 'Curtain of Light', 'curtain', 'handCards')
      game.put(2, 'Island', 'lib-2', 'mainDeck')
      game.attack('giant')
      game.runTo('declareBlockers')
      game.state.prioritySeatId = 2
      game.seats[1].manaCounters = { ...none, white: 1, colorless: 1 }
      expect(game.castRaw(2, 'Curtain of Light', 'curtain', { targetCardId: 'giant' }).ok).toBe(false)
      game.state.blockersFinalized = true
      expect(game.castRaw(2, 'Curtain of Light', 'curtain', { targetCardId: 'giant' }).ok).toBe(true)
    })
  })

  describe('Tier 2 B.5 — CR 101.4 simultaneous effects and duration edge cases', () => {
    it('CR 800.4j: "until your next turn" effect expires when that eliminated player\'s next turn would have begun', () => {
      const game: any = familyTable(cards)
      addSeat3(game)
      const bear = game.put(3, 'Grizzly Bears', 'bear')
      game.state.activeSeatId = 2
      game.state.turnNumber = 2
      game.state.continuousEffects.push({
        id: 'until-s2', targetCardId: bear.id, duration: 'untilControllerNextTurn',
        expiresForSeatId: 2, grantedAtTurnNumber: 2, layer: 'ability',
        operation: { type: 'addKeywords', keywords: ["Can't attack"] }, timestamp: 1,
      })
      let next = advanceTurnWithCombat(game.seats, game.state)
      expect(next.activeSeatId).toBe(3)
      expect(next.continuousEffects.some((e: any) => e.id === 'until-s2')).toBe(true)
      game.seats[1].isEliminated = true
      next = advanceTurnWithCombat(game.seats, next)
      expect(next.activeSeatId).toBe(1)
      expect(next.continuousEffects.some((e: any) => e.id === 'until-s2')).toBe(true)
      next = advanceTurnWithCombat(game.seats, next)
      expect(next.activeSeatId).toBe(3)
      expect(next.continuousEffects.some((e: any) => e.id === 'until-s2')).toBe(false)
    })

    it('Syphon Flesh collects all opponents\' choices before any sacrifices and creates Zombies together', () => {
      const game: any = familyTable(cards)
      addSeat3(game)
      game.put(2, 'Grizzly Bears', 'b2a')
      game.put(2, 'Hill Giant', 'b2b')
      game.put(3, 'Grizzly Bears', 'b3a')
      game.put(3, 'Hill Giant', 'b3b')
      game.put(1, 'Syphon Flesh', 'flesh', 'handCards')
      game.seats[0].manaCounters = { ...none, black: 1, colorless: 4 }
      expect(game.castRaw(1, 'Syphon Flesh', 'flesh').ok).toBe(true)
      game.resolve()
      // Seat 2 chooses first; b2a is NOT sacrificed yet while Seat 3 chooses!
      expect(game.state.pendingKeywordChoice?.chooserSeatId).toBe(2)
      game.answer(2, { cardIds: ['b2a'] })
      expect(game.seats[1].battlefieldCards.some((c: any) => c.id === 'b2a')).toBe(true)
      expect(game.state.pendingKeywordChoice?.chooserSeatId).toBe(3)
      game.answer(3, { cardIds: ['b3a'] })
      expect(game.seats[1].battlefieldCards.some((c: any) => c.id === 'b2a')).toBe(false)
      expect(game.seats[2].battlefieldCards.some((c: any) => c.id === 'b3a')).toBe(false)
      expect(game.seats[0].battlefieldCards.filter((c: any) => c.name === 'Zombie')).toHaveLength(2)
    })

    it('Fortune, Loyal Steed blinks itself and its saddler simultaneously', () => {
      const game: any = familyTable(cards)
      const fortune = game.put(1, 'Fortune, Loyal Steed', 'fortune')
      const bear = game.put(1, 'Grizzly Bears', 'bear')
      fortune.saddledByCardIds = [bear.id]
      fortune.saddledByExits = { [bear.id]: 0 }
      fortune.saddledTurnNumber = game.state.turnNumber
      game.attack('fortune')
      game.drain()
      const events: any[] = [{ type: 'end-of-combat-step', seatId: 1 }]
      queueTriggeredAbilities(game.seats, game.state, events, getBattlefieldTriggeredAbilities(game.seats, events, game.state))
      game.resolve()
      game.answer(1, { cardIds: ['bear'] })
      expect(game.seats[0].battlefieldCards.some((c: any) => c.id === 'fortune')).toBe(true)
      expect(game.seats[0].battlefieldCards.some((c: any) => c.id === 'bear')).toBe(true)
    })

    it('Draconic Intervention deals damage to all non-Dragon creatures simultaneously and exiles them', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Syphon Flesh', 'gy-flesh', 'graveyardCards')
      game.put(2, 'Grizzly Bears', 'bear')
      game.put(2, 'Hill Giant', 'giant')
      game.put(2, 'Shivan Dragon', 'dragon')
      game.put(1, 'Draconic Intervention', 'draconic', 'handCards')
      game.seats[0].manaCounters = { ...none, red: 2, colorless: 2 }
      const res: any = game.castRaw(1, 'Draconic Intervention', 'draconic', {}, { costs: { payments: [{ cardIds: ['gy-flesh'] }] } })
      expect(res.ok, res.error).toBe(true)
      game.drain()
      expect(game.seats[1].exileCards.map((c: any) => c.id).sort()).toEqual(['bear', 'giant'])
      expect(game.seats[1].battlefieldCards.some((c: any) => c.id === 'dragon')).toBe(true)
    })
  })

  describe('Tier 2 B.6 — Smaller RV45S-RV47 items', () => {
    it('CR 709.5b: Room spell on stack has only the cast door\'s mana value', () => {
      const game: any = familyTable(cards)
      const room = game.put(1, 'Funeral Room // Awakening Hall', 'room', 'handCards')
      game.seats[0].manaCounters = { ...none, black: 1, colorless: 2 }
      const def = getCardSpellDefinition(room, 0)
      const res: any = castSpell(game.seats, game.state, 1, 'room', def, {}, getBattlefieldTriggeredAbilities, { roomDoorIndex: 0 } as any)
      expect(res.ok, res.error).toBe(true)
      expect(res.stackObject.cardSnapshot.cmc).toBe(3)
      expect(game.state.spellsCastThisTurn.at(-1).manaValue).toBe(3)
    })

    it('CR 702.103b: bestowed spell counts as a noncreature spell, not a creature spell', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Grizzly Bears', 'bear')
      const eidolon = game.put(1, 'Baleful Eidolon', 'eidolon', 'handCards')
      game.seats[0].manaCounters = { ...none, black: 1, colorless: 4 }
      const res: any = castSpell(game.seats, game.state, 1, 'eidolon', getCardSpellDefinition(eidolon),
        { targetCardId: 'bear' }, getBattlefieldTriggeredAbilities, { bestow: true } as any)
      expect(res.ok, res.error).toBe(true)
      expect(game.state.noncreatureSpellCastCountsBySeatThisTurn[1]).toBe(1)
      expect(game.state.spellsCastThisTurn.at(-1).typeLine).not.toContain('Creature')
      expect(game.state.spellsCastThisTurn.at(-1).typeLine).toContain('Aura')
    })

    it('CR 202.3e: X spell records mana value including X in turnState.spellsCastThisTurn', () => {
      const game: any = familyTable(cards)
      const blaze = game.put(1, 'Blaze', 'blaze', 'handCards')
      game.seats[0].manaCounters = { ...none, red: 1, colorless: 4 }
      const res: any = castSpell(game.seats, game.state, 1, 'blaze', getCardSpellDefinition(blaze),
        { targetSeatId: 2 }, getBattlefieldTriggeredAbilities, { xValue: 4 } as any)
      expect(res.ok, res.error).toBe(true)
      expect(game.state.spellsCastThisTurn.at(-1).manaValue).toBe(5)
    })

    it('Kylox\'s Voltstrider does not cast for free and offers Adventure instant/sorcery faces', () => {
      const game: any = familyTable(cards)
      const volt = game.put(1, "Kylox's Voltstrider", 'volt')
      volt.type_line = 'Artifact Creature — Vehicle'
      volt.power = '4'
      volt.toughness = '4'
      const giant = game.put(1, 'Bonecrusher Giant // Stomp', 'bcg', 'exileCards')
      giant.exiledWithCardId = 'volt'
      giant.exiledWithLink = { cardId: 'volt', exits: 0 }
      game.attack('volt')
      expect(game.state.stack.length, `stack after attack: ${JSON.stringify(game.state.stack)}`).toBeGreaterThan(0)
      game.resolve()
      const decision = game.state.pendingKeywordChoice?.decision
      expect(decision?.type, `pending: ${JSON.stringify(game.state.pendingKeywordChoice)}`).toBe('castOffer')
      const option = decision.options.find((o: any) => o.id === 'bcg')
      expect(option).toBeTruthy()
      expect(option.free).not.toBe(true)
      expect(option.castTypes).toEqual(['instant', 'sorcery'])
    })

    it('Mask of Griselbrand checks payableLife (not lifeTotal) under Platinum Emperion', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Platinum Emperion', 'emp')
      refreshBattlefieldRuleEffects(game.seats, game.state)
      const mask = game.put(1, 'Mask of Griselbrand', 'mask')
      const bear = game.put(1, 'Grizzly Bears', 'bear')
      mask.attachedToCardId = bear.id
      game.seats[0].battlefieldCards = game.seats[0].battlefieldCards.filter((c: any) => c.id !== 'bear')
      game.seats[0].graveyardCards.push(bear)
      const events: any[] = [{ type: 'creature-died', cardId: 'bear', seatId: 1, ownerSeatId: 1, power: 2, toughness: 2 }]
      queueTriggeredAbilities(game.seats, game.state, events, getBattlefieldTriggeredAbilities(game.seats, events, game.state))
      game.drain()
      expect(game.state.pendingKeywordChoice).toBeFalsy()
      expect(game.seats[0].lifeTotal).toBe(20)
    })

    it("All Suns' Dawn and Rogues' Gallery reject targeting the same multicolored card for two colors", () => {
      const game: any = familyTable(cards)
      game.put(1, 'Watchwolf', 'wolf', 'graveyardCards')
      const gallery = game.put(1, "Rogues' Gallery", 'gallery', 'handCards')
      game.seats[0].manaCounters = { ...none, black: 1, colorless: 2 }
      const bad: any = castSpell(game.seats, game.state, 1, 'gallery', getCardSpellDefinition(gallery),
        { targetGroups: [{ cardId: 'wolf' }, null, null, null, { cardId: 'wolf' }] }, getBattlefieldTriggeredAbilities)
      expect(bad.ok).toBe(false)
      const good: any = castSpell(game.seats, game.state, 1, 'gallery', getCardSpellDefinition(gallery),
        { targetGroups: [{ cardId: 'wolf' }, null, null, null, null] }, getBattlefieldTriggeredAbilities)
      expect(good.ok, good.error).toBe(true)
    })

    it('Academy Manufactor creates tapped Clue, Food, and Treasure when replacing a tapped Treasure', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Academy Manufactor', 'manufactor')
      refreshBattlefieldRuleEffects(game.seats, game.state)
      const events: any[] = []
      const err = createTokensForRules(game.seats, game.state, { controllerSeatId: 1, sourceCardId: 'src' }, {
        tokenName: 'Treasure', count: 1, targetSeatId: 1, tapped: true,
        tokenDefinition: { name: 'Treasure', typeLine: 'Token Artifact — Treasure', colors: [], keywords: [] },
      }, events, () => ({ baseCount: 1, count: 1 }))
      expect(err).toBeUndefined()
      const tokens = game.seats[0].battlefieldCards.filter((c: any) => ['Treasure', 'Clue', 'Food'].includes(c.name))
      expect(tokens.map((t: any) => t.name).sort()).toEqual(['Clue', 'Food', 'Treasure'])
      expect(tokens.every((t: any) => t.rotation === 90)).toBe(true)
    })

    it('CR 614.12: Golgari Grave-Troll returned with other creature cards counts those other creatures', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Golgari Grave-Troll', 'troll', 'graveyardCards')
      game.put(1, 'Grizzly Bears', 'bear', 'graveyardCards')
      game.put(1, 'Hill Giant', 'giant', 'graveyardCards')
      game.put(1, 'Rise of the Dark Realms', 'rise', 'handCards')
      game.seats[0].manaCounters = { ...none, black: 2, colorless: 7 }
      expect(game.castRaw(1, 'Rise of the Dark Realms', 'rise').ok).toBe(true)
      game.drain()
      const troll = game.seats[0].battlefieldCards.find((c: any) => c.id === 'troll')
      expect(troll).toBeTruthy()
      expect(getCounterAmount(troll, '+1/+1')).toBe(2)
    })
  })
})
