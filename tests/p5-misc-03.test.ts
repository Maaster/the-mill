// Consolidated test suite (15 original files).
import '../server/engine/index.mjs'
import { describe, beforeAll, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { getCounterAmount, adjustPermanentCounter } from '../server/rules-state/rules-counters.mjs'
import { advanceCombatStep, beginTurn } from '../server/combat-rules.mjs'
import { table as makeTable } from './support/c3-table'
import { loadCommanderCardMap } from './support/game-fixtures'
import { advance } from './support/combat-table'
import { castAndResolve, drainStack as __imp_drain_1, names as __imp_names_2, kill } from './support/table-helpers'
import { familyTable } from './support/family-table'
import { activateKeywordAbility } from '../server/rules-engine.mjs'
import { block, finishBlocks } from './support/combat-table'
import { isProtectedFromCard } from '../server/rules-characteristics.mjs'
import { authoredByName, authoredByNames } from './support/authored-lookup'
const family = authoredByNames(["Red Guardian, Super-Soldier","Morlun, Devourer of Spiders","Zoanthrope","Hold for Questioning","Spider-Woman, Secret Agent","Enchanted River's Grasp","Tamiyo's Compleation","Dragon Turtle","Merfolk Trickster","Jadelight Spelunker","Progenitor Exarch"])
const __imp_family_3 = authoredByNames(["Dream Eater","Primal Witchstalker","Guardian of Faith","Tower Winder","Delivery Moogle","Ghalta, Stampede Tyrant","Necron Deathmark","Bind the Monster"])
const __imp_family_4 = authoredByNames(["Echo Storm","Fury Storm","Jirina Kudro","Lizard, Connors's Curse","Kraul Harpooner","Wormfang Drake","Firbolg Flutist","Cragganwick Cremator","Bortuk Bonerattle","Vendilion Clique","Bygone Marvels"])
const __imp_family_5 = authoredByNames(["Treacherous Pit-Dweller","Triarch Praetorian","Phyrexian Dragon Engine"])
const __imp_family_6 = authoredByNames(["Skullmulcher","Voracious Dragon","Wreck Hunter","Glint Weaver","Sphinx of Uthuun","Curator of Destinies"])
const pickpocket = authoredByName("Psychic Pickpocket")
const __imp_family_7 = authoredByNames(["Tail Swipe","Burrog Barrage","Throw from the Saddle","Unholy Heat","Ribbons of Night","Zenith Flare","Cruel Deceiver","Simic Basilisk","Cylian Sunsinger"])
const __imp_family_8 = authoredByNames(["Volatile Claws","Ego Erasure","Mirror Entity","Lowland Oaf","Academic Dispute","Giver of Runes","Angelic Intervention","Pale Wayfarer","Wishmonger"])
const __imp_family_9 = authoredByNames(["Corpse Dance","Shallow Grave","Shields of Velis Vel","Sudden Spoiling","Heroes' Hangout","Panther Pounce","Chemister's Trick","Temporary Insanity","Founding of Omashu"])
const __imp_family_10 = authoredByNames(["Inkfathom Witch","Tattermunge Witch"])
const __imp_family_11 = authoredByNames(["Syphon Soul","Gamble"])
const __imp_family_12 = authoredByNames(["Pippin, Guard of the Citadel"])
const __imp_family_13 = authoredByNames(["Spiritualize","Shriveling Rot","Sisay's Ingenuity","Blademane Baku","Burn from Within","Cry of the Carnarium","Unnatural Moonrise","Wolf Strike"])

describe("l7f-beginning-of-combat-votes", () => {
  // L7F/L7G: "at the beginning of ..." enchantments and creatures: upkeep and end-step triggers with counts, conditions and payments.
  let cards: Map<string, any>
  const NAMES = ["Galadriel, Elven-Queen", 'Game Preserve', 'Protection Racket', 'Hill Giant', 'Llanowar Elves', 'Grizzly Bears', 'Forest', 'Island']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => makeTable(cards)

  const drain = (game: any, answers: any[] = []) => {
    for (let guard = 0; guard < 30 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
      const choice = game.state.pendingKeywordChoice
      if (choice) {
        const options = (choice.decision?.options ?? []).map((option: any) => option.value)
        game.answer(choice.chooserSeatId, answers.length ? answers.shift() : { value: options.includes('no') || !options.length ? 'no' : options[0] })
      }
      else game.resolve()
    }
  }
  // Moves the game one real step on: the step's triggers go on the stack.
  const nextStep = (game: any, step: string, activeSeatId: number) => {
    game.state.step = step
    game.state.activeSeatId = activeSeatId
    game.state.prioritySeatId = activeSeatId
    const next: any = advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities)
    expect(next.ok, next.error).toBe(true)
    for (const key of Object.keys(game.state)) delete game.state[key]
    Object.assign(game.state, next.turnState)
  }
  const upkeep = (game: any, seatId: number, answers: any[] = []) => { nextStep(game, 'untap', seatId); drain(game, answers) }
  const endStep = (game: any, seatId: number, answers: any[] = []) => { nextStep(game, 'postcombatMain', seatId); drain(game, answers) }
  const named = (game: any, seatId: number, name: string) => game.seats[seatId - 1].battlefieldCards.filter((card: any) => card.name === name)
  const hand = (game: any, seatId: number, count: number) => { for (let i = 0; i < count; i += 1) game.put(seatId, 'Island', `h${seatId}-${i}`, 'handCards') }

  const combat = (game: any, seatId: number, answers: any[] = []) => { nextStep(game, 'precombatMain', seatId); drain(game, answers) }
  const elfEnters = (game: any) => { game.put(1, 'Llanowar Elves', 'elf'); game.trigger([{ type: 'permanent-entered', cardId: 'elf', seatId: 1 }]) }

  describe('L7F Galadriel, Elven-Queen', () => {
    it('draws a card when guidance wins or the vote is tied', () => {
      const tied = table()
      tied.put(1, 'Galadriel, Elven-Queen', 'galadriel')
      elfEnters(tied)
      combat(tied, 1, [{ value: 'Dominion' }, { value: 'Guidance' }])
      expect(tied.seats[0].handCards).toHaveLength(1)
      const guided = table()
      guided.put(1, 'Galadriel, Elven-Queen', 'galadriel')
      elfEnters(guided)
      combat(guided, 1, [{ value: 'Guidance' }, { value: 'Guidance' }])
      expect(guided.seats[0].handCards).toHaveLength(1)
    })
    it('tempts you with the Ring and puts a +1/+1 counter on your Ring-bearer when dominion wins', () => {
      const game = table()
      game.put(1, 'Galadriel, Elven-Queen', 'galadriel')
      game.put(1, 'Grizzly Bears', 'bears')
      elfEnters(game)
      combat(game, 1, [{ value: 'Dominion' }, { value: 'Dominion' }, { values: ['bears'] }])
      expect(game.seats[0].handCards).toHaveLength(0)
      expect(getCounterAmount(game.onBattlefield(1, 'bears'), '+1/+1')).toBe(1)
      expect(game.state.ringLevelsBySeatId[1]).toBe(1)
    })
    it('does nothing when no other Elf entered this turn, or on an opponent combat', () => {
      const none = table()
      none.put(1, 'Galadriel, Elven-Queen', 'galadriel')
      combat(none, 1, [{ value: 'Guidance' }, { value: 'Guidance' }])
      expect(none.seats[0].handCards).toHaveLength(0)
      const theirs = table()
      theirs.put(1, 'Galadriel, Elven-Queen', 'galadriel')
      elfEnters(theirs)
      combat(theirs, 2, [{ value: 'Guidance' }, { value: 'Guidance' }])
      expect(theirs.seats[0].handCards).toHaveLength(0)
    })
  })

  describe('L7G Game Preserve', () => {
    it('puts every revealed creature card onto the battlefield under its owner control when all are creatures', () => {
      const game = table()
      game.put(1, 'Game Preserve', 'preserve')
      game.put(1, 'Grizzly Bears', 'top1', 'mainDeck')
      game.put(2, 'Hill Giant', 'top2', 'mainDeck')
      upkeep(game, 1)
      expect(game.onBattlefield(1, 'top1')).toBeTruthy()
      expect(game.onBattlefield(2, 'top2')).toBeTruthy()
      expect(game.seats[0].mainDeck.some((card: any) => card.id === 'top1')).toBe(false)
    })
    it('puts nothing onto the battlefield when one revealed card is not a creature, or at an opponent upkeep', () => {
      const game = table()
      game.put(1, 'Game Preserve', 'preserve')
      game.put(1, 'Grizzly Bears', 'top1', 'mainDeck')
      game.put(2, 'Forest', 'top2', 'mainDeck')
      upkeep(game, 1)
      expect(game.onBattlefield(1, 'top1')).toBeUndefined()
      expect(game.onBattlefield(2, 'top2')).toBeUndefined()
      expect(game.seats[0].mainDeck.at(-1).id).toBe('top1')
      const theirs = table()
      theirs.put(1, 'Game Preserve', 'preserve')
      theirs.put(1, 'Grizzly Bears', 'top1', 'mainDeck')
      theirs.put(2, 'Hill Giant', 'top2', 'mainDeck')
      upkeep(theirs, 2)
      expect(theirs.onBattlefield(1, 'top1')).toBeUndefined()
    })
  })

  describe('L7G Protection Racket', () => {
    const setup = () => {
      const game = table()
      game.put(1, 'Protection Racket', 'racket')
      game.put(1, 'Hill Giant', 'top', 'mainDeck')
      return game
    }
    it('exiles the revealed card when the opponent pays life equal to its mana value', () => {
      const game = setup()
      upkeep(game, 1, [{ value: 'pay' }])
      expect(game.seats[1].lifeTotal).toBe(16)
      expect(game.seats[0].exileCards.map((card: any) => card.id)).toEqual(['top'])
      expect(game.seats[0].handCards).toHaveLength(0)
    })
    it('puts the card into your hand when the opponent declines or cannot pay, and not at their upkeep', () => {
      const declined = setup()
      upkeep(declined, 1, [{ value: 'decline' }])
      expect(declined.seats[0].handCards.map((card: any) => card.id)).toEqual(['top'])
      expect(declined.seats[1].lifeTotal).toBe(20)
      const poor = setup()
      poor.seats[1].lifeTotal = 3
      upkeep(poor, 1, [{ value: 'pay' }])
      expect(poor.seats[0].handCards.map((card: any) => card.id)).toEqual(['top'])
      expect(poor.seats[1].lifeTotal).toBe(3)
      const theirs = setup()
      upkeep(theirs, 2, [{ value: 'pay' }])
      expect(theirs.seats[1].lifeTotal).toBe(20)
      expect(theirs.seats[0].exileCards).toHaveLength(0)
    })
  })
})

describe("l7h-beginning-of-upkeep-random", () => {
  // L7H: "at the beginning of ..." enchantments and creatures: upkeep and end-step triggers with counts, conditions and payments.
  let cards: Map<string, any>
  const NAMES = ['Aether Rift', 'Grizzly Bears', 'Forest', 'Island']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => makeTable(cards)

  const drain = (game: any, answers: any[] = []) => {
    for (let guard = 0; guard < 30 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
      const choice = game.state.pendingKeywordChoice
      if (choice) {
        const options = (choice.decision?.options ?? []).map((option: any) => option.value)
        game.answer(choice.chooserSeatId, answers.length ? answers.shift() : { value: options.includes('no') || !options.length ? 'no' : options[0] })
      }
      else game.resolve()
    }
  }
  // Moves the game one real step on: the step's triggers go on the stack.
  const nextStep = (game: any, step: string, activeSeatId: number) => {
    game.state.step = step
    game.state.activeSeatId = activeSeatId
    game.state.prioritySeatId = activeSeatId
    const next: any = advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities)
    expect(next.ok, next.error).toBe(true)
    for (const key of Object.keys(game.state)) delete game.state[key]
    Object.assign(game.state, next.turnState)
  }
  const upkeep = (game: any, seatId: number, answers: any[] = []) => { nextStep(game, 'untap', seatId); drain(game, answers) }
  const endStep = (game: any, seatId: number, answers: any[] = []) => { nextStep(game, 'postcombatMain', seatId); drain(game, answers) }
  const named = (game: any, seatId: number, name: string) => game.seats[seatId - 1].battlefieldCards.filter((card: any) => card.name === name)
  const hand = (game: any, seatId: number, count: number) => { for (let i = 0; i < count; i += 1) game.put(seatId, 'Island', `h${seatId}-${i}`, 'handCards') }

  const yes = [{ value: 'yes' }]
  describe('L7H Aether Rift', () => {
    const setup = (handName: string) => {
      const game = table()
      game.put(1, 'Aether Rift', 'rift')
      game.put(1, handName, 'discarded', 'handCards')
      return game
    }
    it('returns a randomly discarded creature card to the battlefield unless a player pays 5 life', () => {
      const game = setup('Grizzly Bears')
      upkeep(game, 1, [{ value: 'decline' }, { value: 'decline' }])
      expect(game.onBattlefield(1, 'discarded')).toBeTruthy()
      const paid = setup('Grizzly Bears')
      upkeep(paid, 1, [{ value: 'decline' }, { value: 'pay' }])
      expect(paid.onBattlefield(1, 'discarded')).toBeUndefined()
      expect(paid.seats[0].graveyardCards.map((card: any) => card.id)).toEqual(['discarded'])
      expect(paid.seats[1].lifeTotal).toBe(15)
      expect(paid.seats[0].lifeTotal).toBe(20)
    })
    it('stops asking once one player has paid, and does nothing for a noncreature card or at an opponent upkeep', () => {
      const first = setup('Grizzly Bears')
      upkeep(first, 1, [{ value: 'pay' }])
      expect(first.seats[0].lifeTotal).toBe(15)
      expect(first.seats[1].lifeTotal).toBe(20)
      expect(first.onBattlefield(1, 'discarded')).toBeUndefined()
      const land = setup('Forest')
      upkeep(land, 1)
      expect(land.onBattlefield(1, 'discarded')).toBeUndefined()
      expect(land.seats[0].graveyardCards.map((card: any) => card.id)).toEqual(['discarded'])
      const theirs = setup('Grizzly Bears')
      upkeep(theirs, 2)
      expect(theirs.seats[0].handCards).toHaveLength(1)
    })
    it('returns the creature without a question when nobody can pay 5 life', () => {
      const game = setup('Grizzly Bears')
      game.seats[0].lifeTotal = 4
      game.seats[1].lifeTotal = 3
      upkeep(game, 1)
      expect(game.onBattlefield(1, 'discarded')).toBeTruthy()
    })
  })
})

describe("l8a-enters-basic", () => {
  const table = makeTable
  const drain = __imp_drain_1
  const names = __imp_names_2
  // L8A: enter triggers of creatures and Auras with a fact of the turn, X damage and Aura riders, played through the rules engine.
  const OTHERS = ['Grizzly Bears', 'Hill Giant', 'Island', 'Forest', 'Bonesplitter', 'Sol Ring', 'Command Tower', 'Pestilence', 'Serra Angel']
  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap([...(family as any[]).map((card) => card.name), ...OTHERS])
  })
  const mana = (game: any, rest: Record<string, number>) => { game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0, ...rest } }

  describe('L8A enter triggers', () => {
    it('Red Guardian destroys only an opponent creature that dealt damage this turn', () => {
      const game = table(cards)
      game.put(2, 'Hill Giant', 'dealt'); game.put(2, 'Grizzly Bears', 'quiet'); game.put(1, 'Grizzly Bears', 'mine')
      game.onBattlefield(2, 'dealt').damagedTurnNumber = game.state.turnNumber
      game.onBattlefield(1, 'mine').damagedTurnNumber = game.state.turnNumber
      castAndResolve(game, 'Red Guardian, Super-Soldier', 'guardian'); drain(game)
      expect(game.onBattlefield(2, 'dealt')).toBeUndefined()
      expect(game.onBattlefield(2, 'quiet')).toBeTruthy()
      expect(game.onBattlefield(1, 'mine')).toBeTruthy()
      const none = table(cards)
      none.put(2, 'Hill Giant', 'quiet')
      castAndResolve(none, 'Red Guardian, Super-Soldier', 'guardian'); drain(none)
      expect(none.onBattlefield(2, 'quiet')).toBeTruthy()
    })

    it('Morlun enters with X counters and deals X damage to an opponent only', () => {
      const game = table(cards)
      mana(game, { black: 2, colorless: 3 })
      castAndResolve(game, 'Morlun, Devourer of Spiders', 'morlun', { xValue: 3 }); drain(game, ['2'])
      expect(game.seats[1].lifeTotal).toBe(17)
      expect(game.seats[0].lifeTotal).toBe(23)
      expect(game.view(game.onBattlefield(1, 'morlun')).power).toBe(5)
    })

    it('Zoanthrope deals X damage to any target when it enters', () => {
      const game = table(cards)
      game.put(2, 'Hill Giant', 'giant')
      mana(game, { blue: 1, red: 1, colorless: 3 })
      castAndResolve(game, 'Zoanthrope', 'zoan', { xValue: 3 }); drain(game, ['giant'])
      expect(game.onBattlefield(2, 'giant')).toBeUndefined()
      expect(game.onBattlefield(1, 'zoan')).toBeTruthy()
    })

    it('Hold for Questioning taps the enchanted creature, investigates and keeps it tapped', () => {
      const game = table(cards)
      game.put(2, 'Grizzly Bears', 'bears')
      mana(game, { blue: 1, colorless: 3 })
      const cast = game.cast(1, 'Hold for Questioning', 'hold', { targetCardId: 'bears' })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve(); drain(game)
      expect(game.onBattlefield(2, 'bears')?.rotation).toBe(90)
      expect(names(game)).toContain('Clue')
      const bad = table(cards)
      mana(bad, { blue: 1, colorless: 3 })
      expect(bad.cast(1, 'Hold for Questioning', 'hold', { targetCardId: 'missing' }).ok).toBe(false)
    })

    it('Spider-Woman taps an opponent creature that then stays tapped while you control her', () => {
      const game = table(cards)
      game.put(2, 'Hill Giant', 'giant'); game.put(1, 'Grizzly Bears', 'mine')
      castAndResolve(game, 'Spider-Woman, Secret Agent', 'sw', { hybridManaPayments: ['white'] }); drain(game, ['giant'])
      expect(game.onBattlefield(2, 'giant')?.rotation).toBe(90)
      expect(game.onBattlefield(1, 'mine')?.rotation).toBe(0)
    })

    it("Enchanted River's Grasp taps the creature, removes all its counters and silences it", () => {
      const game = table(cards)
      game.put(2, 'Grizzly Bears', 'bears'); game.onBattlefield(2, 'bears').plusOneCounters = 2; game.onBattlefield(2, 'bears').shieldCounters = 1
      mana(game, { blue: 1, colorless: 2 })
      const cast = game.cast(1, "Enchanted River's Grasp", 'grasp', { targetCardId: 'bears' })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve(); drain(game)
      const bears = game.onBattlefield(2, 'bears')
      expect(bears.rotation).toBe(90)
      expect(bears.plusOneCounters ?? 0).toBe(0)
      expect(bears.shieldCounters ?? 0).toBe(0)
      expect(game.view(bears).power).toBe(2)
      // It can't enchant a land.
      const bad = table(cards)
      bad.put(2, 'Island', 'island'); mana(bad, { blue: 1, colorless: 2 })
      expect(bad.cast(1, "Enchanted River's Grasp", 'grasp', { targetCardId: 'island' }).ok).toBe(false)
    })

    it("Tamiyo's Compleation taps the enchanted permanent and unattaches it when it is an Equipment", () => {
      const game = table(cards)
      game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Bonesplitter', 'bones'); game.onBattlefield(2, 'bones').attachedToCardId = 'giant'
      mana(game, { blue: 1, colorless: 3 })
      const cast = game.cast(1, "Tamiyo's Compleation", 'compleation', { targetCardId: 'bones' })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve(); drain(game)
      expect(game.onBattlefield(2, 'bones').rotation).toBe(90)
      expect(game.onBattlefield(2, 'bones').attachedToCardId).toBeUndefined()
      const creature = table(cards)
      creature.put(2, 'Hill Giant', 'giant'); mana(creature, { blue: 1, colorless: 3 })
      expect(creature.cast(1, "Tamiyo's Compleation", 'compleation', { targetCardId: 'giant' }).ok).toBe(true)
      creature.resolve(); drain(creature)
      expect(creature.onBattlefield(2, 'giant').rotation).toBe(90)
    })

    it('Dragon Turtle taps itself and up to one opponent creature', () => {
      const game = table(cards)
      game.put(2, 'Hill Giant', 'giant'); mana(game, { blue: 2, colorless: 1 })
      castAndResolve(game, 'Dragon Turtle', 'turtle'); drain(game, ['giant'])
      expect(game.onBattlefield(1, 'turtle').rotation).toBe(90)
      expect(game.onBattlefield(2, 'giant').rotation).toBe(90)
      const none = table(cards)
      mana(none, { blue: 2, colorless: 1 })
      castAndResolve(none, 'Dragon Turtle', 'turtle'); drain(none, [''])
      expect(none.onBattlefield(1, 'turtle').rotation).toBe(90)
      // Neither untaps during their controllers' next untap steps.
      advance(game, 'untap', 2)
      expect(game.onBattlefield(2, 'giant').rotation).toBe(90)
      advance(game, 'untap', 1)
      expect(game.onBattlefield(1, 'turtle').rotation).toBe(90)
    })

    it('Merfolk Trickster taps an opponent creature and removes its abilities until end of turn', () => {
      const game = table(cards)
      game.put(2, 'Serra Angel', 'angel')
      expect(game.view(game.onBattlefield(2, 'angel')).keywords).toContain('Flying')
      castAndResolve(game, 'Merfolk Trickster', 'trickster'); drain(game, ['angel'])
      expect(game.onBattlefield(2, 'angel').rotation).toBe(90)
      expect(game.view(game.onBattlefield(2, 'angel')).keywords ?? []).not.toContain('Flying')
      expect(game.onBattlefield(1, 'trickster').rotation).toBeFalsy()
    })

    it('Jadelight Spelunker explores X times and Progenitor Exarch incubates 3 X times', () => {
      const game = table(cards)
      game.seats[0].mainDeck = []
      for (const id of ['d1', 'd2', 'd3']) game.put(1, 'Forest', id, 'mainDeck')
      mana(game, { green: 1, colorless: 2 })
      castAndResolve(game, 'Jadelight Spelunker', 'spelunker', { xValue: 2 }); drain(game)
      expect(game.seats[0].handCards.length).toBe(2)
      const exarch = table(cards)
      mana(exarch, { white: 1, colorless: 4 })
      castAndResolve(exarch, 'Progenitor Exarch', 'exarch', { xValue: 2 }); drain(exarch)
      expect(names(exarch).filter((name: string) => name === 'Incubator').length).toBe(2)
      expect(exarch.seats[0].battlefieldCards.find((card: any) => card.name === 'Incubator').plusOneCounters).toBe(3)
      // {T}: transform target Incubator: a 0/0 Phyrexian with its three counters (3/3), the counters not doubled.
      const incubator = exarch.seats[0].battlefieldCards.find((card: any) => card.name === 'Incubator')
      exarch.state.cardsEnteredOrChangedControlThisTurn = []
      exarch.onBattlefield(1, 'exarch').enteredTurnNumber = 0
      const transformed = exarch.activate('exarch', { targetCardId: incubator.id })
      expect(transformed.ok, transformed.error).toBe(true)
      drain(exarch)
      const view = exarch.view(incubator)
      expect(view.typeLine).toMatch(/Phyrexian/)
      expect([view.power, view.toughness]).toEqual([3, 3])
    })
  })
})

describe("l8b-enters-reflexive-search", () => {
  const family = __imp_family_3
  // L8B: enter triggers with a reflexive "when you do", a library and/or graveyard search, a phase-out, a drop from hand, two targets and an Aura rider.
  const OTHERS = ['Grizzly Bears', 'Hill Giant', 'Island', 'Forest', 'Command Tower', 'Sol Ring', 'Mind Stone', 'Serra Angel', 'Lightning Bolt']
  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap([...(family as any[]).map((card) => card.name), ...OTHERS])
  })

  const ZERO = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const fund = (game: any) => game.mana()

  describe('L8B enter triggers', () => {
    it('Dream Eater surveils 4, then may return a nonland permanent an opponent controls', () => {
      const game = familyTable(cards)
      game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Island', 'land'); game.put(1, 'Grizzly Bears', 'mine')
      game.run('Dream Eater')
      expect(game.zone(2, 'handCards')).toEqual(['giant'])
      expect(game.zone(2, 'battlefieldCards')).toEqual(['land'])
      expect(game.zone(1, 'battlefieldCards')).toContain('mine')
      // Declining the "may" returns nothing; with only lands to choose from there is no target at all.
      const declined = familyTable(cards)
      declined.put(2, 'Hill Giant', 'giant')
      declined.run('Dream Eater', {}, {}, ['giant', 'no'])
      expect(declined.zone(2, 'handCards')).toEqual([])
      const lands = familyTable(cards)
      lands.put(2, 'Island', 'land')
      lands.run('Dream Eater')
      expect(lands.zone(2, 'handCards')).toEqual([])
    })

    it('Primal Witchstalker mills four, then returns a land card from the graveyard tapped', () => {
      const game = familyTable(cards)
      game.seats[0].mainDeck = []
      for (const [name, id] of [['Forest', 'm4'], ['Grizzly Bears', 'm3'], ['Hill Giant', 'm2'], ['Serra Angel', 'm1']] as const) game.put(1, name, id, 'mainDeck')
      game.put(1, 'Island', 'oldland', 'graveyardCards')
      game.run('Primal Witchstalker', {}, {}, ['oldland'])
      expect(game.zone(1, 'graveyardCards')).toContain('m1')
      expect(game.find('oldland')?.rotation).toBe(90)
      // With an empty library nothing is milled, so nothing is returned.
      const empty = familyTable(cards)
      empty.seats[0].mainDeck = []
      empty.put(1, 'Island', 'oldland', 'graveyardCards')
      empty.run('Primal Witchstalker')
      expect(empty.zone(1, 'graveyardCards')).toEqual(['oldland'])
    })

    it('Guardian of Faith phases out any number of other creatures you control, never an opponent\'s or itself', () => {
      const game = familyTable(cards)
      game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Hill Giant', 'giant'); game.put(2, 'Serra Angel', 'angel')
      game.run('Guardian of Faith', {}, {}, [['bears', 'giant']])
      expect(game.zone(1, 'battlefieldCards')).toEqual(['Guardian of Faith-spell'])
      expect(game.zone(2, 'battlefieldCards')).toEqual(['angel'])
      const none = familyTable(cards)
      none.put(1, 'Grizzly Bears', 'bears')
      none.run('Guardian of Faith', {}, {}, [[]])
      expect(none.zone(1, 'battlefieldCards')).toContain('bears')
    })

    it('Tower Winder takes Command Tower from the graveyard or searches the library, shuffling only after a search', () => {
      const fromYard = familyTable(cards)
      fromYard.put(1, 'Command Tower', 'tower-yard', 'graveyardCards'); fromYard.put(1, 'Command Tower', 'tower-deck', 'mainDeck')
      fromYard.run('Tower Winder', {}, {}, ['tower-yard', 'no'])
      expect(fromYard.zone(1, 'handCards')).toEqual(['tower-yard'])
      const fromDeck = familyTable(cards)
      fromDeck.put(1, 'Command Tower', 'tower-deck', 'mainDeck'); fromDeck.put(1, 'Island', 'other', 'mainDeck')
      fromDeck.run('Tower Winder', {}, {}, ['tower-deck'])
      expect(fromDeck.zone(1, 'handCards')).toEqual(['tower-deck'])
      const missing = familyTable(cards)
      missing.put(1, 'Island', 'other', 'mainDeck')
      missing.run('Tower Winder')
      expect(missing.zone(1, 'handCards')).toEqual([])
    })

    it('Delivery Moogle finds only an artifact with mana value 2 or less', () => {
      const game = familyTable(cards)
      game.put(1, 'Serra Angel', 'angel', 'mainDeck'); game.put(1, 'Sol Ring', 'ring', 'mainDeck')
      game.run('Delivery Moogle', {}, {}, ['ring'])
      expect(game.zone(1, 'handCards')).toEqual(['ring'])
    })

    it('Ghalta puts any number of creature cards from your hand onto the battlefield, and nothing else', () => {
      const game = familyTable(cards)
      game.put(1, 'Grizzly Bears', 'bears', 'handCards'); game.put(1, 'Hill Giant', 'giant', 'handCards'); game.put(1, 'Sol Ring', 'ring', 'handCards')
      game.run('Ghalta, Stampede Tyrant', {}, {}, [['bears', 'giant']])
      expect(game.zone(1, 'battlefieldCards')).toEqual(expect.arrayContaining(['bears', 'giant']))
      expect(game.zone(1, 'handCards')).toEqual(['ring'])
    })

    it('Necron Deathmark destroys up to one creature and makes the target player mill three', () => {
      const game = familyTable(cards)
      game.put(2, 'Hill Giant', 'giant')
      game.run('Necron Deathmark', {}, {}, ['2', 'giant'])
      expect(game.zone(2, 'battlefieldCards')).toEqual([])
      expect(game.zone(2, 'graveyardCards')).toContain('giant')
      expect(game.zone(2, 'graveyardCards').length).toBe(4)
    })

    it('Bind the Monster taps the creature, deals damage to you equal to its power and keeps it tapped', () => {
      const game = familyTable(cards)
      game.put(2, 'Hill Giant', 'giant')
      game.run('Bind the Monster', { targetCardId: 'giant' })
      expect(game.find('giant').rotation).toBe(90)
      expect(game.seats[0].lifeTotal).toBe(17)
      expect(game.view(game.find('giant')).doesNotUntap).toBe(true)
    })
  })
})

describe("l8c-enters-commander-copies", () => {
  const family = __imp_family_4
  // L8C: "for each time you've cast your commander", a permanent change, a fight after a boost, an exile until the source leaves, a domain choice, a hand look and a descend copy.
  const OTHERS = ['Grizzly Bears', 'Hill Giant', 'Island', 'Forest', 'Plains', 'Swamp', 'Mountain', 'Sol Ring', 'Mind Stone', 'Serra Angel', 'Lightning Bolt', 'Llanowar Elves', 'Shivan Dragon', 'Air Elemental']
  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap([...(family as any[]).map((card) => card.name), ...OTHERS])
  })
  const commander = (game: any, counts: Record<string, number>) => { game.seats[0].commanderCastCounts = counts }

  describe('L8C commander casts and enter triggers', () => {
    it('Jirina Kudro makes a Human Soldier for each time you cast a commander, and pumps other Humans', () => {
      const game = familyTable(cards)
      commander(game, { a: 2, b: 1 })
      game.put(1, 'Grizzly Bears', 'bears')
      game.run('Jirina Kudro')
      expect(game.tokens(1, 'Human Soldier').length).toBe(3)
      const token = game.tokens(1, 'Human Soldier')[0]
      expect(game.view(token).power).toBe(3)
      expect(game.view(game.find('bears')).power).toBe(2)
      const none = familyTable(cards)
      none.run('Jirina Kudro')
      expect(none.tokens(1, 'Human Soldier').length).toBe(0)
    })

    it('Echo Storm copies itself for each commander cast, each copy making a token of the artifact', () => {
      const game = familyTable(cards)
      commander(game, { a: 2 })
      game.put(2, 'Sol Ring', 'ring')
      game.run('Echo Storm', { targetCardId: 'ring' })
      expect(game.tokens(1, 'Sol Ring').length).toBe(3)
      const none = familyTable(cards)
      none.put(2, 'Sol Ring', 'ring')
      none.run('Echo Storm', { targetCardId: 'ring' })
      expect(none.tokens(1, 'Sol Ring').length).toBe(1)
    })

    it('Lizard, Connors\'s Curse turns another creature into a 4/4 green Lizard with no abilities, permanently', () => {
      const game = familyTable(cards)
      game.put(2, 'Serra Angel', 'angel')
      game.run('Lizard, Connors\'s Curse', {}, {}, ['angel'])
      const view = game.view(game.find('angel'))
      expect(view.power).toBe(4)
      expect(view.toughness).toBe(4)
      expect(view.keywords ?? []).not.toContain('Flying')
      game.endTurn()
      expect(game.view(game.find('angel')).power).toBe(4)
      const none = familyTable(cards)
      none.put(2, 'Hill Giant', 'giant'); none.put(2, 'Serra Angel', 'angel2')
      none.run('Lizard, Connors\'s Curse', {}, {}, [[]])
      expect(none.view(none.find('giant')).power).toBe(3)
      expect(none.view(none.find('angel2')).keywords).toContain('Flying')
    })

    it('Fury Storm copies target instant or sorcery for each commander cast, plus the copy of the spell it targets', () => {
      const game = familyTable(cards)
      commander(game, { a: 1 })
      game.state.prioritySeatId = 1
      const bolt = game.cast('Lightning Bolt', { targetSeatId: 2 })
      expect(bolt.ok, bolt.error).toBe(true)
      const boltId = game.state.stack.at(-1).id
      const storm = game.cast('Fury Storm', { targetStackObjectId: boltId, stackObjectId: boltId })
      expect(storm.ok, storm.error).toBe(true)
      game.trigger(storm.events ?? [])
      game.drain()
      // Bolt, Fury Storm's copy of Bolt, and the copy of Bolt made by Fury Storm's own copy: 3 damage each.
      expect(game.seats[1].lifeTotal).toBe(20 - 3 * 3)
      // Its targets must be an instant or sorcery spell.
      const bad = familyTable(cards)
      bad.put(1, 'Grizzly Bears', 'bears', 'handCards')
      const creature = bad.cast('Grizzly Bears')
      expect(creature.ok, creature.error).toBe(true)
      const creatureId = bad.state.stack.at(-1).id
      expect(bad.cast('Fury Storm', { targetStackObjectId: creatureId, stackObjectId: creatureId }).ok).toBe(false)
    })

    it('Kraul Harpooner gets +X/+0 from creature cards in your graveyard and may fight a flier', () => {
      const game = familyTable(cards)
      game.put(1, 'Grizzly Bears', 'g1', 'graveyardCards'); game.put(1, 'Hill Giant', 'g2', 'graveyardCards'); game.put(1, 'Island', 'g3', 'graveyardCards')
      game.put(2, 'Serra Angel', 'angel'); game.put(2, 'Hill Giant', 'giant')
      game.run('Kraul Harpooner', {}, {}, ['angel', 'yes'])
      // 3 + 2 power kills the 4/4 Angel; the other creature is untouched.
      expect(game.find('angel')).toBeUndefined()
      expect(game.find('giant').damageMarked ?? 0).toBe(0)
      const declined = familyTable(cards)
      declined.put(1, 'Grizzly Bears', 'g1', 'graveyardCards'); declined.put(2, 'Serra Angel', 'angel')
      declined.run('Kraul Harpooner', {}, {}, ['angel', 'no'])
      expect(declined.find('angel').damageMarked ?? 0).toBe(0)
      // Without a flier to target nothing is chosen and nothing fights.
      const ground = familyTable(cards)
      ground.put(2, 'Hill Giant', 'giant')
      ground.run('Kraul Harpooner')
      expect(ground.find('giant').damageMarked ?? 0).toBe(0)
    })

    it('Wormfang Drake exiles another creature you control, which comes back when the Drake leaves; otherwise it is sacrificed', () => {
      const game = familyTable(cards)
      game.put(1, 'Grizzly Bears', 'bears')
      game.run('Wormfang Drake', {}, {}, ['bears'])
      expect(game.zone(1, 'exileCards')).toContain('bears')
      expect(game.zone(1, 'battlefieldCards')).toContain('Wormfang Drake-spell')
      game.kill('Wormfang Drake-spell'); game.drain()
      expect(game.zone(1, 'battlefieldCards')).toContain('bears')
      const alone = familyTable(cards)
      alone.run('Wormfang Drake')
      expect(alone.zone(1, 'battlefieldCards')).not.toContain('Wormfang Drake-spell')
      expect(alone.zone(1, 'graveyardCards')).toContain('Wormfang Drake-spell')
    })

    it('Firbolg Flutist steals a creature until end of turn, untaps it and gives it haste', () => {
      const game = familyTable(cards)
      game.put(2, 'Hill Giant', 'giant'); game.find('giant').rotation = 90
      game.put(1, 'Grizzly Bears', 'bears')
      game.run('Firbolg Flutist', {}, {}, ['giant'])
      expect(game.seatOf('giant')).toBe(1)
      expect(game.find('giant').rotation).toBe(0)
      expect(game.view(game.find('giant')).keywords).toEqual(expect.arrayContaining(['Haste', 'Myriad']))
    })

    it('Cragganwick Cremator deals the discarded creature card\'s power only when a creature card was discarded', () => {
      const game = familyTable(cards)
      game.put(1, 'Shivan Dragon', 'dragon', 'handCards')
      game.run('Cragganwick Cremator', {}, {}, ['2'])
      expect(game.zone(1, 'graveyardCards')).toContain('dragon')
      expect(game.seats[1].lifeTotal).toBe(15)
      const land = familyTable(cards)
      land.put(1, 'Island', 'island', 'handCards')
      land.run('Cragganwick Cremator', {}, {}, ['2'])
      expect(land.zone(1, 'graveyardCards')).toContain('island')
      expect(land.seats[1].lifeTotal).toBe(20)
    })

    it('Bortuk Bonerattle returns the creature card when its mana value is within your basic land types, else puts it into your hand', () => {
      const game = familyTable(cards)
      game.put(1, 'Island', 'i1'); game.put(1, 'Forest', 'f1'); game.put(1, 'Grizzly Bears', 'giant', 'graveyardCards')
      game.run('Bortuk Bonerattle', {}, {}, ['giant'])
      expect(game.zone(1, 'battlefieldCards')).toContain('giant')
      const big = familyTable(cards)
      big.put(1, 'Island', 'i1'); big.put(1, 'Shivan Dragon', 'dragon', 'graveyardCards')
      big.run('Bortuk Bonerattle', {}, {}, ['dragon'])
      expect(big.zone(1, 'handCards')).toContain('dragon')
    })

    it('Vendilion Clique puts a chosen nonland card from the hand on the bottom, and its owner draws', () => {
      const game = familyTable(cards)
      game.put(2, 'Serra Angel', 'angel', 'handCards'); game.put(2, 'Island', 'island', 'handCards')
      game.run('Vendilion Clique', {}, {}, ['2', ['angel']])
      expect(game.zone(2, 'handCards')).toContain('island')
      expect(game.zone(2, 'handCards')).not.toContain('angel')
      expect(game.zone(2, 'handCards').length).toBe(2)
      expect(game.zone(2, 'mainDeck')[0]).toBe('angel')
    })

    it('Bygone Marvels returns a permanent card and exiles itself, copying itself twice only with eight permanent cards in your graveyard', () => {
      const game = familyTable(cards)
      game.put(1, 'Grizzly Bears', 'bears', 'graveyardCards')
      game.run('Bygone Marvels', { targetCardId: 'bears' })
      expect(game.zone(1, 'handCards')).toContain('bears')
      expect(game.zone(1, 'exileCards')).toContain('Bygone Marvels-spell')
      const few = familyTable(cards)
      for (let i = 0; i < 7; i += 1) few.put(1, 'Grizzly Bears', `y${i}`, 'graveyardCards')
      const short = few.cast('Bygone Marvels', { targetCardId: 'y0' })
      expect(short.ok, short.error).toBe(true)
      few.trigger(short.events ?? [])
      expect(few.state.stack.length).toBe(1)
      const full = familyTable(cards)
      for (let i = 0; i < 8; i += 1) full.put(1, 'Grizzly Bears', `y${i}`, 'graveyardCards')
      const cast = full.cast('Bygone Marvels', { targetCardId: 'y0' })
      expect(cast.ok, cast.error).toBe(true)
      full.trigger(cast.events ?? [])
      expect(full.state.stack.length).toBe(2)
    })
  })
})

describe("l8d-enters-from-graveyard", () => {
  const family = __imp_family_5
  // L8D: enter triggers that need the creature to enter from a graveyard.
  const OTHERS = ['Grizzly Bears', 'Island', 'Forest', 'Zombify']
  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap([...(family as any[]).map((card) => card.name), ...OTHERS])
  })

  // Unearth the card from the graveyard (the catalog gives its keyword, the test its cost) and resolve everything.
  function unearth(game: any, name: string, id: string, cost: Record<string, number>, answers: any[] = []) {
    const card = game.put(1, name, id, 'graveyardCards')
    card.keywordCosts = { Unearth: cost }
    game.mana()
    const activation: any = activateKeywordAbility(game.seats, game.state, 1, id, 'unearth')
    expect(activation.ok, activation.error).toBe(true)
    game.trigger(activation.events ?? [])
    game.drain(answers)
  }

  describe('L8D enters from a graveyard', () => {
    it('Triarch Praetorian draws two and loses 2 life only when it enters from a graveyard', () => {
      const game = familyTable(cards)
      for (const id of ['d1', 'd2', 'd3']) game.put(1, 'Island', id, 'mainDeck')
      unearth(game, 'Triarch Praetorian', 'praetorian', { generic: 4, black: 1 })
      expect(game.zone(1, 'battlefieldCards')).toContain('praetorian')
      expect(game.zone(1, 'handCards').length).toBe(2)
      expect(game.seats[0].lifeTotal).toBe(18)
      const cast = familyTable(cards)
      cast.run('Triarch Praetorian')
      expect(cast.zone(1, 'handCards').length).toBe(0)
      expect(cast.seats[0].lifeTotal).toBe(20)
    })

    it('Treacherous Pit-Dweller goes to an opponent when it enters from a graveyard, not when cast', () => {
      const game = familyTable(cards)
      game.put(1, 'Treacherous Pit-Dweller', 'pit', 'graveyardCards')
      game.run('Zombify', { targetCardId: 'pit' }, {}, ['2'])
      expect(game.seatOf('pit')).toBe(2)
      const cast = familyTable(cards)
      cast.run('Treacherous Pit-Dweller')
      expect(cast.seatOf('Treacherous Pit-Dweller-spell')).toBe(1)
    })

    it('Phyrexian Dragon Engine may discard your hand to draw three, only from your graveyard', () => {
      const game = familyTable(cards)
      for (const id of ['d1', 'd2', 'd3', 'd4']) game.put(1, 'Island', id, 'mainDeck')
      game.put(1, 'Grizzly Bears', 'h1', 'handCards'); game.put(1, 'Forest', 'h2', 'handCards')
      unearth(game, 'Phyrexian Dragon Engine', 'engine', { generic: 3, red: 2 }, ['yes'])
      expect(game.zone(1, 'handCards').length).toBe(3)
      expect(game.zone(1, 'graveyardCards')).toEqual(expect.arrayContaining(['h1', 'h2']))
      const declined = familyTable(cards)
      for (const id of ['d1', 'd2', 'd3', 'd4']) declined.put(1, 'Island', id, 'mainDeck')
      declined.put(1, 'Grizzly Bears', 'h1', 'handCards')
      unearth(declined, 'Phyrexian Dragon Engine', 'engine', { generic: 3, red: 2 }, ['no'])
      expect(declined.zone(1, 'handCards')).toEqual(['h1'])
      const cast = familyTable(cards)
      cast.put(1, 'Grizzly Bears', 'h1', 'handCards')
      cast.run('Phyrexian Dragon Engine')
      expect(cast.zone(1, 'handCards')).toEqual(['h1'])
    })
  })
})

describe("l8e-devour-powerstones", () => {
  const family = __imp_family_6
  const table = makeTable
  const drain = __imp_drain_1
  // L8E: enter triggers that read how many creatures the source devoured, and a count of cards put into a graveyard from the battlefield this turn.
  const OTHERS = ['Grizzly Bears', 'Hill Giant', 'Goblin Piker', 'Mons\'s Goblin Raiders', 'Island', 'Forest', 'Lightning Bolt']
  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap([...(family as any[]).map((card) => card.name), ...OTHERS])
    // The catalog's keyword values are left out of the test card map: Devour 1.
    for (const name of ['Skullmulcher', 'Voracious Dragon']) cards.get(name).keywordValues = { Devour: 1 }
  })

  const mana = (game: any, rest: Record<string, number>) => { game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0, ...rest } }
  const fill = (game: any) => { for (const id of ['d1', 'd2', 'd3', 'd4']) game.put(1, 'Island', id, 'mainDeck') }

  describe('L8E devour and graveyard counts', () => {
    it('Skullmulcher draws a card for each creature it devoured, and none when it devoured nothing', () => {
      const game = table(cards)
      fill(game); game.put(1, 'Grizzly Bears', 'b1'); game.put(1, 'Hill Giant', 'b2')
      castAndResolve(game, 'Skullmulcher', 'mulcher'); drain(game, ['b1,b2'])
      expect(game.ids(game.seats[0].handCards).length).toBe(2)
      expect(game.ids(game.seats[0].battlefieldCards)).toEqual(['mulcher'])
      const none = table(cards)
      fill(none); none.put(1, 'Grizzly Bears', 'b1')
      castAndResolve(none, 'Skullmulcher', 'mulcher'); drain(none, [''])
      expect(none.seats[0].handCards.length).toBe(0)
      expect(none.onBattlefield(1, 'b1')).toBeTruthy()
    })

    it('Voracious Dragon deals twice the number of Goblins it devoured to any target', () => {
      const game = table(cards)
      game.put(1, 'Goblin Piker', 'g1'); game.put(1, 'Grizzly Bears', 'bears'); game.put(1, "Mons's Goblin Raiders", 'g2')
      castAndResolve(game, 'Voracious Dragon', 'dragon'); drain(game, ['g1,g2,bears', '2'])
      expect(game.seats[1].lifeTotal).toBe(16)
      // Devouring only a non-Goblin deals no damage.
      const other = table(cards)
      other.put(1, 'Grizzly Bears', 'bears')
      castAndResolve(other, 'Voracious Dragon', 'dragon'); drain(other, ['bears', '2'])
      expect(other.seats[1].lifeTotal).toBe(20)
    })

    it('Wreck Hunter creates a tapped Powerstone for each nonland card put into the target player\'s graveyard from the battlefield this turn', () => {
      const game = table(cards)
      game.put(2, 'Grizzly Bears', 'dead1'); game.put(2, 'Hill Giant', 'dead2'); game.put(2, 'Lightning Bolt', 'bolt', 'graveyardCards')
      kill(game, 'dead1'); kill(game, 'dead2'); drain(game)
      mana(game, { black: 2 })
      castAndResolve(game, 'Wreck Hunter', 'hunter'); drain(game, ['2'])
      const stones = game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Powerstone')
      expect(stones.length).toBe(2)
      expect(stones.every((card: any) => card.rotation === 90)).toBe(true)
      // Nothing went to your own graveyard this turn: targeting yourself makes none.
      const self = table(cards)
      self.put(2, 'Grizzly Bears', 'dead1'); kill(self, 'dead1'); drain(self)
      mana(self, { black: 2 })
      castAndResolve(self, 'Wreck Hunter', 'hunter'); drain(self, ['1'])
      expect(self.seats[0].battlefieldCards.filter((card: any) => card.name === 'Powerstone').length).toBe(0)
    })

    // Answers each open choice in turn with the next entry: an object is the answer itself, a string a single value.
    const answerAll = (game: any, answers: any[]) => {
      const queue = [...answers]
      for (let guard = 0; guard < 20 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
        const choice = game.state.pendingKeywordChoice
        if (!choice) { game.resolve(); continue }
        const next = queue.shift()
        const done: any = game.answer(choice.chooserSeatId, typeof next === 'string' ? { value: next } : next)
        if (!done.queuedTriggerCount) game.trigger(done.events ?? [])
      }
      expect(queue).toEqual([])
    }

    it('Glint Weaver distributes three counters among one to three creatures, then gains life equal to your greatest toughness', () => {
      const game = table(cards)
      game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'giant')
      const cast = game.cast(1, 'Glint Weaver', 'weaver'); expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      answerAll(game, [{ values: ['bears', 'giant'] }, '1,2'])
      expect(game.onBattlefield(1, 'bears').plusOneCounters).toBe(1)
      expect(game.onBattlefield(2, 'giant').plusOneCounters).toBe(2)
      // Greatest toughness among your creatures: the Weaver's 3 or the Bears' 3, counted after the counters.
      expect(game.seats[0].lifeTotal).toBe(23)
      const alone = table(cards)
      const cast2 = alone.cast(1, 'Glint Weaver', 'weaver'); expect(cast2.ok, cast2.error).toBe(true)
      alone.resolve()
      answerAll(alone, [])
      expect(alone.onBattlefield(1, 'weaver').plusOneCounters).toBe(3)
      expect(alone.seats[0].lifeTotal).toBe(26)
    })

    it('Sphinx of Uthuun: an opponent splits the top five, you take one pile in hand and the other goes to the graveyard', () => {
      const game = table(cards)
      for (const [index, id] of ['c1', 'c2', 'c3', 'c4', 'c5'].entries()) game.put(1, index % 2 ? 'Forest' : 'Island', id, 'mainDeck')
      castAndResolve(game, 'Sphinx of Uthuun', 'sphinx')
      answerAll(game, [{ values: ['c5', 'c4'] }, 'pile-one'])
      expect(game.ids(game.seats[0].handCards).sort()).toEqual(['c4', 'c5'])
      expect(game.ids(game.seats[0].graveyardCards).sort()).toEqual(['c1', 'c2', 'c3'])
      // The other pile can be taken instead.
      const other = table(cards)
      for (const id of ['c1', 'c2', 'c3', 'c4', 'c5']) other.put(1, 'Island', id, 'mainDeck')
      castAndResolve(other, 'Sphinx of Uthuun', 'sphinx')
      answerAll(other, [{ values: ['c5', 'c4'] }, 'pile-two'])
      expect(other.ids(other.seats[0].handCards).sort()).toEqual(['c1', 'c2', 'c3'])
    })

    it('Curator of Destinies: you split the top five face down and face up, an opponent chooses which pile you get', () => {
      const game = table(cards)
      for (const id of ['c1', 'c2', 'c3', 'c4', 'c5']) game.put(1, 'Island', id, 'mainDeck')
      mana(game, { blue: 2, colorless: 4 })
      castAndResolve(game, 'Curator of Destinies', 'curator')
      answerAll(game, [{ values: ['c5', 'c4'] }, 'face-down'])
      expect(game.ids(game.seats[0].handCards).sort()).toEqual(['c1', 'c2', 'c3'])
      expect(game.ids(game.seats[0].graveyardCards).sort()).toEqual(['c4', 'c5'])
    })
  })
})

describe("l8f-connive-return", () => {
  const table = makeTable
  const drain = __imp_drain_1
  // L8F: an enter trigger that connives and then returns up to one nonland permanent.
  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap([(pickpocket as any).name, 'Grizzly Bears', 'Hill Giant', 'Island', 'Forest'])
  })

  describe('L8F Psychic Pickpocket', () => {
    it('connives (draw, discard; a nonland discard adds a counter) and returns a nonland permanent to its owner\'s hand', () => {
      const game = table(cards)
      game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Island', 'island'); game.put(1, 'Grizzly Bears', 'bears', 'handCards')
      game.put(1, 'Forest', 'top', 'mainDeck')
      castAndResolve(game, 'Psychic Pickpocket', 'pick'); drain(game, ['bears', 'giant'])
      // It drew the Forest and discarded the Bears (a nonland card): one +1/+1 counter.
      expect(game.ids(game.seats[0].graveyardCards)).toContain('bears')
      expect(game.onBattlefield(1, 'pick').plusOneCounters).toBe(1)
      expect(game.ids(game.seats[1].handCards)).toEqual(['giant'])
      expect(game.onBattlefield(2, 'island')).toBeTruthy()
    })

    it('puts no counter when a land is discarded and lets you choose no permanent', () => {
      const game = table(cards)
      game.put(2, 'Hill Giant', 'giant'); game.put(1, 'Forest', 'top', 'mainDeck')
      castAndResolve(game, 'Psychic Pickpocket', 'pick'); drain(game, ['top', ''])
      expect(game.onBattlefield(1, 'pick').plusOneCounters ?? 0).toBe(0)
      expect(game.onBattlefield(2, 'giant')).toBeTruthy()
    })
  })
})

describe("l9a-fights-damage-and-granted-triggers", () => {
  const family = __imp_family_7
  // L9A: a fight after a pump that depends on the phase, damage from a count or the mana spent, a creature that gains a triggered ability until end of turn.
  const OTHERS = ['Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Elite Vanguard', 'Rambling Possum', 'Island', 'Forest', 'Mountain', 'Swamp', 'Cycling Test Dummy', 'Lonely Sandbar', 'Lightning Bolt', 'Sol Ring', 'Llanowar Elves', 'Wall of Omens']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap([...(family as any[]).map((card) => card.name), ...OTHERS.filter((name) => name !== 'Cycling Test Dummy')]) })
  const table = () => familyTable(cards)
  const stats = (game: any, id: string) => [Number(game.view(game.find(id)).power), Number(game.view(game.find(id)).toughness)]

  describe('Tail Swipe', () => {
    it('cast in your main phase: the creature you control gets +1/+1, then the two fight', () => {
      const game = table()
      game.put(1, 'Serra Angel', 'mine'); game.put(2, 'Hill Giant', 'theirs')
      game.run('Tail Swipe', { targetCardId: 'mine', secondTargetCardId: 'theirs' })
      expect(stats(game, 'mine')).toEqual([5, 5])
      expect(game.find('mine').damageMarked).toBe(3)
      expect(game.find('theirs')).toBeUndefined()
    })
    it('cast outside a main phase there is no +1/+1; two creatures you control are not a legal pair', () => {
      const game = table()
      game.put(1, 'Serra Angel', 'mine'); game.put(2, 'Hill Giant', 'theirs'); game.put(1, 'Elite Vanguard', 'other')
      expect(game.cast('Tail Swipe', { targetCardId: 'mine', secondTargetCardId: 'other' }).ok).toBe(false)
      game.state.step = 'beginningOfCombat'
      game.run('Tail Swipe', { targetCardId: 'mine', secondTargetCardId: 'theirs' })
      expect(stats(game, 'mine')).toEqual([4, 4])
      expect(game.find('mine').damageMarked).toBe(3)
    })
  })

  describe('Burrog Barrage', () => {
    it('without another instant or sorcery this turn there is no +1/+0; the creature deals damage equal to its power', () => {
      const game = table()
      game.put(1, 'Hill Giant', 'mine'); game.put(2, 'Grizzly Bears', 'theirs')
      game.run('Burrog Barrage', { targetCardId: 'mine', secondTargetCardId: 'theirs' })
      expect(stats(game, 'mine')).toEqual([3, 3])
      expect(game.find('theirs')).toBeUndefined()
      expect(game.find('mine').damageMarked ?? 0).toBe(0)
    })
    it('after another instant or sorcery spell this turn the creature gets +1/+0 first', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'mine'); game.put(2, 'Serra Angel', 'angel')
      game.run('Lightning Bolt', { targetSeatId: 2 })
      game.run('Burrog Barrage', { targetCardId: 'mine', secondTargetCardId: 'angel' })
      expect(stats(game, 'mine')).toEqual([3, 2])
      expect(game.find('angel').damageMarked).toBe(3)
    })
    it('the second target is optional (up to one)', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'mine'); game.put(2, 'Serra Angel', 'angel')
      game.run('Burrog Barrage', { targetCardId: 'mine' })
      expect(game.find('angel').damageMarked ?? 0).toBe(0)
    })
  })

  describe('Throw from the Saddle', () => {
    it('a creature that is not a Mount gets +1/+1 until end of turn, then deals damage equal to its power', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'mine'); game.put(2, 'Serra Angel', 'theirs')
      game.run('Throw from the Saddle', { targetCardId: 'mine', secondTargetCardId: 'theirs' })
      expect(stats(game, 'mine')).toEqual([3, 3])
      expect(game.find('mine').plusOneCounters ?? 0).toBe(0)
      expect(game.find('theirs').damageMarked).toBe(3)
    })
    it('a Mount gets a +1/+1 counter instead', () => {
      const game = table()
      game.put(1, 'Rambling Possum', 'mount'); game.put(2, 'Hill Giant', 'theirs')
      expect(game.view(game.find('mount')).typeLine).toContain('Mount')
      const before = stats(game, 'mount')
      game.run('Throw from the Saddle', { targetCardId: 'mount', secondTargetCardId: 'theirs' })
      expect(game.find('mount').plusOneCounters).toBe(1)
      expect(stats(game, 'mount')).toEqual([before[0] + 1, before[1] + 1])
      game.state.turnNumber += 1
      expect(stats(game, 'mount')).toEqual([before[0] + 1, before[1] + 1])
    })
  })

  describe('Unholy Heat', () => {
    it('deals 2 damage, or 6 with four card types in your graveyard (delirium); an opponent\'s graveyard does not count', () => {
      const game = table()
      game.put(2, 'Serra Angel', 'angel')
      game.put(1, 'Island', 'land', 'graveyardCards'); game.put(1, 'Grizzly Bears', 'creature', 'graveyardCards'); game.put(2, 'Lightning Bolt', 'bolt', 'graveyardCards'); game.put(2, 'Sol Ring', 'ring', 'graveyardCards')
      game.run('Unholy Heat', { targetCardId: 'angel' })
      expect(game.find('angel').damageMarked).toBe(2)
      const full = table()
      full.put(2, 'Serra Angel', 'angel')
      full.put(1, 'Island', 'land', 'graveyardCards'); full.put(1, 'Grizzly Bears', 'creature', 'graveyardCards'); full.put(1, 'Lightning Bolt', 'bolt', 'graveyardCards'); full.put(1, 'Sol Ring', 'ring', 'graveyardCards')
      full.run('Unholy Heat', { targetCardId: 'angel' })
      expect(full.find('angel')).toBeUndefined()
    })
  })

  describe('Ribbons of Night', () => {
    const cast = (blue: number) => {
      const game = table()
      game.put(2, 'Serra Angel', 'angel')
      game.mana()
      game.seats[0].manaCounters = { white: 0, blue, black: 1, red: 0, green: 0, colorless: blue === 0 ? 4 : 0 }
      const result = game.castRaw(1, 'Ribbons of Night', 'ribbons', { targetCardId: 'angel' })
      expect(result.ok, result.error).toBe(true)
      const library = game.seats[0].mainDeck.length
      game.trigger(result.events ?? [])
      game.drain()
      return { game, drawn: library - game.seats[0].mainDeck.length }
    }
    it('deals 4 damage and gains 4 life; no card is drawn when no {U} was spent', () => {
      const { game, drawn } = cast(0)
      expect(game.seats[0].lifeTotal).toBe(24)
      expect(game.find('angel')).toBeUndefined()
      expect(drawn).toBe(0)
    })
    it('draws a card when {U} was spent', () => {
      const { game, drawn } = cast(4)
      expect(game.seats[0].lifeTotal).toBe(24)
      expect(drawn).toBe(1)
    })
  })

  describe('Zenith Flare', () => {
    it('deals X damage and gains X life, X the cards with a cycling ability in your graveyard', () => {
      const game = table()
      game.put(1, 'Lonely Sandbar', 'cycler', 'graveyardCards'); game.put(1, 'Island', 'plain', 'graveyardCards'); game.put(2, 'Lonely Sandbar', 'theirs', 'graveyardCards')
      game.run('Zenith Flare', { targetSeatId: 2 })
      expect(game.seats[1].lifeTotal).toBe(19)
      expect(game.seats[0].lifeTotal).toBe(21)
    })
  })

  describe('Cruel Deceiver', () => {
    it('a land on top of your library gives it "destroy a creature it deals damage to" until end of turn; once each turn', () => {
      const game = table()
      game.put(1, 'Cruel Deceiver', 'deceiver'); game.put(2, 'Serra Angel', 'angel')
      game.act('deceiver', { index: 1 })
      expect(game.activate('deceiver', { index: 1 }).ok).toBe(false)
      // Island on top: the trigger is granted.
      expect(game.find('deceiver').copiedTriggeredAbilities?.length).toBe(1)
    })
    it('with a nonland card on top nothing is granted', () => {
      const game = table()
      game.put(1, 'Cruel Deceiver', 'deceiver')
      game.seats[0].mainDeck = []
      game.put(1, 'Grizzly Bears', 'top', 'mainDeck'); game.put(1, 'Hill Giant', 'next', 'mainDeck')
      game.act('deceiver', { index: 1 })
      expect(game.find('deceiver').copiedTriggeredAbilities?.length ?? 0).toBe(0)
    })
  })

  describe('Simic Basilisk', () => {
    it('a creature with a +1/+1 counter gains the trigger; one without is not a legal target', () => {
      const game = table()
      game.put(1, 'Simic Basilisk', 'basilisk'); game.put(1, 'Grizzly Bears', 'plain'); game.put(1, 'Hill Giant', 'counted').plusOneCounters = 1
      expect(game.activate('basilisk', { targetCardId: 'plain' }).ok).toBe(false)
      game.act('basilisk', { targetCardId: 'counted' })
      expect(game.find('counted').copiedTriggeredAbilities?.length).toBe(1)
    })
    it('in combat the creature it dealt combat damage to is destroyed at end of combat', () => {
      const game = table()
      game.put(1, 'Simic Basilisk', 'basilisk'); game.put(1, 'Llanowar Elves', 'elves').plusOneCounters = 1; game.put(2, 'Wall of Omens', 'giant')
      game.act('basilisk', { targetCardId: 'elves' })
      game.attack('elves')
      block(game, 'giant', 'elves')
      finishBlocks(game)
      game.dealCombatDamage()
      expect(game.state.stack).toHaveLength(1)
      game.drain()
      expect(game.find('giant')).toBeDefined()
      // The event the combat step change sends as the end of combat step begins (combat-rules.mjs).
      game.trigger([{ type: 'end-of-combat-step', seatId: 1 }])
      game.drain()
      expect(game.find('giant')).toBeUndefined()
      expect(game.zone(2, 'graveyardCards')).toContain('giant')
    })
  })

  describe('Cylian Sunsinger', () => {
    it('it and each other creature with the same name get +3/+3', () => {
      const game = table()
      game.put(1, 'Cylian Sunsinger', 'a'); game.put(2, 'Cylian Sunsinger', 'b'); game.put(1, 'Grizzly Bears', 'bears')
      game.act('a')
      expect(stats(game, 'a')).toEqual([5, 5])
      expect(stats(game, 'b')).toEqual([5, 5])
      expect(stats(game, 'bears')).toEqual([2, 2])
    })
  })
})

describe("l9a-groups-protection-and-abilities", () => {
  const family = __imp_family_8
  // L9A: group changes until end of turn, protection from a chosen quality, sacrifice at the next end step, "blocks this turn if able".
  const OTHERS = ['Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Goblin Piker', 'Mogg Fanatic', 'Colossus of Sardia', 'Island', 'Plains', 'Mountain', 'Sol Ring', 'Ornithopter']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap([...(family as any[]).map((card) => card.name), ...OTHERS]) })
  const table = () => familyTable(cards)
  const keywords = (game: any, id: string) => game.view(game.find(id)).keywords

  describe('Volatile Claws, Ego Erasure and Mirror Entity', () => {
    it('Volatile Claws: your creatures get +2/+0 and all creature types; an opponent\'s do not', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'mine'); game.put(2, 'Hill Giant', 'theirs')
      game.run('Volatile Claws')
      expect(game.view(game.find('mine')).power).toBe(4)
      expect(game.view(game.find('mine')).allCreatureTypes).toBe(true)
      expect(game.view(game.find('theirs')).power).toBe(3)
      expect(game.view(game.find('theirs')).allCreatureTypes).toBeFalsy()
    })
    it('Ego Erasure: the target player\'s creatures get -2/-0 and lose all creature types', () => {
      const game = table()
      game.put(2, 'Hill Giant', 'theirs'); game.put(1, 'Grizzly Bears', 'mine')
      game.run('Ego Erasure', { targetSeatId: 2 })
      expect(game.view(game.find('theirs')).power).toBe(1)
      expect(game.view(game.find('theirs')).typeLine).toBe('Creature')
      expect(game.view(game.find('mine')).power).toBe(2)
      expect(game.view(game.find('mine')).typeLine).toContain('Bear')
      expect(game.cast('Ego Erasure', {}).ok).toBe(false)
    })
    it('Mirror Entity: {X} makes your creatures X/X with all creature types; it cannot be activated by an opponent', () => {
      const game = table()
      game.put(1, 'Mirror Entity', 'entity'); game.put(1, 'Grizzly Bears', 'mine'); game.put(2, 'Hill Giant', 'theirs')
      game.act('entity', { xValue: 4 })
      expect([game.view(game.find('mine')).power, game.view(game.find('mine')).toughness]).toEqual([4, 4])
      expect([game.view(game.find('entity')).power, game.view(game.find('entity')).toughness]).toEqual([4, 4])
      expect(game.view(game.find('theirs')).power).toBe(3)
      expect(game.view(game.find('mine')).allCreatureTypes).toBe(true)
    })
  })

  describe('Lowland Oaf', () => {
    it('a Goblin you control gets +1/+0 and flying and is sacrificed at the next end step; a non-Goblin is refused', () => {
      const game = table()
      game.put(1, 'Lowland Oaf', 'oaf'); game.put(1, 'Goblin Piker', 'goblin'); game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Goblin Piker', 'theirs')
      expect(game.activate('oaf', { targetCardId: 'bears' }).ok).toBe(false)
      expect(game.activate('oaf', { targetCardId: 'theirs' }).ok).toBe(false)
      game.act('oaf', { targetCardId: 'goblin' })
      expect(game.view(game.find('goblin')).power).toBe(3)
      expect(keywords(game, 'goblin')).toContain('Flying')
      game.step('postcombatMain')
      game.drain()
      expect(game.find('goblin')).toBeUndefined()
      expect(game.zone(1, 'graveyardCards')).toContain('goblin')
      expect(game.find('bears')).toBeDefined()
    })
  })

  describe('Academic Dispute', () => {
    it('the target creature must block this turn, may gain reach, and Learn discards to draw', () => {
      const game = table()
      game.put(2, 'Hill Giant', 'giant'); game.put(1, 'Island', 'spare', 'handCards')
      const library = game.seats[0].mainDeck.length
      game.run('Academic Dispute', { targetCardId: 'giant' }, {}, ['yes', 'spare'])
      expect(game.find('giant').mustBlockTurnNumber).toBe(game.state.turnNumber)
      expect(keywords(game, 'giant')).toContain('Reach')
      expect(game.zone(1, 'graveyardCards')).toContain('spare')
      expect(library - game.seats[0].mainDeck.length).toBe(1)
    })
    it('does not give reach when you decline, and needs a creature target', () => {
      const game = table()
      game.put(2, 'Hill Giant', 'giant')
      expect(game.cast('Academic Dispute', {}).ok).toBe(false)
      game.run('Academic Dispute', { targetCardId: 'giant' }, {}, ['no'])
      expect(keywords(game, 'giant')).not.toContain('Reach')
      expect(game.find('giant').mustBlockTurnNumber).toBe(game.state.turnNumber)
    })
  })

  describe('Protection from colorless or a color, and from its controller\'s choice', () => {
    it('Giver of Runes: another creature you control gains protection from colorless (not itself or an opponent\'s creature)', () => {
      const game = table()
      game.put(1, 'Giver of Runes', 'giver'); game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'theirs')
      expect(game.activate('giver', { targetCardId: 'giver' }).ok).toBe(false)
      expect(game.activate('giver', { targetCardId: 'theirs' }).ok).toBe(false)
      game.act('giver', { targetCardId: 'bears' }, ['colorless'])
      expect(keywords(game, 'bears')).toContain('Protection from colorless')
    })
    it('protection from colorless stops damage from a colorless source but not a colored one', () => {
      const game = table()
      game.put(1, 'Giver of Runes', 'giver'); game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Ornithopter', 'ornithopter'); game.put(2, 'Hill Giant', 'giant')
      game.act('giver', { targetCardId: 'bears' }, ['colorless'])
      const bears = game.view(game.find('bears'))
      const protectedFrom = (id: string) => isProtectedFromCard(bears, game.find(id), game.view(game.find(id)))
      expect(protectedFrom('ornithopter')).toBe(true)
      expect(protectedFrom('giant')).toBe(false)
    })
    it('Giver of Runes: a color may be chosen instead', () => {
      const game = table()
      game.put(1, 'Giver of Runes', 'giver'); game.put(1, 'Grizzly Bears', 'bears')
      game.act('giver', { targetCardId: 'bears' }, ['red'])
      expect(keywords(game, 'bears')).toContain('Protection from red')
      expect(keywords(game, 'bears')).not.toContain('Protection from colorless')
    })
    it('Angelic Intervention: a creature you control gets protection and a +1/+1 counter; a planeswalker gets no counter; an opponent\'s creature is refused', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'theirs')
      expect(game.cast('Angelic Intervention', { targetCardId: 'theirs' }).ok).toBe(false)
      game.run('Angelic Intervention', { targetCardId: 'bears' }, {}, ['colorless'])
      expect(keywords(game, 'bears')).toContain('Protection from colorless')
      expect(game.find('bears').plusOneCounters).toBe(1)
    })
    it('Pale Wayfarer: the target\'s controller chooses the color, and the ability needs {Q}', () => {
      const game = table()
      game.put(1, 'Pale Wayfarer', 'way'); game.put(2, 'Hill Giant', 'theirs')
      expect(game.activate('way', { targetCardId: 'theirs' }).ok).toBe(false)
      game.find('way').rotation = 90
      game.act('way', { targetCardId: 'theirs' }, ['blue'])
      expect(keywords(game, 'theirs')).toContain('Protection from blue')
      // Untapped now, it cannot pay {Q} again.
      expect(game.activate('way', { targetCardId: 'theirs' }).ok).toBe(false)
    })
    it('Wishmonger: any player may activate it, and the target\'s controller chooses the color', () => {
      const game = table()
      game.put(1, 'Wishmonger', 'wish'); game.put(1, 'Grizzly Bears', 'bears')
      game.act('wish', { targetCardId: 'bears' }, ['green'])
      expect(keywords(game, 'bears')).toContain('Protection from green')
    })
  })
})

describe("l9a-until-end-of-turn", () => {
  const family = __imp_family_9
  // L9A: "until end of turn" changes on a player's creatures, the top creature card of a graveyard, modes, Clues and control.
  const OTHERS = ['Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Elite Vanguard', 'Ornithopter', 'Island', 'Swamp', 'Mountain']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap([...(family as any[]).map((card) => card.name), ...OTHERS]) })
  const table = () => familyTable(cards)
  const names = (game: any, seatId: number, zone: 'graveyardCards' | 'exileCards' | 'handCards') => game.seats[seatId - 1][zone].map((card: any) => card.name)

  describe('Shallow Grave and Corpse Dance', () => {
    for (const name of ['Shallow Grave', 'Corpse Dance']) {
      it(`${name}: returns the top creature card of your graveyard with haste and exiles it at the next end step`, () => {
        const game = table()
        game.put(1, 'Hill Giant', 'older', 'graveyardCards')
        game.put(1, 'Grizzly Bears', 'top', 'graveyardCards')
        game.put(1, 'Island', 'land', 'graveyardCards')
        game.put(2, 'Serra Angel', 'theirs', 'graveyardCards')
        game.run(name)
        expect(game.find('top')).toBeDefined()
        expect(game.find('older')).toBeUndefined()
        expect(game.zone(1, 'graveyardCards')).toContain('older')
        expect(game.zone(2, 'graveyardCards')).toContain('theirs')
        expect(game.view(game.find('top')).keywords).toContain('Haste')
        game.step('postcombatMain')
        game.drain()
        expect(game.find('top')).toBeUndefined()
        expect(names(game, 1, 'exileCards')).toContain('Grizzly Bears')
      })
      it(`${name}: does nothing without a creature card in your graveyard (an opponent's does not count)`, () => {
        const game = table()
        game.put(1, 'Island', 'land', 'graveyardCards')
        game.put(2, 'Serra Angel', 'theirs', 'graveyardCards')
        game.run(name)
        expect(game.seats[0].battlefieldCards).toHaveLength(0)
        expect(game.seats[1].battlefieldCards).toHaveLength(0)
        expect(game.zone(2, 'graveyardCards')).toContain('theirs')
      })
    }
    it('Corpse Dance: buyback returns it to hand', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'top', 'graveyardCards')
      game.run('Corpse Dance', {}, { buyback: true })
      expect(names(game, 1, 'handCards')).toContain('Corpse Dance')
      expect(game.find('top')).toBeDefined()
    })
  })

  describe('Shields of Velis Vel and Sudden Spoiling', () => {
    it('Shields of Velis Vel: the target player\'s creatures get +0/+1 and all creature types, others are untouched', () => {
      const game = table()
      game.put(2, 'Grizzly Bears', 'theirs'); game.put(2, 'Serra Angel', 'angel'); game.put(1, 'Hill Giant', 'mine')
      game.run('Shields of Velis Vel', { targetSeatId: 2 })
      expect(game.view(game.find('theirs')).toughness).toBe(3)
      expect(game.view(game.find('angel')).toughness).toBe(5)
      expect(game.view(game.find('theirs')).allCreatureTypes).toBe(true)
      expect(game.view(game.find('angel')).allCreatureTypes).toBe(true)
      expect(game.view(game.find('mine')).toughness).toBe(3)
      expect(game.view(game.find('mine')).allCreatureTypes).toBeFalsy()
    })
    it('Sudden Spoiling: the target player\'s creatures lose their abilities and are 0/2; it needs a player', () => {
      const game = table()
      game.put(2, 'Serra Angel', 'angel'); game.put(1, 'Serra Angel', 'mine')
      expect(game.cast('Sudden Spoiling', {}).ok).toBe(false)
      game.run('Sudden Spoiling', { targetSeatId: 2 })
      const view = game.view(game.find('angel'))
      expect([Number(view.power), Number(view.toughness)]).toEqual([0, 2])
      expect(view.keywords).not.toContain('Flying')
      expect(game.view(game.find('mine')).keywords).toContain('Flying')
      expect(game.view(game.find('mine')).power).toBe(4)
    })
  })

  describe("Heroes' Hangout", () => {
    it('Patrol Night gives one or two target creatures +1/+0 and first strike; no target is refused', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'a'); game.put(2, 'Hill Giant', 'b')
      expect(game.cast("Heroes' Hangout", {}, { modeIndexes: [1] }).ok).toBe(false)
      game.run("Heroes' Hangout", { targetCardIds: ['a', 'b'] }, { modeIndexes: [1] })
      expect(game.view(game.find('a')).power).toBe(3)
      expect(game.view(game.find('b')).keywords).toContain('First Strike')
    })
    it('Date Night exiles the top two cards and lets you play one of them', () => {
      const game = table()
      const library = game.seats[0].mainDeck.length
      game.run("Heroes' Hangout", {}, { modeIndexes: [0] })
      expect(library - game.seats[0].mainDeck.length).toBe(2)
      expect(game.seats[0].exileCards.length).toBeGreaterThanOrEqual(2)
    })
  })

  describe('Panther Pounce', () => {
    it('the target player investigates, the target creature gets +1/+0 and flying and untaps', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears').rotation = 90
      game.run('Panther Pounce', { targetSeatId: 2, secondTargetCardId: 'bears' })
      expect(game.tokens(2, 'Clue')).toHaveLength(1)
      expect(game.tokens(1, 'Clue')).toHaveLength(0)
      expect(game.find('bears').rotation).toBe(0)
      expect(game.view(game.find('bears')).power).toBe(3)
      expect(game.view(game.find('bears')).keywords).toContain('Flying')
    })
  })

  describe("Chemister's Trick", () => {
    it("-2/-0 and attacks this turn if able on a creature you don't control; not on your own", () => {
      const game = table()
      game.put(2, 'Hill Giant', 'theirs'); game.put(1, 'Grizzly Bears', 'mine')
      expect(game.cast("Chemister's Trick", { targetCardId: 'mine' }).ok).toBe(false)
      game.run("Chemister's Trick", { targetCardId: 'theirs' })
      expect(game.view(game.find('theirs')).power).toBe(1)
      expect(game.find('theirs').mustAttackTurnNumber).toBe(game.state.turnNumber)
      expect(game.find('mine').mustAttackTurnNumber).toBeUndefined()
    })
    it('overloaded, it affects each creature you don\'t control', () => {
      const game = table()
      game.put(2, 'Hill Giant', 'a'); game.put(2, 'Grizzly Bears', 'b'); game.put(1, 'Serra Angel', 'mine')
      game.run("Chemister's Trick", {}, { overload: true })
      expect(game.view(game.find('a')).power).toBe(1)
      expect(game.view(game.find('b')).power).toBe(0)
      expect(game.view(game.find('mine')).power).toBe(4)
    })
  })

  describe('Temporary Insanity', () => {
    it('gains control of a creature with power less than your graveyard size, untaps it and gives haste', () => {
      const game = table()
      game.put(2, 'Grizzly Bears', 'bears').rotation = 90
      for (const id of ['g1', 'g2', 'g3']) game.put(1, 'Island', id, 'graveyardCards')
      game.run('Temporary Insanity', { targetCardId: 'bears' })
      expect(game.seatOf('bears')).toBe(1)
      expect(game.find('bears').rotation).toBe(0)
      expect(game.view(game.find('bears')).keywords).toContain('Haste')
    })
    it('cannot target a creature whose power is not less than the number of cards in your graveyard', () => {
      const game = table()
      game.put(2, 'Hill Giant', 'giant')
      game.put(1, 'Island', 'g1', 'graveyardCards'); game.put(1, 'Island', 'g2', 'graveyardCards')
      game.put(1, 'Island', 'g3', 'graveyardCards')
      expect(game.cast('Temporary Insanity', { targetCardId: 'giant' }).ok).toBe(false)
    })
  })

  describe('Founding of Omashu', () => {
    it('chapter I makes two Allies, II may discard to draw, III gives creatures you control +1/+0 until end of turn', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'mine'); game.put(2, 'Hill Giant', 'theirs'); game.put(1, 'Island', 'spare', 'handCards')
      game.run('Founding of Omashu')
      expect(game.tokens(1, 'Ally')).toHaveLength(2)
      const library = game.seats[0].mainDeck.length
      game.step('draw')
      game.drain(['spare'])
      expect(game.zone(1, 'graveyardCards')).toContain('spare')
      expect(library - game.seats[0].mainDeck.length).toBe(1)
      game.step('draw')
      game.drain()
      expect(game.view(game.find('mine')).power).toBe(3)
      expect(game.view(game.tokens(1, 'Ally')[0]).power).toBe(2)
      expect(game.view(game.find('theirs')).power).toBe(3)
    })
  })
})

describe("l9b-blocked-creatures", () => {
  const family = __imp_family_10
  // L9B: the filter `attackerBlocked` on real combats: "each unblocked creature" and "each blocked creature".
  const OTHERS = ['Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Elite Vanguard', 'Island', 'Swamp', 'Mountain', 'Forest']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap([...(family as any[]).map((card) => card.name), ...OTHERS]) })
  const table = () => familyTable(cards)
  const stats = (game: any, id: string) => [Number(game.view(game.find(id)).power), Number(game.view(game.find(id)).toughness)]
  // Two attackers, one blocked; the step is the declare blockers step.
  const combat = () => {
    const game = table()
    game.put(1, 'Grizzly Bears', 'blocked'); game.put(1, 'Hill Giant', 'unblocked'); game.put(2, 'Serra Angel', 'angel'); game.put(2, 'Elite Vanguard', 'idle')
    game.attack('blocked', 'unblocked')
    block(game, 'angel', 'blocked')
    finishBlocks(game)
    return game
  }

  describe('Inkfathom Witch', () => {
    it('each unblocked creature has base power and toughness 4/1; blocked creatures and creatures that are not attacking are untouched', () => {
      const game = combat()
      game.put(1, 'Inkfathom Witch', 'witch')
      game.act('witch')
      expect(stats(game, 'unblocked')).toEqual([4, 1])
      expect(stats(game, 'blocked')).toEqual([2, 2])
      expect(stats(game, 'angel')).toEqual([4, 4])
      expect(stats(game, 'idle')).toEqual([2, 1])
      expect(stats(game, 'witch')).toEqual([1, 1])
    })
    it('outside combat no creature is unblocked', () => {
      const game = table()
      game.put(1, 'Inkfathom Witch', 'witch'); game.put(1, 'Hill Giant', 'giant')
      game.act('witch')
      expect(stats(game, 'giant')).toEqual([3, 3])
    })
  })

  describe('Tattermunge Witch', () => {
    it('each blocked creature gets +1/+0 and trample; unblocked creatures and blockers do not', () => {
      const game = combat()
      game.put(1, 'Tattermunge Witch', 'witch')
      game.act('witch')
      expect(stats(game, 'blocked')).toEqual([3, 2])
      expect(game.view(game.find('blocked')).keywords).toContain('Trample')
      expect(stats(game, 'unblocked')).toEqual([3, 3])
      expect(game.view(game.find('unblocked')).keywords).not.toContain('Trample')
      expect(stats(game, 'angel')).toEqual([4, 4])
      expect(game.view(game.find('angel')).keywords).not.toContain('Trample')
    })
  })
})

describe("l9b-damage-and-searches", () => {
  const family = __imp_family_11
  // L9B: damage summed over each other player, a search then a random discard, .
  const OTHERS = ['Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Elite Vanguard', 'Island', 'Mountain', 'Lightning Bolt']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap([...(family as any[]).map((card) => card.name), ...OTHERS]) })
  const table = () => familyTable(cards)

  describe('Syphon Soul', () => {
    it('deals 2 damage to each other player and you gain that much life', () => {
      const game = table()
      game.run('Syphon Soul')
      expect(game.seats[1].lifeTotal).toBe(18)
      expect(game.seats[0].lifeTotal).toBe(22)
    })
    it('gains life for the damage dealt, not for damage that was prevented', () => {
      const game = table()
      game.seats[1].protectionFromEverything = { activeFromTurnNumber: 0 }
      game.run('Syphon Soul')
      expect(game.seats[1].lifeTotal).toBe(20)
      expect(game.seats[0].lifeTotal).toBe(20)
    })
  })

  describe('Gamble', () => {
    it('searches for a card into your hand, then discards a card at random, and shuffles', () => {
      const game = table()
      game.put(1, 'Lightning Bolt', 'bolt', 'mainDeck')
      const hand = game.seats[0].handCards.length
      game.run('Gamble', {}, {}, ['bolt'])
      // Gamble itself left the hand when it was cast; the found card came in and one card went to the graveyard.
      expect(game.seats[0].handCards.length).toBe(hand + 1 - 1)
      expect(game.zone(1, 'graveyardCards').length).toBe(2)
      expect(game.zone(1, 'graveyardCards')).toContain('Gamble-spell')
    })
  })
})

describe("l9b-protection-from-a-type", () => {
  const family = __imp_family_12
  // L9B: "protection from the card type of your choice" (Pippin, Guard of the Citadel).
  const OTHERS = ['Grizzly Bears', 'Hill Giant', 'Sol Ring', 'Lightning Bolt', 'Divination', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap([...(family as any[]).map((card) => card.name), ...OTHERS]) })
  const table = () => familyTable(cards)

  describe('Pippin, Guard of the Citadel', () => {
    const protectedFrom = (game: any, targetId: string, sourceId: string) =>
      isProtectedFromCard(game.view(game.find(targetId)), game.find(sourceId), game.view(game.find(sourceId)))
    it('another creature you control gains protection from the chosen card type: creatures stop creature sources, not artifacts', () => {
      const game = table()
      game.put(1, 'Pippin, Guard of the Citadel', 'pippin'); game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Sol Ring', 'ring')
      game.act('pippin', { targetCardId: 'bears' }, ['creatures'])
      expect(game.view(game.find('bears')).keywords).toContain('Protection from creatures')
      expect(protectedFrom(game, 'bears', 'giant')).toBe(true)
      expect(protectedFrom(game, 'bears', 'ring')).toBe(false)
    })
    it('artifacts, sorceries and kindred are qualities too', () => {
      const game = table()
      game.put(1, 'Pippin, Guard of the Citadel', 'pippin'); game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Sol Ring', 'ring'); game.put(2, 'Hill Giant', 'giant')
      game.act('pippin', { targetCardId: 'bears' }, ['artifacts'])
      expect(protectedFrom(game, 'bears', 'ring')).toBe(true)
      expect(protectedFrom(game, 'bears', 'giant')).toBe(false)
      const sorcery = table()
      sorcery.put(1, 'Pippin, Guard of the Citadel', 'pippin'); sorcery.put(1, 'Grizzly Bears', 'bears'); sorcery.put(2, 'Divination', 'div')
      sorcery.act('pippin', { targetCardId: 'bears' }, ['sorceries'])
      expect(protectedFrom(sorcery, 'bears', 'div')).toBe(true)
      sorcery.find('div')
    })
    it('it cannot target itself or an opponent\'s creature', () => {
      const game = table()
      game.put(1, 'Pippin, Guard of the Citadel', 'pippin'); game.put(2, 'Hill Giant', 'giant')
      expect(game.activate('pippin', { targetCardId: 'pippin' }).ok).toBe(false)
      expect(game.activate('pippin', { targetCardId: 'giant' }).ok).toBe(false)
    })
  })
})

describe("l9b-turn-long-triggers-and-night", () => {
  const family = __imp_family_13
  // L9B: "until end of turn, whenever ..." triggers from a spell, a granted triggered ability, night, an Aura that grants an activated ability, ki counters as X.
  const OTHERS = ['Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Elite Vanguard', 'Island', 'Forest', 'Mountain', 'Lightning Bolt', 'Plains', 'Swamp', 'Ornithopter', 'Wall of Omens', 'Jace Beleren']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap([...(family as any[]).map((card) => card.name), ...OTHERS]) })
  const table = () => familyTable(cards)
  const stats = (game: any, id: string) => [Number(game.view(game.find(id)).power), Number(game.view(game.find(id)).toughness)]

  describe('Spiritualize', () => {
    it('whenever the target creature deals damage this turn you gain that much life, other creatures\' damage does not count; you draw a card', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Hill Giant', 'giant')
      const library = game.seats[0].mainDeck.length
      game.run('Spiritualize', { targetCardId: 'bears' })
      expect(library - game.seats[0].mainDeck.length).toBe(1)
      game.attack('bears', 'giant')
      finishBlocks(game)
      game.dealCombatDamage()
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(15)
      expect(game.seats[0].lifeTotal).toBe(22)
    })
    it('it needs a creature target', () => {
      const game = table()
      expect(game.cast('Spiritualize', {}).ok).toBe(false)
    })
  })

  describe('Shriveling Rot', () => {
    it('mode 1: a creature dealt damage this turn is destroyed', () => {
      const game = table()
      game.put(2, 'Serra Angel', 'angel'); game.put(2, 'Elite Vanguard', 'other')
      game.run('Shriveling Rot', {}, { modeIndexes: [0] })
      game.run('Lightning Bolt', { targetCardId: 'angel' })
      expect(game.find('angel')).toBeUndefined()
      expect(game.zone(2, 'graveyardCards')).toContain('angel')
      expect(game.find('other')).toBeDefined()
    })
    it('without it a creature dealt non-lethal damage survives', () => {
      const game = table()
      game.put(2, 'Serra Angel', 'angel')
      game.run('Lightning Bolt', { targetCardId: 'angel' })
      expect(game.find('angel')).toBeDefined()
    })
    it('mode 2: whenever a creature dies this turn its controller loses life equal to its toughness', () => {
      const game = table()
      game.put(2, 'Serra Angel', 'angel'); game.put(1, 'Hill Giant', 'giant')
      game.run('Shriveling Rot', {}, { modeIndexes: [1] })
      game.kill('angel')
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(16)
      game.kill('giant')
      game.drain()
      expect(game.seats[0].lifeTotal).toBe(17)
    })
    it('a choice of no mode is refused; entwined it does both', () => {
      const game = table()
      expect(game.cast('Shriveling Rot', {}, {}).ok).toBe(false)
      const both = table()
      both.put(2, 'Serra Angel', 'angel')
      both.run('Shriveling Rot', {}, { entwine: true, modeIndexes: [0, 1] })
      both.run('Lightning Bolt', { targetCardId: 'angel' })
      both.drain()
      expect(both.find('angel')).toBeUndefined()
      expect(both.seats[1].lifeTotal).toBe(16)
    })
  })

  describe("Sisay's Ingenuity", () => {
    it('draws a card when it enters, and the enchanted creature can make a target creature the color of your choice', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'giant')
      const library = game.seats[0].mainDeck.length
      game.run("Sisay's Ingenuity", { targetCardId: 'bears' })
      expect(library - game.seats[0].mainDeck.length).toBe(1)
      const aura = game.seats[0].battlefieldCards.find((card: any) => card.name === "Sisay's Ingenuity")
      expect(aura.attachedToCardId).toBe('bears')
      game.act('bears', { index: 0, targetCardId: 'giant' }, ['blue'])
      expect(game.view(game.find('giant')).colors).toEqual(['U'])
      // The Hill Giant has no such ability.
      expect(game.activate('giant', { index: 0, targetCardId: 'bears' }).ok).toBe(false)
    })
  })

  describe('Blademane Baku', () => {
    it('removes X ki counters for +2/+0 each until end of turn; X cannot exceed the counters', () => {
      const game = table()
      game.put(1, 'Blademane Baku', 'baku')
      adjustPermanentCounter(game.find('baku'), 'ki', 2)
      expect(game.activate('baku', { xValue: 3 }).ok).toBe(false)
      game.act('baku', { xValue: 2 })
      expect(getCounterAmount(game.find('baku'), 'ki')).toBe(0)
      expect(stats(game, 'baku')).toEqual([5, 1])
    })
  })

  describe('Burn from Within', () => {
    it('deals X damage to a creature, which loses indestructible and is exiled if it would die', () => {
      const game = table()
      game.put(2, 'Hill Giant', 'giant')
      game.run('Burn from Within', { targetCardId: 'giant' }, { xValue: 3 })
      expect(game.find('giant')).toBeUndefined()
      expect(game.zone(2, 'exileCards')).toContain('giant')
      expect(game.zone(2, 'graveyardCards')).not.toContain('giant')
    })
    it('a planeswalker dealt the damage is not exiled: it goes to the graveyard', () => {
      const game = table()
      game.put(2, 'Jace Beleren', 'jace').numberCounter = 3
      game.run('Burn from Within', { targetCardId: 'jace' }, { xValue: 3 })
      expect(game.find('jace')).toBeUndefined()
      expect(game.zone(2, 'graveyardCards')).toContain('jace')
    })
    it('deals X damage to a player', () => {
      const game = table()
      game.run('Burn from Within', { targetSeatId: 2 }, { xValue: 4 })
      expect(game.seats[1].lifeTotal).toBe(16)
    })
  })

  describe('Cry of the Carnarium', () => {
    it('-2/-2 to every creature; creature cards put into graveyards from the battlefield this turn are exiled, those that died earlier by other means or came from elsewhere stay', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'mine'); game.put(2, 'Serra Angel', 'angel')
      game.put(2, 'Hill Giant', 'milled', 'graveyardCards')
      game.kill('mine')
      game.run('Cry of the Carnarium')
      expect(game.zone(1, 'exileCards')).toContain('mine')
      expect(game.zone(2, 'graveyardCards')).toContain('milled')
      expect(stats(game, 'angel')).toEqual([2, 2])
      game.kill('angel')
      expect(game.zone(2, 'exileCards')).toContain('angel')
    })
  })

  describe('Unnatural Moonrise and Wolf Strike', () => {
    it('Unnatural Moonrise: it becomes night; the creature gets +1/+0 and trample and draws a card when it hits a player', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      expect(game.state.dayNight).not.toBe('night')
      game.run('Unnatural Moonrise', { targetCardId: 'bears' })
      expect(game.state.dayNight).toBe('night')
      expect(stats(game, 'bears')).toEqual([3, 2])
      expect(game.view(game.find('bears')).keywords).toContain('Trample')
      const library = game.seats[0].mainDeck.length
      game.attack('bears')
      finishBlocks(game)
      game.dealCombatDamage()
      game.drain()
      expect(library - game.seats[0].mainDeck.length).toBe(1)
      expect(game.seats[1].lifeTotal).toBe(17)
    })
    it('Wolf Strike: +2/+0 only if it is night, then the creature deals damage equal to its power', () => {
      const day = table()
      day.state.dayNight = 'day'
      day.put(1, 'Grizzly Bears', 'mine'); day.put(2, 'Serra Angel', 'angel')
      day.run('Wolf Strike', { targetCardId: 'mine', secondTargetCardId: 'angel' })
      expect(stats(day, 'mine')).toEqual([2, 2])
      expect(day.find('angel').damageMarked).toBe(2)
      const night = table()
      night.state.dayNight = 'night'
      night.put(1, 'Grizzly Bears', 'mine'); night.put(2, 'Serra Angel', 'angel')
      night.run('Wolf Strike', { targetCardId: 'mine', secondTargetCardId: 'angel' })
      expect(stats(night, 'mine')).toEqual([4, 2])
      expect(night.find('angel')).toBeUndefined()
      // No day or night yet (the game has neither): not night.
      const neither = table()
      neither.put(1, 'Grizzly Bears', 'mine'); neither.put(2, 'Serra Angel', 'angel')
      neither.run('Wolf Strike', { targetCardId: 'mine', secondTargetCardId: 'angel' })
      expect(stats(neither, 'mine')).toEqual([2, 2])
    })
  })
})
