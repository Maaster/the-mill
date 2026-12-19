// Consolidated test suite (10 original files).
import '../server/engine/index.mjs'
import { describe, beforeAll, expect, it } from 'vitest'
import { getCardSpellDefinition } from '../server/card-rules.mjs'
import { spellFixtureTable as c7Table } from './support/table-helpers'
import { loadCommanderCardMap } from './support/game-fixtures'
import { deriveCardCharacteristics, hasKeyword } from '../server/rules-characteristics.mjs'
import { declareBlocker } from '../server/combat-rules.mjs'
import { table as __imp_table_1 } from './support/c3-table'
import { getCounterAmount } from '../server/rules-state/rules-counters.mjs'

describe("c14d-authored-spells", () => {
  // C14D: authored instants and sorceries (spellAbility, as AS2): votes, descend, library looks and rebound.
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(['Split Decision', 'Sail into the West', 'Wail of the Forgotten', 'Divine Congregation', 'Infernal Tutor',
      'Cerebral Eruption', 'Surreal Memoir', 'Grizzly Bears', 'Hill Giant', 'Jace Beleren', 'Forest', 'Island', 'Bonesplitter', 'Pacifism', 'Sol Ring',
      'Lightning Bolt', 'Counterspell', 'Dark Ritual'])
  })

  const table = (extra?: (copy: any, seats: any[]) => void) => c7Table(cards, extra)
  const find = (game: any, seat: number, id: string) => game.seats[seat - 1].battlefieldCards.find((card: any) => card.id === id)

  describe('C14D authored spells', () => {
    it('Split Decision counters the spell when denial gets more votes, and copies it otherwise', () => {
      const denied = table()
      expect(denied.castAs(2, 'Lightning Bolt', { targetSeatId: 1 }).ok).toBe(true)
      const cast = denied.cast('Split Decision', { stackObjectId: denied.state.stack[0].id })
      expect(cast.ok, cast.error).toBe(true)
      denied.resolve(['Denial', 'Denial'])
      expect(denied.seats[0].lifeTotal).toBe(20)
      expect(denied.ids(2, 'graveyardCards')).toContain('Lightning Bolt-card-2')
      const tied = table()
      expect(tied.castAs(2, 'Lightning Bolt', { targetSeatId: 1 }).ok).toBe(true)
      expect(tied.cast('Split Decision', { stackObjectId: tied.state.stack[0].id }).ok).toBe(true)
      tied.resolve(['Denial', 'Duplication'])
      // The Bolt and its copy each deal 3 damage to seat 1.
      expect(tied.seats[0].lifeTotal).toBe(14)
      expect(table().cast('Split Decision', {}).ok).toBe(false)
    })

    it('Sail into the West returns up to two cards each and exiles itself, or lets each player discard and draw seven', () => {
      const returned = table((copy, seats) => seats[0].graveyardCards.push(copy('Forest', 'g1', 1), copy('Forest', 'g2', 1)))
      expect(returned.cast('Sail into the West').ok).toBe(true)
      returned.resolve(['Return', 'Return', 'g1,g2', 'grave-2'])
      expect(returned.ids(1, 'handCards')).toEqual(['g1', 'g2'])
      expect(returned.ids(2, 'handCards')).toEqual(['grave-2'])
      expect(returned.ids(1, 'exileCards')).toContain('Sail into the West-card')
      const embark = table((copy, seats) => {
        seats[1].handCards.push(copy('Forest', 'h2', 2))
        for (let index = 0; index < 8; index += 1) seats[0].mainDeck.push(copy('Island', `lib${index}`, 1))
      })
      expect(embark.cast('Sail into the West').ok).toBe(true)
      embark.resolve(['Embark', 'Return', 'yes', 'no'])
      expect(embark.seats[0].handCards).toHaveLength(7)
      expect(embark.ids(2, 'handCards')).toEqual(['h2'])
      expect(embark.ids(1, 'graveyardCards')).toContain('Sail into the West-card')
    })

    it('Wail of the Forgotten does one mode, or any with eight permanent cards in your graveyard', () => {
      const game = table()
      expect(game.cast('Wail of the Forgotten', {}, { modeIndexes: [0], modeTargets: { 0: { targetCardId: 'giant-2' } } }).ok).toBe(true)
      game.resolve()
      expect(game.ids(2, 'handCards')).toEqual(['giant-2'])
      expect(table().cast('Wail of the Forgotten', {}, { modeIndexes: [0], modeTargets: { 0: { targetCardId: 'forest-2' } } }).ok).toBe(false)
      expect(table().cast('Wail of the Forgotten', {}, { modeIndexes: [1, 2], modeTargets: { 1: { targetSeatId: 2 } } }).ok).toBe(false)
      const look = table((copy, seats) => seats[0].mainDeck.push(copy('Forest', 'a', 1), copy('Island', 'b', 1), copy('Forest', 'c', 1)))
      expect(look.cast('Wail of the Forgotten', {}, { modeIndexes: [2] }).ok).toBe(true)
      look.resolve(['b'])
      expect(look.ids(1, 'handCards')).toEqual(['b'])
      expect(look.ids(1, 'graveyardCards')).toEqual(expect.arrayContaining(['a', 'c']))
      const descend = table((copy, seats) => {
        for (let index = 0; index < 8; index += 1) seats[0].graveyardCards.push(copy('Forest', `gy${index}`, 1))
        seats[1].handCards.push(copy('Forest', 'h2', 2))
      })
      const cast = descend.cast('Wail of the Forgotten', {}, { modeIndexes: [0, 1], modeTargets: { 0: { targetCardId: 'giant-2' }, 1: { targetSeatId: 2 } } })
      expect(cast.ok, cast.error).toBe(true)
      descend.resolve()
      expect(descend.ids(2, 'handCards')).toEqual(['giant-2'])
      expect(descend.ids(2, 'graveyardCards')).toContain('h2')
    })

    it('Divine Congregation gains 2 life for each creature the target player controls', () => {
      const game = table()
      expect(game.cast('Divine Congregation', { targetSeatId: 2 }).ok).toBe(true)
      game.resolve()
      expect(game.seats[0].lifeTotal).toBe(24)
      expect(getCardSpellDefinition(game.copy('Divine Congregation', 'x', 1))?.manaCost).toEqual({ generic: 3, white: 1 })
      expect(table().cast('Divine Congregation', {}).ok).toBe(false)
    })

    it('Infernal Tutor searches for the revealed card\'s name, or any card with an empty hand', () => {
      const library = (copy: any, seats: any[]) => seats[0].mainDeck.push(copy('Forest', 'lib-forest', 1), copy('Sol Ring', 'lib-ring', 1))
      const game = table((copy, seats) => { library(copy, seats); seats[0].handCards.push(copy('Forest', 'hand-forest', 1)) })
      expect(game.cast('Infernal Tutor').ok).toBe(true)
      game.resolve(['lib-forest'])
      expect(game.ids(1, 'handCards')).toEqual(['hand-forest', 'lib-forest'])
      const hellbent = table(library)
      expect(hellbent.cast('Infernal Tutor').ok).toBe(true)
      hellbent.resolve(['lib-ring'])
      expect(hellbent.ids(1, 'handCards')).toEqual(['lib-ring'])
    })

    it('Cerebral Eruption damages the player and their creatures by the top card\'s mana value, and returns on a land', () => {
      const game = table((copy, seats) => seats[1].mainDeck.push(copy('Hill Giant', 'top-giant', 2)))
      expect(game.cast('Cerebral Eruption', { targetSeatId: 2 }).ok).toBe(true)
      game.resolve()
      expect(game.seats[1].lifeTotal).toBe(16)
      expect(game.ids(2)).not.toContain('bears-2')
      expect(game.ids(2)).not.toContain('giant-2')
      expect(game.ids(2)).toContain('jace-2')
      expect(game.ids(1)).toContain('bears-1')
      expect(game.ids(1, 'graveyardCards')).toContain('Cerebral Eruption-card')
      const land = table()
      expect(land.cast('Cerebral Eruption', { targetSeatId: 2 }).ok).toBe(true)
      land.resolve()
      expect(land.ids(1, 'handCards')).toEqual(['Cerebral Eruption-card'])
      expect(table().cast('Cerebral Eruption', { targetSeatId: 1 }).ok).toBe(false)
    })

    it('Surreal Memoir returns an instant card from your graveyard and rebounds', () => {
      const game = table((copy, seats) => seats[0].graveyardCards.push(copy('Lightning Bolt', 'bolt-g', 1), copy('Counterspell', 'counter-g', 1), copy('Hill Giant', 'giant-g', 1)))
      expect(game.cast('Surreal Memoir').ok).toBe(true)
      game.resolve()
      expect(game.seats[0].handCards).toHaveLength(1)
      expect(['bolt-g', 'counter-g']).toContain(game.seats[0].handCards[0].id)
      expect(game.ids(1, 'graveyardCards')).toContain('giant-g')
      expect(game.ids(1, 'exileCards')).toContain('Surreal Memoir-card')
      const none = table()
      expect(none.cast('Surreal Memoir').ok).toBe(true)
      none.resolve()
      expect(none.seats[0].handCards).toHaveLength(0)
    })
  })
})

describe("c14e-authored-spells", () => {
  // C14E: authored instants and sorceries (spellAbility, as AS2): graveyard returns, choices of opponents, piles and library reveals.
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(['Push the Limit', 'Seize the Spotlight', 'Random Encounter', 'Time Lord Regeneration', 'Infernal Offering',
      'Truth or Tale', 'Psychotic Episode', 'Tunnel Vision', 'Zoyowa\'s Justice', 'Viewpoint Synchronization', 'Grizzly Bears', 'Hill Giant', 'Jace Beleren', 'Forest', 'Island', 'Bonesplitter',
      'Pacifism', 'Sol Ring', 'Smuggler\'s Copter', 'Llanowar Elves'])
  })

  const table = (extra?: (copy: any, seats: any[]) => void) => c7Table(cards, extra)
  const characteristics = (game: any, id: string) => {
    const card = game.seats.flatMap((seat: any) => seat.battlefieldCards).find((candidate: any) => candidate.id === id)
    return deriveCardCharacteristics(card, game.state.continuousEffects, game.seats, game.state)
  }
  const find = (game: any, seat: number, id: string) => game.seats[seat - 1].battlefieldCards.find((card: any) => card.id === id)

  describe('C14E authored spells', () => {
    it('Push the Limit returns your Vehicles, sacrifices them at the end step, and makes Vehicles creatures and creatures hasty', () => {
      const game = table((copy, seats) => seats[0].graveyardCards.push(copy('Smuggler\'s Copter', 'copter-g', 1), copy('Hill Giant', 'giant-g', 1)))
      expect(game.cast('Push the Limit').ok).toBe(true)
      game.resolve()
      const copter = find(game, 1, 'copter-g')
      expect(copter).toBeTruthy()
      expect(copter.sacrificeAtNextEndStepTurnNumber).toBe(2)
      expect(characteristics(game, 'copter-g').typeLine).toMatch(/Artifact Creature|Creature/)
      expect(hasKeyword(characteristics(game, 'copter-g'), 'Haste')).toBe(true)
      expect(hasKeyword(characteristics(game, 'bears-1'), 'Haste')).toBe(true)
      expect(hasKeyword(characteristics(game, 'bears-2'), 'Haste')).toBe(false)
      expect(game.ids(1, 'graveyardCards')).toContain('giant-g')
    })

    it('Seize the Spotlight lets each opponent choose: fame steals a creature, fortune draws and makes a Treasure', () => {
      const fame = table((copy, seats) => seats[1].battlefieldCards.find((card: any) => card.id === 'giant-2').rotation = 90)
      expect(fame.cast('Seize the Spotlight').ok).toBe(true)
      fame.resolve(['fame', 'giant-2'])
      expect(fame.ids(1)).toContain('giant-2')
      expect(find(fame, 1, 'giant-2').rotation).toBe(0)
      expect(hasKeyword(characteristics(fame, 'giant-2'), 'Haste')).toBe(true)
      expect(fame.ids(2)).not.toContain('giant-2')
      const fortune = table()
      expect(fortune.cast('Seize the Spotlight').ok).toBe(true)
      fortune.resolve(['fortune'])
      expect(fortune.ids(2)).toContain('giant-2')
      expect(fortune.seats[0].handCards).toHaveLength(1)
      expect(fortune.seats[0].battlefieldCards.filter((card: any) => card.name === 'Treasure')).toHaveLength(1)
    })

    it('Random Encounter mills four, puts the milled creatures onto the battlefield with haste and returns them at the end step', () => {
      const game = table((copy, seats) => { seats[0].mainDeck = [copy('Island', 'i1', 1), copy('Grizzly Bears', 'c1', 1), copy('Island', 'i2', 1), copy('Hill Giant', 'c2', 1)] })
      expect(game.cast('Random Encounter').ok).toBe(true)
      game.resolve()
      for (const id of ['c1', 'c2']) {
        expect(game.ids(1)).toContain(id)
        expect(find(game, 1, id).returnToOwnerAtNextEndStep).toBe(true)
        expect(hasKeyword(characteristics(game, id), 'Haste')).toBe(true)
      }
      expect(game.ids(1, 'graveyardCards')).toEqual(expect.arrayContaining(['i1', 'i2']))
      expect(getCardSpellDefinition(game.copy('Random Encounter', 'x', 1))?.flashbackCost).toEqual({ generic: 6, red: 2 })
    })

    it('Time Lord Regeneration grants the dies trigger to your Time Lord only', () => {
      const lord = (copy: any, seats: any[]) => seats[0].battlefieldCards.push(copy('Grizzly Bears', 'lord-1', 1, { type_line: 'Creature — Time Lord Bear' }))
      const game = table(lord)
      expect(game.cast('Time Lord Regeneration', { targetCardId: 'lord-1' }).ok).toBe(true)
      game.resolve()
      const granted = (find(game, 1, 'lord-1').copiedTriggeredAbilities ?? []).filter((trigger: any) => trigger.granted)
      expect(granted.length).toBeGreaterThan(0)
      expect(granted.every((trigger: any) => trigger.untilTurnNumber === 2)).toBe(true)
      expect(JSON.stringify(granted)).toMatch(/Time Lord/)
      expect(find(game, 1, 'bears-1').copiedTriggeredAbilities ?? []).toHaveLength(0)
      expect(table(lord).cast('Time Lord Regeneration', { targetCardId: 'bears-1' }).ok).toBe(false)
      expect(table(lord).cast('Time Lord Regeneration', { targetCardId: 'bears-2' }).ok).toBe(false)
    })

    it('Infernal Offering makes both players sacrifice and draw two, then return a creature card each', () => {
      const game = table((copy, seats) => {
        seats[0].graveyardCards.push(copy('Llanowar Elves', 'elf-g', 1))
        seats[1].graveyardCards.push(copy('Hill Giant', 'giant-g', 2))
        for (const seat of seats) for (let index = 0; index < 4; index += 1) seat.mainDeck.push(copy('Island', `x${seat.id}${index}`, seat.id))
      })
      expect(game.cast('Infernal Offering').ok).toBe(true)
      game.resolve(['bears-1', 'bears-2', 'elf-g', 'giant-g'])
      expect(game.ids(1)).not.toContain('bears-1')
      expect(game.ids(2)).not.toContain('bears-2')
      expect(game.seats[0].handCards).toHaveLength(2)
      expect(game.seats[1].handCards).toHaveLength(2)
      expect(game.ids(1)).toContain('elf-g')
      expect(game.ids(2)).toContain('giant-g')
    })

    it('Truth or Tale lets an opponent choose a pile and takes a card from it, the rest going to the bottom', () => {
      const library = (copy: any, seats: any[]) => seats[0].mainDeck.push(...['a', 'b', 'c', 'd', 'e'].map((id) => copy('Island', id, 1)))
      const game = table(library)
      expect(game.cast('Truth or Tale').ok).toBe(true)
      // The first pile holds a and b (the top cards are the last in the array); the opponent chooses it.
      game.resolve(['e,d', 'pile-one', 'e'])
      expect(game.ids(1, 'handCards')).toEqual(['e'])
      expect(game.seats[0].mainDeck).toHaveLength(7)
      expect(game.seats[0].mainDeck.slice(0, 4).map((card: any) => card.id).sort()).toEqual(['a', 'b', 'c', 'd'])
      const other = table(library)
      expect(other.cast('Truth or Tale').ok).toBe(true)
      other.resolve(['e,d', 'pile-two', 'a'])
      expect(other.ids(1, 'handCards')).toEqual(['a'])
    })

    it('Psychotic Episode puts a chosen revealed card from the hand or the top of the library on the bottom', () => {
      const game = table((copy, seats) => seats[1].handCards.push(copy('Forest', 'h1', 2), copy('Island', 'h2', 2)))
      expect(game.cast('Psychotic Episode', { targetSeatId: 2 }).ok).toBe(true)
      game.resolve(['h1'])
      expect(game.ids(2, 'handCards')).toEqual(['h2'])
      expect(game.seats[1].mainDeck[0].id).toBe('h1')
      const top = table((copy, seats) => seats[1].handCards.push(copy('Forest', 'h1', 2)))
      const topId = top.seats[1].mainDeck.at(-1).id
      expect(top.cast('Psychotic Episode', { targetSeatId: 2 }).ok).toBe(true)
      top.resolve([topId])
      expect(top.ids(2, 'handCards')).toEqual(['h1'])
      expect(top.seats[1].mainDeck[0].id).toBe(topId)
      expect(getCardSpellDefinition(top.copy('Psychotic Episode', 'x', 1))?.madnessCost).toEqual({ generic: 1, black: 1 })
    })

    it('Tunnel Vision puts the named card on top and the rest into the graveyard, or shuffles when it is not found', () => {
      const library = (copy: any, seats: any[]) => seats[1].mainDeck.push(copy('Hill Giant', 'x1', 2), copy('Island', 'x2', 2), copy('Forest', 'x3', 2))
      const game = table(library)
      expect(game.cast('Tunnel Vision', { targetSeatId: 2 }).ok).toBe(true)
      game.resolve(['Island'])
      expect(game.seats[1].mainDeck.at(-1).id).toBe('x2')
      expect(game.ids(2, 'graveyardCards')).toEqual(expect.arrayContaining(['x3']))
      const missing = table(library)
      expect(missing.cast('Tunnel Vision', { targetSeatId: 2 }).ok).toBe(true)
      missing.resolve(['Black Lotus'])
      expect(missing.seats[1].mainDeck).toHaveLength(6)
      expect(table().cast('Tunnel Vision', {}).ok).toBe(false)
    })
    it('Zoyowa\'s Justice shuffles the permanent into its owner\'s library and that player discovers its mana value', () => {
      const game = table((copy, seats) => seats[1].mainDeck.push(copy('Grizzly Bears', 'lib-bears', 2), copy('Island', 'lib-island', 2)))
      const cast = game.cast('Zoyowa\'s Justice', { targetCardId: 'giant-2' })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      expect(game.ids(2)).not.toContain('giant-2')
      // The owner (seat 2, not you) discovers 4: a nonland card with mana value 4 or less was found and waits for their choice.
      expect(game.seats[1].pendingDiscover).toBeTruthy()
      expect(game.seats[0].pendingDiscover).toBeFalsy()
      expect(table().cast('Zoyowa\'s Justice', { targetCardId: 'jace-2' }).ok).toBe(false)
      expect(table().cast('Zoyowa\'s Justice', { targetCardId: 'forest-2' }).ok).toBe(false)
    })

    it('Viewpoint Synchronization puts two basic lands onto the battlefield tapped and one into your hand; freerunning', () => {
      const game = table((copy, seats) => seats[0].mainDeck.push(copy('Forest', 'f1', 1), copy('Forest', 'f2', 1), copy('Forest', 'f3', 1), copy('Island', 'f4', 1)))
      expect(game.cast('Viewpoint Synchronization').ok).toBe(true)
      game.resolve(['f1', 'f2', 'f3'])
      expect(game.ids(1)).toEqual(expect.arrayContaining(['f1', 'f2']))
      expect(find(game, 1, 'f1').rotation).toBe(90)
      expect(find(game, 1, 'f2').rotation).toBe(90)
      expect(game.ids(1, 'handCards')).toEqual(['f3'])
      expect(getCardSpellDefinition(game.copy('Viewpoint Synchronization', 'x', 1))?.freerunningCost).toEqual({ generic: 2, green: 1 })
    })
  })
})

describe("c16c-authored-spells-counts", () => {
  // C16C: authored instants and sorceries whose blocker was a quantity or a condition (third group).
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(['Grizzly Bears', 'Hill Giant', 'Jace Beleren', 'Forest', 'Island', 'Bonesplitter', 'Pacifism', 'Sol Ring', 'Craw Wurm',
      'Entrapment Maneuver', 'Thermal Blast', 'Teachings of the Archaics', 'March of Souls'])
  })

  const table = (extra?: (copy: any, seats: any[]) => void) => c7Table(cards, extra)
  const named = (game: any, seat: number, name: string) => game.seats[seat - 1].battlefieldCards.filter((card: any) => card.name === name).length

  describe('C16C', () => {
    it('Entrapment Maneuver makes Soldiers equal to the sacrificed attacker toughness', () => {
      for (const [pick, tokens] of [['giant-2', 3], ['bears-2', 2]] as const) {
        const game = table()
        game.state.attackers = [{ cardId: 'giant-2', defenderSeatId: 1 }, { cardId: 'bears-2', defenderSeatId: 1 }]
        expect(game.cast('Entrapment Maneuver', { targetSeatId: 2 }).ok).toBe(true)
        game.resolve([pick])
        expect(game.ids(2)).not.toContain(pick)
        expect(named(game, 1, 'Soldier')).toBe(tokens)
      }
      // Only an attacking creature can be sacrificed, and nothing happens without one.
      const none = table()
      expect(none.cast('Entrapment Maneuver', { targetSeatId: 2 }).ok).toBe(true)
      none.resolve()
      expect(none.ids(2)).toContain('giant-2')
      expect(named(none, 1, 'Soldier')).toBe(0)
    })

    it('Thermal Blast deals 3 damage, or 5 with seven cards in your graveyard', () => {
      for (const [graveyard, dies] of [[7, true], [6, false]] as const) {
        const game = table((copy, seats) => {
          seats[0].graveyardCards = Array.from({ length: graveyard }, (_, index) => copy('Island', `g${index}`, 1))
          seats[1].battlefieldCards.push(copy('Craw Wurm', 'wurm-2', 2))
        })
        expect(game.cast('Thermal Blast', { targetCardId: 'wurm-2' }).ok).toBe(true)
        game.resolve()
        expect(game.ids(2).includes('wurm-2')).toBe(!dies)
        if (!dies) expect(game.seats[1].battlefieldCards.find((card: any) => card.id === 'wurm-2').damageMarked).toBe(3)
      }
      expect(table().cast('Thermal Blast', { targetCardId: 'jace-2' }).ok).toBe(false)
    })

    it('Teachings of the Archaics draws 0, 2 or 3 by how far an opponent leads in cards in hand', () => {
      // [your hand, opponent hand, cards drawn]
      for (const [mine, theirs, drawn] of [[0, 0, 0], [2, 2, 0], [2, 1, 0], [1, 2, 2], [1, 4, 2], [1, 5, 3], [0, 4, 3]] as const) {
        const game = table((copy, seats) => {
          seats[0].mainDeck = Array.from({ length: 5 }, (_, index) => copy('Island', `lib-${index}`, 1))
          for (let index = 0; index < mine; index += 1) seats[0].handCards.push(copy('Island', `mine${index}`, 1))
          for (let index = 0; index < theirs; index += 1) seats[1].handCards.push(copy('Island', `theirs${index}`, 2))
        })
        expect(game.cast('Teachings of the Archaics').ok).toBe(true)
        game.resolve()
        expect(game.seats[0].handCards.length, `${mine} vs ${theirs}`).toBe(mine + drawn)
      }
    })

    it('March of Souls gives each controller a Spirit per creature they lost', () => {
      const game = table((copy, seats) => { seats[0].battlefieldCards.push(copy('Craw Wurm', 'wurm-1', 1)) })
      expect(game.cast('March of Souls').ok).toBe(true)
      game.resolve()
      for (const id of ['bears-1', 'giant-1', 'wurm-1']) expect(game.ids(1)).not.toContain(id)
      expect(game.ids(2)).not.toContain('giant-2')
      expect(named(game, 1, 'Spirit')).toBe(3)
      expect(named(game, 2, 'Spirit')).toBe(2)
      const spirit = game.seats[0].battlefieldCards.find((card: any) => card.name === 'Spirit')
      expect(Number(spirit.power)).toBe(1)
    })
  })
})

describe("c17a-authored-spells-removal", () => {
  // C17A: authored instants and sorceries (spellAbility): removal and board sweeps.
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(['Trip Wire', 'Iridian Maelstrom', 'Forced March', 'Meltdown', 'Reach of Shadows', 'Broken Dam',
      'Reciprocate', 'Retaliate', 'Hallowed Burial', 'Harmonic Convergence', 'Slash the Ranks', 'End Hostilities',
      'Grizzly Bears', 'Hill Giant', 'Jace Beleren', 'Forest', 'Island', 'Bonesplitter', 'Pacifism', 'Sol Ring',
      'Barbarian General', 'Atogatog', 'Alpha Myr'])
  })

  const table = (extra?: (copy: any, seats: any[]) => void) => c7Table(cards, extra)
  // The table's cards have these ids: bears-N (mana value 2, green), giant-N (4, red), splitter-2 and pacifism-2 attached to giant-2.
  const tapped = (game: any, seat: number, id: string) => game.seats[seat - 1].battlefieldCards.find((card: any) => card.id === id).rotation === 90
  const X = (n: number) => ({ xValue: n })

  describe('C17A authored removal spells', () => {
    it('Trip Wire destroys only a creature with horsemanship', () => {
      const game = table((copy, seats) => seats[1].battlefieldCards.push(copy('Barbarian General', 'rider-2', 2)))
      expect(game.cast('Trip Wire', { targetCardId: 'giant-2' }).ok).toBe(false)
      const cast = game.cast('Trip Wire', { targetCardId: 'rider-2' })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      expect(game.ids(2)).not.toContain('rider-2')
      expect(game.ids(2)).toContain('giant-2')
    })

    it('Iridian Maelstrom destroys every creature that is not all five colors', () => {
      const game = table((copy, seats) => seats[1].battlefieldCards.push(copy('Atogatog', 'rainbow-2', 2)))
      expect(game.cast('Iridian Maelstrom').ok).toBe(true)
      game.resolve()
      expect(game.ids(1)).not.toContain('bears-1')
      expect(game.ids(2)).not.toEqual(expect.arrayContaining(['bears-2']))
      expect(game.ids(2)).not.toContain('giant-2')
      expect(game.ids(2)).toContain('rainbow-2')
      expect(game.ids(1)).toContain('jace-1')
    })

    it('Forced March destroys creatures with mana value X or less', () => {
      const game = table()
      const cast = game.cast('Forced March', {}, X(2))
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      expect(game.ids(1)).not.toContain('bears-1')
      expect(game.ids(2)).not.toContain('bears-2')
      expect(game.ids(1)).toContain('giant-1')
      const big = table()
      big.cast('Forced March', {}, X(4))
      big.resolve()
      expect(big.ids(1)).not.toContain('giant-1')
      expect(big.ids(2)).not.toContain('giant-2')
    })

    it('Meltdown destroys artifacts with mana value X or less and no others', () => {
      const game = table()
      const cast = game.cast('Meltdown', {}, X(0))
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      expect(game.ids(1)).toContain('ring-1')
      const more = table()
      more.cast('Meltdown', {}, X(1))
      more.resolve()
      expect(more.ids(1)).not.toContain('ring-1')
      expect(more.ids(2)).not.toContain('splitter-2')
      expect(more.ids(1)).toContain('bears-1')
    })

    it('Reach of Shadows destroys a colored creature but cannot target a colorless one', () => {
      const game = table((copy, seats) => seats[1].battlefieldCards.push(copy('Alpha Myr', 'myr-2', 2)))
      expect(game.cast('Reach of Shadows', { targetCardId: 'myr-2' }).ok).toBe(false)
      expect(game.cast('Reach of Shadows', { targetCardId: 'bears-2' }).ok).toBe(true)
      game.resolve()
      expect(game.ids(2)).not.toContain('bears-2')
    })

    it('Broken Dam taps one or two creatures without horsemanship', () => {
      const game = table((copy, seats) => seats[1].battlefieldCards.push(copy('Barbarian General', 'rider-2', 2)))
      expect(game.cast('Broken Dam', { targetCardId: 'rider-2' }).ok).toBe(false)
      const cast = game.cast('Broken Dam', { targetCardIds: ['bears-2', 'giant-2'] })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      expect(tapped(game, 2, 'bears-2')).toBe(true)
      expect(tapped(game, 2, 'giant-2')).toBe(true)
      expect(game.cast('Broken Dam', { targetCardIds: ['bears-2', 'giant-2', 'bears-1'] }).ok).toBe(false)
    })

    it('Reciprocate exiles a creature that dealt damage to you this turn; Retaliate destroys all of them', () => {
      const hurt = (game: any) => { game.state.damageTrackingTurnNumber = game.state.turnNumber
      game.state.damageSourceCardIdsBySeatThisTurn = { 1: ['giant-2', 'bears-2'] } }
      const game = table()
      hurt(game)
      expect(game.cast('Reciprocate', { targetCardId: 'giant-1' }).ok).toBe(false)
      const cast = game.cast('Reciprocate', { targetCardId: 'giant-2' })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      expect(game.ids(2)).not.toContain('giant-2')
      expect(game.ids(2, 'exileCards')).toContain('giant-2')
      const sweep = table()
      hurt(sweep)
      expect(sweep.cast('Retaliate').ok).toBe(true)
      sweep.resolve()
      expect(sweep.ids(2)).not.toEqual(expect.arrayContaining(['giant-2']))
      expect(sweep.ids(2)).not.toContain('bears-2')
      expect(sweep.ids(1)).toEqual(expect.arrayContaining(['bears-1', 'giant-1']))
    })

    it('Hallowed Burial puts every creature on the bottom of its owner library', () => {
      const game = table()
      expect(game.cast('Hallowed Burial').ok).toBe(true)
      game.resolve()
      expect(game.ids(1)).not.toContain('bears-1')
      // The end of the deck array is the top of the library: the bottom is the front.
      expect(game.seats[0].mainDeck.map((card: any) => card.id).slice(0, 2).sort()).toEqual(['bears-1', 'giant-1'])
      expect(game.seats[0].mainDeck).toHaveLength(5)
      expect(game.ids(2)).toContain('jace-2')
    })

    it('Harmonic Convergence puts every enchantment on top of its owner library', () => {
      const game = table()
      expect(game.cast('Harmonic Convergence').ok).toBe(true)
      game.resolve()
      expect(game.ids(2)).not.toContain('pacifism-2')
      expect(game.seats[1].mainDeck.at(-1).id).toBe('pacifism-2')
      expect(game.ids(2)).toContain('giant-2')
    })

    it('Slash the Ranks destroys creatures and planeswalkers except commanders', () => {
      const game = table((copy, seats) => { seats[0].commanderCard = seats[0].battlefieldCards.find((card: any) => card.id === 'giant-1') })
      expect(game.cast('Slash the Ranks').ok).toBe(true)
      game.resolve()
      expect(game.ids(1)).not.toContain('bears-1')
      expect(game.ids(1)).not.toContain('jace-1')
      expect(game.ids(1)).toContain('giant-1')
      expect(game.ids(2)).not.toContain('giant-2')
      expect(game.ids(2)).toContain('forest-2')
    })

    it('End Hostilities destroys creatures and what is attached to creatures', () => {
      const game = table()
      expect(game.cast('End Hostilities').ok).toBe(true)
      game.resolve()
      expect(game.ids(2)).not.toContain('giant-2')
      expect(game.ids(2)).not.toContain('splitter-2')
      expect(game.ids(2)).not.toContain('pacifism-2')
      expect(game.ids(2)).toContain('jace-2')
      expect(game.ids(2)).toContain('ring-2')
    })
  })
})

describe("c17b-authored-spells-targets-and-counts", () => {
  // C17B: authored instants and sorceries (spellAbility): counts of what a target opponent controls, pumps,
  // returns and mass movement between zones.
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(['Simoon', 'Starlight', 'Theft of Dreams', 'Borrowing 100,000 Arrows', 'Renewing Dawn', 'Soul Nova',
      'Double Trouble', 'Windborne Charge', 'Hubris', 'Tectonic Break', 'Thoughts of Ruin', 'Invincible Hymn', 'Exhume',
      'Return to the Light Realms', 'Brilliant Restoration',
      'Grizzly Bears', 'Hill Giant', 'Jace Beleren', 'Forest', 'Island', 'Mountain', 'Bonesplitter', 'Pacifism', 'Sol Ring', 'Walking Corpse'])
  })

  const table = (extra?: (copy: any, seats: any[]) => void) => c7Table(cards, extra)
  const characteristics = (game: any, id: string) => {
    const card = game.seats.flatMap((seat: any) => seat.battlefieldCards).find((candidate: any) => candidate.id === id)
    return deriveCardCharacteristics(card, game.state.continuousEffects, game.seats, game.state)
  }
  const permanent = (game: any, id: string) => game.seats.flatMap((seat: any) => seat.battlefieldCards).find((card: any) => card.id === id)
  const tap = (game: any, id: string) => { permanent(game, id).rotation = 90 }

  describe('C17B authored spells', () => {
    it('Simoon deals 1 damage to each creature of the target opponent only', () => {
      const game = table()
      expect(game.cast('Simoon', { targetSeatId: 1 }).ok).toBe(false)
      const cast = game.cast('Simoon', { targetSeatId: 2 })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      expect(permanent(game, 'bears-2').damageMarked).toBe(1)
      expect(permanent(game, 'giant-2').damageMarked).toBe(1)
      expect(permanent(game, 'bears-1').damageMarked).toBe(0)
    })

    it('Starlight gains 3 life per black creature of the target opponent; Renewing Dawn 2 per Mountain', () => {
      const game = table((copy, seats) => seats[1].battlefieldCards.push(copy('Walking Corpse', 'corpse-2', 2), copy('Walking Corpse', 'corpse-b', 2),
        copy('Mountain', 'mountain-2', 2), copy('Mountain', 'mountain-b', 2), copy('Mountain', 'mountain-c', 2)))
      expect(game.cast('Starlight', { targetSeatId: 2 }).ok).toBe(true)
      game.resolve()
      expect(game.seats[0].lifeTotal).toBe(26)
      expect(game.cast('Renewing Dawn', { targetSeatId: 2 }).ok).toBe(true)
      game.resolve()
      expect(game.seats[0].lifeTotal).toBe(32)
      expect(table().cast('Starlight', { targetSeatId: 1 }).ok).toBe(false)
      expect(table().cast('Renewing Dawn', { targetSeatId: 1 }).ok).toBe(false)
    })

    it('Theft of Dreams and Borrowing 100,000 Arrows draw a card for each tapped creature of the target opponent', () => {
      for (const name of ['Theft of Dreams', 'Borrowing 100,000 Arrows']) {
        const game = table((copy, seats) => seats[0].mainDeck.push(copy('Island', 'extra-1', 1), copy('Island', 'extra-2', 1)))
        tap(game, 'bears-2')
        tap(game, 'giant-2')
        tap(game, 'bears-1')
        const cast = game.cast(name, { targetSeatId: 2 })
        expect(cast.ok, cast.error).toBe(true)
        game.resolve()
        expect(game.seats[0].handCards).toHaveLength(2)
        expect(game.seats[0].mainDeck).toHaveLength(3)
        expect(table().cast(name, { targetSeatId: 1 }).ok).toBe(false)
      }
    })

    it('Soul Nova exiles an attacking creature and its Equipment but nothing that is not attacking', () => {
      const game = table()
      expect(game.cast('Soul Nova', { targetCardId: 'giant-2' }).ok).toBe(false)
      game.state.attackers = [{ cardId: 'giant-2' }]
      const cast = game.cast('Soul Nova', { targetCardId: 'giant-2' })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      expect(game.ids(2)).not.toContain('giant-2')
      expect(game.ids(2)).not.toContain('splitter-2')
      expect(game.ids(2, 'exileCards')).toEqual(expect.arrayContaining(['giant-2', 'splitter-2']))
      expect(game.ids(2, 'graveyardCards')).toContain('pacifism-2')
    })

    it('Double Trouble doubles the power of each creature you control only', () => {
      const game = table()
      expect(game.cast('Double Trouble').ok).toBe(true)
      game.resolve()
      expect(characteristics(game, 'bears-1').power).toBe(4)
      expect(characteristics(game, 'giant-1').power).toBe(6)
      expect(characteristics(game, 'bears-2').power).toBe(2)
    })

    it('Windborne Charge gives exactly two of your creatures +2/+2 and flying', () => {
      const game = table()
      expect(game.cast('Windborne Charge', { targetCardIds: ['bears-1'] }).ok).toBe(false)
      expect(game.cast('Windborne Charge', { targetCardIds: ['bears-1', 'bears-2'] }).ok).toBe(false)
      const cast = game.cast('Windborne Charge', { targetCardIds: ['bears-1', 'giant-1'] })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      for (const [id, power] of [['bears-1', 4], ['giant-1', 5]] as const) {
        expect(characteristics(game, id).power).toBe(power)
        expect(hasKeyword(characteristics(game, id), 'Flying')).toBe(true)
      }
    })

    it('Hubris returns a creature and all Auras attached to it to their owners\' hands', () => {
      const game = table()
      const cast = game.cast('Hubris', { targetCardId: 'giant-2' })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      expect(game.ids(2, 'handCards')).toEqual(['giant-2', 'pacifism-2'])
      expect(game.ids(2)).toContain('splitter-2')
      expect(table().cast('Hubris', { targetCardId: 'jace-2' }).ok).toBe(false)
    })

    it('Tectonic Break makes each player sacrifice X lands, all of them with fewer', () => {
      const game = table((copy, seats) => seats[1].battlefieldCards.push(copy('Island', 'island-2', 2), copy('Mountain', 'mountain-2', 2)))
      const cast = game.cast('Tectonic Break', {}, { xValue: 2 })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve(['forest-1', 'island-2,mountain-2'])
      expect(game.ids(1)).not.toContain('forest-1')
      expect(game.ids(2)).not.toEqual(expect.arrayContaining(['island-2']))
      expect(game.ids(2)).toContain('forest-2')
      expect(game.ids(2)).not.toContain('mountain-2')
    })

    it('Thoughts of Ruin makes each player sacrifice a land for each card in your hand', () => {
      const game = table((copy, seats) => {
        seats[0].handCards.push(copy('Forest', 'h1', 1), copy('Forest', 'h2', 1))
        seats[0].battlefieldCards.push(copy('Island', 'island-1', 1))
        seats[1].battlefieldCards.push(copy('Island', 'island-2', 2), copy('Mountain', 'mountain-2', 2))
      })
      const cast = game.cast('Thoughts of Ruin')
      expect(cast.ok, cast.error).toBe(true)
      game.resolve(['forest-2,island-2'])
      expect(game.ids(1).filter((id: string) => /forest|island/.test(id))).toEqual([])
      expect(game.ids(2).filter((id: string) => /forest|island|mountain/.test(id))).toHaveLength(1)
    })

    it('Invincible Hymn sets your life total to the number of cards in your library', () => {
      const game = table()
      expect(game.cast('Invincible Hymn').ok).toBe(true)
      game.resolve()
      expect(game.seats[0].lifeTotal).toBe(3)
      expect(game.seats[1].lifeTotal).toBe(20)
    })

    it('Exhume has each player put a creature card from their own graveyard onto the battlefield', () => {
      const game = table((copy, seats) => {
        seats[0].graveyardCards.push(copy('Grizzly Bears', 'dead-bears-1', 1))
        seats[1].graveyardCards.push(copy('Grizzly Bears', 'dead-bears-2', 2), copy('Hill Giant', 'dead-giant-2', 2))
      })
      const cast = game.cast('Exhume')
      expect(cast.ok, cast.error).toBe(true)
      game.resolve(['dead-giant-2'])
      expect(game.ids(1)).toContain('dead-bears-1')
      expect(game.ids(2)).toContain('dead-giant-2')
      expect(game.ids(2)).not.toContain('dead-bears-2')
      expect(game.ids(2, 'graveyardCards')).toContain('dead-bears-2')
      expect(game.ids(1, 'graveyardCards')).not.toContain('dead-bears-1')
    })

    it('Return to the Light Realms returns your nonland permanent cards; Brilliant Restoration only artifacts and enchantments', () => {
      const fill = (copy: any, seats: any[]) => seats[0].graveyardCards.push(copy('Grizzly Bears', 'dead-bears', 1), copy('Pacifism', 'dead-pacifism', 1),
        copy('Sol Ring', 'dead-ring', 1), copy('Forest', 'dead-forest', 1), copy('Bonesplitter', 'dead-splitter', 1))
      const light = table(fill)
      expect(light.cast('Return to the Light Realms').ok).toBe(true)
      light.resolve()
      expect(light.ids(1)).toEqual(expect.arrayContaining(['dead-bears', 'dead-ring', 'dead-splitter']))
      expect(light.ids(1)).not.toContain('dead-forest')
      expect(light.ids(1, 'graveyardCards')).toContain('dead-forest')
      const restore = table(fill)
      expect(restore.cast('Brilliant Restoration').ok).toBe(true)
      restore.resolve()
      expect(restore.ids(1)).toContain('dead-ring')
      expect(restore.ids(1)).not.toContain('dead-bears')
      expect(restore.ids(1, 'graveyardCards')).toEqual(expect.arrayContaining(['dead-bears']))
    })
  })
})

describe("c17d-authored-spells-counters-graveyards-and-libraries", () => {
  // C17D: authored instants and sorceries (spellAbility): counters, graveyard and library effects and creature restrictions.
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(['Fate Transfer', 'Tombfire', 'See Beyond', 'Dream Salvage', 'Blow Your House Down', 'Sacred Excavation',
      'Grizzly Bears', 'Hill Giant', 'Jace Beleren', 'Forest', 'Island', 'Bonesplitter', 'Pacifism', 'Sol Ring',
      'Wall of Omens', 'Think Twice', 'Faithless Looting', 'Lightning Bolt', 'Eternal Dragon'])
  })

  const table = (extra?: (copy: any, seats: any[]) => void) => c7Table(cards, extra)
  const permanent = (game: any, id: string) => game.seats.flatMap((seat: any) => seat.battlefieldCards).find((card: any) => card.id === id)
  const characteristics = (game: any, id: string) => deriveCardCharacteristics(permanent(game, id), game.state.continuousEffects, game.seats, game.state)

  describe('C17D authored spells', () => {
    it('Fate Transfer moves all counters from one creature onto another one', () => {
      const game = table((copy, seats) => { seats[1].battlefieldCards.find((card: any) => card.id === 'giant-2').plusOneCounters = 2 })
      expect(game.cast('Fate Transfer', { targetCardId: 'giant-2', secondTargetCardId: 'giant-2' }, { hybridManaPayments: ['blue'] }).ok).toBe(false)
      const cast = game.cast('Fate Transfer', { targetCardId: 'giant-2', secondTargetCardId: 'bears-1' }, { hybridManaPayments: ['black'] })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      expect(permanent(game, 'giant-2').plusOneCounters ?? 0).toBe(0)
      expect(permanent(game, 'bears-1').plusOneCounters).toBe(2)
      expect(characteristics(game, 'bears-1').power).toBe(4)
    })

    it('Tombfire exiles only the cards with flashback from the target player\'s graveyard', () => {
      const game = table((copy, seats) => seats[1].graveyardCards.push(copy('Think Twice', 'think-2', 2), copy('Faithless Looting', 'loot-2', 2), copy('Lightning Bolt', 'bolt-2', 2)))
      const cast = game.cast('Tombfire', { targetSeatId: 2 })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      expect(game.ids(2, 'exileCards')).toEqual(['loot-2', 'think-2'])
      expect(game.ids(2, 'graveyardCards')).toEqual(expect.arrayContaining(['bolt-2', 'grave-2']))
      expect(game.ids(2, 'graveyardCards')).not.toContain('think-2')
    })

    it('See Beyond draws two cards, then shuffles a card from your hand into your library', () => {
      const game = table((copy, seats) => seats[0].handCards.push(copy('Forest', 'keep-1', 1)))
      expect(game.cast('See Beyond').ok).toBe(true)
      game.resolve(['keep-1'])
      expect(game.ids(1, 'handCards')).toHaveLength(2)
      expect(game.ids(1, 'handCards')).not.toContain('keep-1')
      expect(game.seats[0].mainDeck).toHaveLength(2)
      expect(game.seats[0].mainDeck.map((card: any) => card.id)).toContain('keep-1')
    })

    it('Dream Salvage draws cards equal to the number target opponent discarded this turn', () => {
      const game = table((copy, seats) => {
        seats[1].handCards.push(copy('Forest', 'h1', 2), copy('Forest', 'h2', 2))
        seats[0].mainDeck.push(copy('Island', 'x1', 1), copy('Island', 'x2', 1), copy('Island', 'x3', 1))
      })
      expect(game.castAs(2, 'Faithless Looting').ok).toBe(true)
      game.resolve(['h1', 'h2'])
      const discarded = game.ids(2, 'graveyardCards').filter((id: string) => id !== 'grave-2' && !id.startsWith('Faithless'))
      expect(discarded).toHaveLength(2)
      expect(game.cast('Dream Salvage', { targetSeatId: 2 }, { hybridManaPayments: ['blue'] }).ok).toBe(true)
      game.resolve()
      expect(game.ids(1, 'handCards')).toHaveLength(2)
      expect(table().cast('Dream Salvage', { targetSeatId: 1 }, { hybridManaPayments: ['blue'] }).ok).toBe(false)
      const none = table()
      none.cast('Dream Salvage', { targetSeatId: 2 }, { hybridManaPayments: ['blue'] })
      none.resolve()
      expect(none.ids(1, 'handCards')).toHaveLength(0)
    })

    it('Blow Your House Down stops up to three creatures from blocking and destroys any that are Walls', () => {
      const game = table((copy, seats) => seats[1].battlefieldCards.push(copy('Wall of Omens', 'wall-2', 2)))
      const cast = game.cast('Blow Your House Down', { targetCardIds: ['bears-2', 'wall-2', 'giant-2'] })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      expect(game.ids(2)).not.toContain('wall-2')
      expect(hasKeyword(characteristics(game, 'bears-2'), 'Can\'t block')).toBe(true)
      expect(hasKeyword(characteristics(game, 'giant-2'), 'Can\'t block')).toBe(true)
      expect(game.ids(2)).toContain('bears-2')
      expect(table().cast('Blow Your House Down', { targetCardIds: ['bears-2', 'giant-2', 'bears-1', 'giant-1'] }).ok).toBe(false)
    })

    it('Sacred Excavation returns up to two cards with cycling from your graveyard to your hand', () => {
      const game = table((copy, seats) => seats[0].graveyardCards.push(copy('Eternal Dragon', 'dragon-1', 1), copy('Lightning Bolt', 'bolt-1', 1)))
      expect(game.cast('Sacred Excavation', { targetCardIds: ['bolt-1'] }).ok).toBe(false)
      const cast = game.cast('Sacred Excavation', { targetCardIds: ['dragon-1'] })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      expect(game.ids(1, 'handCards')).toContain('dragon-1')
      expect(game.ids(1, 'handCards')).not.toContain('bolt-1')
      expect(game.ids(1, 'graveyardCards')).toContain('bolt-1')
    })
  })
})

describe("c18b-authored-creature-triggers", () => {
  const table = __imp_table_1
  // C18B: second group of authored creatures with a triggered ability, played through the rules engine.
  const NAMES = ['Kaervek the Merciless', 'Manaplasm', 'Bounteous Kirin', 'General Marhault Elsdragon', 'Berserk Murlodont',
    'Spined Sliver', 'Azure Fleet Admiral', 'Horrid Shadowspinner', 'Bloodmist Infiltrator', 'Disciple of Bolas', 'Rotting Giant',
    'Goblin Grenadiers', 'Skywarp Skaab', 'Keldon Warcaller', 'Jangling Automaton', 'Imaginary Pet', 'Grizzly Bears', 'Hill Giant',
    'Island', 'Forest', 'Mountain', 'Plains', 'Swamp']
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
  })

  // Resolve the stack, answering each pending choice with `answers` in order (a value, or the first option).
  function drain(game: any, answers: string[] = []) {
    const queue = [...answers]
    for (let guard = 0; guard < 30 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
      const choice = game.state.pendingKeywordChoice
      if (choice) {
        const options = choice.decision?.options ?? choice.options ?? []
        const wanted = queue.shift()
        game.answer(choice.chooserSeatId, wanted?.includes(',') ? { values: wanted.split(',') } : { value: wanted ?? options[0]?.value ?? options[0]?.id ?? 'yes' })
      } else game.resolve()
    }
  }

  const attack = (game: any, id: string) => { game.trigger([{ type: 'creature-attacks', cardId: id, seatId: 1, defenderSeatId: 2 }]) }
  const power = (game: any, card: any) => game.view(card).power
  const toughness = (game: any, card: any) => game.view(card).toughness
  const spellCast = (seatId: number, manaValue: number, extra: Record<string, unknown> = {}) =>
    ({ type: 'spell-cast', seatId, manaValue, spellNumberThisTurn: 1, ...extra })

  describe('C18B cast triggers', () => {
    it('Kaervek deals damage equal to an opponent\'s spell mana value, and not for your own', () => {
      const game = table(cards)
      game.put(1, 'Kaervek the Merciless', 'kaervek')
      expect(game.cast(1, 'Jangling Automaton', 'mine').ok).toBe(true)
      expect(game.state.stack.length).toBe(1)
      drain(game)
      expect(game.seats[0].lifeTotal).toBe(20)
      game.trigger([spellCast(2, 3)])
      drain(game, ['2'])
      expect(game.seats[1].lifeTotal).toBe(17)
      expect(game.seats[0].lifeTotal).toBe(20)
    })

    it('Manaplasm gets +X/+X for the mana value of a spell you cast, not an opponent\'s', () => {
      const game = table(cards)
      const ooze = game.put(1, 'Manaplasm', 'ooze')
      const base = [power(game, ooze), toughness(game, ooze)]
      game.trigger([spellCast(2, 3)])
      expect(game.state.stack.length).toBe(0)
      expect([power(game, ooze), toughness(game, ooze)]).toEqual(base)
      expect(game.cast(1, 'Jangling Automaton', 'mine').ok).toBe(true)
      drain(game)
      expect([power(game, ooze), toughness(game, ooze)]).toEqual([base[0] + 3, base[1] + 3])
    })

    it('Bounteous Kirin may gain life equal to the mana value of a Spirit or Arcane spell you cast', () => {
      const game = table(cards)
      game.put(1, 'Bounteous Kirin', 'kirin')
      game.trigger([spellCast(1, 3, { spellType: 'Instant \u2014 Arcane', typeLine: 'Instant \u2014 Arcane' })])
      drain(game, ['yes'])
      expect(game.seats[0].lifeTotal).toBe(23)
      game.trigger([spellCast(1, 3, { spellType: 'Instant \u2014 Arcane', typeLine: 'Instant \u2014 Arcane' })])
      drain(game, ['no'])
      expect(game.seats[0].lifeTotal).toBe(23)
      game.trigger([spellCast(1, 3, { spellType: 'Creature \u2014 Human', typeLine: 'Creature \u2014 Human' })])
      expect(game.state.stack.length).toBe(0)
    })
  })

  describe('C18B blocked triggers', () => {
    const blocked = (game: any, id: string, blockerIds: string[], seatId = 1) => {
      game.state.blockers = blockerIds.map((cardId) => ({ cardId, attackerId: id }))
      game.trigger([{ type: 'creature-becomes-blocked', cardId: id, seatId, defenderSeatId: 3 - seatId, targetSeatId: 3 - seatId,
        blockerCount: blockerIds.length, blockerCardIds: blockerIds }])
    }

    it('General Marhault pumps a creature you control for each blocker, and not an opponent\'s', () => {
      const game = table(cards)
      game.put(1, 'General Marhault Elsdragon', 'general')
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      const theirs = game.put(2, 'Grizzly Bears', 'theirs')
      game.put(2, 'Hill Giant', 'g1'); game.put(2, 'Hill Giant', 'g2')
      blocked(game, 'bears', ['g1', 'g2'])
      drain(game)
      expect([power(game, bears), toughness(game, bears)]).toEqual([2 + 6, 2 + 6])
      game.state.blockers = [{ cardId: 'bears', attackerId: 'theirs' }]
      game.trigger([{ type: 'creature-becomes-blocked', cardId: 'theirs', seatId: 2, defenderSeatId: 1, targetSeatId: 1,
        blockerCount: 1, blockerCardIds: ['bears'] }])
      expect(game.state.stack.length).toBe(0)
      expect(power(game, theirs)).toBe(2)
    })

    it('Berserk Murlodont and Spined Sliver pump a blocked Beast or Sliver, not another creature', () => {
      const game = table(cards)
      const beast = game.put(1, 'Berserk Murlodont', 'beast')
      game.put(1, 'Spined Sliver', 'sliver')
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Hill Giant', 'g1'); game.put(2, 'Hill Giant', 'g2')
      const base = power(game, beast)
      blocked(game, 'beast', ['g1', 'g2'])
      drain(game)
      expect(power(game, beast)).toBe(base + 2)
      blocked(game, 'bears', ['g1'])
      expect(game.state.stack.length).toBe(0)
      expect(power(game, bears)).toBe(2)
      const sliver = game.onBattlefield(1, 'sliver')
      const sliverBase = power(game, sliver)
      blocked(game, 'sliver', ['g1', 'g2'])
      drain(game)
      expect(power(game, sliver)).toBe(sliverBase + 2)
    })
  })

  describe('C18B attack and entry triggers', () => {
    it('Horrid Shadowspinner may draw cards equal to its power and then discards that many', () => {
      const game = table(cards)
      const spinner = game.put(1, 'Horrid Shadowspinner', 'spinner')
      const amount = power(game, spinner)
      game.seats[0].mainDeck = Array.from({ length: 6 }, (_, index) => ({ ...structuredClone(cards.get('Island')), id: `lib-${index}`, ownerSeatId: 1 }))
      attack(game, 'spinner')
      drain(game, ['no'])
      expect(game.seats[0].handCards.length).toBe(0)
      attack(game, 'spinner')
      drain(game, ['yes'])
      expect(game.seats[0].handCards.length).toBe(0)
      expect(game.seats[0].graveyardCards.length).toBe(amount)
      expect(game.seats[0].mainDeck.length).toBe(6 - amount)
    })

    it('Bloodmist Infiltrator sacrifices another creature only when you choose to', () => {
      const game = table(cards)
      const infiltrator = game.put(1, 'Bloodmist Infiltrator', 'inf')
      game.put(1, 'Grizzly Bears', 'bears')
      attack(game, 'inf')
      drain(game, ['decline'])
      expect(game.onBattlefield(1, 'bears')).toBeTruthy()
      expect(game.view(infiltrator).keywords).not.toContain('Can\'t be blocked')
      attack(game, 'inf')
      drain(game, ['bears'])
      expect(game.onBattlefield(1, 'bears')).toBeUndefined()
      expect(game.view(infiltrator).keywords).toContain('Can\'t be blocked')
    })

    it('Disciple of Bolas sacrifices another creature and gains and draws its power', () => {
      const game = table(cards)
      game.put(1, 'Disciple of Bolas', 'disciple')
      game.put(1, 'Hill Giant', 'giant')
      game.trigger([{ type: 'permanent-entered', cardId: 'disciple', seatId: 1 }])
      drain(game, ['giant'])
      const power = Number(cards.get('Hill Giant').power)
      expect(game.onBattlefield(1, 'giant')).toBeUndefined()
      expect(game.seats[0].lifeTotal).toBe(20 + power)
      expect(game.seats[0].handCards.length).toBe(power)
      expect(game.onBattlefield(1, 'disciple')).toBeTruthy()
    })

    it('Rotting Giant is sacrificed unless you exile a card from your graveyard, on attack or block', () => {
      const game = table(cards)
      game.put(1, 'Rotting Giant', 'giant')
      game.put(1, 'Island', 'g1', 'graveyardCards')
      attack(game, 'giant')
      drain(game, ['g1'])
      expect(game.ids(game.seats[0].exileCards)).toEqual(['g1'])
      expect(game.onBattlefield(1, 'giant')).toBeTruthy()
      game.state.blockers = []
      game.trigger([{ type: 'creature-blocks', cardId: 'giant', seatId: 1 }])
      drain(game, ['decline'])
      expect(game.onBattlefield(1, 'giant')).toBeUndefined()
    })

    it('Skywarp Skaab draws only after exiling two creature cards from your graveyard', () => {
      const game = table(cards)
      game.put(1, 'Skywarp Skaab', 'skaab')
      game.put(1, 'Grizzly Bears', 'c1', 'graveyardCards'); game.put(1, 'Hill Giant', 'c2', 'graveyardCards')
      game.put(1, 'Island', 'land', 'graveyardCards')
      game.trigger([{ type: 'permanent-entered', cardId: 'skaab', seatId: 1 }])
      drain(game, ['c1'])
      expect(game.seats[0].handCards.length).toBe(0)
      expect(game.seats[0].exileCards.length).toBe(0)
      game.trigger([{ type: 'permanent-entered', cardId: 'skaab', seatId: 1 }])
      drain(game, ['c1,c2'])
      expect(game.ids(game.seats[0].exileCards).sort()).toEqual(['c1', 'c2'])
      expect(game.seats[0].handCards.length).toBe(1)
    })

    it('Goblin Grenadiers destroys a creature and a land only if you sacrifice it', () => {
      const game = table(cards)
      game.put(1, 'Goblin Grenadiers', 'gren')
      game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Forest', 'forest')
      game.trigger([{ type: 'attacker-unblocked', cardId: 'gren', seatId: 1, defenderSeatId: 2 }])
      drain(game, ['giant', 'forest', 'no'])
      expect(game.onBattlefield(1, 'gren')).toBeTruthy()
      expect(game.onBattlefield(2, 'giant')).toBeTruthy()
      game.trigger([{ type: 'attacker-unblocked', cardId: 'gren', seatId: 1, defenderSeatId: 2 }])
      drain(game, ['giant', 'forest', 'yes'])
      expect(game.onBattlefield(1, 'gren')).toBeUndefined()
      expect(game.onBattlefield(2, 'giant')).toBeUndefined()
      expect(game.onBattlefield(2, 'forest')).toBeUndefined()
    })

    it('Keldon Warcaller puts a lore counter on a Saga you control only', () => {
      const game = table(cards)
      game.put(1, 'Keldon Warcaller', 'caller')
      const saga = game.put(1, 'Grizzly Bears', 'saga')
      saga.type_line = 'Enchantment \u2014 Saga'
      attack(game, 'caller')
      drain(game, ['saga'])
      expect(saga.counters?.lore ?? saga.loreCounters ?? 0).toBe(1)
    })

    it('Azure Fleet Admiral makes you the monarch and can\'t be blocked by the monarch\'s creatures', () => {
      const game = table(cards)
      game.put(1, 'Azure Fleet Admiral', 'admiral')
      game.trigger([{ type: 'permanent-entered', cardId: 'admiral', seatId: 1 }])
      drain(game)
      expect(game.state.monarchSeatId).toBe(1)
      // The monarch's creatures can't block it; another player's can.
      game.put(2, 'Hill Giant', 'giant')
      game.state.step = 'declareBlockers'
      game.state.attackers = [{ cardId: 'admiral', defenderSeatId: 2 }]
      game.state.monarchSeatId = 2
      expect((declareBlocker(game.seats, game.state, 2, 'giant', 'admiral') as any).ok).toBe(false)
      game.state.monarchSeatId = 1
      const allowed: any = declareBlocker(game.seats, game.state, 2, 'giant', 'admiral')
      expect(allowed.ok, allowed.error).toBe(true)
    })
  })
})

describe("c18c-authored-creature-triggers-2", () => {
  const table = __imp_table_1
  // C18C: second file of the last group of authored creatures with a triggered ability, played through the rules engine.
  const NAMES = ['Ezuri, Stalker of Spheres', 'Cloudchaser Kestrel', 'Spring Splasher', 'Jace\'s Projection', 'Gideon\'s Company',
    'Rust Scarab', 'Jace Beleren', 'Gideon Jura', 'Grizzly Bears', 'Hill Giant', 'Sol Ring', 'Pacifism', 'Island', 'Forest', 'Plains']
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
  })

  // Resolve the stack, answering each pending choice with `answers` in order (a value, or the first option).
  function drain(game: any, answers: string[] = []) {
    const queue = [...answers]
    for (let guard = 0; guard < 30 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
      const choice = game.state.pendingKeywordChoice
      if (choice) {
        const options = choice.decision?.options ?? choice.options ?? []
        const wanted = queue.shift()
        const answered = game.answer(choice.chooserSeatId, wanted?.includes(',') ? { values: wanted.split(',') } : { value: wanted ?? options[0]?.value ?? options[0]?.id ?? 'yes' })
        if (answered.events?.length) game.trigger(answered.events)
      } else game.resolve()
    }
  }


  const power = (game: any, card: any) => game.view(card).power
  const counters = (card: any, type: string) => getCounterAmount(card, type)

  describe('C18C triggers and activations', () => {
    it('Ezuri may pay {3} to proliferate twice, and draws for each proliferate', () => {
      const game = table(cards)
      game.put(1, 'Ezuri, Stalker of Spheres', 'ezuri')
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      bears.counters = { '+1/+1': 1 }
      game.trigger([{ type: 'permanent-entered', cardId: 'ezuri', seatId: 1 }])
      drain(game, ['decline'])
      expect(counters(bears, '+1/+1')).toBe(1)
      expect(game.seats[0].handCards.length).toBe(0)
      game.trigger([{ type: 'permanent-entered', cardId: 'ezuri', seatId: 1 }])
      drain(game, ['pay', 'bears', 'bears'])
      expect(counters(bears, '+1/+1')).toBe(3)
      expect(game.seats[0].handCards.length).toBe(2)
      expect(game.seats[0].manaCounters.colorless).toBeLessThan(9)
    })

    it('Cloudchaser Kestrel destroys a target enchantment and turns a target permanent white', () => {
      const game = table(cards)
      game.put(1, 'Cloudchaser Kestrel', 'kestrel')
      const bears = game.put(2, 'Grizzly Bears', 'bears')
      game.put(2, 'Pacifism', 'pacifism')
      game.trigger([{ type: 'permanent-entered', cardId: 'kestrel', seatId: 1 }])
      const offered = (game.state.pendingKeywordChoice?.decision?.options ?? []).map((option: any) => option.id ?? option.value)
      expect(offered).toEqual(['pacifism'])
      drain(game)
      expect(game.onBattlefield(2, 'pacifism')).toBeUndefined()
      const activated = game.activate('kestrel', { index: 0, targetCardId: 'bears' })
      expect(activated.ok, activated.error).toBe(true)
      drain(game)
      expect(game.view(bears).colors).toEqual(['W'])
    })

    it('Spring Splasher shrinks a creature the defending player controls, not one of yours', () => {
      const game = table(cards)
      game.put(1, 'Spring Splasher', 'splasher')
      const mine = game.put(1, 'Hill Giant', 'mine')
      const theirs = game.put(2, 'Hill Giant', 'theirs')
      game.trigger([{ type: 'creature-attacks', cardId: 'splasher', seatId: 1, defenderSeatId: 2 }])
      const offered = (game.state.pendingKeywordChoice?.decision?.options ?? []).map((option: any) => option.id ?? option.value)
      expect(offered).toEqual(['theirs'])
      drain(game)
      expect(power(game, theirs)).toBe(Number(cards.get('Hill Giant').power) - 3)
      expect(power(game, mine)).toBe(Number(cards.get('Hill Giant').power))
    })

    it('Rust Scarab may destroy an artifact or enchantment the defending player controls', () => {
      const game = table(cards)
      game.put(1, 'Rust Scarab', 'scarab')
      game.put(1, 'Sol Ring', 'my-ring')
      game.put(2, 'Sol Ring', 'ring'); game.put(2, 'Pacifism', 'pacifism'); game.put(2, 'Grizzly Bears', 'bears')
      game.state.blockers = [{ cardId: 'bears', attackerId: 'scarab' }]
      game.trigger([{ type: 'creature-becomes-blocked', cardId: 'scarab', seatId: 1, defenderSeatId: 2, targetSeatId: 2,
        blockerCount: 1, blockerCardIds: ['bears'] }])
      const offered = (game.state.pendingKeywordChoice?.decision?.options ?? []).map((option: any) => option.id ?? option.value).sort()
      expect(offered).toEqual(['pacifism', 'ring'])
      drain(game, ['ring', 'no'])
      expect(game.onBattlefield(2, 'ring')).toBeTruthy()
      game.trigger([{ type: 'creature-becomes-blocked', cardId: 'scarab', seatId: 1, defenderSeatId: 2, targetSeatId: 2,
        blockerCount: 1, blockerCardIds: ['bears'] }])
      drain(game, ['ring', 'yes'])
      expect(game.onBattlefield(2, 'ring')).toBeUndefined()
      expect(game.onBattlefield(1, 'my-ring')).toBeTruthy()
    })

    it('Jace\'s Projection grows when you draw and adds a loyalty counter to a Jace only', () => {
      const game = table(cards)
      const projection = game.put(1, 'Jace\'s Projection', 'projection')
      const jace = game.put(1, 'Jace Beleren', 'jace'); jace.numberCounter = 3
      const gideon = game.put(1, 'Gideon Jura', 'gideon'); gideon.numberCounter = 6
      game.trigger([{ type: 'card-drawn', seatId: 2 }])
      expect(game.state.stack.length).toBe(0)
      game.trigger([{ type: 'card-drawn', seatId: 1 }])
      drain(game)
      expect(counters(projection, '+1/+1')).toBe(1)
      const activated = game.activate('projection', { index: 0, targetCardId: 'jace' })
      expect(activated.ok, activated.error).toBe(true)
      drain(game)
      expect(counters(jace, 'loyalty')).toBe(4)
      expect(counters(gideon, 'loyalty')).toBe(6)
      expect(game.activate('projection', { index: 0, targetCardId: 'gideon' }).ok).toBe(false)
    })

    it('Gideon\'s Company gets two counters when you gain life and adds a loyalty counter to a Gideon only', () => {
      const game = table(cards)
      const company = game.put(1, 'Gideon\'s Company', 'company')
      const jace = game.put(1, 'Jace Beleren', 'jace'); jace.numberCounter = 3
      const gideon = game.put(1, 'Gideon Jura', 'gideon'); gideon.numberCounter = 6
      game.trigger([{ type: 'life-changed', seatId: 2, delta: 2 }])
      expect(game.state.stack.length).toBe(0)
      game.trigger([{ type: 'life-changed', seatId: 1, delta: 2 }])
      drain(game)
      expect(counters(company, '+1/+1')).toBe(2)
      const activated = game.activate('company', { index: 0, targetCardId: 'gideon' })
      expect(activated.ok, activated.error).toBe(true)
      drain(game)
      expect(counters(gideon, 'loyalty')).toBe(7)
      expect(counters(jace, 'loyalty')).toBe(3)
      expect(game.activate('company', { index: 0, targetCardId: 'jace' }).ok).toBe(false)
    })
  })
})

describe("c18c-authored-creature-triggers", () => {
  const table = __imp_table_1
  // C18C: third group of authored creatures with a triggered ability, played through the rules engine.
  const NAMES = ['Phyrexian Negator', 'Darien, King of Kjeldor', 'Haunted Angel', 'Emissary of Despair', 'Emissary of Hope',
    'Honorable Scout', 'Kithkin Zealot', 'Sylvan Hierophant', 'Enslaved Horror', 'Dark Matter Manipulator', 'Grizzly Bears',
    'Hill Giant', 'Sol Ring', 'Bonesplitter', 'Island', 'Forest', 'Mountain', 'Plains', 'Swamp']
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
  })

  // Resolve the stack, answering each pending choice with `answers` in order (a value, or the first option).
  function drain(game: any, answers: string[] = []) {
    const queue = [...answers]
    for (let guard = 0; guard < 30 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
      const choice = game.state.pendingKeywordChoice
      if (choice) {
        const options = choice.decision?.options ?? choice.options ?? []
        const wanted = queue.shift()
        game.answer(choice.chooserSeatId, wanted?.includes(',') ? { values: wanted.split(',') } : { value: wanted ?? options[0]?.value ?? options[0]?.id ?? 'yes' })
      } else game.resolve()
    }
  }


  const power = (game: any, card: any) => game.view(card).power
  const damage = (extra: Record<string, unknown>) => ({ type: 'damage-dealt', ...extra })

  describe('C18C damage and death triggers', () => {
    it('Phyrexian Negator sacrifices as many permanents as the damage it is dealt', () => {
      const game = table(cards)
      game.put(1, 'Phyrexian Negator', 'negator')
      for (const id of ['a', 'b', 'c']) game.put(1, 'Island', id)
      game.trigger([damage({ sourceCardId: 'src', targetCardId: 'negator', amount: 2, seatId: 2 })])
      drain(game, ['a,b'])
      expect(game.onBattlefield(1, 'a')).toBeUndefined()
      expect(game.onBattlefield(1, 'b')).toBeUndefined()
      expect(game.onBattlefield(1, 'c')).toBeTruthy()
      expect(game.onBattlefield(1, 'negator')).toBeTruthy()
      // Damage to another creature does nothing.
      game.put(1, 'Grizzly Bears', 'bears')
      game.trigger([damage({ sourceCardId: 'src', targetCardId: 'bears', amount: 2, seatId: 2 })])
      expect(game.state.stack.length).toBe(0)
    })

    it('Darien may create that many Soldier tokens when you are dealt damage, not an opponent', () => {
      const game = table(cards)
      game.put(1, 'Darien, King of Kjeldor', 'darien')
      game.trigger([damage({ sourceCardId: 'src', targetSeatId: 2, amount: 3, seatId: 1 })])
      expect(game.state.stack.length).toBe(0)
      game.trigger([damage({ sourceCardId: 'src', targetSeatId: 1, amount: 3, seatId: 2 })])
      drain(game, ['no'])
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Soldier').length).toBe(0)
      game.trigger([damage({ sourceCardId: 'src', targetSeatId: 1, amount: 3, seatId: 2 })])
      drain(game, ['yes'])
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Soldier').length).toBe(3)
    })

    it('Haunted Angel exiles itself and gives each other player a 3/3 flying Angel', () => {
      const game = table(cards)
      game.put(1, 'Haunted Angel', 'angel', 'graveyardCards')
      game.trigger([{ type: 'creature-died', cardId: 'angel', seatId: 1, typeLine: 'Creature' }])
      drain(game)
      expect(game.ids(game.seats[0].exileCards)).toEqual(['angel'])
      expect(game.seats[0].battlefieldCards.length).toBe(0)
      const tokens = game.seats[1].battlefieldCards.filter((card: any) => card.name === 'Angel')
      expect(tokens.length).toBe(1)
      expect([power(game, tokens[0]), game.view(tokens[0]).toughness, game.view(tokens[0]).keywords]).toEqual([3, 3, ['Flying']])
    })

    it('Sylvan Hierophant exiles itself and returns another creature card to your hand', () => {
      const game = table(cards)
      game.put(1, 'Sylvan Hierophant', 'hierophant', 'graveyardCards')
      game.put(1, 'Grizzly Bears', 'bears', 'graveyardCards')
      game.put(1, 'Island', 'island', 'graveyardCards')
      game.trigger([{ type: 'creature-died', cardId: 'hierophant', seatId: 1, typeLine: 'Creature' }])
      const offered = (game.state.pendingKeywordChoice?.decision?.options ?? []).map((option: any) => option.id ?? option.value)
      expect(offered).toEqual(['bears'])
      drain(game)
      expect(game.ids(game.seats[0].handCards)).toEqual(['bears'])
      expect(game.ids(game.seats[0].exileCards)).toEqual(['hierophant'])
      expect(game.ids(game.seats[0].graveyardCards)).toEqual(['island'])
    })
  })

  describe('C18C combat damage triggers', () => {
    const hit = (game: any, id: string) => game.trigger([damage({ sourceCardId: id, targetSeatId: 2, amount: 2, combatDamage: true, seatId: 1 })])

    it('Emissary of Despair makes the damaged player lose 1 life for each artifact they control', () => {
      const game = table(cards)
      game.put(1, 'Emissary of Despair', 'em')
      game.put(1, 'Sol Ring', 'mine')
      game.put(2, 'Sol Ring', 'ring'); game.put(2, 'Bonesplitter', 'splitter'); game.put(2, 'Grizzly Bears', 'bears')
      hit(game, 'em')
      drain(game)
      expect(game.seats[1].lifeTotal).toBe(18)
      expect(game.seats[0].lifeTotal).toBe(20)
    })

    it('Emissary of Hope gains you 1 life for each artifact the damaged player controls', () => {
      const game = table(cards)
      game.put(1, 'Emissary of Hope', 'em')
      game.put(1, 'Sol Ring', 'mine')
      game.put(2, 'Sol Ring', 'ring'); game.put(2, 'Bonesplitter', 'splitter'); game.put(2, 'Grizzly Bears', 'bears')
      hit(game, 'em')
      drain(game)
      expect(game.seats[0].lifeTotal).toBe(22)
      expect(game.seats[1].lifeTotal).toBe(20)
    })
  })

  describe('C18C enter triggers', () => {
    it('Honorable Scout gains 2 life for each black and/or red creature the target opponent controls', () => {
      const game = table(cards)
      game.put(1, 'Honorable Scout', 'scout')
      game.put(1, 'Hill Giant', 'mine')
      game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Phyrexian Negator', 'negator'); game.put(2, 'Grizzly Bears', 'bears')
      game.put(2, 'Sol Ring', 'ring')
      game.trigger([{ type: 'permanent-entered', cardId: 'scout', seatId: 1 }])
      drain(game, ['2'])
      expect(game.seats[0].lifeTotal).toBe(24)
    })

    it('Kithkin Zealot gains 1 life for each black and/or red permanent the target opponent controls', () => {
      const game = table(cards)
      game.put(1, 'Kithkin Zealot', 'zealot')
      game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Phyrexian Negator', 'negator'); game.put(2, 'Grizzly Bears', 'bears')
      game.put(2, 'Sol Ring', 'ring')
      game.trigger([{ type: 'permanent-entered', cardId: 'zealot', seatId: 1 }])
      drain(game, ['2'])
      expect(game.seats[0].lifeTotal).toBe(22)
    })

    it('Enslaved Horror lets each other player return a creature card from their graveyard, under their control', () => {
      const game = table(cards)
      game.put(1, 'Enslaved Horror', 'horror')
      game.put(1, 'Hill Giant', 'mine-dead', 'graveyardCards')
      game.put(2, 'Hill Giant', 'dead-giant', 'graveyardCards')
      game.put(2, 'Island', 'dead-land', 'graveyardCards')
      game.trigger([{ type: 'permanent-entered', cardId: 'horror', seatId: 1 }])
      drain(game, ['decline'])
      expect(game.onBattlefield(2, 'dead-giant')).toBeUndefined()
      game.trigger([{ type: 'permanent-entered', cardId: 'horror', seatId: 1 }])
      drain(game, ['dead-giant'])
      expect(game.onBattlefield(2, 'dead-giant')).toBeTruthy()
      expect(game.ids(game.seats[0].graveyardCards)).toEqual(['mine-dead'])
      expect(game.ids(game.seats[1].graveyardCards)).toEqual(['dead-land'])
    })

    it('Dark Matter Manipulator mills three and gets +2/+0 for every seven cards in your graveyard', () => {
      const game = table(cards)
      const manipulator = game.put(1, 'Dark Matter Manipulator', 'dmm')
      const base = power(game, manipulator)
      game.trigger([{ type: 'permanent-entered', cardId: 'dmm', seatId: 1 }])
      drain(game)
      expect(game.seats[0].graveyardCards.length).toBe(3)
      expect(power(game, manipulator)).toBe(base)
      for (let index = 0; index < 4; index += 1) game.put(1, 'Island', `pad-${index}`, 'graveyardCards')
      expect(power(game, manipulator)).toBe(base + 2)
      for (let index = 4; index < 11; index += 1) game.put(1, 'Island', `pad-${index}`, 'graveyardCards')
      expect(game.seats[0].graveyardCards.length).toBe(14)
      expect(power(game, manipulator)).toBe(base + 4)
    })
  })
})

describe("c19a-authored-creature-abilities", () => {
  const makeTable = __imp_table_1
  // C19A: authored creatures with mana and tap abilities.
  let cards: Map<string, any>
  const NAMES = ['Knotvine Mystic', 'Catalyst Elemental', 'Morgue Toad', "Crosis's Attendant", "Rith's Attendant", 'Skirk Prospector',
    'Seton, Krosan Protector', 'Heritage Druid', 'Elvish Spirit Guide', 'Simian Spirit Guide', 'Supportive Parents', 'Citanul Stalwart', 'Gene Pollinator',
    'Goblin Clearcutter', 'Orcish Lumberjack', 'Elves of Deep Shadow', 'Forest', 'Sol Ring', 'Black Tom Cassidy', 'Avid Reclaimer', 'Magus of the Library', 'Nissa Revane', 'Grizzly Bears', 'Llanowar Elves', 'Island', 'Mountain']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => makeTable(cards)
  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const run = (game: any, id: string, options: any = {}) => {
    const activated = game.activate(id, options)
    if (activated.ok && game.state.stack.length) game.resolve()
    return activated
  }
  const dry = (game: any, colorless = 0) => { game.seats[0].manaCounters = { ...none, colorless } }

  describe('C19A mana abilities that sacrifice the creature', () => {
    it.each([['Catalyst Elemental', { red: 2 }, 0], ['Morgue Toad', { blue: 1, red: 1 }, 0],
      ["Crosis's Attendant", { blue: 1, black: 1, red: 1 }, 1], ["Rith's Attendant", { red: 1, green: 1, white: 1 }, 1]])('%s sacrifices itself for its mana', (name, produced, generic) => {
      const game = table()
      game.put(1, name, 'src')
      dry(game, generic)
      expect(run(game, 'src').ok).toBe(true)
      expect(game.seats[0].manaCounters).toMatchObject({ ...none, ...produced })
      expect(game.onBattlefield(1, 'src')).toBeUndefined()
      expect(game.ids(game.seats[0].graveyardCards)).toContain('src')
    })

    it("Crosis's Attendant can't be activated without {1}", () => {
      const game = table()
      game.put(1, "Crosis's Attendant", 'src')
      dry(game)
      expect(run(game, 'src').ok).toBe(false)
      expect(game.onBattlefield(1, 'src')).toBeDefined()
    })
  })

  describe('Knotvine Mystic', () => {
    it('pays {1} and taps for {R}{G}{W}', () => {
      const game = table()
      game.put(1, 'Knotvine Mystic', 'src')
      dry(game, 1)
      expect(run(game, 'src').ok).toBe(true)
      expect(game.seats[0].manaCounters).toMatchObject({ ...none, red: 1, green: 1, white: 1 })
      expect(game.onBattlefield(1, 'src').rotation).not.toBe(0)
      dry(game, 0)
      game.onBattlefield(1, 'src').rotation = 0
      expect(run(game, 'src').ok).toBe(false)
    })
  })

  describe('Skirk Prospector', () => {
    it('sacrifices a Goblin for {R}', () => {
      const game = table()
      game.put(1, 'Skirk Prospector', 'src')
      dry(game)
      const activated = run(game, 'src', { costPayments: [{ cardIds: ['src'] }] })
      expect(activated.ok, activated.error).toBe(true)
      expect(game.seats[0].manaCounters).toMatchObject({ ...none, red: 1 })
      expect(game.onBattlefield(1, 'src')).toBeUndefined()
    })
    it('cannot sacrifice a non-Goblin', () => {
      const game = table()
      game.put(1, 'Skirk Prospector', 'src')
      game.put(1, 'Grizzly Bears', 'bears')
      dry(game)
      expect(run(game, 'src', { costPayments: [{ cardIds: ['bears'] }] }).ok).toBe(false)
      expect(game.onBattlefield(1, 'bears')).toBeDefined()
    })
  })

  describe('Tapping Druids and Elves for mana', () => {
    it('Seton taps an untapped Druid you control for {G}', () => {
      const game = table()
      game.put(1, 'Seton, Krosan Protector', 'seton')
      dry(game)
      const activated = run(game, 'seton', { costPayments: [{ cardIds: ['seton'] }] })
      expect(activated.ok, activated.error).toBe(true)
      expect(game.seats[0].manaCounters).toMatchObject({ ...none, green: 1 })
      expect(game.onBattlefield(1, 'seton').rotation).not.toBe(0)
      // Tapped: it can't pay again.
      expect(run(game, 'seton', { costPayments: [{ cardIds: ['seton'] }] }).ok).toBe(false)
    })
    it('Heritage Druid needs three untapped Elves', () => {
      const game = table()
      game.put(1, 'Heritage Druid', 'druid')
      game.put(1, 'Llanowar Elves', 'e1')
      dry(game)
      expect(run(game, 'druid', { costPayments: [{ cardIds: ['druid', 'e1'] }] }).ok).toBe(false)
      game.put(1, 'Llanowar Elves', 'e2')
      const activated = run(game, 'druid', { costPayments: [{ cardIds: ['druid', 'e1', 'e2'] }] })
      expect(activated.ok, activated.error).toBe(true)
      expect(game.seats[0].manaCounters).toMatchObject({ ...none, green: 3 })
    })
  })

  describe('Spirit Guides', () => {
    it.each([['Elvish Spirit Guide', { green: 1 }], ['Simian Spirit Guide', { red: 1 }]])('%s exiles itself from your hand for mana', (name, produced) => {
      const game = table()
      game.put(1, name, 'guide', 'handCards')
      dry(game)
      const activated = run(game, 'guide', { costPayments: [{ cardIds: ['guide'] }] })
      expect(activated.ok, activated.error).toBe(true)
      expect(game.seats[0].manaCounters).toMatchObject({ ...none, ...produced })
      expect(game.ids(game.seats[0].handCards)).not.toContain('guide')
      expect(game.ids(game.seats[0].exileCards)).toContain('guide')
    })
    it("can't be activated from the battlefield", () => {
      const game = table()
      game.put(1, 'Elvish Spirit Guide', 'guide')
      dry(game)
      expect(run(game, 'guide', { costPayments: [{ cardIds: ['guide'] }] }).ok).toBe(false)
    })
  })

  describe('Any-color mana from tapped permanents', () => {
    it('Supportive Parents taps two creatures for one mana of a chosen color', () => {
      const game = table()
      game.put(1, 'Supportive Parents', 'parents')
      game.put(1, 'Grizzly Bears', 'bears')
      dry(game)
      expect(run(game, 'parents', { color: 'blue', costPayments: [{ cardIds: ['bears'] }] }).ok).toBe(false)
      const activated = run(game, 'parents', { color: 'blue', costPayments: [{ cardIds: ['parents', 'bears'] }] })
      expect(activated.ok, activated.error).toBe(true)
      expect(game.seats[0].manaCounters).toMatchObject({ ...none, blue: 1 })
      expect(game.onBattlefield(1, 'bears').rotation).not.toBe(0)
    })
    it.each(['Citanul Stalwart', 'Gene Pollinator'])('%s taps itself and another permanent for one mana of a chosen color', (name) => {
      const game = table()
      game.put(1, name, 'src')
      game.put(1, 'Sol Ring', 'ring')
      dry(game)
      const activated = run(game, 'src', { color: 'red', costPayments: [{ cardIds: ['ring'] }] })
      expect(activated.ok, activated.error).toBe(true)
      expect(game.seats[0].manaCounters).toMatchObject({ ...none, red: 1 })
      expect(game.onBattlefield(1, 'src').rotation).not.toBe(0)
      expect(game.onBattlefield(1, 'ring').rotation).not.toBe(0)
    })
    it('Citanul Stalwart cannot tap a land for its additional cost', () => {
      const game = table()
      game.put(1, 'Citanul Stalwart', 'src')
      game.put(1, 'Forest', 'forest')
      dry(game)
      expect(run(game, 'src', { color: 'red', costPayments: [{ cardIds: ['forest'] }] }).ok).toBe(false)
    })
  })

  describe('Sacrificing a Forest for three mana', () => {
    it.each(['Goblin Clearcutter', 'Orcish Lumberjack'])('%s adds three mana in any combination of {R} and {G}', (name) => {
      const game = table()
      game.put(1, name, 'src')
      game.put(1, 'Forest', 'forest')
      dry(game)
      const activated = run(game, 'src', { colors: ['red', 'green', 'green'], costPayments: [{ cardIds: ['forest'] }] })
      expect(activated.ok, activated.error).toBe(true)
      expect(game.seats[0].manaCounters).toMatchObject({ ...none, red: 1, green: 2 })
      expect(game.onBattlefield(1, 'forest')).toBeUndefined()
    })
    it('needs a Forest and only red or green', () => {
      const game = table()
      game.put(1, 'Orcish Lumberjack', 'src')
      game.put(1, 'Island', 'island')
      dry(game)
      expect(run(game, 'src', { colors: ['red', 'green', 'green'], costPayments: [{ cardIds: ['island'] }] }).ok).toBe(false)
      game.put(1, 'Forest', 'forest')
      expect(run(game, 'src', { colors: ['red', 'blue', 'green'], costPayments: [{ cardIds: ['forest'] }] }).ok).toBe(false)
    })
  })

  describe('Elves of Deep Shadow', () => {
    it('adds {B} and deals 1 damage to you', () => {
      const game = table()
      game.put(1, 'Elves of Deep Shadow', 'elves')
      dry(game)
      const activated = run(game, 'elves')
      expect(activated.ok, activated.error).toBe(true)
      expect(game.seats[0].manaCounters).toMatchObject({ ...none, black: 1 })
      expect(game.seats[0].lifeTotal).toBe(19)
      expect(game.seats[1].lifeTotal).toBe(20)
      expect(run(game, 'elves').ok).toBe(false)
    })
  })

  describe('Mana abilities that gain life when a condition holds', () => {
    it('Black Tom Cassidy gains 1 life only with another Mutant', () => {
      const game = table()
      game.put(1, 'Black Tom Cassidy', 'tom')
      dry(game)
      expect(run(game, 'tom').ok).toBe(true)
      expect(game.seats[0].manaCounters).toMatchObject({ ...none, green: 1 })
      expect(game.seats[0].lifeTotal).toBe(20)
      game.onBattlefield(1, 'tom').rotation = 0
      game.put(1, 'Black Tom Cassidy', 'tom-2')
      expect(run(game, 'tom').ok).toBe(true)
      expect(game.seats[0].lifeTotal).toBe(21)
    })
    it('Avid Reclaimer adds {G} or {U} and gains 2 life with a Nissa planeswalker', () => {
      const game = table()
      game.put(1, 'Avid Reclaimer', 'rec')
      dry(game)
      expect(run(game, 'rec', { color: 'blue' }).ok).toBe(true)
      expect(game.seats[0].manaCounters).toMatchObject({ ...none, blue: 1 })
      expect(game.seats[0].lifeTotal).toBe(20)
      game.onBattlefield(1, 'rec').rotation = 0
      game.put(1, 'Nissa Revane', 'nissa')
      expect(run(game, 'rec', { color: 'green' }).ok).toBe(true)
      expect(game.seats[0].lifeTotal).toBe(22)
      game.onBattlefield(1, 'rec').rotation = 0
      expect(run(game, 'rec', { color: 'red' }).ok).toBe(false)
    })
  })

  describe('Magus of the Library', () => {
    it('draws only with exactly seven cards in hand and still taps for {C}', () => {
      const game = table()
      game.put(1, 'Magus of the Library', 'magus')
      dry(game)
      expect(run(game, 'magus', { index: 0 }).ok).toBe(true)
      expect(game.seats[0].manaCounters).toMatchObject({ ...none, colorless: 1 })
      game.onBattlefield(1, 'magus').rotation = 0
      for (let n = 0; n < 6; n += 1) game.put(1, 'Island', `h${n}`, 'handCards')
      expect(run(game, 'magus', { index: 1 }).ok).toBe(false)
      game.put(1, 'Island', 'h6', 'handCards')
      const handBefore = game.seats[0].handCards.length
      expect(run(game, 'magus', { index: 1 }).ok).toBe(true)
      expect(game.seats[0].handCards.length).toBe(handBefore + 1)
      game.onBattlefield(1, 'magus').rotation = 0
      expect(run(game, 'magus', { index: 1 }).ok).toBe(false)
    })
  })
})
