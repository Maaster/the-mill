// Consolidated test suite (20 original files).
import '../server/engine/index.mjs'
import { describe, beforeAll, expect, it } from 'vitest'
import { loadCommanderCardMap } from './support/game-fixtures'
import { familyTable } from './support/family-table'
import { resolveInspection } from '../server/table/library-actions.mjs'
import { activateKeywordAbility, activateLandAbility } from '../server/rules-engine.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { table as makeTable } from './support/c3-table'
import { attack, drain } from './support/combat-table'

describe("p2c-liliana-of-the-veil", () => {
  // P2C: Liliana of the Veil.
  let cards: Map<string, any>
  const NAMES = ['Liliana of the Veil', 'Grizzly Bears', 'Hill Giant', 'Sol Ring', 'Swamp', 'Island']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const setup = (): any => familyTable(cards)
  const walker = (game: any, id = 'lilly', loyalty = 3) => {
    const pw = game.put(1, 'Liliana of the Veil', id)
    pw.numberCounter = loyalty
    return pw
  }

  describe('Liliana of the Veil (P2C)', () => {
    it('casts and enters as a planeswalker', () => {
      const game = setup()
      game.run('Liliana of the Veil')
      expect(game.seats[0].battlefieldCards.some((c: any) => c.name === 'Liliana of the Veil')).toBe(true)
    })

    it('+1 makes each player discard a card, increases loyalty to 4, and refuses second activation', () => {
      const game = setup()
      const lilly = walker(game, 'lilly', 3)
      game.put(1, 'Swamp', 'my-card', 'handCards')
      game.put(2, 'Island', 'opp-card', 'handCards')
      game.act('lilly', { index: 0 }, ['my-card', 'opp-card'])
      expect(lilly.numberCounter).toBe(4)
      expect(game.zone(1, 'graveyardCards')).toContain('my-card')
      expect(game.zone(2, 'graveyardCards')).toContain('opp-card')
      expect(game.activate('lilly', { index: 0 }).ok).toBe(false)
    })

    it('−2 makes target player sacrifice a creature; refuses low loyalty', () => {
      const game = setup()
      const lilly = walker(game, 'lilly', 3)
      game.put(2, 'Grizzly Bears', 'b1')
      game.put(2, 'Hill Giant', 'b2')
      game.act('lilly', { index: 1, targetSeatId: 2 }, [['b1']])
      expect(lilly.numberCounter).toBe(1)
      expect(game.zone(2, 'graveyardCards')).toContain('b1')
      expect(game.zone(2, 'battlefieldCards')).toContain('b2')

      const low = setup()
      walker(low, 'lilly', 1)
      expect(low.activate('lilly', { index: 1, targetSeatId: 2 }).ok).toBe(false)
    })

    it('−6 separates target player permanents into two piles and they sacrifice their chosen pile; refuses low loyalty', () => {
      const game = setup()
      const lilly = walker(game, 'lilly', 6)
      game.put(2, 'Grizzly Bears', 'p1')
      game.put(2, 'Sol Ring', 'p2')
      game.put(2, 'Swamp', 'p3')
      // Put p1 & p2 in pile 1 (p3 in pile 2); opponent chooses pile 'two' -> sacrifices only p3!
      game.act('lilly', { index: 2, targetSeatId: 2 }, [['p1', 'p2'], 'two'])
      expect(lilly.numberCounter).toBe(0)
      expect(game.zone(2, 'graveyardCards')).toContain('p3')
      expect(game.zone(2, 'battlefieldCards').sort()).toEqual(['p1', 'p2'])

      const low = setup()
      walker(low, 'lilly', 5)
      expect(low.activate('lilly', { index: 2, targetSeatId: 2 }).ok).toBe(false)
    })
  })
})

describe("p2c-nicol-bolas-god-pharaoh", () => {
  // P2C: Nicol Bolas, God-Pharaoh.
  let cards: Map<string, any>
  const NAMES = ['Nicol Bolas, God-Pharaoh', 'Grizzly Bears', 'Serra Angel', 'Jace Beleren', 'Sol Ring', 'Swamp', 'Island', 'Mountain']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const setup = (): any => familyTable(cards)
  const walker = (game: any, id = 'bolas', loyalty = 7) => {
    const pw = game.put(1, 'Nicol Bolas, God-Pharaoh', id)
    pw.numberCounter = loyalty
    return pw
  }
  const library = (game: any, seatId: number, names: string[]) => {
    game.seats[seatId - 1].mainDeck = names.map((name, index) => game.put(seatId, name, `lib-${seatId}-${index}`, 'mainDeck'))
  }

  describe('Nicol Bolas, God-Pharaoh (P2C)', () => {
    it('casts and enters as a planeswalker', () => {
      const game = setup()
      game.run('Nicol Bolas, God-Pharaoh')
      expect(game.seats[0].battlefieldCards.some((c: any) => c.name === 'Nicol Bolas, God-Pharaoh')).toBe(true)
    })

    it('+2 exiles from opponent library until a nonland and grants you free cast until end of turn; refuses second activation', () => {
      const game = setup()
      const bolas = walker(game, 'bolas', 7)
      // Top is Swamp (lib-2-2), then Serra Angel (lib-2-1), then Island (lib-2-0).
      library(game, 2, ['Island', 'Serra Angel', 'Swamp'])
      game.act('bolas', { index: 0, targetSeatId: 2 })
      expect(bolas.numberCounter).toBe(9)
      expect(game.zone(2, 'exileCards').sort()).toEqual(['lib-2-1', 'lib-2-2'])
      const stolen = game.seats[1].exileCards.find((c: any) => c.id === 'lib-2-1')
      expect(stolen?.landImpulsePermission).toMatchObject({ kind: 'castNonland', duration: 'endOfCurrentTurn', free: true, controllerSeatId: 1 })
      expect(game.activate('bolas', { index: 0, targetSeatId: 2 }).ok).toBe(false)
    })

    it('+1 makes each opponent exile two cards from their hand', () => {
      const game = setup()
      const bolas = walker(game, 'bolas', 7)
      game.put(2, 'Swamp', 'c1', 'handCards')
      game.put(2, 'Island', 'c2', 'handCards')
      game.put(2, 'Mountain', 'c3', 'handCards')
      game.act('bolas', { index: 1 }, [['c1', 'c2']])
      expect(bolas.numberCounter).toBe(8)
      expect(game.zone(2, 'exileCards').sort()).toEqual(['c1', 'c2'])
      expect(game.zone(2, 'handCards')).toEqual(['c3'])
    })

    it('−4 deals 7 damage to target opponent, opponent creature, or opponent planeswalker; refuses your own and low loyalty', () => {
      // Opponent
      const g1 = setup()
      const b1 = walker(g1, 'bolas', 7)
      g1.act('bolas', { index: 2, targetSeatId: 2 })
      expect(b1.numberCounter).toBe(3)
      expect(g1.seats[1].lifeTotal).toBe(13)

      // Opponent creature
      const g2 = setup()
      walker(g2, 'bolas', 7)
      g2.put(2, 'Serra Angel', 'angel')
      g2.act('bolas', { index: 2, targetCardId: 'angel' })
      expect(g2.zone(2, 'graveyardCards')).toContain('angel')

      // Opponent planeswalker
      const g3 = setup()
      walker(g3, 'bolas', 7)
      const oppJace = g3.put(2, 'Jace Beleren', 'opp-jace')
      oppJace.numberCounter = 3
      g3.act('bolas', { index: 2, targetCardId: 'opp-jace' })
      expect(g3.zone(2, 'graveyardCards')).toContain('opp-jace')

      // Refuses yourself and your own creature
      const bad = setup()
      walker(bad, 'bolas', 7)
      bad.put(1, 'Grizzly Bears', 'mine')
      expect(bad.activate('bolas', { index: 2, targetSeatId: 1 }).ok).toBe(false)
      expect(bad.activate('bolas', { index: 2, targetCardId: 'mine' }).ok).toBe(false)

      // Refuses low loyalty
      const low = setup()
      walker(low, 'bolas', 3)
      expect(low.activate('bolas', { index: 2, targetSeatId: 2 }).ok).toBe(false)
    })

    it('−12 exiles each nonland permanent your opponents control (leaving their lands and your permanents); refuses low loyalty', () => {
      const game = setup()
      const bolas = walker(game, 'bolas', 12)
      game.put(2, 'Grizzly Bears', 'opp-bear')
      game.put(2, 'Sol Ring', 'opp-ring')
      game.put(2, 'Swamp', 'opp-land')
      game.put(1, 'Sol Ring', 'my-ring')
      game.act('bolas', { index: 3 })
      expect(bolas.numberCounter).toBe(0)
      expect(game.zone(2, 'exileCards').sort()).toEqual(['opp-bear', 'opp-ring'])
      expect(game.zone(2, 'battlefieldCards')).toEqual(['opp-land'])
      expect(game.zone(1, 'battlefieldCards')).toContain('my-ring')

      const low = setup()
      walker(low, 'bolas', 11)
      expect(low.activate('bolas', { index: 3 }).ok).toBe(false)
    })
  })
})

describe("p2c-sarkhan-the-mad", () => {
  // P2C: Sarkhan the Mad.
  let cards: Map<string, any>
  const NAMES = ['Sarkhan the Mad', 'Grizzly Bears', 'Hill Giant', 'Shivan Dragon', 'Jace Beleren']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const setup = (): any => familyTable(cards)
  const walker = (game: any, id = 'sarkhan', loyalty = 7) => {
    const pw = game.put(1, 'Sarkhan the Mad', id)
    pw.numberCounter = loyalty
    return pw
  }
  const library = (game: any, seatId: number, names: string[]) => {
    game.seats[seatId - 1].mainDeck = names.map((name, index) => game.put(seatId, name, `lib-${seatId}-${index}`, 'mainDeck'))
  }

  describe('Sarkhan the Mad (P2C)', () => {
    it('casts and enters as a planeswalker', () => {
      const game = setup()
      game.run('Sarkhan the Mad')
      expect(game.seats[0].battlefieldCards.some((c: any) => c.name === 'Sarkhan the Mad')).toBe(true)
    })

    it('0 puts top card into hand and deals damage equal to its MV to Sarkhan; refuses second activation', () => {
      const game = setup()
      const sarkhan = walker(game, 'sarkhan', 7)
      library(game, 1, ['Grizzly Bears', 'Hill Giant']) // top is Hill Giant (MV 4)
      game.act('sarkhan', { index: 0 })
      expect(game.zone(1, 'handCards')).toEqual(['lib-1-1'])
      expect(sarkhan.numberCounter).toBe(3)
      expect(game.activate('sarkhan', { index: 0 }).ok).toBe(false)
    })

    it('−2 forces target creature controller to sacrifice it and gives that player a 5/5 red Dragon with flying; refuses low loyalty', () => {
      const game = setup()
      const sarkhan = walker(game, 'sarkhan', 7)
      game.put(2, 'Grizzly Bears', 'opp-bear')
      game.act('sarkhan', { index: 1, targetCardId: 'opp-bear' })
      expect(sarkhan.numberCounter).toBe(5)
      expect(game.zone(2, 'graveyardCards')).toContain('opp-bear')
      const oppDragons = game.tokens(2, 'Dragon')
      expect(oppDragons).toHaveLength(1)
      expect(game.view(game.find(oppDragons[0].id))).toMatchObject({ power: 5, toughness: 5 })
      expect(game.view(game.find(oppDragons[0].id)).keywords).toContain('Flying')

      const low = setup()
      walker(low, 'sarkhan', 1)
      low.put(2, 'Grizzly Bears', 'opp-bear')
      expect(low.activate('sarkhan', { index: 1, targetCardId: 'opp-bear' }).ok).toBe(false)
    })

    it('−4 has each Dragon you control deal its power to target player or planeswalker (ignoring non-Dragons and opponent Dragons); refuses creatures and low loyalty', () => {
      const game = setup()
      const sarkhan = walker(game, 'sarkhan', 7)
      game.put(1, 'Shivan Dragon', 'd1') // 5/5
      game.put(1, 'Shivan Dragon', 'd2') // 5/5
      game.put(1, 'Grizzly Bears', 'bear') // not Dragon
      game.put(2, 'Shivan Dragon', 'opp-d') // opponent's Dragon
      game.act('sarkhan', { index: 2, targetSeatId: 2 })
      expect(sarkhan.numberCounter).toBe(3)
      expect(game.seats[1].lifeTotal).toBe(10)

      // Also targets an opponent planeswalker
      const pwGame = setup()
      walker(pwGame, 'sarkhan', 7)
      pwGame.put(1, 'Shivan Dragon', 'd1')
      const oppJace = pwGame.put(2, 'Jace Beleren', 'opp-jace')
      oppJace.numberCounter = 3
      pwGame.act('sarkhan', { index: 2, targetCardId: 'opp-jace' })
      expect(pwGame.zone(2, 'graveyardCards')).toContain('opp-jace')

      // Refuses non-planeswalker creature target
      const bad = setup()
      walker(bad, 'sarkhan', 7)
      bad.put(2, 'Grizzly Bears', 'opp-bear')
      expect(bad.activate('sarkhan', { index: 2, targetCardId: 'opp-bear' }).ok).toBe(false)

      // Refuses low loyalty
      const low = setup()
      walker(low, 'sarkhan', 3)
      expect(low.activate('sarkhan', { index: 2, targetSeatId: 2 }).ok).toBe(false)
    })
  })
})

describe("p2c-sarkhan-the-masterless", () => {
  // P2C: Sarkhan the Masterless.
  let cards: Map<string, any>
  const NAMES = ['Sarkhan the Masterless', 'Jace Beleren', 'Shivan Dragon', 'Grizzly Bears', 'Hill Giant']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const setup = (): any => familyTable(cards)
  const walker = (game: any, id = 'sarkhan', loyalty = 5) => {
    const pw = game.put(1, 'Sarkhan the Masterless', id)
    pw.numberCounter = loyalty
    return pw
  }

  describe('Sarkhan the Masterless (P2C)', () => {
    it('casts and triggers when a creature attacks you, having each Dragon you control deal 1 damage to it', () => {
      const game = setup()
      game.run('Sarkhan the Masterless')
      expect(game.seats[0].battlefieldCards.some((c: any) => c.name === 'Sarkhan the Masterless')).toBe(true)
      game.put(1, 'Shivan Dragon', 'd1')
      game.put(1, 'Shivan Dragon', 'd2')
      game.put(2, 'Grizzly Bears', 'opp-bear') // 2/2 -> dies to 2 x 1 damage!
      game.trigger([{ type: 'creature-attacks', seatId: 2, cardId: 'opp-bear', targetSeatId: 1 }])
      game.drain()
      expect(game.zone(2, 'graveyardCards')).toContain('opp-bear')
    })

    it('+1 turns each planeswalker you control into a 4/4 red Dragon creature with flying (losing Planeswalker type) until end of turn; refuses second activation', () => {
      const game = setup()
      const sarkhan = walker(game, 'sarkhan', 5)
      const jace = game.put(1, 'Jace Beleren', 'jace')
      jace.numberCounter = 3
      const oppJace = game.put(2, 'Jace Beleren', 'opp-jace')
      oppJace.numberCounter = 3
      game.act('sarkhan', { index: 0 })
      expect(sarkhan.numberCounter).toBe(6)
      const sView = game.view(game.find('sarkhan'))
      expect(sView).toMatchObject({ power: 4, toughness: 4 })
      expect(sView.typeLine).toBe('Legendary Creature — Dragon')
      expect(sView.colors).toEqual(['R'])
      expect(sView.keywords).toContain('Flying')
      const jView = game.view(game.find('jace'))
      expect(jView).toMatchObject({ power: 4, toughness: 4 })
      expect(jView.typeLine).toBe('Legendary Creature — Dragon')
      expect(jView.colors).toEqual(['R'])
      // Opponent's planeswalker is unaffected.
      expect(game.view(game.find('opp-jace')).typeLine).toContain('Planeswalker')
      expect(game.activate('sarkhan', { index: 0 }).ok).toBe(false)
    })

    it('−3 creates a 4/4 red Dragon creature token with flying; refuses low loyalty', () => {
      const game = setup()
      const sarkhan = walker(game, 'sarkhan', 5)
      game.act('sarkhan', { index: 1 })
      expect(sarkhan.numberCounter).toBe(2)
      const dragons = game.tokens(1, 'Dragon')
      expect(dragons).toHaveLength(1)
      expect(game.view(game.find(dragons[0].id))).toMatchObject({ power: 4, toughness: 4 })
      expect(game.view(game.find(dragons[0].id)).keywords).toContain('Flying')

      const low = setup()
      walker(low, 'sarkhan', 2)
      expect(low.activate('sarkhan', { index: 1 }).ok).toBe(false)
    })
  })
})

describe("p2c-sorin-vampire-lord", () => {
  // P2C: Sorin, Vampire Lord.
  let cards: Map<string, any>
  const NAMES = ['Sorin, Vampire Lord', 'Grizzly Bears', 'Serra Angel', 'Vampire Nighthawk']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const setup = (): any => familyTable(cards)
  const walker = (game: any, id = 'sorin', loyalty = 4) => {
    const pw = game.put(1, 'Sorin, Vampire Lord', id)
    pw.numberCounter = loyalty
    return pw
  }

  describe('Sorin, Vampire Lord (P2C)', () => {
    it('casts and enters as a planeswalker', () => {
      const game = setup()
      game.run('Sorin, Vampire Lord')
      expect(game.seats[0].battlefieldCards.some((c: any) => c.name === 'Sorin, Vampire Lord')).toBe(true)
    })

    it('+1 gives up to one target creature +2/+0 until end of turn (0 allowed) and refuses second activation', () => {
      const game = setup()
      const sorin = walker(game, 'sorin', 4)
      game.put(1, 'Grizzly Bears', 'bear')
      game.act('sorin', { index: 0, targetCardIds: ['bear'] })
      expect(sorin.numberCounter).toBe(5)
      expect(game.view(game.find('bear'))).toMatchObject({ power: 4, toughness: 2 })
      expect(game.activate('sorin', { index: 0, targetCardIds: [] }).ok).toBe(false)

      // 0 targets allowed
      const none = setup()
      const s2 = walker(none, 'sorin', 4)
      none.act('sorin', { index: 0, targetCardIds: [] })
      expect(s2.numberCounter).toBe(5)
    })

    it('−2 deals 4 damage to any target and gains 4 life; refuses low loyalty', () => {
      const game = setup()
      const sorin = walker(game, 'sorin', 4)
      game.put(2, 'Serra Angel', 'angel') // 4/4
      game.act('sorin', { index: 1, targetCardId: 'angel' })
      expect(sorin.numberCounter).toBe(2)
      expect(game.zone(2, 'graveyardCards')).toContain('angel')
      expect(game.seats[0].lifeTotal).toBe(24)

      const low = setup()
      walker(low, 'sorin', 1)
      expect(low.activate('sorin', { index: 1, targetSeatId: 2 }).ok).toBe(false)
    })

    it('−8 grants each Vampire you control "{T}: Gain control of target creature." until end of turn (not non-Vampires); refuses low loyalty', () => {
      const game = setup()
      const sorin = walker(game, 'sorin', 8)
      const vamp = game.put(1, 'Vampire Nighthawk', 'vamp')
      vamp.enteredTurnNumber = 0 // no summoning sickness
      game.put(1, 'Grizzly Bears', 'bear')
      game.put(2, 'Serra Angel', 'opp-angel')
      game.act('sorin', { index: 2 })
      expect(sorin.numberCounter).toBe(0)
      // Activate granted tap ability on Vampire Nighthawk to steal opp-angel!
      game.act('vamp', { index: 0, targetCardId: 'opp-angel' })
      expect(vamp.rotation).toBe(90)
      expect(game.zone(1, 'battlefieldCards')).toContain('opp-angel')
      // Non-Vampire does NOT have the ability.
      expect(game.activate('bear', { index: 0, targetCardId: 'opp-angel' }).ok).toBe(false)

      const low = setup()
      walker(low, 'sorin', 7)
      expect(low.activate('sorin', { index: 2 }).ok).toBe(false)
    })
  })
})

describe("p2c-tezzeret-cruel-captain", () => {
  // P2C: Tezzeret, Cruel Captain.
  let cards: Map<string, any>
  const NAMES = ['Tezzeret, Cruel Captain', 'Sol Ring', 'Ornithopter', 'Grizzly Bears', 'Mind Stone', 'Island']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const setup = (): any => familyTable(cards)
  const walker = (game: any, id = 'tezz', loyalty = 4) => {
    const pw = game.put(1, 'Tezzeret, Cruel Captain', id)
    pw.numberCounter = loyalty
    return pw
  }
  const library = (game: any, seatId: number, names: string[]) => {
    game.seats[seatId - 1].mainDeck = names.map((name, index) => game.put(seatId, name, `lib-${seatId}-${index}`, 'mainDeck'))
  }

  describe('Tezzeret, Cruel Captain (P2C)', () => {
    it('casts and gains a loyalty counter when an artifact you control enters (not opponent artifact or non-artifact)', () => {
      const game = setup()
      game.run('Tezzeret, Cruel Captain')
      const tezz = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Tezzeret, Cruel Captain')
      expect(tezz).toBeTruthy()
      tezz.numberCounter = 4
      game.run('Sol Ring')
      expect(tezz.numberCounter).toBe(5)
      game.run('Grizzly Bears')
      expect(tezz.numberCounter).toBe(5)
      const oppRing = game.put(2, 'Sol Ring', 'opp-ring')
      game.trigger([{ type: 'permanent-entered', seatId: 2, cardId: oppRing.id, permanentType: 'artifact' }])
      game.drain()
      expect(tezz.numberCounter).toBe(5)
    })

    it('0 untaps target artifact or creature, adding +1/+1 only if artifact creature; refuses second activation', () => {
      // Artifact creature (Ornithopter 0/2 -> 1/3)
      const g1 = setup()
      const t1 = walker(g1, 'tezz', 4)
      const thop = g1.put(1, 'Ornithopter', 'thop')
      thop.rotation = 90
      g1.act('tezz', { index: 0, targetCardId: 'thop' })
      expect(t1.numberCounter).toBe(4)
      expect(thop.rotation).toBe(0)
      expect(g1.view(g1.find('thop'))).toMatchObject({ power: 1, toughness: 3 })
      expect(g1.activate('tezz', { index: 0, targetCardId: 'thop' }).ok).toBe(false)

      // Non-artifact creature (Grizzly Bears 2/2 -> untaps, stays 2/2)
      const g2 = setup()
      walker(g2, 'tezz', 4)
      const bear = g2.put(1, 'Grizzly Bears', 'bear')
      bear.rotation = 90
      g2.act('tezz', { index: 0, targetCardId: 'bear' })
      expect(bear.rotation).toBe(0)
      expect(g2.view(g2.find('bear'))).toMatchObject({ power: 2, toughness: 2 })
    })

    it('−3 searches for an artifact card with MV 1 or less (ignoring MV 2 Mind Stone); refuses low loyalty', () => {
      const game = setup()
      const tezz = walker(game, 'tezz', 4)
      library(game, 1, ['Island', 'Mind Stone', 'Sol Ring'])
      game.act('tezz', { index: 1 }, [['lib-1-2']])
      expect(tezz.numberCounter).toBe(1)
      expect(game.zone(1, 'handCards')).toEqual(['lib-1-2'])

      const low = setup()
      walker(low, 'tezz', 2)
      expect(low.activate('tezz', { index: 1 }).ok).toBe(false)
    })

    it('−7 emblem puts three +1/+1 counters on target artifact you control at your combat and animates noncreatures into 0/0 Robot artifact creatures; refuses low loyalty', () => {
      const game = setup()
      const tezz = walker(game, 'tezz', 7)
      game.put(1, 'Sol Ring', 'ring')
      game.act('tezz', { index: 2 })
      expect(tezz.numberCounter).toBe(0)
      game.trigger([{ type: 'beginning-of-combat', seatId: 1 }])
      game.drain(['ring'])
      const view = game.view(game.find('ring'))
      expect(view).toMatchObject({ power: 3, toughness: 3 })
      expect(view.typeLine).toContain('Artifact')
      expect(view.typeLine).toContain('Creature')
      expect(view.typeLine).toContain('Robot')

      const low = setup()
      walker(low, 'tezz', 6)
      expect(low.activate('tezz', { index: 2 }).ok).toBe(false)
    })
  })
})

describe("p2c-ugin-the-spirit-dragon", () => {
  // P2C: Ugin, the Spirit Dragon.
  let cards: Map<string, any>
  const NAMES = ['Ugin, the Spirit Dragon', 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Sol Ring', 'Forest', 'Shock']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const setup = (): any => familyTable(cards)
  const walker = (game: any, id = 'ugin', loyalty = 7) => {
    const pw = game.put(1, 'Ugin, the Spirit Dragon', id)
    pw.numberCounter = loyalty
    return pw
  }
  const library = (game: any, seatId: number, names: string[]) => {
    game.seats[seatId - 1].mainDeck = names.map((name, index) => game.put(seatId, name, `lib-${seatId}-${index}`, 'mainDeck'))
  }

  describe('Ugin, the Spirit Dragon (P2C)', () => {
    it('casts and enters as a planeswalker', () => {
      const game = setup()
      game.run('Ugin, the Spirit Dragon')
      expect(game.seats[0].battlefieldCards.some((c: any) => c.name === 'Ugin, the Spirit Dragon')).toBe(true)
    })

    it('+2 deals 3 damage to any target and refuses second activation same turn', () => {
      const game = setup()
      const ugin = walker(game, 'ugin', 7)
      game.act('ugin', { index: 0, targetSeatId: 2 })
      expect(ugin.numberCounter).toBe(9)
      expect(game.seats[1].lifeTotal).toBe(17)
      expect(game.activate('ugin', { index: 0, targetSeatId: 2 }).ok).toBe(false)
    })

    it('−X exiles each colored permanent with MV ≤ X (sparing colorless and MV > X); refuses X > loyalty', () => {
      const game = setup()
      const ugin = walker(game, 'ugin', 7)
      game.put(2, 'Grizzly Bears', 'bear') // green, MV 2 -> exiled
      game.put(2, 'Hill Giant', 'giant') // red, MV 4 -> exiled
      game.put(2, 'Serra Angel', 'angel') // white, MV 5 -> stays
      game.put(2, 'Sol Ring', 'ring') // colorless, MV 1 -> stays
      game.put(2, 'Forest', 'forest') // colorless land, MV 0 -> stays
      game.act('ugin', { index: 1, xValue: 4 })
      expect(ugin.numberCounter).toBe(3)
      expect(game.zone(2, 'exileCards').sort()).toEqual(['bear', 'giant'])
      expect(game.zone(2, 'battlefieldCards').sort()).toEqual(['angel', 'forest', 'ring'])

      // Refuses X > loyalty (8 > 7)
      const low = setup()
      walker(low, 'ugin', 7)
      expect(low.activate('ugin', { index: 1, xValue: 8 }).ok).toBe(false)
    })

    it('−10 gains 7 life, draws 7, and puts up to 7 permanent cards from hand onto battlefield; refuses low loyalty', () => {
      const game = setup()
      const ugin = walker(game, 'ugin', 10)
      library(game, 1, ['Forest', 'Shock', 'Grizzly Bears', 'Sol Ring', 'Forest', 'Forest', 'Forest'])
      game.act('ugin', { index: 2 }, [['lib-1-2', 'lib-1-3', 'lib-1-0']])
      expect(ugin.numberCounter).toBe(0)
      expect(game.seats[0].lifeTotal).toBe(27)
      expect(game.zone(1, 'battlefieldCards')).toContain('lib-1-2')
      expect(game.zone(1, 'battlefieldCards')).toContain('lib-1-3')
      expect(game.zone(1, 'battlefieldCards')).toContain('lib-1-0')
      expect(game.zone(1, 'handCards')).toContain('lib-1-1') // Shock stayed in hand

      const low = setup()
      walker(low, 'ugin', 9)
      expect(low.activate('ugin', { index: 2 }).ok).toBe(false)
    })
  })
})

describe("p2c-vivien-on-the-hunt", () => {
  // P2C: Vivien on the Hunt.
  let cards: Map<string, any>
  const NAMES = ['Vivien on the Hunt', 'Llanowar Elves', 'Grizzly Bears', 'Hill Giant', 'Forest', 'Shock']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const setup = (): any => familyTable(cards)
  const walker = (game: any, id = 'vivien', loyalty = 4) => {
    const pw = game.put(1, 'Vivien on the Hunt', id)
    pw.numberCounter = loyalty
    return pw
  }
  const library = (game: any, seatId: number, names: string[]) => {
    game.seats[seatId - 1].mainDeck = names.map((name, index) => game.put(seatId, name, `lib-${seatId}-${index}`, 'mainDeck'))
  }

  describe('Vivien on the Hunt (P2C)', () => {
    it('casts and enters as a planeswalker', () => {
      const game = setup()
      game.run('Vivien on the Hunt')
      expect(game.seats[0].battlefieldCards.some((c: any) => c.name === 'Vivien on the Hunt')).toBe(true)
    })

    it('+2 may sacrifice a creature (MV 1) to tutor MV 2 creature onto battlefield (declining searches nothing); refuses second activation', () => {
      const game = setup()
      const vivien = walker(game, 'vivien', 4)
      game.put(1, 'Llanowar Elves', 'elf') // MV 1
      library(game, 1, ['Forest', 'Hill Giant', 'Grizzly Bears']) // MV 0, 4, 2
      game.act('vivien', { index: 0 }, [['elf'], ['lib-1-2']])
      expect(vivien.numberCounter).toBe(6)
      expect(game.zone(1, 'graveyardCards')).toContain('elf')
      expect(game.zone(1, 'battlefieldCards')).toContain('lib-1-2')
      expect(game.activate('vivien', { index: 0 }).ok).toBe(false)

      // Declining sacrifice does not search.
      const decl = setup()
      walker(decl, 'vivien', 4)
      decl.put(1, 'Llanowar Elves', 'elf')
      library(decl, 1, ['Grizzly Bears'])
      decl.act('vivien', { index: 0 }, [[]])
      expect(decl.zone(1, 'battlefieldCards')).toContain('elf')
      expect(decl.zone(1, 'mainDeck')).toContain('lib-1-0')
    })

    it('+1 mills 5 and puts any number of milled creature cards into your hand (ignoring already-in-graveyard creatures)', () => {
      const game = setup()
      const vivien = walker(game, 'vivien', 4)
      game.put(1, 'Hill Giant', 'old-gy', 'graveyardCards')
      library(game, 1, ['Forest', 'Shock', 'Grizzly Bears', 'Llanowar Elves', 'Forest'])
      game.act('vivien', { index: 1 }, [['lib-1-2', 'lib-1-3']])
      expect(vivien.numberCounter).toBe(5)
      expect(game.zone(1, 'handCards').sort()).toEqual(['lib-1-2', 'lib-1-3'])
      expect(game.zone(1, 'graveyardCards')).toContain('old-gy')
      expect(game.zone(1, 'graveyardCards')).toContain('lib-1-1')
    })

    it('−1 creates a 4/4 green Rhino Warrior token; refuses low loyalty', () => {
      const game = setup()
      const vivien = walker(game, 'vivien', 4)
      game.act('vivien', { index: 2 })
      expect(vivien.numberCounter).toBe(3)
      const rhinos = game.tokens(1, 'Rhino Warrior')
      expect(rhinos).toHaveLength(1)
      expect(game.view(game.find(rhinos[0].id))).toMatchObject({ power: 4, toughness: 4 })

      const low = setup()
      walker(low, 'vivien', 0)
      expect(low.activate('vivien', { index: 2 }).ok).toBe(false)
    })
  })
})

describe("p2c-vronos-masked-inquisitor", () => {
  // P2C: Vronos, Masked Inquisitor.
  let cards: Map<string, any>
  const NAMES = ['Vronos, Masked Inquisitor', 'Jace Beleren', 'Sol Ring', 'Grizzly Bears', 'Island']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const setup = (): any => familyTable(cards)
  const walker = (game: any, id = 'vronos', loyalty = 5) => {
    const pw = game.put(1, 'Vronos, Masked Inquisitor', id)
    pw.numberCounter = loyalty
    return pw
  }

  describe('Vronos, Masked Inquisitor (P2C)', () => {
    it('casts and enters as a planeswalker', () => {
      const game = setup()
      game.run('Vronos, Masked Inquisitor')
      expect(game.seats[0].battlefieldCards.some((c: any) => c.name === 'Vronos, Masked Inquisitor')).toBe(true)
    })

    it('+1 phases out up to two other target planeswalkers you control at next end step (refuses self & opponent pw & second activation)', () => {
      const game = setup()
      const vronos = walker(game, 'vronos', 5)
      const jace = game.put(1, 'Jace Beleren', 'jace')
      jace.numberCounter = 3
      game.act('vronos', { index: 0, targetCardIds: ['jace'] })
      expect(vronos.numberCounter).toBe(6)
      expect(game.zone(1, 'battlefieldCards')).toContain('jace')
      // At next end step, Jace phases out!
      game.trigger([{ type: 'turn-end-step-begins', seatId: 1 }])
      game.drain()
      expect(game.zone(1, 'battlefieldCards')).not.toContain('jace')
      expect(game.seats[0].phasedOutPermanentGroups?.some((g: any) => g.id === 'jace')).toBe(true)
      expect(game.activate('vronos', { index: 0, targetCardIds: [] }).ok).toBe(false)

      // Refuses targeting Vronos himself ("other")
      const self = setup()
      walker(self, 'vronos', 5)
      expect(self.activate('vronos', { index: 0, targetCardIds: ['vronos'] }).ok).toBe(false)
    })

    it('−2 bounces up to one nonland permanent per opponent (refuses lands and your own); refuses low loyalty', () => {
      const game = setup()
      const vronos = walker(game, 'vronos', 5)
      game.put(2, 'Grizzly Bears', 'opp-bear')
      game.put(2, 'Sol Ring', 'opp-ring')
      game.act('vronos', { index: 1, targetCardIds: ['opp-bear'] })
      expect(vronos.numberCounter).toBe(3)
      expect(game.zone(2, 'handCards')).toContain('opp-bear')
      expect(game.zone(2, 'battlefieldCards')).toContain('opp-ring')

      // Refuses bouncing 2 permanents from the same opponent
      const two = setup()
      walker(two, 'vronos', 5)
      two.put(2, 'Grizzly Bears', 'b1')
      two.put(2, 'Sol Ring', 'r1')
      expect(two.activate('vronos', { index: 1, targetCardIds: ['b1', 'r1'] }).ok).toBe(false)

      // Refuses land
      const land = setup()
      walker(land, 'vronos', 5)
      land.put(2, 'Island', 'isl')
      expect(land.activate('vronos', { index: 1, targetCardIds: ['isl'] }).ok).toBe(false)

      // Refuses low loyalty
      const low = setup()
      walker(low, 'vronos', 1)
      expect(low.activate('vronos', { index: 1, targetCardIds: [] }).ok).toBe(false)
    })

    it('−7 permanently turns target artifact you control into a 9/9 Construct artifact creature with vigilance, indestructible, and can\'t be blocked; refuses opponent artifact & low loyalty', () => {
      const game = setup()
      const vronos = walker(game, 'vronos', 7)
      game.put(1, 'Sol Ring', 'ring')
      game.act('vronos', { index: 2, targetCardId: 'ring' })
      expect(vronos.numberCounter).toBe(0)
      const view = game.view(game.find('ring'))
      expect(view).toMatchObject({ power: 9, toughness: 9 })
      expect(view.typeLine).toContain('Artifact')
      expect(view.typeLine).toContain('Creature')
      expect(view.typeLine).toContain('Construct')
      expect(view.keywords).toContain('Vigilance')
      expect(view.keywords).toContain('Indestructible')
      expect(view.keywords).toContain("Can't be blocked")

      const opp = setup()
      walker(opp, 'vronos', 7)
      opp.put(2, 'Sol Ring', 'opp-ring')
      expect(opp.activate('vronos', { index: 2, targetCardId: 'opp-ring' }).ok).toBe(false)

      const low = setup()
      walker(low, 'vronos', 6)
      low.put(1, 'Sol Ring', 'ring')
      expect(low.activate('vronos', { index: 2, targetCardId: 'ring' }).ok).toBe(false)
    })
  })
})

describe("p2d-grand-master-of-flowers", () => {
  const library = (game: any, seatId: number, names: string[]) => {
    game.seats[seatId - 1].mainDeck = []
    for (let i = 0; i < names.length; i += 1) game.put(seatId, names[i], `lib-${seatId}-${i}`, 'mainDeck')
  }

  // P2D: Grand Master of Flowers.
  let cards: Map<string, any>
  const NAMES = ['Grand Master of Flowers', 'Monk of the Open Hand', 'Grizzly Bears', 'Serra Angel', 'Plains']
  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
    cards.get('Grand Master of Flowers').loyalty = '3'
  })
  const setup = (): any => familyTable(cards)
  const walker = (game: any, id = 'bahamut', loyalty = 3) => {
    const pw = game.put(1, 'Grand Master of Flowers', id)
    pw.numberCounter = loyalty
    return pw
  }

  describe('Grand Master of Flowers (P2D)', () => {
    it('casts and becomes a 7/7 Dragon God creature with flying and indestructible at 7+ loyalty (not below 7)', () => {
      const game = setup()
      game.run('Grand Master of Flowers')
      const gm = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Grand Master of Flowers')
      expect(gm.numberCounter).toBe(3)
      expect(game.view(gm).typeLine).toContain('Planeswalker')
      expect(game.view(gm).typeLine).not.toContain('Creature')

      gm.numberCounter = 7
      const view = game.view(gm)
      expect(view).toMatchObject({ power: 7, toughness: 7 })
      expect(view.typeLine).toBe('Legendary Creature — Dragon God')
      expect(view.keywords).toContain('Flying')
      expect(view.keywords).toContain('Indestructible')
    })

    it('+1 (first) prevents target creature without first strike, double strike, or vigilance from attacking or blocking until your next turn; refuses Serra Angel and second activation', () => {
      const game = setup()
      const gm = walker(game, 'bahamut', 3)
      const bear = game.put(2, 'Grizzly Bears', 'bear')
      game.put(2, 'Serra Angel', 'angel') // has Vigilance -> illegal target!
      expect(game.activate('bahamut', { index: 0, targetCardId: 'angel' }).ok).toBe(false)

      game.act('bahamut', { index: 0, targetCardId: 'bear' })
      expect(gm.numberCounter).toBe(4)
      expect(bear.cantAttackBlockUntilNextTurn).toMatchObject({ controllerSeatId: 1 })
      expect(bear.activatedAbilitiesDisabledUntilNextTurn).toBeUndefined()
      expect(game.activate('bahamut', { index: 1 }).ok).toBe(false)
    })

    it('+1 (second) searches graveyard or library for Monk of the Open Hand and puts it into hand', () => {
      // From graveyard:
      const gGy = setup()
      const gm1 = walker(gGy, 'bahamut', 3)
      gGy.put(1, 'Monk of the Open Hand', 'gy-monk', 'graveyardCards')
      gGy.act('bahamut', { index: 1 }, [['gy-monk'], 'no'])
      expect(gm1.numberCounter).toBe(4)
      expect(gGy.zone(1, 'handCards')).toContain('gy-monk')

      // From library:
      const gLib = setup()
      const gm2 = walker(gLib, 'bahamut', 3)
      library(gLib, 1, ['Plains', 'Monk of the Open Hand'])
      const monkId = gLib.seats[0].mainDeck[1].id
      gLib.act('bahamut', { index: 1 })
      expect(gm2.numberCounter).toBe(4)
      // Resolve library search choice if pending
      if (gLib.seats[0].pendingLibrarySearch) {
        gLib.search(1, [monkId])
      }
      expect(gLib.zone(1, 'handCards')).toContain(monkId)
    })
  })
})

describe("p2d-jace-unraveler-of-secrets", () => {
  const library = (game: any, seatId: number, names: string[]) => {
    game.seats[seatId - 1].mainDeck = []
    for (let i = 0; i < names.length; i += 1) game.put(seatId, names[i], `lib-${seatId}-${i}`, 'mainDeck')
  }

  // P2D: Jace, Unraveler of Secrets.
  let cards: Map<string, any>
  const NAMES = ['Jace, Unraveler of Secrets', 'Grizzly Bears', 'Island', 'Mountain', 'Shock']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const setup = (): any => familyTable(cards)
  const walker = (game: any, id = 'jace', loyalty = 5) => {
    const pw = game.put(1, 'Jace, Unraveler of Secrets', id)
    pw.numberCounter = loyalty
    return pw
  }

  describe('Jace, Unraveler of Secrets (P2D)', () => {
    it('casts and +1 scries 1 then draws a card; refuses second activation', () => {
      const game = setup()
      const jace = walker(game, 'jace', 5)
      library(game, 1, ['Island', 'Mountain'])
      const topId = game.seats[0].mainDeck[1].id
      const bottomId = game.seats[0].mainDeck[0].id
      const actRes = game.activate('jace', { index: 0 })
      expect(actRes.ok, actRes.error).toBe(true)
      game.resolve()
      expect(jace.numberCounter).toBe(6)
      expect(game.seats[0].pendingInspection).toBeTruthy()
      // Put top card (Mountain) on bottom, then resolve draw -> draws Island!
      const res = resolveInspection(game.seats[0], ['bottom'], [0]) as any
      expect(res.ok, res.error).toBe(true)
      delete game.state.pendingInspectionSeatId
      game.drain()
      expect(game.zone(1, 'handCards')).toContain(bottomId)
      expect(game.activate('jace', { index: 0 }).ok).toBe(false)
    })

    it('−2 bounces target creature to owner hand; refuses low loyalty', () => {
      const game = setup()
      const jace = walker(game, 'jace', 5)
      game.put(2, 'Grizzly Bears', 'bear')
      game.act('jace', { index: 1, targetCardId: 'bear' })
      expect(jace.numberCounter).toBe(3)
      expect(game.zone(2, 'handCards')).toContain('bear')

      const low = setup()
      walker(low, 'jace', 1)
      low.put(2, 'Grizzly Bears', 'bear')
      expect(low.activate('jace', { index: 1, targetCardId: 'bear' }).ok).toBe(false)
    })

    it('−8 emblem counters only the first spell an opponent casts each turn (not the second, and not your own); refuses low loyalty', () => {
      const game = setup()
      const jace = walker(game, 'jace', 8)
      game.act('jace', { index: 2 })
      expect(jace.numberCounter).toBe(0)

      // P1 casts a spell -> NOT countered!
      game.run('Grizzly Bears')
      expect(game.seats[0].battlefieldCards.some((c: any) => c.name === 'Grizzly Bears')).toBe(true)

      // Opponent's turn: first spell is countered by emblem!
      game.step('cleanup', 1)
      game.state.activeSeatId = 2
      game.state.step = 'precombatMain'
      const cast1 = game.cast('Grizzly Bears', {}, {}, 2)
      expect(cast1.ok, cast1.error).toBe(true)
      game.trigger(cast1.events ?? [])
      game.drain()
      expect(game.seats[1].battlefieldCards.some((c: any) => c.name === 'Grizzly Bears')).toBe(false)
      expect(game.seats[1].graveyardCards.some((c: any) => c.name === 'Grizzly Bears')).toBe(true)

      // Opponent's SECOND spell this turn resolves normally!
      const cast2 = game.cast('Shock', { targetSeatId: 1 }, {}, 2)
      expect(cast2.ok, cast2.error).toBe(true)
      game.trigger(cast2.events ?? [])
      game.drain()
      expect(game.seats[0].lifeTotal).toBe(18)

      const low = setup()
      walker(low, 'jace', 7)
      expect(low.activate('jace', { index: 2 }).ok).toBe(false)
    })
  })
})

describe("p2d-kaya-bane-of-the-dead", () => {
  // P2D: Kaya, Bane of the Dead.
  let cards: Map<string, any>
  const NAMES = ['Kaya, Bane of the Dead', 'Slippery Bogle', 'Leyline of Sanctity', 'Naturalize', 'Shock', 'Sol Ring', 'Grizzly Bears']
  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
    cards.get('Kaya, Bane of the Dead').loyalty = '7'
  })
  const setup = (): any => familyTable(cards)
  const walker = (game: any, id = 'kaya', loyalty = 7) => {
    const pw = game.put(1, 'Kaya, Bane of the Dead', id)
    pw.numberCounter = loyalty
    return pw
  }

  describe('Kaya, Bane of the Dead (P2D)', () => {
    it('casts with hybrid mana and lets your spells and abilities target hexproof opponents, hexproof creatures, and hexproof noncreature permanents', () => {
      const game = setup()
      game.run('Kaya, Bane of the Dead', {}, { hybridManaPayments: ['white', 'white', 'white'] })
      // Opponent has hexproof (Leyline of Sanctity), a hexproof creature (Slippery Bogle), and a hexproof noncreature artifact.
      game.put(2, 'Leyline of Sanctity', 'leyline')
      game.put(2, 'Slippery Bogle', 'bogle')
      const ring = game.put(2, 'Sol Ring', 'hex-ring')
      ring.keywords = ['Hexproof']

      // Can target hexproof opponent with Shock!
      game.run('Shock', { targetSeatId: 2 })
      expect(game.seats[1].lifeTotal).toBe(18)

      // Can target hexproof noncreature permanent (Sol Ring with Hexproof) with Naturalize!
      game.run('Naturalize', { targetCardId: 'hex-ring' })
      expect(game.zone(2, 'graveyardCards')).toContain('hex-ring')

      // Can target hexproof creature (Slippery Bogle) with Kaya's −3!
      const kaya = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Kaya, Bane of the Dead')
      game.act(kaya.id, { index: 0, targetCardId: 'bogle' })
      expect(kaya.numberCounter).toBe(4)
      expect(game.zone(2, 'exileCards')).toContain('bogle')

      // Second loyalty activation in same turn is refused.
      game.put(2, 'Grizzly Bears', 'bear')
      expect(game.activate(kaya.id, { index: 0, targetCardId: 'bear' }).ok).toBe(false)
    })

    it('refuses −3 when loyalty is below 3', () => {
      const low = setup()
      walker(low, 'kaya', 2)
      low.put(2, 'Grizzly Bears', 'bear')
      expect(low.activate('kaya', { index: 0, targetCardId: 'bear' }).ok).toBe(false)
    })
  })
})

describe("p2d-nahiri-storm-of-stone", () => {
  // P2D: Nahiri, Storm of Stone.
  let cards: Map<string, any>
  const NAMES = ['Nahiri, Storm of Stone', 'Grizzly Bears', 'Hill Giant', 'Short Sword']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const setup = (): any => familyTable(cards)
  const walker = (game: any, id = 'nahiri', loyalty = 6) => {
    const pw = game.put(1, 'Nahiri, Storm of Stone', id)
    pw.numberCounter = loyalty
    return pw
  }

  describe('Nahiri, Storm of Stone (P2D)', () => {
    it('casts with hybrid mana, grants first strike and {1} equip cost reduction only during your turn', () => {
      const game = setup()
      game.run('Nahiri, Storm of Stone', {}, { hybridManaPayments: ['red', 'red'] })
      game.put(1, 'Grizzly Bears', 'bear')
      game.put(1, 'Short Sword', 'sword') // Equip {1} -> free during your turn!
      expect(game.view(game.find('bear')).keywords).toContain('First Strike')

      // Equip Short Sword for 0 mana during P1's turn!
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      const eqRes = (activateKeywordAbility as any)(game.seats, game.state, 1, 'sword', 'equip', 'bear')
      expect(eqRes.ok, eqRes.error).toBe(true)
      game.drain()
      expect(game.find('sword').attachedToCardId).toBe('bear')

      // On opponent's turn, P1's creature no longer has first strike.
      game.state.activeSeatId = 2
      expect(game.view(game.find('bear')).keywords).not.toContain('First Strike')
    })

    it('−X deals X damage to target tapped creature, refuses untapped creature, second activation, and X > loyalty', () => {
      const game = setup()
      const nahiri = walker(game, 'nahiri', 6)
      const giant = game.put(2, 'Hill Giant', 'giant') // 3/3
      giant.rotation = 90
      game.put(2, 'Grizzly Bears', 'untapped-bear')

      // Refuses untapped creature.
      expect(game.activate('nahiri', { index: 0, targetCardId: 'untapped-bear', xValue: 2 }).ok).toBe(false)

      // −3 kills tapped 3/3 Hill Giant.
      game.act('nahiri', { index: 0, targetCardId: 'giant', xValue: 3 })
      expect(nahiri.numberCounter).toBe(3)
      expect(game.zone(2, 'graveyardCards')).toContain('giant')

      // Refuses second loyalty activation in the same turn.
      const tapped2 = game.put(2, 'Grizzly Bears', 'bear2')
      tapped2.rotation = 90
      expect(game.activate('nahiri', { index: 0, targetCardId: 'bear2', xValue: 1 }).ok).toBe(false)

      // Refuses X greater than loyalty.
      const low = setup()
      walker(low, 'nahiri', 2)
      const g = low.put(2, 'Hill Giant', 'g')
      g.rotation = 90
      expect(low.activate('nahiri', { index: 0, targetCardId: 'g', xValue: 3 }).ok).toBe(false)
    })
  })
})

describe("p2d-nissa-of-shadowed-boughs", () => {
  // P2D: Nissa of Shadowed Boughs.
  let cards: Map<string, any>
  const NAMES = ['Nissa of Shadowed Boughs', 'Forest', 'Swamp', 'Grizzly Bears', 'Hill Giant']
  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
    cards.get('Nissa of Shadowed Boughs').loyalty = '4'
  })
  const setup = (): any => familyTable(cards)
  const walker = (game: any, id = 'nissa', loyalty = 4) => {
    const pw = game.put(1, 'Nissa of Shadowed Boughs', id)
    pw.numberCounter = loyalty
    return pw
  }

  describe('Nissa of Shadowed Boughs (P2D)', () => {
    it('casts and Landfall puts a loyalty counter on Nissa when a land you control enters', () => {
      const game = setup()
      game.run('Nissa of Shadowed Boughs')
      const nissa = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Nissa of Shadowed Boughs')
      expect(nissa.numberCounter).toBe(4)
      const land = game.put(1, 'Forest', 'f1')
      game.trigger([{ type: 'permanent-entered', cardId: land.id, seatId: 1, typeLine: land.type_line }])
      game.drain()
      expect(nissa.numberCounter).toBe(5)
    })

    it('+1 untaps target land you control and may animate it into a 3/3 Elemental creature with haste and menace; refuses second activation', () => {
      const game = setup()
      const nissa = walker(game, 'nissa', 4)
      const forest = game.put(1, 'Forest', 'f1')
      forest.rotation = 90
      game.act('nissa', { index: 0, targetCardId: 'f1' }, ['yes'])
      expect(nissa.numberCounter).toBe(5)
      expect(forest.rotation).toBe(0)
      const view = game.view(game.find('f1'))
      expect(view).toMatchObject({ power: 3, toughness: 3 })
      expect(view.typeLine).toContain('Land')
      expect(view.typeLine).toContain('Creature')
      expect(view.typeLine).toContain('Elemental')
      expect(view.keywords).toContain('Haste')
      expect(view.keywords).toContain('Menace')
      expect(game.activate('nissa', { index: 0, targetCardId: 'f1' }).ok).toBe(false)
    })

    it('−5 puts a creature with MV <= lands you control from hand or graveyard onto battlefield with two +1/+1 counters; refuses low loyalty', () => {
      // From hand:
      const gHand = setup()
      const n1 = walker(gHand, 'nissa', 5)
      gHand.put(1, 'Forest', 'f1')
      gHand.put(1, 'Swamp', 's1') // 2 lands -> Grizzly Bears (MV 2) legal, Hill Giant (MV 4) not
      gHand.put(1, 'Grizzly Bears', 'hand-bear', 'handCards')
      gHand.put(1, 'Hill Giant', 'hand-giant', 'handCards')
      gHand.act('nissa', { index: 1 }, [['hand-bear']])
      expect(n1.numberCounter).toBe(0)
      expect(gHand.zone(1, 'battlefieldCards')).toContain('hand-bear')
      expect(gHand.find('hand-bear').plusOneCounters).toBe(2)
      expect(gHand.view(gHand.find('hand-bear'))).toMatchObject({ power: 4, toughness: 4 })

      // From graveyard:
      const gGy = setup()
      const n2 = walker(gGy, 'nissa', 5)
      gGy.put(1, 'Forest', 'f1')
      gGy.put(1, 'Swamp', 's1')
      gGy.put(1, 'Grizzly Bears', 'gy-bear', 'graveyardCards')
      gGy.act('nissa', { index: 1 }, [['gy-bear']])
      expect(n2.numberCounter).toBe(0)
      expect(gGy.zone(1, 'battlefieldCards')).toContain('gy-bear')
      expect(gGy.find('gy-bear').plusOneCounters).toBe(2)

      // Refuses low loyalty.
      const low = setup()
      walker(low, 'nissa', 4)
      expect(low.activate('nissa', { index: 1 }).ok).toBe(false)
    })
  })
})

describe("p2d-ral-crackling-wit", () => {
  const library = (game: any, seatId: number, names: string[]) => {
    game.seats[seatId - 1].mainDeck = []
    for (let i = 0; i < names.length; i += 1) game.put(seatId, names[i], `lib-${seatId}-${i}`, 'mainDeck')
  }

  // P2D: Ral, Crackling Wit.
  let cards: Map<string, any>
  const NAMES = ['Ral, Crackling Wit', 'Shock', 'Grizzly Bears', 'Island', 'Mountain']
  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
    cards.get('Ral, Crackling Wit').loyalty = '4'
  })
  const setup = (): any => familyTable(cards)
  const walker = (game: any, id = 'ral', loyalty = 4) => {
    const pw = game.put(1, 'Ral, Crackling Wit', id)
    pw.numberCounter = loyalty
    return pw
  }

  describe('Ral, Crackling Wit (P2D)', () => {
    it('casts and gains a loyalty counter when you cast a noncreature spell (not a creature spell)', () => {
      const game = setup()
      game.run('Ral, Crackling Wit')
      const ral = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Ral, Crackling Wit')
      expect(ral.numberCounter).toBe(4)
      game.run('Shock', { targetSeatId: 2 })
      expect(ral.numberCounter).toBe(5)
      game.run('Grizzly Bears')
      expect(ral.numberCounter).toBe(5)
    })

    it('+1 creates a 1/1 blue and red Otter token with prowess; refuses second activation', () => {
      const game = setup()
      const ral = walker(game, 'ral', 4)
      game.act('ral', { index: 0 })
      expect(ral.numberCounter).toBe(5)
      const otters = game.tokens(1, 'Otter')
      expect(otters).toHaveLength(1)
      const view = game.view(game.find(otters[0].id))
      expect(view).toMatchObject({ power: 1, toughness: 1 })
      expect(view.colors).toEqual(['U', 'R'])
      expect(view.keywords).toContain('Prowess')
      expect(game.activate('ral', { index: 0 }).ok).toBe(false)
    })

    it('−3 draws three cards then discards two cards; refuses low loyalty', () => {
      const game = setup()
      const ral = walker(game, 'ral', 4)
      library(game, 1, ['Island', 'Mountain', 'Shock'])
      const ids = game.seats[0].mainDeck.map((c: any) => c.id)
      game.act('ral', { index: 1 }, [ids[0], ids[1]])
      expect(ral.numberCounter).toBe(1)
      expect(game.zone(1, 'handCards')).toHaveLength(1)
      expect(game.zone(1, 'graveyardCards')).toHaveLength(2)

      const low = setup()
      walker(low, 'ral', 2)
      expect(low.activate('ral', { index: 1 }).ok).toBe(false)
    })

    it('−10 draws 3 and grants Storm to instant and sorcery spells for the rest of the game (surviving cleanup); refuses low loyalty', () => {
      const game = setup()
      const ral = walker(game, 'ral', 10)
      library(game, 1, ['Island', 'Mountain', 'Shock'])
      game.act('ral', { index: 2 })
      expect(ral.numberCounter).toBe(0)
      expect(game.zone(1, 'handCards')).toHaveLength(3)

      // Advance past cleanup to prove the emblem lasts for the rest of the game!
      game.step('cleanup', 1)
      game.step('cleanup', 2)
      game.state.activeSeatId = 1
      game.state.step = 'precombatMain'

      // Cast Grizzly Bears (spell 1) then Shock targeting P2 (spell 2) -> Storm copies Shock once (2 + 2 = 4 damage)!
      game.run('Grizzly Bears')
      game.run('Shock', { targetSeatId: 2 })
      expect(game.seats[1].lifeTotal).toBe(16)

      const low = setup()
      walker(low, 'ral', 9)
      expect(low.activate('ral', { index: 2 }).ok).toBe(false)
    })
  })
})

describe("p2d-ral-zarek-guest-lecturer", () => {
  const library = (game: any, seatId: number, names: string[]) => {
    game.seats[seatId - 1].mainDeck = []
    for (let i = 0; i < names.length; i += 1) game.put(seatId, names[i], `lib-${seatId}-${i}`, 'mainDeck')
  }

  // P2D: Ral Zarek, Guest Lecturer.
  let cards: Map<string, any>
  const NAMES = ['Ral Zarek, Guest Lecturer', 'Grizzly Bears', 'Hill Giant', 'Swamp', 'Island']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const setup = (): any => familyTable(cards)
  const walker = (game: any, id = 'ral', loyalty = 3) => {
    const pw = game.put(1, 'Ral Zarek, Guest Lecturer', id)
    pw.numberCounter = loyalty
    return pw
  }

  describe('Ral Zarek, Guest Lecturer (P2D)', () => {
    it('casts and +1 surveils 2; refuses second activation', () => {
      const game = setup()
      const ral = walker(game, 'ral', 3)
      library(game, 1, ['Swamp', 'Island'])
      const topId = game.seats[0].mainDeck[1].id
      const secondId = game.seats[0].mainDeck[0].id
      const actRes = game.activate('ral', { index: 0 })
      expect(actRes.ok, actRes.error).toBe(true)
      game.resolve()
      expect(ral.numberCounter).toBe(4)
      expect(game.seats[0].pendingInspection).toBeTruthy()
      const res = resolveInspection(game.seats[0], ['graveyard', 'top'], [0, 1]) as any
      expect(res.ok, res.error).toBe(true)
      delete game.state.pendingInspectionSeatId
      expect(game.zone(1, 'graveyardCards')).toContain(topId)
      expect(game.activate('ral', { index: 0 }).ok).toBe(false)
    })

    it('−1 makes any number of target players each discard a card (0, 1, or both); refuses low loyalty', () => {
      const game = setup()
      const ral = walker(game, 'ral', 3)
      game.put(1, 'Swamp', 'p1-card', 'handCards')
      game.put(1, 'Island', 'p1-keep', 'handCards')
      game.put(2, 'Island', 'p2-card', 'handCards')
      game.put(2, 'Swamp', 'p2-keep', 'handCards')
      const res = activateLandAbility(
        game.seats, game.state, 1, 'ral', 1,
        undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
        undefined, undefined, undefined, undefined, undefined, undefined, undefined, [1, 2],
      ) as any
      expect(res.ok, res.error).toBe(true)
      game.drain(['p1-card', 'p2-card'])
      expect(ral.numberCounter).toBe(2)
      expect(game.zone(1, 'graveyardCards')).toContain('p1-card')
      expect(game.zone(2, 'graveyardCards')).toContain('p2-card')

      const low = setup()
      walker(low, 'ral', 0)
      expect(low.activate('ral', { index: 1 }).ok).toBe(false)
    })

    it('−2 returns target creature card MV <= 3 from your graveyard to battlefield (refuses MV 4+); refuses low loyalty', () => {
      const game = setup()
      const ral = walker(game, 'ral', 3)
      game.put(1, 'Grizzly Bears', 'gy-bear', 'graveyardCards')
      game.put(1, 'Hill Giant', 'gy-giant', 'graveyardCards')
      expect(game.activate('ral', { index: 2, targetCardId: 'gy-giant' }).ok).toBe(false)
      game.act('ral', { index: 2, targetCardId: 'gy-bear' })
      expect(ral.numberCounter).toBe(1)
      expect(game.zone(1, 'battlefieldCards')).toContain('gy-bear')

      const low = setup()
      walker(low, 'ral', 1)
      low.put(1, 'Grizzly Bears', 'gy-bear', 'graveyardCards')
      expect(low.activate('ral', { index: 2, targetCardId: 'gy-bear' }).ok).toBe(false)
    })

    it('−7 flips five coins and makes target opponent skip their next X turns for X heads; refuses low loyalty', () => {
      const game = setup()
      const ral = walker(game, 'ral', 7)
      const actRes = game.activate('ral', { index: 3, targetSeatId: 2 })
      expect(actRes.ok, actRes.error).toBe(true)
      const resolved = game.resolve()
      const flips = (resolved.events ?? []).filter((e: any) => e.type === 'coin-flipped')
      expect(flips).toHaveLength(5)
      const heads = flips.filter((e: any) => e.flips?.[0] === true).length
      expect(ral.numberCounter).toBe(0)
      expect((game.state.skippedTurnSeatIds ?? []).filter((id: number) => id === 2)).toHaveLength(heads)

      const low = setup()
      walker(low, 'ral', 6)
      expect(low.activate('ral', { index: 3, targetSeatId: 2 }).ok).toBe(false)
    })
  })
})

describe("p2d-tezzeret-master-of-the-bridge", () => {
  const library = (game: any, seatId: number, names: string[]) => {
    game.seats[seatId - 1].mainDeck = []
    for (let i = 0; i < names.length; i += 1) game.put(seatId, names[i], `lib-${seatId}-${i}`, 'mainDeck')
  }

  // P2D: Tezzeret, Master of the Bridge.
  let cards: Map<string, any>
  const NAMES = ['Tezzeret, Master of the Bridge', 'Sol Ring', 'Hill Giant', 'Jace Beleren', 'Shock', 'Island', 'Grizzly Bears']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const setup = (): any => familyTable(cards)
  const walker = (game: any, id = 'tezzeret', loyalty = 5) => {
    const pw = game.put(1, 'Tezzeret, Master of the Bridge', id)
    pw.numberCounter = loyalty
    return pw
  }

  describe('Tezzeret, Master of the Bridge (P2D)', () => {
    it('casts and grants affinity for artifacts to creature and planeswalker spells (not instants)', () => {
      const game = setup()
      game.run('Tezzeret, Master of the Bridge')
      game.put(1, 'Sol Ring', 'r1')
      game.put(1, 'Sol Ring', 'r2')
      game.put(1, 'Sol Ring', 'r3')
      // Hill Giant costs {3}{R} -> with 3 artifacts, costs just {R}!
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 1, green: 0, colorless: 0 }
      game.run('Hill Giant', {}, { mana: false })
      expect(game.seats[0].battlefieldCards.some((c: any) => c.name === 'Hill Giant')).toBe(true)
      // Jace Beleren costs {1}{U}{U} -> with 3 artifacts, costs just {U}{U}!
      game.seats[0].manaCounters = { white: 0, blue: 2, black: 0, red: 0, green: 0, colorless: 0 }
      game.run('Jace Beleren', {}, { mana: false })
      expect(game.seats[0].battlefieldCards.some((c: any) => c.name === 'Jace Beleren')).toBe(true)
    })

    it('+2 deals X damage to each opponent and gains X life (X = artifacts you control); refuses second activation', () => {
      const game = setup()
      const tez = walker(game, 'tezzeret', 5)
      game.put(1, 'Sol Ring', 'r1')
      game.put(1, 'Sol Ring', 'r2')
      game.act('tezzeret', { index: 0 })
      expect(tez.numberCounter).toBe(7)
      expect(game.seats[1].lifeTotal).toBe(18)
      expect(game.seats[0].lifeTotal).toBe(22)
      expect(game.activate('tezzeret', { index: 0 }).ok).toBe(false)
    })

    it('−3 returns target artifact card from your graveyard to hand (refuses non-artifact); refuses low loyalty', () => {
      const game = setup()
      const tez = walker(game, 'tezzeret', 5)
      game.put(1, 'Sol Ring', 'gy-ring', 'graveyardCards')
      game.put(1, 'Grizzly Bears', 'gy-bear', 'graveyardCards')
      expect(game.activate('tezzeret', { index: 1, targetCardId: 'gy-bear' }).ok).toBe(false)
      game.act('tezzeret', { index: 1, targetCardId: 'gy-ring' })
      expect(tez.numberCounter).toBe(2)
      expect(game.zone(1, 'handCards')).toContain('gy-ring')

      const low = setup()
      walker(low, 'tezzeret', 2)
      low.put(1, 'Sol Ring', 'gy-ring', 'graveyardCards')
      expect(low.activate('tezzeret', { index: 1, targetCardId: 'gy-ring' }).ok).toBe(false)
    })

    it('−8 exiles top 10 cards and puts all artifact cards from among them onto the battlefield; refuses low loyalty', () => {
      const game = setup()
      const tez = walker(game, 'tezzeret', 8)
      library(game, 1, ['Island', 'Sol Ring', 'Grizzly Bears', 'Sol Ring', 'Island'])
      game.act('tezzeret', { index: 2 })
      expect(tez.numberCounter).toBe(0)
      expect(game.seats[0].battlefieldCards.filter((c: any) => c.name === 'Sol Ring')).toHaveLength(2)
      expect(game.zone(1, 'exileCards')).toHaveLength(3)

      const low = setup()
      walker(low, 'tezzeret', 7)
      expect(low.activate('tezzeret', { index: 2 }).ok).toBe(false)
    })
  })
})

describe("p2d-tyvar-jubilant-brawler", () => {
  const library = (game: any, seatId: number, names: string[]) => {
    game.seats[seatId - 1].mainDeck = []
    for (let i = 0; i < names.length; i += 1) game.put(seatId, names[i], `lib-${seatId}-${i}`, 'mainDeck')
  }

  // P2D: Tyvar, Jubilant Brawler.
  let cards: Map<string, any>
  const NAMES = ['Tyvar, Jubilant Brawler', 'Llanowar Elves', 'Grizzly Bears', 'Hill Giant', 'Forest']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const setup = (): any => familyTable(cards)
  const walker = (game: any, id = 'tyvar', loyalty = 3) => {
    const pw = game.put(1, 'Tyvar, Jubilant Brawler', id)
    pw.numberCounter = loyalty
    return pw
  }

  describe('Tyvar, Jubilant Brawler (P2D)', () => {
    it('casts and lets creatures you control activate tap abilities despite summoning sickness', () => {
      const game = setup()
      game.run('Tyvar, Jubilant Brawler')
      const elf = game.put(1, 'Llanowar Elves', 'elf')
      elf.enteredTurnNumber = game.state.turnNumber
      // With Tyvar on the battlefield, a summoning-sick Llanowar Elves can tap for {G}!
      const res = game.activate('elf', { index: 0 })
      expect(res.ok, res.error).toBe(true)
      expect(game.seats[0].manaCounters.green).toBeGreaterThanOrEqual(1)
    })

    it('+1 untaps up to one target creature (and accepts 0 targets); refuses second activation', () => {
      const game = setup()
      const tyvar = walker(game, 'tyvar', 3)
      const bear = game.put(1, 'Grizzly Bears', 'bear')
      bear.rotation = 90
      game.act('tyvar', { index: 0, targetCardIds: ['bear'] })
      expect(tyvar.numberCounter).toBe(4)
      expect(bear.rotation).toBe(0)
      expect(game.activate('tyvar', { index: 0, targetCardIds: [] }).ok).toBe(false)

      // 0 targets also adds 1 loyalty.
      const g2 = setup()
      const t2 = walker(g2, 'tyvar', 3)
      g2.act('tyvar', { index: 0, targetCardIds: [] })
      expect(t2.numberCounter).toBe(4)
    })

    it('−2 mills 3 and may return a creature card MV <= 2 from graveyard to battlefield (ignores MV 3+); refuses low loyalty', () => {
      const game = setup()
      const tyvar = walker(game, 'tyvar', 3)
      library(game, 1, ['Forest', 'Hill Giant', 'Grizzly Bears'])
      const bearId = game.seats[0].mainDeck[2].id
      game.act('tyvar', { index: 1 }, [[bearId]])
      expect(tyvar.numberCounter).toBe(1)
      expect(game.zone(1, 'battlefieldCards')).toContain(bearId)
      expect(game.zone(1, 'graveyardCards')).toHaveLength(2)

      // Refuses low loyalty.
      const low = setup()
      walker(low, 'tyvar', 1)
      expect(low.activate('tyvar', { index: 1 }).ok).toBe(false)
    })
  })
})

describe("r1a-cast-origin", () => {
  // R1A: "whenever you cast a spell from exile / from your library": the zone the card was cast from (castOriginZone).
  let cards: Map<string, any>
  const NAMES = ['Melek, Izzet Paragon', 'Kami of Celebration', 'Lightning Bolt', 'Grizzly Bears', 'Hill Giant', 'Island']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = (): any => makeTable(cards)

  // Casts the card `id` of seat `seatId` from where it lies, with the given cast zone.
  const castFrom = (game: any, seatId: number, id: string, sourceZone: string, targets: any = {}) => {
    const seat = game.seats[seatId - 1]
    const spell = [...seat.mainDeck, ...seat.exileCards, ...seat.handCards].find((card: any) => card.id === id)
    game.state.prioritySeatId = seatId
    const result: any = castSpell(game.seats, game.state, seatId, id, getCardSpellDefinition(spell), targets,
      getBattlefieldTriggeredAbilities, { sourceZone })
    expect(result.ok, result.error).toBe(true)
    return result
  }

  describe('R1A cast origin', () => {
    it('Melek copies an instant cast from the top of your library, not one cast from hand', () => {
      const game = table()
      game.put(1, 'Melek, Izzet Paragon', 'melek')
      game.put(1, 'Lightning Bolt', 'top-bolt', 'mainDeck')
      castFrom(game, 1, 'top-bolt', 'libraryTop', { targetSeatId: 2 })
      expect(game.state.stack).toHaveLength(2)
      drain(game, ['keep'])
      expect(game.seats[1].lifeTotal).toBe(14)
      // From hand: no copy.
      const result = game.cast(1, 'Lightning Bolt', 'hand-bolt', { targetSeatId: 2 })
      expect(result.ok, result.error).toBe(true)
      expect(game.state.stack).toHaveLength(1)
      drain(game)
      expect(game.seats[1].lifeTotal).toBe(11)
    })
    it('Melek: an opponent\'s instant cast from their library doesn\'t trigger your Melek', () => {
      const game = table()
      game.put(1, 'Melek, Izzet Paragon', 'melek')
      game.state.activeSeatId = 2
      game.put(2, 'Melek, Izzet Paragon', 'their-melek')
      game.put(2, 'Lightning Bolt', 'their-bolt', 'mainDeck')
      castFrom(game, 2, 'their-bolt', 'libraryTop', { targetSeatId: 1 })
      // Only their own Melek triggers.
      expect(game.state.stack).toHaveLength(2)
      expect(game.state.stack.filter((item: any) => item.kind !== 'spell').every((item: any) => item.controllerSeatId === 2)).toBe(true)
    })
    it('Kami of Celebration: a spell cast from exile puts a +1/+1 counter on target creature you control; from hand it doesn\'t', () => {
      const game = table()
      game.put(1, 'Kami of Celebration', 'kami')
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Hill Giant', 'giant')
      game.put(1, 'Grizzly Bears', 'exiled-bears', 'exileCards')
      game.seats[0].exileCards[0].landImpulsePermission = { controllerSeatId: 1, sourceCardId: 'kami', kind: 'play',
        duration: 'endOfTurn', grantedAtTurnNumber: game.state.turnNumber }
      castFrom(game, 1, 'exiled-bears', 'landImpulse')
      expect(game.state.stack).toHaveLength(2)
      const trigger = game.state.stack.at(-1)
      expect(trigger.kind).not.toBe('spell')
      drain(game, ['bears'])
      expect(bears.plusOneCounters).toBe(1)
      const result = game.cast(1, 'Grizzly Bears', 'hand-bears')
      expect(result.ok, result.error).toBe(true)
      expect(game.state.stack).toHaveLength(1)
    })
    it('Kami of Celebration: a modified creature you control attacking exiles the top card to play this turn; an unmodified one doesn\'t', () => {
      const game = table()
      game.put(1, 'Kami of Celebration', 'kami')
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Hill Giant', 'giant')
      bears.plusOneCounters = 1
      const deck = game.seats[0].mainDeck.length
      attack(game, 'bears', 'giant')
      expect(game.state.stack).toHaveLength(1)
      drain(game)
      expect(game.seats[0].mainDeck).toHaveLength(deck - 1)
      expect(game.seats[0].exileCards).toHaveLength(1)
      expect(game.seats[0].exileCards[0].landImpulsePermission?.controllerSeatId).toBe(1)
    })
  })
})

describe("r1b-entry-origin", () => {
  // R1B: where a permanent entered from (enteredFromZone) and where it was cast from (castOriginZone).
  let cards: Map<string, any>
  const NAMES = ['Faldorn, Dread Wolf Herald', 'Alex Wilder, Runaway', 'Flayer of the Hatebound', 'The Sibsig Ceremony', "Archfiend's Vessel",
    'Grizzly Bears', 'Lightning Bolt', 'Zombify', 'Exhume', 'Island', 'Forest']
  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
  })
  const table = (): any => makeTable(cards)

  const castFrom = (game: any, seatId: number, id: string, sourceZone: string, targets: any = {}, choices: any = {}) => {
    const seat = game.seats[seatId - 1]
    const spell = [...seat.mainDeck, ...seat.exileCards, ...seat.handCards, ...seat.graveyardCards].find((card: any) => card.id === id)
    game.state.prioritySeatId = seatId
    const result: any = castSpell(game.seats, game.state, seatId, id, getCardSpellDefinition(spell), targets,
      getBattlefieldTriggeredAbilities, { sourceZone, ...choices })
    expect(result.ok, result.error).toBe(true)
    return result
  }
  const impulse = (game: any, seatId: number, name: string, id: string) => {
    const card = game.put(seatId, name, id, 'exileCards')
    card.landImpulsePermission = { controllerSeatId: seatId, sourceCardId: 'test', kind: 'play', duration: 'endOfTurn',
      grantedAtTurnNumber: game.state.turnNumber }
    return card
  }
  // Resolves the stack, choosing the target whose option is `wanted` (a seat id or a card id).
  const choose = (game: any, wanted: string) => {
    for (let guard = 0; guard < 20 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
      const choice = game.state.pendingKeywordChoice
      if (!choice) { game.resolve(); continue }
      const options = (choice.decision?.options ?? choice.options ?? []).map((option: any) => String(option.id ?? option.value))
      game.answer(choice.chooserSeatId, { value: options.find((option: string) => option === wanted) ?? options[0] })
    }
  }
  const wolves = (game: any) => game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Wolf').length

  describe('R1B entry origin', () => {
    it('Faldorn: a spell cast from exile makes a Wolf; one from hand doesn\'t', () => {
      const game = table()
      game.put(1, 'Faldorn, Dread Wolf Herald', 'faldorn')
      impulse(game, 1, 'Grizzly Bears', 'exiled-bears')
      castFrom(game, 1, 'exiled-bears', 'landImpulse')
      expect(game.state.stack).toHaveLength(2)
      drain(game)
      expect(wolves(game)).toBe(1)
      expect(game.cast(1, 'Grizzly Bears', 'hand-bears').ok).toBe(true)
      expect(game.state.stack).toHaveLength(1)
      drain(game)
      expect(wolves(game)).toBe(1)
    })
    it('Faldorn: a land you control entering from exile makes a Wolf (the land play\'s entering event); one from hand or an opponent\'s doesn\'t', () => {
      const game = table()
      game.put(1, 'Faldorn, Dread Wolf Herald', 'faldorn')
      game.put(1, 'Forest', 'exiled-forest')
      game.put(1, 'Forest', 'hand-forest')
      game.put(2, 'Forest', 'their-forest')
      const entered = (cardId: string, seatId: number, enteredFromZone: string) => ({ type: 'permanent-entered', cardId, seatId, ownerSeatId: seatId,
        name: 'Forest', typeLine: 'Basic Land — Forest', sourceZone: enteredFromZone === 'exile' ? 'landImpulse' : 'hand', enteredFromZone, enteredFromSeatId: seatId })
      game.trigger([entered('hand-forest', 1, 'hand'), entered('their-forest', 2, 'exile')])
      expect(game.state.stack).toHaveLength(0)
      game.trigger([entered('exiled-forest', 1, 'exile')])
      expect(game.state.stack).toHaveLength(1)
      drain(game)
      expect(wolves(game)).toBe(1)
    })
    it('Faldorn\'s activated ability discards a card and exiles the top card to play this turn', () => {
      const game = table()
      game.put(1, 'Faldorn, Dread Wolf Herald', 'faldorn')
      game.put(1, 'Island', 'discard-me', 'handCards')
      const result = game.activate('faldorn', { discardCard: 'discard-me' })
      expect(result.ok, result.error).toBe(true)
      drain(game)
      expect(game.ids(game.seats[0].graveyardCards)).toContain('discard-me')
      expect(game.seats[0].exileCards).toHaveLength(1)
      expect(game.seats[0].exileCards[0].landImpulsePermission?.controllerSeatId).toBe(1)
    })
    it('Alex Wilder: a creature you cast from exile gets +2/+0 and haste; one cast from hand doesn\'t; escaping Alex triggers for itself', () => {
      const game = table()
      game.put(1, 'Alex Wilder, Runaway', 'alex')
      game.cast(1, 'Grizzly Bears', 'hand-bears')
      drain(game)
      expect(game.state.stack).toHaveLength(0)
      expect(game.view(game.onBattlefield(1, 'hand-bears')).power).toBe(2)
      impulse(game, 1, 'Grizzly Bears', 'exiled-bears')
      castFrom(game, 1, 'exiled-bears', 'landImpulse')
      game.resolve()
      expect(game.state.stack).toHaveLength(1)
      drain(game)
      const bears = game.view(game.onBattlefield(1, 'exiled-bears'))
      expect(bears.power).toBe(4)
      expect(bears.keywords).toContain('Haste')
      // Escape from the graveyard: Alex triggers for itself.
      const second = table()
      second.put(1, 'Alex Wilder, Runaway', 'alex2', 'graveyardCards')
      for (const id of ['g1', 'g2', 'g3']) second.put(1, 'Island', id, 'graveyardCards')
      castFrom(second, 1, 'alex2', 'escape', {}, { escapeCardIds: ['g1', 'g2', 'g3'] })
      second.resolve()
      expect(second.state.stack).toHaveLength(1)
      drain(second)
      expect(second.view(second.onBattlefield(1, 'alex2')).power).toBe(3)
    })
    it('Flayer of the Hatebound: returned by undying, it deals damage equal to its power to any target; cast from hand, it doesn\'t trigger', () => {
      const game = table()
      expect(game.cast(1, 'Flayer of the Hatebound', 'flayer').ok).toBe(true)
      game.resolve()
      expect(game.state.stack).toHaveLength(0)
      expect(game.cast(1, 'Lightning Bolt', 'bolt', { targetCardId: 'flayer' }).ok).toBe(true)
      game.resolve()
      // Undying goes on the stack; it returns Flayer from your graveyard with a +1/+1 counter (5/3).
      for (let guard = 0; guard < 10 && game.state.stack.length && !game.state.pendingKeywordChoice; guard += 1) {
        if (game.state.stack.at(-1).kind !== 'spell' && game.onBattlefield(1, 'flayer')) break
        game.resolve()
      }
      expect(game.onBattlefield(1, 'flayer')?.plusOneCounters).toBe(1)
      expect(game.state.stack).toHaveLength(1)
      choose(game, '2')
      expect(game.seats[1].lifeTotal).toBe(15)
    })
    it('Flayer of the Hatebound: a creature put onto the battlefield from your graveyard deals its power; from an opponent\'s graveyard, nothing', () => {
      const game = table()
      game.put(1, 'Flayer of the Hatebound', 'flayer')
      game.put(1, 'Grizzly Bears', 'dead-bears', 'graveyardCards')
      expect(game.cast(1, 'Zombify', 'zombify', { targetCardId: 'dead-bears' }).ok).toBe(true)
      game.resolve()
      expect(game.state.stack).toHaveLength(1)
      choose(game, '2')
      expect(game.seats[1].lifeTotal).toBe(18)
      // Exhume: each player returns a creature card from their own graveyard; only yours triggers Flayer.
      const other = table()
      other.put(1, 'Flayer of the Hatebound', 'flayer')
      other.put(2, 'Grizzly Bears', 'their-bears', 'graveyardCards')
      expect(other.cast(1, 'Exhume', 'exhume').ok).toBe(true)
      drain(other)
      expect(other.onBattlefield(2, 'their-bears')).toBeDefined()
      expect(other.state.stack).toHaveLength(0)
      expect(other.seats[0].lifeTotal).toBe(20)
      expect(other.seats[1].lifeTotal).toBe(20)
    })
    it('The Sibsig Ceremony: creature spells cost {2} less; a creature you cast is destroyed for a 2/2 Zombie Druid; the token doesn\'t trigger it', () => {
      const game = table()
      game.put(1, 'The Sibsig Ceremony', 'sibsig')
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      // Hill-free check: Grizzly Bears ({1}{G}) costs {G}.
      game.seats[0].manaCounters.green = 1
      expect(game.cast(1, 'Grizzly Bears', 'bears').ok).toBe(true)
      game.resolve()
      expect(game.state.stack).toHaveLength(1)
      drain(game)
      expect(game.onBattlefield(1, 'bears')).toBeUndefined()
      expect(game.ids(game.seats[0].graveyardCards)).toContain('bears')
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Zombie Druid')).toHaveLength(1)
      expect(game.state.stack).toHaveLength(0)
    })
    it('Archfiend\'s Vessel: returned from your graveyard, it exiles itself for a 5/5 flying Demon; cast from hand, nothing', () => {
      const game = table()
      expect(game.cast(1, "Archfiend's Vessel", 'vessel').ok).toBe(true)
      game.resolve()
      expect(game.state.stack).toHaveLength(0)
      expect(game.onBattlefield(1, 'vessel')).toBeDefined()
      const second = table()
      second.put(1, "Archfiend's Vessel", 'vessel2', 'graveyardCards')
      expect(second.cast(1, 'Zombify', 'zombify', { targetCardId: 'vessel2' }).ok).toBe(true)
      second.resolve()
      expect(second.state.stack).toHaveLength(1)
      drain(second)
      expect(second.ids(second.seats[0].exileCards)).toContain('vessel2')
      const demons = second.seats[0].battlefieldCards.filter((card: any) => card.name === 'Demon')
      expect(demons).toHaveLength(1)
      expect(second.view(demons[0]).keywords).toContain('Flying')
      // Cast from your graveyard (the entering event of a resolving spell cast from there): it triggers too;
      // cast from an opponent's graveyard, it doesn't.
      const third = table()
      third.put(1, "Archfiend's Vessel", 'vessel3')
      const castEntry = (castOriginSeatId: number) => ({ type: 'permanent-entered', cardId: 'vessel3', seatId: 1, wasCast: true,
        sourceZone: 'graveyardPermission', enteredFromZone: 'stack', castOriginZone: 'graveyard', castOriginSeatId })
      third.trigger([castEntry(2)])
      expect(third.state.stack).toHaveLength(0)
      third.trigger([castEntry(1)])
      expect(third.state.stack).toHaveLength(1)
      drain(third)
      expect(third.ids(third.seats[0].exileCards)).toContain('vessel3')
    })
  })
})
