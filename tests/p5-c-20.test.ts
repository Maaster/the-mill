// Consolidated test suite (6 original files).
import '../server/engine/index.mjs'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { advanceCombatStep, declareAttacker } from '../server/combat-rules.mjs'
import { defaultRandomInt, resetRandomIntForTests, setRandomIntForTests } from '../server/engine/random.mjs'
import { findBattlefieldCard } from '../server/rules-characteristics.mjs'
import { destroyCreatureForRules } from '../server/rules-state/rules-destruction.mjs'
import { activateLandAbility, createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveInspection, resolveLandcycling } from '../server/table/library-actions.mjs'
import { table as makeTable, table } from './support/c3-table'
import { loadCommanderCardMap } from './support/game-fixtures'

describe("c21a-authored-planeswalkers", () => {
  // C21A: authored planeswalkers (loyalty abilities as activated abilities, as in C10C).
  let cards: Map<string, any>
  const NAMES = ['Archangel Elspeth', 'Gideon, Martial Paragon', 'Gideon, Ally of Zendikar', 'Huatli, Dinosaur Knight', 'Davriel, Rogue Shadowmage',
    'Oko, the Trickster', 'Nissa Revane', 'Liliana, the Necromancer', 'Jaya, Venerated Firemage', "Nissa's Chosen", 'Lightning Bolt', 'Shock', 'Grizzly Bears', 'Llanowar Elves', 'Island', 'Forest', 'Sol Ring', 'Pteramander', 'Mountain']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => makeTable(cards)
  // Answer pending choices: every object offered, or "yes", or the first option.
  const answerFirst = (game: any) => {
    for (let guard = 0; guard < 5 && game.state.pendingKeywordChoice; guard += 1) {
      const choice = game.state.pendingKeywordChoice
      const decision = choice.decision ?? {}
      const options = decision.options ?? choice.options ?? []
      if (decision.type === 'chooseObjects') game.answer(choice.chooserSeatId, { cardIds: options.slice(0, decision.max ?? 1).map((option: any) => option.id) })
      else game.answer(choice.chooserSeatId, { value: String(options[0]?.value ?? 'yes') })
    }
  }
  const activateWith = (game: any, cardId: string, index: number, targetCardId?: string, secondTargetCardId?: string, targetSeatId?: number) =>
    activateLandAbility(game.seats, game.state, 1, cardId, index, targetCardId, undefined, targetSeatId, undefined, undefined, undefined,
      undefined, undefined, undefined, secondTargetCardId) as any
  // Take the cards from a pending library search, then decline the rest of an "any number" search.
  const searchFor = (game: any, ids: string[]) => {
    for (const id of ids) {
      const found = resolveLandcycling(game.seats[0], id, undefined, false, game.state, game.seats)
      expect(found.ok, found.error).toBe(true)
    }
    if (game.seats[0].pendingLandcycling) resolveLandcycling(game.seats[0], null, undefined, true, game.state, game.seats)
  }
  const walker = (game: any, name: string, id: string, loyalty: number, seatId = 1) => {
    const card = game.put(seatId, name, id)
    card.numberCounter = loyalty
    return card
  }
  const dino = (game: any, id: string, seatId = 1) => {
    const card = game.put(seatId, 'Grizzly Bears', id)
    card.type_line = 'Creature — Dinosaur'
    return card
  }

  describe('C21A planeswalker spells', () => {
    it('casts each card for its mana cost', () => {
      for (const [name, cost] of [['Archangel Elspeth', { white: 7 }], ['Gideon, Martial Paragon', { white: 8 }], ['Gideon, Ally of Zendikar', { white: 7 }],
        ['Huatli, Dinosaur Knight', { red: 8, white: 8 }], ['Davriel, Rogue Shadowmage', { black: 8 }], ['Oko, the Trickster', { green: 8, blue: 8 }], ['Nissa Revane', { green: 7 }],
        ['Liliana, the Necromancer', { black: 7 }], ['Jaya, Venerated Firemage', { red: 8 }]] as const) {
        const game = table()
        const casted = game.cast(1, name, 'card')
        expect(casted?.ok, `${name}: ${casted?.error}`).toBe(true)
        expect(game.seats[0].manaCounters, name).toMatchObject(cost)
        game.resolve()
        expect(game.ids(game.seats[0].battlefieldCards), name).toContain('card')
      }
    })
  })

  describe('Archangel Elspeth', () => {
    it('+1 makes a 1/1 lifelink Soldier', () => {
      const game = table()
      const elspeth = walker(game, 'Archangel Elspeth', 'elspeth', 4)
      expect(game.activate('elspeth', { index: 0 }).ok).toBe(true)
      game.resolve()
      expect(elspeth.numberCounter).toBe(5)
      const soldier = game.seats[0].battlefieldCards.find((card: any) => /Soldier/.test(card.type_line ?? card.name))
      expect(soldier).toBeDefined()
      expect(game.view(soldier)).toMatchObject({ power: 1, toughness: 1 })
      expect(JSON.stringify(game.view(soldier))).toMatch(/Lifelink/i)
    })
    it('-2 puts two counters on a creature, makes it an Angel with flying', () => {
      const game = table()
      const elspeth = walker(game, 'Archangel Elspeth', 'elspeth', 4)
      const bear = game.put(2, 'Grizzly Bears', 'bear')
      expect(game.activate('elspeth', { index: 1, targetCardId: 'bear' }).ok).toBe(true)
      game.resolve()
      expect(elspeth.numberCounter).toBe(2)
      expect(game.view(bear)).toMatchObject({ power: 4, toughness: 4 })
      expect(JSON.stringify(game.view(bear))).toMatch(/Angel/)
      expect(JSON.stringify(game.view(bear))).toMatch(/Flying/i)
    })
    it('-6 returns nonland permanent cards with mana value 3 or less from your graveyard only', () => {
      const game = table()
      const elspeth = walker(game, 'Archangel Elspeth', 'elspeth', 6)
      game.put(1, 'Grizzly Bears', 'bear', 'graveyardCards')
      game.put(1, 'Sol Ring', 'ring', 'graveyardCards')
      game.put(1, 'Island', 'island', 'graveyardCards')
      const big = game.put(1, 'Grizzly Bears', 'big', 'graveyardCards')
      big.cmc = 5
      game.put(2, 'Llanowar Elves', 'theirs', 'graveyardCards')
      expect(game.activate('elspeth', { index: 2 }).ok).toBe(true)
      game.resolve()
      expect(elspeth.numberCounter).toBe(0)
      expect(game.ids(game.seats[0].battlefieldCards)).toEqual(expect.arrayContaining(['bear', 'ring']))
      expect(game.ids(game.seats[0].graveyardCards).sort()).toEqual(['big', 'elspeth', 'island']) // Elspeth herself is at 0 loyalty
      expect(game.ids(game.seats[1].graveyardCards)).toEqual(['theirs'])
    })
  })

  describe('Gideon, Martial Paragon', () => {
    it('+2 untaps your creatures and gives them +1/+1', () => {
      const game = table()
      const gideon = walker(game, 'Gideon, Martial Paragon', 'gideon', 3)
      const bear = game.put(1, 'Grizzly Bears', 'bear')
      bear.rotation = 90
      const theirs = game.put(2, 'Grizzly Bears', 'theirs')
      theirs.rotation = 90
      expect(game.activate('gideon', { index: 0 }).ok).toBe(true)
      game.resolve()
      expect(gideon.numberCounter).toBe(5)
      expect(bear.rotation).toBe(0)
      expect(theirs.rotation).toBe(90)
      expect(game.view(bear)).toMatchObject({ power: 3, toughness: 3 })
      expect(game.view(theirs)).toMatchObject({ power: 2, toughness: 2 })
    })
    it('0 makes Gideon a 5/5 indestructible creature that is still a planeswalker', () => {
      const game = table()
      walker(game, 'Gideon, Martial Paragon', 'gideon', 3)
      expect(game.activate('gideon', { index: 1 }).ok).toBe(true)
      game.resolve()
      const view = game.view(game.onBattlefield(1, 'gideon'))
      expect(view).toMatchObject({ power: 5, toughness: 5 })
      expect(view.typeLine ?? view.type_line).toMatch(/Creature/)
      expect(view.typeLine ?? view.type_line).toMatch(/Planeswalker/)
      expect(view.typeLine ?? view.type_line).toMatch(/Human Soldier/)
      expect(JSON.stringify(view)).toMatch(/Indestructible/i)
    })
    it('-10 pumps your creatures and taps the opponents\'', () => {
      const game = table()
      walker(game, 'Gideon, Martial Paragon', 'gideon', 10)
      const bear = game.put(1, 'Grizzly Bears', 'bear')
      const theirs = game.put(2, 'Grizzly Bears', 'theirs')
      expect(game.activate('gideon', { index: 2 }).ok).toBe(true)
      game.resolve()
      expect(game.view(bear)).toMatchObject({ power: 4, toughness: 4 })
      expect(theirs.rotation).toBe(90)
      expect(bear.rotation).toBe(0)
    })
    it('can\'t pay more loyalty than it has', () => {
      const game = table()
      walker(game, 'Gideon, Martial Paragon', 'gideon', 9)
      expect(game.activate('gideon', { index: 2 }).ok).toBe(false)
    })
  })

  describe('Gideon, Ally of Zendikar', () => {
    it('+1 makes him a 5/5 Human Soldier Ally creature', () => {
      const game = table()
      const gideon = walker(game, 'Gideon, Ally of Zendikar', 'gideon', 4)
      expect(game.activate('gideon', { index: 0 }).ok).toBe(true)
      game.resolve()
      expect(gideon.numberCounter).toBe(5)
      const view = game.view(gideon)
      expect(view).toMatchObject({ power: 5, toughness: 5 })
      expect(view.typeLine ?? view.type_line).toMatch(/Human Soldier Ally/)
      expect(view.typeLine ?? view.type_line).toMatch(/Planeswalker/)
    })
    it('0 makes a 2/2 Knight Ally and -4 gives an emblem: your creatures get +1/+1 for good', () => {
      const game = table()
      const gideon = walker(game, 'Gideon, Ally of Zendikar', 'gideon', 4)
      expect(game.activate('gideon', { index: 1 }).ok).toBe(true)
      game.resolve()
      const knight = game.seats[0].battlefieldCards.find((card: any) => /Knight/.test(card.type_line ?? ''))
      expect(knight).toBeDefined()
      expect(game.view(knight)).toMatchObject({ power: 2, toughness: 2 })
      game.state.turnNumber += 2
      expect(game.activate('gideon', { index: 2 }).ok).toBe(true)
      game.resolve()
      expect(gideon.numberCounter).toBe(0)
      expect(game.view(knight)).toMatchObject({ power: 3, toughness: 3 })
      const theirs = game.put(2, 'Grizzly Bears', 'theirs')
      expect(game.view(theirs)).toMatchObject({ power: 2, toughness: 2 })
    })
  })

  describe('Huatli, Dinosaur Knight', () => {
    it('+2 puts two counters on a Dinosaur you control, and refuses a non-Dinosaur', () => {
      const game = table()
      const huatli = walker(game, 'Huatli, Dinosaur Knight', 'huatli', 4)
      const rex = dino(game, 'rex')
      game.put(1, 'Llanowar Elves', 'elf')
      expect(game.activate('huatli', { index: 0, targetCardIds: ['elf'] }).ok).toBe(false)
      expect(game.activate('huatli', { index: 0, targetCardIds: ['rex'] }).ok).toBe(true)
      game.resolve()
      expect(huatli.numberCounter).toBe(6)
      expect(game.view(rex)).toMatchObject({ power: 4, toughness: 4 })
    })
    it('-3 has your Dinosaur deal damage equal to its power to a creature you don\'t control', () => {
      const game = table()
      const huatli = walker(game, 'Huatli, Dinosaur Knight', 'huatli', 4)
      const rex = dino(game, 'rex')
      rex.power = 3
      rex.toughness = 3
      game.put(2, 'Llanowar Elves', 'theirs')
      game.put(1, 'Llanowar Elves', 'mine')
      expect(activateWith(game, 'huatli', 1, 'rex', 'mine').ok).toBe(false)
      expect(activateWith(game, 'huatli', 1, 'mine', 'theirs').ok).toBe(false) // not a Dinosaur
      const attempt = activateWith(game, 'huatli', 1, 'rex', 'theirs')
      expect(attempt.ok, attempt.error).toBe(true)
      game.resolve()
      expect(huatli.numberCounter).toBe(1)
      expect(game.ids(game.seats[1].graveyardCards)).toContain('theirs')
    })
    it('-7 gives your Dinosaurs +4/+4 until end of turn', () => {
      const game = table()
      walker(game, 'Huatli, Dinosaur Knight', 'huatli', 7)
      const rex = dino(game, 'rex')
      const bear = game.put(1, 'Grizzly Bears', 'bear')
      expect(game.activate('huatli', { index: 2 }).ok).toBe(true)
      game.resolve()
      expect(game.view(rex)).toMatchObject({ power: 6, toughness: 6 })
      expect(game.view(bear)).toMatchObject({ power: 2, toughness: 2 })
    })
  })

  describe('Davriel, Rogue Shadowmage', () => {
    it('-1 makes a target player discard a card', () => {
      const game = table()
      const davriel = walker(game, 'Davriel, Rogue Shadowmage', 'davriel', 3)
      game.put(2, 'Island', 'held', 'handCards')
      expect(activateWith(game, 'davriel', 0, undefined, undefined, 2).ok).toBe(true)
      game.resolve()
      answerFirst(game)
      expect(davriel.numberCounter).toBe(2)
      expect(game.ids(game.seats[1].graveyardCards)).toContain('held')
    })
    it('deals 2 damage to an opponent with one or fewer cards in hand at their upkeep, but not with two', () => {
      const game = table()
      walker(game, 'Davriel, Rogue Shadowmage', 'davriel', 3)
      game.state.activeSeatId = 2
      game.put(2, 'Island', 'a', 'handCards')
      game.trigger([{ type: 'turn-upkeep-begins', seatId: 2 }])
      game.resolve()
      expect(game.seats[1].lifeTotal).toBe(18)
      game.put(2, 'Island', 'b', 'handCards')
      game.trigger([{ type: 'turn-upkeep-begins', seatId: 2 }])
      expect(game.state.stack.length).toBe(0)
      expect(game.seats[1].lifeTotal).toBe(18)
    })
    it('does not trigger on its controller\'s upkeep', () => {
      const game = table()
      walker(game, 'Davriel, Rogue Shadowmage', 'davriel', 3)
      game.trigger([{ type: 'turn-upkeep-begins', seatId: 1 }])
      expect(game.state.stack.length).toBe(0)
    })
  })

  describe('Oko, the Trickster', () => {
    it('+1 puts two counters on a creature you control', () => {
      const game = table()
      const oko = walker(game, 'Oko, the Trickster', 'oko', 4)
      const bear = game.put(1, 'Grizzly Bears', 'bear')
      expect(game.activate('oko', { index: 0, targetCardIds: ['bear'] }).ok).toBe(true)
      game.resolve()
      expect(oko.numberCounter).toBe(5)
      expect(game.view(bear)).toMatchObject({ power: 4, toughness: 4 })
    })
    it('0 makes Oko a copy of a creature you control', () => {
      const game = table()
      const oko = walker(game, 'Oko, the Trickster', 'oko', 4)
      game.put(1, 'Llanowar Elves', 'elf')
      game.put(2, 'Grizzly Bears', 'theirs')
      expect(game.activate('oko', { index: 1, targetCardId: 'theirs' }).ok).toBe(false)
      expect(game.activate('oko', { index: 1, targetCardId: 'elf' }).ok).toBe(true)
      game.resolve()
      expect(oko.numberCounter).toBe(4)
      expect(game.view(oko)).toMatchObject({ power: 1, toughness: 1 })
    })
    it('-7 makes your creatures 10/10 with trample until end of turn', () => {
      const game = table()
      walker(game, 'Oko, the Trickster', 'oko', 7)
      const bear = game.put(1, 'Grizzly Bears', 'bear')
      const theirs = game.put(2, 'Grizzly Bears', 'theirs')
      expect(game.activate('oko', { index: 2 }).ok).toBe(true)
      game.resolve()
      expect(game.view(bear)).toMatchObject({ power: 10, toughness: 10 })
      expect(JSON.stringify(game.view(bear))).toMatch(/Trample/i)
      expect(game.view(theirs)).toMatchObject({ power: 2, toughness: 2 })
    })
  })

  describe('Nissa Revane', () => {
    const elf = (game: any, id: string, seatId = 1) => {
      const card = game.put(seatId, 'Llanowar Elves', id)
      return card
    }
    it('+1 searches your library for a card named Nissa\'s Chosen and puts it onto the battlefield', () => {
      const game = table()
      const nissa = walker(game, 'Nissa Revane', 'nissa', 3)
      game.put(1, "Nissa's Chosen", 'chosen', 'mainDeck')
      expect(game.activate('nissa', { index: 0 }).ok).toBe(true)
      expect(game.resolve()).toMatchObject({ pendingLibrarySearch: true })
      expect(game.seats[0].pendingLandcycling.candidateCardIds).toEqual(['chosen'])
      searchFor(game, ['chosen'])
      expect(nissa.numberCounter).toBe(4)
      expect(game.ids(game.seats[0].battlefieldCards)).toContain('chosen')
    })
    it('+1 gains 2 life for each Elf you control (none gives none)', () => {
      const game = table()
      const nissa = walker(game, 'Nissa Revane', 'nissa', 3)
      expect(game.activate('nissa', { index: 1 }).ok).toBe(true)
      game.resolve()
      expect(game.seats[0].lifeTotal).toBe(20)
      game.state.turnNumber += 2
      elf(game, 'elf1')
      elf(game, 'elf2')
      elf(game, 'theirs', 2)
      game.put(1, 'Grizzly Bears', 'bear')
      expect(game.activate('nissa', { index: 1 }).ok).toBe(true)
      game.resolve()
      expect(game.seats[0].lifeTotal).toBe(24)
      expect(nissa.numberCounter).toBe(5)
    })
    it('-7 puts every Elf creature card from your library onto the battlefield', () => {
      const game = table()
      walker(game, 'Nissa Revane', 'nissa', 7)
      game.put(1, 'Llanowar Elves', 'elfA', 'mainDeck')
      game.put(1, 'Llanowar Elves', 'elfB', 'mainDeck')
      game.put(1, 'Grizzly Bears', 'bearA', 'mainDeck')
      expect(game.activate('nissa', { index: 2 }).ok).toBe(true)
      expect(game.resolve()).toMatchObject({ pendingLibrarySearch: true })
      expect(game.seats[0].pendingLandcycling.candidateCardIds.sort()).toEqual(['elfA', 'elfB'])
      searchFor(game, ['elfA', 'elfB'])
      expect(game.ids(game.seats[0].battlefieldCards)).toEqual(expect.arrayContaining(['elfA', 'elfB']))
      expect(game.ids(game.seats[0].battlefieldCards)).not.toContain('bearA')
      expect(game.ids(game.seats[0].mainDeck)).toContain('bearA')
    })
  })

  describe('Liliana, the Necromancer', () => {
    it('+1 makes a target player lose 2 life', () => {
      const game = table()
      const liliana = walker(game, 'Liliana, the Necromancer', 'liliana', 3)
      expect(activateWith(game, 'liliana', 0, undefined, undefined, 2).ok).toBe(true)
      game.resolve()
      expect(liliana.numberCounter).toBe(4)
      expect(game.seats[1].lifeTotal).toBe(18)
    })
    it('-1 returns a creature card from your graveyard to your hand, not a noncreature card or one in an opponent\'s graveyard', () => {
      const game = table()
      const liliana = walker(game, 'Liliana, the Necromancer', 'liliana', 3)
      game.put(1, 'Grizzly Bears', 'bear', 'graveyardCards')
      game.put(1, 'Sol Ring', 'ring', 'graveyardCards')
      game.put(2, 'Llanowar Elves', 'theirs', 'graveyardCards')
      expect(game.activate('liliana', { index: 1, targetCardId: 'ring' }).ok).toBe(false)
      expect(game.activate('liliana', { index: 1, targetCardId: 'theirs' }).ok).toBe(false)
      expect(game.activate('liliana', { index: 1, targetCardId: 'bear' }).ok).toBe(true)
      game.resolve()
      expect(liliana.numberCounter).toBe(2)
      expect(game.ids(game.seats[0].handCards)).toContain('bear')
    })
    it('-7 destroys up to two creatures and reanimates up to two creature cards from graveyards under your control', () => {
      const game = table()
      walker(game, 'Liliana, the Necromancer', 'liliana', 7)
      game.put(2, 'Grizzly Bears', 'victim1')
      game.put(2, 'Llanowar Elves', 'victim2')
      game.put(1, 'Grizzly Bears', 'old', 'graveyardCards')
      expect(game.activate('liliana', { index: 2, targetCardIds: ['victim1', 'victim2'] }).ok).toBe(true)
      game.resolve()
      expect(game.ids(game.seats[1].graveyardCards)).toEqual(expect.arrayContaining(['victim1', 'victim2']))
      answerFirst(game)
      const mine = game.ids(game.seats[0].battlefieldCards)
      expect(mine.filter((id: string) => ['victim1', 'victim2', 'old'].includes(id))).toHaveLength(2)
      expect(game.ids(game.seats[1].battlefieldCards)).not.toContain('victim1')
    })
  })

  describe('Jaya, Venerated Firemage', () => {
    it('another red source you control deals 1 extra damage, an opponent\'s does not', () => {
      const game = table()
      game.view(walker(game, 'Jaya, Venerated Firemage', 'jaya', 5)) // refreshes the battlefield's rule effects
      expect(game.cast(1, 'Shock', 'shock', { targetSeatId: 2 })?.ok).toBe(true)
      game.resolve()
      expect(game.seats[1].lifeTotal).toBe(17)
      expect(game.cast(2, 'Shock', 'theirs', { targetSeatId: 1 })?.ok).toBe(true)
      game.resolve()
      expect(game.seats[0].lifeTotal).toBe(18)
    })
    it('-2 deals 2 damage to any target, and Jaya herself is not boosted', () => {
      const game = table()
      const jaya = walker(game, 'Jaya, Venerated Firemage', 'jaya', 5)
      game.view(jaya) // refreshes the battlefield's rule effects
      expect(activateWith(game, 'jaya', 0, undefined, undefined, 2).ok).toBe(true)
      game.resolve()
      expect(jaya.numberCounter).toBe(3)
      expect(game.seats[1].lifeTotal).toBe(18)
    })
  })
})

describe("c21b-authored-leftovers", () => {
  // C21B: authored creatures and enchantments from the leftover cards of the C1–C15 pools.
  let cards: Map<string, any>
  const NAMES = ['Gixian Infiltrator', 'Backstreet Bruiser', 'Havoc Festival', 'Freyalise Supplicant', 'Malfegor', 'Banshee',
    'Grizzly Bears', 'Llanowar Elves', 'Island', 'Forest', 'Sol Ring', 'Goblin Piker', 'Savannah Lions', 'Lightning Helix', 'Mountain', 'Plains', 'Contact Other Plane', "Nissa's Revelation", 'Brace for Impact', 'Kitchen Finks', 'Lightning Bolt',
    'Bilbo, Birthday Celebrant', 'Tainted Remedy', 'Soul Conduit', 'Sulfuric Vortex']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  afterEach(() => { vi.restoreAllMocks() })
  const table = () => makeTable(cards)
  // Answer pending choices: every object offered (up to the maximum), or "yes", or the first option.
  const answerFirst = (game: any) => {
    for (let guard = 0; guard < 8 && game.state.pendingKeywordChoice; guard += 1) {
      const choice = game.state.pendingKeywordChoice
      const decision = choice.decision ?? {}
      const options = decision.options ?? choice.options ?? []
      if (decision.type === 'chooseObjects') game.answer(choice.chooserSeatId, { cardIds: options.slice(0, decision.max ?? 1).map((option: any) => option.id) })
      else game.answer(choice.chooserSeatId, { value: String(options[0]?.value ?? 'yes') })
    }
  }
  // A scry: keep every card on top, then let the program go on with the rest of its steps.
  const finishScry = (game: any) => {
    const seat = game.seats.find((candidate: any) => candidate.pendingInspection)
    expect(seat, 'a scry is waiting').toBeDefined()
    const count = seat.pendingInspectionCount ?? 1
    expect(resolveInspection(seat, Array(count).fill('top'), [...Array(count).keys()]).ok).toBe(true)
    delete game.state.pendingInspectionSeatId
    delete game.state.pendingInspectionStackObjectId
    game.resolve()
    return count
  }
  const rolls = (sides: number, result: number) => vi.spyOn(Math, 'random').mockImplementation(() => (result - 0.5) / sides)
  const library = (game: any, name: string, count: number) => {
    game.seats[0].mainDeck = Array.from({ length: count }, (_, index) => game.put(1, name, `lib-${index}`, 'mainDeck'))
    game.seats[0].mainDeck.forEach((card: any, index: number) => { card.id = `lib-${index}` })
  }
  const run = (game: any, cardId: string, options: { index?: number, targetCardId?: string, targetSeatId?: number, targetSeatIds?: number[], xValue?: number, costPayments?: any[] } = {}) => {
    const args: any[] = new Array(31).fill(undefined)
    args[0] = game.seats
    args[1] = game.state
    args[2] = 1
    args[3] = cardId
    args[4] = options.index ?? 0
    args[5] = options.targetCardId
    args[6] = options.xValue
    args[7] = options.targetSeatId
    args[20] = options.targetSeatIds
    args[28] = options.costPayments
    return (activateLandAbility as any)(...args) as any
  }

  describe('C21B spells', () => {
    it('casts each card for its mana cost', () => {
      for (const [name, cost] of [['Gixian Infiltrator', { black: 8 }], ['Backstreet Bruiser', { blue: 8 }], ['Havoc Festival', { black: 8, red: 8 }],
        ['Freyalise Supplicant', { green: 8 }], ['Malfegor', { black: 7, red: 7 }], ['Banshee', { black: 7 }]] as const) {
        const game = table()
        const casted = game.cast(1, name, 'card')
        expect(casted?.ok, `${name}: ${casted?.error}`).toBe(true)
        expect(game.seats[0].manaCounters, name).toMatchObject(cost)
        game.resolve()
        expect(game.ids(game.seats[0].battlefieldCards), name).toContain('card')
      }
    })
  })

  describe('Gixian Infiltrator and Freyalise Supplicant', () => {
    const freyalise = (game: any, creature: any, target: { targetSeatId?: number, targetCardId?: string }) => {
      return run(game, 'frey', { ...target, costPayments: [{ cardIds: [creature.id] }] })
    }
    it('Freyalise deals half the sacrificed creature\'s power rounded down, and Infiltrator gets a counter for the sacrifice', () => {
      const game = table()
      const infiltrator = game.put(1, 'Gixian Infiltrator', 'gix')
      game.put(1, 'Freyalise Supplicant', 'frey')
      const piker = game.put(1, 'Goblin Piker', 'piker')
      piker.power = 5
      piker.toughness = 5
      const started = freyalise(game, piker, { targetSeatId: 2 })
      expect(started.ok, started.error).toBe(true)
      expect(game.ids(game.seats[0].graveyardCards)).toContain('piker')
      while (game.state.stack.length) game.resolve()
      expect(game.seats[1].lifeTotal).toBe(18) // half of 5, rounded down
      expect(game.view(infiltrator)).toMatchObject({ power: 3, toughness: 2 })
    })
    it('Freyalise needs a red or white creature to sacrifice', () => {
      const game = table()
      game.put(1, 'Freyalise Supplicant', 'frey')
      const bear = game.put(1, 'Grizzly Bears', 'bear')
      expect(freyalise(game, bear, { targetSeatId: 2 }).ok).toBe(false)
      expect(game.ids(game.seats[0].battlefieldCards)).toContain('bear')
      const lions = game.put(1, 'Savannah Lions', 'lions')
      const started = freyalise(game, lions, { targetSeatId: 2 })
      expect(started.ok, started.error).toBe(true)
      while (game.state.stack.length) game.resolve()
      expect(game.seats[1].lifeTotal).toBe(19) // Savannah Lions has power 2
    })
    it('Infiltrator gets no counter when an opponent sacrifices a permanent or it sacrifices itself', () => {
      const game = table()
      const infiltrator = game.put(1, 'Gixian Infiltrator', 'gix')
      game.put(1, 'Freyalise Supplicant', 'frey')
      const started = freyalise(game, infiltrator, { targetSeatId: 2 }) // not red or white: refused
      expect(started.ok).toBe(false)
      expect(game.state.stack.length).toBe(0)
      expect(game.view(infiltrator)).toMatchObject({ power: 2, toughness: 1 })
    })
  })

  describe('Backstreet Bruiser', () => {
    it('can attack only while there are two or more counters among creatures you control', () => {
      const game = table()
      const bruiser = game.put(1, 'Backstreet Bruiser', 'bruiser')
      const bear = game.put(1, 'Grizzly Bears', 'bear')
      expect(JSON.stringify(game.view(bruiser))).toMatch(/Defender/i)
      expect(JSON.stringify(game.view(bruiser))).not.toMatch(/Can attack as though/i)
      bear.counters = { '+1/+1': 1 }
      expect(JSON.stringify(game.view(bruiser))).not.toMatch(/Can attack as though/i)
      bear.counters = { '+1/+1': 2 }
      expect(JSON.stringify(game.view(bruiser))).toMatch(/Can attack as though/i)
      // Counters on an opponent's creature don't count.
      bear.counters = {}
      game.put(2, 'Grizzly Bears', 'theirs').counters = { '+1/+1': 3 }
      expect(JSON.stringify(game.view(bruiser))).not.toMatch(/Can attack as though/i)
    })
  })

  describe('Havoc Festival', () => {
    it('prevents life gain and makes each player lose half their life, rounded up, at their upkeep', () => {
      const game = table()
      game.put(1, 'Havoc Festival', 'festival')
      game.seats[1].lifeTotal = 15
      game.state.activeSeatId = 2
      game.trigger([{ type: 'turn-upkeep-begins', seatId: 2 }])
      game.resolve()
      expect(game.seats[1].lifeTotal).toBe(7) // loses 8
      game.state.activeSeatId = 1
      game.trigger([{ type: 'turn-upkeep-begins', seatId: 1 }])
      game.resolve()
      expect(game.seats[0].lifeTotal).toBe(10)
    })
    it('stops life gain even without refreshing battlefield replacement effects', () => {
      const game = table()
      game.put(1, 'Havoc Festival', 'festival')
      const helix = game.cast(1, 'Lightning Helix', 'helix', { targetSeatId: 2 })
      expect(helix?.ok, helix?.error).toBe(true)
      game.resolve()
      expect(game.seats[1].lifeTotal).toBe(17)
      expect(game.seats[0].lifeTotal).toBe(20) // gains no life
    })
    it('stops life gain with +1 life-gain replacements and Tainted Remedy (CR 119.7)', () => {
      const game = table()
      game.put(1, 'Havoc Festival', 'festival')
      game.put(1, 'Bilbo, Birthday Celebrant', 'bilbo')
      game.put(2, 'Tainted Remedy', 'remedy')
      game.view(game.seats[0].battlefieldCards[0])
      const helix = game.cast(1, 'Lightning Helix', 'helix', { targetSeatId: 2 })
      expect(helix?.ok, helix?.error).toBe(true)
      game.resolve()
      expect(game.state.pendingKeywordChoice).toBeFalsy()
      expect(game.seats[1].lifeTotal).toBe(17)
      expect(game.seats[0].lifeTotal).toBe(20) // neither +1 nor life loss happens
    })
    it('prevents life-total exchanges where a player would gain life (CR 119.7 / 701.12a)', () => {
      const game = table()
      game.put(1, 'Havoc Festival', 'festival')
      game.put(1, 'Soul Conduit', 'conduit')
      game.seats[0].lifeTotal = 10
      game.seats[1].lifeTotal = 30
      const act = run(game, 'conduit', { targetSeatIds: [1, 2] })
      expect(act?.ok, act?.error).toBe(true)
      game.resolve()
      expect(game.seats[0].lifeTotal).toBe(10)
      expect(game.seats[1].lifeTotal).toBe(30)
    })
    it('Sulfuric Vortex + Bilbo still prevents life gain even when Vortex applies first (CR 614.7)', () => {
      const game = table()
      game.put(2, 'Sulfuric Vortex', 'vortex')
      game.put(1, 'Bilbo, Birthday Celebrant', 'bilbo')
      game.view(game.seats[0].battlefieldCards[0])
      const helix = game.cast(1, 'Lightning Helix', 'helix', { targetSeatId: 2 })
      expect(helix?.ok, helix?.error).toBe(true)
      game.resolve()
      expect(game.state.pendingKeywordChoice).toBeTruthy()
      const choice = game.state.pendingKeywordChoice
      const opts = choice.decision?.options ?? choice.options ?? []
      const vortexOpt = opts.find((o: any) => String(o.name ?? o.label ?? '').includes('Sulfuric Vortex'))
      const bilboOpt = opts.find((o: any) => String(o.name ?? o.label ?? '').includes('Bilbo'))
      expect(vortexOpt && bilboOpt).toBeTruthy()
      game.answer(choice.chooserSeatId, { values: [vortexOpt.id, bilboOpt.id] })
      expect(game.seats[0].lifeTotal).toBe(20)
    })
    it('without Havoc Festival the same spell gains 3 life', () => {
      const game = table()
      const helix = game.cast(1, 'Lightning Helix', 'helix', { targetSeatId: 2 })
      expect(helix?.ok, helix?.error).toBe(true)
      game.resolve()
      expect(game.seats[0].lifeTotal).toBe(23)
    })
  })

  describe('Malfegor', () => {
    it('discards your hand and each opponent sacrifices a creature for each card discarded', () => {
      const game = table()
      const malfegor = game.put(1, 'Malfegor', 'malfegor')
      game.put(1, 'Island', 'h1', 'handCards')
      game.put(1, 'Island', 'h2', 'handCards')
      game.put(2, 'Grizzly Bears', 'a')
      game.put(2, 'Llanowar Elves', 'b')
      game.put(2, 'Savannah Lions', 'c')
      game.trigger([{ type: 'permanent-entered', cardId: malfegor.id, seatId: 1 }])
      game.resolve()
      answerFirst(game)
      expect(game.seats[0].handCards).toHaveLength(0)
      expect(game.ids(game.seats[0].graveyardCards)).toEqual(expect.arrayContaining(['h1', 'h2']))
      expect(game.seats[1].battlefieldCards).toHaveLength(1)
      expect(game.seats[1].graveyardCards).toHaveLength(2)
    })
    it('an empty hand makes no one sacrifice', () => {
      const game = table()
      const malfegor = game.put(1, 'Malfegor', 'malfegor')
      game.put(2, 'Grizzly Bears', 'a')
      game.trigger([{ type: 'permanent-entered', cardId: malfegor.id, seatId: 1 }])
      game.resolve()
      answerFirst(game)
      expect(game.seats[1].battlefieldCards).toHaveLength(1)
    })
  })

  describe('Banshee', () => {
    it('deals half X rounded down to the target and half X rounded up to you', () => {
      const game = table()
      game.put(1, 'Banshee', 'banshee')
      const started = run(game, 'banshee', { targetSeatId: 2, xValue: 5 })
      expect(started.ok, started.error).toBe(true)
      game.resolve()
      expect(game.seats[1].lifeTotal).toBe(18)
      expect(game.seats[0].lifeTotal).toBe(17)
    })
    it('{T}: can\'t be activated again while tapped', () => {
      const game = table()
      const banshee = game.put(1, 'Banshee', 'banshee')
      banshee.rotation = 90
      expect(run(game, 'banshee', { targetSeatId: 2, xValue: 2 }).ok).toBe(false)
    })
  })

  describe('Contact Other Plane', () => {
    it('draws two cards on a 1-9, scrying first and drawing two on 10-19, and scrying 3 and drawing three on a 20', () => {
      for (const [roll, scry, drawn] of [[4, 0, 2], [15, 2, 2], [20, 3, 3]] as const) {
        const game = table()
        library(game, 'Island', 8)
        rolls(20, roll)
        const casted = game.cast(1, 'Contact Other Plane', 'contact')
        expect(casted?.ok, casted?.error).toBe(true)
        game.resolve()
        if (scry > 0) expect(finishScry(game)).toBe(scry)
        expect(game.seats[0].handCards, `roll ${roll}`).toHaveLength(drawn)
        vi.restoreAllMocks()
      }
    })
  })

  describe("Nissa's Revelation", () => {
    it('draws cards equal to a revealed creature card\'s power and gains life equal to its toughness', () => {
      const game = table()
      library(game, 'Kitchen Finks', 8)
      const casted = game.cast(1, "Nissa's Revelation", 'revelation')
      expect(casted?.ok, casted?.error).toBe(true)
      game.resolve()
      finishScry(game)
      expect(game.seats[0].handCards).toHaveLength(3) // Kitchen Finks has power 3
      expect(game.seats[0].lifeTotal).toBe(22) // and toughness 2
    })
    it('does nothing more when the top card is not a creature card', () => {
      const game = table()
      library(game, 'Island', 8)
      game.cast(1, "Nissa's Revelation", 'revelation')
      game.resolve()
      finishScry(game)
      expect(game.seats[0].handCards).toHaveLength(0)
      expect(game.seats[0].lifeTotal).toBe(20)
    })
  })

  describe('Brace for Impact', () => {
    it('prevents the damage to a multicolored creature and puts a +1/+1 counter on it for each 1 prevented', () => {
      const game = table()
      const finks = game.put(1, 'Kitchen Finks', 'finks')
      const bear = game.put(1, 'Grizzly Bears', 'bear')
      expect(game.cast(1, 'Brace for Impact', 'brace-bear', { targetCardId: 'bear' })?.ok).toBe(false) // not multicolored
      const braced = game.cast(1, 'Brace for Impact', 'brace', { targetCardId: 'finks' })
      expect(braced?.ok, braced?.error).toBe(true)
      game.resolve()
      const bolt = game.cast(2, 'Lightning Bolt', 'bolt', { targetCardId: 'finks' })
      expect(bolt?.ok, bolt?.error).toBe(true)
      game.resolve()
      expect(game.ids(game.seats[0].battlefieldCards)).toContain('finks')
      expect(finks.damageMarked ?? 0).toBe(0)
      expect(game.view(finks)).toMatchObject({ power: 6, toughness: 5 })
      expect(bear.damageMarked ?? 0).toBe(0)
    })
  })
})

describe("c21g-rakdos-showstopper", () => {
  // C21G: Rakdos, the Showstopper. The coins (node:crypto randomInt) are fixed per test, in the order they are flipped.
  const coins = { queue: [] as number[], used: 0 }
  beforeAll(() => {
    setRandomIntForTests((...args: any[]) => {
      if (args.length === 1 && args[0] === 2 && coins.queue.length > 0) { coins.used += 1; return coins.queue.shift() }
      return (defaultRandomInt as any)(...args)
    })
  })


  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Rakdos, the Showstopper', 'Grizzly Bears', 'Llanowar Elves', 'Hill Giant', 'Island']) })
  beforeEach(() => { coins.queue = []; coins.used = 0 })

  describe('Rakdos, the Showstopper', () => {
    const setup = () => {
      const game = makeTable(cards)
      const rakdos = game.put(1, 'Rakdos, the Showstopper', 'rakdos')
      game.put(1, 'Grizzly Bears', 'mine')
      game.put(2, 'Llanowar Elves', 'elf')
      const imp = game.put(2, 'Grizzly Bears', 'imp')
      imp.type_line = 'Creature — Imp'
      game.put(2, 'Hill Giant', 'giant')
      return { game, rakdos }
    }
    it('flips a coin for each creature that is not a Demon, Devil or Imp and destroys those whose coin comes up tails', () => {
      const { game, rakdos } = setup()
      coins.queue = [0, 1, 0] // my Bears: tails, their Elves: heads, their Hill Giant: tails (in battlefield order)
      game.trigger([{ type: 'permanent-entered', cardId: rakdos.id, seatId: 1 }])
      game.resolve()
      expect(coins.used).toBe(3)
      expect(game.onBattlefield(1, 'mine')).toBeUndefined()
      expect(game.onBattlefield(2, 'elf')).toBeDefined()
      expect(game.onBattlefield(2, 'giant')).toBeUndefined()
      expect(game.onBattlefield(2, 'imp')).toBeDefined() // an Imp is never flipped for
      expect(game.onBattlefield(1, 'rakdos')).toBeDefined() // neither is Rakdos, a Demon
    })
    it('destroys nothing when every coin comes up heads', () => {
      const { game, rakdos } = setup()
      coins.queue = [1, 1, 1]
      game.trigger([{ type: 'permanent-entered', cardId: rakdos.id, seatId: 1 }])
      game.resolve()
      expect(coins.used).toBe(3)
      expect(game.seats[0].battlefieldCards).toHaveLength(2)
      expect(game.seats[1].battlefieldCards).toHaveLength(3)
    })
  })
  afterAll(() => { resetRandomIntForTests() })
})

describe("c24b-authored-creature-triggers", () => {
  // C24B: authored creatures with attack, combat damage, block and cast triggers, played through the rules engine.
  // The coins (node:crypto randomInt) are fixed per test, in the order they are flipped.
  const coins = { queue: [] as number[] }
  beforeAll(() => {
    setRandomIntForTests((...args: any[]) => {
      if (args.length === 1 && args[0] === 2 && coins.queue.length > 0) return coins.queue.shift()
      return (defaultRandomInt as any)(...args)
    })
  })


  const NAMES = ['Fear of Falling', 'Skymark Roc', 'Spark Mage', 'Groffskithur', 'Goblin Traprunner', 'Erratic Cyclops',
    'Cloudhoof Kirin', 'Madame Null, Power Broker', 'Koth, the Geomancer', 'Astonishing Spider-Man', 'Moonstone, Harsh Mistress',
    'Kitsune Ace', 'Smuggler\'s Copter', 'Grizzly Bears', 'Hill Giant', 'Shrieking Grotesque', 'Lightning Bolt', 'Dreamcatcher', 'Island', 'Mountain', 'Forest']
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
  })
  beforeEach(() => { coins.queue = [] })

  // Resolve the stack, answering each pending choice with `answers` in order (a value, or the first option).
  function drain(game: any, answers: string[] = []) {
    const queue = [...answers]
    for (let guard = 0; guard < 30 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
      const choice = game.state.pendingKeywordChoice
      if (choice) {
        const options = choice.decision?.options ?? choice.options ?? []
        const wanted = queue.shift()
        game.answer(choice.chooserSeatId, { value: wanted ?? options[0]?.value ?? options[0]?.id ?? 'yes' })
      } else game.resolve()
    }
  }
  const offered = (game: any) => (game.state.pendingKeywordChoice?.decision?.options ?? []).map((option: any) => option.id ?? option.value)
  const attack = (game: any, id: string) => game.trigger([{ type: 'creature-attacks', cardId: id, seatId: 1, defenderSeatId: 2 }])
  const base = (name: string) => Number(cards.get(name).power)

  describe('C24B attack triggers', () => {
    it('Fear of Falling gives a defending creature -2/-0 and removes its flying, and offers no creature of yours', () => {
      const game = table(cards)
      game.put(1, 'Fear of Falling', 'fear')
      game.put(1, 'Grizzly Bears', 'mine')
      const flyer = game.put(2, 'Shrieking Grotesque', 'flyer')
      expect(game.view(flyer).keywords).toContain('Flying')
      attack(game, 'fear')
      expect(offered(game)).toEqual(['flyer'])
      drain(game)
      expect(game.view(flyer).power).toBe(base('Shrieking Grotesque') - 2)
      expect(game.view(flyer).keywords).not.toContain('Flying')
    })

    it('Skymark Roc may return a defending creature with toughness 2 or less to its owner\'s hand', () => {
      const game = table(cards)
      game.put(1, 'Skymark Roc', 'roc')
      game.put(2, 'Grizzly Bears', 'bears')
      game.put(2, 'Hill Giant', 'giant')
      attack(game, 'roc')
      expect(offered(game)).toEqual(['bears'])
      drain(game, ['bears', 'no'])
      expect(game.onBattlefield(2, 'bears')).toBeTruthy()
      attack(game, 'roc')
      drain(game, ['bears', 'yes'])
      expect(game.onBattlefield(2, 'bears')).toBeUndefined()
      expect(game.ids(game.seats[1].handCards)).toEqual(['bears'])
    })

    it('Goblin Traprunner makes a tapped and attacking Goblin for each coin flip you win', () => {
      const game = table(cards)
      game.put(1, 'Goblin Traprunner', 'runner')
      coins.queue = [1, 0, 1]
      attack(game, 'runner')
      drain(game)
      const goblins = game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Goblin')
      expect(goblins.length).toBe(2)
      expect(goblins.every((card: any) => card.rotation === 90)).toBe(true)
      expect((game.state.attackers ?? []).filter((entry: any) => goblins.some((card: any) => card.id === entry.cardId)).map((entry: any) => entry.defenderSeatId)).toEqual([2, 2])
      const none = table(cards)
      none.put(1, 'Goblin Traprunner', 'runner')
      coins.queue = [0, 0, 0]
      attack(none, 'runner')
      drain(none)
      expect(none.seats[0].battlefieldCards.filter((card: any) => card.name === 'Goblin').length).toBe(0)
    })
  })

  describe('C24B combat damage and block triggers', () => {
    it('Spark Mage may deal 1 damage to a creature of the damaged player, not of yours', () => {
      const game = table(cards)
      game.put(1, 'Spark Mage', 'mage')
      game.put(1, 'Grizzly Bears', 'mine')
      const theirs = game.put(2, 'Hill Giant', 'theirs')
      const hit = () => game.trigger([{ type: 'damage-dealt', sourceCardId: 'mage', targetSeatId: 2, amount: 1, combatDamage: true, seatId: 1 }])
      hit()
      expect(offered(game)).toEqual(['theirs'])
      drain(game, ['theirs', 'no'])
      expect(theirs.damageMarked).toBe(0)
      hit()
      drain(game, ['theirs', 'yes'])
      expect(theirs.damageMarked).toBe(1)
    })

    it('Groffskithur may return a card named Groffskithur, and no other card, from your graveyard when blocked', () => {
      const game = table(cards)
      game.put(1, 'Groffskithur', 'groff')
      game.put(1, 'Groffskithur', 'dead-groff', 'graveyardCards')
      game.put(1, 'Hill Giant', 'dead-giant', 'graveyardCards')
      game.put(2, 'Grizzly Bears', 'bears')
      game.state.blockers = [{ cardId: 'bears', attackerId: 'groff' }]
      const blocked = () => game.trigger([{ type: 'creature-becomes-blocked', cardId: 'groff', seatId: 1, defenderSeatId: 2, targetSeatId: 2,
        blockerCount: 1, blockerCardIds: ['bears'] }])
      blocked()
      expect(offered(game)).toEqual(['dead-groff'])
      drain(game, ['dead-groff', 'no'])
      expect(game.ids(game.seats[0].handCards)).toEqual([])
      blocked()
      drain(game, ['dead-groff', 'yes'])
      expect(game.ids(game.seats[0].handCards)).toEqual(['dead-groff'])
      expect(game.ids(game.seats[0].graveyardCards)).toEqual(['dead-giant'])
    })
  })

  describe('C24B cast triggers', () => {
    it('Erratic Cyclops gets +X/+0 for an instant or sorcery spell\'s mana value, and not for a creature spell', () => {
      const game = table(cards)
      const cyclops = game.put(1, 'Erratic Cyclops', 'cyclops')
      expect(game.cast(1, 'Grizzly Bears', 'bears').ok).toBe(true)
      drain(game)
      expect(game.view(cyclops).power).toBe(base('Erratic Cyclops'))
      const cast = game.cast(1, 'Lightning Bolt', 'bolt', { targetSeatId: 2 })
      expect(cast.ok, cast.error).toBe(true)
      // The trigger is on top of the cast spell.
      expect(game.state.stack.length).toBe(2)
      drain(game)
      expect(game.view(cyclops).power).toBe(base('Erratic Cyclops') + 1)
    })

    it('Cloudhoof Kirin may have a player mill X cards for a Spirit spell, not for another spell', () => {
      const game = table(cards)
      game.put(1, 'Cloudhoof Kirin', 'kirin')
      expect(game.cast(1, 'Grizzly Bears', 'bears').ok).toBe(true)
      expect(game.state.stack.length).toBe(1)
      drain(game)
      expect(game.seats[1].mainDeck.length).toBe(4)
      expect(game.cast(1, 'Dreamcatcher', 'spirit').ok).toBe(true)
      expect(game.state.stack.length).toBe(2)
      drain(game, ['2', 'yes'])
      const milled = Number(cards.get('Dreamcatcher').cmc)
      expect(milled).toBeGreaterThan(0)
      expect(game.seats[1].mainDeck.length).toBe(4 - milled)
      expect(game.seats[1].graveyardCards.length).toBe(milled)
    })
  })

  describe('C24B enter, landfall and discard triggers', () => {
    const entered = (game: any, id: string, seatId = 1) => game.trigger([{ type: 'permanent-entered', cardId: id, seatId }])

    it('Madame Null may pay life equal to another creature\'s power to put that many counters on it', () => {
      const game = table(cards)
      game.put(1, 'Madame Null, Power Broker', 'null')
      const giant = game.put(1, 'Hill Giant', 'giant')
      entered(game, 'giant')
      drain(game, ['no'])
      expect(game.seats[0].lifeTotal).toBe(20)
      expect(game.view(giant).power).toBe(base('Hill Giant'))
      entered(game, 'giant')
      drain(game, ['yes'])
      expect(game.seats[0].lifeTotal).toBe(20 - base('Hill Giant'))
      expect(game.view(giant).power).toBe(base('Hill Giant') * 2)
      // Not enough life to pay: no offer. A creature of an opponent doesn't trigger it.
      game.seats[0].lifeTotal = 2
      entered(game, 'giant')
      drain(game)
      expect(game.seats[0].lifeTotal).toBe(2)
      expect(game.view(giant).power).toBe(base('Hill Giant') * 2)
      game.seats[0].lifeTotal = 20
      game.put(2, 'Hill Giant', 'theirs')
      entered(game, 'theirs', 2)
      expect(game.state.stack.length).toBe(0)
    })

    it('Koth deals 1 damage to each opponent when a land enters and adds {R} for a Mountain', () => {
      const game = table(cards)
      game.put(1, 'Koth, the Geomancer', 'koth')
      game.put(1, 'Island', 'island')
      const red = game.seats[0].manaCounters.red
      entered(game, 'island')
      drain(game)
      expect(game.seats[1].lifeTotal).toBe(19)
      expect(game.seats[0].manaCounters.red).toBe(red)
      game.put(1, 'Mountain', 'mountain')
      entered(game, 'mountain')
      drain(game)
      expect(game.seats[1].lifeTotal).toBe(18)
      expect(game.seats[0].manaCounters.red).toBe(red + 1)
      // A land an opponent controls doesn't trigger it.
      game.put(2, 'Island', 'theirs')
      entered(game, 'theirs', 2)
      expect(game.state.stack.length).toBe(0)
    })

    it('Astonishing Spider-Man may discard your hand when it attacks and draw a card for each card discarded this turn', () => {
      const game = table(cards)
      game.put(1, 'Astonishing Spider-Man', 'spider')
      for (const id of ['a', 'b', 'c']) game.put(1, 'Island', id, 'handCards')
      attack(game, 'spider')
      drain(game, ['no'])
      expect(game.seats[0].handCards.length).toBe(3)
      attack(game, 'spider')
      drain(game, ['yes'])
      expect(game.seats[0].handCards.length).toBe(3)
      expect(game.seats[0].graveyardCards.length).toBe(3)
    })

    it('Moonstone may exile a card you discarded from your graveyard to play it later', () => {
      const game = table(cards)
      game.put(1, 'Moonstone, Harsh Mistress', 'moon')
      game.put(1, 'Hill Giant', 'discarded', 'graveyardCards')
      const discard = () => game.trigger([{ type: 'card-discarded', seatId: 1, cardId: 'discarded' }])
      discard()
      drain(game, ['no'])
      expect(game.ids(game.seats[0].graveyardCards)).toEqual(['discarded'])
      discard()
      drain(game, ['yes'])
      expect(game.ids(game.seats[0].exileCards)).toEqual(['discarded'])
      expect(game.seats[0].graveyardCards.length).toBe(0)
      // An opponent's discard doesn't trigger it.
      game.put(2, 'Hill Giant', 'theirs', 'graveyardCards')
      game.trigger([{ type: 'card-discarded', seatId: 2, cardId: 'theirs' }])
      expect(game.state.stack.length).toBe(0)
    })

    it('Kitsune Ace gives an attacking Vehicle first strike, or untaps itself', () => {
      const game = table(cards)
      const ace = game.put(1, 'Kitsune Ace', 'ace')
      ace.rotation = 90
      const copter = game.put(1, 'Smuggler\'s Copter', 'copter')
      game.put(1, 'Grizzly Bears', 'bears')
      attack(game, 'bears')
      expect(game.state.stack.length).toBe(0)
      attack(game, 'copter')
      drain(game, ['0'])
      expect(game.view(copter).keywords).toContain('First strike')
      expect(ace.rotation).toBe(90)
      attack(game, 'copter')
      drain(game, ['1'])
      expect(ace.rotation).toBe(0)
    })
  })
  afterAll(() => { resetRandomIntForTests() })
})

describe("c24c-authored-creature-triggers", () => {
  // C24C: authored creatures with cast, combat, end-step, enter, death and leave triggers, played through the rules engine.
  const NAMES = ['Sage of the Skies', 'Demigod of Revenge', 'Angelic Skirmisher', 'Asmira, Holy Avenger', 'Celestial Gatekeeper',
    'Academy Rector', 'Mind Maggots', 'Springjack Shepherd', 'Nyx Herald', 'Greenbelt Rampager', 'Wormfang Behemoth',
    'Old-Growth Dryads', 'Jungle Wayfinder', 'Veteran Explorer', 'Fear of Falling', 'Skymark Roc', 'Pacifism',
    'Grizzly Bears', 'Hill Giant', 'Island', 'Forest', 'Plains']
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
  })

  // Resolve the stack, answering each pending choice with `answers` in order (a value, or `a,b` for several); a library
  // search takes the first candidate unless `picks` names one.
  function drain(game: any, answers: string[] = [], picks: string[] = []) {
    const queue = [...answers]
    const searches = [...picks]
    for (let guard = 0; guard < 40 && (game.state.stack.length || game.state.pendingKeywordChoice || game.seats.some((seat: any) => seat.pendingLandcycling)); guard += 1) {
      const searching = game.seats.find((seat: any) => seat.pendingLandcycling)
      if (searching && !game.state.pendingKeywordChoice) {
        const found = resolveLandcycling(searching, searches.shift() ?? searching.pendingLandcycling.candidateCardIds[0], undefined, false, game.state, game.seats)
        expect(found.ok, found.error).toBe(true)
        continue
      }
      const choice = game.state.pendingKeywordChoice
      if (choice) {
        const options = choice.decision?.options ?? choice.options ?? []
        const wanted = queue.shift()
        game.answer(choice.chooserSeatId, wanted?.includes(',') ? { values: wanted.split(',') } : { value: wanted ?? options[0]?.value ?? options[0]?.id ?? 'yes' })
      } else game.resolve()
    }
  }
  const offered = (game: any) => (game.state.pendingKeywordChoice?.decision?.options ?? []).map((option: any) => option.id ?? option.value)
  const entered = (game: any, id: string, seatId = 1) => game.trigger([{ type: 'permanent-entered', cardId: id, seatId }])
  const kill = (game: any, id: string) => {
    const events: any[] = []
    destroyCreatureForRules(game.seats, game.state, findBattlefieldCard(game.seats, id), {}, events)
    game.trigger(events)
  }
  const named = (game: any, seatIndex: number, name: string) => game.seats[seatIndex].battlefieldCards.filter((card: any) => card.name === name)
  const counters = (game: any, card: any) => game.view(card).power - Number(cards.get(card.name).power)

  describe('C24C cast triggers', () => {
    it('Sage of the Skies copies itself only if you cast another spell this turn', () => {
      const alone = table(cards)
      expect(alone.cast(1, 'Sage of the Skies', 'sage').ok).toBe(true)
      expect(alone.state.stack.length).toBe(1)
      drain(alone)
      expect(named(alone, 0, 'Sage of the Skies').length).toBe(1)
      const game = table(cards)
      expect(game.cast(1, 'Grizzly Bears', 'bears').ok).toBe(true)
      drain(game)
      expect(game.cast(1, 'Sage of the Skies', 'sage').ok).toBe(true)
      expect(game.state.stack.length).toBe(2)
      drain(game)
      const sages = named(game, 0, 'Sage of the Skies')
      expect(sages.length).toBe(2)
      expect(sages.filter((card: any) => card.token || card.isToken).length).toBe(1)
    })

    it('Demigod of Revenge returns every Demigod of Revenge from your graveyard when cast', () => {
      const game = table(cards)
      game.put(1, 'Demigod of Revenge', 'old-1', 'graveyardCards')
      game.put(1, 'Demigod of Revenge', 'old-2', 'graveyardCards')
      game.put(1, 'Grizzly Bears', 'other', 'graveyardCards')
      game.put(2, 'Demigod of Revenge', 'theirs', 'graveyardCards')
      const cast = game.cast(1, 'Demigod of Revenge', 'demigod', {}, { hybridManaPayments: Array(5).fill('black') })
      expect(cast.ok, cast.error).toBe(true)
      expect(game.state.stack.length).toBe(2)
      drain(game)
      expect(game.ids(game.seats[0].battlefieldCards).sort()).toEqual(['demigod', 'old-1', 'old-2'])
      expect(game.ids(game.seats[0].graveyardCards)).toEqual(['other'])
      expect(game.ids(game.seats[1].graveyardCards)).toEqual(['theirs'])
    })
  })

  describe('C24C combat, end-step and begin-combat triggers', () => {
    it('Angelic Skirmisher gives your creatures the chosen ability each combat, not an opponent\'s', () => {
      const game = table(cards)
      game.put(1, 'Angelic Skirmisher', 'skirmisher')
      const mine = game.put(1, 'Grizzly Bears', 'mine')
      const theirs = game.put(2, 'Grizzly Bears', 'theirs')
      game.trigger([{ type: 'beginning-of-combat', seatId: 2 }])
      game.resolve()
      expect(offered(game)).toEqual(['first-strike', 'vigilance', 'lifelink'])
      drain(game, ['lifelink'])
      expect(game.view(mine).keywords).toContain('Lifelink')
      expect(game.view(theirs).keywords).not.toContain('Lifelink')
      expect(game.view(mine).keywords).not.toContain('First strike')
      game.trigger([{ type: 'beginning-of-combat', seatId: 1 }])
      drain(game, ['first-strike'])
      expect(game.view(mine).keywords).toContain('First strike')
    })

    it('Asmira gets a +1/+1 counter at each end step for each creature of yours put into your graveyard this turn', () => {
      const game = table(cards)
      const asmira = game.put(1, 'Asmira, Holy Avenger', 'asmira')
      game.put(1, 'Grizzly Bears', 'dies-1')
      game.put(1, 'Hill Giant', 'dies-2')
      game.put(2, 'Grizzly Bears', 'theirs')
      game.trigger([{ type: 'turn-end-step-begins', seatId: 1 }])
      drain(game)
      expect(counters(game, asmira)).toBe(0)
      kill(game, 'dies-1'); kill(game, 'dies-2'); kill(game, 'theirs')
      drain(game)
      game.trigger([{ type: 'turn-end-step-begins', seatId: 2 }])
      drain(game)
      expect(counters(game, asmira)).toBe(2)
    })
  })

  describe('C24C enter triggers', () => {
    it('Mind Maggots discards any number of creature cards and gets two counters for each', () => {
      const game = table(cards)
      const maggots = game.put(1, 'Mind Maggots', 'maggots')
      for (const [name, id] of [['Hill Giant', 'giant'], ['Grizzly Bears', 'bears'], ['Island', 'island']]) game.put(1, name, id, 'handCards')
      entered(game, 'maggots')
      game.resolve()
      expect(offered(game).sort()).toEqual(['bears', 'giant'])
      drain(game, ['bears,giant'])
      expect(game.ids(game.seats[0].graveyardCards).sort()).toEqual(['bears', 'giant'])
      expect(game.ids(game.seats[0].handCards)).toEqual(['island'])
      expect(counters(game, maggots)).toBe(4)
      const none = table(cards)
      const bare = none.put(1, 'Mind Maggots', 'maggots')
      none.put(1, 'Hill Giant', 'giant', 'handCards')
      entered(none, 'maggots')
      drain(none, [''])
      expect(none.ids(none.seats[0].handCards)).toEqual(['giant'])
      expect(counters(none, bare)).toBe(0)
    })

    it('Springjack Shepherd makes a Goat for each white mana symbol among your permanents', () => {
      const game = table(cards)
      game.put(1, 'Springjack Shepherd', 'shepherd')
      game.put(1, 'Skymark Roc', 'roc')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Skymark Roc', 'theirs')
      entered(game, 'shepherd')
      drain(game)
      const goats = named(game, 0, 'Goat')
      expect(goats.length).toBe(2)
      expect([game.view(goats[0]).power, game.view(goats[0]).toughness]).toEqual([0, 1])
    })

    it('Greenbelt Rampager pays two energy, or returns to hand and gets one energy if you can\'t', () => {
      const paid = table(cards)
      paid.put(1, 'Greenbelt Rampager', 'rampager')
      paid.seats[0].energyCounters = 3
      entered(paid, 'rampager')
      drain(paid)
      expect(paid.seats[0].energyCounters).toBe(1)
      expect(paid.onBattlefield(1, 'rampager')).toBeTruthy()
      const broke = table(cards)
      broke.put(1, 'Greenbelt Rampager', 'rampager')
      broke.seats[0].energyCounters = 1
      entered(broke, 'rampager')
      drain(broke)
      expect(broke.seats[0].energyCounters).toBe(2)
      expect(broke.onBattlefield(1, 'rampager')).toBeUndefined()
      expect(broke.ids(broke.seats[0].handCards)).toEqual(['rampager'])
    })

    it('Wormfang Behemoth exiles your hand when it enters and returns those cards when it leaves', () => {
      const game = table(cards)
      game.put(1, 'Wormfang Behemoth', 'behemoth')
      for (const id of ['a', 'b']) game.put(1, 'Island', id, 'handCards')
      game.put(2, 'Island', 'theirs', 'handCards')
      entered(game, 'behemoth')
      drain(game)
      expect(game.ids(game.seats[0].exileCards).sort()).toEqual(['a', 'b'])
      expect(game.seats[0].handCards.length).toBe(0)
      expect(game.seats[1].handCards.length).toBe(1)
      kill(game, 'behemoth')
      drain(game)
      expect(game.ids(game.seats[0].handCards).sort()).toEqual(['a', 'b'])
      expect(game.seats[0].exileCards.length).toBe(0)
    })

    it('Nyx Herald pumps an enchanted creature or an enchantment creature you control, not a plain one', () => {
      const game = table(cards)
      game.put(1, 'Nyx Herald', 'herald')
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Hill Giant', 'plain')
      game.put(1, 'Fear of Falling', 'fear')
      const aura = game.put(1, 'Pacifism', 'pacifism')
      aura.attachedToCardId = 'bears'
      game.put(2, 'Grizzly Bears', 'theirs')
      game.trigger([{ type: 'beginning-of-combat', seatId: 1 }])
      expect(offered(game).sort()).toEqual(['bears', 'fear', 'herald'])
      drain(game, ['bears'])
      expect(counters(game, bears)).toBe(1)
      expect(game.view(bears).keywords).toContain('Trample')
    })
  })

  describe('C24C search triggers', () => {
    it('Old-Growth Dryads lets each opponent put a basic land onto the battlefield tapped', () => {
      const game = table(cards)
      game.put(1, 'Old-Growth Dryads', 'dryads')
      game.put(2, 'Forest', 'forest-deck', 'mainDeck')
      entered(game, 'dryads')
      drain(game, [], ['forest-deck'])
      const forest = game.onBattlefield(2, 'forest-deck')
      expect(forest).toBeTruthy()
      expect(forest.rotation).toBe(90)
      expect(game.seats[0].battlefieldCards.length).toBe(1)
    })

    it('Jungle Wayfinder lets each player search for a basic land card into their hand', () => {
      const game = table(cards)
      game.put(1, 'Jungle Wayfinder', 'wayfinder')
      game.put(1, 'Forest', 'forest-1', 'mainDeck')
      game.put(2, 'Plains', 'plains-2', 'mainDeck')
      entered(game, 'wayfinder')
      drain(game, [], ['forest-1', 'plains-2'])
      expect(game.ids(game.seats[0].handCards)).toContain('forest-1')
      expect(game.ids(game.seats[1].handCards)).toContain('plains-2')
    })

    it('Veteran Explorer lets each player put up to two basic lands onto the battlefield when it dies', () => {
      const game = table(cards)
      game.put(1, 'Veteran Explorer', 'explorer')
      game.put(1, 'Forest', 'forest-1', 'mainDeck'); game.put(1, 'Forest', 'forest-2', 'mainDeck')
      game.put(2, 'Plains', 'plains-1', 'mainDeck'); game.put(2, 'Plains', 'plains-2', 'mainDeck')
      kill(game, 'explorer')
      drain(game, [], ['forest-1', 'forest-2', 'plains-1', 'plains-2'])
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Forest').length).toBe(2)
      expect(game.seats[1].battlefieldCards.filter((card: any) => card.name === 'Plains').length).toBe(2)
    })
  })

  describe('C24C death triggers', () => {
    it('Celestial Gatekeeper exiles itself and returns up to two Bird and/or Cleric cards from your graveyard', () => {
      const game = table(cards)
      game.put(1, 'Celestial Gatekeeper', 'gatekeeper')
      game.put(1, 'Skymark Roc', 'roc', 'graveyardCards')
      game.put(1, 'Academy Rector', 'rector', 'graveyardCards')
      game.put(1, 'Grizzly Bears', 'bears', 'graveyardCards')
      game.put(2, 'Skymark Roc', 'theirs', 'graveyardCards')
      kill(game, 'gatekeeper')
      // Its own card is a legal target while it is in the graveyard; it is exiled before the cards return.
      expect(offered(game).sort()).toEqual(['gatekeeper', 'rector', 'roc'])
      drain(game, ['roc,rector'])
      expect(game.ids(game.seats[0].exileCards)).toEqual(['gatekeeper'])
      expect(game.ids(game.seats[0].battlefieldCards).sort()).toEqual(['rector', 'roc'])
      expect(game.ids(game.seats[0].graveyardCards)).toEqual(['bears'])
    })

    it('Academy Rector may exile itself to search for an enchantment card and put it onto the battlefield', () => {
      const game = table(cards)
      game.put(1, 'Academy Rector', 'rector')
      game.put(1, 'Pacifism', 'enchantment-deck', 'mainDeck')
      kill(game, 'rector')
      drain(game, ['no'])
      expect(game.ids(game.seats[0].graveyardCards)).toEqual(['rector'])
      expect(game.onBattlefield(1, 'enchantment-deck')).toBeUndefined()
      game.put(1, 'Academy Rector', 'rector-2')
      kill(game, 'rector-2')
      drain(game, ['yes'], ['enchantment-deck'])
      expect(game.ids(game.seats[0].exileCards)).toEqual(['rector-2'])
      expect(game.onBattlefield(1, 'enchantment-deck')).toBeTruthy()
    })
  })
})

describe("c24d-authored-creature-triggers", () => {
  // C24D: authored creatures with enter, upkeep, static and reflexive triggers, played through the rules engine.
  const NAMES = ['Ardent Electromancer', 'Damia, Sage of Stone', 'Kyler, Sigardian Emissary', 'Queen Mother Ramonda',
    'Glorifier of Suffering', 'Enemy of Enlightenment', 'Hero of Leina Tower', 'Academy Rector', 'Veteran Explorer',
    'Phyrexian Obliterator', 'Norin, Swift Survivalist', 'Sludge Titan', 'Nimble Hobbit',
    'Grizzly Bears', 'Hill Giant', 'Sol Ring', 'Island', 'Forest']
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
  })

  // Resolve the stack, answering each pending choice with `answers` in order (a value, or `a,b` for several).
  function drain(game: any, answers: string[] = []) {
    const queue = [...answers]
    for (let guard = 0; guard < 40 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
      const choice = game.state.pendingKeywordChoice
      if (choice) {
        const options = choice.decision?.options ?? choice.options ?? []
        const wanted = queue.shift()
        game.answer(choice.chooserSeatId, wanted?.includes(',') ? { values: wanted.split(',') } : { value: wanted ?? options[0]?.value ?? options[0]?.id ?? 'yes' })
      } else game.resolve()
    }
  }
  const offered = (game: any) => (game.state.pendingKeywordChoice?.decision?.options ?? []).map((option: any) => option.id ?? option.value)
  const entered = (game: any, id: string, seatId = 1) => game.trigger([{ type: 'permanent-entered', cardId: id, seatId }])
  const base = (name: string) => Number(cards.get(name).power)

  describe('C24D enter triggers', () => {
    it('Ardent Electromancer adds {R} for each creature in your party', () => {
      const game = table(cards)
      game.put(1, 'Ardent Electromancer', 'electromancer')
      game.put(1, 'Hero of Leina Tower', 'warrior')
      game.put(1, 'Academy Rector', 'cleric')
      game.put(1, 'Hill Giant', 'giant')
      game.put(2, 'Academy Rector', 'theirs')
      const red = game.seats[0].manaCounters.red
      entered(game, 'electromancer')
      drain(game)
      // Wizard (itself), Warrior and Cleric; a Giant and an opponent's Cleric don't count.
      expect(game.seats[0].manaCounters.red).toBe(red + 3)
    })

    it('Glorifier of Suffering may sacrifice another creature or artifact to put counters on up to two creatures', () => {
      const game = table(cards)
      game.put(1, 'Glorifier of Suffering', 'glorifier')
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      const giant = game.put(2, 'Hill Giant', 'giant')
      game.put(1, 'Sol Ring', 'ring')
      entered(game, 'glorifier')
      game.resolve()
      expect(offered(game).sort()).toEqual(['bears', 'ring'])
      drain(game, ['', ])
      expect(game.onBattlefield(1, 'bears')).toBeTruthy()
      expect(game.onBattlefield(1, 'ring')).toBeTruthy()
      entered(game, 'glorifier')
      drain(game, ['ring', 'bears,giant'])
      expect(game.onBattlefield(1, 'ring')).toBeUndefined()
      expect(game.view(bears).power).toBe(base('Grizzly Bears') + 1)
      expect(game.view(giant).power).toBe(base('Hill Giant') + 1)
    })
  })

  describe('C24D upkeep triggers and statics', () => {
    it('Damia draws up to seven cards at your upkeep, only when you have fewer, and skips your draw step', () => {
      const game = table(cards)
      game.put(1, 'Damia, Sage of Stone', 'damia')
      for (let index = 0; index < 5; index += 1) game.put(1, 'Island', `held-${index}`, 'handCards')
      game.seats[0].mainDeck = Array.from({ length: 10 }, (_, index) => ({ ...structuredClone(cards.get('Forest')), id: `lib-${index}`, ownerSeatId: 1 }))
      game.trigger([{ type: 'upkeep-begins', cardId: 'damia', seatId: 1 }])
      drain(game)
      expect(game.seats[0].handCards.length).toBe(7)
      game.trigger([{ type: 'upkeep-begins', cardId: 'damia', seatId: 1 }])
      expect(game.state.stack.length).toBe(0)
      // Skip your draw step: the turn goes from upkeep straight to the main phase.
      const turn = table(cards)
      turn.put(1, 'Damia, Sage of Stone', 'damia')
      turn.state.step = 'upkeep'
      refreshBattlefieldRuleEffects(turn.seats, turn.state)
      const result: any = advanceCombatStep(turn.seats, turn.state, [])
      expect(result.ok, result.error).toBe(true)
      expect(result.turnState.step).toBe('precombatMain')
      expect(turn.seats[0].handCards.length).toBe(0)
    })

    it('Kyler grows when another Human you control enters, and gives your other Humans +1/+1 for each counter', () => {
      const game = table(cards)
      const kyler = game.put(1, 'Kyler, Sigardian Emissary', 'kyler')
      const human = game.put(1, 'Veteran Explorer', 'human')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Veteran Explorer', 'theirs')
      entered(game, 'bears')
      entered(game, 'theirs', 2)
      expect(game.state.stack.length).toBe(0)
      entered(game, 'human')
      drain(game)
      expect(game.view(kyler).power).toBe(base('Kyler, Sigardian Emissary') + 1)
      expect(game.view(human).power).toBe(base('Veteran Explorer') + 1)
      expect(game.view(game.onBattlefield(2, 'theirs')).power).toBe(base('Veteran Explorer'))
      expect(game.view(game.onBattlefield(1, 'bears')).power).toBe(base('Grizzly Bears'))
      entered(game, 'human')
      drain(game)
      expect(game.view(human).power).toBe(base('Veteran Explorer') + 2)
    })

    it('Enemy of Enlightenment shrinks for each card in your opponents\' hands, and each player discards at your upkeep', () => {
      const game = table(cards)
      const enemy = game.put(1, 'Enemy of Enlightenment', 'enemy')
      for (let index = 0; index < 3; index += 1) game.put(2, 'Island', `theirs-${index}`, 'handCards')
      game.put(1, 'Island', 'mine', 'handCards')
      expect(game.view(enemy).power).toBe(base('Enemy of Enlightenment') - 3)
      game.trigger([{ type: 'upkeep-begins', cardId: 'enemy', seatId: 1 }])
      drain(game)
      expect(game.seats[0].handCards.length).toBe(0)
      expect(game.seats[1].handCards.length).toBe(2)
      expect(game.view(enemy).power).toBe(base('Enemy of Enlightenment') - 2)
    })
  })

  describe('C24D Queen Mother Ramonda', () => {
    // Seat 2 attacks seat 1 with creatures of power 1 and 3.
    function attackTable() {
      const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
        rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
      const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
        handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
        manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
      seats[0].battlefieldCards.push(copy('Queen Mother Ramonda', 'ramonda', 1))
      seats[1].battlefieldCards.push(copy('Grizzly Bears', 'bears', 2), copy('Hill Giant', 'giant', 2))
      const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 3, step: 'declareAttackers',
        activeSeatId: 2, prioritySeatId: 2, passedPrioritySeatIds: [], stack: [], continuousEffects: [], attackers: [], blockers: [] }
      const attack = (id: string) => {
        refreshBattlefieldRuleEffects(seats, state)
        const result: any = declareAttacker(seats, state, 2, id, 1)
        state.attackers = []
        seats[1].battlefieldCards.forEach((card: any) => { card.rotation = 0 })
        return result.ok
      }
      return { seats, state, attack }
    }

    it('keeps creatures with power 2 or less from attacking you only while you are the monarch', () => {
      const game = attackTable()
      expect(Number(cards.get('Grizzly Bears').power)).toBeLessThanOrEqual(2)
      expect(Number(cards.get('Hill Giant').power)).toBeGreaterThan(2)
      expect(game.attack('bears')).toBe(true)
      game.state.monarchSeatId = 1
      expect(game.attack('bears')).toBe(false)
      expect(game.attack('giant')).toBe(true)
      game.state.monarchSeatId = 2
      expect(game.attack('bears')).toBe(true)
    })

    it('makes you the monarch when it enters', () => {
      const game = table(cards)
      game.put(1, 'Queen Mother Ramonda', 'ramonda')
      entered(game, 'ramonda')
      drain(game)
      expect(game.state.monarchSeatId).toBe(1)
    })
  })

  describe('C24D damage, block and attack triggers', () => {
    it('Phyrexian Obliterator makes the damaging source\'s controller sacrifice that many permanents of their choice', () => {
      const game = table(cards)
      game.put(1, 'Phyrexian Obliterator', 'obliterator')
      for (const id of ['a', 'b', 'c']) game.put(2, 'Island', id)
      game.put(1, 'Forest', 'mine')
      game.trigger([{ type: 'damage-dealt', sourceCardId: 'src', sourceControllerSeatId: 2, targetCardId: 'obliterator', amount: 2, seatId: 2 }])
      game.resolve()
      expect(game.state.pendingKeywordChoice?.chooserSeatId).toBe(2)
      drain(game, ['a,b'])
      expect(game.onBattlefield(2, 'a')).toBeUndefined()
      expect(game.onBattlefield(2, 'b')).toBeUndefined()
      expect(game.onBattlefield(2, 'c')).toBeTruthy()
      expect(game.onBattlefield(1, 'mine')).toBeTruthy()
      expect(game.onBattlefield(1, 'obliterator')).toBeTruthy()
      // Damage to another creature doesn't trigger it.
      game.put(1, 'Grizzly Bears', 'bears')
      game.trigger([{ type: 'damage-dealt', sourceCardId: 'src', sourceControllerSeatId: 2, targetCardId: 'bears', amount: 2, seatId: 2 }])
      expect(game.state.stack.length).toBe(0)
    })

    it('Norin can\'t block, and may exile a creature you control that becomes blocked to play it this turn', () => {
      const game = table(cards)
      const norin = game.put(1, 'Norin, Swift Survivalist', 'norin')
      expect(game.view(norin).keywords).toContain('Can\'t block')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Hill Giant', 'giant')
      const blocked = (id: string, seatId: number) => game.trigger([{ type: 'creature-becomes-blocked', cardId: id, seatId, defenderSeatId: 3 - seatId,
        targetSeatId: 3 - seatId, blockerCount: 1, blockerCardIds: ['giant'] }])
      blocked('giant', 2)
      expect(game.state.stack.length).toBe(0)
      blocked('bears', 1)
      drain(game, ['no'])
      expect(game.onBattlefield(1, 'bears')).toBeTruthy()
      blocked('bears', 1)
      drain(game, ['yes'])
      expect(game.onBattlefield(1, 'bears')).toBeUndefined()
      expect(game.ids(game.seats[0].exileCards)).toEqual(['bears'])
      expect(JSON.stringify(game.seats[0].exileCards[0])).toMatch(/play/i)
    })

    it('Sludge Titan mills five when it enters or attacks and puts a creature and/or a land card from among them into your hand', () => {
      const game = table(cards)
      game.put(1, 'Sludge Titan', 'titan')
      const library = (name: string, id: string) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId: 1 })
      game.seats[0].mainDeck = [library('Island', 'deep'), library('Island', 'x1'), library('Hill Giant', 'giant'), library('Forest', 'forest'),
        library('Island', 'x2'), library('Island', 'x3'), library('Island', 'x4')]
      entered(game, 'titan')
      game.resolve()
      expect(game.seats[0].graveyardCards.length).toBe(5)
      expect(offered(game)).toEqual(['giant'])
      drain(game, ['giant', 'forest'])
      expect(game.ids(game.seats[0].handCards).sort()).toEqual(['forest', 'giant'])
      expect(game.seats[0].graveyardCards.length).toBe(3)
      expect(game.seats[0].mainDeck.length).toBe(2)
      // Attacking mills again; choosing nothing leaves every card in the graveyard.
      game.trigger([{ type: 'creature-attacks', cardId: 'titan', seatId: 1, defenderSeatId: 2 }])
      drain(game, ['', ''])
      expect(game.seats[0].graveyardCards.length).toBe(5)
      expect(game.seats[0].handCards.length).toBe(2)
    })

    it('Nimble Hobbit taps a target creature an opponent controls after you sacrifice a Food or pay {2}{W}', () => {
      const food = (game: any) => game.seats[0].battlefieldCards.push({ ...structuredClone(cards.get('Sol Ring')), id: 'food', name: 'Food', type_line: 'Artifact — Food', ownerSeatId: 1 })
      const attack = (game: any) => game.trigger([{ type: 'creature-attacks', cardId: 'hobbit', seatId: 1, defenderSeatId: 2 }])
      const sacrificed = table(cards)
      sacrificed.put(1, 'Nimble Hobbit', 'hobbit'); food(sacrificed)
      const giant = sacrificed.put(2, 'Hill Giant', 'giant')
      sacrificed.put(1, 'Grizzly Bears', 'mine')
      attack(sacrificed)
      drain(sacrificed, ['food', 'giant'])
      expect(sacrificed.onBattlefield(1, 'food')).toBeUndefined()
      expect(giant.rotation).toBe(90)
      expect(sacrificed.seats[0].manaCounters.white).toBe(9)
      // Without a Food: pay {2}{W}, or decline and nothing happens.
      const paid = table(cards)
      paid.put(1, 'Nimble Hobbit', 'hobbit')
      const theirs = paid.put(2, 'Hill Giant', 'giant')
      attack(paid)
      drain(paid, ['pay', 'giant'])
      expect(theirs.rotation).toBe(90)
      expect(paid.seats[0].manaCounters.white).toBe(8)
      theirs.rotation = 0
      attack(paid)
      drain(paid, ['decline'])
      expect(theirs.rotation).toBe(0)
    })
  })
})
