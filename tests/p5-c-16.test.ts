// Consolidated test suite (5 original files).
import '../server/engine/index.mjs'
import { beforeAll, describe, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { validateProgram } from '../server/engine/interpreter.mjs'
import { deriveCardCharacteristics, hasKeyword } from '../server/rules-characteristics.mjs'
import { activateLandAbility, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { authoredByName } from './support/authored-lookup'
import { table as makeTable } from './support/c3-table'
import { spellFixtureTable as c7Table } from './support/table-helpers'
import { loadCommanderCardMap } from './support/game-fixtures'
import { targetCardIds } from './support/trigger-targets'

describe("c1-authored-programs", () => {
  // C1: every effect program of the package's authored definitions passes the
  // engine's program schema (a program that fails it is dropped at trigger
  // time without an error, so a behavior test alone may miss a typo).
  const C1_NAMES = [
    "Aethergeode Miner",
    "Aura of Dominion",
    "Bleak Coven Vampires",
    "Brokers Ascendancy",
    "Carrionette",
    "Consulate Crackdown",
    "Creeping Bloodsucker",
    "Crypt Lurker",
    "Drillworks Mole",
    "Elektra, Femme Fatale",
    "Flickering Spirit",
    "Gravelgill Scoundrel",
    "Hand of Justice",
    "Karplusan Giant",
    "Krovikan Sorcerer",
    "Kwain, Itinerant Meddler",
    "Lightning Mare",
    "Lychguard",
    "Non-Human Cannonball",
    "Plaguecrafter",
    "Planebound Accomplice",
    "Razorgrass Invoker",
    "Rooting Kavu",
    "Rubblebelt Braggart",
    "Serrated Biskelion",
    "Sigil of Sleep",
    "Skirsdag High Priest",
    "Temporary Lockdown",
    "Tome Shredder",
    "Varchild's Crusader",
    "Vigil for the Lost",
    "Wishful Merfolk",
    "Woeleecher",
    "Zombie Assassin"
  ]

  function programs(definition: any) {
    return [...(definition.activatedAbilities ?? []), ...(definition.triggeredAbilities ?? [])]
      .flatMap((ability: any) => ability.instructions ?? [])
      .filter((instruction: any) => instruction.type === 'effectProgram')
      .map((instruction: any) => instruction.program)
  }

  describe('C1 authored definitions', () => {
    for (const name of C1_NAMES) {
      it(`${name}: every effect program passes the program schema`, () => {
        const definition = authoredByName(name)
        const found = programs(definition)
        expect(found.length).toBeGreaterThan(0)
        for (const program of found) expect(validateProgram(program)).toBeNull()
      })
    }
  })
})

describe("c10a-authored-permanents", () => {
  // C10A: authored definitions for permanents with one blocking family (a lose-the-game upkeep, a sacrifice that follows a declined
  // counter, a sacrifice-or-discard attack trigger, a sacrifice that copies, counter and sacrifice costs, a graveyard return).
  let cards: Map<string, any>
  const NAMES = ['Archfiend of the Dross', 'Magmasaur', 'Contract Hero', 'Dreadfeast Demon', 'Pallid Mycoderm', 'Nether Traitor',
    'Grizzly Bears', 'Island', 'Swamp', 'Legion Warboss', 'Halsin, Emerald Archdruid', 'Tidal Terror', 'Yasova Dragonclaw',
    'Intimidation Campaign', 'Monstrosity of the Lake', ]
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => makeTable(cards)
  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }

  describe('C10A permanent spells', () => {
    it('casts each card for its mana cost', () => {
      for (const [name, cost] of [['Archfiend of the Dross', { black: 7 }], ['Magmasaur', { red: 7 }], ['Contract Hero', { red: 8 }],
        ['Dreadfeast Demon', { black: 7 }], ['Pallid Mycoderm', { white: 8 }], ['Nether Traitor', { black: 7 }]] as const) {
        const game = table()
        const casted = game.cast(1, name, 'card')
        expect(casted?.ok, `${name}: ${casted?.error}`).toBe(true)
        expect(game.seats[0].manaCounters, name).toMatchObject(cost)
        game.resolve()
        expect(game.ids(game.seats[0].battlefieldCards), name).toContain('card')
      }
    })
  })

  describe('Archfiend of the Dross', () => {
    const upkeep = (game: any) => { game.trigger([{ type: 'upkeep-begins', cardId: 'fiend', seatId: 1 }]); game.resolve() }
    it('enters with four oil counters and loses its controller the game when the last is removed', () => {
      const game = table()
      game.cast(1, 'Archfiend of the Dross', 'fiend')
      game.resolve()
      const fiend = game.onBattlefield(1, 'fiend')
      expect(fiend.oilCounters).toBe(4)
      for (let turn = 0; turn < 3; turn += 1) upkeep(game)
      expect(game.seats[0].pendingLossReason).toBeUndefined()
      upkeep(game)
      expect(game.seats[0].pendingLossReason ?? game.seats[0].isEliminated).toBeTruthy()
      expect(game.seats[1].pendingLossReason ?? game.seats[1].isEliminated).toBeFalsy()
    })

    it("makes an opponent creature's controller lose 2 life when it dies, and ignores its own creatures", () => {
      const game = table()
      game.put(1, 'Archfiend of the Dross', 'fiend')
      game.trigger([{ type: 'creature-died', cardId: 'theirs', seatId: 2, ownerSeatId: 2, destination: 'graveyard' }])
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      expect(game.seats[1].lifeTotal).toBe(18)
      expect(game.seats[0].lifeTotal).toBe(20)
      game.trigger([{ type: 'creature-died', cardId: 'mine', seatId: 1, ownerSeatId: 1, destination: 'graveyard' }])
      expect(game.state.stack).toHaveLength(0)
    })
  })

  describe('Magmasaur', () => {
    const upkeep = (game: any) => { game.trigger([{ type: 'upkeep-begins', cardId: 'saur', seatId: 1 }]); game.resolve() }
    const setup = () => {
      const game = table()
      game.cast(1, 'Magmasaur', 'saur')
      game.resolve()
      game.put(1, 'Grizzly Bears', 'mine')
      game.put(2, 'Grizzly Bears', 'theirs')
      return game
    }
    it('enters as a 5/5 and loses a counter when you choose to remove one', () => {
      const game = setup()
      expect(game.view(game.onBattlefield(1, 'saur')).power).toBe(5)
      upkeep(game)
      game.answer(1, { value: 'yes' })
      expect(game.view(game.onBattlefield(1, 'saur')).power).toBe(4)
      expect(game.onBattlefield(1, 'mine').damageMarked).toBe(0)
    })
    it("when you don't remove a counter it is sacrificed and damages each non-flying creature and each player", () => {
      const game = setup()
      upkeep(game)
      game.answer(1, { value: 'no' })
      expect(game.onBattlefield(1, 'saur')).toBeUndefined()
      expect(game.ids(game.seats[0].graveyardCards)).toContain('saur')
      expect(game.seats[0].lifeTotal).toBe(15)
      expect(game.seats[1].lifeTotal).toBe(15)
      expect(game.ids(game.seats[0].graveyardCards)).toContain('mine')
      expect(game.ids(game.seats[1].graveyardCards)).toContain('theirs')
    })
  })

  describe('Contract Hero', () => {
    it('creates a Treasure token when it enters', () => {
      const game = table()
      game.put(1, 'Contract Hero', 'hero')
      game.trigger([{ type: 'permanent-entered', cardId: 'hero', seatId: 1 }])
      game.resolve()
      expect(game.seats[0].battlefieldCards.filter((card: any) => /Treasure/.test(card.type_line))).toHaveLength(1)
    })
    it('gets +2/+0 after sacrificing an artifact when it attacks', () => {
      const game = table()
      game.put(1, 'Contract Hero', 'hero')
      game.trigger([{ type: 'permanent-entered', cardId: 'hero', seatId: 1 }])
      game.resolve()
      const treasure = game.seats[0].battlefieldCards.find((card: any) => /Treasure/.test(card.type_line))
      game.trigger([{ type: 'creature-attacks', cardId: 'hero', seatId: 1, defenderSeatId: 2 }])
      game.resolve()
      game.answer(1, { value: 'yes' })
      game.answer(1, { value: game.state.pendingKeywordChoice.decision.options[0].value })
      if (game.state.pendingKeywordChoice) game.answer(1, { cardIds: [treasure.id] })
      expect(game.onBattlefield(1, treasure.id)).toBeUndefined()
      expect(game.view(game.onBattlefield(1, 'hero')).power).toBe(4)
    })
    it('gets +2/+0 after discarding a card, and nothing if you decline', () => {
      const game = table()
      game.put(1, 'Contract Hero', 'hero')
      game.put(1, 'Island', 'card', 'handCards')
      game.trigger([{ type: 'creature-attacks', cardId: 'hero', seatId: 1, defenderSeatId: 2 }])
      game.resolve()
      game.answer(1, { value: 'yes' })
      game.answer(1, { value: game.state.pendingKeywordChoice.decision.options[1].value })
      if (game.state.pendingKeywordChoice) game.answer(1, { value: 'card' })
      expect(game.ids(game.seats[0].graveyardCards)).toContain('card')
      expect(game.view(game.onBattlefield(1, 'hero')).power).toBe(4)
      const other = table()
      other.put(1, 'Contract Hero', 'hero')
      other.trigger([{ type: 'creature-attacks', cardId: 'hero', seatId: 1, defenderSeatId: 2 }])
      other.resolve()
      other.answer(1, { value: 'no' })
      expect(other.view(other.onBattlefield(1, 'hero')).power).toBe(2)
    })
  })

  describe('Dreadfeast Demon', () => {
    it('sacrifices a non-Demon creature at your end step and makes a copy token of itself', () => {
      const game = table()
      game.put(1, 'Dreadfeast Demon', 'demon')
      game.put(1, 'Grizzly Bears', 'bear')
      game.trigger([{ type: 'turn-end-step-begins', seatId: 1 }])
      game.resolve()
      if (game.state.pendingKeywordChoice) game.answer(1, { cardIds: ['bear'] })
      expect(game.onBattlefield(1, 'bear')).toBeUndefined()
      const demons = game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Dreadfeast Demon')
      expect(demons).toHaveLength(2)
      expect(demons.filter((card: any) => card.isToken)).toHaveLength(1)
    })
    it('offers no Demon and makes no copy when there is nothing to sacrifice', () => {
      const game = table()
      game.put(1, 'Dreadfeast Demon', 'demon')
      game.trigger([{ type: 'turn-end-step-begins', seatId: 1 }])
      game.resolve()
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Dreadfeast Demon')).toHaveLength(1)
    })
  })

  describe('Pallid Mycoderm', () => {
    const run = (game: any, id: string, options: any = {}) => {
      const activated = game.activate(id, options)
      if (activated.ok && game.state.stack.length) game.resolve()
      return activated
    }
    it('gets a spore counter each upkeep and makes a Saproling for three', () => {
      const game = table()
      game.put(1, 'Pallid Mycoderm', 'myco')
      expect(run(game, 'myco', { index: 0 }).ok).toBe(false)
      for (let turn = 0; turn < 3; turn += 1) { game.trigger([{ type: 'upkeep-begins', cardId: 'myco', seatId: 1 }]); game.resolve() }
      expect(game.onBattlefield(1, 'myco').sporeCounters).toBe(3)
      expect(run(game, 'myco', { index: 0 }).ok).toBe(true)
      expect(game.onBattlefield(1, 'myco').sporeCounters ?? 0).toBe(0)
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Saproling')).toHaveLength(1)
    })
    it('sacrifices a Saproling to pump Fungi and Saprolings you control only', () => {
      const game = table()
      game.put(1, 'Pallid Mycoderm', 'myco')
      game.put(1, 'Grizzly Bears', 'bear')
      for (let count = 0; count < 6; count += 1) { game.trigger([{ type: 'upkeep-begins', cardId: 'myco', seatId: 1 }]); game.resolve() }
      run(game, 'myco', { index: 0 })
      run(game, 'myco', { index: 0 })
      const saprolings = game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Saproling')
      expect(saprolings).toHaveLength(2)
      const before = game.view(game.onBattlefield(1, 'myco')).power
      expect(run(game, 'myco', { index: 1, costPayments: [{ cardIds: [saprolings[0].id] }] }).ok).toBe(true)
      expect(game.onBattlefield(1, saprolings[0].id)).toBeUndefined()
      expect(game.view(game.onBattlefield(1, 'myco')).power).toBe(before + 1)
      expect(game.view(game.onBattlefield(1, saprolings[1].id)).power).toBe(2)
      expect(game.view(game.onBattlefield(1, 'bear')).power).toBe(2)
    })
  })

  describe('Nether Traitor', () => {
    const setup = () => {
      const game = table()
      game.put(1, 'Nether Traitor', 'traitor', 'graveyardCards')
      return game
    }
    it('returns from the graveyard for {B} when another creature you own is put into your graveyard', () => {
      const game = setup()
      game.seats[0].manaCounters = { ...none, black: 1 }
      game.trigger([{ type: 'creature-died', cardId: 'bear', seatId: 1, ownerSeatId: 1, destination: 'graveyard' }])
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      game.answer(1, { value: 'pay' })
      expect(game.onBattlefield(1, 'traitor')).toBeDefined()
      expect(game.seats[0].manaCounters.black).toBe(0)
    })
    it("doesn't trigger for an opponent's creature or when the payment is declined", () => {
      const game = setup()
      game.trigger([{ type: 'creature-died', cardId: 'theirs', seatId: 2, ownerSeatId: 2, destination: 'graveyard' }])
      expect(game.state.stack).toHaveLength(0)
      game.seats[0].manaCounters = { ...none, black: 1 }
      game.trigger([{ type: 'creature-died', cardId: 'bear', seatId: 1, ownerSeatId: 1, destination: 'graveyard' }])
      game.resolve()
      game.answer(1, { value: 'decline' })
      expect(game.onBattlefield(1, 'traitor')).toBeUndefined()
    })
  })

  describe('Legion Warboss', () => {
    it('creates a hasty Goblin that must attack at the beginning of your combat', () => {
      const game = table()
      game.put(1, 'Legion Warboss', 'boss')
      game.trigger([{ type: 'beginning-of-combat', seatId: 1 }])
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      const goblin = game.seats[0].battlefieldCards.find((card: any) => card.name === 'Goblin')
      expect(goblin).toBeDefined()
      expect(game.view(goblin).keywords).toContain('Haste')
      expect(goblin.mustAttackTurnNumber).toBe(game.state.turnNumber)
      expect([goblin.power, goblin.toughness, goblin.colors]).toEqual([1, 1, ['R']])
    })
    it("doesn't trigger on an opponent's combat", () => {
      const game = table()
      game.put(1, 'Legion Warboss', 'boss')
      game.trigger([{ type: 'beginning-of-combat', seatId: 2 }])
      expect(game.state.stack).toHaveLength(0)
    })
  })

  describe('Halsin, Emerald Archdruid', () => {
    it('turns a token you control into a green 4/4 Bear creature until end of turn', () => {
      const game = table()
      game.put(1, 'Halsin, Emerald Archdruid', 'halsin')
      const treasure = game.put(1, 'Grizzly Bears', 'token')
      treasure.isToken = true
      treasure.type_line = 'Token Artifact — Treasure'
      treasure.power = undefined
      treasure.toughness = undefined
      const activated = game.activate('halsin', { targetCardId: 'token' })
      expect(activated.ok, activated.error).toBe(true)
      game.resolve()
      const view = game.view(game.onBattlefield(1, 'token'))
      expect(view.typeLine).toMatch(/Artifact/)
      expect(view.typeLine).toMatch(/Creature/)
      expect(view.typeLine).toMatch(/Bear/)
      expect([view.power, view.toughness]).toEqual([4, 4])
    })
    it("can't target a nontoken permanent", () => {
      const game = table()
      game.put(1, 'Halsin, Emerald Archdruid', 'halsin')
      game.put(1, 'Grizzly Bears', 'bear')
      expect(game.activate('halsin', { targetCardId: 'bear' }).ok).toBe(false)
    })
  })

  describe('Tidal Terror', () => {
    const attack = (game: any) => { game.trigger([{ type: 'creature-attacks', cardId: 'terror', seatId: 1, defenderSeatId: 2 }]); game.resolve() }
    it("can't be blocked once two other untapped creatures are tapped", () => {
      const game = table()
      game.put(1, 'Tidal Terror', 'terror')
      game.put(1, 'Grizzly Bears', 'a')
      game.put(1, 'Grizzly Bears', 'b')
      attack(game)
      game.answer(1, { cardIds: ['a', 'b'] })
      expect(game.onBattlefield(1, 'a').rotation).toBe(90)
      expect(game.onBattlefield(1, 'b').rotation).toBe(90)
      expect(game.view(game.onBattlefield(1, 'terror')).keywords).toContain("Can't be blocked")
    })
    it('does nothing when you tap fewer than two creatures', () => {
      const game = table()
      game.put(1, 'Tidal Terror', 'terror')
      game.put(1, 'Grizzly Bears', 'a')
      game.put(1, 'Grizzly Bears', 'b')
      attack(game)
      game.answer(1, { cardIds: ['a'] })
      expect(game.onBattlefield(1, 'a').rotation).toBe(0)
      expect(game.view(game.onBattlefield(1, 'terror')).keywords).not.toContain("Can't be blocked")
    })
  })

  describe('Yasova Dragonclaw', () => {
    const combat = (game: any) => { game.trigger([{ type: 'beginning-of-combat', seatId: 1 }]) }
    it('steals a creature with less power for {1}{U/R}{U/R}, untaps it and gives it haste', () => {
      const game = table()
      game.put(1, 'Yasova Dragonclaw', 'yasova')
      const bear = game.put(2, 'Grizzly Bears', 'bear')
      bear.rotation = 90
      game.put(2, 'Yasova Dragonclaw', 'bigger')
      combat(game)
      expect(targetCardIds(game.state)).toEqual(['bear'])
      game.answer(1, { value: 'bear' })
      game.resolve()
      game.answer(1, { value: 'pay' })
      const stolen = game.onBattlefield(1, 'bear')
      expect(stolen).toBeDefined()
      expect(stolen.rotation).toBe(0)
      expect(game.view(stolen).keywords).toContain('Haste')
    })
    it("doesn't steal when the payment is declined", () => {
      const game = table()
      game.put(1, 'Yasova Dragonclaw', 'yasova')
      game.put(2, 'Grizzly Bears', 'bear')
      combat(game)
      game.answer(1, { value: 'bear' })
      game.resolve()
      game.answer(1, { value: 'decline' })
      expect(game.onBattlefield(2, 'bear')).toBeDefined()
    })
  })

  describe('Intimidation Campaign', () => {
    it('drains 1 and draws a card when it enters', () => {
      const game = table()
      game.put(1, 'Intimidation Campaign', 'campaign')
      game.trigger([{ type: 'permanent-entered', cardId: 'campaign', seatId: 1 }])
      game.resolve()
      expect(game.seats[1].lifeTotal).toBe(19)
      expect(game.seats[0].lifeTotal).toBe(21)
      expect(game.seats[0].handCards).toHaveLength(1)
    })
    it("may return to hand when you commit a crime, but not on an opponent's crime", () => {
      const game = table()
      game.put(1, 'Intimidation Campaign', 'campaign')
      game.trigger([{ type: 'crime-committed', seatId: 2 }])
      expect(game.state.stack).toHaveLength(0)
      game.trigger([{ type: 'crime-committed', seatId: 1 }])
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      game.answer(1, { value: 'yes' })
      expect(game.onBattlefield(1, 'campaign')).toBeUndefined()
      expect(game.ids(game.seats[0].handCards)).toContain('campaign')
    })
  })

  describe('Monstrosity of the Lake', () => {
    it("taps opponents' creatures and stuns them when you pay {5}", () => {
      const game = table()
      game.put(1, 'Monstrosity of the Lake', 'kraken')
      game.put(2, 'Grizzly Bears', 'theirs')
      game.put(1, 'Grizzly Bears', 'mine')
      game.trigger([{ type: 'permanent-entered', cardId: 'kraken', seatId: 1 }])
      game.resolve()
      game.answer(1, { value: 'pay' })
      expect(game.onBattlefield(2, 'theirs').rotation).toBe(90)
      expect(game.onBattlefield(2, 'theirs').stunCounters).toBe(1)
      expect(game.onBattlefield(1, 'mine').rotation).toBe(0)
    })
    it('does nothing when the payment is declined', () => {
      const game = table()
      game.put(1, 'Monstrosity of the Lake', 'kraken')
      game.put(2, 'Grizzly Bears', 'theirs')
      game.trigger([{ type: 'permanent-entered', cardId: 'kraken', seatId: 1 }])
      game.resolve()
      game.answer(1, { value: 'decline' })
      expect(game.onBattlefield(2, 'theirs').rotation).toBe(0)
    })
  })
})

describe("c10c-authored-planeswalkers", () => {
  // C10C: authored planeswalkers (loyalty abilities as activated abilities, as the imported planeswalkers).
  let cards: Map<string, any>
  const NAMES = ['Chandra, Novice Pyromancer', 'Ajani, the Greathearted', 'Angrath, the Flame-Chained', 'Vraska, Scheming Gorgon',
    'Ajani, Outland Chaperone', 'Domri Rade', 'Ajani, Valiant Protector', 'Tezzeret, Agent of Bolas', 'Sol Ring', 'Grizzly Bears', 'Llanowar Elves', 'Ajani Goldmane', 'Island', 'Forest']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => makeTable(cards)
  // Answer pending choices: every object offered, or "yes", or the first option.
  const answerFirst = (game: any) => {
    for (let guard = 0; guard < 5 && game.state.pendingKeywordChoice; guard += 1) {
      const choice = game.state.pendingKeywordChoice
      const decision = choice.decision ?? {}
      const options = decision.options ?? choice.options ?? []
      if (decision.type === 'chooseObjects') game.answer(choice.chooserSeatId, { cardIds: options.slice(0, decision.max ?? 1).map((option: any) => option.id) })
      else if (decision.type === 'orderObjects') game.answer(choice.chooserSeatId, { values: options.map((option: any) => option.id) })
      else game.answer(choice.chooserSeatId, { value: String(options[0]?.value ?? 'yes') })
    }
  }
  // The shared table helper has no second target or player target, so this calls the rules engine with them.
  const activateWith = (game: any, cardId: string, index: number, targetCardId?: string, secondTargetCardId?: string, targetSeatId?: number) =>
    activateLandAbility(game.seats, game.state, 1, cardId, index, targetCardId, undefined, targetSeatId, undefined, undefined, undefined,
      undefined, undefined, undefined, secondTargetCardId) as any
  const walker = (game: any, name: string, id: string, loyalty: number, seatId = 1) => {
    const card = game.put(seatId, name, id)
    card.numberCounter = loyalty
    return card
  }

  describe('C10C planeswalker spells', () => {
    it('casts each card for its mana cost', () => {
      for (const [name, cost] of [['Chandra, Novice Pyromancer', { red: 8 }], ['Ajani, the Greathearted', { green: 8, white: 8 }],
        ['Angrath, the Flame-Chained', { black: 8, red: 8 }], ['Vraska, Scheming Gorgon', { black: 7 }], ['Ajani, Outland Chaperone', { white: 7 }],
        ['Domri Rade', { red: 8, green: 8 }], ['Ajani, Valiant Protector', { green: 8, white: 8 }], ['Tezzeret, Agent of Bolas', { blue: 8, black: 8 }]] as const) {
        const game = table()
        const casted = game.cast(1, name, 'card')
        expect(casted?.ok, `${name}: ${casted?.error}`).toBe(true)
        expect(game.seats[0].manaCounters, name).toMatchObject(cost)
        game.resolve()
        expect(game.ids(game.seats[0].battlefieldCards), name).toContain('card')
      }
    })
  })

  describe('Chandra, Novice Pyromancer', () => {
    it('+1 gives Elementals +2/+0 and -2 deals 2 damage to any target', () => {
      const game = table()
      const chandra = walker(game, 'Chandra, Novice Pyromancer', 'chandra', 4)
      const bear = game.put(1, 'Grizzly Bears', 'bear')
      bear.type_line = 'Creature — Elemental Bear'
      const other = game.put(1, 'Llanowar Elves', 'elf')
      expect(game.activate('chandra', { index: 0 }).ok).toBe(true)
      game.resolve()
      expect(chandra.numberCounter).toBe(5)
      expect(game.view(bear).power).toBe(4)
      expect(game.view(other).power).toBe(1)
    })
    it('-1 adds {R}{R}', () => {
      const game = table()
      walker(game, 'Chandra, Novice Pyromancer', 'chandra', 4)
      game.seats[0].manaCounters.red = 0
      expect(game.activate('chandra', { index: 1 }).ok).toBe(true)
      game.resolve()
      expect(game.seats[0].manaCounters.red).toBe(2)
    })
    it('-2 deals 2 damage to a creature and is only a sorcery-speed ability', () => {
      const game = table()
      const chandra = walker(game, 'Chandra, Novice Pyromancer', 'chandra', 4)
      game.put(2, 'Llanowar Elves', 'theirs')
      expect(game.activate('chandra', { index: 2, targetCardId: 'theirs' }).ok).toBe(true)
      game.resolve()
      expect(chandra.numberCounter).toBe(2)
      expect(game.ids(game.seats[1].graveyardCards)).toContain('theirs')
    })
    it("can't pay more loyalty than it has", () => {
      const game = table()
      walker(game, 'Chandra, Novice Pyromancer', 'chandra', 1)
      expect(game.activate('chandra', { index: 2, targetCardId: 'chandra' }).ok).toBe(false)
    })
  })

  describe('Ajani, the Greathearted', () => {
    it('gives your creatures vigilance, gains 3 life and puts counters on creatures and other planeswalkers', () => {
      const game = table()
      walker(game, 'Ajani, the Greathearted', 'ajani', 5)
      const bear = game.put(1, 'Grizzly Bears', 'bear')
      const other = walker(game, 'Ajani Goldmane', 'goldmane', 4)
      const theirs = game.put(2, 'Grizzly Bears', 'theirs')
      expect(JSON.stringify(game.view(bear))).toMatch(/Vigilance/i)
      expect(JSON.stringify(game.view(game.put(2, 'Grizzly Bears', 'rival-bear')))).not.toMatch(/Vigilance/i)
      expect(game.activate('ajani', { index: 0 }).ok).toBe(true)
      game.resolve()
      expect(game.seats[0].lifeTotal).toBe(23)
      expect(game.activate('ajani', { index: 1 }).ok).toBe(false) // one loyalty ability a turn
      game.state.turnNumber += 2
      const ajani = game.onBattlefield(1, 'ajani')
      expect(game.activate('ajani', { index: 1 }).ok).toBe(true)
      game.resolve()
      expect(ajani.numberCounter).toBe(4)
      expect(game.view(bear)).toMatchObject({ power: 3, toughness: 3 })
      expect(game.view(theirs)).toMatchObject({ power: 2, toughness: 2 })
      expect(other.numberCounter).toBe(5)
    })
  })

  describe('Angrath, the Flame-Chained', () => {
    it('+1 makes each opponent discard a card and lose 2 life', () => {
      const game = table()
      const angrath = walker(game, 'Angrath, the Flame-Chained', 'angrath', 4)
      game.put(2, 'Island', 'held', 'handCards')
      expect(game.activate('angrath', { index: 0 }).ok).toBe(true)
      game.resolve()
      answerFirst(game)
      expect(angrath.numberCounter).toBe(5)
      expect(game.seats[1].lifeTotal).toBe(18)
      expect(game.ids(game.seats[1].graveyardCards)).toContain('held')
    })
    it('-3 steals a creature, untaps it and gives it haste; a cheap one is sacrificed at the next end step', () => {
      const game = table()
      walker(game, 'Angrath, the Flame-Chained', 'angrath', 4)
      const elf = game.put(2, 'Llanowar Elves', 'elf')
      elf.rotation = 90
      expect(game.activate('angrath', { index: 1, targetCardId: 'elf' }).ok).toBe(true)
      game.resolve()
      expect(game.onBattlefield(1, 'elf')).toBeDefined()
      expect(game.onBattlefield(1, 'elf').rotation).toBe(0)
      expect(JSON.stringify(game.view(game.onBattlefield(1, 'elf')))).toMatch(/Haste/i)
      // The sacrifice is marked for the next end step (as Footsteps of the Goryo).
      expect(game.onBattlefield(1, 'elf').sacrificeAtNextEndStepTurnNumber).toBe(2)
    })
    it('-3 on a creature with mana value 4 or more is not sacrificed', () => {
      const game = table()
      walker(game, 'Angrath, the Flame-Chained', 'angrath', 4)
      const big = game.put(2, 'Vraska, Scheming Gorgon', 'big')
      big.type_line = 'Creature — Test'
      big.cmc = 6
      expect(game.activate('angrath', { index: 1, targetCardId: 'big' }).ok).toBe(true)
      game.resolve()
      expect(game.onBattlefield(1, 'big')).toBeDefined()
      expect(game.onBattlefield(1, 'big').sacrificeAtNextEndStepTurnNumber).toBeUndefined()
    })
    it('-8 makes each opponent lose life equal to the cards in their graveyard', () => {
      const game = table()
      walker(game, 'Angrath, the Flame-Chained', 'angrath', 8)
      for (const id of ['g1', 'g2', 'g3']) game.put(2, 'Island', id, 'graveyardCards')
      expect(game.activate('angrath', { index: 2 }).ok).toBe(true)
      game.resolve()
      expect(game.seats[1].lifeTotal).toBe(17)
      expect(game.onBattlefield(1, 'angrath')).toBeUndefined()
    })
  })

  describe('Vraska, Scheming Gorgon', () => {
    it('+2 gives creatures you control +1/+0 and -3 destroys a creature', () => {
      const game = table()
      const vraska = walker(game, 'Vraska, Scheming Gorgon', 'vraska', 5)
      const bear = game.put(1, 'Grizzly Bears', 'bear')
      expect(game.activate('vraska', { index: 0 }).ok).toBe(true)
      game.resolve()
      expect(vraska.numberCounter).toBe(7)
      expect(game.view(bear).power).toBe(3)
      game.state.turnNumber += 2
      game.put(2, 'Grizzly Bears', 'theirs')
      expect(game.activate('vraska', { index: 1, targetCardId: 'theirs' }).ok).toBe(true)
      game.resolve()
      expect(vraska.numberCounter).toBe(4)
      expect(game.ids(game.seats[1].graveyardCards)).toContain('theirs')
    })
    it('-10 gives deathtouch and a damage trigger that makes the damaged opponent lose the game', () => {
      const game = table()
      walker(game, 'Vraska, Scheming Gorgon', 'vraska', 10)
      game.put(1, 'Grizzly Bears', 'bear')
      expect(game.activate('vraska', { index: 2 }).ok).toBe(true)
      game.resolve()
      expect(JSON.stringify(game.view(game.onBattlefield(1, 'bear')))).toMatch(/Deathtouch/i)
      game.trigger([{ type: 'damage-dealt', sourceCardId: 'bear', targetSeatId: 2, amount: 2, combatDamage: true }])
      expect(game.state.stack.length).toBeGreaterThan(0)
      game.resolve()
      expect(game.seats[1].pendingLossReason ?? game.seats[1].isEliminated).toBeTruthy()
    })
    it("-10 does not trigger for damage to yourself", () => {
      const game = table()
      walker(game, 'Vraska, Scheming Gorgon', 'vraska', 10)
      game.put(1, 'Grizzly Bears', 'bear')
      game.activate('vraska', { index: 2 })
      game.resolve()
      game.trigger([{ type: 'damage-dealt', sourceCardId: 'bear', targetSeatId: 1, amount: 2, combatDamage: true }])
      expect(game.state.stack).toHaveLength(0)
    })
  })

  describe('Ajani, Outland Chaperone', () => {
    it('+1 makes a Kithkin and -2 deals 4 damage to a tapped creature only', () => {
      const game = table()
      const ajani = walker(game, 'Ajani, Outland Chaperone', 'ajani', 3)
      game.put(2, 'Grizzly Bears', 'untapped')
      const tapped = game.put(2, 'Grizzly Bears', 'tapped')
      tapped.rotation = 90
      expect(game.activate('ajani', { index: 1, targetCardId: 'untapped' }).ok).toBe(false)
      expect(game.activate('ajani', { index: 0 }).ok).toBe(true)
      game.resolve()
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Kithkin')).toHaveLength(1)
      game.state.turnNumber += 2
      expect(game.activate('ajani', { index: 1, targetCardId: 'tapped' }).ok).toBe(true)
      game.resolve()
      expect(ajani.numberCounter).toBe(2)
      expect(game.ids(game.seats[1].graveyardCards)).toContain('tapped')
    })
    it('-8 puts nonland permanents with mana value 3 or less from the top X cards onto the battlefield', () => {
      const game = table()
      walker(game, 'Ajani, Outland Chaperone', 'ajani', 8)
      game.seats[0].mainDeck = []
      game.put(1, 'Island', 'land', 'mainDeck')
      game.put(1, 'Sol Ring', 'ring', 'mainDeck')
      game.put(1, 'Grizzly Bears', 'bear', 'mainDeck')
      game.put(1, 'Vraska, Scheming Gorgon', 'vraska-card', 'mainDeck')
      expect(game.activate('ajani', { index: 2 }).ok).toBe(true)
      game.resolve()
      const choice = game.state.pendingKeywordChoice
      expect(choice).toBeTruthy()
      // Only the nonland permanent cards with mana value 3 or less are offered.
      expect(choice.decision.options.map((option: any) => option.id).sort()).toEqual(['bear', 'ring'])
      game.answer(1, { cardIds: ['bear', 'ring'] })
      while (game.state.stack.length) game.resolve()
      expect(game.ids(game.seats[0].battlefieldCards)).toEqual(expect.arrayContaining(['bear', 'ring']))
      expect(game.ids(game.seats[0].mainDeck)).toEqual(expect.arrayContaining(['land', 'vraska-card']))
    })
  })

  describe('Domri Rade', () => {
    it('+1 puts a creature card from the top of the library into your hand, and leaves other cards', () => {
      const game = table()
      walker(game, 'Domri Rade', 'domri', 3)
      game.seats[0].mainDeck = []
      game.put(1, 'Grizzly Bears', 'top-bear', 'mainDeck')
      expect(game.activate('domri', { index: 0 }).ok).toBe(true)
      game.resolve()
      answerFirst(game)
      expect(game.ids(game.seats[0].handCards)).toContain('top-bear')
    })
    it('+1 leaves a noncreature top card where it is', () => {
      const game = table()
      walker(game, 'Domri Rade', 'domri', 3)
      game.seats[0].mainDeck = []
      game.put(1, 'Island', 'top-land', 'mainDeck')
      game.activate('domri', { index: 0 })
      game.resolve()
      answerFirst(game)
      expect(game.seats[0].handCards).toHaveLength(0)
      expect(game.ids(game.seats[0].mainDeck)).toContain('top-land')
    })
    it('-2 has your creature fight another creature', () => {
      const game = table()
      walker(game, 'Domri Rade', 'domri', 3)
      game.put(1, 'Grizzly Bears', 'mine')
      game.put(2, 'Llanowar Elves', 'theirs')
      const activated = activateWith(game, 'domri', 1, 'mine', 'theirs')
      expect(activated.ok, activated.error).toBe(true)
      game.resolve()
      expect(game.ids(game.seats[1].graveyardCards)).toContain('theirs')
      expect(game.onBattlefield(1, 'mine')?.damageMarked).toBe(1)
    })
    it('-7 gives your creatures double strike, trample, hexproof and haste', () => {
      const game = table()
      walker(game, 'Domri Rade', 'domri', 7)
      const bear = game.put(1, 'Grizzly Bears', 'bear')
      const theirs = game.put(2, 'Grizzly Bears', 'theirs')
      expect(game.activate('domri', { index: 2 }).ok).toBe(true)
      game.resolve()
      for (const keyword of ['Double Strike', 'Trample', 'Hexproof', 'Haste']) {
        expect(JSON.stringify(game.view(bear)), keyword).toMatch(new RegExp(keyword, 'i'))
        expect(JSON.stringify(game.view(theirs)), keyword).not.toMatch(new RegExp(keyword, 'i'))
      }
    })
  })

  describe('Ajani, Valiant Protector', () => {
    it('+2 puts two +1/+1 counters on a creature', () => {
      const game = table()
      const ajani = walker(game, 'Ajani, Valiant Protector', 'ajani', 3)
      const bear = game.put(1, 'Grizzly Bears', 'bear')
      expect(game.activate('ajani', { index: 0, targetCardIds: ['bear'] }).ok).toBe(true)
      game.resolve()
      expect(ajani.numberCounter).toBe(5)
      expect(bear.plusOneCounters).toBe(2)
    })
    it('+1 reveals until a creature card, puts it into your hand and the rest on the bottom', () => {
      const game = table()
      walker(game, 'Ajani, Valiant Protector', 'ajani', 3)
      game.seats[0].mainDeck = []
      game.put(1, 'Island', 'bottom-land', 'mainDeck')
      game.put(1, 'Grizzly Bears', 'bear', 'mainDeck')
      game.put(1, 'Forest', 'top-forest', 'mainDeck')
      expect(game.activate('ajani', { index: 1 }).ok).toBe(true)
      game.resolve()
      answerFirst(game)
      expect(game.ids(game.seats[0].handCards)).toEqual(['bear'])
      expect(game.seats[0].mainDeck).toHaveLength(2)
      expect(game.ids(game.seats[0].mainDeck)).toEqual(expect.arrayContaining(['top-forest', 'bottom-land']))
    })
    it('-11 puts counters equal to your life total on a creature and gives it trample', () => {
      const game = table()
      walker(game, 'Ajani, Valiant Protector', 'ajani', 11)
      const bear = game.put(1, 'Grizzly Bears', 'bear')
      expect(game.activate('ajani', { index: 2, targetCardId: 'bear' }).ok).toBe(true)
      game.resolve()
      expect(bear.plusOneCounters).toBe(20)
      expect(JSON.stringify(game.view(bear))).toMatch(/Trample/i)
    })
  })

  describe('Tezzeret, Agent of Bolas', () => {
    it('+1 puts an artifact card from the top five into your hand and the rest on the bottom', () => {
      const game = table()
      walker(game, 'Tezzeret, Agent of Bolas', 'tezzeret', 3)
      game.seats[0].mainDeck = []
      game.put(1, 'Island', 'deep', 'mainDeck')
      game.put(1, 'Sol Ring', 'ring', 'mainDeck')
      game.put(1, 'Forest', 'top', 'mainDeck')
      expect(game.activate('tezzeret', { index: 0 }).ok).toBe(true)
      game.resolve()
      answerFirst(game)
      expect(game.ids(game.seats[0].handCards)).toEqual(['ring'])
      expect(game.seats[0].mainDeck).toHaveLength(2)
    })
    it('-1 makes an artifact a 5/5 artifact creature, and only an artifact is a legal target', () => {
      const game = table()
      walker(game, 'Tezzeret, Agent of Bolas', 'tezzeret', 3)
      const ring = game.put(1, 'Sol Ring', 'ring')
      game.put(1, 'Grizzly Bears', 'bear')
      expect(game.activate('tezzeret', { index: 1, targetCardId: 'bear' }).ok).toBe(false)
      expect(game.activate('tezzeret', { index: 1, targetCardId: 'ring' }).ok).toBe(true)
      game.resolve()
      expect(game.view(ring)).toMatchObject({ power: 5, toughness: 5 })
      expect(JSON.stringify(game.view(ring))).toMatch(/Creature/)
    })
    it('-4 drains X life, where X is twice the number of artifacts you control', () => {
      const game = table()
      walker(game, 'Tezzeret, Agent of Bolas', 'tezzeret', 4)
      game.put(1, 'Sol Ring', 'ring-1')
      game.put(1, 'Sol Ring', 'ring-2')
      game.put(1, 'Sol Ring', 'ring-3')
      const activated = activateWith(game, 'tezzeret', 2, undefined, undefined, 2)
      expect(activated.ok, activated.error).toBe(true)
      game.resolve()
      expect(game.seats[1].lifeTotal).toBe(14)
      expect(game.seats[0].lifeTotal).toBe(26)
    })
  })
})

describe("c12c-authored-spells", () => {
  // C12C: authored instants and sorceries (spellAbility, as AS2): dice, becomes-effects, library and exile.
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(['Attempted Murder', 'Phantasmal Form', 'Fractalize', 'Lifecraft Awakening', 'Demonic Bargain',
      'Urza\'s Ruinous Blast', 'Roots of Wisdom', 'Grizzly Bears', 'Hill Giant', 'Jace Beleren', 'Forest', 'Island', 'Bonesplitter',
      'Pacifism', 'Sol Ring', 'Smuggler\'s Copter', 'Llanowar Elves', 'Gideon Jura', 'Serra Angel', 'Pulse of the Forge', 'Cosmic Rebirth', 'Kamahl\'s Summons', 'Diminishing Returns', 'Nemesis Trap', 'Chaos Warp', 'Remand', 'Reckless Crew'])
  })

  const table = (extra?: (copy: any, seats: any[]) => void) => c7Table(cards, extra)
  const characteristics = (game: any, id: string) => {
    const card = game.seats.flatMap((seat: any) => seat.battlefieldCards).find((candidate: any) => candidate.id === id)
    return deriveCardCharacteristics(card, game.state.continuousEffects, game.seats, game.state)
  }
  const tokensOf = (game: any, seat: number) => game.seats[seat - 1].battlefieldCards.filter((card: any) => !/^[a-z]+-\d+$/.test(card.id))

  describe('C12C authored spells', () => {
    it('Attempted Murder makes a Storm Crow for each odd die and two -1/-1 counters for each even die', () => {
      const game = table((copy, seats) => seats[1].battlefieldCards.push(copy('Hill Giant', 'big-2', 2, { power: '30', toughness: '30' })))
      expect(game.cast('Attempted Murder', { targetCardId: 'big-2' }, { xValue: 6 }).ok).toBe(true)
      game.resolve()
      const crows = tokensOf(game, 1)
      const counters = game.seats[1].battlefieldCards.find((card: any) => card.id === 'big-2').minusOneCounters ?? 0
      // Six dice: every one is odd (a Bird) or even (two counters).
      expect(counters % 2).toBe(0)
      expect(crows.length + counters / 2).toBe(6)
      for (const crow of crows) {
        expect(crow.name).toBe('Storm Crow')
        expect(hasKeyword(characteristics(game, crow.id), 'Flying')).toBe(true)
      }
      expect(table().cast('Attempted Murder', { targetCardId: 'jace-2' }, { xValue: 1 }).ok).toBe(false)
    })

    it('Phantasmal Form turns up to two creatures into 3/3 blue Illusions with flying and draws a card', () => {
      const game = table()
      expect(game.cast('Phantasmal Form', { targetCardIds: ['bears-1', 'giant-2'] }).ok).toBe(true)
      game.resolve()
      for (const id of ['bears-1', 'giant-2']) {
        const changed = characteristics(game, id)
        expect([changed.power, changed.toughness]).toEqual([3, 3])
        expect(hasKeyword(changed, 'Flying')).toBe(true)
        expect(changed.typeLine).toMatch(/Illusion/)
        expect(changed.colors).toContain('U')
      }
      expect(characteristics(game, 'giant-1').power).toBe(3)
      expect(hasKeyword(characteristics(game, 'giant-1'), 'Flying')).toBe(false)
      expect(game.ids(1, 'handCards')).toHaveLength(1)
      const none = table()
      expect(none.cast('Phantasmal Form', {}).ok).toBe(true)
      none.resolve()
      expect(none.ids(1, 'handCards')).toHaveLength(1)
      expect(table().cast('Phantasmal Form', { targetCardIds: ['bears-1', 'giant-1', 'giant-2'] }).ok).toBe(false)
    })

    it('Fractalize makes the creature a green and blue Fractal with base power and toughness X plus 1', () => {
      const game = table()
      expect(game.cast('Fractalize', { targetCardId: 'giant-2' }, { xValue: 2 }).ok).toBe(true)
      game.resolve()
      const changed = characteristics(game, 'giant-2')
      expect([changed.power, changed.toughness]).toEqual([3, 3])
      expect([...changed.colors].sort()).toEqual(['G', 'U'])
      expect(changed.typeLine).toMatch(/Fractal/)
      expect(changed.typeLine).not.toMatch(/Giant/)
      expect(table().cast('Fractalize', { targetCardId: 'jace-2' }, { xValue: 1 }).ok).toBe(false)
    })

    it('Lifecraft Awakening puts X counters on your artifact and animates one that is not a creature or Vehicle', () => {
      const game = table((copy, seats) => seats[0].battlefieldCards.push(copy('Smuggler\'s Copter', 'copter-1', 1)))
      expect(game.cast('Lifecraft Awakening', { targetCardId: 'ring-1' }, { xValue: 2 }).ok).toBe(true)
      game.resolve()
      const ring = game.seats[0].battlefieldCards.find((card: any) => card.id === 'ring-1')
      expect(ring.plusOneCounters).toBe(2)
      const animated = characteristics(game, 'ring-1')
      expect([animated.power, animated.toughness]).toEqual([2, 2])
      expect(animated.typeLine).toMatch(/Artifact Creature|Creature Artifact/)
      expect(animated.typeLine).toMatch(/Construct/)
      expect(game.cast('Lifecraft Awakening', { targetCardId: 'copter-1' }, { xValue: 1 }).ok).toBe(true)
      game.resolve()
      const copter = game.seats[0].battlefieldCards.find((card: any) => card.id === 'copter-1')
      expect(copter.plusOneCounters).toBe(1)
      expect(characteristics(game, 'copter-1').typeLine).not.toMatch(/Construct/)
      expect(table().cast('Lifecraft Awakening', { targetCardId: 'ring-2' }, { xValue: 1 }).ok).toBe(false)
      expect(table().cast('Lifecraft Awakening', { targetCardId: 'bears-1' }, { xValue: 1 }).ok).toBe(false)
    })

    it('Demonic Bargain exiles the top thirteen cards, then searches for a card into your hand', () => {
      const game = table((copy, seats) => {
        for (let index = 0; index < 20; index += 1) seats[0].mainDeck.push(copy(index === 3 ? 'Sol Ring' : 'Island', `lib-${index}`, 1))
      })
      expect(game.cast('Demonic Bargain').ok).toBe(true)
      game.resolve(['lib-3'])
      expect(game.ids(1, 'exileCards')).toHaveLength(13)
      expect(game.ids(1, 'handCards')).toEqual(['lib-3'])
      expect(game.seats[0].mainDeck).toHaveLength(3 + 20 - 13 - 1)
    })

    it('Urza\'s Ruinous Blast needs a legendary creature or planeswalker and exiles the nonlegendary nonland permanents', () => {
      const without = table((copy, seats) => { seats[0].battlefieldCards = seats[0].battlefieldCards.filter((card: any) => card.id !== 'jace-1') })
      const refused = without.cast('Urza\'s Ruinous Blast')
      expect(refused.ok).toBe(false)
      const game = table((copy, seats) => seats[0].battlefieldCards.push(copy('Gideon Jura', 'gideon-1', 1, { counters: { loyalty: 6 } })))
      const cast = game.cast('Urza\'s Ruinous Blast')
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      expect(game.ids(1)).toEqual(['forest-1', 'gideon-1', 'jace-1'])
      expect(game.ids(2)).toEqual(['forest-2', 'jace-2'])
      expect(getCardSpellDefinition(game.copy('Urza\'s Ruinous Blast', 'x', 1))).toBeTruthy()
    })

    it('Roots of Wisdom mills three, then returns a land or Elf card, or draws if there is none', () => {
      const land = table((copy, seats) => seats[0].mainDeck.push(copy('Island', 'lib-a', 1), copy('Island', 'lib-b', 1), copy('Island', 'lib-c', 1)))
      expect(land.cast('Roots of Wisdom').ok).toBe(true)
      land.resolve(['lib-a'])
      expect(land.ids(1, 'handCards')).toEqual(['lib-a'])
      expect(land.ids(1, 'graveyardCards')).toEqual(['Roots of Wisdom-card', 'grave-1', 'lib-b', 'lib-c'].sort())
      const none = table((copy, seats) => {
        seats[0].graveyardCards.length = 0
        seats[0].mainDeck.length = 0
        seats[0].mainDeck.push(copy('Hill Giant', 'lib-a', 1), copy('Hill Giant', 'lib-b', 1), copy('Hill Giant', 'lib-c', 1), copy('Hill Giant', 'lib-d', 1))
      })
      expect(none.cast('Roots of Wisdom').ok).toBe(true)
      none.resolve()
      expect(none.ids(1, 'handCards')).toEqual(['lib-a'])
      expect(none.ids(1, 'graveyardCards')).toEqual(['Roots of Wisdom-card', 'lib-b', 'lib-c', 'lib-d'])
      const elf = table((copy, seats) => seats[0].mainDeck.push(copy('Llanowar Elves', 'lib-elf', 1), copy('Hill Giant', 'lib-b', 1), copy('Hill Giant', 'lib-c', 1)))
      expect(elf.cast('Roots of Wisdom').ok).toBe(true)
      elf.resolve(['lib-elf'])
      expect(elf.ids(1, 'handCards')).toEqual(['lib-elf'])
    })

    it('Pulse of the Forge returns to hand only while the damaged player\'s controller has more life than you', () => {
      const ahead = table((copy, seats) => { seats[1].lifeTotal = 25 })
      expect(ahead.cast('Pulse of the Forge', { targetSeatId: 2 }).ok).toBe(true)
      ahead.resolve()
      expect(ahead.seats[1].lifeTotal).toBe(21)
      expect(ahead.ids(1, 'handCards')).toEqual(['Pulse of the Forge-card'])
      const level = table()
      expect(level.cast('Pulse of the Forge', { targetSeatId: 2 }).ok).toBe(true)
      level.resolve()
      expect(level.seats[1].lifeTotal).toBe(16)
      expect(level.ids(1, 'handCards')).toEqual([])
      const walker = table((copy, seats) => {
        seats[1].lifeTotal = 30
        seats[1].battlefieldCards.find((card: any) => card.id === 'jace-2').numberCounter = 3
      })
      expect(walker.cast('Pulse of the Forge', { targetCardId: 'jace-2' }).ok).toBe(true)
      walker.resolve()
      expect(walker.seats[1].lifeTotal).toBe(30)
      expect(walker.ids(2)).not.toContain('jace-2')
      expect(walker.ids(1, 'handCards')).toEqual(['Pulse of the Forge-card'])
      expect(table().cast('Pulse of the Forge', { targetCardId: 'giant-2' }).ok).toBe(false)
    })

    it('Cosmic Rebirth puts a cheap permanent card onto the battlefield or into your hand, and anything else into your hand', () => {
      const extra = (copy: any, seats: any[]) => seats[0].graveyardCards.push(copy('Smuggler\'s Copter', 'dead-copter', 1), copy('Hill Giant', 'dead-giant', 1))
      const field = table(extra)
      expect(field.cast('Cosmic Rebirth', { targetCardId: 'dead-copter' }).ok).toBe(true)
      field.resolve(['battlefield'])
      expect(field.ids(1)).toContain('dead-copter')
      expect(field.seats[0].lifeTotal).toBe(23)
      const hand = table(extra)
      expect(hand.cast('Cosmic Rebirth', { targetCardId: 'dead-copter' }).ok).toBe(true)
      hand.resolve(['hand'])
      expect(hand.ids(1, 'handCards')).toEqual(['dead-copter'])
      const dear = table(extra)
      expect(dear.cast('Cosmic Rebirth', { targetCardId: 'dead-giant' }).ok).toBe(true)
      dear.resolve()
      expect(dear.ids(1, 'handCards')).toEqual(['dead-giant'])
      expect(dear.ids(1)).not.toContain('dead-giant')
      expect(table().cast('Cosmic Rebirth', { targetCardId: 'grave-2' }).ok).toBe(false)
    })

    it('Kamahl\'s Summons gives each player a Bear for each creature card they reveal', () => {
      const game = table((copy, seats) => {
        seats[0].handCards.push(copy('Hill Giant', 'hand-giant-1', 1), copy('Grizzly Bears', 'hand-bears-1', 1), copy('Island', 'hand-island-1', 1))
        seats[1].handCards.push(copy('Hill Giant', 'hand-giant-2', 2), copy('Grizzly Bears', 'hand-bears-2', 2))
      })
      expect(game.cast('Kamahl\'s Summons').ok).toBe(true)
      game.resolve(['hand-giant-1,hand-bears-1', 'hand-bears-2'])
      expect(tokensOf(game, 1).map((card: any) => card.name)).toEqual(['Bear', 'Bear'])
      expect(tokensOf(game, 2).map((card: any) => card.name)).toEqual(['Bear'])
      expect(game.ids(1, 'handCards')).toEqual(['hand-bears-1', 'hand-giant-1', 'hand-island-1'])
    })

    it('Diminishing Returns shuffles hands and graveyards away, exiles ten of your cards and lets each player draw up to seven', () => {
      const game = table((copy, seats) => {
        for (const seat of seats) {
          for (let index = 0; index < 30; index += 1) seat.mainDeck.push(copy('Island', `lib-${seat.id}-${index}`, seat.id))
          seat.handCards.push(copy('Forest', `hand-${seat.id}`, seat.id))
        }
      })
      expect(game.cast('Diminishing Returns').ok).toBe(true)
      resolveTopOfStack(game.seats, game.state, getBattlefieldTriggeredAbilities)
      for (const [seatId, amount] of [[1, 7], [2, 3]]) {
        expect(game.state.pendingKeywordChoice.decision).toMatchObject({ type: 'chooseNumber', chooserSeatId: seatId, min: 0, max: 7 })
        expect(resolvePendingKeywordChoice(game.seats, game.state, seatId, { value: amount }).ok).toBe(true)
      }
      game.resolve()
      expect(game.ids(1, 'exileCards')).toHaveLength(10)
      expect(game.ids(2, 'exileCards')).toHaveLength(0)
      expect(game.ids(1, 'handCards')).toHaveLength(7)
      expect(game.ids(2, 'handCards')).toHaveLength(3)
      expect(game.ids(2, 'graveyardCards')).toEqual([])
      expect(game.seats[0].mainDeck.length + 7 + 10).toBe(3 + 30 + 1 + 1)
    })

    it('Nemesis Trap exiles an attacking creature and makes a token copy of it that is exiled at the end step', () => {
      const game = table()
      game.state.attackers = [{ cardId: 'giant-2' }]
      const cast = game.cast('Nemesis Trap', { targetCardId: 'giant-2' })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      expect(game.ids(2)).not.toContain('giant-2')
      expect(game.ids(2, 'exileCards')).toEqual(['giant-2'])
      const copies = tokensOf(game, 1)
      expect(copies.map((card: any) => card.name)).toEqual(['Hill Giant'])
      expect(JSON.stringify(copies[0])).toMatch(/exile/i)
      const notAttacking = table()
      expect(notAttacking.cast('Nemesis Trap', { targetCardId: 'giant-2' }).ok).toBe(false)
    })

    it('Nemesis Trap costs {B}{B} only while a white creature is attacking', () => {
      const poor = (attacker: boolean) => {
        const game = table((copy, seats) => {
          seats[0].manaCounters = { white: 0, blue: 0, black: 2, red: 0, green: 0, colorless: 0 }
          seats[1].battlefieldCards.push(copy('Serra Angel', 'angel-2', 2))
        })
        game.state.attackers = attacker ? [{ cardId: 'angel-2' }, { cardId: 'giant-2' }] : [{ cardId: 'giant-2' }]
        return game
      }
      expect(poor(false).cast('Nemesis Trap', { targetCardId: 'giant-2' }, { costs: { alternative: 0 } }).ok).toBe(false)
      const cheap = poor(true)
      const cast = cheap.cast('Nemesis Trap', { targetCardId: 'giant-2' }, { costs: { alternative: 0 } })
      expect(cast.ok, cast.error).toBe(true)
      cheap.resolve()
      expect(cheap.ids(2, 'exileCards')).toEqual(['giant-2'])
    })

    it('Chaos Warp shuffles the permanent into its owner\'s library, then a permanent card on top enters the battlefield', () => {
      const before = table().seats[1].battlefieldCards.length
      const lands = table()
      expect(lands.cast('Chaos Warp', { targetCardId: 'giant-2' }).ok).toBe(true)
      lands.resolve()
      // Every card in that library is a permanent card, so one of them (maybe the Giant itself) enters.
      // (The Pacifism on the Giant is put into the graveyard as a state-based action either way.)
      expect(lands.seats[1].battlefieldCards).toHaveLength(before - 1)
      expect(lands.ids(2, 'graveyardCards')).toContain('pacifism-2')
      expect(lands.seats[1].mainDeck).toHaveLength(3)
      expect(lands.ids(1)).toEqual(table().ids(1))
      const spells = table((copy, seats) => {
        seats[1].mainDeck.length = 0
        seats[1].mainDeck.push(copy('Remand', 'lib-a', 2), copy('Remand', 'lib-b', 2), copy('Remand', 'lib-c', 2))
      })
      expect(spells.cast('Chaos Warp', { targetCardId: 'giant-2' }).ok).toBe(true)
      spells.resolve()
      // Nothing enters when the revealed top card is an instant; the Giant came back only if it was on top.
      const giantBack = spells.ids(2).includes('giant-2')
      expect(spells.seats[1].battlefieldCards).toHaveLength(giantBack ? before - 1 : before - 2)
      expect(spells.seats[1].mainDeck).toHaveLength(giantBack ? 3 : 4)
      expect(table().cast('Chaos Warp', { targetCardId: 'nothing' }).ok).toBe(false)
    })

    it('Reckless Crew makes a Dwarf Berserker for each Vehicle and Equipment you control and may attach an Equipment', () => {
      const game = table((copy, seats) => seats[0].battlefieldCards.push(copy('Bonesplitter', 'splitter-1', 1), copy('Smuggler\'s Copter', 'copter-1', 1)))
      expect(game.cast('Reckless Crew').ok).toBe(true)
      game.resolve(['splitter-1', 'splitter-1'])
      const crew = tokensOf(game, 1)
      expect(crew.map((card: any) => card.name)).toEqual(['Dwarf Berserker', 'Dwarf Berserker'])
      const splitter = game.seats[0].battlefieldCards.find((card: any) => card.id === 'splitter-1')
      expect(crew.map((card: any) => card.id)).toContain(splitter.attachedToCardId)
      expect([characteristics(game, crew[0].id).power, characteristics(game, crew[0].id).toughness]).toEqual([2, 1])
      const none = table()
      expect(none.cast('Reckless Crew').ok).toBe(true)
      none.resolve()
      expect(tokensOf(none, 1)).toHaveLength(0)
    })
  })
})

describe("c13a-authored-quantities", () => {
  // C13A: authored spells whose blocker was a quantity (spellAbility, the imported form).
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(['Traumatize', 'Burden of Greed', 'Allied Strategies', 'Dark Deal', 'Beacon of Immortality',
      "Hidetsugu's Second Rite", 'Crush Underfoot', 'Might of the Nephilim', 'Breathe Your Last',
      'Grizzly Bears', 'Hill Giant', 'Jace Beleren', 'Forest', 'Island', 'Bonesplitter', 'Pacifism', 'Sol Ring',
      'Dragonlord Ojutai', 'Ornithopter', 'Corrupted Resolve', 'Opt', 'Eldritch Pact', "Predator's Rapport", 'Cackling Flames', 'Flunk', 'Parting Thoughts', 'Breakthrough',
      'Crypt Incursion', 'Gather the Townsfolk', 'Llanowar Elves'])
  })

  const table = (extra?: (copy: any, seats: any[]) => void) => c7Table(cards, extra)
  const power = (game: any, id: string, seat = 1) => {
    const card = game.seats[seat - 1].battlefieldCards.find((item: any) => item.id === id)
    return deriveCardCharacteristics(card, game.state.continuousEffects, game.seats, game.state) as any
  }

  describe('C13A quantities', () => {
    it('Traumatize mills half the target library, rounded down', () => {
      for (const [size, milled] of [[3, 1], [6, 3], [1, 0]] as const) {
        const game = table((copy, seats) => { seats[1].mainDeck = Array.from({ length: size }, (_, index) => copy('Island', `lib-${index}`, 2)) })
        const cast = game.cast('Traumatize', { targetSeatId: 2 })
        expect(cast.ok, cast.error).toBe(true)
        game.resolve()
        expect(game.seats[1].mainDeck.length).toBe(size - milled)
        expect(game.seats[1].graveyardCards.length).toBe(1 + milled)
      }
    })

    it('Burden of Greed counts the tapped artifacts the target controls', () => {
      for (const tapped of [1, 2]) {
        const game = table((copy, seats) => {
          seats[1].battlefieldCards.find((card: any) => card.id === 'ring-2').rotation = 90
          if (tapped === 2) seats[1].battlefieldCards.find((card: any) => card.id === 'splitter-2').rotation = 90
          // The caster's own tapped artifact does not count for the target.
          seats[0].battlefieldCards.find((card: any) => card.id === 'ring-1').rotation = 90
        })
        expect(game.cast('Burden of Greed', { targetSeatId: 2 }).ok).toBe(true)
        game.resolve()
        expect(game.seats[1].lifeTotal).toBe(20 - tapped)
        expect(game.seats[0].lifeTotal).toBe(20)
      }
    })

    it('Allied Strategies draws for each basic land type among the target player\'s lands', () => {
      for (const types of [1, 2]) {
        const game = table((copy, seats) => { if (types === 2) seats[1].battlefieldCards.push(copy('Island', 'island-2', 2)) })
        expect(game.cast('Allied Strategies', { targetSeatId: 2 }).ok).toBe(true)
        game.resolve()
        expect(game.seats[1].handCards.length).toBe(types)
        expect(game.seats[0].handCards.length).toBe(0)
      }
    })

    it('Dark Deal has each player discard their hand and draw that many minus one', () => {
      const game = table((copy, seats) => {
        seats[1].handCards.push(copy('Island', 'hand-2a', 2), copy('Island', 'hand-2b', 2), copy('Island', 'hand-2c', 2))
        seats[0].handCards.push(copy('Island', 'hand-1a', 1))
      })
      expect(game.cast('Dark Deal').ok).toBe(true)
      game.resolve()
      // Seat 1 discarded one card (draws none); seat 2 discarded three (draws two).
      expect(game.seats[0].handCards.length).toBe(0)
      expect(game.seats[1].handCards.length).toBe(2)
      expect(game.ids(2, 'graveyardCards')).toContain('hand-2a')
      expect(game.ids(1, 'graveyardCards')).toContain('hand-1a')
    })

    it('Dark Deal draws nothing for an empty hand', () => {
      const game = table()
      expect(game.cast('Dark Deal').ok).toBe(true)
      game.resolve()
      expect(game.seats[0].handCards.length).toBe(0)
      expect(game.seats[1].handCards.length).toBe(0)
    })

    it('Beacon of Immortality doubles the life total and shuffles into the library', () => {
      for (const life of [20, 7]) {
        const game = table((_copy, seats) => { seats[1].lifeTotal = life })
        const before = game.seats[0].mainDeck.length
        expect(game.cast('Beacon of Immortality', { targetSeatId: 2 }).ok).toBe(true)
        game.resolve()
        expect(game.seats[1].lifeTotal).toBe(life * 2)
        expect(game.seats[0].mainDeck.length).toBe(before + 1)
        expect(game.ids(1, 'graveyardCards')).not.toContain('Beacon of Immortality-card')
      }
    })

    it("Hidetsugu's Second Rite deals 10 damage only to a player with exactly 10 life", () => {
      for (const [life, after] of [[10, 0], [11, 11], [9, 9]] as const) {
        const game = table((_copy, seats) => { seats[1].lifeTotal = life })
        expect(game.cast("Hidetsugu's Second Rite", { targetSeatId: 2 }).ok).toBe(true)
        game.resolve()
        expect(game.seats[1].lifeTotal).toBe(after)
      }
    })

    it('Crush Underfoot has the chosen Giant deal damage equal to its power', () => {
      const game = table()
      const cast = game.cast('Crush Underfoot', { targetCardId: 'giant-2' })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve(['giant-1'])
      // Hill Giant (3/3) deals 3 to the opposing Hill Giant.
      expect(game.ids(2)).not.toContain('giant-2')
      expect(game.ids(2, 'graveyardCards')).toContain('giant-2')
      expect(game.ids(1)).toContain('giant-1')
    })

    it('Crush Underfoot with a 1-power Giant deals only 1 damage; without a Giant it deals none', () => {
      const small = table((_copy, seats) => { seats[0].battlefieldCards.find((card: any) => card.id === 'giant-1').power = '1' })
      expect(small.cast('Crush Underfoot', { targetCardId: 'giant-2' }).ok).toBe(true)
      small.resolve(['giant-1'])
      expect(small.ids(2)).toContain('giant-2')
      expect(small.seats[1].battlefieldCards.find((card: any) => card.id === 'giant-2').damageMarked).toBe(1)
      const none = table((_copy, seats) => { seats[0].battlefieldCards = seats[0].battlefieldCards.filter((card: any) => card.id !== 'giant-1') })
      expect(none.cast('Crush Underfoot', { targetCardId: 'giant-2' }).ok).toBe(true)
      none.resolve()
      expect(none.seats[1].battlefieldCards.find((card: any) => card.id === 'giant-2').damageMarked).toBe(0)
      // The target must be a creature.
      expect(table().cast('Crush Underfoot', { targetCardId: 'jace-2' }).ok).toBe(false)
    })

    it('Corrupted Resolve counters a spell only when its controller is poisoned', () => {
      for (const [poison, countered] of [[1, true], [3, true], [0, false]] as const) {
        const game = table((_copy, seats) => { seats[1].poisonCounters = poison })
        expect(game.castAs(2, 'Opt').ok).toBe(true)
        const cast = game.cast('Corrupted Resolve', { stackObjectId: game.state.stack[0].id })
        expect(cast.ok, cast.error).toBe(true)
        game.resolve()
        expect(game.state.stack).toEqual([])
        expect(game.ids(2, 'graveyardCards').includes('Opt-card-2'), `poison ${poison}`).toBe(true)
        // An uncountered Opt resolves and draws; a countered one does not.
        expect(game.seats[1].handCards.length, `poison ${poison}`).toBe(countered ? 0 : 1)
      }
    })

    it('Eldritch Pact draws and loses life equal to the target graveyard size', () => {
      for (const size of [1, 3]) {
        const game = table((copy, seats) => { for (let index = 1; index < size; index += 1) seats[1].graveyardCards.push(copy('Island', `extra-${index}`, 2)) })
        game.seats[1].mainDeck.push(...Array.from({ length: 4 }, (_, index) => ({ ...structuredClone(cards.get('Island')), id: `more-${index}` })))
        expect(game.cast('Eldritch Pact', { targetSeatId: 2 }).ok).toBe(true)
        game.resolve()
        expect(game.seats[1].handCards.length).toBe(size)
        expect(game.seats[1].lifeTotal).toBe(20 - size)
        expect(game.seats[0].lifeTotal).toBe(20)
      }
    })

    it("Predator's Rapport gains power plus toughness of your creature", () => {
      for (const [id, gain] of [['bears-1', 4], ['giant-1', 6]] as const) {
        const game = table()
        expect(game.cast("Predator's Rapport", { targetCardId: id }).ok).toBe(true)
        game.resolve()
        expect(game.seats[0].lifeTotal).toBe(20 + gain)
      }
      expect(table().cast("Predator's Rapport", { targetCardId: 'bears-2' }).ok).toBe(false)
    })

    it('Cackling Flames deals 3 damage, or 5 with no cards in hand (hellbent)', () => {
      for (const [hand, damage] of [[1, 3], [0, 5]] as const) {
        const game = table((copy, seats) => { for (let index = 0; index < hand; index += 1) seats[0].handCards.push(copy('Island', `hand-${index}`, 1)) })
        expect(game.cast('Cackling Flames', { targetSeatId: 2 }).ok).toBe(true)
        game.resolve()
        expect(game.seats[1].lifeTotal).toBe(20 - damage)
      }
    })

    it("Flunk gives -X/-X where X is 7 minus the cards in the target's controller's hand", () => {
      for (const [hand, shrink] of [[0, 7], [5, 2], [9, -2]] as const) {
        const game = table((copy, seats) => { for (let index = 0; index < hand; index += 1) seats[1].handCards.push(copy('Island', `hand-${index}`, 2)) })
        expect(game.cast('Flunk', { targetCardId: 'giant-2' }).ok).toBe(true)
        game.resolve()
        if (shrink === 7) expect(game.ids(2)).not.toContain('giant-2')
        else expect(Number(power(game, 'giant-2', 2).power), `hand ${hand}`).toBe(3 - shrink)
      }
    })

    it('Parting Thoughts destroys the creature and draws and loses life for its counters', () => {
      for (const counters of [0, 2, 3]) {
        const game = table((_copy, seats) => {
          const giant = seats[1].battlefieldCards.find((card: any) => card.id === 'giant-2')
          if (counters > 0) giant.plusOneCounters = counters - 1
          if (counters > 0) giant.counters = { shield: 1 }
        })
        game.seats[0].mainDeck.push(...Array.from({ length: 5 }, (_, index) => ({ ...structuredClone(cards.get('Island')), id: `more-${index}` })))
        expect(game.cast('Parting Thoughts', { targetCardId: 'giant-2' }).ok).toBe(true)
        game.resolve()
        expect(game.ids(2)).not.toContain('giant-2')
        expect(game.seats[0].handCards.length, `counters ${counters}`).toBe(counters)
        expect(game.seats[0].lifeTotal).toBe(20 - counters)
      }
    })

    it('Breakthrough draws four and keeps only X cards in hand', () => {
      for (const x of [0, 2, 4]) {
        const game = table()
        game.seats[0].mainDeck.push(...Array.from({ length: 5 }, (_, index) => ({ ...structuredClone(cards.get('Island')), id: `more-${index}` })))
        const before = game.seats[0].graveyardCards.length
        expect(game.cast('Breakthrough', {}, { xValue: x }).ok).toBe(true)
        game.resolve()
        expect(game.seats[0].handCards.length, `X ${x}`).toBe(x)
        expect(game.seats[0].graveyardCards.length, `X ${x}`).toBe(before + 1 + (4 - x))
      }
    })

    it('Crypt Incursion exiles the creature cards and gains 3 life for each', () => {
      for (const count of [1, 2]) {
        const game = table((copy, seats) => {
          for (let index = 0; index < count; index += 1) seats[1].graveyardCards.push(copy('Grizzly Bears', `dead-${index}`, 2))
        })
        expect(game.cast('Crypt Incursion', { targetSeatId: 2 }).ok).toBe(true)
        game.resolve()
        expect(game.seats[0].lifeTotal).toBe(20 + 3 * count)
        expect(game.ids(2, 'exileCards').length).toBe(count)
        expect(game.ids(2, 'graveyardCards')).toEqual(['grave-2'])
      }
    })

    it('Gather the Townsfolk makes two Humans, or five at 5 life or less', () => {
      for (const [life, tokens] of [[20, 2], [6, 2], [5, 5], [1, 5]] as const) {
        const game = table((_copy, seats) => { seats[0].lifeTotal = life })
        expect(game.cast('Gather the Townsfolk').ok).toBe(true)
        game.resolve()
        expect(game.seats[0].battlefieldCards.filter((card: any) => card.isToken && /Human/.test(card.type_line ?? card.name)).length, `life ${life}`).toBe(tokens)
      }
    })

    it('Might of the Nephilim gives +2/+2 for each color of the target', () => {
      const game = table((copy, seats) => seats[0].battlefieldCards.push(copy('Dragonlord Ojutai', 'ojutai-1', 1), copy('Ornithopter', 'ornithopter-1', 1)))
      for (const [id, bonus] of [['bears-1', 2], ['ojutai-1', 4], ['ornithopter-1', 0]] as const) {
        const base = Number(power(game, id).power)
        expect(game.cast('Might of the Nephilim', { targetCardId: id }).ok).toBe(true)
        game.resolve()
        expect(Number(power(game, id).power), id).toBe(base + bonus)
      }
    })

    it('Breathe Your Last destroys and gains 1 life for each color of the target', () => {
      for (const [id, gain] of [['bears-2', 1], ['ojutai-2', 2], ['ornithopter-2', 0]] as const) {
        const game = table((copy, seats) => seats[1].battlefieldCards.push(copy('Dragonlord Ojutai', 'ojutai-2', 2), copy('Ornithopter', 'ornithopter-2', 2)))
        expect(game.cast('Breathe Your Last', { targetCardId: id }).ok).toBe(true)
        game.resolve()
        expect(game.ids(2), id).not.toContain(id)
        expect(game.seats[0].lifeTotal, id).toBe(20 + gain)
      }
      // A planeswalker is a legal target; a land is not.
      const game = table()
      expect(game.cast('Breathe Your Last', { targetCardId: 'jace-2' }).ok).toBe(true)
      expect(table().cast('Breathe Your Last', { targetCardId: 'forest-2' }).ok).toBe(false)
    })
  })

  // Voice of Many: an enters trigger counting the opponents who control fewer creatures (permanent card, C3 table).
  describe('C13A Voice of Many', () => {
    it('draws a card for each opponent who controls fewer creatures than you', async () => {
      const { table: makeTable } = await import('./support/c3-table')
      const map = await loadCommanderCardMap(['Voice of Many', 'Grizzly Bears', 'Island'])
      for (const [opponentCreatures, drawn] of [[0, 1], [1, 1], [2, 0], [3, 0]] as const) {
        const game = makeTable(map)
        game.put(1, 'Grizzly Bears', 'mine-1')
        for (let index = 0; index < opponentCreatures; index += 1) game.put(2, 'Grizzly Bears', `theirs-${index}`)
        const casted = game.cast(1, 'Voice of Many', 'voice')
        expect(casted.ok, casted.error).toBe(true)
        game.resolve()
        while (game.state.stack.length) game.resolve()
        // Two creatures for you (Bears and Voice) against 0..3 for the opponent.
        expect(game.seats[0].handCards.length, `opponent ${opponentCreatures}`).toBe(drawn)
      }
    })
  })

  describe('C13A Rug of Smothering', () => {
    it('makes a player lose 1 life for each spell they have cast this turn', async () => {
      const { table: makeTable } = await import('./support/c3-table')
      const map = await loadCommanderCardMap(['Rug of Smothering', 'Grizzly Bears', 'Island'])
      const game = makeTable(map)
      game.put(1, 'Rug of Smothering', 'rug')
      const cast = (seatId: number, id: string) => {
        game.state.activeSeatId = seatId
        expect(game.cast(seatId, 'Grizzly Bears', id).ok).toBe(true)
        expect(game.state.stack.filter((item: any) => item.kind === 'triggeredAbility').length).toBe(1)
        while (game.state.stack.length) game.resolve()
      }
      cast(1, 'bear-a')
      expect(game.seats[0].lifeTotal).toBe(19)
      cast(1, 'bear-b')
      expect(game.seats[0].lifeTotal).toBe(17)
      // An opponent's first spell costs them 1 life only.
      cast(2, 'bear-c')
      expect(game.seats[1].lifeTotal).toBe(19)
      expect(game.seats[0].lifeTotal).toBe(17)
    })
  })

  describe('C13A enters-the-battlefield quantities', () => {
    const enter = async (name: string, setup: (game: any) => void) => {
      const { table: makeTable } = await import('./support/c3-table')
      const map = await loadCommanderCardMap([name, 'Grizzly Bears', 'Island'])
      const game = makeTable(map)
      setup(game)
      const casted = game.cast(1, name, 'creature')
      expect(casted.ok, casted.error).toBe(true)
      for (let guard = 0; guard < 20 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
        const choice = game.state.pendingKeywordChoice
        if (choice) {
          const first = (choice.decision?.options ?? choice.options ?? [])[0]
          game.answer(choice.chooserSeatId, { value: String(first?.value) })
        } else game.resolve()
      }
      return game
    }

    it('Dire Fleet Ravager makes each player lose a third of their life, rounded up', async () => {
      const game = await enter('Dire Fleet Ravager', (table) => { table.seats[0].lifeTotal = 20; table.seats[1].lifeTotal = 9 })
      // 20: a third rounded up is 7; 9: 3.
      expect(game.seats[0].lifeTotal).toBe(13)
      expect(game.seats[1].lifeTotal).toBe(6)
      const small = await enter('Dire Fleet Ravager', (table) => { table.seats[0].lifeTotal = 1; table.seats[1].lifeTotal = 10 })
      expect(small.seats[0].lifeTotal).toBe(0)
      expect(small.seats[1].lifeTotal).toBe(6)
    })

    it('Cruel Grimnarch has each opponent discard, and gains 4 life for each who cannot', async () => {
      const withCard = await enter('Cruel Grimnarch', (table) => { table.put(2, 'Island', 'their-card', 'handCards') })
      expect(withCard.seats[1].handCards.length).toBe(0)
      expect(withCard.seats[0].lifeTotal).toBe(20)
      const without = await enter('Cruel Grimnarch', () => {})
      expect(without.seats[0].lifeTotal).toBe(24)
    })

    it('Skullslither Worm gets two +1/+1 counters only when the opponent cannot discard', async () => {
      const withCard = await enter('Skullslither Worm', (table) => { table.put(2, 'Island', 'their-card', 'handCards') })
      expect(withCard.seats[1].handCards.length).toBe(0)
      expect(withCard.onBattlefield(1, 'creature').plusOneCounters ?? 0).toBe(0)
      const without = await enter('Skullslither Worm', () => {})
      expect(without.onBattlefield(1, 'creature').plusOneCounters).toBe(2)
    })
  })
})
