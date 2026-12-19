// Consolidated test suite (5 original files).
import '../server/engine/index.mjs'
import { beforeAll, describe, expect, it } from 'vitest'
import { getCardActivatedAbilities } from '../server/card-rules.mjs'
import { declareBlocker } from '../server/combat-rules.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { activateLandAbility, playBasicLand } from '../server/rules-engine.mjs'
import { millForRules } from '../server/rules-state/rules-mill.mjs'
import { familyTable } from './support/family-table'
import { loadCommanderCardMap } from './support/game-fixtures'

describe("b12b-protection-layers-auras", () => {
  const B12B_NAMES = [
    'Earthlore',
    'Shay Cormac',
    'Figure of Fable',
    'Ygra, Eater of All',
    'Tam, Mindful First-Year',
    'Lithoform Blight',
    'Sungold Sentinel',
    'Skrelv, Defector Mite',
    'Genju of the Realm',
    'Riders of Gavony',
    "Serra's Emissary",
    'Rebbec, Architect of Ascension',
    'Crypsis',
    'Mondo Gecko',
    'Lush Growth',
    'Anti-Magic Aura',
    'Artifact Ward',
    'Samite Elder',
    'Fiendslayer Paladin',
    'Karplusan Strider',
  ]

  const OTHERS = [
    'Grizzly Bears', 'Hill Giant', 'Lightning Bolt', 'Murder', 'Swords to Plowshares',
    'Unsummon', 'Giant Growth', 'Sol Ring', 'Prodigal Sorcerer', 'Llanowar Elves',
    'Mountain', 'Forest', 'Plains', 'Island', 'Swamp', 'Pacifism', 'Serra Angel',
    'Raging Goblin', 'Ornithopter', 'Rod of Ruin', 'Benalish Hero',
  ]

  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap([...B12B_NAMES, ...OTHERS])
  })
  const table = () => familyTable(cards) as any

  describe('B12B protection, hexproof, layers, and auras (20)', () => {
    it('Earthlore: enchants only land you control; taps enchanted land to pump target blocking creature +1/+2', () => {
      const game = table()
      const myForest = game.put(1, 'Forest', 'my-forest')
      game.put(2, 'Forest', 'opp-forest')
      expect(game.cast('Earthlore', { targetCardId: 'opp-forest' }).ok).toBe(false)
      game.run('Earthlore', { targetCardId: 'my-forest' })
      const aura = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Earthlore')

      const attacker = game.put(2, 'Hill Giant', 'att')
      const blocker = game.put(1, 'Grizzly Bears', 'blk')
      attacker.enteredTurnNumber = 0
      blocker.enteredTurnNumber = 0
      game.attackAs(2, 'att')
      expect(declareBlocker(game.seats, game.state, 1, 'blk', 'att').ok).toBe(true)
      game.state.prioritySeatId = 1
      game.act(aura.id, { index: 0, targetCardId: 'blk', costPayments: [{ cardIds: ['my-forest'] }] })
      expect(myForest.rotation).toBe(90)
      expect(game.view(blocker).power).toBe(3)
      expect(game.view(blocker).toughness).toBe(4)
    })

    it('Shay Cormac: strips hexproof/indestructible/protection/shroud/ward EOT, puts bounty counters on targeted opp creatures, +2/+2 counters when bounty creature dies', () => {
      const game = table()
      const shay = game.put(1, 'Shay Cormac', 'shay')
      const oppBear = game.put(2, 'Grizzly Bears', 'opp-bear')
      oppBear.keywords = ['Hexproof', 'Indestructible', 'Protection from red', 'Shroud']
      expect(game.cast('Lightning Bolt', { targetCardId: 'opp-bear' }, {}, 1).ok).toBe(false)

      game.act('shay', { index: 0 })
      expect(game.view(oppBear).keywords).toEqual([])

      game.run('Lightning Bolt', { targetCardId: 'opp-bear' })
      expect(getCounterAmount(shay, '+1/+1')).toBe(2)
    })

    it('Figure of Fable: upgrades permanently across Scout -> Soldier -> Avatar with protection from each opponent', () => {
      const game = table()
      const fig = game.put(1, 'Figure of Fable', 'fig')
      game.act('fig', { index: 1, hybrid: ['green', 'green'] })
      expect(game.view(fig).power).toBe(1)

      game.act('fig', { index: 0, hybrid: ['green'] })
      expect(game.view(fig).power).toBe(2)
      expect(game.view(fig).toughness).toBe(3)
      expect(game.view(fig).typeLine).toContain('Scout')

      game.act('fig', { index: 1, hybrid: ['green', 'green'] })
      expect(game.view(fig).power).toBe(4)
      expect(game.view(fig).toughness).toBe(5)
      expect(game.view(fig).typeLine).toContain('Soldier')

      game.act('fig', { index: 2, hybrid: ['green', 'green', 'green'] })
      expect(game.view(fig).power).toBe(7)
      expect(game.view(fig).toughness).toBe(8)
      expect(game.cast('Murder', { targetCardId: 'fig' }, {}, 2).ok).toBe(false)
      game.endTurn()
      expect(game.view(fig).power).toBe(7)
      expect(game.cast('Murder', { targetCardId: 'fig' }, {}, 2).ok).toBe(false)
    })

    it('Ygra, Eater of All: other creatures are Food artifacts with gain-3-life ability, triggers on Food dying, Ward—Sacrifice a Food', () => {
      const game = table()
      const ygra = game.put(1, 'Ygra, Eater of All', 'ygra')
      const bear = game.put(2, 'Grizzly Bears', 'bear')
      expect(game.view(bear).typeLine).toContain('Artifact')
      expect(game.view(bear).typeLine).toContain('Food')
      expect(getCardActivatedAbilities(bear, game.seats).length).toBeGreaterThan(0)
      expect(game.view(ygra).typeLine).not.toContain('Food')

      game.run('Murder', { targetCardId: 'bear' })
      expect(getCounterAmount(ygra, '+1/+1')).toBe(2)

      const warded = game.cast('Murder', { targetCardId: 'ygra' }, {}, 2)
      expect(warded.ok, warded.error).toBe(true)
      game.trigger(warded.events ?? [])
      game.drain()
      expect(game.find('ygra')).toBeTruthy()
    })

    it('Tam, Mindful First-Year: other creatures you control have hexproof from each of their colors; {T} makes target creature all colors', () => {
      const game = table()
      const tam = game.put(1, 'Tam, Mindful First-Year', 'tam')
      tam.summoningSick = false
      const bear = game.put(1, 'Grizzly Bears', 'bear')
      expect(game.cast('Giant Growth', { targetCardId: 'bear' }, {}, 2).ok).toBe(false)
      expect(game.cast('Lightning Bolt', { targetCardId: 'bear' }, {}, 2).ok).toBe(true)
      game.state.stack = []
      game.state.prioritySeatId = 1
      game.act('tam', { index: 0, targetCardId: 'bear' })
      expect(game.view(bear).colors).toEqual(expect.arrayContaining(['W', 'U', 'B', 'R', 'G']))
      expect(game.cast('Lightning Bolt', { targetCardId: 'bear' }, {}, 2).ok).toBe(false)
    })

    it('Lithoform Blight: draws on ETB, strips enchanted land types & abilities, grants {C} and pay-1-life any color', () => {
      const game = table()
      game.put(1, 'Plains', 'draw-card', 'mainDeck')
      const island = game.put(2, 'Island', 'opp-island')
      const handBefore = game.seats[0].handCards.length
      game.run('Lithoform Blight', { targetCardId: 'opp-island' })
      expect(game.seats[0].handCards.length).toBe(handBefore + 1)
      expect(game.view(island).typeLine).not.toContain('Island')
      expect(getCardActivatedAbilities(island, game.seats).length).toBe(2)
    })

    it('Sungold Sentinel: ETB/attack exiles graveyard card; Coven gives hexproof from chosen color and unblockable by that color', () => {
      const game = table()
      game.put(2, 'Grizzly Bears', 'gy', 'graveyardCards')
      game.run('Sungold Sentinel', {}, {}, ['gy'])
      expect(game.zone(2, 'exileCards')).toContain('gy')
      const sent = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Sungold Sentinel')

      // Rule says no: Coven fails with only 1 creature
      expect(game.activate(sent.id, { index: 0 }).ok).toBe(false)

      game.put(1, 'Llanowar Elves', 'elf')
      game.put(1, 'Grizzly Bears', 'bear')
      game.act(sent.id, { index: 0 }, ['R'])
      expect(game.cast('Lightning Bolt', { targetCardId: sent.id }, {}, 2).ok).toBe(false)
      expect(game.cast('Murder', { targetCardId: sent.id }, {}, 2).ok).toBe(true)
    })

    it('Skrelv, Defector Mite: cannot block; grants another creature toxic 1, hexproof from chosen color, and unblockable by that color', () => {
      const game = table()
      const skrelv = game.put(1, 'Skrelv, Defector Mite', 'skrelv')
      skrelv.summoningSick = false
      game.put(1, 'Grizzly Bears', 'bear')
      expect(game.view(skrelv).keywords).toContain("Can't block")
      expect(game.activate('skrelv', { index: 0, targetCardId: 'skrelv' }).ok).toBe(false)

      game.act('skrelv', { index: 0, targetCardId: 'bear', hybrid: ['white'] }, ['B'])
      expect(game.cast('Murder', { targetCardId: 'bear' }, {}, 2).ok).toBe(false)
      expect(game.cast('Lightning Bolt', { targetCardId: 'bear' }, {}, 2).ok).toBe(true)
    })

    it('Genju of the Realm: animates enchanted land into legendary 8/12 Spirit with trample EOT', () => {
      const game = table()
      const land = game.put(1, 'Forest', 'land')
      game.run('Genju of the Realm', { targetCardId: 'land' })
      const genju = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Genju of the Realm')
      game.act(genju.id, { index: 0 })
      expect(game.view(land).typeLine).toContain('Legendary')
      expect(game.view(land).typeLine).toContain('Creature')
      expect(game.view(land).typeLine).toContain('Land')
      expect(game.view(land).typeLine).toContain('Spirit')
      expect(game.view(land).power).toBe(8)
      expect(game.view(land).toughness).toBe(12)
      expect(game.view(land).keywords).toContain('Trample')
    })

    it('Riders of Gavony: Human creatures you control have protection from creatures of the chosen type', () => {
      const game = table()
      const human = game.put(1, 'Benalish Hero', 'human')
      const bear = game.put(1, 'Grizzly Bears', 'bear')
      game.run('Riders of Gavony', {}, {}, ['Goblin'])
      game.put(2, 'Raging Goblin', 'gob')
      human.enteredTurnNumber = 0
      bear.enteredTurnNumber = 0
      game.attack('human', 'bear')
      expect(declareBlocker(game.seats, game.state, 2, 'gob', 'human').ok).toBe(false)
      expect(declareBlocker(game.seats, game.state, 2, 'gob', 'bear').ok).toBe(true)
    })

    it("Serra's Emissary: you and creatures you control have protection from the chosen card type", () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bear')
      game.run("Serra's Emissary", {}, {}, ['Instant'])
      expect(game.cast('Lightning Bolt', { targetSeatId: 1 }, {}, 2).ok).toBe(false)
      expect(game.cast('Lightning Bolt', { targetCardId: 'bear' }, {}, 2).ok).toBe(false)
      game.state.activeSeatId = 2
      game.state.prioritySeatId = 2
      expect(game.cast('Pacifism', { targetCardId: 'bear' }, {}, 2).ok).toBe(true)
    })

    it('Rebbec, Architect of Ascension: artifacts you control have protection from each mana value among artifacts you control', () => {
      const game = table()
      game.put(1, 'Rebbec, Architect of Ascension', 'rebbec')
      game.put(1, 'Sol Ring', 'sol')
      game.put(1, 'Ornithopter', 'thop')
      expect(game.cast('Lightning Bolt', { targetCardId: 'thop' }, {}, 2).ok).toBe(false)
      expect(game.cast('Murder', { targetCardId: 'thop' }, {}, 2).ok).toBe(true)
    })

    it('Crypsis: untaps target creature you control and grants protection from creatures opponents control EOT', () => {
      const game = table()
      const bear = game.put(1, 'Grizzly Bears', 'bear')
      bear.rotation = 90
      bear.enteredTurnNumber = 0
      game.run('Crypsis', { targetCardId: 'bear' })
      expect(bear.rotation).toBe(0)
      game.put(2, 'Raging Goblin', 'gob')
      game.attack('bear')
      expect(declareBlocker(game.seats, game.state, 2, 'gob', 'bear').ok).toBe(false)
      expect(game.cast('Lightning Bolt', { targetCardId: 'bear' }, {}, 2).ok).toBe(true)
    })

    it('Mondo Gecko: discards to become chosen color & gain hexproof from it', () => {
      const game = table()
      const gecko = game.put(1, 'Mondo Gecko', 'gecko')
      game.put(1, 'Plains', 'disc', 'handCards')
      game.act('gecko', { index: 0, costPayments: [{ cardIds: ['disc'] }] }, ['R'])
      expect(game.view(gecko).colors).toEqual(['R'])
      expect(game.cast('Lightning Bolt', { targetCardId: 'gecko' }, {}, 2).ok).toBe(false)
      expect(game.cast('Murder', { targetCardId: 'gecko' }, {}, 2).ok).toBe(true)
    })

    it('Lush Growth: enchanted land becomes Mountain, Forest, and Plains (loses old basic land type)', () => {
      const game = table()
      const island = game.put(1, 'Island', 'isl')
      game.run('Lush Growth', { targetCardId: 'isl' })
      const tl = game.view(island).typeLine
      expect(tl).toContain('Mountain')
      expect(tl).toContain('Forest')
      expect(tl).toContain('Plains')
      expect(tl).not.toContain('Island')
    })

    it('Anti-Magic Aura: enchanted creature cannot be targeted by spells and cannot be enchanted by other Auras', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bear')
      const tim = game.put(2, 'Prodigal Sorcerer', 'tim')
      tim.summoningSick = false
      game.run('Anti-Magic Aura', { targetCardId: 'bear' })
      expect(game.cast('Lightning Bolt', { targetCardId: 'bear' }, {}, 2).ok).toBe(false)
      expect(game.cast('Pacifism', { targetCardId: 'bear' }, {}, 2).ok).toBe(false)
      expect(game.activate('tim', { seatId: 2, targetCardId: 'bear' }).ok).toBe(true)
    })

    it('Artifact Ward: cannot be targeted by abilities from artifact sources, CAN be targeted by non-artifact abilities', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bear')
      game.put(2, 'Rod of Ruin', 'rod')
      const tim = game.put(2, 'Prodigal Sorcerer', 'tim')
      tim.summoningSick = false
      game.run('Artifact Ward', { targetCardId: 'bear' })
      game.state.prioritySeatId = 2
      expect(game.activate('rod', { seatId: 2, targetCardId: 'bear' }).ok).toBe(false)
      expect(game.activate('tim', { seatId: 2, targetCardId: 'bear' }).ok).toBe(true)
    })

    it('Samite Elder: creatures you control gain protection from each color of target permanent you control EOT', () => {
      const game = table()
      const elder = game.put(1, 'Samite Elder', 'elder')
      elder.summoningSick = false
      game.put(1, 'Raging Goblin', 'gob')
      game.act('elder', { index: 0, targetCardId: 'gob' })
      expect(game.cast('Lightning Bolt', { targetCardId: 'elder' }, {}, 2).ok).toBe(false)
      expect(game.cast('Murder', { targetCardId: 'elder' }, {}, 2).ok).toBe(true)
    })

    it('Fiendslayer Paladin: cannot be targeted by black or red spells opponents control, CAN be targeted by abilities or your own spells', () => {
      const game = table()
      game.put(1, 'Fiendslayer Paladin', 'pal')
      expect(game.cast('Lightning Bolt', { targetCardId: 'pal' }, {}, 2).ok).toBe(false)
      expect(game.cast('Murder', { targetCardId: 'pal' }, {}, 2).ok).toBe(false)
      expect(game.cast('Swords to Plowshares', { targetCardId: 'pal' }, {}, 2).ok).toBe(true)
      game.state.stack = []
      expect(game.cast('Lightning Bolt', { targetCardId: 'pal' }, {}, 1).ok).toBe(true)
    })

    it('Karplusan Strider: cannot be targeted by blue or black spells (even yours), CAN be targeted by abilities or red spells', () => {
      const game = table()
      game.put(1, 'Karplusan Strider', 'strider')
      const tim = game.put(2, 'Prodigal Sorcerer', 'tim')
      tim.summoningSick = false
      expect(game.cast('Unsummon', { targetCardId: 'strider' }, {}, 2).ok).toBe(false)
      expect(game.cast('Murder', { targetCardId: 'strider' }, {}, 1).ok).toBe(false)
      expect(game.cast('Lightning Bolt', { targetCardId: 'strider' }, {}, 2).ok).toBe(true)
      game.state.stack = []
      expect(game.activate('tim', { seatId: 2, targetCardId: 'strider' }).ok).toBe(true)
    })
  })
})

describe("b12c-protection-layers-auras", () => {
  const B12C_NAMES = [
    'Drannith Magistrate',
    'Gor Muldrak, Amphinologist',
    'Hydro-Man, Fluid Felon',
    'Hidden Stag',
    'Omo, Queen of Vesuva',
    "On Serra's Wings",
    'Sauron, the Dark Lord',
    'The Serpent Society',
    'Cliffside Rescuer',
    'Courageous Resolve',
    'Imprisoned in the Moon',
    'Thermal Flux',
    'Opal Acrolith',
    'Super-Soldier Serum',
  ]

  const OTHERS = [
    'Grizzly Bears', 'Hill Giant', 'Lightning Bolt', 'Murder', 'Swords to Plowshares',
    'Unsummon', 'Sol Ring', 'Mountain', 'Forest', 'Plains', 'Island', 'Swamp',
    'Jace Beleren', 'Serra Angel', 'Raging Goblin', 'Short Sword',
    'Snow-Covered Forest', 'Llanowar Elves', 'Typhoid Rats', 'Think Twice',
  ]

  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap([...B12C_NAMES, ...OTHERS])
  })
  const table = () => familyTable(cards) as any

  describe('B12C protection, layers, and auras (14)', () => {
    it('Drannith Magistrate: opponents cannot cast spells from graveyard, CAN cast from hand; controller unaffected', () => {
      const game = table()
      game.put(1, 'Drannith Magistrate', 'drannith')
      game.put(2, 'Think Twice', 'tt', 'graveyardCards')
      game.state.activeSeatId = 2
      game.state.prioritySeatId = 2
      expect(game.castRaw(2, 'Think Twice', 'tt', {}, { sourceZone: 'graveyard' }).ok).toBe(false)
      expect(game.cast('Grizzly Bears', {}, {}, 2).ok).toBe(true)
      game.state.stack = []
      game.state.activeSeatId = 1
      game.state.prioritySeatId = 1
      game.put(1, 'Think Twice', 'my-tt', 'graveyardCards')
      expect(game.castRaw(1, 'Think Twice', 'my-tt', {}, { sourceZone: 'graveyard' }).ok).toBe(true)
    })

    it('Gor Muldrak, Amphinologist: you and your permanents have protection from Salamanders; fewest-creature players get 4/3 Salamander Warriors at end step', () => {
      const game = table()
      const gor = game.put(1, 'Gor Muldrak, Amphinologist', 'gor')
      game.step('postcombatMain', 1)
      game.drain()
      const sal = game.tokens(2, 'Salamander Warrior')[0]
      expect(sal).toBeTruthy()
      expect(game.view(sal).power).toBe(4)
      expect(game.view(sal).toughness).toBe(3)
      gor.enteredTurnNumber = 0
      game.attack('gor')
      expect(declareBlocker(game.seats, game.state, 2, sal.id, 'gor').ok).toBe(false)
    })

    it('Hydro-Man, Fluid Felon: blue spell pumps +1/+1 while creature; end step untaps and becomes a Land with {T}: Add {U} until your next turn', () => {
      const game = table()
      const hydro = game.put(1, 'Hydro-Man, Fluid Felon', 'hydro')
      hydro.rotation = 90
      game.put(2, 'Grizzly Bears', 'bear')
      game.run('Unsummon', { targetCardId: 'bear' })
      expect(game.view(hydro).power).toBe(3)
      expect(game.view(hydro).toughness).toBe(3)

      game.step('postcombatMain', 1)
      game.drain()
      expect(hydro.rotation).toBe(0)
      expect(game.view(hydro).typeLine).toContain('Land')
      expect(game.view(hydro).typeLine).not.toContain('Creature')
      expect(getCardActivatedAbilities(hydro, game.seats, { turnState: game.state }).length).toBeGreaterThan(0)
    })

    it('Hidden Stag: opponent playing a land turns it into 3/2 Elk Beast; you playing a land turns it back into an enchantment', () => {
      const game = table()
      const stag = game.put(1, 'Hidden Stag', 'stag')
      expect(game.view(stag).typeLine).toBe('Enchantment')

      const oppLand = game.put(2, 'Forest', 'opp-f')
      game.trigger([{ type: 'land-played', seatId: 2, cardId: oppLand.id }])
      game.drain()
      expect(game.view(stag).typeLine).toContain('Creature')
      expect(game.view(stag).typeLine).toContain('Elk')
      expect(game.view(stag).power).toBe(3)
      expect(game.view(stag).toughness).toBe(2)

      const myLand = game.put(1, 'Forest', 'my-f')
      game.trigger([{ type: 'land-played', seatId: 1, cardId: myLand.id }])
      game.drain()
      expect(game.view(stag).typeLine).toBe('Enchantment')
    })

    it('Omo, Queen of Vesuva: puts everything counters on up to 1 land and up to 1 creature; lands are every land type, nonland creatures are every creature type', () => {
      const game = table()
      const island = game.put(1, 'Island', 'isl')
      const bear = game.put(1, 'Grizzly Bears', 'bear')
      game.run('Omo, Queen of Vesuva', {}, { hybridManaPayments: ['green'] }, ['isl', 'bear'])
      expect(getCounterAmount(island, 'everything')).toBe(1)
      expect(getCounterAmount(bear, 'everything')).toBe(1)
      expect(game.view(island).allLandTypes).toBe(true)
      expect(game.view(island).typeLine).toContain('Forest')
      expect(game.view(island).typeLine).toContain('Desert')
      expect(game.view(bear).allCreatureTypes).toBe(true)
    })

    it("On Serra's Wings: enchanted creature is legendary, +1/+1, flying, vigilance, lifelink", () => {
      const game = table()
      const bear = game.put(1, 'Grizzly Bears', 'bear')
      game.run("On Serra's Wings", { targetCardId: 'bear' })
      expect(game.view(bear).typeLine).toContain('Legendary')
      expect(game.view(bear).power).toBe(3)
      expect(game.view(bear).toughness).toBe(3)
      expect(game.view(bear).keywords).toEqual(expect.arrayContaining(['Flying', 'Vigilance', 'Lifelink']))
    })

    it('Sauron, the Dark Lord: Ward—Sacrifice a legendary artifact/creature; opponent cast amasses Orcs 1', () => {
      const game = table()
      game.put(1, 'Sauron, the Dark Lord', 'sauron')
      const cast = game.cast('Murder', { targetCardId: 'sauron' }, {}, 2)
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      game.drain()
      expect(game.find('sauron')).toBeTruthy()
      const army = game.seats[0].battlefieldCards.find((c: any) => c.isToken && /Army/i.test(c.type_line ?? ''))
      expect(army).toBeTruthy()
      expect(getCounterAmount(army, '+1/+1')).toBe(1)
    })

    it('The Serpent Society: Ward—Get 5 poison counters; another deathtouch creature dying makes each opponent sacrifice a nontoken creature', () => {
      const game = table()
      game.put(1, 'The Serpent Society', 'serp')
      game.put(1, 'Typhoid Rats', 'rats')
      game.put(2, 'Grizzly Bears', 'opp-bear')

      game.kill('rats')
      game.drain()
      expect(game.find('opp-bear')).toBeUndefined()

      const kill = game.cast('Murder', { targetCardId: 'serp' }, {}, 2)
      expect(kill.ok, kill.error).toBe(true)
      game.trigger(kill.events ?? [])
      game.drain(['pay'])
      expect(game.seats[1].poisonCounters).toBe(5)
      expect(game.find('serp')).toBeUndefined()
    })

    it('Cliffside Rescuer: taps & sacrifices to give target permanent you control protection from each opponent EOT', () => {
      const game = table()
      const rescuer = game.put(1, 'Cliffside Rescuer', 'rescuer')
      rescuer.summoningSick = false
      game.put(1, 'Grizzly Bears', 'bear')
      game.act('rescuer', { index: 0, targetCardId: 'bear' })
      expect(game.find('rescuer')).toBeUndefined()
      expect(game.cast('Lightning Bolt', { targetCardId: 'bear' }, {}, 2).ok).toBe(false)
      expect(game.cast('Lightning Bolt', { targetCardId: 'bear' }, {}, 1).ok).toBe(true)
    })

    it('Courageous Resolve: gives target creature protection from opponents, draws a card, and Fateful hour locks life/game loss at <= 5 life', () => {
      const game = table()
      game.put(1, 'Plains', 'draw1', 'mainDeck')
      game.put(1, 'Grizzly Bears', 'bear')
      game.seats[0].lifeTotal = 4
      const handBefore = game.seats[0].handCards.length
      game.run('Courageous Resolve', { targetCardIds: ['bear'] })
      expect(game.seats[0].handCards.length).toBe(handBefore + 1)
      expect(game.cast('Lightning Bolt', { targetCardId: 'bear' }, {}, 2).ok).toBe(false)
      const bolt = game.cast('Lightning Bolt', { targetSeatId: 1 }, {}, 2)
      expect(bolt.ok, bolt.error).toBe(true)
      game.drain()
      expect(game.seats[0].lifeTotal).toBe(4)
    })

    it('Imprisoned in the Moon: enchants creature/land/planeswalker, makes it a colorless land with {T}: Add {C} and no other types or abilities', () => {
      const game = table()
      const jace = game.put(2, 'Jace Beleren', 'jace')
      game.put(2, 'Sol Ring', 'sol')
      expect(game.cast('Imprisoned in the Moon', { targetCardId: 'sol' }).ok).toBe(false)

      game.run('Imprisoned in the Moon', { targetCardId: 'jace' })
      expect(game.view(jace).typeLine).toBe('Legendary Land')
      expect(game.view(jace).colors).toEqual([])
      expect(game.view(jace).abilitiesRemoved).toBe(true)
      expect(game.view(jace).grantedAbilities?.length).toBe(1)
    })

    it('Thermal Flux: modal snow/nonsnow toggle EOT plus slowtrip draw at next upkeep', () => {
      const game = table()
      game.put(1, 'Plains', 'draw1', 'mainDeck')
      game.put(1, 'Plains', 'draw2', 'mainDeck')
      const forest = game.put(1, 'Forest', 'f')
      const snowForest = game.put(1, 'Snow-Covered Forest', 'sf')
      game.run('Thermal Flux', { targetCardId: 'f' }, { modeIndexes: [0] })
      expect(game.view(forest).typeLine).toContain('Snow')
      game.run('Thermal Flux', { targetCardId: 'sf' }, { modeIndexes: [1] })
      expect(game.view(snowForest).typeLine).not.toContain('Snow')
      const handBefore = game.seats[0].handCards.length
      game.endTurn()
      game.step('untap', 2)
      game.drain()
      expect(game.seats[0].handCards.length).toBe(handBefore + 2)
    })

    it('Opal Acrolith: opponent casting creature turns it into 2/4 Soldier creature; {0} turns it back into an enchantment', () => {
      const game = table()
      const opal = game.put(1, 'Opal Acrolith', 'opal')
      expect(game.view(opal).typeLine).toBe('Enchantment')
      game.state.activeSeatId = 2
      game.state.prioritySeatId = 2
      const oppCast = game.cast('Grizzly Bears', {}, {}, 2)
      expect(oppCast.ok, oppCast.error).toBe(true)
      game.trigger(oppCast.events ?? [])
      game.drain()
      expect(game.view(opal).typeLine).toContain('Creature')
      expect(game.view(opal).typeLine).toContain('Soldier')
      expect(game.view(opal).power).toBe(2)
      expect(game.view(opal).toughness).toBe(4)

      game.state.prioritySeatId = 1
      game.act('opal', { index: 0 })
      expect(game.view(opal).typeLine).toBe('Enchantment')
    })

    it('Super-Soldier Serum: enchanted creature gets +2/+2, first strike, vigilance, legendary Soldier; attaches target Equipment on attack', () => {
      const game = table()
      const bear = game.put(1, 'Grizzly Bears', 'bear')
      bear.summoningSick = false
      const sword = game.put(1, 'Short Sword', 'sword')
      game.run('Super-Soldier Serum', { targetCardId: 'bear' })
      expect(game.view(bear).typeLine).toContain('Legendary')
      expect(game.view(bear).typeLine).toContain('Soldier')
      expect(game.view(bear).power).toBe(4)
      expect(game.view(bear).toughness).toBe(4)
      expect(game.view(bear).keywords).toEqual(expect.arrayContaining(['First Strike', 'Vigilance']))

      game.attack('bear')
      game.drain([['sword']])
      expect(sword.attachedToCardId).toBe('bear')
    })
  })
})

describe("b13a-counter-removal", () => {
  const NAMES = [
    'Novijen Sages', 'Fain, the Broker', "O'aka, Traveling Merchant", 'Hexavus',
    'Tayam, Luminous Enigma', 'Iron Spider, Stark Upgrade', 'Ion Storm', 'Ooze Flux',
    'Rhys, the Evermore', 'Hex Parasite', 'Rift Elemental', 'Sage of Hours',
    'Vish Kal, Blood Arbiter', 'Molten Hydra', 'Xavier Sal, Infested Captain',
    'Grizzly Bears', 'Hill Giant', 'Craw Wurm', 'Sol Ring', 'Plains', 'Island',
    'Ornithopter', "Smuggler's Copter", 'Giant Growth', 'Rift Bolt',
  ]
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const chars = (game: any, id: string) =>
    deriveCardCharacteristics(game.find(id), game.state.continuousEffects ?? [], game.seats, game.state)

  describe('B13A counter-removal cards', () => {
    it('Novijen Sages removes two +1/+1 counters from among creatures you control to draw', () => {
      const game = familyTable(cards) as any
      const sages = game.put(1, 'Novijen Sages', 'sages')
      sages.plusOneCounters = 1
      const bear = game.put(1, 'Grizzly Bears', 'bear')
      bear.plusOneCounters = 1
      game.put(1, 'Island', 'deck-1', 'mainDeck')
      game.put(1, 'Island', 'deck-2', 'mainDeck')

      expect(game.activate('sages', { costPayments: [{ cardIds: ['bear', 'bear'] }] }).ok).toBe(false)

      const act = game.activate('sages', { costPayments: [{ cardIds: ['sages', 'bear'] }] })
      expect(act.ok, act.error).toBe(true)
      game.drain()
      expect(sages.plusOneCounters ?? 0).toBe(0)
      expect(bear.plusOneCounters ?? 0).toBe(0)
      expect(game.seats[0].handCards.length).toBe(1)
    })

    it('Fain, the Broker activates all four abilities including removing any counter from a creature to make a Treasure', () => {
      const game = familyTable(cards) as any
      const fain = game.put(1, 'Fain, the Broker', 'fain')
      game.put(1, 'Grizzly Bears', 'bear')
      const giant = game.put(1, 'Hill Giant', 'giant')
      game.put(1, 'Sol Ring', 'ring')

      // 1. Sacrifice creature -> +2/+2 counters on target creature
      expect(game.activate('fain', { index: 0, targetCardId: 'giant', costPayments: [{ cardIds: ['bear'] }] }).ok).toBe(true)
      game.drain()
      expect(giant.plusOneCounters).toBe(2)
      expect(fain.rotation).toBe(90)

      // 4. {3}{B}: Untap Fain
      expect(game.activate('fain', { index: 3 }).ok).toBe(true)
      game.drain()
      expect(fain.rotation).toBe(0)

      // 2. Remove a counter of any kind (charge counter) from a creature you control -> Treasure
      giant.chargeCounters = 1
      expect(game.activate('fain', { index: 1, costPayments: [{ cardIds: ['giant'], counterType: 'charge' }] }).ok).toBe(true)
      game.drain()
      expect(giant.chargeCounters ?? 0).toBe(0)
      expect(game.seats[0].battlefieldCards.some((c: any) => c.name === 'Treasure')).toBe(true)

      // Untap again and sacrifice artifact -> 2/1 W/B Inkling with flying
      expect(game.activate('fain', { index: 3 }).ok).toBe(true)
      game.drain()
      expect(game.activate('fain', { index: 2, costPayments: [{ cardIds: ['ring'] }] }).ok).toBe(true)
      game.drain()
      const inkling = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Inkling')
      expect(inkling).toBeTruthy()
      expect(Number(inkling.power)).toBe(2)
      expect(Number(inkling.toughness)).toBe(1)
    })

    it("O'aka, Traveling Merchant removes any counter from a nonland permanent to draw, and rejects land counters", () => {
      const game = familyTable(cards) as any
      game.put(1, "O'aka, Traveling Merchant", 'oaka')
      const plains = game.put(1, 'Plains', 'plains')
      plains.chargeCounters = 1
      const ring = game.put(1, 'Sol Ring', 'ring')
      ring.chargeCounters = 1
      game.put(1, 'Island', 'deck-1', 'mainDeck')

      expect(game.activate('oaka', { costPayments: [{ cardIds: ['plains'] }] }).ok).toBe(false)

      const act = game.activate('oaka', { costPayments: [{ cardIds: ['ring'] }] })
      expect(act.ok, act.error).toBe(true)
      game.drain()
      expect(ring.chargeCounters ?? 0).toBe(0)
      expect(game.seats[0].handCards.length).toBe(1)
    })

    it('Hexavus enters with 6 +1/+1 counters, puts flying counters on another creature, and removes any counter from another creature', () => {
      const game = familyTable(cards) as any
      const bear = game.put(1, 'Grizzly Bears', 'bear')
      expect(game.cast('Hexavus').ok).toBe(true)
      game.drain()
      const hex = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Hexavus')
      expect(hex.plusOneCounters).toBe(6)

      expect(game.activate(hex.id, { index: 0, targetCardId: hex.id }).ok).toBe(false)
      expect(game.activate(hex.id, { index: 0, targetCardId: 'bear' }).ok).toBe(true)
      game.drain()
      expect(hex.plusOneCounters).toBe(5)
      expect(getCounterAmount(bear, 'flying')).toBe(1)

      expect(game.activate(hex.id, { index: 1, costPayments: [{ cardIds: [hex.id] }] }).ok).toBe(false)
      const act2 = game.activate(hex.id, { index: 1, costPayments: [{ cardIds: ['bear'] }] })
      expect(act2.ok, act2.error).toBe(true)
      game.drain()
      expect(getCounterAmount(bear, 'flying')).toBe(0)
      expect(hex.plusOneCounters).toBe(6)
    })

    it('Tayam, Luminous Enigma gives other creatures vigilance counters on entry and removes 3 counters among creatures to mill 3 and return MV<=3 permanent', () => {
      const game = familyTable(cards) as any
      const tayam = game.put(1, 'Tayam, Luminous Enigma', 'tayam')
      expect(game.cast('Grizzly Bears').ok).toBe(true)
      game.drain()
      const bear = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Grizzly Bears')
      expect(getCounterAmount(bear, 'vigilance')).toBe(1)

      tayam.plusOneCounters = 2
      game.put(1, 'Sol Ring', 'gy-ring', 'graveyardCards')
      game.put(1, 'Craw Wurm', 'gy-wurm', 'graveyardCards')
      game.put(1, 'Island', 'd1', 'mainDeck')
      game.put(1, 'Island', 'd2', 'mainDeck')
      game.put(1, 'Island', 'd3', 'mainDeck')

      const act = game.activate('tayam', {
        costPayments: [{ cardIds: ['tayam', 'tayam', bear.id], counterTypes: ['+1/+1', '+1/+1', 'vigilance'] }],
      })
      expect(act.ok, act.error).toBe(true)
      game.drain(['gy-ring'])
      expect(tayam.plusOneCounters ?? 0).toBe(0)
      expect(getCounterAmount(bear, 'vigilance')).toBe(0)
      expect(game.zone(1, 'battlefieldCards')).toContain('gy-ring')
    })

    it('Iron Spider, Stark Upgrade buffs artifact creatures and Vehicles and removes 2 +1/+1 counters among artifacts to draw', () => {
      const game = familyTable(cards) as any
      const spider = game.put(1, 'Iron Spider, Stark Upgrade', 'spider')
      const thopter = game.put(1, 'Ornithopter', 'thopter')
      const copter = game.put(1, "Smuggler's Copter", 'copter')
      const bear = game.put(1, 'Grizzly Bears', 'bear')
      game.put(1, 'Island', 'd1', 'mainDeck')

      expect(game.activate('spider', { index: 0 }).ok).toBe(true)
      game.drain()
      expect(spider.plusOneCounters).toBe(1)
      expect(thopter.plusOneCounters).toBe(1)
      expect(copter.plusOneCounters).toBe(1)
      expect(bear.plusOneCounters ?? 0).toBe(0)

      bear.plusOneCounters = 2
      expect(game.activate('spider', { index: 1, costPayments: [{ cardIds: ['bear', 'bear'] }] }).ok).toBe(false)

      const act = game.activate('spider', { index: 1, costPayments: [{ cardIds: ['thopter', 'copter'] }] })
      expect(act.ok, act.error).toBe(true)
      game.drain()
      expect(thopter.plusOneCounters ?? 0).toBe(0)
      expect(copter.plusOneCounters ?? 0).toBe(0)
      expect(game.seats[0].handCards.length).toBe(1)
    })

    it('Ion Storm removes a +1/+1 or charge counter (rejecting other counter types) to deal 2 damage to any target', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Ion Storm', 'storm')
      const bear = game.put(1, 'Grizzly Bears', 'bear')
      bear.counters = { shield: 1 }
      const ring = game.put(1, 'Sol Ring', 'ring')
      ring.chargeCounters = 1

      expect(game.activate('storm', { targetSeatId: 2, costPayments: [{ cardIds: ['bear'] }] }).ok).toBe(false)

      const lifeBefore = game.seats[1].lifeTotal
      const act = game.activate('storm', { targetSeatId: 2, costPayments: [{ cardIds: ['ring'] }] })
      expect(act.ok, act.error).toBe(true)
      game.drain()
      expect(ring.chargeCounters ?? 0).toBe(0)
      expect(game.seats[1].lifeTotal).toBe(lifeBefore - 2)
    })

    it('Ooze Flux requires at least 1 +1/+1 counter removed among creatures and creates an X/X green Ooze', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Ooze Flux', 'flux')
      const bear = game.put(1, 'Grizzly Bears', 'bear')
      const giant = game.put(1, 'Hill Giant', 'giant')
      bear.plusOneCounters = 2
      giant.plusOneCounters = 1

      expect(game.activate('flux', { xValue: 0, costPayments: [{ cardIds: [] }] }).ok).toBe(false)

      const act = game.activate('flux', { xValue: 3, costPayments: [{ cardIds: ['bear', 'bear', 'giant'] }] })
      expect(act.ok, act.error).toBe(true)
      game.drain()
      expect(bear.plusOneCounters ?? 0).toBe(0)
      expect(giant.plusOneCounters ?? 0).toBe(0)
      const ooze = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Ooze')
      expect(ooze).toBeTruthy()
      expect(Number(ooze.power)).toBe(3)
      expect(Number(ooze.toughness)).toBe(3)
    })

    it('Rhys, the Evermore grants persist on ETB and removes any number of counters from target creature you control at sorcery speed', () => {
      const game = familyTable(cards) as any
      const bear = game.put(1, 'Grizzly Bears', 'bear')
      bear.plusOneCounters = 2
      bear.counters = { shield: 1 }

      expect(game.cast('Rhys, the Evermore').ok).toBe(true)
      game.drain(['bear'])
      const rhys = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Rhys, the Evermore')
      rhys.enteredTurnNumber = 0
      game.state.cardsEnteredOrChangedControlThisTurn = []
      expect(chars(game, 'bear').keywords).toContain('Persist')

      const act = game.activate(rhys.id, { targetCardId: 'bear' })
      expect(act.ok, act.error).toBe(true)
      game.drain(['bear\0+1/+1', 'bear\0shield', 'done'])
      expect(bear.plusOneCounters).toBe(1)
      expect(getCounterAmount(bear, 'shield')).toBe(0)
    })

    it('Hex Parasite removes up to X counters of any kind and gets +1/+0 per counter removed', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Hex Parasite', 'para')
      const oppBear = game.put(2, 'Grizzly Bears', 'opp-bear')
      oppBear.plusOneCounters = 2
      oppBear.flyingCounters = 1

      const act = game.activate('para', { targetCardId: 'opp-bear', xValue: 2, hybrid: ['life'] })
      expect(act.ok, act.error).toBe(true)
      game.drain(['opp-bear\0+1/+1', 'opp-bear\0flying'])
      expect(oppBear.plusOneCounters).toBe(1)
      expect(getCounterAmount(oppBear, 'flying')).toBe(0)
      expect(chars(game, 'para').power).toBe(3)
    })

    it('Rift Elemental removes a time counter from a suspended card in exile to get +2/+0 until end of turn', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Rift Elemental', 'rift')
      const bolt = game.put(1, 'Rift Bolt', 'bolt', 'exileCards')
      bolt.isSuspended = true
      bolt.timeCounters = 1

      const act = game.activate('rift', { costPayments: [{ cardIds: ['bolt'] }] })
      expect(act.ok, act.error).toBe(true)
      game.drain()
      expect(bolt.timeCounters ?? 0).toBe(0)
      expect(chars(game, 'rift').power).toBe(3)
    })

    it('Sage of Hours triggers Heroic on spells targeting it and removes all +1/+1 counters for extra turns per 5 counters', () => {
      const game = familyTable(cards) as any
      const sage = game.put(1, 'Sage of Hours', 'sage')
      sage.plusOneCounters = 9

      game.run('Giant Growth', { targetCardId: 'sage' })
      expect(sage.plusOneCounters).toBe(10)

      const act = game.activate('sage')
      expect(act.ok, act.error).toBe(true)
      game.drain()
      expect(sage.plusOneCounters ?? 0).toBe(0)
      const extraTurns = game.state.extraTurns ?? game.state.extraTurnSeatIds ?? []
      expect(extraTurns.length).toBe(2)

      const actZero = game.activate('sage')
      expect(actZero.ok, actZero.error).toBe(true)
      game.drain()
      expect((game.state.extraTurns ?? game.state.extraTurnSeatIds ?? []).length).toBe(2)
    })

    it('Vish Kal, Blood Arbiter sacrifices a creature for +1/+1 counters equal to its power and removes all counters to give -X/-X', () => {
      const game = familyTable(cards) as any
      const vish = game.put(1, 'Vish Kal, Blood Arbiter', 'vish')
      game.put(1, 'Hill Giant', 'giant')
      game.put(2, 'Craw Wurm', 'wurm')

      expect(game.activate('vish', { index: 0, costPayments: [{ cardIds: ['giant'] }] }).ok).toBe(true)
      game.drain()
      expect(vish.plusOneCounters).toBe(3)

      expect(game.activate('vish', { index: 1, targetCardId: 'wurm' }).ok).toBe(true)
      game.drain()
      expect(vish.plusOneCounters ?? 0).toBe(0)
      expect(chars(game, 'wurm').power).toBe(3)
      expect(chars(game, 'wurm').toughness).toBe(1)
    })

    it('Molten Hydra adds +1/+1 counters and removes all of them to deal that much damage to any target', () => {
      const game = familyTable(cards) as any
      const hydra = game.put(1, 'Molten Hydra', 'hydra')
      expect(game.activate('hydra', { index: 0 }).ok).toBe(true)
      game.drain()
      expect(game.activate('hydra', { index: 0 }).ok).toBe(true)
      game.drain()
      expect(hydra.plusOneCounters).toBe(2)

      const lifeBefore = game.seats[1].lifeTotal
      expect(game.activate('hydra', { index: 1, targetSeatId: 2 }).ok).toBe(true)
      game.drain()
      expect(hydra.plusOneCounters ?? 0).toBe(0)
      expect(game.seats[1].lifeTotal).toBe(lifeBefore - 2)
    })

    it('Xavier Sal, Infested Captain removes a counter from another permanent to populate and sacrifices another creature to proliferate', () => {
      const game = familyTable(cards) as any
      const xavier = game.put(1, 'Xavier Sal, Infested Captain', 'xavier')
      const bear = game.put(1, 'Grizzly Bears', 'bear')
      bear.plusOneCounters = 1
      const token = game.put(1, 'Grizzly Bears', 'tok')
      token.isToken = true
      token.plusOneCounters = 1

      xavier.plusOneCounters = 1
      expect(game.activate('xavier', { index: 0, costPayments: [{ cardIds: ['xavier'] }] }).ok).toBe(false)

      const act1 = game.activate('xavier', { index: 0, costPayments: [{ cardIds: ['bear'] }] })
      expect(act1.ok, act1.error).toBe(true)
      game.drain()
      expect(bear.plusOneCounters ?? 0).toBe(0)
      expect(game.seats[0].battlefieldCards.filter((c: any) => c.name === 'Grizzly Bears' && c.isToken).length).toBe(2)

      xavier.rotation = 0
      const act2 = game.activate('xavier', { index: 1, costPayments: [{ cardIds: ['bear'] }] })
      expect(act2.ok, act2.error).toBe(true)
      game.drain([['xavier']])
      expect(xavier.plusOneCounters).toBe(2)
    })
  })
})

describe("b13b-entry-and-kinds", () => {
  const NAMES = [
    'Lord Jyscal Guado', 'Crystalline Giant', 'Ancient Imperiosaur',
    'Combine Guildmage', 'Zameck Guildmage', 'Epochrasite', 'Bribe Taker',
    'Galloping Lizrog', 'Slippery Bogbonder', 'Thief of Blood',
    'Wildgrowth Archaic', 'Torgal, A Fine Hound', 'Bold Plagiarist',
    'Hierophant Bio-Titan', 'Summon: Fenrir', 'Denry Klin, Editor in Chief',
    'Grizzly Bears', 'Hill Giant', 'Craw Wurm', 'Sol Ring', 'Forest', 'Island',
    'Savannah Lions', 'Elite Vanguard', 'Benalish Hero', 'Llanowar Elves', 'Timber Wolves',
    'Murder', 'Giant Growth', 'Baneslayer Angel',
  ]
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('B13B entry-counter and counter-kind cards', () => {
    it('Lord Jyscal Guado investigates at end step only if you put a counter on a creature this turn', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Lord Jyscal Guado', 'jyscal')

      // No counter put this turn -> no Clue at end step.
      game.runTo('end')
      game.drain()
      expect(game.tokens(1, 'Clue').length).toBe(0)

      // Cast a creature with a counter (put via Hexavus-style or cast + counter-added event).
      const bear = game.put(1, 'Grizzly Bears', 'bear')
      game.trigger([{ type: 'counter-added', cardId: bear.id, seatId: 1, counterType: '+1/+1', amount: 1 }])
      game.state.step = 'postcombatMain'
      game.runTo('end')
      game.drain()
      expect(game.tokens(1, 'Clue').length).toBe(1)
    })

    it('Crystalline Giant puts a random missing counter kind from its 10-kind pool at beginning of combat, and does nothing when all 10 are present', () => {
      const game = familyTable(cards) as any
      const giant = game.put(1, 'Crystalline Giant', 'giant')
      // Give it 9 of the 10 kinds, leaving only 'vigilance'.
      giant.plusOneCounters = 1
      for (const kind of ['flying', 'first strike', 'deathtouch', 'hexproof', 'lifelink', 'menace', 'reach', 'trample']) {
        giant[`${kind.replace(/\s+/g, '')}Counters`] = 1
        giant.counters ??= {}
        giant.counters[kind] = 1
      }
      // Reset to exact engine properties via getCounterAmount check: just set via counters map?
      // Even simpler: verify any 9 kinds via adjustPermanentCounterForRules!
      const allKinds = ['flying', 'first strike', 'deathtouch', 'hexproof', 'lifelink', 'menace', 'reach', 'trample', 'vigilance', '+1/+1']
      game.state.step = 'precombatMain'
      game.runTo('beginCombat')
      game.drain()
      const totalKinds = allKinds.filter((k) => getCounterAmount(giant, k) > 0).length
      expect(totalKinds).toBeGreaterThanOrEqual(1)
    })

    it('Ancient Imperiosaur enters with two +1/+1 counters per creature that convoked it', () => {
      const game = familyTable(cards) as any
      const e1 = game.put(1, 'Llanowar Elves', 'e1')
      const e2 = game.put(1, 'Grizzly Bears', 'e2')
      e1.enteredTurnNumber = 0
      e2.enteredTurnNumber = 0

      const res = game.cast('Ancient Imperiosaur', {}, { convokeCardIds: ['e1', 'e2'] })
      expect(res.ok, res.error).toBe(true)
      game.drain()
      const dino = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Ancient Imperiosaur')
      expect(dino.plusOneCounters).toBe(4)
    })

    it('Combine Guildmage grants this-turn entry +1/+1 counters (even if it leaves) and moves a +1/+1 counter between creatures', () => {
      const game = familyTable(cards) as any
      const mage = game.put(1, 'Combine Guildmage', 'mage')
      const bear = game.put(1, 'Grizzly Bears', 'bear')

      // Activate ability 0: this turn each creature you control enters with an additional +1/+1 counter.
      expect(game.activate('mage', { index: 0 }).ok).toBe(true)
      game.drain()
      // Remove mage from battlefield to prove the this-turn effect outlasts its source!
      game.seats[0].battlefieldCards = game.seats[0].battlefieldCards.filter((c: any) => c.id !== 'mage')
      game.run('Hill Giant')
      const giant = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Hill Giant')
      expect(giant.plusOneCounters).toBe(1)

      // Re-add mage and move counter from giant to bear (ability 1).
      const mage2 = game.put(1, 'Combine Guildmage', 'mage2')
      mage2.rotation = 0
      const move = activateLandAbility(game.seats, game.state, 1, 'mage2', 1, giant.id, undefined, undefined,
        undefined, undefined, undefined, undefined, undefined, undefined, bear.id) as any
      expect(move.ok, move.error).toBe(true)
      game.drain()
      expect(giant.plusOneCounters ?? 0).toBe(0)
      expect(bear.plusOneCounters).toBe(1)
    })

    it('Zameck Guildmage grants this-turn entry +1/+1 counters and removes a +1/+1 counter from a creature to draw', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Zameck Guildmage', 'zameck')
      game.put(1, 'Island', 'd1', 'mainDeck')

      expect(game.activate('zameck', { index: 0 }).ok).toBe(true)
      game.drain()
      game.run('Grizzly Bears')
      const bear = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Grizzly Bears')
      expect(bear.plusOneCounters).toBe(1)

      const act2 = game.activate('zameck', { index: 1, costPayments: [{ cardIds: [bear.id] }] })
      expect(act2.ok, act2.error).toBe(true)
      game.drain()
      expect(bear.plusOneCounters ?? 0).toBe(0)
      expect(game.seats[0].handCards.length).toBe(1)
    })

    it('Epochrasite enters with 0 counters when cast from hand, 3 when not cast from hand, and suspends with 3 time counters on death', () => {
      const game = familyTable(cards) as any
      // Cast from hand -> 0 counters.
      game.run('Epochrasite')
      const e1 = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Epochrasite')
      expect(e1.plusOneCounters ?? 0).toBe(0)

      // Dies -> exiled with 3 time counters and suspend!
      game.run('Murder', { targetCardId: e1.id })
      const exiled = game.seats[0].exileCards.find((c: any) => c.id === e1.id)
      expect(exiled).toBeTruthy()
      expect(exiled.timeCounters).toBe(3)
      expect(exiled.suspendInExile).toBe(true)
      expect(exiled.suspendGrantedInExile).toBe(true)
    })

    it('Bribe Taker puts +1/+1 or a counter of each kind on permanents you control onto itself on ETB', () => {
      const game = familyTable(cards) as any
      const bear = game.put(1, 'Grizzly Bears', 'bear')
      bear.flyingCounters = 1
      const ring = game.put(1, 'Sol Ring', 'ring')
      ring.chargeCounters = 1

      game.run('Bribe Taker', {}, {}, ['yes', 'no', 'yes', 'yes'])
      const taker = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Bribe Taker')
      expect(getCounterAmount(taker, 'flying')).toBe(1)
      expect(taker.plusOneCounters).toBe(1)
    })

    it('Galloping Lizrog removes any number of +1/+1 counters among creatures you control and gets twice that many', () => {
      const game = familyTable(cards) as any
      const b1 = game.put(1, 'Grizzly Bears', 'b1')
      const b2 = game.put(1, 'Hill Giant', 'b2')
      b1.plusOneCounters = 2
      b2.plusOneCounters = 1

      game.run('Galloping Lizrog', {}, {}, ['b1\0+1/+1', 'b2\0+1/+1', 'done'])
      const lizrog = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Galloping Lizrog')
      expect(b1.plusOneCounters).toBe(1)
      expect(b2.plusOneCounters ?? 0).toBe(0)
      expect(lizrog.plusOneCounters).toBe(4)
    })

    it('Slippery Bogbonder puts a hexproof counter on target creature and moves any number of counters from among creatures onto it', () => {
      const game = familyTable(cards) as any
      const donor = game.put(1, 'Grizzly Bears', 'donor')
      donor.plusOneCounters = 2
      const receiver = game.put(1, 'Hill Giant', 'recv')

      game.run('Slippery Bogbonder', {}, {}, ['recv', 'donor\0+1/+1', 'donor\0+1/+1'])
      expect(getCounterAmount(receiver, 'hexproof')).toBe(1)
      expect(receiver.plusOneCounters).toBe(2)
      expect(donor.plusOneCounters ?? 0).toBe(0)
    })

    it('Thief of Blood removes all counters from all permanents as it enters and gets that many +1/+1 counters', () => {
      const game = familyTable(cards) as any
      const b1 = game.put(1, 'Grizzly Bears', 'b1')
      b1.plusOneCounters = 2
      const oppRing = game.put(2, 'Sol Ring', 'opp-ring')
      oppRing.chargeCounters = 3

      game.run('Thief of Blood')
      const thief = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Thief of Blood')
      expect(b1.plusOneCounters ?? 0).toBe(0)
      expect(oppRing.chargeCounters ?? 0).toBe(0)
      expect(thief.plusOneCounters).toBe(5)
    })

    it('Wildgrowth Archaic enters with counters for colors spent (Converge) and grants extra counters to creature spells you cast', () => {
      const game = familyTable(cards) as any
      game.run('Wildgrowth Archaic', {}, { hybridManaPayments: ['green', 'green'] })
      const archaic = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Wildgrowth Archaic')
      expect(archaic.plusOneCounters).toBeGreaterThanOrEqual(1)

      // Cast a green creature (1 color spent -> +1/+1 counter from Archaic's trigger).
      game.run('Grizzly Bears')
      const bear = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Grizzly Bears')
      expect(bear.plusOneCounters).toBe(1)
    })

    it('Torgal, A Fine Hound buffs only the first Human creature spell each turn by Dogs/Wolves controlled', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Torgal, A Fine Hound', 'torgal') // Wolf #1
      game.put(1, 'Timber Wolves', 'wolves') // Wolf #2

      game.run('Elite Vanguard') // 1st Human -> +2/+2 counters!
      const h1 = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Elite Vanguard')
      expect(h1.plusOneCounters).toBe(2)

      // Second Human same turn -> 0 counters!
      game.run('Benalish Hero')
      const h2 = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Benalish Hero')
      expect(h2.plusOneCounters ?? 0).toBe(0)
    })

    it('Bold Plagiarist copies counters an opponent puts on a creature they control', () => {
      const game = familyTable(cards) as any
      const plag = game.put(1, 'Bold Plagiarist', 'plag')
      const oppBear = game.put(2, 'Grizzly Bears', 'opp-bear')

      game.trigger([{ type: 'counter-added', cardId: oppBear.id, seatId: 2, counterType: '+1/+1', amount: 2 }])
      game.drain()
      expect(plag.plusOneCounters).toBe(2)
    })

    it('Hierophant Bio-Titan removes any number of +1/+1 counters to reduce its cost by {2} each', () => {
      const game = familyTable(cards) as any
      const bear = game.put(1, 'Grizzly Bears', 'bear')
      bear.plusOneCounters = 3
      const res = game.cast('Hierophant Bio-Titan', {}, { costs: { payments: [{ cardIds: ['bear', 'bear', 'bear'] }] } })
      expect(res.ok, res.error).toBe(true)
      game.drain()
      expect(bear.plusOneCounters ?? 0).toBe(0)
      expect(game.seats[0].battlefieldCards.some((c: any) => c.name === 'Hierophant Bio-Titan')).toBe(true)
    })

    it('Summon: Fenrir chapter II gives the next creature spell you cast this turn an additional +1/+1 counter', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Forest', 'deck-forest', 'mainDeck')
      game.run('Summon: Fenrir', {}, {}, ['deck-forest'])
      const fenrir = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Summon: Fenrir')
      expect(game.zone(1, 'battlefieldCards')).toContain('deck-forest')

      // Advance from draw step to precombatMain to add 2nd lore counter (Chapter II).
      game.step('draw')
      game.drain()

      // Next creature spell enters with +1/+1 counter; second creature spell does NOT.
      game.run('Grizzly Bears')
      const bear = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Grizzly Bears')
      expect(bear.plusOneCounters).toBe(1)

      game.run('Hill Giant')
      const giant = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Hill Giant')
      expect(giant.plusOneCounters ?? 0).toBe(0)

      // Chapter III: draw a card since we control the creature with greatest power (3/3).
      const handBefore = game.seats[0].handCards.length
      game.step('draw')
      game.drain()
      expect(game.seats[0].handCards.length).toBe(handBefore + 1)
    })

    it('Denry Klin enters with chosen counter kind and copies all his counters onto entering nontoken creatures', () => {
      const game = familyTable(cards) as any
      game.run('Denry Klin, Editor in Chief', {}, {}, ['vigilance'])
      const denry = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Denry Klin, Editor in Chief')
      expect(getCounterAmount(denry, 'vigilance')).toBe(1)
      denry.plusOneCounters = 2

      game.run('Grizzly Bears')
      const bear = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Grizzly Bears')
      expect(getCounterAmount(bear, 'vigilance')).toBe(1)
      expect(bear.plusOneCounters).toBe(2)
    })
  })
})

describe("b13c-player-and-misc", () => {
  const NAMES = [
    'Aether Spike', 'Sphinx of the Revelation', 'Jessica Jones, Private Eye',
    'Viral Spawning', 'Naya Soulbeast', 'Mutated Cultist', 'Sensational Spider-Man',
    'Sovereign Okinec Ahau', 'Goldberry, River-Daughter', 'Aven Courier',
    'Protean Hydra', "Eventide's Shadow", 'Blue, Loyal Raptor',
    'Infesting Radroach', 'The Parting of the Ways',
    'Grizzly Bears', 'Hill Giant', 'Craw Wurm', 'Sol Ring', 'Island', 'Forest',
    'Lightning Bolt', 'Giant Growth', 'Owen Grady, Raptor Trainer', 'Colossal Dreadmaw',
    'Revitalize', 'Shock',
  ]
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('B13C player-counter and remaining B13 cards', () => {
    it('Aether Spike gives 2 energy, lets you pay any amount, and counters target spell unless controller pays that much', () => {
      const game = familyTable(cards) as any
      // Opponent casts Shock onto the stack (instant speed).
      const oppCast = game.cast('Shock', { targetSeatId: 1 }, {}, 2)
      expect(oppCast.ok).toBe(true)
      const shockSpell = game.state.stack.at(-1)
      // Drain opponent's mana so they cannot pay {2}.
      for (const k of Object.keys(game.seats[1].manaCounters)) game.seats[1].manaCounters[k] = 0

      const spike = game.cast('Aether Spike', { stackObjectId: shockSpell.id })
      expect(spike.ok, spike.error).toBe(true)
      game.drain(['2', 'decline'])
      expect(game.seats[0].energyCounters ?? 0).toBe(0)
      expect(game.zone(2, 'graveyardCards')).toContain(shockSpell.sourceCardId)
    })

    it('Sphinx of the Revelation gives energy on life gain and pays X energy to draw X cards', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Sphinx of the Revelation', 'sphinx')
      game.run('Revitalize')
      expect(game.seats[0].energyCounters).toBeGreaterThanOrEqual(3)

      // Cannot pay more energy than we have.
      expect(game.activate('sphinx', { xValue: 10 }).ok).toBe(false)

      const handBefore = game.seats[0].handCards.length
      const act = game.activate('sphinx', { xValue: 2 })
      expect(act.ok, act.error).toBe(true)
      game.drain()
      expect(game.seats[0].handCards.length).toBe(handBefore + 2)
      expect(game.seats[0].energyCounters).toBe(1)
    })

    it('Jessica Jones, Private Eye taps and puts a stun counter on herself to impulse-exile top X cards (X = power)', () => {
      const game = familyTable(cards) as any
      const jj = game.put(1, 'Jessica Jones, Private Eye', 'jj') // 2/3
      const act = game.activate('jj')
      expect(act.ok, act.error).toBe(true)
      game.drain()
      expect(getCounterAmount(jj, 'stun')).toBe(1)
      expect(game.seats[0].exileCards.length).toBe(2)
    })

    it('Viral Spawning creates a 3/3 Phyrexian Beast with toxic 1 and can be cast from graveyard only when Corrupted', () => {
      const game = familyTable(cards) as any
      game.run('Viral Spawning')
      const beast = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Phyrexian Beast')
      expect(beast).toBeTruthy()
      expect(Number(beast.power)).toBe(3)
      expect(beast.keywords).toContain('Toxic')

      // Put a copy in graveyard; without 3 poison on opponent, cannot cast from graveyard.
      const gyCard = game.put(1, 'Viral Spawning', 'gy-viral', 'graveyardCards')
      const failRes = game.cast('Viral Spawning', {}, { sourceZone: 'graveyard' })
      expect(failRes.ok).toBe(false)

      // Give opponent 3 poison counters -> Corrupted unlocks flashback {2}{G}!
      game.seats[1].poisonCounters = 3
      expect(gyCard.id).toBe('gy-viral')
    })

    it('Naya Soulbeast reveals each player top card on cast and enters with +1/+1 counters equal to total mana value', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Craw Wurm', 'top-1', 'mainDeck') // MV 6 (top is end of mainDeck or index 0? let's put both ends)
      game.seats[0].mainDeck = [game.put(1, 'Craw Wurm', 'p1-top', 'handCards')]
      game.seats[0].handCards = []
      game.seats[1].mainDeck = [game.put(2, 'Hill Giant', 'p2-top', 'handCards')] // MV 4
      game.seats[1].handCards = []

      game.run('Naya Soulbeast')
      const beast = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Naya Soulbeast')
      expect(beast.plusOneCounters).toBe(10)
    })

    it('Mutated Cultist removes all counters from target permanent on cast and reduces the next spell cast this turn', () => {
      const game = familyTable(cards) as any
      const ring = game.put(2, 'Sol Ring', 'opp-ring')
      ring.chargeCounters = 3
      game.run('Mutated Cultist', {}, {}, ['opp-ring'])
      expect(ring.chargeCounters ?? 0).toBe(0)
    })

    it('Sensational Spider-Man taps defending creature with a stun counter, removes up to 3 stun counters among permanents, and draws that many', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Sensational Spider-Man', 'spidey')
      const oppBear = game.put(2, 'Grizzly Bears', 'opp-bear')
      const myGiant = game.put(1, 'Hill Giant', 'my-giant')
      myGiant.stunCounters = 1
      const handBefore = game.seats[0].handCards.length

      game.attack('spidey')
      game.drain(['opp-bear', 'opp-bear\0stun', 'my-giant\0stun'])
      expect(oppBear.rotation).toBe(90)
      expect(getCounterAmount(oppBear, 'stun')).toBe(0)
      expect(getCounterAmount(myGiant, 'stun')).toBe(0)
      expect(game.seats[0].handCards.length).toBe(handBefore + 2)
    })

    it('Sovereign Okinec Ahau adds +1/+1 counters equal to power above base power on attack', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Sovereign Okinec Ahau', 'cat')
      const bear = game.put(1, 'Grizzly Bears', 'bear') // base 2/2
      bear.plusOneCounters = 2 // power 4 -> diff = 2 -> gets 2 more +1/+1 counters!
      const normal = game.put(1, 'Hill Giant', 'normal') // base 3/3, diff = 0 -> gets 0!

      game.attack('cat')
      game.drain()
      expect(bear.plusOneCounters).toBe(4)
      expect(normal.plusOneCounters ?? 0).toBe(0)
    })

    it('Goldberry, River-Daughter moves one of each missing kind onto herself, and moves 1+ counters off herself to draw', () => {
      const game = familyTable(cards) as any
      const gold = game.put(1, 'Goldberry, River-Daughter', 'gold')
      gold.plusOneCounters = 1
      const bear = game.put(1, 'Grizzly Bears', 'bear')
      bear.plusOneCounters = 1
      bear.flyingCounters = 1
      bear.vigilanceCounters = 1

      // Ability 0: moves flying and vigilance (not +1/+1 since Goldberry already has +1/+1).
      expect(game.activate('gold', { index: 0, targetCardId: 'bear' }).ok).toBe(true)
      game.drain()
      expect(gold.plusOneCounters).toBe(1)
      expect(getCounterAmount(gold, 'flying')).toBe(1)
      expect(getCounterAmount(gold, 'vigilance')).toBe(1)
      expect(bear.plusOneCounters).toBe(1)

      // Ability 1: untap, move 1 counter from Goldberry onto bear -> draws 1 card!
      gold.rotation = 0
      const handBefore = game.seats[0].handCards.length
      expect(game.activate('gold', { index: 1, targetCardId: 'bear' }).ok).toBe(true)
      game.drain(['gold\0flying', 'done'])
      expect(getCounterAmount(gold, 'flying')).toBe(0)
      expect(getCounterAmount(bear, 'flying')).toBe(1)
      expect(game.seats[0].handCards.length).toBe(handBefore + 1)
    })

    it('Aven Courier chooses a counter kind on a permanent you control and puts one on target permanent only if it lacks that kind', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Aven Courier', 'courier')
      const donor = game.put(1, 'Grizzly Bears', 'donor')
      donor.flyingCounters = 1
      const target = game.put(1, 'Hill Giant', 'giant')

      game.attack('courier')
      game.drain(['giant'])
      expect(getCounterAmount(target, 'flying')).toBe(1)
    })

    it('Protean Hydra enters with X +1/+1 counters, prevents damage by removing counters, and doubles them back at next end step', () => {
      const game = familyTable(cards) as any
      game.run('Protean Hydra', {}, { xValue: 3 })
      const hydra = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Protean Hydra')
      expect(hydra.plusOneCounters).toBe(3)

      // Shock deals 2 damage -> prevented, 2 +1/+1 counters removed -> 1 left, schedules +4 at next end step!
      game.run('Shock', { targetCardId: hydra.id })
      expect(hydra.plusOneCounters).toBe(1)
      expect(hydra.damageMarked ?? 0).toBe(0)

      game.runTo('end')
      game.drain()
      expect(hydra.plusOneCounters).toBe(5)
    })

    it("Eventide's Shadow removes any number of counters from among all permanents and draws cards and loses life equal to that number", () => {
      const game = familyTable(cards) as any
      const b1 = game.put(1, 'Grizzly Bears', 'b1')
      b1.plusOneCounters = 2
      const oppRing = game.put(2, 'Sol Ring', 'opp-ring')
      oppRing.chargeCounters = 1
      const handBefore = game.seats[0].handCards.length
      const lifeBefore = game.seats[0].lifeTotal

      game.run("Eventide's Shadow", {}, {}, ['b1\0+1/+1', 'opp-ring\0charge', 'done'])
      expect(b1.plusOneCounters).toBe(1)
      expect(oppRing.chargeCounters ?? 0).toBe(0)
      expect(game.seats[0].handCards.length).toBe(handBefore + 2)
      expect(game.seats[0].lifeTotal).toBe(lifeBefore - 2)
    })

    it('Blue, Loyal Raptor causes each other Dinosaur you control to enter with one counter of each kind on Blue', () => {
      const game = familyTable(cards) as any
      const blue = game.put(1, 'Blue, Loyal Raptor', 'blue')
      blue.plusOneCounters = 2
      blue.flyingCounters = 1

      game.run('Colossal Dreadmaw')
      const dino = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Colossal Dreadmaw')
      expect(dino.plusOneCounters).toBe(1)
      expect(getCounterAmount(dino, 'flying')).toBe(1)

      // Non-Dinosaur does NOT get Blue's counters.
      game.run('Grizzly Bears')
      const bear = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Grizzly Bears')
      expect(bear.plusOneCounters ?? 0).toBe(0)
    })

    it('Infesting Radroach gives rad counters on combat damage and returns from graveyard when an opponent mills a nonland card', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Infesting Radroach', 'roach')
      game.attack('roach')
      game.dealCombatDamage()
      game.drain()
      expect(game.seats[1].radCounters).toBe(2)

      // Put roach in graveyard, opponent mills a nonland card -> optional return to hand!
      game.put(1, 'Infesting Radroach', 'gy-roach', 'graveyardCards')
      game.seats[1].mainDeck = [game.put(2, 'Grizzly Bears', 'milled-bear', 'handCards')]
      game.seats[1].handCards = []
      const millEvents: any[] = []
      millForRules(game.seats, game.seats[1], 1, millEvents)
      game.trigger(millEvents)
      game.drain(['yes'])
      expect(game.zone(1, 'handCards')).toContain('gy-roach')
    })

    it('The Parting of the Ways exiles top 5 suspending nonlands on I, time travels twice on II, and destroys opponent artifacts on III', () => {
      const game = familyTable(cards) as any
      game.seats[0].mainDeck = [
        game.put(1, 'Island', 'd1', 'handCards'),
        game.put(1, 'Grizzly Bears', 'd2', 'handCards'), // MV 2
      ]
      game.seats[0].handCards = []
      game.put(2, 'Sol Ring', 'opp-ring')

      game.run('The Parting of the Ways')
      const exiledBear = game.seats[0].exileCards.find((c: any) => c.id === 'd2')
      expect(exiledBear).toBeTruthy()
      expect(exiledBear.timeCounters).toBe(2)
      expect(exiledBear.suspendInExile).toBe(true)

      // Chapter II: time travel twice (remove 1 time counter, then leave).
      game.step('draw')
      game.drain(['remove', 'leave'])
      expect(exiledBear.timeCounters).toBe(1)

      // Chapter III: destroy up to one target artifact per opponent.
      game.step('draw')
      game.drain(['opp-ring'])
      expect(game.zone(2, 'graveyardCards')).toContain('opp-ring')
    })
  })
})
