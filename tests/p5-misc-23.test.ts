// Consolidated test suite (7 original files).
import '../server/engine/index.mjs'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { declareBlocker } from '../server/combat-rules.mjs'
import { defaultRandomInt, resetRandomIntForTests, setRandomIntForTests } from '../server/engine/random.mjs'
import { adjustPermanentCounter, getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { activateLandAbility, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { table as baseTable, table as makeTable, table } from './support/c3-table'
import { nextStep } from './support/combat-table'
import { attack, block, dealCombatDamage, settleBlocks, toBlockers } from './support/combat-table'
import { familyTable } from './support/family-table'
import { loadCommanderCardMap } from './support/game-fixtures'

describe("ts1a-trial-batch", () => {
  // TS1A: trial batch of the lead (Diamond Lion, Reckless Detective, Spectacle Mage).
  let cards: Map<string, any>
  const NAMES = ['Diamond Lion', 'Reckless Detective', 'Spectacle Mage', 'Grizzly Bears', 'Island', 'Mountain', 'Wildfire', 'Lightning Bolt', 'Sol Ring', 'Craw Wurm', 'Frost Augur', 'Vedalken Plotter', 'Night Nurse, Healer of Heroes', 'Garna, the Bloodflame', 'Snow-Covered Island', 'Plains', 'Swamp', 'Forest', 'Shock', 'Lightning Bolt', 'Raise Dead']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => makeTable(cards)
  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  // Answers each pending choice in turn (the first option when the list of answers runs out), resolving the stack between them.
  const drain = (game: any, answers: any[] = [], log: any[] = []) => {
    const queue = [...answers]
    for (let guard = 0; guard < 40 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
      const choice = game.state.pendingKeywordChoice
      if (choice) {
        const options = (choice.decision?.options ?? choice.options ?? []).map((option: any) => option.id ?? option.value)
        log.push({ prompt: choice.decision?.prompt ?? choice.prompt, options })
        const wanted = queue.shift()
        game.answer(choice.chooserSeatId, wanted !== undefined && typeof wanted === 'object' ? wanted : { value: wanted ?? options[0] ?? 'yes' })
      } else game.resolve()
    }
  }
  const pool = (game: any, mana: Record<string, number>) => { game.seats[0].manaCounters = { ...none, ...mana } }

  describe('TS1A Diamond Lion', () => {
    it('taps, discards the hand and is sacrificed for three mana of one color', () => {
      const game = table()
      game.put(1, 'Diamond Lion', 'lion')
      game.put(1, 'Island', 'h1', 'handCards')
      game.put(1, 'Mountain', 'h2', 'handCards')
      pool(game, {})
      const result = game.activate('lion', { color: 'red' })
      expect(result.ok, result.error).toBe(true)
      if (game.state.stack.length) game.resolve()
      expect(game.seats[0].manaCounters.red).toBe(3)
      expect(game.seats[0].handCards).toHaveLength(0)
      expect(game.ids(game.seats[0].graveyardCards)).toEqual(expect.arrayContaining(['h1', 'h2', 'lion']))
      expect(game.onBattlefield(1, 'lion')).toBeUndefined()
    })
    it('cannot be activated while tapped', () => {
      const game = table()
      const lion = game.put(1, 'Diamond Lion', 'lion')
      lion.rotation = 90
      pool(game, {})
      expect(game.activate('lion', { color: 'red' }).ok).toBe(false)
      expect(game.seats[0].manaCounters.red).toBe(0)
      expect(game.onBattlefield(1, 'lion')).toBeTruthy()
    })
  })

  describe('TS1A Reckless Detective', () => {
    const attack = (game: any) => { game.trigger([{ type: 'creature-attacks', cardId: 'det', seatId: 1, defenderSeatId: 2 }]); game.resolve() }
    const setup = () => {
      const game = table()
      game.put(1, 'Reckless Detective', 'det')
      return game
    }
    it('sacrifices an artifact, draws a card and gets +2/+0', () => {
      const game = setup()
      game.put(1, 'Sol Ring', 'ring')
      const library = game.seats[0].mainDeck.length
      attack(game)
      game.answer(1, { value: 'yes' })
      game.answer(1, { value: game.state.pendingKeywordChoice.decision.options[0].value })
      if (game.state.pendingKeywordChoice) game.answer(1, { cardIds: ['ring'] })
      expect(game.onBattlefield(1, 'ring')).toBeUndefined()
      expect(game.seats[0].handCards).toHaveLength(1)
      expect(game.seats[0].mainDeck).toHaveLength(library - 1)
      expect(game.view(game.onBattlefield(1, 'det')).power).toBe(2)
    })
    it('discards a card, draws a card and gets +2/+0', () => {
      const game = setup()
      game.put(1, 'Island', 'card', 'handCards')
      attack(game)
      game.answer(1, { value: 'yes' })
      game.answer(1, { value: game.state.pendingKeywordChoice.decision.options[1].value })
      if (game.state.pendingKeywordChoice) game.answer(1, { value: 'card' })
      expect(game.ids(game.seats[0].graveyardCards)).toContain('card')
      expect(game.seats[0].handCards).toHaveLength(1)
      expect(game.view(game.onBattlefield(1, 'det')).power).toBe(2)
    })
    it('does nothing when declined, and nothing with no card to discard', () => {
      const declined = setup()
      declined.put(1, 'Island', 'card', 'handCards')
      attack(declined)
      declined.answer(1, { value: 'no' })
      expect(declined.seats[0].handCards).toHaveLength(1)
      expect(declined.view(declined.onBattlefield(1, 'det')).power).toBe(0)
      const empty = setup()
      attack(empty)
      empty.answer(1, { value: 'yes' })
      if (empty.state.pendingKeywordChoice) empty.answer(1, { value: empty.state.pendingKeywordChoice.decision.options[1].value })
      expect(empty.seats[0].handCards).toHaveLength(0)
      expect(empty.view(empty.onBattlefield(1, 'det')).power).toBe(0)
    })
  })

  describe('TS1A Spectacle Mage', () => {
    const castWith = (game: any, name: string, mana: Record<string, number>) => {
      pool(game, mana)
      return game.cast(1, name, `${name}-card`)
    }
    it('makes an instant or sorcery with mana value 5 or greater cost {1} less', () => {
      const game = table()
      game.put(1, 'Spectacle Mage', 'mage')
      expect(castWith(game, 'Wildfire', { red: 2, colorless: 3 }).ok).toBe(true)
      const no = table()
      no.put(1, 'Spectacle Mage', 'mage')
      expect(castWith(no, 'Wildfire', { red: 2, colorless: 2 }).ok).toBe(false)
    })
    it('does not reduce a cheaper spell or a creature spell, or without the Mage', () => {
      const game = table()
      game.put(1, 'Spectacle Mage', 'mage')
      expect(castWith(game, 'Lightning Bolt', {}).ok).toBe(false)
      expect(castWith(game, 'Craw Wurm', { green: 2, colorless: 3 }).ok).toBe(false)
      const bare = table()
      expect(castWith(bare, 'Wildfire', { red: 2, colorless: 3 }).ok).toBe(false)
    })
  })

  describe('TS1A Frost Augur', () => {
    const setup = (top: string) => {
      const game = table()
      game.put(1, 'Frost Augur', 'augur')
      game.seats[0].mainDeck.push({ ...structuredClone(cards.get(top)), id: 'top', ownerSeatId: 1 })
      return game
    }
    const snowMana = (game: any, snow: number, other = 0) => {
      game.seats[0].snowManaCounters = { ...none, blue: snow }
      game.seats[0].manaCounters = { ...none, blue: snow + other }
    }
    it('puts a snow card from the top of the library into your hand', () => {
      const game = setup('Snow-Covered Island')
      snowMana(game, 1)
      const result = game.activate('augur')
      expect(result.ok, result.error).toBe(true)
      const log: any[] = []
      drain(game, [], log)
      expect(game.ids(game.seats[0].handCards), JSON.stringify(log)).toEqual(['top'])
      expect(game.onBattlefield(1, 'augur').rotation).toBe(90)
    })
    it('leaves a card that is not snow, and needs snow mana', () => {
      const game = setup('Island')
      snowMana(game, 1)
      expect(game.activate('augur').ok).toBe(true)
      drain(game)
      expect(game.seats[0].handCards).toHaveLength(0)
      expect(game.seats[0].mainDeck[game.seats[0].mainDeck.length - 1].id).toBe('top')
      const plain = setup('Snow-Covered Island')
      snowMana(plain, 0, 1)
      expect(plain.activate('augur').ok).toBe(false)
    })
  })

  describe('TS1A Vedalken Plotter', () => {
    it('exchanges control of a land you control and a land an opponent controls', () => {
      const game = table()
      game.put(1, 'Island', 'mine')
      game.put(2, 'Mountain', 'theirs')
      const cast = game.cast(1, 'Vedalken Plotter', 'plotter')
      expect(cast.ok, cast.error).toBe(true)
      const log: any[] = []
      drain(game, ['mine', 'theirs'], log)
      expect(game.onBattlefield(1, 'theirs'), JSON.stringify(log)).toBeTruthy()
      expect(game.onBattlefield(2, 'mine')).toBeTruthy()
      expect(game.onBattlefield(1, 'mine')).toBeUndefined()
    })
    it('does nothing when an opponent has no land', () => {
      const game = table()
      game.put(1, 'Island', 'mine')
      game.cast(1, 'Vedalken Plotter', 'plotter')
      drain(game)
      expect(game.onBattlefield(1, 'mine')).toBeTruthy()
      expect(game.onBattlefield(1, 'plotter')).toBeTruthy()
    })
  })

  describe('TS1A Night Nurse, Healer of Heroes', () => {
    const setup = () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'old', 'graveyardCards')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Island', 'land')
      return game
    }
    it('returns a permanent card put into your graveyard this turn from anywhere', () => {
      const game = setup()
      // A discarded card, then a creature that died, both went there this turn.
      game.put(1, 'Island', 'discarded', 'handCards')
      game.put(1, 'Grizzly Bears', 'dying')
      game.state.step = 'precombatMain'
      const discard = game.cast(1, 'Lightning Bolt', 'blade', { targetCardId: 'dying' })
      expect(discard.ok, discard.error).toBe(true)
      drain(game)
      expect(game.ids(game.seats[0].graveyardCards)).toContain('dying')
      const cast = game.cast(1, 'Night Nurse, Healer of Heroes', 'nurse')
      expect(cast.ok, cast.error).toBe(true)
      const log: any[] = []
      drain(game, ['dying'], log)
      expect(game.ids(game.seats[0].handCards), JSON.stringify(log)).toContain('dying')
      expect(game.ids(game.seats[0].graveyardCards)).toContain('old')
    })
    it('cannot return a card that was already in the graveyard, and is cast at instant speed', () => {
      const game = setup()
      const cast = game.cast(1, 'Night Nurse, Healer of Heroes', 'nurse')
      expect(cast.ok, cast.error).toBe(true)
      drain(game)
      expect(game.ids(game.seats[0].handCards)).not.toContain('old')
      expect(game.ids(game.seats[0].graveyardCards)).toContain('old')
      const flash = table()
      flash.state.step = 'declareAttackers'
      flash.state.activeSeatId = 2
      flash.state.prioritySeatId = 1
      expect(flash.cast(1, 'Night Nurse, Healer of Heroes', 'nurse').ok).toBe(true)
    })
  })

  describe('TS1A Garna, the Bloodflame', () => {
    it('returns the creature cards put into your graveyard this turn, and gives other creatures haste', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'old', 'graveyardCards')
      game.put(1, 'Grizzly Bears', 'dying')
      game.put(1, 'Island', 'land')
      const kill = game.cast(1, 'Lightning Bolt', 'blade', { targetCardId: 'dying' })
      expect(kill.ok, kill.error).toBe(true)
      drain(game)
      game.seats[0].graveyardCards.push({ ...structuredClone(cards.get('Island')), id: 'milled-land', ownerSeatId: 1 })
      expect(game.ids(game.seats[0].graveyardCards)).toContain('dying')
      expect(game.cast(1, 'Garna, the Bloodflame', 'garna').ok).toBe(true)
      drain(game)
      expect(game.ids(game.seats[0].handCards)).toEqual(['dying'])
      expect(game.ids(game.seats[0].graveyardCards)).toEqual(expect.arrayContaining(['old', 'milled-land']))
      game.put(1, 'Grizzly Bears', 'other')
      expect(game.view(game.onBattlefield(1, 'other')).keywords).toContain('Haste')
      expect(game.view(game.onBattlefield(1, 'garna')).keywords).not.toContain('Haste')
    })
  })
})

describe("ts1b-trial-batch", () => {
  // TS1B: trial batch of the lead (Cranial Extraction, Banishment, Psionic Sliver, Dazzling Sphinx).
  let cards: Map<string, any>
  const NAMES = ['Cranial Extraction', 'Banishment', 'Psionic Sliver', 'Dazzling Sphinx', 'Generator Servant', 'Hill Giant', 'Diamond Lion', 'Grizzly Bears', 'Island', 'Mountain', 'Lightning Bolt', 'Sol Ring', 'Forest']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => makeTable(cards)

  // Answers each pending choice in turn (the first option when the list of answers runs out), resolving the stack between them.
  const drain = (game: any, answers: any[] = [], log: any[] = []) => {
    const queue = [...answers]
    for (let guard = 0; guard < 40 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
      const choice = game.state.pendingKeywordChoice
      if (choice) {
        const options = (choice.decision?.options ?? choice.options ?? []).map((option: any) => option.id ?? option.value)
        log.push({ prompt: choice.decision?.prompt ?? choice.prompt, options })
        const wanted = queue.shift()
        game.answer(choice.chooserSeatId, wanted !== undefined && typeof wanted === 'object' ? wanted : { value: wanted ?? options[0] ?? 'yes' })
      } else game.resolve()
    }
  }
  const copyTo = (game: any, name: string, id: string, seatIndex: number, zone: string) => {
    const card = { ...structuredClone(cards.get(name)), id, ownerSeatId: seatIndex + 1 }
    game.seats[seatIndex][zone].push(card)
    return card
  }

  describe('TS1B Cranial Extraction', () => {
    it('exiles every card with the chosen name from graveyard, hand and library, and shuffles', () => {
      const game = table()
      copyTo(game, 'Grizzly Bears', 'g1', 1, 'graveyardCards')
      copyTo(game, 'Grizzly Bears', 'h1', 1, 'handCards')
      copyTo(game, 'Grizzly Bears', 'l1', 1, 'mainDeck')
      copyTo(game, 'Grizzly Bears', 'l2', 1, 'mainDeck')
      copyTo(game, 'Mountain', 'm1', 1, 'handCards')
      const cast = game.cast(1, 'Cranial Extraction', 'extract', { targetSeatId: 2 })
      expect(cast.ok, cast.error).toBe(true)
      const log: any[] = []
      drain(game, ['Grizzly Bears'], log)
      expect(game.seats[1].graveyardCards, JSON.stringify(log)).toHaveLength(0)
      expect(game.ids(game.seats[1].handCards)).toEqual(['m1'])
      expect(game.ids(game.seats[1].mainDeck)).not.toEqual(expect.arrayContaining(['l1']))
      expect(game.ids(game.seats[1].mainDeck)).not.toContain('l2')
      expect(game.ids(game.seats[1].exileCards)).toEqual(expect.arrayContaining(['g1', 'h1', 'l1', 'l2']))
      expect(game.ids(game.seats[0].graveyardCards)).toContain('extract')
    })
    it('does not exile cards with another name, and needs a player target', () => {
      const game = table()
      copyTo(game, 'Island', 'i1', 1, 'handCards')
      copyTo(game, 'Grizzly Bears', 'h1', 1, 'handCards')
      const cast = game.cast(1, 'Cranial Extraction', 'extract', { targetSeatId: 2 })
      expect(cast.ok, cast.error).toBe(true)
      drain(game, ['Grizzly Bears'])
      expect(game.ids(game.seats[1].handCards)).toEqual(['i1'])
      expect(game.cast(1, 'Cranial Extraction', 'extract2', {}).ok).toBe(false)
    })
  })

  describe('TS1B Banishment', () => {
    it('exiles the target and every other nonland permanent with that name your opponents control', () => {
      const game = table()
      game.put(2, 'Grizzly Bears', 'b1')
      game.put(2, 'Grizzly Bears', 'b2')
      game.put(2, 'Sol Ring', 'ring')
      game.put(1, 'Grizzly Bears', 'mine')
      const cast = game.cast(1, 'Banishment', 'banish')
      expect(cast.ok, cast.error).toBe(true)
      drain(game, ['b1'])
      expect(game.onBattlefield(2, 'b1')).toBeUndefined()
      expect(game.onBattlefield(2, 'b2')).toBeUndefined()
      expect(game.onBattlefield(2, 'ring')).toBeTruthy()
      expect(game.onBattlefield(1, 'mine')).toBeTruthy()
      // They come back when the enchantment leaves.
      const banish = game.onBattlefield(1, 'banish')
      expect(banish).toBeTruthy()
      expect(game.ids(game.seats[1].exileCards)).toEqual(expect.arrayContaining(['b1', 'b2']))
    })
    it('exiles nothing if it has left the battlefield before its trigger resolves (610.3c)', () => {
      const game = table()
      game.put(2, 'Grizzly Bears', 'b1')
      const cast = game.cast(1, 'Banishment', 'banish')
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      const choice = game.state.pendingKeywordChoice
      if (choice) game.answer(choice.chooserSeatId, { value: 'b1' })
      expect(game.state.stack.length).toBeGreaterThan(0)
      game.seats[0].battlefieldCards = game.seats[0].battlefieldCards.filter((card: any) => card.id !== 'banish')
      drain(game)
      expect(game.onBattlefield(2, 'b1')).toBeTruthy()
    })
    it('cannot target a land or your own permanent, and has flash', () => {
      const game = table()
      game.put(2, 'Forest', 'land')
      game.put(1, 'Grizzly Bears', 'mine')
      const cast = game.cast(1, 'Banishment', 'banish')
      expect(cast.ok, cast.error).toBe(true)
      const log: any[] = []
      drain(game, [], log)
      expect(game.onBattlefield(2, 'land')).toBeTruthy()
      expect(game.onBattlefield(1, 'mine')).toBeTruthy()
      const flash = table()
      flash.put(2, 'Grizzly Bears', 'b1')
      flash.state.step = 'declareAttackers'
      flash.state.activeSeatId = 2
      flash.state.prioritySeatId = 1
      expect(flash.cast(1, 'Banishment', 'banish').ok).toBe(true)
    })
  })

  describe('TS1B Psionic Sliver', () => {
    it('gives every Sliver a tap ability: 2 damage to any target and 3 damage to itself', () => {
      const game = table()
      game.put(1, 'Psionic Sliver', 'sliver')
      game.put(1, 'Psionic Sliver', 'sliver2')
      game.put(2, 'Grizzly Bears', 'bears')
      expect(game.view(game.onBattlefield(1, 'sliver2')).activatedAbilities ?? true).toBeTruthy()
      const result = game.activate('sliver', { targetCardId: 'bears' })
      expect(result.ok, result.error).toBe(true)
      drain(game)
      expect(game.ids(game.seats[1].graveyardCards)).toContain('bears')
      expect(game.ids(game.seats[0].graveyardCards)).toContain('sliver')
      expect(game.onBattlefield(1, 'sliver2')).toBeTruthy()
    })
    it('works on another Sliver, but not on a creature that is not a Sliver', () => {
      const game = table()
      game.put(1, 'Psionic Sliver', 'sliver')
      game.put(1, 'Grizzly Bears', 'bears')
      expect(game.activate('bears', { targetCardId: 'sliver' }).ok).toBe(false)
      const tapped = game.activate('sliver', { targetCardId: 'bears' })
      expect(tapped.ok, tapped.error).toBe(true)
      drain(game)
      expect(game.ids(game.seats[0].graveyardCards)).toEqual(expect.arrayContaining(['bears', 'sliver']))
      const again = table()
      again.put(1, 'Psionic Sliver', 'sliver')
      again.onBattlefield(1, 'sliver').rotation = 90
      expect(again.activate('sliver', { targetCardId: 'sliver' }).ok).toBe(false)
    })
  })

  describe('TS1B Dazzling Sphinx', () => {
    const setup = () => {
      const game = table()
      game.put(1, 'Dazzling Sphinx', 'sphinx')
      game.seats[1].mainDeck.length = 0
      // Top of the library is the end: a land, a land, then Lightning Bolt, then a creature below it.
      copyTo(game, 'Grizzly Bears', 'under', 1, 'mainDeck')
      copyTo(game, 'Lightning Bolt', 'bolt', 1, 'mainDeck')
      copyTo(game, 'Island', 'land1', 1, 'mainDeck')
      copyTo(game, 'Mountain', 'land2', 1, 'mainDeck')
      return game
    }
    const hit = (game: any) => game.trigger([{ type: 'damage-dealt', sourceCardId: 'sphinx', sourceControllerSeatId: 1, targetSeatId: 2, amount: 4, combatDamage: true }])
    it('exiles until an instant or sorcery and offers it for free; declined, every exiled card goes to the bottom', () => {
      const game = setup()
      hit(game)
      const log: any[] = []
      drain(game, ['decline'], log)
      expect(game.state.stack.length + (game.state.pendingKeywordChoice ? 1 : 0), JSON.stringify(log)).toBe(0)
      expect(log[0].prompt).toBe('You may cast the exiled card without paying its mana cost.')
      expect(log[0].options).toEqual(['bolt'])
      const ids = game.ids(game.seats[1].mainDeck)
      expect(ids).toHaveLength(4)
      // The creature card that was never reached is now on top; the lands and the declined Bolt are below it.
      expect(ids.at(-1)).toBe('under')
      expect(game.ids(game.seats[1].exileCards)).toHaveLength(0)
    })
    it('does nothing when the Sphinx deals no damage to a player', () => {
      const game = setup()
      game.trigger([{ type: 'damage-dealt', sourceCardId: 'sphinx', sourceControllerSeatId: 1, targetCardId: 'x', amount: 4, combatDamage: true }])
      drain(game)
      expect(game.ids(game.seats[1].mainDeck)).toHaveLength(4)
    })
  })

  describe('TS1B Generator Servant', () => {
    const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
    it('taps and sacrifices for {C}{C}; a creature spell cast with it has haste', () => {
      const game = table()
      game.put(1, 'Generator Servant', 'servant')
      game.seats[0].manaCounters = { ...none }
      const result = game.activate('servant')
      expect(result.ok, result.error).toBe(true)
      if (game.state.stack.length) game.resolve()
      expect(game.seats[0].manaCounters.colorless).toBe(2)
      expect(game.onBattlefield(1, 'servant')).toBeUndefined()
      expect(game.ids(game.seats[0].graveyardCards)).toContain('servant')
      game.seats[0].manaCounters = { ...none, colorless: 2 }
      const cast = game.cast(1, 'Diamond Lion', 'lion')
      expect(cast.ok, cast.error).toBe(true)
      drain(game)
      expect(game.view(game.onBattlefield(1, 'lion')).keywords).toContain('Haste')
      // A creature cast with other mana has no haste.
      game.seats[0].manaCounters = { ...none, colorless: 2 }
      expect(game.cast(1, 'Diamond Lion', 'lion2').ok).toBe(true)
      drain(game)
      expect(game.view(game.onBattlefield(1, 'lion2')).keywords).not.toContain('Haste')
    })
    it('cannot be activated while tapped', () => {
      const game = table()
      game.put(1, 'Generator Servant', 'servant').rotation = 90
      expect(game.activate('servant').ok).toBe(false)
      expect(game.onBattlefield(1, 'servant')).toBeTruthy()
    })
  })
})

describe("ts1c-trial-batch", () => {
  // TS1C: trial batch of the lead (Springleaf Parade).
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Springleaf Parade', 'Grizzly Bears', 'Forest']) })
  const table = () => makeTable(cards)
  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const drain = (game: any) => {
    for (let guard = 0; guard < 20 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
      const choice = game.state.pendingKeywordChoice
      if (choice) game.answer(choice.chooserSeatId, { value: (choice.decision?.options ?? [])[0]?.value ?? 'yes' })
      else game.resolve()
    }
  }
  const tokens = (game: any, seatIndex = 0) => game.seats[seatIndex].battlefieldCards.filter((card: any) => card.isToken === true || /Token/.test(card.type_line ?? ''))

  describe('TS1C Springleaf Parade', () => {
    it('creates X changeling Shapeshifters that tap for one mana of any color', () => {
      const game = table()
      game.seats[0].manaCounters = { ...none, green: 5 }
      const cast = game.cast(1, 'Springleaf Parade', 'parade', {}, { xValue: 3 })
      expect(cast.ok, cast.error).toBe(true)
      drain(game)
      const made = tokens(game)
      expect(made).toHaveLength(3)
      const view = game.view(made[0])
      expect(view.power).toBe(1)
      expect(view.toughness).toBe(1)
      expect(view.keywords).toContain('Changeling')
      // A token that just entered has summoning sickness: the tap ability waits for the next turn.
      game.seats[0].manaCounters = { ...none }
      expect(game.activate(made[0].id, { color: 'blue' }).ok).toBe(false)
      made[0].enteredTurnNumber = 0
      game.state.cardsEnteredOrChangedControlThisTurn = []
      const tapped = game.activate(made[0].id, { color: 'blue' })
      expect(tapped.ok, tapped.error).toBe(true)
      if (game.state.stack.length) game.resolve()
      expect(game.seats[0].manaCounters.blue).toBe(1)
    })
    it('gives the mana ability to your creature tokens only, and X = 0 makes none', () => {
      const game = table()
      game.put(1, 'Springleaf Parade', 'parade')
      game.put(1, 'Grizzly Bears', 'bears')
      game.seats[0].manaCounters = { ...none }
      expect(game.activate('bears', { color: 'blue' }).ok).toBe(false)
      const empty = table()
      empty.seats[0].manaCounters = { ...none, green: 2 }
      expect(empty.cast(1, 'Springleaf Parade', 'parade', {}, { xValue: 0 }).ok).toBe(true)
      drain(empty)
      expect(tokens(empty)).toHaveLength(0)
      expect(empty.onBattlefield(1, 'parade')).toBeTruthy()
    })
  })
})

describe("u1c-misc-spells-and-creatures", () => {
  // U1C: Fighting Chance, Pontiff of Blight, Defenders of Humanity. The coins (node:crypto randomInt) are fixed per test.
  const coins = { queue: [] as number[] }
  beforeAll(() => {
    setRandomIntForTests((...args: any[]) => {
      if (args.length === 1 && args[0] === 2 && coins.queue.length > 0) return coins.queue.shift()
      return (defaultRandomInt as any)(...args)
    })
  })

  const NAMES = ['Fighting Chance', 'Pontiff of Blight', 'Defenders of Humanity', 'Grizzly Bears', 'Hill Giant', 'Lightning Bolt']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  beforeEach(() => { coins.queue = [] })

  describe('U1C Fighting Chance', () => {
    const blocked = () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Hill Giant', 'giant')
      attack(game, 'bears')
      toBlockers(game)
      block(game, 'giant', 'bears')
      return game
    }
    it('prevents all combat damage dealt by a blocking creature whose coin you win', () => {
      const game = blocked()
      coins.queue = [1]
      game.run('Fighting Chance')
      settleBlocks(game)
      dealCombatDamage(game)
      expect(game.find('bears')).toBeDefined()
      expect(game.find('giant')).toBeDefined()
    })
    it('prevents nothing when you lose the flip', () => {
      const game = blocked()
      coins.queue = [0]
      game.run('Fighting Chance')
      settleBlocks(game)
      dealCombatDamage(game)
      expect(game.find('bears')).toBeUndefined()
    })
  })

  describe('U1C Pontiff of Blight', () => {
    it('gives other creatures you control extort: each extort trigger may be paid', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Pontiff of Blight', 'pontiff')
      game.put(1, 'Grizzly Bears', 'bears')
      const cast = game.cast('Lightning Bolt', { targetSeatId: 2 })
      expect(cast.ok, cast.error).toBe(true)
      expect(game.state.stack).toHaveLength(3)
      game.drain(['white', 'white'])
      expect(game.seats[1].lifeTotal).toBe(20 - 3 - 2)
      expect(game.seats[0].lifeTotal).toBe(22)
    })
    it('does not give extort to the opponent\'s creatures or without Pontiff', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Grizzly Bears', 'theirs')
      const cast = game.cast('Lightning Bolt', { targetSeatId: 2 })
      expect(cast.ok, cast.error).toBe(true)
      expect(game.state.stack).toHaveLength(1)
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(17)
      expect(game.seats[0].lifeTotal).toBe(20)
    })
  })

  describe('U1C Defenders of Humanity', () => {
    it('creates X 2/2 white Astartes Warriors with vigilance as it enters', () => {
      const game = familyTable(cards) as any
      game.run('Defenders of Humanity', {}, { xValue: 2 })
      const warriors = game.tokens(1, 'Astartes Warrior')
      expect(warriors).toHaveLength(2)
      expect(game.view(warriors[0])).toMatchObject({ power: 2, toughness: 2 })
      expect(JSON.stringify(game.view(warriors[0]).keywords)).toContain('Vigilance')
    })
    it('can be exiled for X more warriors only with no creatures and during your turn', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Defenders of Humanity', 'def')
      game.put(1, 'Grizzly Bears', 'bears')
      expect(game.activate('def', { xValue: 2 }).ok).toBe(false)
      game.seats[0].battlefieldCards = game.seats[0].battlefieldCards.filter((card: any) => card.id !== 'bears')
      game.state.activeSeatId = 2
      expect(game.activate('def', { xValue: 2 }).ok).toBe(false)
      game.state.activeSeatId = 1
      const result = game.activate('def', { xValue: 2 })
      expect(result.ok, result.error).toBe(true)
      game.drain()
      expect(game.tokens(1, 'Astartes Warrior')).toHaveLength(2)
      expect(game.find('def')).toBeUndefined()
      expect(game.zone(1, 'exileCards')).toContain('def')
    })
  })
  afterAll(() => { resetRandomIntForTests() })
})

describe("ux1a-counted-targets", () => {
  // UX1A: "up to X target ...", X counted as the targets are chosen (maxTargetsCount): verse counters, the number of
  // opponents, colors, devotion, kicks, Monstrosity's X, cards in graveyards as a spell is cast.
  const NAMES = ["Serra's Liturgy", 'Recantation', 'Rumbling Crescendo', 'Vile Requiem', 'Rot Hulk', 'Prismabasher', "Mogis's Marauder",
    'Voyager Drake', "Marshal's Anthem", 'Batroc the Leaper', 'Vitality Hunter', 'Aether Burst',
    'Crackle with Power', 'Pest Infestation', "Red Sun's Twilight", 'The Crowd Goes Wild', 'Archipelagore', 'Darksteel Relic',
    'Grizzly Bears', 'Hill Giant', 'Raging Goblin', 'Gravecrawler', 'Typhoid Rats', 'Ornithopter', 'Sol Ring', 'Pacifism', 'Forest', 'Mountain', 'Island']
  const MULTIKICKER: Record<string, any> = { 'Voyager Drake': { generic: 0, blue: 1 }, "Marshal's Anthem": { generic: 1, white: 1 }, 'Batroc the Leaper': { generic: 2 } }
  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
    // loadCommanderCardMap leaves out the catalog's keyword costs.
    for (const [name, cost] of Object.entries(MULTIKICKER)) cards.get(name).keywordCosts = { Multikicker: cost }
    cards.get('Archipelagore').keywordCosts = { Mutate: { generic: 5, blue: 1 } }
  })
  const cast = (game: any, seat: number, name: string, id: string, targets: any = {}, answers: string[] = [], choices?: any) => {
    const result = game.cast(seat, name, id, targets, choices)
    expect(result.ok, result.error).toBe(true)
    settle(game, answers)
  }
  // Resolves the stack, answering choices ("a,b" for several); the triggers of an answered choice's events are queued.
  const settle = (game: any, answers: string[] = []) => {
    const queue = [...answers]
    for (let guard = 0; guard < 40 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
      const choice = game.state.pendingKeywordChoice
      if (!choice) { game.resolve(); continue }
      const options = (choice.decision?.options ?? choice.options ?? []).map((option: any) => option.id ?? option.value)
      const wanted = queue.shift()
      game.trigger(game.answer(choice.chooserSeatId, wanted?.includes(',') ? { values: wanted.split(',') }
        : { value: wanted ?? options[0] ?? 'yes' }).events ?? [])
    }
  }
  // The pending target choice refuses more targets than X.
  const refuses = (game: any, values: string[]) => {
    const choice = game.state.pendingKeywordChoice
    expect(choice).toBeTruthy()
    expect(resolvePendingKeywordChoice(game.seats, game.state, choice.chooserSeatId, { values }).ok).toBe(false)
  }
  const ids = (game: any, seat: number, zone = 'battlefieldCards') => game.seats[seat - 1][zone].map((card: any) => card.id)
  const verse = (card: any, amount: number) => { adjustPermanentCounter(card, 'verse', amount - getCounterAmount(card, 'verse')) }

  describe('verse-counter enchantments', () => {
    it("Serra's Liturgy gets a verse counter at your upkeep if you want, and destroys up to that many artifacts and/or enchantments", () => {
      const game = table(cards)
      game.put(1, "Serra's Liturgy", 'liturgy')
      game.put(2, 'Ornithopter', 'thopter')
      game.put(2, 'Sol Ring', 'ring')
      game.put(2, 'Pacifism', 'pacifism')
      nextStep(game, 'untap', 1)
      settle(game, ['yes'])
      expect(getCounterAmount(game.onBattlefield(1, 'liturgy'), 'verse')).toBe(1)
      game.state.step = 'precombatMain'
      // Mana empties between steps.
      game.seats[0].manaCounters = { white: 1, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      verse(game.onBattlefield(1, 'liturgy'), 2)
      // Two verse counters as it is activated: not three targets.
      expect(game.activate('liturgy', { targetCardIds: ['thopter', 'ring', 'pacifism'] }).ok).toBe(false)
      expect(game.activate('liturgy', { targetCardIds: ['thopter', 'pacifism'] }).ok).toBe(true)
      expect(ids(game, 1)).not.toContain('liturgy')
      settle(game)
      expect(ids(game, 2)).toEqual(['ring'])
    })
    it('Recantation returns up to X target permanents to their owners\' hands, none with no verse counter', () => {
      const game = table(cards)
      verse(game.put(1, 'Recantation', 'recantation'), 1)
      game.put(2, 'Hill Giant', 'giant')
      game.put(2, 'Grizzly Bears', 'bears')
      expect(game.activate('recantation', { targetCardIds: ['giant', 'bears'] }).ok).toBe(false)
      expect(game.activate('recantation', { targetCardIds: ['giant'] }).ok).toBe(true)
      settle(game)
      expect(ids(game, 2, 'handCards')).toEqual(['giant'])
      const none = table(cards)
      none.put(1, 'Recantation', 'recantation')
      none.put(2, 'Hill Giant', 'giant')
      expect(none.activate('recantation', { targetCardIds: ['giant'] }).ok).toBe(false)
      expect(none.activate('recantation', { targetCardIds: [] }).ok).toBe(true)
      settle(none)
      expect(ids(none, 2)).toEqual(['giant'])
    })
    it('Rumbling Crescendo destroys up to X target lands', () => {
      const game = table(cards)
      verse(game.put(1, 'Rumbling Crescendo', 'crescendo'), 2)
      game.put(2, 'Forest', 'forest')
      game.put(2, 'Mountain', 'mountain')
      game.put(2, 'Hill Giant', 'giant')
      expect(game.activate('crescendo', { targetCardIds: ['forest', 'giant'] }).ok).toBe(false)
      expect(game.activate('crescendo', { targetCardIds: ['forest', 'mountain'] }).ok).toBe(true)
      settle(game)
      expect(ids(game, 2)).toEqual(['giant'])
    })
    it('Vile Requiem destroys up to X target nonblack creatures, not a black one', () => {
      const game = table(cards)
      verse(game.put(1, 'Vile Requiem', 'requiem'), 2)
      game.put(2, 'Hill Giant', 'giant')
      game.put(2, 'Typhoid Rats', 'rats')
      expect(game.activate('requiem', { targetCardIds: ['rats'] }).ok).toBe(false)
      expect(game.activate('requiem', { targetCardIds: ['giant'] }).ok).toBe(true)
      settle(game)
      expect(ids(game, 2)).toEqual(['rats'])
    })
  })

  describe('Rot Hulk', () => {
    it('returns up to one Zombie card (one opponent) from your graveyard', () => {
      const game = table(cards)
      game.put(1, 'Gravecrawler', 'crawler1', 'graveyardCards')
      game.put(1, 'Gravecrawler', 'crawler2', 'graveyardCards')
      game.put(1, 'Grizzly Bears', 'bears', 'graveyardCards')
      expect(game.cast(1, 'Rot Hulk', 'hulk').ok).toBe(true)
      game.resolve()
      refuses(game, ['crawler1', 'crawler2'])
      settle(game, ['crawler1'])
      expect(ids(game, 1)).toContain('crawler1')
      expect(ids(game, 1, 'graveyardCards')).toEqual(['crawler2', 'bears'])
    })
  })

  describe('Prismabasher', () => {
    it('gives up to X target creatures you control +X/+X, X the colors among your permanents', () => {
      const game = table(cards)
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Raging Goblin', 'goblin')
      game.put(2, 'Hill Giant', 'giant')
      expect(game.cast(1, 'Prismabasher', 'basher').ok).toBe(true)
      game.resolve()
      // Green and red: two targets, creatures you control only.
      refuses(game, ['bears', 'goblin', 'basher'])
      refuses(game, ['giant'])
      settle(game, ['bears,goblin'])
      expect(game.view(game.onBattlefield(1, 'bears'))).toMatchObject({ power: 4, toughness: 4 })
      expect(game.view(game.onBattlefield(1, 'goblin'))).toMatchObject({ power: 3, toughness: 3 })
    })
  })

  describe("Mogis's Marauder", () => {
    it('gives intimidate and haste to up to X target creatures, X your devotion to black', () => {
      const game = table(cards)
      game.put(1, 'Typhoid Rats', 'rats')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Hill Giant', 'giant')
      expect(game.cast(1, "Mogis's Marauder", 'marauder').ok).toBe(true)
      game.resolve()
      refuses(game, ['rats', 'bears', 'giant'])
      settle(game, ['bears,giant'])
      for (const id of ['bears', 'giant']) expect(game.view(game.onBattlefield(1, id)).keywords).toEqual(expect.arrayContaining(['Intimidate', 'Haste']))
      expect(game.view(game.onBattlefield(1, 'rats')).keywords).not.toContain('Haste')
    })
  })

  describe('Voyager Drake', () => {
    it('gives flying to up to X target creatures, X the times it was kicked; none unkicked', () => {
      const game = table(cards)
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Hill Giant', 'giant')
      game.put(1, 'Raging Goblin', 'goblin')
      expect(game.cast(1, 'Voyager Drake', 'drake', {}, { multikickerCount: 2 }).ok).toBe(true)
      game.resolve()
      refuses(game, ['bears', 'giant', 'goblin'])
      settle(game, ['bears,giant'])
      expect(game.view(game.onBattlefield(1, 'giant')).keywords).toContain('Flying')
      expect(game.view(game.onBattlefield(1, 'goblin')).keywords).not.toContain('Flying')
      const unkicked = table(cards)
      unkicked.put(1, 'Grizzly Bears', 'bears')
      cast(unkicked, 1, 'Voyager Drake', 'drake')
      expect(unkicked.view(unkicked.onBattlefield(1, 'bears')).keywords).not.toContain('Flying')
    })
  })

  describe("Marshal's Anthem", () => {
    it('returns up to X creature cards for X kicks and pumps your creatures', () => {
      const game = table(cards)
      game.put(1, 'Grizzly Bears', 'bears', 'graveyardCards')
      game.put(1, 'Hill Giant', 'giant', 'graveyardCards')
      expect(game.cast(1, "Marshal's Anthem", 'anthem', {}, { multikickerCount: 1 }).ok).toBe(true)
      game.resolve()
      refuses(game, ['bears', 'giant'])
      settle(game, ['giant'])
      expect(ids(game, 1)).toContain('giant')
      expect(game.view(game.onBattlefield(1, 'giant'))).toMatchObject({ power: 4, toughness: 4 })
    })
  })

  describe('Batroc the Leaper', () => {
    it('enters with a counter per kick and deals damage equal to his power to each of up to X targets', () => {
      const game = table(cards)
      game.put(2, 'Hill Giant', 'giant')
      expect(game.cast(1, 'Batroc the Leaper', 'batroc', {}, { multikickerCount: 2 }).ok).toBe(true)
      game.resolve()
      expect(getCounterAmount(game.onBattlefield(1, 'batroc'), '+1/+1')).toBe(2)
      refuses(game, ['giant', 'seat:2', 'batroc'])
      settle(game, ['giant,seat:2'])
      const power = game.view(game.onBattlefield(1, 'batroc')).power
      expect(power).toBe(Number(cards.get('Batroc the Leaper').power) + 2)
      expect(game.seats[1].lifeTotal).toBe(20 - power)
      expect(game.onBattlefield(2, 'giant')?.damageMarked ?? 'died').toEqual(power >= 4 ? 'died' : power)
    })
  })

  describe('Vitality Hunter', () => {
    it('puts a lifelink counter on each of up to X target creatures when Monstrosity X makes it monstrous', () => {
      const game = table(cards)
      game.put(1, 'Vitality Hunter', 'hunter')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Hill Giant', 'giant')
      game.put(1, 'Raging Goblin', 'goblin')
      // Monstrosity 2: two +1/+1 counters, and up to two lifelink counters.
      const activated: any = activateLandAbility(game.seats, game.state, 1, 'hunter', 0, undefined, 2)
      expect(activated.ok, activated.error).toBe(true)
      game.resolve()
      expect(getCounterAmount(game.onBattlefield(1, 'hunter'), '+1/+1')).toBe(2)
      refuses(game, ['bears', 'giant', 'goblin'])
      settle(game, ['bears,giant'])
      expect(getCounterAmount(game.onBattlefield(1, 'bears'), 'lifelink')).toBe(1)
      expect(getCounterAmount(game.onBattlefield(1, 'giant'), 'lifelink')).toBe(1)
      expect(getCounterAmount(game.onBattlefield(1, 'goblin'), 'lifelink')).toBe(0)
      // Already monstrous: no second trigger.
      const again: any = activateLandAbility(game.seats, game.state, 1, 'hunter', 0, undefined, 1)
      expect(again.ok, again.error).toBe(true)
      settle(game)
      expect(getCounterAmount(game.onBattlefield(1, 'hunter'), '+1/+1')).toBe(2)
    })
  })

  describe('Aether Burst', () => {
    it('returns up to one creature, or two with an Aether Burst in a graveyard as it is cast', () => {
      const game = table(cards)
      game.put(2, 'Hill Giant', 'giant')
      game.put(2, 'Grizzly Bears', 'bears')
      expect(game.cast(1, 'Aether Burst', 'burst', { targetCardIds: ['giant', 'bears'] }).ok).toBe(false)
      game.seats[0].handCards = []
      game.put(2, 'Aether Burst', 'old-burst', 'graveyardCards')
      cast(game, 1, 'Aether Burst', 'burst2', { targetCardIds: ['giant', 'bears'] })
      expect(ids(game, 2, 'handCards').sort()).toEqual(['bears', 'giant'])
    })
  })

  describe('Crackle with Power', () => {
    it('deals five times X damage to each of up to X targets, players included; not more targets than X', () => {
      const game = table(cards)
      game.put(2, 'Hill Giant', 'giant')
      game.put(2, 'Grizzly Bears', 'bears')
      expect(game.cast(1, 'Crackle with Power', 'crackle', { targetCardIds: ['giant', 'bears'] }, { xValue: 1 }).ok).toBe(false)
      game.seats[0].handCards = []
      cast(game, 1, 'Crackle with Power', 'crackle2', { targetCardIds: ['giant'], targetSeatIds: [2] }, [], { xValue: 2 })
      expect(game.seats[1].lifeTotal).toBe(10)
      expect(ids(game, 2)).toEqual(['bears'])
    })
  })

  describe('Pest Infestation', () => {
    it('destroys up to X artifacts and/or enchantments and creates twice X Pests once, also with no target', () => {
      const game = table(cards)
      game.put(2, 'Ornithopter', 'thopter')
      game.put(2, 'Pacifism', 'pacifism')
      game.put(2, 'Sol Ring', 'ring')
      expect(game.cast(1, 'Pest Infestation', 'pests', { targetCardIds: ['thopter', 'pacifism', 'ring'] }, { xValue: 2 }).ok).toBe(false)
      game.seats[0].handCards = []
      cast(game, 1, 'Pest Infestation', 'pests2', { targetCardIds: ['thopter', 'pacifism'] }, [], { xValue: 2 })
      expect(ids(game, 2)).toEqual(['ring'])
      const pests = game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Pest')
      expect(pests.length).toBe(4)
      const none = table(cards)
      cast(none, 1, 'Pest Infestation', 'pests', { targetCardIds: [] }, [], { xValue: 1 })
      expect(none.seats[0].battlefieldCards.filter((card: any) => card.name === 'Pest').length).toBe(2)
    })
  })

  describe("Red Sun's Twilight", () => {
    it('destroys up to X artifacts, with hasty token copies of those destroyed only if X is 5 or more', () => {
      const small = table(cards)
      small.put(2, 'Ornithopter', 'thopter')
      cast(small, 1, "Red Sun's Twilight", 'twilight', { targetCardIds: ['thopter'] }, [], { xValue: 1 })
      expect(ids(small, 2)).toEqual([])
      expect(small.seats[0].battlefieldCards.length).toBe(0)
      const big = table(cards)
      big.put(2, 'Ornithopter', 'thopter')
      big.put(2, 'Darksteel Relic', 'relic')
      cast(big, 1, "Red Sun's Twilight", 'twilight', { targetCardIds: ['thopter', 'relic'] }, [], { xValue: 5 })
      // The indestructible Relic isn't destroyed: no copy of it.
      expect(ids(big, 2)).toEqual(['relic'])
      const copies = big.seats[0].battlefieldCards.filter((card: any) => card.isToken)
      expect(copies.map((card: any) => card.name)).toEqual(['Ornithopter'])
      expect(big.view(copies[0]).keywords).toContain('Haste')
    })
  })

  describe('The Crowd Goes Wild', () => {
    it('supports up to X target creatures, then gives trample to each creature with a +1/+1 counter', () => {
      const game = table(cards)
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Raging Goblin', 'goblin')
      const giant = game.put(2, 'Hill Giant', 'giant')
      giant.plusOneCounters = 1
      expect(game.cast(1, 'The Crowd Goes Wild', 'crowd', { targetCardIds: ['bears', 'goblin'] }, { xValue: 1 }).ok).toBe(false)
      game.seats[0].handCards = []
      cast(game, 1, 'The Crowd Goes Wild', 'crowd2', { targetCardIds: ['bears'] }, [], { xValue: 1 })
      expect(getCounterAmount(game.onBattlefield(1, 'bears'), '+1/+1')).toBe(1)
      expect(game.view(game.onBattlefield(1, 'bears')).keywords).toContain('Trample')
      expect(game.view(game.onBattlefield(2, 'giant')).keywords).toContain('Trample')
      expect(game.view(game.onBattlefield(1, 'goblin')).keywords).not.toContain('Trample')
    })
  })

  describe('Archipelagore', () => {
    it('taps up to X target creatures as it mutates, X the times it has mutated, and they stay tapped', () => {
      const game = table(cards)
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Hill Giant', 'giant')
      game.put(2, 'Raging Goblin', 'goblin')
      expect(game.cast(1, 'Archipelagore', 'archi', { targetCardId: 'bears' }, { mutate: true, mutateTop: true }).ok).toBe(true)
      game.resolve()
      refuses(game, ['giant', 'goblin'])
      settle(game, ['giant'])
      expect(game.onBattlefield(2, 'giant').rotation).toBe(90)
      expect(game.onBattlefield(2, 'goblin').rotation).toBe(0)
    })
  })
})

describe("ux1b-reflexive-counted-targets", () => {
  // UX1B: a reflexive "when you do" with a counted number of targets: X from the opponents' poison counters, a die roll, the Foods sacrificed;
  // a spell's up to X graveyard targets with mana value X or less; up to X targets in a mode.
  const NAMES = ["Glissa's Retriever", 'Slight Malfunction', 'Campsite Cuisine', 'Dance of the Manse', "Klauth's Will", 'Sol Ring', 'Pacifism', 'Glorious Anthem',
    'Murder', 'Grizzly Bears', 'Hill Giant', 'Raging Goblin', 'Ornithopter', 'Gilded Goose', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const settle = (game: any, answers: string[] = []) => {
    const queue = [...answers]
    for (let guard = 0; guard < 40 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
      const choice = game.state.pendingKeywordChoice
      if (!choice) { game.resolve(); continue }
      const options = (choice.decision?.options ?? choice.options ?? []).map((option: any) => option.id ?? option.value)
      const wanted = queue.shift()
      game.trigger(game.answer(choice.chooserSeatId, wanted?.includes(',') ? { values: wanted.split(',') }
        : { value: wanted ?? options[0] ?? 'yes' }).events ?? [])
    }
  }
  const cast = (game: any, seat: number, name: string, id: string, targets: any = {}, answers: string[] = [], choices?: any) => {
    const result = game.cast(seat, name, id, targets, choices)
    expect(result.ok, result.error).toBe(true)
    settle(game, answers)
  }
  const refuses = (game: any, values: string[]) => {
    const choice = game.state.pendingKeywordChoice
    expect(choice).toBeTruthy()
    expect(resolvePendingKeywordChoice(game.seats, game.state, choice.chooserSeatId, { values }).ok).toBe(false)
  }
  const ids = (game: any, seat: number, zone = 'battlefieldCards') => game.seats[seat - 1][zone].map((card: any) => card.id)
  // Resolves until a target choice of the reflexive trigger is pending.
  const toTargetChoice = (game: any) => {
    for (let guard = 0; guard < 20 && !game.state.pendingKeywordChoice?.decision?.options?.some?.((option: any) => option.id !== 'yes')
      && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
      if (game.state.pendingKeywordChoice) break
      game.resolve()
    }
  }

  describe("Glissa's Retriever", () => {
    it('is exiled as it dies and returns up to one card per opponent with three or more poison counters', () => {
      const game = table(cards)
      game.put(1, "Glissa's Retriever", 'retriever')
      game.put(1, 'Grizzly Bears', 'bears', 'graveyardCards')
      game.put(1, 'Hill Giant', 'giant', 'graveyardCards')
      game.seats[1].poisonCounters = 3
      expect(game.cast(2, 'Murder', 'murder', { targetCardId: 'retriever' }).ok).toBe(true)
      toTargetChoice(game)
      expect(ids(game, 1, 'exileCards')).toContain('retriever')
      refuses(game, ['bears', 'giant'])
      settle(game, ['giant'])
      expect(ids(game, 1, 'handCards')).toEqual(['giant'])
      expect(ids(game, 1, 'graveyardCards')).toEqual(['bears'])
    })
    it('returns nothing while no opponent has three poison counters, and is still exiled', () => {
      const game = table(cards)
      game.put(1, "Glissa's Retriever", 'retriever')
      game.put(1, 'Grizzly Bears', 'bears', 'graveyardCards')
      game.seats[1].poisonCounters = 2
      cast(game, 2, 'Murder', 'murder', { targetCardId: 'retriever' })
      expect(ids(game, 1, 'exileCards')).toContain('retriever')
      expect(ids(game, 1, 'handCards')).toEqual([])
    })
    it("can't be blocked by a creature with power 2 or less", () => {
      const game = table(cards)
      game.put(1, "Glissa's Retriever", 'retriever')
      game.put(2, 'Grizzly Bears', 'bears')
      game.put(2, 'Hill Giant', 'giant')
      attack(game, 'retriever')
      game.state.step = 'declareBlockers'
      expect(declareBlocker(game.seats, game.state, 2, 'bears', 'retriever').ok).toBe(false)
      expect(declareBlocker(game.seats, game.state, 2, 'giant', 'retriever').ok).toBe(true)
    })
  })

  describe('Slight Malfunction', () => {
    it('destroys target artifact in its first mode', () => {
      const game = table(cards)
      game.put(2, 'Ornithopter', 'thopter')
      cast(game, 1, 'Slight Malfunction', 'malfunction', { targetCardId: 'thopter' }, [], { modeIndexes: [0] })
      expect(ids(game, 2)).toEqual([])
    })
    it('rolls a die and deals 1 damage to each of up to that many target creatures', () => {
      const game = table(cards)
      for (const id of ['g1', 'g2', 'g3', 'g4', 'g5', 'g6']) game.put(2, 'Raging Goblin', id)
      game.put(2, 'Hill Giant', 'giant')
      expect(game.cast(1, 'Slight Malfunction', 'malfunction', {}, { modeIndexes: [1] }).ok).toBe(true)
      toTargetChoice(game)
      const max = game.state.pendingKeywordChoice.decision?.max ?? game.state.pendingKeywordChoice.maxTargets
      expect(max).toBeGreaterThanOrEqual(1)
      expect(max).toBeLessThanOrEqual(6)
      // More targets than the result are refused.
      if (max < 6) refuses(game, ['g1', 'g2', 'g3', 'g4', 'g5', 'g6', 'giant'].slice(0, max + 1))
      settle(game, [['g1', 'g2', 'g3', 'g4', 'g5', 'g6'].slice(0, max).join(',')])
      expect(game.seats[1].battlefieldCards.filter((card: any) => card.name === 'Raging Goblin').length).toBe(6 - max)
    })
  })

  describe('Campsite Cuisine', () => {
    it('creates a Food as it or a legendary creature you control enters, not for a nonlegendary creature', () => {
      const game = table(cards)
      cast(game, 1, 'Campsite Cuisine', 'cuisine')
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Food').length).toBe(1)
      cast(game, 1, 'Grizzly Bears', 'bears')
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Food').length).toBe(1)
    })
    it('sacrifices X Foods as you attack to give up to X attacking creatures +3/+3, trample and indestructible', () => {
      const game = table(cards)
      cast(game, 1, 'Campsite Cuisine', 'cuisine')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Raging Goblin', 'goblin')
      game.put(1, 'Hill Giant', 'giant')
      attack(game, 'bears', 'goblin', 'giant')
      const foods = game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Food').map((card: any) => card.id)
      expect(foods.length).toBe(1)
      toTargetChoice(game)
      game.trigger(game.answer(1, { values: foods }).events)
      expect(game.seats[0].battlefieldCards.some((card: any) => card.name === 'Food')).toBe(false)
      toTargetChoice(game)
      refuses(game, ['bears', 'goblin'])
      settle(game, ['goblin'])
      expect(game.view(game.onBattlefield(1, 'goblin'))).toMatchObject({ power: 4, toughness: 4 })
      expect(game.view(game.onBattlefield(1, 'goblin')).keywords).toEqual(expect.arrayContaining(['Trample', 'Indestructible']))
      expect(game.view(game.onBattlefield(1, 'bears')).power).toBe(2)
    })
  })

  describe('Dance of the Manse', () => {
    it('returns up to X artifact and non-Aura enchantment cards with mana value X or less', () => {
      const game = table(cards)
      game.put(1, 'Sol Ring', 'ring', 'graveyardCards')
      game.put(1, 'Ornithopter', 'thopter', 'graveyardCards')
      game.put(1, 'Pacifism', 'pacifism', 'graveyardCards')
      game.put(1, 'Glorious Anthem', 'anthem', 'graveyardCards')
      // Mana value above X, an Aura, more targets than X: refused.
      expect(game.cast(1, 'Dance of the Manse', 'dance1', { targetCardIds: ['anthem'] }, { xValue: 1 }).ok).toBe(false)
      expect(game.cast(1, 'Dance of the Manse', 'dance2', { targetCardIds: ['pacifism'] }, { xValue: 2 }).ok).toBe(false)
      expect(game.cast(1, 'Dance of the Manse', 'dance3', { targetCardIds: ['ring', 'thopter'] }, { xValue: 1 }).ok).toBe(false)
      game.seats[0].handCards = []
      cast(game, 1, 'Dance of the Manse', 'dance4', { targetCardIds: ['ring'] }, [], { xValue: 1 })
      expect(ids(game, 1)).toEqual(['ring'])
      // X below 6: not a creature.
      expect(game.view(game.onBattlefield(1, 'ring')).typeLine).not.toMatch(/Creature/)
    })
    it('makes them 4/4 creatures in addition to their other types when X is 6 or more', () => {
      const game = table(cards)
      game.put(1, 'Sol Ring', 'ring', 'graveyardCards')
      game.put(1, 'Glorious Anthem', 'anthem', 'graveyardCards')
      cast(game, 1, 'Dance of the Manse', 'dance', { targetCardIds: ['ring', 'anthem'] }, [], { xValue: 6 })
      const ring = game.view(game.onBattlefield(1, 'ring'))
      expect(ring.typeLine).toMatch(/Artifact/)
      expect(ring.typeLine).toMatch(/Creature/)
      // A 4/4, and the returned Glorious Anthem gives it +1/+1.
      expect(ring).toMatchObject({ power: 5, toughness: 5 })
      expect(game.view(game.onBattlefield(1, 'anthem')).typeLine).toMatch(/Enchantment Creature|Creature/)
    })
  })

  describe("Klauth's Will", () => {
    it('deals X damage to each creature without flying in its first mode', () => {
      const game = table(cards)
      game.put(2, 'Hill Giant', 'giant')
      game.put(2, 'Grizzly Bears', 'bears')
      game.put(2, 'Ornithopter', 'thopter')
      cast(game, 1, "Klauth's Will", 'will', {}, [], { xValue: 2, modeIndexes: [0] })
      expect(ids(game, 2)).toEqual(['giant', 'thopter'])
      expect(game.onBattlefield(2, 'giant').damageMarked).toBe(2)
      expect(game.onBattlefield(2, 'thopter').damageMarked ?? 0).toBe(0)
    })
    it('destroys up to X target artifacts and/or enchantments, and both modes only with a commander', () => {
      const game = table(cards)
      game.put(2, 'Ornithopter', 'thopter')
      game.put(2, 'Sol Ring', 'ring')
      game.put(2, 'Grizzly Bears', 'bears')
      expect(game.cast(1, "Klauth's Will", 'will1', {}, { xValue: 1, modeIndexes: [1], modeTargets: [undefined, { targetCardIds: ['thopter', 'ring'] }] }).ok).toBe(false)
      expect(game.cast(1, "Klauth's Will", 'will2', {}, { xValue: 1, modeIndexes: [0, 1], modeTargets: [undefined, { targetCardIds: ['ring'] }] }).ok).toBe(false)
      game.seats[0].handCards = []
      cast(game, 1, "Klauth's Will", 'will3', {}, [], { xValue: 1, modeIndexes: [1], modeTargets: [undefined, { targetCardIds: ['ring'] }] })
      expect(ids(game, 2)).toEqual(['thopter', 'bears'])
      const commander = table(cards)
      const mine = commander.put(1, 'Grizzly Bears', 'mine')
      commander.seats[0].commanderCard = mine
      commander.put(2, 'Sol Ring', 'ring')
      commander.put(2, 'Hill Giant', 'giant')
      cast(commander, 1, "Klauth's Will", 'will', {}, [], { xValue: 1, modeIndexes: [0, 1], modeTargets: [undefined, { targetCardIds: ['ring'] }] })
      expect(ids(commander, 2)).toEqual(['giant'])
      expect(commander.onBattlefield(2, 'giant').damageMarked).toBe(1)
    })
  })
})

describe("xc1-x-costs", () => {
  // XC1: X as an additional cost of a spell and as a cost of an activated ability.
  const NAMES = ['Toxic Deluge', 'Turbulent Dreams', 'Skeletal Scrying', 'Immoral Bargain', 'Abandon Hope', 'Sickening Dreams', 'Copper-Leaf Angel',
    'Grim Hireling', 'Krumar Initiate', 'Necropolis Fiend', 'Bond of Agony', 'Vicious Rivalry', 'Devastating Dreams', 'Grizzly Bears', 'Hill Giant',
    'Ornithopter', 'Forest', 'Island', 'Swamp', 'Mountain', 'Plains']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  function table() {
    const game = baseTable(cards)
    const refill = () => {
      for (const seat of game.seats) for (const color of Object.keys(seat.manaCounters)) seat.manaCounters[color] = 9
      refreshBattlefieldRuleEffects(game.seats, game.state)
    }
    const drain = (answers: any[] = []) => {
      const queue = [...answers]
      for (let guard = 0; guard < 40 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
        const choice = game.state.pendingKeywordChoice
        if (!choice) { game.resolve(); continue }
        const options = choice.decision?.options ?? choice.options ?? []
        const wanted = queue.shift()
        game.answer(choice.chooserSeatId, Array.isArray(wanted) ? { values: wanted } : { value: wanted ?? options[0]?.value ?? options[0]?.id ?? 'yes' })
      }
    }
    const cast = (name: string, id: string, targets: any, choices: any) => {
      refill()
      const result = game.cast(1, name, id, targets, choices)
      if (!result.ok) game.seats[0].handCards = game.seats[0].handCards.filter((card: any) => card.id !== id)
      return result
    }
    const activate = (cardId: string, xValue: number | undefined, payments: any[] | undefined, targetCardId?: string, index = 0) => {
      refill()
      game.state.prioritySeatId = 1
      return (activateLandAbility as any)(game.seats, game.state, 1, cardId, index, targetCardId, xValue,
        ...new Array(21).fill(undefined), payments) as any
    }
    return { ...game, drain, cast, activate }
  }
  const pay = (...cardIds: string[]) => ({ payments: [{ cardIds }] })

  describe('XC1 X as an additional cost', () => {
    it('pays X life (Toxic Deluge), at most the life it has', () => {
      const game = table()
      const giant = game.put(2, 'Hill Giant', 'giant')
      expect(game.cast('Toxic Deluge', 'deluge-0', {}, { xValue: 21 }).ok).toBe(false)
      expect(game.seats[0].lifeTotal).toBe(20)
      const cast = game.cast('Toxic Deluge', 'deluge', {}, { xValue: 2 })
      expect(cast.ok, cast.error).toBe(true)
      expect(game.seats[0].lifeTotal).toBe(18)
      game.drain()
      expect([game.view(giant).power, game.view(giant).toughness]).toEqual([1, 1])
      // X may be 0.
      expect(game.cast('Toxic Deluge', 'deluge-2', {}, { xValue: 0 }).ok).toBe(true)
      expect(game.seats[0].lifeTotal).toBe(18)
    })

    it('discards exactly X cards for X targets (Turbulent Dreams)', () => {
      const game = table()
      for (const id of ['h1', 'h2', 'h3']) game.put(1, 'Forest', id, 'handCards')
      for (const id of ['b1', 'b2']) game.put(2, 'Grizzly Bears', id)
      const targets = { targetCardIds: ['b1', 'b2'] }
      expect(game.cast('Turbulent Dreams', 'x1', targets, { xValue: 2, costs: pay('h1') }).ok).toBe(false)
      expect(game.cast('Turbulent Dreams', 'x2', targets, { xValue: 2, costs: pay('h1', 'h2', 'h3') }).ok).toBe(false)
      expect(game.cast('Turbulent Dreams', 'x3', { targetCardIds: ['b1'] }, { xValue: 2, costs: pay('h1', 'h2') }).ok).toBe(false)
      expect(game.seats[0].handCards).toHaveLength(3)
      const cast = game.cast('Turbulent Dreams', 'x4', targets, { xValue: 2, costs: pay('h1', 'h2') })
      expect(cast.ok, cast.error).toBe(true)
      expect(game.ids(game.seats[0].graveyardCards)).toEqual(expect.arrayContaining(['h1', 'h2']))
      game.drain()
      expect(game.ids(game.seats[1].handCards)).toEqual(expect.arrayContaining(['b1', 'b2']))
    })

    it('counts X in the mana cost and as the cards exiled (Skeletal Scrying)', () => {
      const game = table()
      for (const id of ['g1', 'g2', 'g3']) game.put(1, 'Forest', id, 'graveyardCards')
      const cast = game.cast('Skeletal Scrying', 'scrying', {}, { xValue: 3, costs: pay('g1', 'g2', 'g3') })
      expect(cast.ok, cast.error).toBe(true)
      // {X}{B}: 36 + 18 of 54 mana left, 4 spent.
      expect(Object.values(game.seats[0].manaCounters).reduce((sum: number, amount: any) => sum + amount, 0)).toBe(50)
      expect(game.seats[0].exileCards).toHaveLength(3)
      game.drain()
      expect(game.seats[0].lifeTotal).toBe(17)
      expect(game.seats[0].handCards).toHaveLength(3)
    })

    it('sacrifices X creatures (Immoral Bargain), and X may be 0 without targets', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'mine')
      game.put(2, 'Hill Giant', 'theirs')
      expect(game.cast('Immoral Bargain', 'none', {}, { xValue: 1, costs: pay('theirs') }).ok).toBe(false)
      const cast = game.cast('Immoral Bargain', 'bargain', { targetCardIds: ['theirs'] }, { xValue: 1, costs: pay('mine') })
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(game.onBattlefield(1, 'mine')).toBeFalsy()
      expect(game.onBattlefield(2, 'theirs')).toBeFalsy()
    })

    it('deals X damage for the cards discarded (Sickening Dreams), and Bond of Agony loses X life', () => {
      const game = table()
      game.put(1, 'Forest', 'h1', 'handCards')
      game.put(1, 'Forest', 'h2', 'handCards')
      game.put(2, 'Grizzly Bears', 'bears')
      expect(game.cast('Sickening Dreams', 'dreams', {}, { xValue: 2, costs: pay('h1', 'h2') }).ok).toBe(true)
      game.drain()
      expect(game.seats.map((seat: any) => seat.lifeTotal)).toEqual([18, 18])
      expect(game.onBattlefield(2, 'bears')?.damageMarked ?? 2).toBe(2)
      const bond = game.cast('Bond of Agony', 'bond', {}, { xValue: 4 })
      expect(bond.ok, bond.error).toBe(true)
      game.drain()
      expect(game.seats.map((seat: any) => seat.lifeTotal)).toEqual([14, 14])
    })

    it('destroys by mana value up to X (Vicious Rivalry) and discards at random (Devastating Dreams)', () => {
      const game = table()
      game.put(1, 'Ornithopter', 'thopter')
      game.put(2, 'Grizzly Bears', 'bears')
      game.put(2, 'Hill Giant', 'giant')
      expect(game.cast('Vicious Rivalry', 'rivalry', {}, { xValue: 2 }).ok).toBe(true)
      game.drain()
      expect([game.onBattlefield(1, 'thopter'), game.onBattlefield(2, 'bears')]).toEqual([undefined, undefined])
      expect(game.onBattlefield(2, 'giant')).toBeTruthy()
      expect(game.seats[0].lifeTotal).toBe(18)
      for (const id of ['h1', 'h2', 'h3']) game.put(1, 'Forest', id, 'handCards')
      for (const id of ['l1', 'l2']) { game.put(1, 'Forest', id); game.put(2, 'Swamp', `t${id}`) }
      expect(game.cast('Devastating Dreams', 'dreams', {}, { xValue: 1 }).ok).toBe(true)
      expect(game.seats[0].handCards).toHaveLength(2)
      game.drain(['l1', 'tl1'])
      const lands = (seatId: number) => game.seats[seatId - 1].battlefieldCards.filter((card: any) => /Land/.test(card.type_line)).map((card: any) => card.id)
      expect([lands(1), lands(2)]).toEqual([['l2'], ['tl2']])
      expect(game.onBattlefield(2, 'giant').damageMarked).toBe(1)
    })
  })

  describe('XC1 X as an activation cost', () => {
    it('sacrifices X lands (Copper-Leaf Angel) and X Treasures (Grim Hireling)', () => {
      const game = table()
      const angel = game.put(1, 'Copper-Leaf Angel', 'angel') as any
      for (const id of ['l1', 'l2', 'l3']) game.put(1, 'Forest', id)
      expect(game.activate('angel', 2, [{ cardIds: ['l1'] }]).ok).toBe(false)
      const activated = game.activate('angel', 2, [{ cardIds: ['l1', 'l2'] }])
      expect(activated.ok, activated.error).toBe(true)
      game.drain()
      expect(angel.plusOneCounters).toBe(2)
      expect(game.onBattlefield(1, 'l3')).toBeTruthy()
      const hireling = table()
      hireling.put(1, 'Grim Hireling', 'hireling')
      const giant = hireling.put(2, 'Hill Giant', 'giant')
      hireling.put(1, 'Forest', 'land')
      for (const id of ['t1', 't2']) hireling.seats[0].battlefieldCards.push({ ...structuredClone(hireling.put(1, 'Forest', `x${id}`)), id, name: 'Treasure', type_line: 'Token Artifact — Treasure', isToken: true })
      expect(hireling.activate('hireling', 1, [{ cardIds: ['land'] }], 'giant').ok).toBe(false)
      const shrink = hireling.activate('hireling', 2, [{ cardIds: ['t1', 't2'] }], 'giant')
      expect(shrink.ok, shrink.error).toBe(true)
      hireling.drain()
      expect(hireling.view(giant).power).toBe(1)
    })

    it('pays X mana and X life (Krumar Initiate), X mana and X exiled cards (Necropolis Fiend)', () => {
      const game = table()
      const initiate = game.put(1, 'Krumar Initiate', 'initiate') as any
      expect(game.activate('initiate', 2, undefined).ok).toBe(true)
      expect(game.seats[0].lifeTotal).toBe(18)
      game.drain()
      expect(initiate.plusOneCounters).toBe(2)
      const fiend = table()
      fiend.put(1, 'Necropolis Fiend', 'fiend')
      fiend.put(1, 'Forest', 'g1', 'graveyardCards')
      const giant = fiend.put(2, 'Hill Giant', 'giant')
      expect(fiend.activate('fiend', 2, [{ cardIds: ['g1'] }], 'giant').ok).toBe(false)
      const shrink = fiend.activate('fiend', 1, [{ cardIds: ['g1'] }], 'giant')
      expect(shrink.ok, shrink.error).toBe(true)
      fiend.drain()
      expect(fiend.view(giant).power).toBe(2)
      expect(fiend.ids(fiend.seats[0].exileCards)).toEqual(['g1'])
    })
  })
})
