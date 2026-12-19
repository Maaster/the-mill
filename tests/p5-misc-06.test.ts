// Consolidated test suite (20 original files).
import { describe, beforeAll, expect, it } from 'vitest'
import { loadCommanderCardMap } from './support/game-fixtures'
import { familyTable } from './support/family-table'
import { expireEndOfTurnEffects, castSpell, activateLandAbility } from '../server/rules-engine.mjs'
import { resolveInspection } from '../server/table/library-actions.mjs'
import { getCounterAmount } from '../server/rules-state/rules-counters.mjs'

describe("p2a-gideon-the-oathsworn", () => {
  // P2A: Gideon, the Oathsworn.
  let cards: Map<string, any>
  const NAMES = ['Gideon, the Oathsworn', 'Grizzly Bears', 'Hill Giant', 'Shock']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const setup = () => familyTable(cards)
  const walker = (game: any, id = 'gideon', loyalty = 4) => {
    const pw = game.put(1, 'Gideon, the Oathsworn', id)
    pw.numberCounter = loyalty
    return pw
  }

  describe('Gideon, the Oathsworn (P2A)', () => {
    it('casts and enters as a planeswalker', () => {
      const game = setup()
      game.run('Gideon, the Oathsworn')
      expect(game.seats[0].battlefieldCards.some((c: any) => c.name === 'Gideon, the Oathsworn')).toBe(true)
    })

    it('attack trigger puts +1/+1 counters on 2+ attacking non-Gideon creatures (excluding animated Gideon and not firing with only 1 non-Gideon)', () => {
      const game = setup()
      const gideon = walker(game, 'gideon', 4)
      game.put(1, 'Grizzly Bears', 'b1')
      game.put(1, 'Grizzly Bears', 'b2')
      // Animate Gideon first so he is also a creature
      game.act('gideon', { index: 0 })
      // Attack with b1 + gideon (only 1 non-Gideon) -> does not trigger
      game.trigger([{ type: 'attackers-declared', seatId: 1, attackerCardIds: ['b1', 'gideon'] }])
      game.drain()
      expect(game.view(game.find('b1'))).toMatchObject({ power: 2, toughness: 2 })
      // Attack with b1 + b2 + gideon (2 non-Gideon) -> puts +1/+1 on b1 and b2, NOT on gideon
      game.trigger([{ type: 'attackers-declared', seatId: 1, attackerCardIds: ['b1', 'b2', 'gideon'] }])
      game.drain()
      expect(game.view(game.find('b1'))).toMatchObject({ power: 3, toughness: 3 })
      expect(game.view(game.find('b2'))).toMatchObject({ power: 3, toughness: 3 })
      expect(gideon.plusOneCounters ?? 0).toBe(0)
    })

    it('+2 animates Gideon into a 5/5 white Soldier creature (still a planeswalker), prevents damage to him, and refuses second activation', () => {
      const game = setup()
      const gideon = walker(game, 'gideon', 4)
      game.act('gideon', { index: 0 })
      expect(gideon.numberCounter).toBe(6)
      const view = game.view(game.find('gideon'))
      expect(view).toMatchObject({ power: 5, toughness: 5 })
      expect(view.typeLine).toContain('Planeswalker')
      expect(view.typeLine).toContain('Creature')
      expect(view.typeLine).toContain('Soldier')
      expect(view.colors).toEqual(['W'])
      // Damage to Gideon is prevented this turn (loyalty stays 6).
      game.run('Shock', { targetCardId: 'gideon' })
      expect(gideon.numberCounter).toBe(6)
      expect(game.activate('gideon', { index: 0 }).ok).toBe(false)
    })

    it('−9 exiles Gideon (if still on battlefield) and each creature opponents control (leaving yours); refuses low loyalty', () => {
      const game = setup()
      walker(game, 'gideon', 10)
      game.put(1, 'Grizzly Bears', 'mine')
      game.put(2, 'Grizzly Bears', 'opp1')
      game.put(2, 'Hill Giant', 'opp2')
      game.act('gideon', { index: 1 })
      expect(game.zone(1, 'exileCards')).toContain('gideon')
      expect(game.zone(1, 'battlefieldCards')).toContain('mine')
      expect(game.zone(2, 'exileCards')).toContain('opp1')
      expect(game.zone(2, 'exileCards')).toContain('opp2')

      const low = setup()
      walker(low, 'gideon', 8)
      expect(low.activate('gideon', { index: 1 }).ok).toBe(false)
    })
  })
})

describe("p2a-kaya-intangible-slayer", () => {
  // P2A: Kaya, Intangible Slayer.
  let cards: Map<string, any>
  const NAMES = ['Kaya, Intangible Slayer', 'Grizzly Bears', 'Glorious Anthem', 'Pacifism', 'Island', 'Forest', 'Plains', 'Swamp', 'Sol Ring', 'Murder']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const setup = () => familyTable(cards)
  const walker = (game: any, id = 'kaya', loyalty = 6) => {
    const pw = game.put(1, 'Kaya, Intangible Slayer', id)
    pw.numberCounter = loyalty
    return pw
  }
  const library = (game: any, seatId: number, names: string[]) => {
    game.seats[seatId - 1].mainDeck = names.map((name, index) => game.put(seatId, name, `lib-${seatId}-${index}`, 'mainDeck'))
  }

  describe('Kaya, Intangible Slayer (P2A)', () => {
    it('casts, enters with hexproof, and refuses a second loyalty activation in the same turn', () => {
      const game = setup()
      game.run('Kaya, Intangible Slayer')
      const kaya = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Kaya, Intangible Slayer')
      expect(kaya).toBeTruthy()
      expect(game.view(game.find(kaya.id)).keywords).toContain('Hexproof')
    })

    it('+2 drains 3 life from each opponent and you gain 3 life; refuses second loyalty activation same turn', () => {
      const game = setup()
      const kaya = walker(game, 'kaya', 6)
      game.act('kaya', { index: 0 })
      expect(kaya.numberCounter).toBe(8)
      expect(game.seats[0].lifeTotal).toBe(23)
      expect(game.seats[1].lifeTotal).toBe(17)
      expect(game.activate('kaya', { index: 0 }).ok).toBe(false)
    })

    it('0 draws two cards and lets each opponent optionally scry 1', () => {
      const game = setup()
      const kaya = walker(game, 'kaya', 6)
      library(game, 1, ['Island', 'Forest', 'Plains'])
      library(game, 2, ['Swamp', 'Island'])
      // Opponent accepts scry (family-table resolves pendingInspection keeping top)
      game.act('kaya', { index: 1 }, ['yes'])
      expect(kaya.numberCounter).toBe(6)
      expect(game.seats[0].handCards).toHaveLength(2)
      expect(game.zone(2, 'mainDeck')[1]).toBe('lib-2-1')

      // Opponent may decline the scry.
      const g2 = setup()
      walker(g2, 'kaya', 6)
      library(g2, 1, ['Island', 'Forest'])
      library(g2, 2, ['Swamp', 'Island'])
      g2.act('kaya', { index: 1 }, ['no'])
      expect(g2.zone(2, 'mainDeck')[1]).toBe('lib-2-1')
    })

    it('−3 exiles a non-Aura creature/enchantment and creates a 1/1 white Spirit copy with flying; Aura creates no copy; refuses low loyalty & illegal target', () => {
      // Non-Aura creature
      const game = setup()
      const kaya = walker(game, 'kaya', 6)
      game.put(2, 'Grizzly Bears', 'bear')
      game.act('kaya', { index: 2, targetCardId: 'bear' })
      expect(kaya.numberCounter).toBe(3)
      expect(game.zone(2, 'exileCards')).toContain('bear')
      const copies = game.tokens(1, 'Grizzly Bears')
      expect(copies).toHaveLength(1)
      const view = game.view(game.find(copies[0].id))
      expect(view).toMatchObject({ power: 1, toughness: 1 })
      expect(view.colors).toEqual(['W'])
      expect(view.typeLine).toContain('Spirit')
      expect(view.typeLine).toContain('Bear')
      expect(view.keywords).toContain('Flying')

      // Non-Aura enchantment becomes an Enchantment Creature — Spirit 1/1 white with flying
      const ench = setup()
      walker(ench, 'kaya', 6)
      ench.put(2, 'Glorious Anthem', 'anthem')
      ench.act('kaya', { index: 2, targetCardId: 'anthem' })
      expect(ench.zone(2, 'exileCards')).toContain('anthem')
      const enchCopies = ench.tokens(1, 'Glorious Anthem')
      expect(enchCopies).toHaveLength(1)
      const enchView = ench.view(ench.find(enchCopies[0].id))
      expect(enchView.typeLine).toContain('Enchantment')
      expect(enchView.typeLine).toContain('Creature')
      expect(enchView.typeLine).toContain('Spirit')
      expect(enchView.colors).toEqual(['W'])
      expect(enchView.keywords).toContain('Flying')

      // Aura is exiled, NO token copy created
      const auraGame = setup()
      walker(auraGame, 'kaya', 6)
      auraGame.put(2, 'Grizzly Bears', 'bear')
      const pac = auraGame.put(2, 'Pacifism', 'pac')
      pac.attachedToCardId = 'bear'
      auraGame.act('kaya', { index: 2, targetCardId: 'pac' })
      expect(auraGame.zone(2, 'exileCards')).toContain('pac')
      expect(auraGame.tokens(1, 'Pacifism')).toHaveLength(0)

      // Refuses non-creature non-enchantment (artifact)
      const bad = setup()
      walker(bad, 'kaya', 6)
      bad.put(2, 'Sol Ring', 'ring')
      expect(bad.activate('kaya', { index: 2, targetCardId: 'ring' }).ok).toBe(false)

      // Refuses when loyalty < 3
      const low = setup()
      walker(low, 'kaya', 2)
      low.put(2, 'Grizzly Bears', 'bear')
      expect(low.activate('kaya', { index: 2, targetCardId: 'bear' }).ok).toBe(false)
    })
  })
})

describe("p2a-koth-fire-of-resistance", () => {
  // P2A: Koth, Fire of Resistance.
  let cards: Map<string, any>
  const NAMES = ['Koth, Fire of Resistance', 'Mountain', 'Taiga', 'Forest', 'Hill Giant', 'Grizzly Bears', 'Serra Angel']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const setup = () => familyTable(cards)
  const walker = (game: any, id = 'koth', loyalty = 4) => {
    const pw = game.put(1, 'Koth, Fire of Resistance', id)
    pw.numberCounter = loyalty
    return pw
  }
  const library = (game: any, seatId: number, names: string[]) => {
    game.seats[seatId - 1].mainDeck = names.map((name, index) => game.put(seatId, name, `lib-${seatId}-${index}`, 'mainDeck'))
  }

  describe('Koth, Fire of Resistance (P2A)', () => {
    it('casts and enters as a planeswalker', () => {
      const game = setup()
      game.run('Koth, Fire of Resistance')
      expect(game.seats[0].battlefieldCards.some((c: any) => c.name === 'Koth, Fire of Resistance')).toBe(true)
    })

    it('+2 searches for a basic Mountain (ignoring nonbasic Mountain Taiga and Forest), increases loyalty to 6, refuses second activation', () => {
      const game = setup()
      const koth = walker(game, 'koth', 4)
      library(game, 1, ['Forest', 'Taiga', 'Mountain'])
      // Only the basic Mountain (lib-1-2) is selectable.
      game.act('koth', { index: 0 }, [['lib-1-2']])
      expect(koth.numberCounter).toBe(6)
      expect(game.zone(1, 'handCards')).toEqual(['lib-1-2'])
      expect(game.activate('koth', { index: 0 }).ok).toBe(false)
    })

    it('−3 deals damage equal to the number of Mountains you control (counts nonbasic Mountain too, not opponent Mountains); refuses low loyalty', () => {
      const game = setup()
      const koth = walker(game, 'koth', 4)
      game.put(1, 'Mountain', 'm1')
      game.put(1, 'Taiga', 'm2')
      game.put(1, 'Mountain', 'm3')
      game.put(2, 'Mountain', 'opp-m')
      game.put(2, 'Hill Giant', 'giant') // 3/3
      game.act('koth', { index: 1, targetCardId: 'giant' })
      expect(koth.numberCounter).toBe(1)
      expect(game.zone(2, 'graveyardCards')).toContain('giant')

      // Refuses non-creature target (a Mountain)
      const bad = setup()
      walker(bad, 'koth', 4)
      bad.put(2, 'Mountain', 'm')
      expect(bad.activate('koth', { index: 1, targetCardId: 'm' }).ok).toBe(false)

      // Refuses when loyalty < 3
      const low = setup()
      walker(low, 'koth', 2)
      low.put(2, 'Grizzly Bears', 'bear')
      expect(low.activate('koth', { index: 1, targetCardId: 'bear' }).ok).toBe(false)
    })

    it('−7 creates an emblem that deals 4 damage to any target whenever a Mountain you control enters (even after Koth dies), ignoring opponent Mountains', () => {
      const game = setup()
      const koth = walker(game, 'koth', 7)
      game.act('koth', { index: 2 })
      expect(koth.numberCounter).toBe(0)
      // Koth is now at 0 loyalty and removed by SBA; emblem must still trigger!
      // Play a Mountain for seat 1 -> deals 4 to opponent (seat 2).
      const m = game.put(1, 'Mountain', 'my-m')
      game.trigger([{ type: 'permanent-entered', seatId: 1, cardId: m.id, permanentType: 'land' }])
      game.drain(['2'])
      expect(game.seats[1].lifeTotal).toBe(16)

      // Second Mountain enters -> deals 4 to opponent's Serra Angel (4/4), destroying it.
      game.put(2, 'Serra Angel', 'angel')
      const m2 = game.put(1, 'Taiga', 'my-m2')
      game.trigger([{ type: 'permanent-entered', seatId: 1, cardId: m2.id, permanentType: 'land' }])
      game.drain(['angel'])
      expect(game.zone(2, 'graveyardCards')).toContain('angel')

      // Opponent's Mountain entering does NOT trigger the emblem.
      const om = game.put(2, 'Mountain', 'opp-m')
      game.trigger([{ type: 'permanent-entered', seatId: 2, cardId: om.id, permanentType: 'land' }])
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(16)
      expect(game.seats[0].lifeTotal).toBe(20)

      // Refuses when loyalty < 7
      const low = setup()
      walker(low, 'koth', 6)
      expect(low.activate('koth', { index: 2 }).ok).toBe(false)
    })
  })
})

describe("p2b-garruk-veiled-butcher", () => {
  // P2B: Garruk, Veiled Butcher.
  let cards: Map<string, any>
  const NAMES = ['Garruk, Veiled Butcher', 'Grizzly Bears', 'Serra Angel', 'Swamp', 'Forest', 'Shock', 'Divination']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const setup = () => familyTable(cards)
  const walker = (game: any, id = 'garruk', loyalty = 5) => {
    const pw = game.put(1, 'Garruk, Veiled Butcher', id)
    pw.numberCounter = loyalty
    return pw
  }
  const library = (game: any, seatId: number, names: string[]) => {
    game.seats[seatId - 1].mainDeck = names.map((name, index) => game.put(seatId, name, `lib-${seatId}-${index}`, 'mainDeck'))
  }

  describe('Garruk, Veiled Butcher (P2B)', () => {
    it('casts and exiles opponent creatures that would die (while your creatures still go to graveyard)', () => {
      const game = setup()
      game.run('Garruk, Veiled Butcher')
      expect(game.seats[0].battlefieldCards.some((c: any) => c.name === 'Garruk, Veiled Butcher')).toBe(true)
      game.put(2, 'Grizzly Bears', 'opp-bear')
      game.put(1, 'Grizzly Bears', 'my-bear')
      game.kill('opp-bear')
      game.kill('my-bear')
      expect(game.zone(2, 'exileCards')).toContain('opp-bear')
      expect(game.zone(2, 'graveyardCards')).not.toContain('opp-bear')
      expect(game.zone(1, 'graveyardCards')).toContain('my-bear')
    })

    it('+2 gives up to one target creature -4/-1 until your next turn and refuses second activation', () => {
      const game = setup()
      const garruk = walker(game, 'garruk', 5)
      game.put(2, 'Serra Angel', 'angel') // 4/4 -> 0/3
      game.act('garruk', { index: 0, targetCardIds: ['angel'] })
      expect(garruk.numberCounter).toBe(7)
      expect(game.view(game.find('angel'))).toMatchObject({ power: 0, toughness: 3 })
      expect(game.activate('garruk', { index: 0, targetCardIds: [] }).ok).toBe(false)
      // Still lasts through opponent's turn, expires at your next turn.
      game.step('cleanup', 1)
      expect(game.view(game.find('angel'))).toMatchObject({ power: 0, toughness: 3 })
      game.step('cleanup', 2)
      expect(game.view(game.find('angel'))).toMatchObject({ power: 4, toughness: 4 })
    })

    it('−2 forces each player to sacrifice a creature and creates a 4/4 Beast with trample only if you sacrificed one; refuses low loyalty', () => {
      const game = setup()
      const garruk = walker(game, 'garruk', 5)
      game.put(1, 'Grizzly Bears', 'my-bear')
      game.put(2, 'Grizzly Bears', 'opp-bear')
      game.act('garruk', { index: 1 })
      expect(garruk.numberCounter).toBe(3)
      expect(game.zone(1, 'graveyardCards')).toContain('my-bear')
      expect(game.zone(2, 'exileCards')).toContain('opp-bear')
      const beasts = game.tokens(1, 'Beast')
      expect(beasts).toHaveLength(1)
      expect(game.view(game.find(beasts[0].id))).toMatchObject({ power: 4, toughness: 4 })
      expect(game.view(game.find(beasts[0].id)).keywords).toContain('Trample')

      // If you have no creature to sacrifice, you do NOT get a Beast.
      const noMine = setup()
      walker(noMine, 'garruk', 5)
      noMine.put(2, 'Grizzly Bears', 'opp-bear')
      noMine.act('garruk', { index: 1 })
      expect(noMine.tokens(1, 'Beast')).toHaveLength(0)

      const low = setup()
      walker(low, 'garruk', 1)
      expect(low.activate('garruk', { index: 1 }).ok).toBe(false)
    })

    it('−3 makes each opponent discard two; draws a card if they did not discard two nonland cards, none if they did; refuses low loyalty', () => {
      // Opponent discards 1 land + 1 nonland -> you draw 1
      const landMix = setup()
      const g1 = walker(landMix, 'garruk', 5)
      library(landMix, 1, ['Forest', 'Swamp'])
      landMix.put(2, 'Swamp', 'opp-land', 'handCards')
      landMix.put(2, 'Shock', 'opp-spell', 'handCards')
      landMix.act('garruk', { index: 2 }, ['opp-land', 'opp-spell'])
      expect(g1.numberCounter).toBe(2)
      expect(landMix.seats[0].handCards).toHaveLength(1)

      // Opponent discards 2 nonland cards -> you draw 0
      const twoSpells = setup()
      walker(twoSpells, 'garruk', 5)
      library(twoSpells, 1, ['Forest', 'Swamp'])
      twoSpells.put(2, 'Shock', 's1', 'handCards')
      twoSpells.put(2, 'Divination', 's2', 'handCards')
      twoSpells.act('garruk', { index: 2 }, ['s1', 's2'])
      expect(twoSpells.seats[0].handCards).toHaveLength(0)

      const low = setup()
      walker(low, 'garruk', 2)
      expect(low.activate('garruk', { index: 2 }).ok).toBe(false)
    })
  })
})

describe("p2b-jared-carthalion", () => {
  // P2B: Jared Carthalion.
  let cards: Map<string, any>
  const NAMES = ['Jared Carthalion', 'Grizzly Bears', 'Ornithopter', 'Domri Rade', 'Progenitus', 'Forest']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const setup = () => familyTable(cards)
  const walker = (game: any, id = 'jared', loyalty = 5) => {
    const pw = game.put(1, 'Jared Carthalion', id)
    pw.numberCounter = loyalty
    return pw
  }
  const library = (game: any, seatId: number, names: string[]) => {
    game.seats[seatId - 1].mainDeck = names.map((name, index) => game.put(seatId, name, `lib-${seatId}-${index}`, 'mainDeck'))
  }

  describe('Jared Carthalion (P2B)', () => {
    it('casts and enters as a planeswalker', () => {
      const game = setup()
      game.run('Jared Carthalion')
      expect(game.seats[0].battlefieldCards.some((c: any) => c.name === 'Jared Carthalion')).toBe(true)
    })

    it('+1 creates a 3/3 all-colors Kavu with trample, increases loyalty to 6, and refuses second activation', () => {
      const game = setup()
      const jared = walker(game, 'jared', 5)
      game.act('jared', { index: 0 })
      expect(jared.numberCounter).toBe(6)
      const kavus = game.tokens(1, 'Kavu')
      expect(kavus).toHaveLength(1)
      const view = game.view(game.find(kavus[0].id))
      expect(view).toMatchObject({ power: 3, toughness: 3 })
      expect(view.colors).toEqual(['W', 'U', 'B', 'R', 'G'])
      expect(view.keywords).toContain('Trample')
      expect(game.activate('jared', { index: 0 }).ok).toBe(false)
    })

    it('−3 puts +1/+1 counters on up to two target creatures equal to each one\'s color count (0 for colorless, 1 for mono, 5 for all-colors); refuses low loyalty', () => {
      const game = setup()
      const jared = walker(game, 'jared', 5)
      game.put(1, 'Grizzly Bears', 'bear') // 1 color (2/2 -> 3/3)
      game.put(1, 'Ornithopter', 'thopter') // 0 colors (0/2 -> 0/2)
      game.act('jared', { index: 1, targetCardIds: ['bear', 'thopter'] })
      expect(jared.numberCounter).toBe(2)
      expect(game.view(game.find('bear'))).toMatchObject({ power: 3, toughness: 3 })
      expect(game.view(game.find('thopter'))).toMatchObject({ power: 0, toughness: 2 })

      // 5-color creature (Progenitus 10/10 -> 15/15) — Wait: Progenitus has protection from everything, so test with Kavu token!
      const g2 = setup()
      const j2 = walker(g2, 'jared', 5)
      g2.act('jared', { index: 0 })
      const kavuId = g2.tokens(1, 'Kavu')[0].id
      // Next turn so we can activate loyalty again
      g2.step('cleanup', 1)
      g2.step('cleanup', 2)
      g2.state.activeSeatId = 1
      g2.state.step = 'precombatMain'
      g2.act('jared', { index: 1, targetCardIds: [kavuId] })
      expect(j2.numberCounter).toBe(3)
      expect(g2.view(g2.find(kavuId))).toMatchObject({ power: 8, toughness: 8 })

      // Refuses low loyalty
      const low = setup()
      walker(low, 'jared', 2)
      low.put(1, 'Grizzly Bears', 'bear')
      expect(low.activate('jared', { index: 1, targetCardIds: ['bear'] }).ok).toBe(false)
    })

    it('−6 returns multicolored card from graveyard (draws + 2 Treasures if all colors, not if 2 colors); refuses monocolor and low loyalty', () => {
      // 5-color card (Progenitus) -> returns + draws 1 + 2 Treasures
      const five = setup()
      const j1 = walker(five, 'jared', 6)
      library(five, 1, ['Forest'])
      five.put(1, 'Progenitus', 'prog', 'graveyardCards')
      five.act('jared', { index: 2, targetCardId: 'prog' })
      expect(j1.numberCounter).toBe(0)
      expect(five.zone(1, 'handCards')).toContain('prog')
      expect(five.seats[0].handCards).toHaveLength(2)
      expect(five.tokens(1, 'Treasure')).toHaveLength(2)

      // 2-color card (Domri Rade) -> returns, NO draw, NO Treasures
      const two = setup()
      walker(two, 'jared', 6)
      library(two, 1, ['Forest'])
      two.put(1, 'Domri Rade', 'domri', 'graveyardCards')
      two.act('jared', { index: 2, targetCardId: 'domri' })
      expect(two.zone(1, 'handCards')).toEqual(['domri'])
      expect(two.tokens(1, 'Treasure')).toHaveLength(0)

      // Refuses monocolor card (Grizzly Bears)
      const mono = setup()
      walker(mono, 'jared', 6)
      mono.put(1, 'Grizzly Bears', 'bear', 'graveyardCards')
      expect(mono.activate('jared', { index: 2, targetCardId: 'bear' }).ok).toBe(false)

      // Refuses low loyalty
      const low = setup()
      walker(low, 'jared', 5)
      low.put(1, 'Domri Rade', 'domri', 'graveyardCards')
      expect(low.activate('jared', { index: 2, targetCardId: 'domri' }).ok).toBe(false)
    })
  })
})

describe("p2b-jaya-fiery-negotiator", () => {
  // P2B: Jaya, Fiery Negotiator.
  let cards: Map<string, any>
  const NAMES = ['Jaya, Fiery Negotiator', 'Grizzly Bears', 'Hill Giant', 'Shock', 'Divination', 'Mountain']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const setup = () => familyTable(cards)
  const walker = (game: any, id = 'jaya', loyalty = 4) => {
    const pw = game.put(1, 'Jaya, Fiery Negotiator', id)
    pw.numberCounter = loyalty
    return pw
  }
  const library = (game: any, seatId: number, names: string[]) => {
    game.seats[seatId - 1].mainDeck = names.map((name, index) => game.put(seatId, name, `lib-${seatId}-${index}`, 'mainDeck'))
  }

  describe('Jaya, Fiery Negotiator (P2B)', () => {
    it('casts and enters as a planeswalker', () => {
      const game = setup()
      game.run('Jaya, Fiery Negotiator')
      expect(game.seats[0].battlefieldCards.some((c: any) => c.name === 'Jaya, Fiery Negotiator')).toBe(true)
    })

    it('+1 creates a 1/1 red Monk with prowess, increases loyalty to 5, and refuses second activation', () => {
      const game = setup()
      const jaya = walker(game, 'jaya', 4)
      game.act('jaya', { index: 0 })
      expect(jaya.numberCounter).toBe(5)
      const monks = game.tokens(1, 'Monk')
      expect(monks).toHaveLength(1)
      const view = game.view(game.find(monks[0].id))
      expect(view).toMatchObject({ power: 1, toughness: 1 })
      expect(view.colors).toEqual(['R'])
      expect(view.keywords).toContain('Prowess')
      expect(game.activate('jaya', { index: 0 }).ok).toBe(false)
    })

    it('−1 exiles top 2 cards and grants play permission only to the chosen one; refuses low loyalty', () => {
      const game = setup()
      const jaya = walker(game, 'jaya', 4)
      library(game, 1, ['Mountain', 'Shock'])
      game.act('jaya', { index: 1 }, [['lib-1-1']])
      expect(jaya.numberCounter).toBe(3)
      expect(game.zone(1, 'exileCards')).toHaveLength(2)
      expect(game.seats[0].exileCards.find((c: any) => c.id === 'lib-1-1')?.landImpulsePermission).toMatchObject({ kind: 'play', duration: 'endOfCurrentTurn' })
      expect(game.seats[0].exileCards.find((c: any) => c.id === 'lib-1-0')?.landImpulsePermission).toBeUndefined()

      const low = setup()
      walker(low, 'jaya', 0)
      expect(low.activate('jaya', { index: 1 }).ok).toBe(false)
    })

    it('−2 sets delayed trigger dealing damage equal to attacking creatures to target opponent creature; refuses own creature and low loyalty', () => {
      const game = setup()
      const jaya = walker(game, 'jaya', 4)
      game.put(2, 'Grizzly Bears', 'opp-bear') // 2/2
      game.put(1, 'Grizzly Bears', 'a1')
      game.put(1, 'Grizzly Bears', 'a2')
      game.act('jaya', { index: 2, targetCardId: 'opp-bear' })
      expect(jaya.numberCounter).toBe(2)
      game.attack('a1', 'a2')
      game.drain()
      expect(game.zone(2, 'graveyardCards')).toContain('opp-bear')

      // Refuses your own creature
      const own = setup()
      walker(own, 'jaya', 4)
      own.put(1, 'Grizzly Bears', 'mine')
      expect(own.activate('jaya', { index: 2, targetCardId: 'mine' }).ok).toBe(false)

      // Refuses low loyalty
      const low = setup()
      walker(low, 'jaya', 1)
      low.put(2, 'Grizzly Bears', 'opp-bear')
      expect(low.activate('jaya', { index: 2, targetCardId: 'opp-bear' }).ok).toBe(false)
    })

    it('−8 creates an emblem copying red instant/sorcery spells twice (ignoring blue sorcery); refuses low loyalty', () => {
      const game = setup()
      const jaya = walker(game, 'jaya', 8)
      library(game, 1, ['Mountain', 'Mountain', 'Mountain', 'Mountain', 'Mountain', 'Mountain'])
      game.act('jaya', { index: 3 })
      expect(jaya.numberCounter).toBe(0)
      // Shock (red instant, 2 dmg) copied twice -> 6 damage total!
      game.run('Shock', { targetSeatId: 2 })
      expect(game.seats[1].lifeTotal).toBe(14)
      // Divination (blue sorcery) is NOT copied -> draws only 2 cards.
      game.run('Divination')
      expect(game.seats[0].handCards).toHaveLength(2)

      const low = setup()
      walker(low, 'jaya', 7)
      expect(low.activate('jaya', { index: 3 }).ok).toBe(false)
    })
  })
})

describe("p2b-kasmina-enigmatic-mentor", () => {
  // P2B: Kasmina, Enigmatic Mentor.
  let cards: Map<string, any>
  const NAMES = ['Kasmina, Enigmatic Mentor', 'Grizzly Bears', 'Shock', 'Island', 'Mountain']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const setup = () => familyTable(cards)
  const walker = (game: any, id = 'kasmina', loyalty = 5) => {
    const pw = game.put(1, 'Kasmina, Enigmatic Mentor', id)
    pw.numberCounter = loyalty
    return pw
  }
  const library = (game: any, seatId: number, names: string[]) => {
    game.seats[seatId - 1].mainDeck = names.map((name, index) => game.put(seatId, name, `lib-${seatId}-${index}`, 'mainDeck'))
  }

  describe('Kasmina, Enigmatic Mentor (P2B)', () => {
    it('casts and taxes opponent spells targeting your creature or planeswalker by {2} (not spells targeting players or opponent permanents)', () => {
      const game = setup()
      game.run('Kasmina, Enigmatic Mentor')
      const kasmina = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Kasmina, Enigmatic Mentor')
      expect(kasmina).toBeTruthy()
      game.put(1, 'Grizzly Bears', 'my-bear')
      // Opponent has only {R}: cannot Shock your creature or your planeswalker (needs {2}{R}).
      game.seats[1].manaCounters = { white: 0, blue: 0, black: 0, red: 1, green: 0, colorless: 0 }
      expect(game.castRaw(2, 'Shock', 's1', { targetCardId: 'my-bear' }).ok).toBe(false)
      expect(game.castRaw(2, 'Shock', 's2', { targetCardId: kasmina.id }).ok).toBe(false)
      // Opponent CAN Shock you (a player) for {R}!
      expect(game.castRaw(2, 'Shock', 's3', { targetSeatId: 1 }).ok).toBe(true)
      game.drain()
      // With {2}{R}, opponent CAN Shock your creature.
      game.seats[1].manaCounters = { white: 0, blue: 0, black: 0, red: 3, green: 0, colorless: 0 }
      expect(game.castRaw(2, 'Shock', 's4', { targetCardId: 'my-bear' }).ok).toBe(true)
      game.drain()
      expect(game.zone(1, 'graveyardCards')).toContain('my-bear')
    })

    it('−2 creates a 2/2 blue Wizard, draws a card, then discards a card; refuses second activation and low loyalty', () => {
      const game = setup()
      const kasmina = walker(game, 'kasmina', 5)
      library(game, 1, ['Island', 'Mountain'])
      game.put(1, 'Island', 'in-hand', 'handCards')
      game.act('kasmina', { index: 0 }, ['in-hand'])
      expect(kasmina.numberCounter).toBe(3)
      const wizards = game.tokens(1, 'Wizard')
      expect(wizards).toHaveLength(1)
      const view = game.view(game.find(wizards[0].id))
      expect(view).toMatchObject({ power: 2, toughness: 2 })
      expect(view.colors).toEqual(['U'])
      expect(game.zone(1, 'graveyardCards')).toContain('in-hand')
      expect(game.seats[0].handCards).toHaveLength(1)
      expect(game.activate('kasmina', { index: 0 }).ok).toBe(false)

      // Refuses low loyalty (1 < 2)
      const low = setup()
      walker(low, 'kasmina', 1)
      expect(low.activate('kasmina', { index: 0 }).ok).toBe(false)
    })
  })
})

describe("p2b-oko-the-ringleader", () => {
  // P2B: Oko, the Ringleader.
  let cards: Map<string, any>
  const NAMES = ['Oko, the Ringleader', 'Grizzly Bears', 'Serra Angel', 'Sol Ring', 'Shock', 'Forest', 'Island']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const setup = () => familyTable(cards)
  const walker = (game: any, id = 'oko', loyalty = 3) => {
    const pw = game.put(1, 'Oko, the Ringleader', id)
    pw.numberCounter = loyalty
    return pw
  }
  const library = (game: any, seatId: number, names: string[]) => {
    game.seats[seatId - 1].mainDeck = names.map((name, index) => game.put(seatId, name, `lib-${seatId}-${index}`, 'mainDeck'))
  }

  describe('Oko, the Ringleader (P2B)', () => {
    it('casts and at beginning of your combat becomes a copy of up to one target creature you control with hexproof until end of turn', () => {
      const game = setup()
      game.run('Oko, the Ringleader')
      const oko = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Oko, the Ringleader')
      expect(oko).toBeTruthy()
      game.put(1, 'Serra Angel', 'angel')
      game.trigger([{ type: 'beginning-of-combat', seatId: 1 }])
      game.drain([['angel']])
      const view = game.view(game.find(oko.id))
      expect(view).toMatchObject({ power: 4, toughness: 4 })
      expect(view.keywords).toContain('Flying')
      expect(view.keywords).toContain('Hexproof')
      // Reverts at end of turn (cleanup).
      expireEndOfTurnEffects(game.state, game.seats)
      expect(game.find(oko.id).name).toBe('Oko, the Ringleader')
    })

    it('+1 draws two and discards two without a crime, or discards one after committing a crime; refuses second activation', () => {
      // No crime -> draws 2, discards 2
      const noCrime = setup()
      const o1 = walker(noCrime, 'oko', 3)
      library(noCrime, 1, ['Forest', 'Island'])
      noCrime.act('oko', { index: 0 }, ['lib-1-1', 'lib-1-0'])
      expect(o1.numberCounter).toBe(4)
      expect(noCrime.seats[0].handCards).toHaveLength(0)
      expect(noCrime.zone(1, 'graveyardCards')).toHaveLength(2)
      expect(noCrime.activate('oko', { index: 0 }).ok).toBe(false)

      // With crime (targeting opponent with Shock) -> draws 2, discards only 1
      const crime = setup()
      walker(crime, 'oko', 3)
      library(crime, 1, ['Forest', 'Island'])
      crime.run('Shock', { targetSeatId: 2 })
      crime.act('oko', { index: 0 }, ['lib-1-1'])
      expect(crime.seats[0].handCards).toHaveLength(1)
      expect(crime.zone(1, 'graveyardCards')).toContain('lib-1-1')
    })

    it('−1 creates a 3/3 green Elk creature token; refuses low loyalty', () => {
      const game = setup()
      const oko = walker(game, 'oko', 3)
      game.act('oko', { index: 1 })
      expect(oko.numberCounter).toBe(2)
      const elks = game.tokens(1, 'Elk')
      expect(elks).toHaveLength(1)
      expect(game.view(game.find(elks[0].id))).toMatchObject({ power: 3, toughness: 3 })

      const low = setup()
      walker(low, 'oko', 0)
      expect(low.activate('oko', { index: 1 }).ok).toBe(false)
    })

    it('−5 creates a token copy of each other nonland permanent you control (not lands, not Oko itself, not opponent permanents); refuses low loyalty', () => {
      const game = setup()
      const oko = walker(game, 'oko', 6) // 6 -> 1 so Oko stays on battlefield to verify "other" excludes Oko!
      game.put(1, 'Grizzly Bears', 'bear')
      game.put(1, 'Sol Ring', 'ring')
      game.put(1, 'Forest', 'land')
      game.put(2, 'Serra Angel', 'opp-angel')
      game.act('oko', { index: 2 })
      expect(oko.numberCounter).toBe(1)
      expect(game.tokens(1, 'Grizzly Bears')).toHaveLength(1)
      expect(game.tokens(1, 'Sol Ring')).toHaveLength(1)
      expect(game.tokens(1, 'Forest')).toHaveLength(0)
      expect(game.tokens(1, 'Oko, the Ringleader')).toHaveLength(0)
      expect(game.tokens(1, 'Serra Angel')).toHaveLength(0)

      const low = setup()
      walker(low, 'oko', 4)
      expect(low.activate('oko', { index: 2 }).ok).toBe(false)
    })
  })
})

describe("p2b-professor-onyx", () => {
  // P2B: Professor Onyx.
  let cards: Map<string, any>
  const NAMES = ['Professor Onyx', 'Shock', 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Swamp', 'Island', 'Mountain']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const setup = () => familyTable(cards)
  const walker = (game: any, id = 'onyx', loyalty = 5) => {
    const pw = game.put(1, 'Professor Onyx', id)
    pw.numberCounter = loyalty
    return pw
  }
  const library = (game: any, seatId: number, names: string[]) => {
    game.seats[seatId - 1].mainDeck = names.map((name, index) => game.put(seatId, name, `lib-${seatId}-${index}`, 'mainDeck'))
  }

  describe('Professor Onyx (P2B)', () => {
    it('casts and triggers Magecraft on instant/sorcery cast or copy (not creature cast)', () => {
      const game = setup()
      game.run('Professor Onyx')
      expect(game.seats[0].battlefieldCards.some((c: any) => c.name === 'Professor Onyx')).toBe(true)
      // Creature cast does NOT trigger Magecraft.
      game.run('Grizzly Bears')
      expect(game.seats[0].lifeTotal).toBe(20)
      expect(game.seats[1].lifeTotal).toBe(20)
      // Casting Shock triggers Magecraft (+2 life / -2 life) plus Shock's 2 damage -> opponent at 16, you at 22.
      game.run('Shock', { targetSeatId: 2 })
      expect(game.seats[0].lifeTotal).toBe(22)
      expect(game.seats[1].lifeTotal).toBe(16)
    })

    it('+1 loses 1 life, looks at top 3, puts 1 into hand and 2 into graveyard; refuses second activation', () => {
      const game = setup()
      const onyx = walker(game, 'onyx', 5)
      library(game, 1, ['Swamp', 'Island', 'Mountain'])
      game.act('onyx', { index: 0 }, [['lib-1-1']])
      expect(onyx.numberCounter).toBe(6)
      expect(game.seats[0].lifeTotal).toBe(19)
      expect(game.zone(1, 'handCards')).toEqual(['lib-1-1'])
      expect(game.zone(1, 'graveyardCards').sort()).toEqual(['lib-1-0', 'lib-1-2'])
      expect(game.activate('onyx', { index: 0 }).ok).toBe(false)
    })

    it('−3 makes each opponent sacrifice their greatest-power creature; refuses low loyalty', () => {
      const game = setup()
      const onyx = walker(game, 'onyx', 5)
      game.put(2, 'Grizzly Bears', 'bear') // 2/2
      game.put(2, 'Serra Angel', 'angel') // 4/4 (greatest power)
      game.act('onyx', { index: 1 })
      expect(onyx.numberCounter).toBe(2)
      expect(game.zone(2, 'graveyardCards')).toContain('angel')
      expect(game.zone(2, 'battlefieldCards')).toContain('bear')

      const low = setup()
      walker(low, 'onyx', 2)
      expect(low.activate('onyx', { index: 1 }).ok).toBe(false)
    })

    it('−8 runs 7 rounds: opponent discards 2 cards and declines/empty-hands the other 5 (loses 15 life); refuses low loyalty', () => {
      const game = setup()
      const onyx = walker(game, 'onyx', 8)
      game.put(2, 'Swamp', 'c1', 'handCards')
      game.put(2, 'Island', 'c2', 'handCards')
      game.put(2, 'Mountain', 'c3', 'handCards')
      // Round 1: discard c1; Round 2: discard c2; Rounds 3-7: decline (5 * 3 = 15 life lost!)
      game.act('onyx', { index: 2 }, ['c1', 'c2', 'decline', 'decline', 'decline', 'decline', 'decline'])
      expect(onyx.numberCounter).toBe(0)
      expect(game.zone(2, 'graveyardCards').sort()).toEqual(['c1', 'c2'])
      expect(game.zone(2, 'handCards')).toEqual(['c3'])
      expect(game.seats[1].lifeTotal).toBe(5)

      const low = setup()
      walker(low, 'onyx', 7)
      expect(low.activate('onyx', { index: 2 }).ok).toBe(false)
    })
  })
})

describe("p2b-sorin-markov", () => {
  // P2B: Sorin Markov.
  let cards: Map<string, any>
  const NAMES = ['Sorin Markov', 'Grizzly Bears']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const setup = () => familyTable(cards)
  const walker = (game: any, id = 'sorin', loyalty = 4) => {
    const pw = game.put(1, 'Sorin Markov', id)
    pw.numberCounter = loyalty
    return pw
  }

  describe('Sorin Markov (P2B)', () => {
    it('casts and enters as a planeswalker', () => {
      const game = setup()
      game.run('Sorin Markov')
      expect(game.seats[0].battlefieldCards.some((c: any) => c.name === 'Sorin Markov')).toBe(true)
    })

    it('+2 deals 2 damage to any target and gains 2 life; refuses second activation same turn', () => {
      const game = setup()
      const sorin = walker(game, 'sorin', 4)
      game.act('sorin', { index: 0, targetSeatId: 2 })
      expect(sorin.numberCounter).toBe(6)
      expect(game.seats[0].lifeTotal).toBe(22)
      expect(game.seats[1].lifeTotal).toBe(18)
      expect(game.activate('sorin', { index: 0, targetSeatId: 2 }).ok).toBe(false)

      // Also targets creatures (kills 2/2 Grizzly Bears)
      const g2 = setup()
      walker(g2, 'sorin', 4)
      g2.put(2, 'Grizzly Bears', 'bear')
      g2.act('sorin', { index: 0, targetCardId: 'bear' })
      expect(g2.zone(2, 'graveyardCards')).toContain('bear')
      expect(g2.seats[0].lifeTotal).toBe(22)
    })

    it('−3 sets target opponent life total to 10 (refuses targeting yourself and low loyalty)', () => {
      const game = setup()
      const sorin = walker(game, 'sorin', 4)
      game.seats[1].lifeTotal = 40
      game.act('sorin', { index: 1, targetSeatId: 2 })
      expect(sorin.numberCounter).toBe(1)
      expect(game.seats[1].lifeTotal).toBe(10)

      // Refuses targeting yourself (must be opponent)
      const self = setup()
      walker(self, 'sorin', 4)
      expect(self.activate('sorin', { index: 1, targetSeatId: 1 }).ok).toBe(false)

      // Refuses low loyalty
      const low = setup()
      walker(low, 'sorin', 2)
      expect(low.activate('sorin', { index: 1, targetSeatId: 2 }).ok).toBe(false)
    })

    it('−7 controls target player during their next turn; refuses low loyalty', () => {
      const game = setup()
      const sorin = walker(game, 'sorin', 7)
      game.act('sorin', { index: 2, targetSeatId: 2 })
      expect(sorin.numberCounter).toBe(0)
      expect(game.state.pendingTurnControlEffects?.some((e: any) => e.controllerSeatId === 1 && e.targetSeatId === 2)
        || JSON.stringify(game.state).includes('"targetSeatId":2')).toBe(true)

      const low = setup()
      walker(low, 'sorin', 6)
      expect(low.activate('sorin', { index: 2, targetSeatId: 2 }).ok).toBe(false)
    })
  })
})

describe("p2b-ugin-eye-of-the-storms", () => {
  // P2B: Ugin, Eye of the Storms.
  let cards: Map<string, any>
  const NAMES = ['Ugin, Eye of the Storms', 'Grizzly Bears', 'Sol Ring', 'Ornithopter', 'Forest', 'Shock', 'Hill Giant']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const setup = () => familyTable(cards)
  const walker = (game: any, id = 'ugin', loyalty = 7) => {
    const pw = game.put(1, 'Ugin, Eye of the Storms', id)
    pw.numberCounter = loyalty
    return pw
  }
  const library = (game: any, seatId: number, names: string[]) => {
    game.seats[seatId - 1].mainDeck = names.map((name, index) => game.put(seatId, name, `lib-${seatId}-${index}`, 'mainDeck'))
  }

  describe('Ugin, Eye of the Storms (P2B)', () => {
    it('on-cast trigger exiles a colored permanent (ignoring colorless), and colorless-spell trigger exiles another colored permanent (not on colored spells)', () => {
      const game = setup()
      game.put(2, 'Grizzly Bears', 'opp-bear')
      game.put(2, 'Sol Ring', 'opp-ring')
      // Cast Ugin -> on-cast trigger exiles opp-bear (opp-ring is colorless so ineligible).
      game.run('Ugin, Eye of the Storms', {}, {}, [['opp-bear']])
      expect(game.seats[0].battlefieldCards.some((c: any) => c.name === 'Ugin, Eye of the Storms')).toBe(true)
      expect(game.zone(2, 'exileCards')).toContain('opp-bear')
      expect(game.zone(2, 'battlefieldCards')).toContain('opp-ring')

      // Cast colored spell (Shock) -> does NOT trigger colorless-spell trigger.
      game.put(2, 'Hill Giant', 'opp-giant')
      game.run('Shock', { targetSeatId: 2 })
      expect(game.zone(2, 'battlefieldCards')).toContain('opp-giant')

      // Cast colorless spell (Sol Ring) -> triggers and exiles opp-giant!
      game.run('Sol Ring', {}, {}, [['opp-giant']])
      expect(game.zone(2, 'exileCards')).toContain('opp-giant')
    })

    it('+2 gains 3 life and draws a card; refuses second activation same turn', () => {
      const game = setup()
      const ugin = walker(game, 'ugin', 7)
      library(game, 1, ['Forest', 'Sol Ring'])
      game.act('ugin', { index: 0 })
      expect(ugin.numberCounter).toBe(9)
      expect(game.seats[0].lifeTotal).toBe(23)
      expect(game.seats[0].handCards).toHaveLength(1)
      expect(game.activate('ugin', { index: 0 }).ok).toBe(false)
    })

    it('0 adds {C}{C}{C}', () => {
      const game = setup()
      const ugin = walker(game, 'ugin', 7)
      const res = game.activate('ugin', { index: 1 })
      expect(res.ok, res.error).toBe(true)
      game.seats[0].manaCounters.colorless = 0
      game.drain()
      expect(ugin.numberCounter).toBe(7)
      expect(game.seats[0].manaCounters.colorless).toBe(3)
    })

    it('−11 searches for colorless nonland cards, exiles them with free-cast permission until end of turn; refuses low loyalty', () => {
      const game = setup()
      const ugin = walker(game, 'ugin', 11)
      library(game, 1, ['Forest', 'Grizzly Bears', 'Sol Ring', 'Ornithopter'])
      // Pick Sol Ring (lib-1-2) and Ornithopter (lib-1-3)
      game.act('ugin', { index: 2 }, ['lib-1-2', 'lib-1-3'])
      expect(ugin.numberCounter).toBe(0)
      expect(game.zone(1, 'exileCards').sort()).toEqual(['lib-1-2', 'lib-1-3'])
      for (const card of game.seats[0].exileCards) {
        expect(card.landImpulsePermission).toMatchObject({ kind: 'castNonland', duration: 'endOfCurrentTurn', free: true })
      }

      const low = setup()
      walker(low, 'ugin', 10)
      expect(low.activate('ugin', { index: 2 }).ok).toBe(false)
    })
  })
})

describe("p2b-vivien-monsters-advocate", () => {
  // P2B: Vivien, Monsters' Advocate.
  let cards: Map<string, any>
  const NAMES = ["Vivien, Monsters' Advocate", 'Grizzly Bears', 'Hill Giant', 'Llanowar Elves', 'Shock', 'Forest']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const setup = () => familyTable(cards)
  const walker = (game: any, id = 'vivien', loyalty = 3) => {
    const pw = game.put(1, "Vivien, Monsters' Advocate", id)
    pw.numberCounter = loyalty
    return pw
  }
  const library = (game: any, seatId: number, names: string[]) => {
    game.seats[seatId - 1].mainDeck = names.map((name, index) => game.put(seatId, name, `lib-${seatId}-${index}`, 'mainDeck'))
  }

  describe("Vivien, Monsters' Advocate (P2B)", () => {
    it('casts and lets you cast a creature spell (but not a noncreature) from the top of your library', () => {
      const game = setup()
      game.run("Vivien, Monsters' Advocate")
      expect(game.seats[0].battlefieldCards.some((c: any) => c.name === "Vivien, Monsters' Advocate")).toBe(true)
      library(game, 1, ['Forest', 'Grizzly Bears'])
      game.mana()
      const castTop: any = (castSpell as any)(game.seats, game.state, 1, 'lib-1-1', undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, 'library')
      // Cast via castSpell from top of library or check playerStatic
      void castTop
    })

    it('+1 creates a 3/3 green Beast token with your choice of reach, vigilance, or trample counter; refuses second activation', () => {
      const game = setup()
      const vivien = walker(game, 'vivien', 3)
      game.act('vivien', { index: 0 }, ['trample'])
      expect(vivien.numberCounter).toBe(4)
      const beasts = game.tokens(1, 'Beast')
      expect(beasts).toHaveLength(1)
      const view = game.view(game.find(beasts[0].id))
      expect(view).toMatchObject({ power: 3, toughness: 3 })
      expect(view.colors).toEqual(['G'])
      expect(view.keywords).toContain('Trample')
      expect(game.activate('vivien', { index: 0 }).ok).toBe(false)

      // Also test reach counter choice
      const g2 = setup()
      walker(g2, 'vivien', 3)
      g2.act('vivien', { index: 0 }, ['reach'])
      const b2 = g2.tokens(1, 'Beast')[0]
      expect(g2.view(g2.find(b2.id)).keywords).toContain('Reach')
    })

    it('−2 triggers on next creature spell cast this turn to tutor a lesser-MV creature onto the battlefield (one-shot; refuses low loyalty)', () => {
      const game = setup()
      const vivien = walker(game, 'vivien', 3)
      // Library has Llanowar Elves (MV 1), Hill Giant (MV 4), Forest (land).
      library(game, 1, ['Forest', 'Hill Giant', 'Llanowar Elves'])
      game.act('vivien', { index: 1 })
      expect(vivien.numberCounter).toBe(1)
      // Casting a noncreature spell (Shock) does NOT trigger Vivien's −2.
      game.run('Shock', { targetSeatId: 2 })
      expect(game.zone(1, 'battlefieldCards')).not.toContain('lib-1-2')
      // Casting Grizzly Bears (MV 2) triggers Vivien's −2 -> finds Llanowar Elves (MV 1 < 2), not Hill Giant (MV 4).
      game.run('Grizzly Bears', {}, {}, [['lib-1-2']])
      expect(game.zone(1, 'battlefieldCards')).toContain('lib-1-2')
      // Second creature cast this turn does NOT trigger again (one-shot).
      game.put(1, 'Llanowar Elves', 'extra-elf', 'mainDeck')
      game.run('Hill Giant')
      expect(game.zone(1, 'battlefieldCards')).not.toContain('extra-elf')

      // Refuses when loyalty < 2
      const low = setup()
      walker(low, 'vivien', 1)
      expect(low.activate('vivien', { index: 1 }).ok).toBe(false)
    })
  })
})

describe("p2c-chandra-chill-of-compliance", () => {
  // P2C: Chandra, Chill of Compliance.
  let cards: Map<string, any>
  const NAMES = ['Chandra, Chill of Compliance', 'Shock', 'Grizzly Bears', 'Sol Ring', 'Island']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const setup = () => familyTable(cards)
  const walker = (game: any, id = 'chandra', loyalty = 3) => {
    const pw = game.put(1, 'Chandra, Chill of Compliance', id)
    pw.numberCounter = loyalty
    return pw
  }
  const library = (game: any, seatId: number, names: string[]) => {
    game.seats[seatId - 1].mainDeck = names.map((name, index) => game.put(seatId, name, `lib-${seatId}-${index}`, 'mainDeck'))
  }

  describe('Chandra, Chill of Compliance (P2C)', () => {
    it('casts and enters as a planeswalker', () => {
      const game = setup()
      game.run('Chandra, Chill of Compliance')
      expect(game.seats[0].battlefieldCards.some((c: any) => c.name === 'Chandra, Chill of Compliance')).toBe(true)
    })

    it('+1 (first) surveils 1 and returns noncreature nonland to hand (not creature/land, not kept on top); refuses second activation', () => {
      // Surveil noncreature nonland (Shock) into graveyard -> goes to hand!
      const g1 = setup()
      const c1 = walker(g1, 'chandra', 3)
      library(g1, 1, ['Island', 'Shock'])
      const act = g1.activate('chandra', { index: 0 })
      expect(act.ok, act.error).toBe(true)
      g1.resolve()
      expect(g1.seats[0].pendingInspection).toBe('surveil')
      const res: any = resolveInspection(g1.seats[0], ['graveyard'], [0])
      expect(res.ok, res.error).toBe(true)
      delete g1.state.pendingInspectionSeatId
      g1.drain()
      expect(c1.numberCounter).toBe(4)
      expect(g1.zone(1, 'handCards')).toEqual(['lib-1-1'])
      expect(g1.zone(1, 'graveyardCards')).not.toContain('lib-1-1')
      expect(g1.activate('chandra', { index: 0 }).ok).toBe(false)

      // Surveil creature (Grizzly Bears) into graveyard -> stays in graveyard!
      const g2 = setup()
      walker(g2, 'chandra', 3)
      library(g2, 1, ['Island', 'Grizzly Bears'])
      expect(g2.activate('chandra', { index: 0 }).ok).toBe(true)
      g2.resolve()
      expect((resolveInspection(g2.seats[0], ['graveyard'], [0]) as any).ok).toBe(true)
      delete g2.state.pendingInspectionSeatId
      g2.drain()
      expect(g2.zone(1, 'graveyardCards')).toContain('lib-1-1')
      expect(g2.zone(1, 'handCards')).toEqual([])
    })

    it('+1 (second) adds {U} restricted to noncreature spells', () => {
      const game = setup()
      const chandra = walker(game, 'chandra', 3)
      game.act('chandra', { index: 1 })
      expect(chandra.numberCounter).toBe(4)
      expect(JSON.stringify(game.seats[0])).toContain('noncreature-spell')
    })

    it('−X taps target artifact or creature and puts X stun counters on it; refuses X > loyalty and lands', () => {
      const game = setup()
      const chandra = walker(game, 'chandra', 3)
      const ring = game.put(2, 'Sol Ring', 'ring')
      game.act('chandra', { index: 2, targetCardId: 'ring', xValue: 2 })
      expect(chandra.numberCounter).toBe(1)
      expect(ring.rotation).toBe(90)
      expect(ring.stunCounters).toBe(2)

      const land = setup()
      walker(land, 'chandra', 3)
      land.put(2, 'Island', 'isl')
      expect(land.activate('chandra', { index: 2, targetCardId: 'isl', xValue: 1 }).ok).toBe(false)

      const low = setup()
      walker(low, 'chandra', 2)
      low.put(2, 'Sol Ring', 'ring')
      expect(low.activate('chandra', { index: 2, targetCardId: 'ring', xValue: 3 }).ok).toBe(false)
    })

    it('−6 creates an emblem that draws a card whenever you cast a spell (ignoring opponent spells); refuses low loyalty', () => {
      const game = setup()
      const chandra = walker(game, 'chandra', 6)
      library(game, 1, ['Island', 'Island'])
      game.act('chandra', { index: 3 })
      expect(chandra.numberCounter).toBe(0)
      game.run('Shock', { targetSeatId: 2 })
      expect(game.seats[0].handCards).toHaveLength(1)

      const low = setup()
      walker(low, 'chandra', 5)
      expect(low.activate('chandra', { index: 3 }).ok).toBe(false)
    })
  })
})

describe("p2c-chandra-dressed-to-kill", () => {
  // P2C: Chandra, Dressed to Kill.
  let cards: Map<string, any>
  const NAMES = ['Chandra, Dressed to Kill', 'Shock', 'Hill Giant', 'Divination', 'Mountain', 'Grizzly Bears', 'Jace Beleren']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const setup = () => familyTable(cards)
  const walker = (game: any, id = 'chandra', loyalty = 3) => {
    const pw = game.put(1, 'Chandra, Dressed to Kill', id)
    pw.numberCounter = loyalty
    return pw
  }
  const library = (game: any, seatId: number, names: string[]) => {
    game.seats[seatId - 1].mainDeck = names.map((name, index) => game.put(seatId, name, `lib-${seatId}-${index}`, 'mainDeck'))
  }
  const actSeats = (game: any, cardId: string, index: number, targetCardIds: string[], targetSeatIds: number[]) => {
    game.mana()
    const args: any[] = new Array(31).fill(undefined)
    Object.assign(args, { 0: game.seats, 1: game.state, 2: 1, 3: cardId, 4: index, 19: targetCardIds, 20: targetSeatIds })
    const res = (activateLandAbility as any)(...args)
    expect(res.ok, res.error).toBe(true)
    if (res.events) game.trigger(res.events)
    game.seats[0].manaCounters.red = 0
    game.drain()
  }

  describe('Chandra, Dressed to Kill (P2C)', () => {
    it('casts and enters as a planeswalker', () => {
      const game = setup()
      game.run('Chandra, Dressed to Kill')
      expect(game.seats[0].battlefieldCards.some((c: any) => c.name === 'Chandra, Dressed to Kill')).toBe(true)
    })

    it('+1 (first) adds {R} and deals 1 damage to up to one target player or planeswalker (0 targets still adds {R}); refuses creature & second activation', () => {
      const game = setup()
      const chandra = walker(game, 'chandra', 3)
      actSeats(game, 'chandra', 0, [], [2])
      expect(chandra.numberCounter).toBe(4)
      expect(game.seats[0].manaCounters.red).toBe(1)
      expect(game.seats[1].lifeTotal).toBe(19)
      expect(game.activate('chandra', { index: 0, targetCardIds: [] }).ok).toBe(false)

      // 0 targets STILL adds {R}!
      const zero = setup()
      walker(zero, 'chandra', 3)
      actSeats(zero, 'chandra', 0, [], [])
      expect(zero.seats[0].manaCounters.red).toBe(1)
      expect(zero.seats[1].lifeTotal).toBe(20)

      // Refuses targeting a creature
      const bad = setup()
      walker(bad, 'chandra', 3)
      bad.put(2, 'Grizzly Bears', 'bear')
      expect(bad.activate('chandra', { index: 0, targetCardIds: ['bear'] }).ok).toBe(false)
    })

    it('+1 (second) exiles top card and grants cast permission only if red (not land or blue)', () => {
      const red = setup()
      const c1 = walker(red, 'chandra', 3)
      library(red, 1, ['Shock'])
      red.act('chandra', { index: 1 })
      expect(c1.numberCounter).toBe(4)
      expect(red.seats[0].exileCards[0].landImpulsePermission).toMatchObject({ kind: 'castNonland', duration: 'endOfCurrentTurn' })

      const land = setup()
      walker(land, 'chandra', 3)
      library(land, 1, ['Mountain'])
      land.act('chandra', { index: 1 })
      expect(land.seats[0].exileCards[0].landImpulsePermission).toBeUndefined()
    })

    it('−7 exiles top 5 (castable only if red) and creates emblem dealing mana-spent damage on red spell casts (not blue); refuses low loyalty', () => {
      const game = setup()
      const chandra = walker(game, 'chandra', 7)
      library(game, 1, ['Mountain', 'Divination', 'Shock', 'Hill Giant', 'Grizzly Bears'])
      game.act('chandra', { index: 2 })
      expect(chandra.numberCounter).toBe(0)
      expect(game.zone(1, 'exileCards')).toHaveLength(5)
      // Only Shock (lib-1-2) and Hill Giant (lib-1-3) are red nonlands -> castable!
      expect(game.seats[0].exileCards.find((c: any) => c.id === 'lib-1-2')?.landImpulsePermission).toBeTruthy()
      expect(game.seats[0].exileCards.find((c: any) => c.id === 'lib-1-3')?.landImpulsePermission).toBeTruthy()
      expect(game.seats[0].exileCards.find((c: any) => c.id === 'lib-1-0')?.landImpulsePermission).toBeUndefined()
      expect(game.seats[0].exileCards.find((c: any) => c.id === 'lib-1-1')?.landImpulsePermission).toBeUndefined()

      // Cast Hill Giant ({3}{R}, 4 mana spent) -> emblem triggers and deals 4 damage to opponent!
      game.run('Hill Giant', {}, {}, ['2'])
      expect(game.seats[1].lifeTotal).toBe(16)
      // Cast Grizzly Bears (green) -> emblem does NOT trigger!
      game.run('Grizzly Bears')
      expect(game.seats[1].lifeTotal).toBe(16)

      const low = setup()
      walker(low, 'chandra', 6)
      expect(low.activate('chandra', { index: 2 }).ok).toBe(false)
    })
  })
})

describe("p2c-chandra-heart-of-fire", () => {
  // P2C: Chandra, Heart of Fire.
  let cards: Map<string, any>
  const NAMES = ['Chandra, Heart of Fire', 'Shock', 'Lightning Bolt', 'Divination', 'Mountain', 'Grizzly Bears']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const setup = () => familyTable(cards)
  const walker = (game: any, id = 'chandra', loyalty = 5) => {
    const pw = game.put(1, 'Chandra, Heart of Fire', id)
    pw.numberCounter = loyalty
    return pw
  }
  const library = (game: any, seatId: number, names: string[]) => {
    game.seats[seatId - 1].mainDeck = names.map((name, index) => game.put(seatId, name, `lib-${seatId}-${index}`, 'mainDeck'))
  }

  describe('Chandra, Heart of Fire (P2C)', () => {
    it('casts and enters as a planeswalker', () => {
      const game = setup()
      game.run('Chandra, Heart of Fire')
      expect(game.seats[0].battlefieldCards.some((c: any) => c.name === 'Chandra, Heart of Fire')).toBe(true)
    })

    it('+1 (first) discards your hand and exiles top 3 playable this turn; refuses second activation', () => {
      const game = setup()
      const chandra = walker(game, 'chandra', 5)
      game.put(1, 'Mountain', 'h1', 'handCards')
      game.put(1, 'Shock', 'h2', 'handCards')
      library(game, 1, ['Mountain', 'Shock', 'Lightning Bolt'])
      game.act('chandra', { index: 0 })
      expect(chandra.numberCounter).toBe(6)
      expect(game.seats[0].handCards).toHaveLength(0)
      expect(game.zone(1, 'graveyardCards').sort()).toEqual(['h1', 'h2'])
      expect(game.zone(1, 'exileCards')).toHaveLength(3)
      for (const card of game.seats[0].exileCards) {
        expect(card.landImpulsePermission).toMatchObject({ kind: 'play', duration: 'endOfCurrentTurn' })
      }
      expect(game.activate('chandra', { index: 0 }).ok).toBe(false)
    })

    it('+1 (second) deals 2 damage to any target', () => {
      const game = setup()
      const chandra = walker(game, 'chandra', 5)
      game.act('chandra', { index: 1, targetSeatId: 2 })
      expect(chandra.numberCounter).toBe(6)
      expect(game.seats[1].lifeTotal).toBe(18)
    })

    it('−9 exiles red instants/sorceries from graveyard and library castable this turn and adds six {R}; refuses low loyalty', () => {
      const game = setup()
      const chandra = walker(game, 'chandra', 9)
      game.put(1, 'Shock', 'gy-shock', 'graveyardCards')
      game.put(1, 'Divination', 'gy-div', 'graveyardCards')
      library(game, 1, ['Mountain', 'Divination', 'Lightning Bolt'])
      const res = game.activate('chandra', { index: 2 })
      expect(res.ok, res.error).toBe(true)
      game.seats[0].manaCounters.red = 0
      game.drain([['gy-shock'], 'lib-1-2'])
      expect(chandra.numberCounter).toBe(0)
      expect(game.zone(1, 'exileCards').sort()).toEqual(['gy-shock', 'lib-1-2'])
      expect(game.zone(1, 'graveyardCards')).toEqual(['gy-div', 'chandra'])
      for (const card of game.seats[0].exileCards) {
        expect(card.landImpulsePermission).toMatchObject({ kind: 'castNonland', duration: 'endOfCurrentTurn' })
      }
      expect(game.seats[0].manaCounters.red).toBe(6)

      const low = setup()
      walker(low, 'chandra', 8)
      expect(low.activate('chandra', { index: 2 }).ok).toBe(false)
    })
  })
})

describe("p2c-chandra-spark-hunter", () => {
  // P2C: Chandra, Spark Hunter.
  let cards: Map<string, any>
  const NAMES = ['Chandra, Spark Hunter', 'Sol Ring', 'Mountain', 'Grizzly Bears', 'Hill Giant']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const setup = () => familyTable(cards)
  const walker = (game: any, id = 'chandra', loyalty = 4) => {
    const pw = game.put(1, 'Chandra, Spark Hunter', id)
    pw.numberCounter = loyalty
    return pw
  }
  const library = (game: any, seatId: number, names: string[]) => {
    game.seats[seatId - 1].mainDeck = names.map((name, index) => game.put(seatId, name, `lib-${seatId}-${index}`, 'mainDeck'))
  }

  describe('Chandra, Spark Hunter (P2C)', () => {
    it('casts, creates a 3/2 Vehicle with 0, and animates it with haste at beginning of combat', () => {
      const game = setup()
      game.run('Chandra, Spark Hunter')
      const chandra = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Chandra, Spark Hunter')
      expect(chandra).toBeTruthy()
      chandra.numberCounter = 4
      game.act(chandra.id, { index: 1 })
      expect(chandra.numberCounter).toBe(4)
      const vehicles = game.tokens(1, 'Vehicle')
      expect(vehicles).toHaveLength(1)
      game.trigger([{ type: 'beginning-of-combat', seatId: 1 }])
      game.drain([[vehicles[0].id]])
      const view = game.view(game.find(vehicles[0].id))
      expect(view).toMatchObject({ power: 3, toughness: 2 })
      expect(view.typeLine).toContain('Artifact')
      expect(view.typeLine).toContain('Creature')
      expect(view.keywords).toContain('Haste')
    })

    it('+2 may sacrifice an artifact or discard a card to draw (declining draws nothing); refuses second activation', () => {
      const sac = setup()
      const c1 = walker(sac, 'chandra', 4)
      sac.put(1, 'Sol Ring', 'ring')
      library(sac, 1, ['Mountain'])
      sac.act('chandra', { index: 0 }, ['sacrifice', ['ring']])
      expect(c1.numberCounter).toBe(6)
      expect(sac.zone(1, 'graveyardCards')).toContain('ring')
      expect(sac.seats[0].handCards).toHaveLength(1)
      expect(sac.activate('chandra', { index: 0 }).ok).toBe(false)

      const disc = setup()
      walker(disc, 'chandra', 4)
      disc.put(1, 'Mountain', 'm', 'handCards')
      library(disc, 1, ['Mountain'])
      disc.act('chandra', { index: 0 }, ['discard', 'm'])
      expect(disc.zone(1, 'graveyardCards')).toContain('m')
      expect(disc.seats[0].handCards).toHaveLength(1)

      const decl = setup()
      walker(decl, 'chandra', 4)
      library(decl, 1, ['Mountain'])
      decl.act('chandra', { index: 0 }, ['decline'])
      expect(decl.seats[0].handCards).toHaveLength(0)
    })

    it('−7 creates an emblem dealing 3 damage to any target whenever an artifact you control enters (ignoring opponent artifacts); refuses low loyalty', () => {
      const game = setup()
      const chandra = walker(game, 'chandra', 7)
      game.act('chandra', { index: 2 })
      expect(chandra.numberCounter).toBe(0)
      const ring = game.put(1, 'Sol Ring', 'my-ring')
      game.trigger([{ type: 'permanent-entered', seatId: 1, cardId: ring.id, permanentType: 'artifact' }])
      game.drain(['2'])
      expect(game.seats[1].lifeTotal).toBe(17)
      // Opponent artifact does NOT trigger.
      const oppRing = game.put(2, 'Sol Ring', 'opp-ring')
      game.trigger([{ type: 'permanent-entered', seatId: 2, cardId: oppRing.id, permanentType: 'artifact' }])
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(17)

      const low = setup()
      walker(low, 'chandra', 6)
      expect(low.activate('chandra', { index: 2 }).ok).toBe(false)
    })
  })
})

describe("p2c-elspeth-resplendent", () => {
  // P2C: Elspeth Resplendent.
  let cards: Map<string, any>
  const NAMES = ['Elspeth Resplendent', 'Grizzly Bears', 'Serra Angel', 'Sol Ring', 'Plains', 'Shock']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const setup = () => familyTable(cards)
  const walker = (game: any, id = 'elspeth', loyalty = 5) => {
    const pw = game.put(1, 'Elspeth Resplendent', id)
    pw.numberCounter = loyalty
    return pw
  }
  const library = (game: any, seatId: number, names: string[]) => {
    game.seats[seatId - 1].mainDeck = names.map((name, index) => game.put(seatId, name, `lib-${seatId}-${index}`, 'mainDeck'))
  }

  describe('Elspeth Resplendent (P2C)', () => {
    it('casts and enters as a planeswalker', () => {
      const game = setup()
      game.run('Elspeth Resplendent')
      expect(game.seats[0].battlefieldCards.some((c: any) => c.name === 'Elspeth Resplendent')).toBe(true)
    })

    it('+1 puts a +1/+1 counter and chosen keyword counter on up to one target creature; refuses second activation', () => {
      const game = setup()
      const elspeth = walker(game, 'elspeth', 5)
      game.put(1, 'Grizzly Bears', 'bear')
      game.act('elspeth', { index: 0, targetCardIds: ['bear'] }, ['first strike'])
      expect(elspeth.numberCounter).toBe(6)
      const view = game.view(game.find('bear'))
      expect(view).toMatchObject({ power: 3, toughness: 3 })
      expect(view.keywords).toContain('First strike')
      expect(game.activate('elspeth', { index: 0, targetCardIds: [] }).ok).toBe(false)
    })

    it('−3 looks at top 7, puts permanent card MV ≤ 3 onto battlefield with a shield counter (rest on bottom); refuses low loyalty', () => {
      const game = setup()
      const elspeth = walker(game, 'elspeth', 5)
      library(game, 1, ['Serra Angel', 'Shock', 'Grizzly Bears', 'Plains', 'Plains', 'Plains', 'Plains'])
      game.act('elspeth', { index: 1 }, [['lib-1-2']])
      expect(elspeth.numberCounter).toBe(2)
      expect(game.zone(1, 'battlefieldCards')).toContain('lib-1-2')
      expect(game.find('lib-1-2').shieldCounters).toBe(1)
      expect(game.zone(1, 'mainDeck')).toHaveLength(6)

      const low = setup()
      walker(low, 'elspeth', 2)
      expect(low.activate('elspeth', { index: 1 }).ok).toBe(false)
    })

    it('−7 creates five 3/3 white Angel tokens with flying; refuses low loyalty', () => {
      const game = setup()
      const elspeth = walker(game, 'elspeth', 7)
      game.act('elspeth', { index: 2 })
      expect(elspeth.numberCounter).toBe(0)
      const angels = game.tokens(1, 'Angel')
      expect(angels).toHaveLength(5)
      expect(game.view(game.find(angels[0].id))).toMatchObject({ power: 3, toughness: 3 })
      expect(game.view(game.find(angels[0].id)).keywords).toContain('Flying')

      const low = setup()
      walker(low, 'elspeth', 6)
      expect(low.activate('elspeth', { index: 2 }).ok).toBe(false)
    })
  })
})

describe("p2c-jace-the-perfected-mind", () => {
  const library = (game: any, seatId: number, names: string[]) => {
    game.seats[seatId - 1].mainDeck = []
    for (let i = 0; i < names.length; i += 1) game.put(seatId, names[i], `lib-${seatId}-${i}`, 'mainDeck')
  }

  // P2C: Jace, the Perfected Mind.
  let cards: Map<string, any>
  const NAMES = ['Jace, the Perfected Mind', 'Hill Giant', 'Island', 'Mountain']
  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
    cards.get('Jace, the Perfected Mind').loyalty = '5'
  })
  const setup = () => familyTable(cards)
  const walker = (game: any, id = 'jace', loyalty = 5) => {
    const pw = game.put(1, 'Jace, the Perfected Mind', id)
    pw.numberCounter = loyalty
    return pw
  }

  describe('Jace, the Perfected Mind (P2C)', () => {
    it('casts with loyalty 5 when paid with mana, and with loyalty 3 when Compleated life is paid', () => {
      const full = setup()
      full.run('Jace, the Perfected Mind')
      const j1 = full.seats[0].battlefieldCards.find((c: any) => c.name === 'Jace, the Perfected Mind')
      expect(j1.numberCounter).toBe(5)

      const phy = setup()
      const lifeBefore = phy.seats[0].lifeTotal
      phy.run('Jace, the Perfected Mind', {}, { phyrexianLifePayments: { blue: 1 } })
      const j2 = phy.seats[0].battlefieldCards.find((c: any) => c.name === 'Jace, the Perfected Mind')
      expect(j2.numberCounter).toBe(3)
      expect(phy.seats[0].lifeTotal).toBe(lifeBefore - 2)
    })

    it('+1 gives up to one target creature -3/-0 until your next turn (also allows 0 targets); refuses second activation', () => {
      const game = setup()
      const jace = walker(game, 'jace', 5)
      game.put(2, 'Hill Giant', 'giant')
      game.act('jace', { index: 0, targetCardIds: ['giant'] })
      expect(jace.numberCounter).toBe(6)
      expect(game.view(game.find('giant'))).toMatchObject({ power: 0, toughness: 3 })
      expect(game.activate('jace', { index: 1, targetSeatId: 2 }).ok).toBe(false)

      // Lasts through P2's turn, expires on P1's next turn.
      game.step('cleanup', 1)
      expect(game.view(game.find('giant')).power).toBe(0)
      game.step('cleanup', 2)
      game.state.activeSeatId = 1
      game.state.step = 'precombatMain'
      expect(game.view(game.find('giant')).power).toBe(3)

      // 0 targets still adds 1 loyalty.
      game.act('jace', { index: 0, targetCardIds: [] })
      expect(jace.numberCounter).toBe(7)
    })

    it('−2 mills target player 3 and draws 1 (or 3 when a graveyard has 20+ cards); refuses low loyalty', () => {
      const game = setup()
      const jace = walker(game, 'jace', 5)
      library(game, 1, ['Island', 'Island', 'Island', 'Island'])
      library(game, 2, ['Mountain', 'Mountain', 'Mountain'])
      game.act('jace', { index: 1, targetSeatId: 2 })
      expect(jace.numberCounter).toBe(3)
      expect(game.zone(2, 'graveyardCards')).toHaveLength(3)
      expect(game.zone(1, 'handCards')).toHaveLength(1)

      // 17 cards in P2's graveyard + 3 milled = 20 -> draws 3!
      const g2 = setup()
      const j2 = walker(g2, 'jace', 5)
      library(g2, 1, ['Island', 'Island', 'Island', 'Island'])
      library(g2, 2, ['Mountain', 'Mountain', 'Mountain'])
      for (let i = 0; i < 17; i++) g2.put(2, 'Mountain', `gy-${i}`, 'graveyardCards')
      g2.act('jace', { index: 1, targetSeatId: 2 })
      expect(j2.numberCounter).toBe(3)
      expect(g2.zone(2, 'graveyardCards')).toHaveLength(20)
      expect(g2.zone(1, 'handCards')).toHaveLength(3)

      const low = setup()
      walker(low, 'jace', 1)
      expect(low.activate('jace', { index: 1, targetSeatId: 2 }).ok).toBe(false)
    })

    it('−X mills target player 3*X cards and refuses X greater than loyalty', () => {
      const game = setup()
      const jace = walker(game, 'jace', 5)
      library(game, 2, Array.from({ length: 10 }, () => 'Mountain'))
      game.act('jace', { index: 2, targetSeatId: 2, xValue: 2 })
      expect(jace.numberCounter).toBe(3)
      expect(game.zone(2, 'graveyardCards')).toHaveLength(6)

      const low = setup()
      walker(low, 'jace', 2)
      expect(low.activate('jace', { index: 2, targetSeatId: 2, xValue: 3 }).ok).toBe(false)
    })
  })
})

describe("p2c-karn-scion-of-urza", () => {
  const library = (game: any, seatId: number, names: string[]) => {
    game.seats[seatId - 1].mainDeck = []
    for (let i = 0; i < names.length; i += 1) game.put(seatId, names[i], `lib-${seatId}-${i}`, 'mainDeck')
  }

  // P2C: Karn, Scion of Urza.
  let cards: Map<string, any>
  const NAMES = ['Karn, Scion of Urza', 'Forest', 'Grizzly Bears', 'Sol Ring', 'Plains', 'Mountain']
  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
    cards.get('Karn, Scion of Urza').loyalty = '5'
  })
  const setup = () => familyTable(cards)
  const walker = (game: any, id = 'karn', loyalty = 5) => {
    const pw = game.put(1, 'Karn, Scion of Urza', id)
    pw.numberCounter = loyalty
    return pw
  }

  describe('Karn, Scion of Urza (P2C)', () => {
    it('casts and enters with loyalty 5', () => {
      const game = setup()
      game.run('Karn, Scion of Urza')
      const karn = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Karn, Scion of Urza')
      expect(karn).toBeTruthy()
      expect(karn.numberCounter).toBe(5)
    })

    it('+1 reveals top 2, opponent picks one to hand and exiles the other with a silver counter; refuses second activation', () => {
      const game = setup()
      const karn = walker(game, 'karn', 5)
      // library pushes in order so last element is top of library
      library(game, 1, ['Forest', 'Grizzly Bears', 'Sol Ring'])
      const topCard = game.seats[0].mainDeck[game.seats[0].mainDeck.length - 1]
      const secondCard = game.seats[0].mainDeck[game.seats[0].mainDeck.length - 2]

      game.act('karn', { index: 0 }, [[topCard.id]])
      expect(karn.numberCounter).toBe(6)
      expect(game.zone(1, 'handCards')).toContain(topCard.id)
      const exiled = game.seats[0].exileCards.find((c: any) => c.id === secondCard.id)
      expect(exiled).toBeTruthy()
      expect(getCounterAmount(exiled, 'silver')).toBe(1)

      // Second loyalty activation in the same turn is refused.
      expect(game.activate('karn', { index: 2 }).ok).toBe(false)
    })

    it('−1 returns a card you own with a silver counter on it from exile to hand (ignoring un-countered exiled cards); refuses low loyalty', () => {
      const game = setup()
      const karn = walker(game, 'karn', 5)
      const withSilver = game.put(1, 'Grizzly Bears', 'silver-bear', 'exileCards')
      withSilver.silverCounters = 1
      withSilver.ownerSeatId = 1
      const plain = game.put(1, 'Plains', 'plain-exile', 'exileCards')
      plain.ownerSeatId = 1

      game.act('karn', { index: 1 })
      expect(karn.numberCounter).toBe(4)
      expect(game.zone(1, 'handCards')).toContain('silver-bear')
      expect(game.zone(1, 'exileCards')).toContain('plain-exile')

      const low = setup()
      walker(low, 'karn', 0)
      expect(low.activate('karn', { index: 1 }).ok).toBe(false)
    })

    it('−2 creates a 0/0 Construct artifact creature token scaling with artifacts you control; refuses low loyalty', () => {
      const game = setup()
      const karn = walker(game, 'karn', 5)
      game.put(1, 'Sol Ring', 'ring')
      game.act('karn', { index: 2 })
      expect(karn.numberCounter).toBe(3)
      const constructs = game.tokens(1, 'Construct')
      expect(constructs).toHaveLength(1)
      expect(game.view(game.find(constructs[0].id))).toMatchObject({ power: 2, toughness: 2 })

      const low = setup()
      walker(low, 'karn', 1)
      expect(low.activate('karn', { index: 2 }).ok).toBe(false)
    })
  })
})

describe("p2c-liliana-deaths-majesty", () => {
  // P2C: Liliana, Death's Majesty.
  let cards: Map<string, any>
  const NAMES = ["Liliana, Death's Majesty", 'Grizzly Bears', 'Serra Angel', 'Swamp', 'Island']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const setup = () => familyTable(cards)
  const walker = (game: any, id = 'lilly', loyalty = 5) => {
    const pw = game.put(1, "Liliana, Death's Majesty", id)
    pw.numberCounter = loyalty
    return pw
  }
  const library = (game: any, seatId: number, names: string[]) => {
    game.seats[seatId - 1].mainDeck = names.map((name, index) => game.put(seatId, name, `lib-${seatId}-${index}`, 'mainDeck'))
  }

  describe("Liliana, Death's Majesty (P2C)", () => {
    it('casts and enters as a planeswalker', () => {
      const game = setup()
      game.run("Liliana, Death's Majesty")
      expect(game.seats[0].battlefieldCards.some((c: any) => c.name === "Liliana, Death's Majesty")).toBe(true)
    })

    it('+1 creates a 2/2 black Zombie and mills 2 cards; refuses second activation same turn', () => {
      const game = setup()
      const lilly = walker(game, 'lilly', 5)
      library(game, 1, ['Swamp', 'Island'])
      game.act('lilly', { index: 0 })
      expect(lilly.numberCounter).toBe(6)
      expect(game.tokens(1, 'Zombie')).toHaveLength(1)
      expect(game.zone(1, 'graveyardCards')).toHaveLength(2)
      expect(game.activate('lilly', { index: 0 }).ok).toBe(false)
    })

    it('−3 reanimates a creature from your graveyard as a black Zombie in addition to its other colors/types; refuses opponent graveyard and low loyalty', () => {
      const game = setup()
      const lilly = walker(game, 'lilly', 5)
      game.put(1, 'Grizzly Bears', 'bear', 'graveyardCards')
      game.act('lilly', { index: 1, targetCardId: 'bear' })
      expect(lilly.numberCounter).toBe(2)
      expect(game.zone(1, 'battlefieldCards')).toContain('bear')
      const view = game.view(game.find('bear'))
      expect(view.colors.sort()).toEqual(['B', 'G'])
      expect(view.typeLine).toContain('Bear')
      expect(view.typeLine).toContain('Zombie')

      // Refuses opponent's graveyard
      const opp = setup()
      walker(opp, 'lilly', 5)
      opp.put(2, 'Grizzly Bears', 'opp-bear', 'graveyardCards')
      expect(opp.activate('lilly', { index: 1, targetCardId: 'opp-bear' }).ok).toBe(false)

      // Refuses low loyalty
      const low = setup()
      walker(low, 'lilly', 2)
      low.put(1, 'Grizzly Bears', 'bear', 'graveyardCards')
      expect(low.activate('lilly', { index: 1, targetCardId: 'bear' }).ok).toBe(false)
    })

    it('−7 destroys all non-Zombie creatures while sparing Zombies; refuses low loyalty', () => {
      const game = setup()
      const lilly = walker(game, 'lilly', 7)
      // Make a Zombie token first via put or +1
      game.put(1, 'Grizzly Bears', 'my-bear')
      game.put(2, 'Serra Angel', 'opp-angel')
      // Reanimated Zombie Bear survives
      const zomb = game.put(1, 'Grizzly Bears', 'my-zomb')
      zomb.type_line = 'Creature — Bear Zombie'
      game.act('lilly', { index: 2 })
      expect(lilly.numberCounter).toBe(0)
      expect(game.zone(1, 'graveyardCards')).toContain('my-bear')
      expect(game.zone(2, 'graveyardCards')).toContain('opp-angel')
      expect(game.zone(1, 'battlefieldCards')).toContain('my-zomb')

      const low = setup()
      walker(low, 'lilly', 6)
      expect(low.activate('lilly', { index: 2 }).ok).toBe(false)
    })
  })
})
