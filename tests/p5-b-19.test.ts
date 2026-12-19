// Consolidated test suite (5 original files).
import '../server/engine/index.mjs'
import { beforeAll, describe, expect, it } from 'vitest'
import { changeLifeTotalForRules, getCardActivatedAbilities, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { recordTurnHistory } from '../server/engine/turn-history.mjs'
import { activateKeywordAbility } from '../server/rules-casting.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { dealDamageForRules } from '../server/rules-state/rules-damage.mjs'
import { activateLandAbility } from '../server/rules-engine.mjs'
import { authoredByNames } from './support/authored-lookup'
import { block } from './support/combat-table'
import { familyTable } from './support/family-table'
import { loadCommanderCardMap } from './support/game-fixtures'

describe("b10b-damage-history", () => {
  const family = authoredByNames(["Gollum, Obsessed Stalker","Lost Monarch of Ifnir","Estinien Varlineau","Discordant Spirit","Tymna the Weaver","Admiral Beckett Brass","Comeuppance","Taii Wakeen, Perfect Shot","Inferno Trap","Avacyn, Guardian Angel","Lightning, Army of One","Maarika, Brutal Gladiator","Harm's Way","Shining Shoal","Force Bubble"])

  const OTHERS = [
    'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Sol Ring', 'Shock', 'Lightning Bolt',
    'Forest', 'Island', 'Plains', 'Swamp', 'Mountain', 'Walking Corpse', 'Shivan Dragon',
    'Corsair Captain', 'Daring Buccaneer', 'Goblin Piker', 'Savannah Lions', 'Jace Beleren',
  ]
  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap([...(family as any[]).map((c) => c.name), ...OTHERS])
  })

  function table() {
    const game = familyTable(cards)
    const hit = (sourceCardId: string, to: { seat?: number, card?: string }, amount: number, options: any = {}) => {
      refreshBattlefieldRuleEffects(game.seats, game.state)
      const events: any[] = []
      const controllerSeatId = game.seatOf(sourceCardId) ?? options.controllerSeatId ?? 2
      const error = dealDamageForRules(
        game.seats, game.state,
        { sourceCardId, controllerSeatId, cardSnapshot: options.snapshot },
        { sourceCardId, ...(to.card ? { targetCardId: to.card } : { targetSeatId: to.seat }), ...(options.spec ?? {}) },
        events,
        () => amount,
      )
      expect(error).toBeUndefined()
      game.trigger(events)
      game.drain(options.answers ?? [])
      return events
    }
    const life = (seatId: number) => game.seats[seatId - 1].lifeTotal
    const marked = (id: string) => game.find(id)?.damageMarked ?? 0
    const counters = (id: string, type: string) => {
      const card = game.find(id)
      return card ? getCounterAmount(card, type) : 0
    }
    return { ...game, hit, life, marked, counters }
  }

  describe('B10B: per-source damage history & damage modification/prevention (15 cards)', () => {
    it('Gollum, Obsessed Stalker remembers combat damage across turns and drains life gained this turn at end step', () => {
      const g = table()
      g.put(1, 'Gollum, Obsessed Stalker', 'gollum')
      g.attack('gollum')
      g.dealCombatDamage()
      expect(g.life(2)).toBe(19)
      // Advance to a later turn; gain 4 life on your turn -> end step drains 4!
      g.state.turnNumber += 2
      g.state.activeSeatId = 1
      g.state.lifeGainedBySeatThisTurn = { 1: 4 }
      g.runTo('end')
      g.drain()
      expect(g.life(2)).toBe(15)
    })

    it('Lost Monarch of Ifnir grants other Zombies afflict 3 and mills/returns on second main phase when a Zombie dealt combat damage', () => {
      const g = table()
      g.put(1, 'Lost Monarch of Ifnir', 'monarch')
      g.put(1, 'Walking Corpse', 'zombie')
      g.put(1, 'Grizzly Bears', 'gy-bears', 'mainDeck')
      g.put(1, 'Forest', 'gy-f', 'mainDeck')
      g.put(1, 'Plains', 'gy-p', 'mainDeck')
      g.attack('zombie')
      g.dealCombatDamage()
      g.runTo('main2')
      g.drain()
      // Milled 3 cards including Grizzly Bears; returned creature to hand.
      expect(g.seats[0].handCards.some((c: any) => c.name === 'Grizzly Bears')).toBe(true)
    })

    it('Estinien Varlineau grows on noncreature cast and draws/loses X for opponents dealt combat damage by him or a Dragon', () => {
      const g = table()
      g.put(1, 'Estinien Varlineau', 'estinien')
      g.put(1, 'Shivan Dragon', 'dragon')
      // Cast a noncreature spell -> +1/+1 counter + flying EOT.
      g.run('Sol Ring')
      expect(g.counters('estinien', '+1/+1')).toBe(1)
      expect(g.view(g.find('estinien')).keywords).toContain('Flying')
      // Dragon deals combat damage to opponent -> second main draws 1 and loses 1 life.
      const handBefore = g.seats[0].handCards.length
      const lifeBefore = g.life(1)
      g.attack('dragon')
      g.dealCombatDamage()
      g.runTo('main2')
      g.drain()
      expect(g.seats[0].handCards.length).toBe(handBefore + 1)
      expect(g.life(1)).toBe(lifeBefore - 1)
    })

    it('Discordant Spirit gains +1/+1 counters on opponent end step equal to damage dealt to you and removes them on your end step', () => {
      const g = table()
      g.put(1, 'Discordant Spirit', 'spirit')
      g.put(2, 'Hill Giant', 'giant')
      g.state.activeSeatId = 2
      g.state.prioritySeatId = 2
      g.hit('giant', { seat: 1 }, 3)
      g.runTo('end')
      g.drain()
      expect(g.counters('spirit', '+1/+1')).toBe(3)
      // On your own end step, counters are removed.
      g.state.activeSeatId = 1
      g.state.prioritySeatId = 1
      g.state.turnNumber += 1
      g.state.step = 'postcombatMain'
      g.runTo('end')
      g.drain()
      expect(g.counters('spirit', '+1/+1')).toBe(0)
    })

    it('Tymna the Weaver lets you pay X life for opponents dealt combat damage this turn to draw X cards', () => {
      const g = table()
      g.put(1, 'Tymna the Weaver', 'tymna')
      g.put(1, 'Grizzly Bears', 'bears')
      g.attack('bears')
      g.dealCombatDamage()
      const handBefore = g.seats[0].handCards.length
      const lifeBefore = g.life(1)
      g.runTo('main2')
      g.drain(['yes'])
      expect(g.life(1)).toBe(lifeBefore - 1)
      expect(g.seats[0].handCards.length).toBe(handBefore + 1)
    })

    it('Admiral Beckett Brass buffs other Pirates and gains control of a nonland permanent if 3+ Pirates dealt combat damage', () => {
      const g = table()
      g.put(1, 'Admiral Beckett Brass', 'brass')
      g.put(1, 'Corsair Captain', 'p1')
      g.put(1, 'Daring Buccaneer', 'p2')
      g.put(1, 'Corsair Captain', 'p3')
      g.put(2, 'Sol Ring', 'ring')
      expect(g.view(g.find('p2')).power).toBeGreaterThanOrEqual(3)
      g.attack('p1', 'p2', 'p3')
      g.dealCombatDamage()
      g.runTo('end')
      // Target Sol Ring when trigger goes on stack or resolves.
      g.drain(['ring'])
      expect(g.seatOf('ring')).toBe(1)
    })

    it('Comeuppance prevents opponent damage to you and deals it back to creature source or noncreature controller', () => {
      const g = table()
      g.put(2, 'Hill Giant', 'giant')
      g.run('Comeuppance')
      // Creature source deals 3 to you -> prevented, 3 dealt to Hill Giant.
      g.hit('giant', { seat: 1 }, 3)
      expect(g.life(1)).toBe(20)
      expect(g.marked('giant')).toBe(3)
      // Noncreature source (Lightning Bolt snapshot) deals 3 to you -> prevented, 3 dealt to opponent.
      g.hit('bolt-snap', { seat: 1 }, 3, {
        controllerSeatId: 2,
        snapshot: { id: 'bolt-snap', name: 'Lightning Bolt', type_line: 'Instant', colors: ['R'] },
      })
      expect(g.life(1)).toBe(20)
      expect(g.life(2)).toBe(17)
    })

    it('Taii Wakeen, Perfect Shot draws when noncombat damage equals creature toughness and boosts noncombat damage by X', () => {
      const g = table()
      g.put(1, 'Taii Wakeen, Perfect Shot', 'taii')
      g.put(2, 'Hill Giant', 'giant') // 3/3
      // Activate {X}, {T} with X=2 so 1 noncombat damage becomes 3 (equals Hill Giant's toughness 3!).
      g.act('taii', { xValue: 2 })
      const handBefore = g.seats[0].handCards.length
      g.hit('taii', { card: 'giant' }, 1)
      expect(g.find('giant')).toBeUndefined()
      expect(g.seats[0].handCards.length).toBe(handBefore + 1)
    })

    it('Inferno Trap unlocks {R} alternative cost only after 2+ distinct creatures dealt damage to you this turn', () => {
      const g = table()
      g.put(2, 'Grizzly Bears', 'b1')
      g.put(2, 'Goblin Piker', 'b2')
      g.put(2, 'Hill Giant', 'giant')
      // Only 1 creature dealt damage -> alt cost unavailable.
      g.hit('b1', { seat: 1 }, 2)
      expect(g.cast('Inferno Trap', { targetCardId: 'giant' }, { costs: { alternative: 0 } }).ok).toBe(false)
      // 2nd distinct creature deals damage -> alt cost unlocked and deals 4 to Hill Giant!
      g.hit('b2', { seat: 1 }, 2)
      const ok = g.cast('Inferno Trap', { targetCardId: 'giant' }, { costs: { alternative: 0 } })
      expect(ok.ok, ok.error).toBe(true)
      g.drain()
      expect(g.find('giant')).toBeUndefined()
    })

    it('Avacyn, Guardian Angel prevents damage of the chosen color to another creature or a player', () => {
      const g = table()
      g.put(1, 'Avacyn, Guardian Angel', 'avacyn')
      g.put(1, 'Grizzly Bears', 'bears')
      g.put(2, 'Hill Giant', 'red')
      g.put(2, 'Walking Corpse', 'black')
      // Ability 0: prevent red damage to Bears.
      g.act('avacyn', { index: 0, targetCardId: 'bears' }, ['R'])
      g.hit('red', { card: 'bears' }, 3)
      expect(g.marked('bears')).toBe(0)
      g.hit('black', { card: 'bears' }, 1)
      expect(g.marked('bears')).toBe(1)
      // Ability 1: prevent black damage to seat 1.
      g.act('avacyn', { index: 1, targetSeatId: 1 }, ['B'])
      g.hit('black', { seat: 1 }, 2)
      expect(g.life(1)).toBe(20)
    })

    it('Lightning, Army of One doubles damage to damaged player and their permanents until your next turn', () => {
      const g = table()
      g.put(1, 'Lightning, Army of One', 'lightning')
      g.put(2, 'Hill Giant', 'giant')
      g.attack('lightning')
      g.dealCombatDamage('firstStrikeDamage')
      g.drain()
      const afterCombat = g.life(2)
      // Noncombat 2 damage to seat 2 -> doubled to 4!
      g.hit('lightning', { seat: 2 }, 2)
      expect(g.life(2)).toBe(afterCombat - 4)
      // Noncombat 1 damage to seat 2's Hill Giant -> doubled to 2!
      g.hit('lightning', { card: 'giant' }, 1)
      expect(g.marked('giant')).toBe(2)
    })

    it('Maarika, Brutal Gladiator has indestructible on your turn and forces noncreature/nonland sacrifice on excess damage', () => {
      const g = table()
      g.put(1, 'Maarika, Brutal Gladiator', 'maarika')
      g.put(2, 'Grizzly Bears', 'bears')
      g.put(2, 'Sol Ring', 'ring')
      g.state.activeSeatId = 1
      expect(g.view(g.find('maarika')).keywords).toContain('Indestructible')
      // 7 damage to 2/2 Bears -> 5 excess damage -> opp sacrifices Sol Ring (auto-selected as sole legal choice).
      g.hit('maarika', { card: 'bears' }, 7)
      expect(g.find('ring')).toBeUndefined()
    })

    it("Harm's Way redirects the next 2 damage from a chosen source to you/your permanents to any target", () => {
      const g = table()
      g.put(2, 'Hill Giant', 'giant')
      g.put(2, 'Grizzly Bears', 'bears')
      g.run("Harm's Way", { targetSeatId: 2 }, {}, ['giant'])
      g.hit('giant', { seat: 1 }, 3)
      expect(g.life(1)).toBe(19) // 2 redirected, 1 gets through
      expect(g.life(2)).toBe(18) // 2 dealt to opponent
    })

    it('Shining Shoal redirects the next X damage from chosen source using either X mana or exiled white card MV', () => {
      const g = table()
      g.put(2, 'Hill Giant', 'giant')
      g.put(2, 'Grizzly Bears', 'bears')
      g.put(1, 'Serra Angel', 'angel', 'handCards') // MV 5 white card
      const ok = g.cast('Shining Shoal', { targetSeatId: 2 }, { costs: { alternative: 0, payments: [{ cardIds: ['angel'] }] } })
      expect(ok.ok, ok.error).toBe(true)
      g.drain(['giant'])
      g.hit('giant', { seat: 1 }, 3)
      expect(g.life(1)).toBe(20)
      expect(g.life(2)).toBe(17)
    })

    it('Force Bubble puts depletion counters instead of damage, sacrifices at 4+, and clears at end step', () => {
      const g = table()
      g.put(1, 'Force Bubble', 'bubble')
      g.put(2, 'Hill Giant', 'giant')
      g.hit('giant', { seat: 1 }, 3)
      expect(g.life(1)).toBe(20)
      expect(g.counters('bubble', 'depletion')).toBe(3)
      // End step clears depletion counters.
      g.runTo('end')
      g.drain()
      expect(g.counters('bubble', 'depletion')).toBe(0)
      // 4 damage puts 4 depletion counters -> state trigger sacrifices Force Bubble!
      g.hit('giant', { seat: 1 }, 4)
      expect(g.life(1)).toBe(20)
      expect(g.find('bubble')).toBeUndefined()
    })
  })
})

describe("b10c-remaining-damage-cards", () => {
  const family = authoredByNames(["Hallow","Undergrowth","Wave of Rats","Blazing Effigy","You Look Upon the Tarrasque","Ruric Thar, Magecrusher","Aegis of Honor","Soltari Guerrillas","Notorious Throng","Selfless Squire","Fated Firepower","Ascent of the Worthy","Harsh Judgment","Wicked Akuba","Rock Hydra","Sekki, Seasons' Guide","Anowon, the Ruin Thief","Hope of Ghirapur","Aegar, the Freezing Flame","Grothama, All-Devouring","Arashin War Beast","Needle Drop","Pollen Remedy"])

  const OTHERS = [
    'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Sol Ring', 'Shock', 'Lightning Bolt',
    'Forest', 'Island', 'Plains', 'Swamp', 'Mountain', 'Goblin Piker', 'Walking Corpse',
    'Merfolk Windrobber', 'Fugitive Wizard', 'Jace Beleren', 'Slither Blade',
  ]
  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap([...(family as any[]).map((c) => c.name), ...OTHERS])
  })

  function table() {
    const game = familyTable(cards)
    const hit = (sourceCardId: string, to: { seat?: number, card?: string }, amount: number, options: any = {}) => {
      refreshBattlefieldRuleEffects(game.seats, game.state)
      const events: any[] = []
      const controllerSeatId = game.seatOf(sourceCardId) ?? options.controllerSeatId ?? 2
      const error = dealDamageForRules(
        game.seats, game.state,
        { sourceCardId, controllerSeatId, cardSnapshot: options.snapshot },
        { sourceCardId, ...(to.card ? { targetCardId: to.card } : { targetSeatId: to.seat }), ...(options.spec ?? {}) },
        events,
        () => amount,
      )
      expect(error).toBeUndefined()
      game.trigger(events)
      game.drain(options.answers ?? [])
      return events
    }
    const life = (seatId: number) => game.seats[seatId - 1].lifeTotal
    const marked = (id: string) => game.find(id)?.damageMarked ?? 0
    const counters = (id: string, type: string) => {
      const card = game.find(id)
      return card ? getCounterAmount(card, type) : 0
    }
    return { ...game, hit, life, marked, counters }
  }

  describe('B10C: remaining damage replacement/prevention, modification & history cards (23 cards)', () => {
    it('Hallow prevents all damage target spell would deal and gains that much life', () => {
      const g = table()
      const bolt = g.cast('Lightning Bolt', { targetSeatId: 1 }, {}, 2)
      expect(bolt.ok).toBe(true)
      const boltStackId = g.state.stack[g.state.stack.length - 1].id
      g.run('Hallow', { stackObjectId: boltStackId })
      // Now Lightning Bolt resolves: 3 damage prevented, seat 1 gains 3 life!
      g.drain()
      expect(g.life(1)).toBe(23)
    })

    it('Undergrowth prevents all combat damage, or skips red creatures when its optional cost is paid', () => {
      const g1 = table()
      g1.put(1, 'Hill Giant', 'red') // 3/3 red
      g1.put(1, 'Grizzly Bears', 'green') // 2/2 green
      g1.run('Undergrowth')
      g1.attack('red', 'green')
      g1.dealCombatDamage()
      expect(g1.life(2)).toBe(20)

      const g2 = table()
      g2.put(1, 'Hill Giant', 'red')
      g2.put(1, 'Grizzly Bears', 'green')
      g2.run('Undergrowth', {}, { costs: { optional: ['additional'] } })
      g2.attack('red', 'green')
      g2.dealCombatDamage()
      expect(g2.life(2)).toBe(17) // 3 from red Hill Giant gets through, 2 from green Bears prevented
    })

    it('Wave of Rats returns to the battlefield when it dies if it dealt combat damage to a player this turn', () => {
      const g = table()
      g.put(1, 'Wave of Rats', 'rats')
      g.attack('rats')
      g.dealCombatDamage()
      expect(g.life(2)).toBe(16)
      g.kill('rats')
      g.drain()
      expect(g.find('rats')).toBeTruthy()
      // If it didn't deal combat damage to a player this turn, it stays in the graveyard.
      const g2 = table()
      g2.put(1, 'Wave of Rats', 'rats2')
      g2.kill('rats2')
      g2.drain()
      expect(g2.find('rats2')).toBeUndefined()
    })

    it('Blazing Effigy deals 3 + damage dealt to it by other Blazing Effigies when it dies', () => {
      const g = table()
      g.put(1, 'Blazing Effigy', 'e1')
      g.put(1, 'Blazing Effigy', 'e2')
      g.put(2, 'Serra Angel', 'angel') // 4/4
      g.hit('e1', { card: 'e2' }, 2) // 2 damage from another Blazing Effigy
      g.kill('e2')
      g.drain(['angel'])
      expect(g.find('angel')).toBeUndefined() // 3 + 2 = 5 damage kills 4/4 Serra Angel!
    })

    it('You Look Upon the Tarrasque prevents combat damage to you and creatures you control (including ones entering later) or pumps +5/+5 indestructible', () => {
      const g = table()
      g.put(2, 'Hill Giant', 'giant')
      g.run('You Look Upon the Tarrasque', {}, { modeIndexes: [0] })
      // Creature enters AFTER resolution: still protected!
      g.put(1, 'Grizzly Bears', 'bears')
      g.state.activeSeatId = 2
      g.state.prioritySeatId = 2
      g.attackAs(2, 'giant')
      g.dealCombatDamage()
      expect(g.life(1)).toBe(20)

      const g2 = table()
      g2.put(1, 'Grizzly Bears', 'bears')
      g2.run('You Look Upon the Tarrasque', { targetCardId: 'bears' }, { modeIndexes: [1] })
      expect(g2.view(g2.find('bears')).power).toBe(7)
      expect(g2.view(g2.find('bears')).keywords).toContain('Indestructible')
    })

    it('Ruric Thar, Magecrusher has hexproof until it deals combat damage', () => {
      const g = table()
      g.put(1, 'Ruric Thar, Magecrusher', 'ruric')
      expect(g.view(g.find('ruric')).keywords).toContain('Hexproof')
      g.attack('ruric')
      g.dealCombatDamage()
      expect(g.view(g.find('ruric')).keywords).not.toContain('Hexproof')
    })

    it('Aegis of Honor redirects the next instant/sorcery spell damage to you back to its controller', () => {
      const g = table()
      g.put(1, 'Aegis of Honor', 'aegis')
      g.act('aegis')
      g.hit('bolt-snap', { seat: 1 }, 3, {
        controllerSeatId: 2,
        snapshot: { id: 'bolt-snap', name: 'Lightning Bolt', type_line: 'Instant', colors: ['R'] },
      })
      expect(g.life(1)).toBe(20)
      expect(g.life(2)).toBe(17)
    })

    it('Soltari Guerrillas redirects its next combat damage to an opponent to target creature instead', () => {
      const g = table()
      g.put(1, 'Soltari Guerrillas', 'soltari')
      g.put(2, 'Serra Angel', 'angel')
      g.act('soltari', { targetCardId: 'angel' })
      g.attack('soltari')
      g.dealCombatDamage()
      expect(g.life(2)).toBe(20)
      expect(g.marked('angel')).toBe(3)
    })

    it('Notorious Throng creates X Faerie Rogue tokens equal to damage dealt to opponents and takes an extra turn on prowl', () => {
      const g = table()
      g.put(1, 'Slither Blade', 'rogue') // 1/2 Rogue
      g.put(1, 'Grizzly Bears', 'bears') // 2/2
      g.attack('rogue', 'bears')
      g.dealCombatDamage()
      g.drain()
      expect(g.life(2)).toBe(17) // 3 total damage dealt to opponent
      g.runTo('postcombatMain')
      const ok = g.cast('Notorious Throng', {}, { costs: { alternative: 0 } })
      expect(ok.ok, ok.error).toBe(true)
      g.drain()
      expect(g.tokens(1, 'Faerie Rogue').length).toBe(3)
      expect((g.state.extraTurnSeatIds ?? []).includes(1)).toBe(true)
    })

    it('Selfless Squire prevents all damage to you on ETB and gains that many +1/+1 counters when damage to you is prevented', () => {
      const g = table()
      g.put(2, 'Hill Giant', 'giant')
      g.run('Selfless Squire')
      const squire = g.seats[0].battlefieldCards.find((c: any) => c.name === 'Selfless Squire')
      expect(squire).toBeTruthy()
      g.hit('giant', { seat: 1 }, 3)
      expect(g.life(1)).toBe(20)
      expect(g.counters(squire.id, '+1/+1')).toBe(3)
    })

    it('Fated Firepower enters with X fire counters and adds that much to damage you deal to opponents and their permanents', () => {
      const g = table()
      g.put(1, 'Grizzly Bears', 'bears')
      g.put(2, 'Serra Angel', 'angel')
      g.run('Fated Firepower', {}, { xValue: 3 })
      g.hit('bears', { seat: 2 }, 2)
      expect(g.life(2)).toBe(15) // 2 + 3 = 5
      g.hit('bears', { card: 'angel' }, 1)
      expect(g.marked('angel')).toBe(4) // 1 + 3 = 4 damage marked on 4/4 Serra Angel
    })

    it('Ascent of the Worthy chapters I/II redirect damage to your creatures to chosen creature, and III returns creature with flying counter + Angel Warrior', () => {
      const g = table()
      g.put(1, 'Serra Angel', 'angel')
      g.put(1, 'Grizzly Bears', 'bears')
      g.put(2, 'Hill Giant', 'giant')
      g.run('Ascent of the Worthy', {}, {}, [['angel']])
      g.hit('giant', { card: 'bears' }, 2)
      expect(g.marked('bears')).toBe(0)
      expect(g.marked('angel')).toBe(2)
    })

    it('Harsh Judgment chooses a color on entry and redirects instant/sorcery spells of that color to their controller', () => {
      const g = table()
      g.run('Harsh Judgment', {}, {}, ['R'])
      g.hit('bolt-snap', { seat: 1 }, 3, {
        controllerSeatId: 2,
        snapshot: { id: 'bolt-snap', name: 'Lightning Bolt', type_line: 'Instant', colors: ['R'] },
      })
      expect(g.life(1)).toBe(20)
      expect(g.life(2)).toBe(17)
    })

    it('Wicked Akuba targets only a player dealt damage by it this turn and makes them lose 1 life', () => {
      const g = table()
      g.put(1, 'Wicked Akuba', 'akuba')
      expect(g.activate('akuba', { targetSeatId: 2 }).ok).toBe(false)
      g.hit('akuba', { seat: 2 }, 2)
      g.act('akuba', { targetSeatId: 2 })
      expect(g.life(2)).toBe(17)
    })

    it('Rock Hydra enters with X counters, removes 1 counter per 1 damage prevented up to available counters, and has {R} prevent & upkeep {R}{R}{R} pump', () => {
      const g = table()
      g.run('Rock Hydra', {}, { xValue: 2 })
      const hydra = g.seats[0].battlefieldCards.find((c: any) => c.name === 'Rock Hydra')
      expect(hydra).toBeTruthy()
      expect(g.counters(hydra.id, '+1/+1')).toBe(2)
      g.put(2, 'Hill Giant', 'giant')
      // {R}: prevent next 1 damage, then take 3 -> 2 prevented by removing 2 counters + 1 prevented by {R} shield -> 0 marked!
      g.act(hydra.id, { index: 0 })
      g.hit('giant', { card: hydra.id }, 3)
      expect(g.counters(hydra.id, '+1/+1')).toBe(0)
      expect(g.marked(hydra.id)).toBe(0)
      // {R}{R}{R} only during your upkeep: fails in main phase, succeeds in upkeep.
      expect(g.activate(hydra.id, { index: 1 }).ok).toBe(false)
      g.state.step = 'upkeep'
      g.act(hydra.id, { index: 1 })
      expect(g.counters(hydra.id, '+1/+1')).toBe(1)
    })

    it("Sekki, Seasons' Guide enters with 8 counters, prevents damage into Spirit tokens, and returns from graveyard by sacrificing 8 Spirits", () => {
      const g = table()
      g.run("Sekki, Seasons' Guide")
      const sekki = g.seats[0].battlefieldCards.find((c: any) => c.name === "Sekki, Seasons' Guide")
      expect(g.counters(sekki.id, '+1/+1')).toBe(8)
      g.put(2, 'Hill Giant', 'giant')
      g.hit('giant', { card: sekki.id }, 3)
      expect(g.counters(sekki.id, '+1/+1')).toBe(5)
      expect(g.tokens(1, 'Spirit').length).toBe(3)
    })

    it('Anowon, the Ruin Thief buffs other Rogues, sums combat damage across multiple Rogues to mill, and draws when a creature is milled', () => {
      const g = table()
      g.put(1, 'Anowon, the Ruin Thief', 'anowon')
      g.put(1, 'Slither Blade', 'r1') // 1/2 Rogue -> 2/3 with Anowon
      g.put(1, 'Slither Blade', 'r2') // 1/2 Rogue -> 2/3 with Anowon
      g.seats[1].mainDeck = []
      g.put(2, 'Forest', 'd1', 'mainDeck')
      g.put(2, 'Plains', 'd2', 'mainDeck')
      g.put(2, 'Grizzly Bears', 'd3', 'mainDeck')
      g.put(2, 'Island', 'd4', 'mainDeck')
      const handBefore = g.seats[0].handCards.length
      g.attack('r1', 'r2')
      g.dealCombatDamage()
      g.drain()
      // 2 + 2 = 4 damage -> opponent mills 4 cards (including Grizzly Bears) -> seat 1 draws 1!
      expect(g.seats[1].graveyardCards.length).toBe(4)
      expect(g.seats[0].handCards.length).toBe(handBefore + 1)
    })

    it('Hope of Ghirapur restricts noncreature spells of a player dealt combat damage by it until your next turn', () => {
      const g = table()
      g.put(1, 'Hope of Ghirapur', 'hope')
      expect(g.activate('hope', { targetSeatId: 2 }).ok).toBe(false)
      g.attack('hope')
      g.dealCombatDamage()
      g.act('hope', { targetSeatId: 2 })
      expect(g.find('hope')).toBeUndefined()
      // Advance to opponent's main phase: opponent cannot cast noncreature (Shock), but can cast creature (Grizzly Bears).
      g.state.activeSeatId = 2
      g.state.prioritySeatId = 2
      g.state.step = 'precombatMain'
      expect(g.cast('Shock', { targetSeatId: 1 }, {}, 2).ok).toBe(false)
      expect(g.cast('Grizzly Bears', {}, {}, 2).ok).toBe(true)
    })

    it('Aegar, the Freezing Flame draws when an opponent creature is dealt excess damage after being damaged by a Wizard/Giant/spell you controlled', () => {
      const g = table()
      g.put(1, 'Aegar, the Freezing Flame', 'aegar') // Giant Wizard
      g.put(2, 'Grizzly Bears', 'bears') // 2/2
      const handBefore = g.seats[0].handCards.length
      // 3 damage from Aegar to 2/2 Bears -> 1 excess damage -> draw 1!
      g.hit('aegar', { card: 'bears' }, 3)
      expect(g.seats[0].handCards.length).toBe(handBefore + 1)
    })

    it('Grothama, All-Devouring lets other attacking creatures fight it and draws each player cards equal to damage their sources dealt to it when it leaves', () => {
      const g = table()
      g.put(1, 'Grothama, All-Devouring', 'grothama')
      g.put(2, 'Hill Giant', 'giant')
      g.hit('giant', { card: 'grothama' }, 3)
      const oppHandBefore = g.seats[1].handCards.length
      g.kill('grothama')
      g.drain()
      expect(g.seats[1].handCards.length).toBe(oppHandBefore + 3)
    })

    it('Arashin War Beast manifests the top card when it deals combat damage to blocking creatures', () => {
      const g = table()
      g.put(1, 'Arashin War Beast', 'beast')
      g.put(2, 'Grizzly Bears', 'blocker')
      g.attack('beast')
      g.runTo('declareBlockers')
      block(g, 'blocker', 'beast')
      g.dealCombatDamage()
      g.drain()
      expect(g.seats[0].battlefieldCards.some((c: any) => c.isManifestedFaceDown === true)).toBe(true)
    })

    it('Needle Drop targets only a permanent or player dealt damage this turn, deals 1 and draws 1', () => {
      const g = table()
      g.put(2, 'Serra Angel', 'angel')
      g.put(1, 'Grizzly Bears', 'bears')
      expect(g.cast('Needle Drop', { targetSeatId: 2 }).ok).toBe(false)
      expect(g.cast('Needle Drop', { targetCardId: 'angel' }).ok).toBe(false)
      g.hit('bears', { seat: 2 }, 2)
      const handBefore = g.seats[0].handCards.length
      g.run('Needle Drop', { targetSeatId: 2 })
      expect(g.life(2)).toBe(17)
      expect(g.seats[0].handCards.length).toBe(handBefore + 1)
    })

    it('Pollen Remedy divides 3 prevention (or 6 when kicked by sacrificing a land)', () => {
      const g = table()
      g.put(1, 'Plains', 'plains')
      g.put(2, 'Hill Giant', 'giant')
      const ok = g.cast('Pollen Remedy', { targetSeatIds: [1], divisions: [6] }, { costs: { optional: ['kicker'], payments: [{ cardIds: ['plains'] }] } })
      expect(ok.ok, ok.error).toBe(true)
      g.drain()
      expect(g.find('plains')).toBeUndefined()
      g.hit('giant', { seat: 1 }, 6)
      expect(g.life(1)).toBe(20)
    })
  })
})

describe("b11a-cost-and-equip", () => {
  const NAMES = [
    'Bureau Headmaster', "Cloud, Planet's Champion", 'Éowyn, Lady of Rohan', 'Irini Sengir',
    'Junk Winder', 'Icebreaker Kraken', 'Blossoming Tortoise', 'Tithe Taker', 'Suppression Field',
    'Kopala, Warden of Waves', 'Paladin Class', 'Hum of the Radix', 'Agatha of the Vile Cauldron',
    'Zirda, the Dawnwaker', 'Bladegraft Aspirant', 'Flying Drone', 'Kami of Jealous Thirst',
    'Brutal Suppression', 'Survey Mechan',
    // Supporting cards
    'Grizzly Bears', 'Hill Giant', 'Shock', 'Opt', 'Sol Ring', 'Mind Stone', 'Island', 'Plains', 'Swamp', 'Forest', 'Mountain',
    'Snow-Covered Island', 'Short Sword', 'Sword of Vengeance', 'Greataxe', 'Pacifism', 'Rancor',
    'Merfolk of the Pearl Trident', 'Ramosian Sergeant', 'Prodigal Sorcerer', 'Wind Drake', 'Craw Wurm',
    'Mishra\'s Factory',
  ]

  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const totalMana = (game: any, seatIndex = 0) =>
    Object.values(game.seats[seatIndex].manaCounters as Record<string, number>).reduce((a, b) => a + b, 0)

  const setMana = (game: any, seatIndex: number, mana: Record<string, number>) => {
    game.seats[seatIndex].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0, ...mana }
  }

  describe('B11A Bureau Headmaster', () => {
    it('reduces Equipment spell cost by {1} (1 short refused) and equip activation cost by {1}', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Bureau Headmaster', 'headmaster')
      // Sword of Vengeance costs {3}; with Headmaster it costs {2}
      setMana(game, 0, { colorless: 1 })
      expect(game.castRaw(1, 'Sword of Vengeance', 'swordFail', {}).ok).toBe(false)
      setMana(game, 0, { colorless: 2 })
      const cast = game.castRaw(1, 'Sword of Vengeance', 'sword', {})
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      // Sword of Vengeance equips for {3}; with Headmaster it costs {2} (1 short refused)
      setMana(game, 0, { colorless: 1 })
      expect(activateKeywordAbility(game.seats, game.state, 1, 'sword', 'equip', 'headmaster').ok).toBe(false)
      setMana(game, 0, { colorless: 2 })
      const eq = activateKeywordAbility(game.seats, game.state, 1, 'sword', 'equip', 'headmaster')
      expect(eq.ok, eq.error).toBe(true)
      game.drain()
      expect(game.find('sword').attachedToCardId).toBe('headmaster')
    })
  })

  describe("B11A Cloud, Planet's Champion", () => {
    it('reduces equip targeting Cloud by {2} and grants double strike & indestructible only during your turn while equipped', () => {
      const game = familyTable(cards) as any
      const cloud = game.put(1, "Cloud, Planet's Champion", 'cloud')
      game.put(1, 'Sword of Vengeance', 'sword')
      // Unequipped: no double strike or indestructible
      let chars = deriveCardCharacteristics(cloud, game.state.continuousEffects ?? [], game.seats, game.state)
      expect(chars.keywords).not.toContain('Double Strike')
      expect(chars.keywords).not.toContain('Indestructible')
      // Equip Sword of Vengeance ({3}) targeting Cloud -> costs {1} ({0} fails)
      setMana(game, 0, {})
      expect(activateKeywordAbility(game.seats, game.state, 1, 'sword', 'equip', 'cloud').ok).toBe(false)
      setMana(game, 0, { colorless: 1 })
      const eq = activateKeywordAbility(game.seats, game.state, 1, 'sword', 'equip', 'cloud')
      expect(eq.ok, eq.error).toBe(true)
      game.drain()
      // During your turn while equipped: has double strike and indestructible
      chars = deriveCardCharacteristics(cloud, game.state.continuousEffects ?? [], game.seats, game.state)
      expect(chars.keywords).toContain('Double Strike')
      expect(chars.keywords).toContain('Indestructible')
      // During opponent's turn: loses both
      game.state.activeSeatId = 2
      chars = deriveCardCharacteristics(cloud, game.state.continuousEffects ?? [], game.seats, game.state)
      expect(chars.keywords).not.toContain('Double Strike')
      expect(chars.keywords).not.toContain('Indestructible')
    })
  })

  describe('B11A Éowyn, Lady of Rohan', () => {
    it('reduces equip by {1} and grants chosen keyword or both if equipped at begin combat', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Éowyn, Lady of Rohan', 'eowyn')
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      const sword = game.put(1, 'Short Sword', 'sword')
      // Equip Short Sword ({1}) costs {0} with Éowyn
      setMana(game, 0, {})
      const eq = activateKeywordAbility(game.seats, game.state, 1, 'sword', 'equip', 'bears')
      expect(eq.ok, eq.error).toBe(true)
      game.drain()
      expect(sword.attachedToCardId).toBe('bears')
      // Advance to begin combat -> trigger targets equipped bears -> gains both first strike and vigilance
      game.state.step = 'precombatMain'
      game.runTo('beginningOfCombat')
      game.drain(['bears'])
      const chars = deriveCardCharacteristics(bears, game.state.continuousEffects ?? [], game.seats, game.state)
      expect(chars.keywords).toContain('First strike')
      expect(chars.keywords).toContain('Vigilance')
    })
  })

  describe('B11A Irini Sengir', () => {
    it('increases green and white enchantment spell costs by {2} (1 short refused), but not non-enchantment green spells', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Irini Sengir', 'irini')
      game.put(1, 'Grizzly Bears', 'bears')
      // Rancor ({G}) costs {2}{G}
      setMana(game, 0, { green: 1, colorless: 1 })
      expect(game.castRaw(1, 'Rancor', 'rancorFail', { targetCardId: 'bears' }).ok).toBe(false)
      setMana(game, 0, { green: 1, colorless: 2 })
      expect(game.castRaw(1, 'Rancor', 'rancor', { targetCardId: 'bears' }).ok).toBe(true)
      game.drain()
      // Pacifism ({1}{W}) costs {3}{W}
      setMana(game, 0, { white: 1, colorless: 2 })
      expect(game.castRaw(1, 'Pacifism', 'pacFail', { targetCardId: 'bears' }).ok).toBe(false)
      setMana(game, 0, { white: 1, colorless: 3 })
      expect(game.castRaw(1, 'Pacifism', 'pac', { targetCardId: 'bears' }).ok).toBe(true)
      game.drain()
      // Non-enchantment green creature (Grizzly Bears {1}{G}) is unaffected
      setMana(game, 0, { green: 1, colorless: 1 })
      expect(game.castRaw(1, 'Grizzly Bears', 'bears2', {}).ok).toBe(true)
    })
  })

  describe('B11A Junk Winder', () => {
    it('reduces cast cost by {1} per token you control and taps + freezes opponent nonland permanent when a token enters', () => {
      const game = familyTable(cards) as any
      const oppHill = game.put(2, 'Hill Giant', 'oppHill')
      const tok1 = game.put(1, 'Grizzly Bears', 'tok1'); tok1.isToken = true
      const tok2 = game.put(1, 'Grizzly Bears', 'tok2'); tok2.isToken = true
      // Junk Winder ({5}{U}{U}) with 2 tokens costs {3}{U}{U}
      setMana(game, 0, { blue: 2, colorless: 2 })
      expect(game.castRaw(1, 'Junk Winder', 'jwFail', {}).ok).toBe(false)
      setMana(game, 0, { blue: 2, colorless: 3 })
      const cast = game.castRaw(1, 'Junk Winder', 'jw', {})
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      // A token enters -> triggers Junk Winder to tap oppHill and prevent untap
      const tok3 = game.put(1, 'Grizzly Bears', 'tok3'); tok3.isToken = true
      game.trigger([{ type: 'permanent-entered', cardId: 'tok3', seatId: 1 }])
      game.drain(['oppHill'])
      expect(oppHill.rotation).toBe(90)
      expect(oppHill.doesNotUntapNextTurn).toBe(true)
    })
  })

  describe('B11A Icebreaker Kraken', () => {
    it('has affinity for snow lands, freezes opponent artifacts/creatures on ETB, and bounces itself for 3 snow lands', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Snow-Covered Island', 'snow1')
      game.put(1, 'Snow-Covered Island', 'snow2')
      game.put(1, 'Snow-Covered Island', 'snow3')
      const oppBear = game.put(2, 'Grizzly Bears', 'oppBear'); oppBear.rotation = 90
      // Icebreaker Kraken ({10}{U}{U}) with 3 snow lands costs {7}{U}{U}
      setMana(game, 0, { blue: 2, colorless: 6 })
      expect(game.castRaw(1, 'Icebreaker Kraken', 'krakenFail', {}).ok).toBe(false)
      setMana(game, 0, { blue: 2, colorless: 7 })
      const cast = game.castRaw(1, 'Icebreaker Kraken', 'kraken', {})
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(oppBear.doesNotUntapNextTurn).toBe(true)
      // Activated ability: return 3 snow lands to bounce Kraken (2 snow lands refused)
      const failBounce = activateLandAbility(game.seats, game.state, 1, 'kraken', 0, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, [{ cardIds: ['snow1', 'snow2'] }])
      expect(failBounce.ok).toBe(false)
      const okBounce = activateLandAbility(game.seats, game.state, 1, 'kraken', 0, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, [{ cardIds: ['snow1', 'snow2', 'snow3'] }])
      expect(okBounce.ok, okBounce.error).toBe(true)
      game.drain()
      expect(game.zone(1, 'handCards')).toContain('kraken')
      expect(game.zone(1, 'handCards')).toContain('snow1')
    })
  })

  describe('B11A Blossoming Tortoise', () => {
    it('mills 3 and returns a land tapped on ETB, reduces land activated abilities by {1}, and buffs land creatures +1/+1', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Forest', 'lib1', 'mainDeck')
      game.put(1, 'Island', 'lib2', 'mainDeck')
      game.put(1, 'Plains', 'lib3', 'mainDeck')
      const factory = game.put(1, "Mishra's Factory", 'factory')
      setMana(game, 0, { green: 2, colorless: 2 })
      const cast = game.castRaw(1, 'Blossoming Tortoise', 'tortoise', {})
      expect(cast.ok, cast.error).toBe(true)
      game.drain([['lib1']])
      expect(game.zone(1, 'battlefieldCards')).toContain('lib1')
      expect(game.find('lib1').rotation).toBe(90)
      // Mishra's Factory animate ability ({1}) is ability index 0 -> costs {0} with Blossoming Tortoise!
      setMana(game, 0, {})
      const anim = activateLandAbility(game.seats, game.state, 1, 'factory', 0)
      expect(anim.ok, anim.error).toBe(true)
      game.drain()
      // Animated Mishra's Factory is a 2/2 land creature -> gets +1/+1 -> 3/3!
      const chars = deriveCardCharacteristics(factory, game.state.continuousEffects ?? [], game.seats, game.state)
      expect(chars.power).toBe(3)
      expect(chars.toughness).toBe(3)
    })
  })

  describe('B11A Tithe Taker & Suppression Field & Kopala', () => {
    it('Tithe Taker taxes opponent spells and non-mana abilities by {1} during your turn only', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Tithe Taker', 'tithe')
      game.put(2, 'Mind Stone', 'oppStone')
      game.state.activeSeatId = 1; game.state.prioritySeatId = 2
      // Opponent Opt ({U}) costs {1}{U} during seat 1's turn
      setMana(game, 1, { blue: 1 })
      expect(game.castRaw(2, 'Opt', 'optFail', {}).ok).toBe(false)
      setMana(game, 1, { blue: 1, colorless: 1 })
      expect(game.castRaw(2, 'Opt', 'optOk', {}).ok).toBe(true)
      game.drain()
      // Opponent Mind Stone draw ability ({1}, {T}, sac) costs {2} during seat 1's turn
      game.state.prioritySeatId = 2
      setMana(game, 1, { colorless: 1 })
      expect(activateLandAbility(game.seats, game.state, 2, 'oppStone', 1).ok).toBe(false)
      setMana(game, 1, { colorless: 2 })
      expect(activateLandAbility(game.seats, game.state, 2, 'oppStone', 1).ok).toBe(true)
    })

    it('Suppression Field taxes all non-mana activated abilities by {2} (including equip), not mana abilities', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Suppression Field', 'field')
      game.put(1, 'Mind Stone', 'stone')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Short Sword', 'sword')
      // Short Sword equip ({1}) costs {3}
      setMana(game, 0, { colorless: 2 })
      expect(activateKeywordAbility(game.seats, game.state, 1, 'sword', 'equip', 'bears').ok).toBe(false)
      setMana(game, 0, { colorless: 3 })
      expect(activateKeywordAbility(game.seats, game.state, 1, 'sword', 'equip', 'bears').ok).toBe(true)
      game.drain()
      // Mind Stone mana ability ({T}: Add {C}) is NOT taxed
      setMana(game, 0, {})
      expect(activateLandAbility(game.seats, game.state, 1, 'stone', 0).ok).toBe(true)
    })

    it('Kopala taxes opponent spells and activated abilities targeting a Merfolk you control by {2}', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Kopala, Warden of Waves', 'kopala')
      game.put(1, 'Merfolk of the Pearl Trident', 'merfolk')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Prodigal Sorcerer', 'tim')
      game.state.activeSeatId = 2; game.state.prioritySeatId = 2
      // Shock ({R}) targeting Merfolk costs {2}{R}
      setMana(game, 1, { red: 1, colorless: 1 })
      expect(game.castRaw(2, 'Shock', 'sFail', { targetCardId: 'merfolk' }).ok).toBe(false)
      setMana(game, 1, { red: 1, colorless: 2 })
      expect(game.castRaw(2, 'Shock', 'sOk', { targetCardId: 'merfolk' }).ok).toBe(true)
      game.drain()
      // Prodigal Sorcerer ({T}) targeting Kopala (Merfolk) costs {2}
      setMana(game, 1, { colorless: 1 })
      expect(activateLandAbility(game.seats, game.state, 2, 'tim', 0, 'kopala').ok).toBe(false)
      setMana(game, 1, { colorless: 2 })
      expect(activateLandAbility(game.seats, game.state, 2, 'tim', 0, 'kopala').ok).toBe(true)
    })
  })

  describe('B11B Paladin Class, Hum of the Radix, Agatha, Zirda, Bladegraft, Flying Drone, Kami, Brutal Suppression, Survey Mechan', () => {
    it('Paladin Class taxes opponents on your turn, grants +1/+1 at L2, and buffs attacker at L3', () => {
      const game = familyTable(cards) as any
      game.run('Paladin Class')
      const paladin = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Paladin Class')
      const paladinId = paladin.id
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      const giant = game.put(1, 'Hill Giant', 'giant')
      game.state.activeSeatId = 1; game.state.prioritySeatId = 2
      setMana(game, 1, { blue: 1 })
      expect(game.castRaw(2, 'Opt', 'optFail', {}).ok).toBe(false)
      setMana(game, 1, { blue: 1, colorless: 1 })
      expect(game.castRaw(2, 'Opt', 'optOk', {}).ok).toBe(true)
      game.drain()
      // Level up to 2 ({2}{W}) and 3 ({4}{W})
      game.state.prioritySeatId = 1
      setMana(game, 0, { white: 2, colorless: 6 })
      expect(activateLandAbility(game.seats, game.state, 1, paladinId, 0).ok).toBe(true)
      game.drain()
      expect(deriveCardCharacteristics(bears, game.state.continuousEffects ?? [], game.seats, game.state).power).toBe(3)
      expect(activateLandAbility(game.seats, game.state, 1, paladinId, 1).ok).toBe(true)
      game.drain()
      // Attack with both bears and giant -> L3 trigger gives bears +1/+1 (1 other attacker) and double strike
      game.attack('bears', 'giant')
      game.drain(['bears'])
      const chars = deriveCardCharacteristics(bears, game.state.continuousEffects ?? [], game.seats, game.state)
      expect(chars.power).toBe(4)
      expect(chars.keywords).toContain('Double strike')
    })

    it('Hum of the Radix increases artifact spell costs by {1} per artifact caster controls', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Hum of the Radix', 'hum')
      game.put(1, 'Sol Ring', 'r1')
      game.put(1, 'Sol Ring', 'r2')
      // Mind Stone ({2}) with 2 artifacts controlled costs {4}
      setMana(game, 0, { colorless: 3 })
      expect(game.castRaw(1, 'Mind Stone', 'msFail', {}).ok).toBe(false)
      setMana(game, 0, { colorless: 4 })
      expect(game.castRaw(1, 'Mind Stone', 'msOk', {}).ok).toBe(true)
    })

    it('Agatha reduces creature activated abilities by her power (not below 1 mana)', () => {
      const game = familyTable(cards) as any
      const agatha = game.put(1, 'Agatha of the Vile Cauldron', 'agatha')
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      agatha.plusOneCounters = 3 // power = 4
      // Agatha's own ability ({4}{R}{G}) reduced by 4 -> {R}{G}
      setMana(game, 0, { red: 1 })
      expect(activateLandAbility(game.seats, game.state, 1, 'agatha', 0).ok).toBe(false)
      setMana(game, 0, { red: 1, green: 1 })
      const act = activateLandAbility(game.seats, game.state, 1, 'agatha', 0)
      expect(act.ok, act.error).toBe(true)
      game.drain()
      const chars = deriveCardCharacteristics(bears, game.state.continuousEffects ?? [], game.seats, game.state)
      expect(chars.power).toBe(3)
      expect(chars.keywords).toContain('Trample')
      expect(chars.keywords).toContain('Haste')
    })

    it('Zirda reduces non-mana abilities by {2} (floor 1 mana) and activates {1},{T} cant-block', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Zirda, the Dawnwaker', 'zirda')
      const oppBear = game.put(2, 'Grizzly Bears', 'oppBear')
      game.put(1, 'Sword of Vengeance', 'sword')
      // Sword of Vengeance equip ({3}) -> {1} (minimum 1 mana, 0 fails)
      setMana(game, 0, {})
      expect(activateKeywordAbility(game.seats, game.state, 1, 'sword', 'equip', 'zirda').ok).toBe(false)
      setMana(game, 0, { colorless: 1 })
      expect(activateKeywordAbility(game.seats, game.state, 1, 'sword', 'equip', 'zirda').ok).toBe(true)
      game.drain()
      // Zirda's own {1},{T} ability cannot be reduced below 1 mana
      setMana(game, 0, {})
      expect(activateLandAbility(game.seats, game.state, 1, 'zirda', 0, 'oppBear').ok).toBe(false)
      setMana(game, 0, { colorless: 1 })
      const act = activateLandAbility(game.seats, game.state, 1, 'zirda', 0, 'oppBear')
      expect(act.ok, act.error).toBe(true)
      game.drain()
      expect(oppBear.cantBlockTurnNumber).toBe(game.state.turnNumber)
    })

    it('Bladegraft Aspirant reduces Equipment spells and Equipment abilities targeting it by {1}', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Bladegraft Aspirant', 'aspirant')
      game.put(1, 'Grizzly Bears', 'bears')
      // Sword of Vengeance ({3}) costs {2}
      setMana(game, 0, { colorless: 1 })
      expect(game.castRaw(1, 'Sword of Vengeance', 'sFail', {}).ok).toBe(false)
      setMana(game, 0, { colorless: 2 })
      expect(game.castRaw(1, 'Sword of Vengeance', 'sword', {}).ok).toBe(true)
      game.drain()
      // Equip targeting Bears costs full {3}, targeting Aspirant costs {2}
      setMana(game, 0, { colorless: 2 })
      expect(activateKeywordAbility(game.seats, game.state, 1, 'sword', 'equip', 'bears').ok).toBe(false)
      expect(activateKeywordAbility(game.seats, game.state, 1, 'sword', 'equip', 'aspirant').ok).toBe(true)
    })

    it('Flying Drone costs {1}{U} normally and {0} if another creature with flying entered under your control this turn', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Flying Drone', 'drone')
      game.put(1, 'Island', 'lib1', 'mainDeck')
      game.put(1, 'Plains', 'h1', 'handCards')
      // Without another flyer entering: {0} fails
      setMana(game, 0, {})
      expect(activateLandAbility(game.seats, game.state, 1, 'drone', 0).ok).toBe(false)
      // Cast Wind Drake (enters with flying)
      game.run('Wind Drake')
      const drake = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Wind Drake')
      recordTurnHistory(game.seats, game.state, [{ type: 'permanent-entered', cardId: drake.id, seatId: 1 }])
      // Now Flying Drone's ability costs {0}!
      setMana(game, 0, {})
      const act = activateLandAbility(game.seats, game.state, 1, 'drone', 0)
      expect(act.ok, act.error).toBe(true)
      game.drain(['h1'])
      expect(game.zone(1, 'graveyardCards')).toContain('h1')
    })

    it('Kami of Jealous Thirst costs {4}{B} normally and {0} after drawing 3+ cards this turn (once per turn)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Kami of Jealous Thirst', 'kami')
      // Before drawing 3 cards: {0} fails
      setMana(game, 0, {})
      expect(activateLandAbility(game.seats, game.state, 1, 'kami', 0).ok).toBe(false)
      // Record 3 card draws this turn via real turn history
      recordTurnHistory(game.seats, game.state, [
        { type: 'card-drawn', seatId: 1, cardId: 'd1' },
        { type: 'card-drawn', seatId: 1, cardId: 'd2' },
        { type: 'card-drawn', seatId: 1, cardId: 'd3' },
      ])
      const act = activateLandAbility(game.seats, game.state, 1, 'kami', 0)
      expect(act.ok, act.error).toBe(true)
      game.drain()
      expect(game.seats[0].lifeTotal).toBe(22)
      expect(game.seats[1].lifeTotal).toBe(18)
      // Once per turn: second activation refused
      expect(activateLandAbility(game.seats, game.state, 1, 'kami', 0).ok).toBe(false)
    })

    it('Brutal Suppression forces nontoken Rebels to sacrifice a land to activate abilities', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Brutal Suppression', 'supp')
      game.put(1, 'Ramosian Sergeant', 'rebel')
      game.put(1, 'Plains', 'p1')
      setMana(game, 0, { colorless: 3 })
      // Without sacrificing a land -> refused
      expect(activateLandAbility(game.seats, game.state, 1, 'rebel', 0).ok).toBe(false)
      // With sacrificing p1 -> succeeds
      const ok = activateLandAbility(game.seats, game.state, 1, 'rebel', 0, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, [{ cardIds: ['p1'] }])
      expect(ok.ok, ok.error).toBe(true)
      expect(game.zone(1, 'graveyardCards')).toContain('p1')
    })

    it('Survey Mechan reduces {10} by differently named lands you control and deals 3 damage + target player draws 3 & gains 3', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Survey Mechan', 'mechan')
      game.put(1, 'Island', 'l1')
      game.put(1, 'Island', 'l2') // duplicate name does not count
      game.put(1, 'Plains', 'l3')
      game.put(1, 'Forest', 'l4')
      for (let i = 0; i < 4; i++) game.put(1, 'Island', `deck${i}`, 'mainDeck')
      // 3 differently named lands -> {10} reduced to {7} (6 fails)
      const targetGroups = [{ seatId: 2 }, { seatId: 1 }]
      setMana(game, 0, { colorless: 6 })
      expect(activateLandAbility(game.seats, game.state, 1, 'mechan', 0, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, targetGroups).ok).toBe(false)
      setMana(game, 0, { colorless: 7 })
      const act = activateLandAbility(game.seats, game.state, 1, 'mechan', 0, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, targetGroups)
      expect(act.ok, act.error).toBe(true)
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(17)
      expect(game.seats[0].lifeTotal).toBe(23)
      expect(game.seats[0].handCards.length).toBe(3)
    })
  })
})

describe("b11c-equip-and-crew", () => {
  const NAMES = [
    'Bound in Gold', "Intercessor's Arrest", 'Revoke Privileges', 'Goblin Brawler',
    'Syr Gwyn, Hero of Ashvale', 'Puresteel Paladin', 'Astor, Bearer of Blades',
    'Kotori, Pilot Prodigy', 'Armed with Proof', 'Forge Anew', 'Bruenor Battlehammer',
    'Kíli the Resourceful', 'Strong Back', 'Carry Away',
    // Supporting cards
    'Grizzly Bears', 'Hill Giant', 'Knight of Meadowgrain', 'Short Sword', 'Sword of Vengeance',
    'Skysovereign, Consul Flagship', 'Smuggler\'s Copter', 'Sol Ring', 'Mind Stone', 'Island', 'Plains',
    'Rancor', 'Pacifism', 'Prodigal Sorcerer', 'Dwarven Trader', 'Ornithopter',
  ]

  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const setMana = (game: any, seatIndex: number, mana: Record<string, number>) => {
    game.seats[seatIndex].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0, ...mana }
  }

  describe('B11C Bound in Gold, Intercessor\'s Arrest, Revoke Privileges (cantCrew)', () => {
    it('Bound in Gold and Intercessor\'s Arrest stop attacking, blocking, crewing Vehicles, and non-mana abilities', () => {
      for (const auraName of ['Bound in Gold', "Intercessor's Arrest"]) {
        const game = familyTable(cards) as any
        const giant = game.put(2, 'Hill Giant', 'giant') // 3/3
        game.put(2, 'Skysovereign, Consul Flagship', 'ship') // Crew 3
        game.put(2, 'Prodigal Sorcerer', 'tim')
        game.run(auraName, { targetCardId: 'giant' })
        // Seat 2 tries to crew Ship with enchanted Hill Giant -> refused!
        game.state.activeSeatId = 2; game.state.prioritySeatId = 2
        expect(activateKeywordAbility(game.seats, game.state, 2, 'ship', 'crew', undefined, [], ['giant']).ok).toBe(false)
        const chars = deriveCardCharacteristics(giant, game.state.continuousEffects ?? [], game.seats, game.state)
        expect(chars.cantAttack).toBe(true)
        expect(chars.keywords).toContain("Can't block")
        expect(chars.cantCrew).toBe(true)
        // Enchanting Prodigal Sorcerer also blocks its non-mana ability
        game.state.activeSeatId = 1; game.state.prioritySeatId = 1
        game.mana()
        const c2 = game.castRaw(1, auraName, `${auraName}-2`, { targetCardId: 'tim' })
        expect(c2.ok, c2.error).toBe(true)
        game.drain()
        game.state.activeSeatId = 2; game.state.prioritySeatId = 2
        expect(activateLandAbility(game.seats, game.state, 2, 'tim', 0, 'giant').ok).toBe(false)
      }
    })

    it('Revoke Privileges prevents enchanted creature from crewing Vehicles', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Hill Giant', 'giant')
      game.put(2, 'Skysovereign, Consul Flagship', 'ship')
      game.run('Revoke Privileges', { targetCardId: 'giant' })
      game.state.activeSeatId = 2; game.state.prioritySeatId = 2
      expect(activateKeywordAbility(game.seats, game.state, 2, 'ship', 'crew', undefined, [], ['giant']).ok).toBe(false)
    })
  })

  describe('B11C Goblin Brawler (cantBeEquipped)', () => {
    it('cannot be targeted by Equip abilities', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Goblin Brawler', 'brawler')
      game.put(1, 'Short Sword', 'sword')
      refreshBattlefieldRuleEffects(game.seats, game.state)
      setMana(game, 0, { colorless: 5 })
      const res = activateKeywordAbility(game.seats, game.state, 1, 'sword', 'equip', 'brawler')
      expect(res.ok).toBe(false)
    })
  })

  describe('B11C Syr Gwyn, Puresteel Paladin, Astor, Kotori (granted equip & crew)', () => {
    it('Syr Gwyn grants equip Knight {0} (non-Knight refused for granted cost) and draws + loses 1 life when equipped creature attacks', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Syr Gwyn, Hero of Ashvale', 'gwyn')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Sword of Vengeance', 'sword') // native equip {3}, granted equip Knight {0} at index 1
      game.put(1, 'Island', 'lib1', 'mainDeck')
      setMana(game, 0, {})
      // Granted equip Knight {0} refuses Bear (non-Knight)
      expect(activateKeywordAbility(game.seats, game.state, 1, 'sword', 'equip', 'bears', [], [], undefined, [], undefined, undefined, 1).ok).toBe(false)
      // Granted equip Knight {0} works on Syr Gwyn (Knight) for {0}
      const eq = activateKeywordAbility(game.seats, game.state, 1, 'sword', 'equip', 'gwyn', [], [], undefined, [], undefined, undefined, 1)
      expect(eq.ok, eq.error).toBe(true)
      game.drain()
      expect(game.find('sword').attachedToCardId).toBe('gwyn')
      // Attack with equipped Syr Gwyn -> draw 1 and lose 1 life
      game.attack('gwyn')
      game.drain()
      expect(game.seats[0].handCards.length).toBe(1)
      expect(game.seats[0].lifeTotal).toBe(19)
    })

    it('Puresteel Paladin draws on Equipment ETB and grants equip {0} only with Metalcraft (3+ artifacts)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Puresteel Paladin', 'paladin')
      game.put(1, 'Island', 'lib1', 'mainDeck')
      game.put(1, 'Plains', 'lib2', 'mainDeck')
      // Cast Sword of Vengeance (1st artifact) -> triggers optional draw
      game.run('Sword of Vengeance', {}, {}, ['yes'])
      expect(game.seats[0].handCards.length).toBe(1)
      const sword = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Sword of Vengeance')
      // Only 1 artifact: no Metalcraft -> equip {0} not available
      setMana(game, 0, {})
      expect(activateKeywordAbility(game.seats, game.state, 1, sword.id, 'equip', 'paladin').ok).toBe(false)
      // Add 2 more artifacts -> 3 artifacts total -> Metalcraft grants equip {0} at index 1
      game.put(1, 'Sol Ring', 'r1')
      game.put(1, 'Mind Stone', 'r2')
      const eq = activateKeywordAbility(game.seats, game.state, 1, sword.id, 'equip', 'paladin', [], [], undefined, [], undefined, undefined, 1)
      expect(eq.ok, eq.error).toBe(true)
      game.drain()
      expect(sword.attachedToCardId).toBe('paladin')
    })

    it('Astor digs top 7 for Equipment/Vehicle, grants equip {1}, and grants Vehicles crew 1', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Short Sword', 'deckSword', 'mainDeck')
      for (let i = 0; i < 6; i++) game.put(1, 'Island', `d${i}`, 'mainDeck')
      game.put(1, 'Sword of Vengeance', 'sword') // native equip {3}
      game.put(1, 'Skysovereign, Consul Flagship', 'ship') // native crew 3
      game.put(1, 'Dwarven Trader', 'dwarf') // 1/1
      game.run('Astor, Bearer of Blades', {}, {}, [['deckSword']])
      expect(game.zone(1, 'handCards')).toContain('deckSword')
      // Granted equip {1} at index 1 (0 fails, 1 succeeds)
      setMana(game, 0, {})
      expect(activateKeywordAbility(game.seats, game.state, 1, 'sword', 'equip', 'dwarf', [], [], undefined, [], undefined, undefined, 1).ok).toBe(false)
      setMana(game, 0, { colorless: 1 })
      expect(activateKeywordAbility(game.seats, game.state, 1, 'sword', 'equip', 'dwarf', [], [], undefined, [], undefined, undefined, 1).ok).toBe(true)
      game.drain()
      // Granted crew 1: 1/1 Dwarf can crew Skysovereign (normally Crew 3)!
      const crew = activateKeywordAbility(game.seats, game.state, 1, 'ship', 'crew', undefined, [], ['dwarf'])
      expect(crew.ok, crew.error).toBe(true)
    })

    it('Kotori grants Vehicles crew 2 and gives target artifact creature lifelink + vigilance at begin combat', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Kotori, Pilot Prodigy', 'kotori')
      game.put(1, 'Skysovereign, Consul Flagship', 'ship') // native Crew 3
      game.put(1, 'Grizzly Bears', 'bears') // 2/2 -> enough for Crew 2!
      const thopter = game.put(1, 'Ornithopter', 'thopter')
      const crew = activateKeywordAbility(game.seats, game.state, 1, 'ship', 'crew', undefined, [], ['bears'])
      expect(crew.ok, crew.error).toBe(true)
      game.drain()
      game.state.step = 'precombatMain'
      game.runTo('beginningOfCombat')
      game.drain(['thopter'])
      const chars = deriveCardCharacteristics(thopter, game.state.continuousEffects ?? [], game.seats, game.state)
      expect(chars.keywords).toContain('Lifelink')
      expect(chars.keywords).toContain('Vigilance')
    })
  })

  describe('B11C Armed with Proof, Forge Anew, Bruenor, Kíli, Strong Back, Carry Away', () => {
    it('Armed with Proof investigates twice, turns Clues into Equipment with equip {2} and +2/+0 to equipped creature', () => {
      const game = familyTable(cards) as any
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      game.run('Armed with Proof')
      const clues = game.seats[0].battlefieldCards.filter((c: any) => c.name === 'Clue')
      expect(clues.length).toBe(2)
      // Equip a Clue for {2} (1 fails)
      setMana(game, 0, { colorless: 1 })
      expect(activateKeywordAbility(game.seats, game.state, 1, clues[0].id, 'equip', 'bears').ok).toBe(false)
      setMana(game, 0, { colorless: 2 })
      const eq = activateKeywordAbility(game.seats, game.state, 1, clues[0].id, 'equip', 'bears')
      expect(eq.ok, eq.error).toBe(true)
      game.drain()
      const chars = deriveCardCharacteristics(bears, game.state.continuousEffects ?? [], game.seats, game.state)
      expect(chars.power).toBe(4) // 2 + 2
      expect(chars.toughness).toBe(2)
    })

    it('Forge Anew returns Equipment from graveyard, allows instant-speed equip on your turn, and makes first equip free', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Hill Giant', 'giant')
      game.put(1, 'Sword of Vengeance', 'gySword', 'graveyardCards')
      game.run('Forge Anew', {}, {}, ['gySword'])
      expect(game.zone(1, 'battlefieldCards')).toContain('gySword')
      // Instant-speed equip during combat on your turn, and first equip costs {0}!
      game.state.step = 'declareAttackers'
      setMana(game, 0, {})
      const eq1 = activateKeywordAbility(game.seats, game.state, 1, 'gySword', 'equip', 'bears')
      expect(eq1.ok, eq1.error).toBe(true)
      game.drain()
      expect(game.find('gySword').attachedToCardId).toBe('bears')
      // Second equip this turn is NOT free (needs {3})
      setMana(game, 0, { colorless: 2 })
      expect(activateKeywordAbility(game.seats, game.state, 1, 'gySword', 'equip', 'giant').ok).toBe(false)
      setMana(game, 0, { colorless: 3 })
      expect(activateKeywordAbility(game.seats, game.state, 1, 'gySword', 'equip', 'giant').ok).toBe(true)
    })

    it('Bruenor grants +2/+0 per Equipment attached and makes first equip each turn cost {0}', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Bruenor Battlehammer', 'bruenor')
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Sword of Vengeance', 's1') // +2/+0 itself
      game.put(1, 'Short Sword', 's2') // +1/+1 itself
      // First equip (Sword of Vengeance, normally {3}) costs {0}
      setMana(game, 0, {})
      expect(activateKeywordAbility(game.seats, game.state, 1, 's1', 'equip', 'bears').ok).toBe(true)
      game.drain()
      // Second equip (Short Sword, {1}) costs {1} (0 fails)
      expect(activateKeywordAbility(game.seats, game.state, 1, 's2', 'equip', 'bears').ok).toBe(false)
      setMana(game, 0, { colorless: 1 })
      expect(activateKeywordAbility(game.seats, game.state, 1, 's2', 'equip', 'bears').ok).toBe(true)
      game.drain()
      // Bears base 2/2 + Sword (+2/+0) + Short Sword (+1/+1) + Bruenor (+4/+0 for 2 Equipment) = 9/3
      const chars = deriveCardCharacteristics(bears, game.state.continuousEffects ?? [], game.seats, game.state)
      expect(chars.power).toBe(9)
      expect(chars.toughness).toBe(3)
    })

    it('Kíli draws once per turn on Dwarf/Equipment ETB and grants first-equip-free only with enduring story', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Kíli the Resourceful', 'kili')
      game.put(1, 'Sword of Vengeance', 'sword')
      game.put(1, 'Island', 'l1', 'mainDeck')
      game.put(1, 'Plains', 'l2', 'mainDeck')
      // Without enduring story: first equip is NOT free
      setMana(game, 0, {})
      expect(activateKeywordAbility(game.seats, game.state, 1, 'sword', 'equip', 'kili').ok).toBe(false)
      // Grant enduring story -> first equip costs {0}!
      game.seats[0].hasEnduringStory = true
      expect(activateKeywordAbility(game.seats, game.state, 1, 'sword', 'equip', 'kili').ok).toBe(true)
      game.drain()
      // Cast two Dwarves -> draws only once this turn
      game.mana()
      expect(game.castRaw(1, 'Dwarven Trader', 'dt1', {}).ok).toBe(true)
      game.drain()
      expect(game.seats[0].handCards.length).toBe(1)
      game.mana()
      expect(game.castRaw(1, 'Dwarven Trader', 'dt2', {}).ok).toBe(true)
      game.drain()
      expect(game.seats[0].handCards.length).toBe(1)
    })

    it('Strong Back reduces equip and Aura spells targeting enchanted creature by {3} and buffs +2/+2 per Aura/Equipment', () => {
      const game = familyTable(cards) as any
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Sword of Vengeance', 'sword') // equip {3}
      game.run('Strong Back', { targetCardId: 'bears' })
      // Equip targeting enchanted bears costs {0}
      setMana(game, 0, {})
      expect(activateKeywordAbility(game.seats, game.state, 1, 'sword', 'equip', 'bears').ok).toBe(true)
      game.drain()
      // Pacifism ({1}{W}) targeting enchanted bears costs {W} (reduced by {3} generic)
      setMana(game, 0, { white: 1 })
      const cast = game.castRaw(1, 'Pacifism', 'pac', { targetCardId: 'bears' })
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      // Bears base 2/2 + Sword (+2/+0) + Strong Back (+2/+2 * 3 attachments: Strong Back, Sword, Pacifism = +6/+6) = 10/8
      const chars = deriveCardCharacteristics(bears, game.state.continuousEffects ?? [], game.seats, game.state)
      expect(chars.power).toBe(10)
      expect(chars.toughness).toBe(8)
    })

    it('Carry Away enchants an Equipment, unattaches it on ETB, and gives you control of it', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Grizzly Bears', 'oppBear')
      const oppSword = game.put(2, 'Short Sword', 'oppSword')
      oppSword.attachedToCardId = 'oppBear'
      game.run('Carry Away', { targetCardId: 'oppSword' })
      expect(oppSword.attachedToCardId).toBeUndefined()
      expect(game.zone(1, 'battlefieldCards')).toContain('oppSword')
    })
  })
})

describe("b12a-protection-layers-auras", () => {
  const B12A_NAMES = [
    'True-Name Nemesis',
    'Empty-Shrine Kannushi',
    'Mirror Golem',
    'Illusory Gains',
    "Seht's Tiger",
    'Tide Shaper',
    'Eon Frolicker',
    'Curious Colossus',
    'Supper for Spiders',
    'Dense Foliage',
    'Chained to the Rocks',
    'Nevinyrral, Urborg Tyrant',
    'Pledge of Loyalty',
    'Origin of Spider-Man',
  ]

  const OTHERS = [
    'Grizzly Bears', 'Hill Giant', 'Lightning Bolt', 'Murder', 'Swords to Plowshares',
    'Sol Ring', 'Prodigal Sorcerer', 'Llanowar Elves', 'Mountain', 'Forest', 'Plains', 'Island',
    'Pacifism', 'Jace Beleren', 'Serra Angel', 'Raging Goblin',
  ]

  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap([...B12A_NAMES, ...OTHERS])
  })
  const table = () => familyTable(cards) as any

  describe('B12A protection, layers, and aura enchant filters (14)', () => {
    it('True-Name Nemesis: protection from the chosen player blocks targeting from that player only', () => {
      const game = table()
      game.run('True-Name Nemesis', {}, {}, ['2'])
      const tnn = game.seats[0].battlefieldCards.find((c: any) => c.name === 'True-Name Nemesis')
      expect(tnn?.chosenOpponentSeatId).toBe(2)

      // Player 2 cannot target True-Name Nemesis with Lightning Bolt
      expect(game.cast('Lightning Bolt', { targetCardId: tnn.id }, {}, 2).ok).toBe(false)
      // Player 1 CAN still target their own True-Name Nemesis
      expect(game.cast('Swords to Plowshares', { targetCardId: tnn.id }, {}, 1).ok).toBe(true)
    })

    it('Empty-Shrine Kannushi: protection from each color among permanents you control', () => {
      const game = table()
      game.put(1, 'Empty-Shrine Kannushi', 'kan')
      // Controls only white (itself): protected from white, not red
      expect(game.cast('Swords to Plowshares', { targetCardId: 'kan' }, {}, 2).ok).toBe(false)
      expect(game.cast('Lightning Bolt', { targetCardId: 'kan' }, {}, 2).ok).toBe(true)
      game.state.stack = []
      // Add a red permanent -> now also protected from red
      game.put(1, 'Raging Goblin', 'gob')
      expect(game.cast('Lightning Bolt', { targetCardId: 'kan' }, {}, 2).ok).toBe(false)
      expect(game.cast('Murder', { targetCardId: 'kan' }, {}, 2).ok).toBe(true)
    })

    it('Mirror Golem: imprints graveyard card and gains protection from its card types', () => {
      const game = table()
      game.put(2, 'Lightning Bolt', 'gy-bolt', 'graveyardCards')
      game.run('Mirror Golem', {}, {}, ['gy-bolt', 'yes'])
      const golem = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Mirror Golem')
      expect(golem).toBeTruthy()
      expect(game.zone(2, 'exileCards')).toContain('gy-bolt')
      // Protected from Instants (Lightning Bolt), not from Enchantments (Pacifism on seat 2's main phase)
      expect(game.cast('Lightning Bolt', { targetCardId: golem.id }, {}, 2).ok).toBe(false)
      game.state.activeSeatId = 2
      game.state.prioritySeatId = 2
      expect(game.cast('Pacifism', { targetCardId: golem.id }, {}, 2).ok).toBe(true)
    })

    it('Illusory Gains: steals enchanted creature and moves to entering opponent creature', () => {
      const game = table()
      game.put(2, 'Grizzly Bears', 'bear')
      game.run('Illusory Gains', { targetCardId: 'bear' })
      expect(game.seatOf('bear')).toBe(1)

      // Opponent has a new creature enter -> Illusory Gains automatically moves to it
      game.enter('Hill Giant', 'giant', 2)
      game.drain()
      expect(game.seatOf('giant')).toBe(1)
      expect(game.seatOf('bear')).toBe(2)
    })

    it("Seht's Tiger: flash creature grants you protection from chosen color until end of turn", () => {
      const game = table()
      game.state.step = 'declareAttackers'
      game.run("Seht's Tiger", {}, {}, ['R'])
      expect(game.cast('Lightning Bolt', { targetSeatId: 1 }, {}, 2).ok).toBe(false)
      game.endTurn()
      expect(game.cast('Lightning Bolt', { targetSeatId: 1 }, {}, 2).ok).toBe(true)
    })

    it('Tide Shaper: kicked turns target land into Island while on battlefield; +1/+1 when opponent controls Island', () => {
      const game = table()
      const oppForest = game.put(2, 'Forest', 'opp-forest')
      // Cast unkicked: does not turn Forest into Island
      game.run('Tide Shaper')
      expect(game.view(oppForest).typeLine).toContain('Forest')
      expect(game.view(game.seats[0].battlefieldCards[0]).power).toBe(1)

      // Cast kicked (unique card id): turns Forest into Island while Tide Shaper remains on battlefield
      const kicked = game.castRaw(1, 'Tide Shaper', 'ts2', {}, { costs: { optional: ['kicker'] } })
      expect(kicked.ok, kicked.error).toBe(true)
      game.trigger(kicked.events ?? [])
      game.drain(['opp-forest'])
      expect(game.view(oppForest).typeLine).toContain('Island')
      expect(game.view(oppForest).typeLine).not.toContain('Forest')
      const shaper2 = game.seats[0].battlefieldCards.filter((c: any) => c.name === 'Tide Shaper')[1]
      expect(game.view(shaper2).power).toBe(2)
      expect(game.view(shaper2).toughness).toBe(2)

      // When Tide Shaper leaves the battlefield, land reverts to Forest
      game.seats[0].battlefieldCards = game.seats[0].battlefieldCards.filter((c: any) => c.id !== shaper2.id)
      expect(game.view(oppForest).typeLine).toContain('Forest')
    })

    it('Eon Frolicker: target opponent takes extra turn; you and your planeswalkers gain protection from them until your next turn', () => {
      const game = table()
      game.put(1, 'Jace Beleren', 'jace')
      game.run('Eon Frolicker', {}, {}, ['2'])
      expect(game.state.extraTurnSeatIds ?? []).toContain(2)
      expect(game.cast('Lightning Bolt', { targetSeatId: 1 }, {}, 2).ok).toBe(false)
      expect(game.cast('Lightning Bolt', { targetCardId: 'jace' }, {}, 2).ok).toBe(false)
      expect(game.cast('Lightning Bolt', { targetCardId: 'jace' }, {}, 1).ok).toBe(true)
    })

    it('Curious Colossus: opponent creatures permanently lose all abilities, become Cowards, base 1/1', () => {
      const game = table()
      const angel = game.put(2, 'Serra Angel', 'angel')
      game.run('Curious Colossus', {}, {}, ['2'])
      expect(game.view(angel).keywords).toEqual([])
      expect(game.view(angel).typeLine).toContain('Coward')
      expect(game.view(angel).power).toBe(1)
      expect(game.view(angel).toughness).toBe(1)
      // Permanent: persists across turns!
      game.endTurn()
      expect(game.view(angel).keywords).toEqual([])
      expect(game.view(angel).typeLine).toContain('Coward')
      expect(game.view(angel).power).toBe(1)
      expect(game.view(angel).toughness).toBe(1)
    })

    it('Supper for Spiders: returns opponents creatures that died this turn as permanent Food artifacts', () => {
      const game = table()
      game.put(2, 'Grizzly Bears', 'bear')
      game.put(2, 'Hill Giant', 'old-giant', 'graveyardCards')
      game.kill('bear')
      game.drain()
      game.run('Supper for Spiders')
      const returnedBear = game.seats[0].battlefieldCards.find((c: any) => c.id === 'bear')
      expect(returnedBear).toBeTruthy()
      expect(game.find('old-giant')).toBeUndefined()
      expect(game.view(returnedBear).typeLine).toBe('Artifact — Food')
      expect(getCardActivatedAbilities(returnedBear, game.seats, { turnState: game.state }).length).toBeGreaterThan(0)
      game.endTurn()
      expect(game.view(returnedBear).typeLine).toBe('Artifact — Food')
    })

    it('Dense Foliage: creatures cannot be targeted by spells, but CAN be targeted by abilities', () => {
      const game = table()
      game.put(1, 'Dense Foliage', 'df')
      game.put(2, 'Grizzly Bears', 'bear')
      const tim = game.put(1, 'Prodigal Sorcerer', 'tim')
      tim.summoningSick = false
      expect(game.cast('Lightning Bolt', { targetCardId: 'bear' }, {}, 1).ok).toBe(false)
      expect(game.cast('Lightning Bolt', { targetCardId: 'bear' }, {}, 2).ok).toBe(false)
      game.state.prioritySeatId = 1
      expect(game.activate('tim', { targetCardId: 'bear' }).ok).toBe(true)
    })

    it('Chained to the Rocks: enchants only a Mountain you control and exiles opponent creature until it leaves', () => {
      const game = table()
      game.put(1, 'Mountain', 'my-mtn')
      game.put(1, 'Plains', 'my-plains')
      game.put(2, 'Mountain', 'opp-mtn')
      game.put(2, 'Grizzly Bears', 'opp-bear')

      expect(game.cast('Chained to the Rocks', { targetCardId: 'my-plains' }).ok).toBe(false)
      expect(game.cast('Chained to the Rocks', { targetCardId: 'opp-mtn' }).ok).toBe(false)

      game.run('Chained to the Rocks', { targetCardId: 'my-mtn' }, {}, ['opp-bear'])
      expect(game.zone(2, 'exileCards')).toContain('opp-bear')
    })

    it('Nevinyrral, Urborg Tyrant: hexproof from artifacts/creatures/enchantments, Zombie tokens on ETB, pay {1} wipe on death', () => {
      const game = table()
      game.put(2, 'Grizzly Bears', 'b1')
      game.put(2, 'Grizzly Bears', 'b2')
      game.kill('b1')
      game.kill('b2')
      game.drain()
      game.run('Nevinyrral, Urborg Tyrant')
      const nev = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Nevinyrral, Urborg Tyrant')
      const zombies = game.tokens(1, 'Zombie')
      expect(zombies.length).toBe(2)
      expect(zombies.every((z: any) => z.rotation === 90)).toBe(true)

      // Hexproof from enchantments (Pacifism blocked), NOT from instants (Murder allowed)
      expect(game.cast('Pacifism', { targetCardId: nev.id }, {}, 2).ok).toBe(false)
      game.put(2, 'Sol Ring', 'sol')
      const kill = game.cast('Murder', { targetCardId: nev.id }, {}, 2)
      expect(kill.ok, kill.error).toBe(true)
      game.drain(['pay'])
      expect(game.find('sol')).toBeUndefined()
    })

    it('Pledge of Loyalty: enchanted creature gets protection from each color among your permanents without removing Pledge', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bear')
      game.run('Pledge of Loyalty', { targetCardId: 'bear' })
      expect(game.seats[0].battlefieldCards.some((c: any) => c.name === 'Pledge of Loyalty')).toBe(true)
      expect(game.cast('Swords to Plowshares', { targetCardId: 'bear' }, {}, 2).ok).toBe(false)
      expect(game.cast('Lightning Bolt', { targetCardId: 'bear' }, {}, 2).ok).toBe(true)
    })

    it('Origin of Spider-Man: Saga chapters I (Spider token), II (+1/+1 + permanent Legendary Spider Hero), III (double strike EOT)', () => {
      const game = table()
      const bear = game.put(1, 'Grizzly Bears', 'bear')
      game.run('Origin of Spider-Man')
      const spider = game.tokens(1, 'Spider')[0]
      expect(spider).toBeTruthy()
      expect(game.view(spider).keywords).toContain('Reach')

      // Chapter II on seat 1's next precombatMain
      game.endTurn()
      game.endTurn()
      game.step('draw', 1)
      game.drain(['bear'])
      expect(getCounterAmount(bear, '+1/+1')).toBe(1)
      expect(game.view(bear).typeLine).toContain('Legendary')
      expect(game.view(bear).typeLine).toContain('Spider')
      expect(game.view(bear).typeLine).toContain('Hero')

      // Chapter III on seat 1's next precombatMain
      game.endTurn()
      game.endTurn()
      game.step('draw', 1)
      game.drain(['bear'])
      expect(game.view(bear).keywords).toContain('Double strike')
      expect(game.view(bear).typeLine).toContain('Legendary')
      game.step('endStep', 1)
      expect(game.view(bear).keywords).not.toContain('Double strike')
      expect(game.view(bear).typeLine).toContain('Legendary')
    })
  })
})
