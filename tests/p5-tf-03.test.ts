// Consolidated test suite (3 original files).
import '../server/engine/index.mjs'
import { beforeAll, describe, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities } from '../server/card-rules.mjs'
import { resolveCombatDamage } from '../server/combat-rules.mjs'
import { getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { resolvePendingKeywordChoice, resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility } from '../server/rules-stack.mjs'
import { performStateBasedActions } from '../server/rules-state.mjs'
import { resolveLandcycling } from '../server/table/library-actions.mjs'
import { table as makeTable } from './support/c3-table'
import { advance, attack, block, finishBlocks, pass, settleBlocks, settleToEndOfCombat, toBlockers } from './support/combat-table'
import { loadCommanderCardMap } from './support/game-fixtures'

describe("tf4b-transforming", () => {
  // TF4B: authored transforming double-faced cards (`faces`): each front and back face played on real cards.
  const NAMES = ['Monica Rambeau // Photon, Living Light', 'Alluring Suitor // Deadly Dancer', 'Deathbonnet Sprout // Deathbonnet Hulk',
    "King T'Challa // Black Panther, Hope Enduring", 'Order of the Mirror // Order of the Alabaster Host',
    "Ludevic's Test Subject // Ludevic's Abomination",
    'Poppet Stitcher // Poppet Factory', 'The Emperor of Palamecia // The Lord Master of Hell',
    'Grizzly Bears', 'Hill Giant', 'Sol Ring', 'Island', 'Forest', 'Lightning Bolt', 'Divination', 'Divination', 'Ponder', 'Gravedigger', 'Pacifism', 'Concentrate']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const none = () => ({ white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 })
  function table() {
    const game = makeTable(cards)
    const drain = (answers: string[] = []) => {
      const queue = [...answers]
      for (let guard = 0; guard < 60; guard += 1) {
        const choice = game.state.pendingKeywordChoice
        if (choice) {
          const options = (choice.decision?.options ?? choice.options ?? []).map((option: any) => String(option.value ?? option.id ?? option.cardId))
          const next = queue.shift()
          if (choice.decision?.type === 'chooseObjects') game.answer(choice.chooserSeatId, { values: next === undefined ? options.slice(0, 1) : next === '' ? [] : next.split(',') })
          else game.answer(choice.chooserSeatId, { value: next ?? options[0] ?? 'yes' })
          continue
        }
        if (!game.state.stack.length) break
        const resolved: any = resolveTopOfStack(game.seats, game.state, getBattlefieldTriggeredAbilities)
        expect(resolved.ok, resolved.error).toBe(true)
      }
      const sba: any = performStateBasedActions(game.seats, game.state)
      game.trigger(sba?.events ?? [])
      if (game.state.stack.length) drain(queue)
    }
    const act = (cardId: string, index: number, targets: { card?: string, seat?: number, hybrid?: string[] } = {}, seatId = 1) => {
      game.state.prioritySeatId = seatId
      return activateLandAbility(game.seats, game.state, seatId, cardId, index, targets.card, undefined, targets.seat,
        undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, targets.hybrid) as any
    }
    const upkeep = (answers: string[] = []) => { advance(game, 'untap', 1); drain(answers); game.state.step = 'precombatMain' }
    const enters = (card: any) => { game.trigger([{ type: 'permanent-entered', cardId: card.id, seatId: 1, cardName: card.name, typeLine: card.type_line }]) }
    const library = (names: string[]) => { game.seats[0].mainDeck = names.map((name, index) => game.put(1, name, `lib-${index}`, 'exileCards')); game.seats[0].exileCards = [] }
    const castResolve = (name: string, id: string, targets: any = {}) => {
      const cast = game.cast(1, name, id, targets)
      expect(cast.ok, cast.error).toBe(true)
      return cast
    }
    return { ...game, drain, act, upkeep, enters, library, castResolve }
  }

  describe('authored transforming cards (TF4B)', () => {
    it('Monica Rambeau transforms as a sorcery; Photon puts a counter on each other creature you control for a noncreature spell', () => {
      const game = table()
      const monica = game.put(1, 'Monica Rambeau // Photon, Living Light', 'monica')
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      const theirs = game.put(2, 'Grizzly Bears', 'their-bears')
      expect(game.view(monica).keywords).toEqual(expect.arrayContaining(['Flying', 'Prowess']))
      game.seats[0].manaCounters = { ...none(), red: 1, white: 2, colorless: 1 }
      expect(game.act('monica', 0).ok).toBe(false)
      game.seats[0].manaCounters = { ...none(), red: 1, white: 2, colorless: 2 }
      expect(game.act('monica', 0).ok).toBe(true)
      game.drain()
      expect(monica.isTransformed).toBe(true)
      expect(game.view(monica).keywords).toEqual(expect.arrayContaining(['Flying', 'Hexproof']))
      game.seats[0].manaCounters = { ...none(), blue: 9, colorless: 9 }
      game.castResolve('Divination', 'opt')
      game.drain()
      expect(bears.plusOneCounters).toBe(1)
      expect(monica.plusOneCounters ?? 0).toBe(0)
      expect(theirs.plusOneCounters ?? 0).toBe(0)
    })

    it('Alluring Suitor transforms when you attack with exactly two creatures; Deadly Dancer adds {R}{R} and pumps itself and another', () => {
      const game = table()
      const suitor = game.put(1, 'Alluring Suitor // Deadly Dancer', 'suitor')
      game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Hill Giant', 'giant')
      attack(game, 'suitor', 'bears', 'giant')
      game.drain()
      expect(suitor.isTransformed === true).toBe(false)
      const second = table()
      const other = second.put(1, 'Alluring Suitor // Deadly Dancer', 'suitor')
      second.put(1, 'Grizzly Bears', 'bears'); second.put(1, 'Hill Giant', 'giant')
      second.seats[0].manaCounters = none()
      attack(second, 'bears', 'giant')
      second.drain()
      expect(other.isTransformed).toBe(true)
      expect(second.seats[0].manaCounters.red).toBe(2)
      expect(second.act('suitor', 0, { card: 'suitor' }).ok).toBe(false)
      expect(second.act('suitor', 0, { card: 'giant' }).ok).toBe(true)
      second.drain()
      expect(second.view(other)).toMatchObject({ power: 4 })
      expect(second.view(second.onBattlefield(1, 'giant'))).toMatchObject({ power: 4 })
    })

    it('Deathbonnet Sprout mills and transforms with three creature cards; Deathbonnet Hulk may exile a card for a counter', () => {
      const game = table()
      const sprout = game.put(1, 'Deathbonnet Sprout // Deathbonnet Hulk', 'sprout')
      game.put(1, 'Grizzly Bears', 'g1', 'graveyardCards')
      game.library(['Hill Giant', 'Island', 'Gravedigger'])
      game.upkeep()
      expect(game.seats[0].graveyardCards).toHaveLength(2)
      expect(sprout.isTransformed === true).toBe(false)
      game.upkeep()
      expect(sprout.isTransformed === true).toBe(false)
      game.upkeep()
      expect(sprout.isTransformed).toBe(true)
      game.put(2, 'Island', 'their-island', 'graveyardCards')
      game.upkeep([''])
      expect(sprout.plusOneCounters ?? 0).toBe(0)
      game.upkeep(['their-island'])
      expect(sprout.plusOneCounters ?? 0).toBe(0)
      expect(game.ids(game.seats[1].exileCards)).toContain('their-island')
      game.upkeep(['g1'])
      expect(sprout.plusOneCounters).toBe(1)
    })

    it('King T\'Challa draws when any player draws their second card each turn; Black Panther prevents damage to itself and draws on combat damage', () => {
      const game = table()
      const king = game.put(1, "King T'Challa // Black Panther, Hope Enduring", 'king')
      game.library(Array(20).fill('Island'))
      game.seats[0].handCards = []
      game.castResolve('Divination', 'div')
      game.drain()
      expect(game.seats[0].handCards).toHaveLength(3)
      const before = game.seats[0].handCards.length
      game.state.activeSeatId = 2
      const opponent = game.cast(2, 'Divination', 'their-div')
      expect(opponent.ok, opponent.error).toBe(true)
      game.drain()
      game.state.activeSeatId = 1
      expect(game.seats[0].handCards).toHaveLength(before + 1)
      game.seats[0].manaCounters = { ...none(), white: 1, blue: 1, colorless: 4 }
      expect(game.act('king', 0).ok).toBe(true)
      game.drain()
      expect(king.isTransformed).toBe(true)
      expect(game.cast(2, 'Lightning Bolt', 'bolt', { targetCardId: 'king' }).ok).toBe(true)
      game.drain()
      expect(king.damageMarked ?? 0).toBe(0)
      const hand = game.seats[0].handCards.length
      const power = game.view(king).power
      king.enteredTurnNumber = 0; game.state.cardsEnteredOrChangedControlThisTurn = []
      attack(game, 'king')
      finishBlocks(game)
      // Double strike: a first-strike and a regular combat damage step, each with damage and a draw.
      for (let guard = 0; guard < 20 && game.state.step !== 'endOfCombat'; guard += 1) {
        if (game.state.stack.length || game.state.pendingKeywordChoice) { game.drain(); continue }
        if (['combatDamage', 'firstStrikeDamage'].includes(game.state.step) && !game.state.damageResolved) {
          const damage: any = resolveCombatDamage(game.seats, game.state, getBattlefieldTriggeredAbilities)
          expect(damage.ok, damage.error).toBe(true)
          Object.assign(game.state, { damageResolved: true, prioritySeatId: game.state.activeSeatId, passedPrioritySeatIds: [] })
          continue
        }
        pass(game, game.state.prioritySeatId)
      }
      expect(game.seats[1].lifeTotal).toBe(20 - 2 * power)
      expect(game.seats[0].handCards).toHaveLength(hand + 2)
    })

    it('Order of the Mirror transforms for {3}{W/P} as a sorcery; Order of the Alabaster Host shrinks each creature blocking it', () => {
      const game = table()
      const order = game.put(1, 'Order of the Mirror // Order of the Alabaster Host', 'order')
      expect(game.act('order', 0, { hybrid: ['life'] }).ok).toBe(true)
      game.drain()
      expect(order.isTransformed).toBe(true)
      expect(game.seats[0].lifeTotal).toBe(18)
      const b1 = game.put(2, 'Hill Giant', 'b1')
      const b2 = game.put(2, 'Hill Giant', 'b2')
      const idle = game.put(2, 'Hill Giant', 'idle')
      attack(game, 'order')
      toBlockers(game)
      block(game, 'b1', 'order'); block(game, 'b2', 'order')
      settleBlocks(game)
      expect(game.view(b1)).toMatchObject({ power: 2, toughness: 2 })
      expect(game.view(b2)).toMatchObject({ power: 2, toughness: 2 })
      expect(game.view(idle)).toMatchObject({ power: 3, toughness: 3 })
    })

    it('Ludevic\'s Test Subject transforms on its fifth hatchling counter and loses them', () => {
      const game = table()
      const subject = game.put(1, "Ludevic's Test Subject // Ludevic's Abomination", 'subject')
      for (let index = 0; index < 4; index += 1) { expect(game.act('subject', 0).ok).toBe(true); game.drain() }
      expect(subject.isTransformed === true).toBe(false)
      expect(subject.counters?.hatchling ?? subject.customCounters?.hatchling ?? JSON.stringify(subject).includes('hatchling')).toBeTruthy()
      expect(game.act('subject', 0).ok).toBe(true); game.drain()
      expect(subject.isTransformed).toBe(true)
      expect(game.view(subject).keywords).toContain('Trample')
      expect(game.view(subject).keywords).not.toContain('Defender')
      expect(game.act('subject', 0).ok).toBe(false)
    })

    it('Poppet Stitcher makes decayed Zombies and may transform with three creature tokens; Poppet Factory makes them vanilla 3/3s', () => {
      const game = table()
      const stitcher = game.put(1, 'Poppet Stitcher // Poppet Factory', 'stitcher')
      game.library(Array(20).fill('Island'))
      game.castResolve('Divination', 'opt'); game.drain()
      game.castResolve('Divination', 'opt2'); game.drain()
      const zombies = () => game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Zombie')
      expect(zombies()).toHaveLength(2)
      expect(game.view(zombies()[0]).keywords).toContain('Decayed')
      game.upkeep()
      expect(game.state.stack).toHaveLength(0)
      expect(stitcher.isTransformed === true).toBe(false)
      for (const seat of game.seats) seat.manaCounters = { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 }
      game.castResolve('Divination', 'opt3'); game.drain()
      game.upkeep(['no'])
      expect(stitcher.isTransformed === true).toBe(false)
      game.upkeep(['yes'])
      expect(stitcher.isTransformed).toBe(true)
      expect(game.view(zombies()[0])).toMatchObject({ power: 3, toughness: 3 })
      expect(game.view(zombies()[0]).keywords).not.toContain('Decayed')
      game.upkeep(['yes'])
      expect(stitcher.isTransformed).toBe(false)
    })

    it('The Emperor of Palamecia grows only from noncreature spells with four mana spent; The Lord Master of Hell burns each opponent', () => {
      const game = table()
      const emperor = game.put(1, 'The Emperor of Palamecia // The Lord Master of Hell', 'emperor')
      game.library(Array(20).fill('Island'))
      game.castResolve('Divination', 'div'); game.drain()
      expect(emperor.plusOneCounters ?? 0).toBe(0)
      game.put(2, 'Grizzly Bears', 'target')
      game.castResolve('Pacifism', 'pacifism', { targetCardId: 'target' }); game.drain()
      expect(emperor.plusOneCounters ?? 0).toBe(0)
      for (let index = 0; index < 2; index += 1) { game.castResolve('Concentrate', `concentrate-${index}`); game.drain() }
      expect(emperor.plusOneCounters).toBe(2)
      expect(emperor.isTransformed === true).toBe(false)
      game.castResolve('Concentrate', 'concentrate-2'); game.drain()
      expect(emperor.isTransformed).toBe(true)
      game.put(1, 'Sol Ring', 'ring')
      game.put(1, 'Hill Giant', 'g-giant', 'graveyardCards')
      game.put(1, 'Island', 'g-island', 'graveyardCards')
      const graveyardNoncreature = game.seats[0].graveyardCards.filter((card: any) => !/Creature|Land/.test(card.type_line)).length
      emperor.enteredTurnNumber = 0; emperor.rotation = 0; game.state.cardsEnteredOrChangedControlThisTurn = []
      attack(game, 'emperor')
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(20 - graveyardNoncreature)
      expect(graveyardNoncreature).toBeGreaterThan(0)
    })
  })
})

describe("tf4c-transforming", () => {
  // TF4C: authored transforming double-faced cards (`faces`): each front and back face played on real cards.
  const NAMES = ['Thing in the Ice // Awoken Horror', 'Cecil, Dark Knight // Cecil, Redeemed Paladin',
    'Casal, Lurkwood Pathfinder // Casal, Pathbreaker Owlbear', 'Smoldering Egg // Ashmouth Dragon', 'Vincent Valentine // Galian Beast',
    'Trystan, Callous Cultivator // Trystan, Penitent Culler', "Brigid, Clachan's Heart // Brigid, Doun's Mind",
    'Geier Reach Bandit // Vildin-Pack Alpha', 'Soulcipher Board // Cipherbound Spirit', 'Breakneck Rider // Neck Breaker',
    'Grizzly Bears', 'Hill Giant', 'Island', 'Forest', 'Lightning Bolt', 'Divination', 'Concentrate', 'Llanowar Elves', 'Murder',
    'Kenrith, the Returned King', 'Serra Angel']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const none = () => ({ white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 })
  const full = () => ({ white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 })
  function table() {
    const game = makeTable(cards)
    const drain = (answers: string[] = []) => {
      const queue = [...answers]
      for (let guard = 0; guard < 60; guard += 1) {
        const searching = game.seats.find((seat: any) => seat.pendingLandcycling)
        if (searching && !game.state.pendingKeywordChoice) {
          const wanted = queue.shift()
          const found: any = resolveLandcycling(searching, wanted ?? searching.pendingLandcycling.candidateCardIds[0], undefined, false, game.state, game.seats)
          expect(found.ok, found.error).toBe(true)
          continue
        }
        const choice = game.state.pendingKeywordChoice
        if (choice) {
          const options = (choice.decision?.options ?? choice.options ?? []).map((option: any) => String(option.value ?? option.id ?? option.cardId))
          const next = queue.shift()
          // The answer path with the trigger definitions (a transform after a payment triggers).
          const answered: any = resolvePendingKeywordChoice(game.seats, game.state, choice.chooserSeatId, choice.decision?.type === 'chooseObjects'
            ? { values: next === undefined ? options.slice(0, 1) : next === '' ? [] : next.split(',') }
            : { value: next ?? options[0] ?? 'yes' }, getBattlefieldTriggeredAbilities)
          expect(answered.ok, answered.error).toBe(true)
          continue
        }
        if (!game.state.stack.length) break
        const resolved: any = resolveTopOfStack(game.seats, game.state, getBattlefieldTriggeredAbilities)
        expect(resolved.ok, resolved.error).toBe(true)
      }
      const sba: any = performStateBasedActions(game.seats, game.state)
      game.trigger(sba?.events ?? [])
      if (game.state.stack.length || game.state.pendingKeywordChoice) drain(queue)
    }
    const act = (cardId: string, index: number, targets: { card?: string, seat?: number, color?: string } = {}, seatId = 1) => {
      game.state.prioritySeatId = seatId
      return activateLandAbility(game.seats, game.state, seatId, cardId, index, targets.card, undefined, targets.seat,
        undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, targets.color) as any
    }
    // names[0] is the top card.
    const library = (names: string[]) => { game.seats[0].mainDeck = names.map((name, index) => game.put(1, name, `lib-${index}`, 'exileCards')).reverse(); game.seats[0].exileCards = [] }
    const enters = (card: any) => { game.trigger([{ type: 'permanent-entered', cardId: card.id, seatId: 1, cardName: card.name, typeLine: card.type_line }]) }
    const transformed = (card: any) => { game.trigger([{ type: 'permanent-transformed', cardId: card.id, seatId: 1, cardName: card.name }]) }
    const castAll = (name: string, id: string, targets: any = {}) => {
      game.seats[0].manaCounters = full()
      const cast = game.cast(1, name, id, targets)
      expect(cast.ok, cast.error).toBe(true)
      drain()
    }
    // The first main phase of your turn (from the upkeep), with the answers to its choices.
    const firstMain = (answers: string[]) => { advance(game, 'draw', 1); game.seats[0].manaCounters = full(); drain(answers) }
    const fresh = (card: any) => { card.enteredTurnNumber = 0; game.state.cardsEnteredOrChangedControlThisTurn = [] }
    return { ...game, drain, act, library, enters, transformed, castAll, firstMain, fresh }
  }

  describe('authored transforming cards (TF4C)', () => {
    it('Thing in the Ice enters with four ice counters, transforms on the fourth spell, and Awoken Horror bounces non-Horrors', () => {
      const game = table()
      game.library(Array(20).fill('Island'))
      game.castAll('Thing in the Ice // Awoken Horror', 'thing')
      const thing = game.onBattlefield(1, 'thing')
      expect(getCounterAmount(thing, 'ice')).toBe(4)
      game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'giant')
      for (let index = 0; index < 3; index += 1) game.castAll('Divination', `div-${index}`)
      expect(getCounterAmount(thing, 'ice')).toBe(1)
      expect(thing.isTransformed === true).toBe(false)
      game.castAll('Divination', 'div-3')
      expect(thing.isTransformed).toBe(true)
      expect(game.ids(game.seats[0].handCards)).toContain('bears')
      expect(game.ids(game.seats[1].handCards)).toContain('giant')
      expect(game.onBattlefield(1, 'thing')).toBeDefined()
    })

    it('Cecil loses you that much life and transforms at half your starting life; Cecil, Redeemed Paladin protects other attackers', () => {
      const combat = (life: number) => {
        const game = table()
        const cecil = game.put(1, 'Cecil, Dark Knight // Cecil, Redeemed Paladin', 'cecil')
        game.seats[0].startingLifeTotal = 20
        game.seats[0].lifeTotal = life
        game.fresh(cecil)
        attack(game, 'cecil')
        finishBlocks(game); settleToEndOfCombat(game); game.drain()
        return { game, cecil }
      }
      const early = combat(15)
      const power = early.game.view(early.cecil).power
      expect(early.game.seats[1].lifeTotal).toBe(20 - power)
      expect(early.game.seats[0].lifeTotal).toBe(15 - power)
      expect(early.cecil.isTransformed === true).toBe(false)
      const late = combat(10 + power)
      expect(late.game.seats[0].lifeTotal).toBe(10)
      expect(late.cecil.isTransformed).toBe(true)
      expect(late.cecil.rotation).toBe(0)
      const game = late.game
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      const idle = game.put(1, 'Hill Giant', 'idle')
      game.fresh(bears)
      attack(game, 'cecil', 'bears')
      game.drain()
      expect(game.view(bears).keywords).toContain('Indestructible')
      expect(game.view(idle).keywords).not.toContain('Indestructible')
      expect(game.view(late.cecil).keywords).not.toContain('Indestructible')
    })

    it('Casal finds a Forest tapped, may pay {1}{G} as it attacks to transform; the Owlbear pumps other legendary creatures and transforms back', () => {
      const game = table()
      game.library(['Island', 'Forest', 'Island'])
      const casal = game.put(1, 'Casal, Lurkwood Pathfinder // Casal, Pathbreaker Owlbear', 'casal')
      game.enters(casal); game.drain(['lib-1'])
      const forest = game.onBattlefield(1, 'lib-1')
      expect(forest?.rotation).toBe(90)
      const kenrith = game.put(1, 'Kenrith, the Returned King', 'kenrith')
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      game.fresh(casal)
      attack(game, 'casal')
      game.seats[0].manaCounters = full()
      game.drain(['decline'])
      expect(casal.isTransformed === true).toBe(false)
      const again = table()
      const second = again.put(1, 'Casal, Lurkwood Pathfinder // Casal, Pathbreaker Owlbear', 'casal')
      const king = again.put(1, 'Kenrith, the Returned King', 'kenrith')
      const bear = again.put(1, 'Grizzly Bears', 'bears')
      again.fresh(second)
      attack(again, 'casal')
      again.seats[0].manaCounters = full()
      again.drain(['pay'])
      expect(second.isTransformed).toBe(true)
      expect(again.view(king)).toMatchObject({ power: 7, toughness: 7 })
      expect(again.view(king).keywords).toContain('Trample')
      expect(again.view(bear)).toMatchObject({ power: 2, toughness: 2 })
      advance(again, 'untap', 1); again.drain()
      expect(second.isTransformed).toBe(false)
      expect(kenrith).toBeDefined(); expect(bears).toBeDefined()
    })

    it('Smoldering Egg counts the mana spent on instants and sorceries and transforms at seven; Ashmouth Dragon pings for each', () => {
      const game = table()
      game.library(Array(20).fill('Island'))
      const egg = game.put(1, 'Smoldering Egg // Ashmouth Dragon', 'egg')
      game.castAll('Divination', 'div')
      expect(getCounterAmount(egg, 'ember')).toBe(3)
      game.castAll('Lightning Bolt', 'bolt', { targetSeatId: 2 })
      expect(getCounterAmount(egg, 'ember')).toBe(4)
      expect(egg.isTransformed === true).toBe(false)
      game.castAll('Concentrate', 'conc')
      expect(egg.isTransformed).toBe(true)
      expect(getCounterAmount(egg, 'ember')).toBe(0)
      const life = game.seats[1].lifeTotal
      game.seats[0].manaCounters = full()
      expect(game.cast(1, 'Divination', 'div-2').ok).toBe(true)
      game.drain(['2'])
      expect(game.seats[1].lifeTotal).toBe(life - 2)
    })

    it('Vincent Valentine grows by a dead opponent creature\'s power; Galian Beast returns tapped front face up when it dies', () => {
      const game = table()
      const vincent = game.put(1, 'Vincent Valentine // Galian Beast', 'vincent')
      game.put(2, 'Hill Giant', 'giant'); game.put(1, 'Grizzly Bears', 'bears')
      game.castAll('Murder', 'm1', { targetCardId: 'giant' })
      expect(vincent.plusOneCounters).toBe(3)
      game.castAll('Murder', 'm2', { targetCardId: 'bears' })
      expect(vincent.plusOneCounters).toBe(3)
      game.fresh(vincent)
      attack(game, 'vincent')
      game.drain(['no'])
      expect(vincent.isTransformed === true).toBe(false)
      const second = table()
      const beast = second.put(1, 'Vincent Valentine // Galian Beast', 'vincent')
      second.fresh(beast)
      attack(second, 'vincent')
      second.drain(['yes'])
      expect(beast.isTransformed).toBe(true)
      second.state.step = 'precombatMain'; second.state.stack = []
      second.castAll('Murder', 'm3', { targetCardId: 'vincent' })
      const back = second.onBattlefield(1, 'vincent')
      expect(back).toBeDefined()
      expect(back.rotation).toBe(90)
      expect(back.isTransformed === true).toBe(false)
    })

    it('Trystan mills three and gains 2 with an Elf, pays {B} in the first main phase to transform; the Culler may exile an Elf to drain', () => {
      const game = table()
      game.library(['Island', 'Island', 'Island', 'Llanowar Elves', 'Island', 'Island', 'Island', 'Island'])
      const trystan = game.put(1, 'Trystan, Callous Cultivator // Trystan, Penitent Culler', 'trystan')
      game.enters(trystan); game.drain()
      expect(game.seats[0].graveyardCards).toHaveLength(3)
      expect(game.seats[0].lifeTotal).toBe(20)
      game.firstMain(['decline'])
      expect(trystan.isTransformed === true).toBe(false)
      game.firstMain(['pay', 'lib-3'])
      expect(trystan.isTransformed).toBe(true)
      expect(game.ids(game.seats[0].exileCards)).toContain('lib-3')
      expect(game.seats[1].lifeTotal).toBe(18)
      game.firstMain(['pay'])
      expect(trystan.isTransformed).toBe(false)
      // Transforming into the Cultivator mills three; the Elf is gone, no life.
      expect(game.seats[0].lifeTotal).toBe(20)
    })

    it('Brigid makes a Kithkin as it enters or transforms into it; Brigid, Doun\'s Mind taps for X of one color', () => {
      const game = table()
      const brigid = game.put(1, "Brigid, Clachan's Heart // Brigid, Doun's Mind", 'brigid')
      game.enters(brigid); game.drain()
      const kithkin = () => game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Kithkin')
      expect(kithkin()).toHaveLength(1)
      game.firstMain(['pay'])
      expect(brigid.isTransformed).toBe(true)
      game.put(1, 'Grizzly Bears', 'bears')
      game.seats[0].manaCounters = none()
      game.state.step = 'precombatMain'
      game.fresh(brigid)
      const tapped = game.act('brigid', 0, { color: 'white' })
      expect(tapped.ok, tapped.error).toBe(true)
      game.drain()
      // Two other creatures: the Kithkin and the Bears.
      expect(game.seats[0].manaCounters).toMatchObject({ white: 2, green: 0 })
      brigid.rotation = 0
      game.firstMain(['pay'])
      expect(brigid.isTransformed).toBe(false)
      expect(kithkin()).toHaveLength(2)
    })

    it('Vildin-Pack Alpha may transform a Werewolf you control as it enters', () => {
      const game = table()
      const bandit = game.put(1, 'Geier Reach Bandit // Vildin-Pack Alpha', 'bandit')
      expect(game.view(bandit).keywords).toContain('Haste')
      bandit.isTransformed = true
      const rider = game.put(1, 'Breakneck Rider // Neck Breaker', 'rider')
      game.enters(rider); game.drain(['no'])
      expect(rider.isTransformed === true).toBe(false)
      game.enters(rider); game.drain(['yes'])
      expect(rider.isTransformed).toBe(true)
      const theirs = game.put(2, 'Breakneck Rider // Neck Breaker', 'their-rider')
      game.trigger([{ type: 'permanent-entered', cardId: 'their-rider', seatId: 2, cardName: theirs.name, typeLine: theirs.type_line }])
      expect(game.state.stack).toHaveLength(0)
    })

    it('Soulcipher Board enters with three omen counters, loses one per creature card into your graveyard, and transforms at none', () => {
      const game = table()
      game.library(['Grizzly Bears', 'Island', 'Hill Giant', 'Island', 'Island'])
      game.castAll('Soulcipher Board // Cipherbound Spirit', 'board')
      const board = game.onBattlefield(1, 'board')
      expect(getCounterAmount(board, 'omen')).toBe(3)
      game.seats[0].manaCounters = full()
      expect(game.act('board', 0).ok).toBe(true)
      game.drain(['lib-1'])
      expect(getCounterAmount(board, 'omen')).toBe(3)
      expect(game.ids(game.seats[0].mainDeck).at(-1)).toBe('lib-0')
      board.rotation = 0
      expect(game.act('board', 0).ok).toBe(true)
      game.drain(['lib-0'])
      expect(getCounterAmount(board, 'omen')).toBe(2)
      game.put(1, 'Hill Giant', 'g1', 'graveyardCards')
      game.put(2, 'Grizzly Bears', 'their-bears')
      game.castAll('Murder', 'm', { targetCardId: 'their-bears' })
      expect(getCounterAmount(board, 'omen')).toBe(2)
      game.put(1, 'Grizzly Bears', 'mine')
      game.castAll('Murder', 'm2', { targetCardId: 'mine' })
      expect(getCounterAmount(board, 'omen')).toBe(1)
      game.put(1, 'Grizzly Bears', 'mine2')
      game.castAll('Murder', 'm3', { targetCardId: 'mine2' })
      expect(board.isTransformed).toBe(true)
      game.seats[0].manaCounters = full()
      const hand = game.seats[0].handCards.length
      expect(game.act('board', 0).ok).toBe(true)
      game.drain()
      expect(game.seats[0].handCards).toHaveLength(hand + 1)
    })
  })
})

describe("tf4d-transforming", () => {
  // TF4D: authored transforming double-faced cards (`faces`): each front and back face played on real cards.
  const NAMES = ['Innocent Traveler // Malicious Invader', 'Wedding Announcement // Wedding Festivity',
    'Venat, Heart of Hydaelyn // Hydaelyn, the Mothercrystal', 'Grizzly Bears', 'Hill Giant', 'Island', 'Sol Ring',
    'Kenrith, the Returned King', 'Tuvasa the Sunlit', 'Raging Goblin']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const full = () => ({ white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 })
  function table() {
    const game = makeTable(cards)
    game.seats[0].mainDeck = Array.from({ length: 20 }, (_, index) => game.put(1, 'Island', `lib-${index}`, 'exileCards')); game.seats[0].exileCards = []
    const drain = (answers: string[] = []) => {
      const queue = [...answers]
      for (let guard = 0; guard < 60; guard += 1) {
        const choice = game.state.pendingKeywordChoice
        if (choice) {
          const options = (choice.decision?.options ?? choice.options ?? []).map((option: any) => String(option.value ?? option.id ?? option.cardId))
          const next = queue.shift()
          const answered: any = resolvePendingKeywordChoice(game.seats, game.state, choice.chooserSeatId, choice.decision?.type === 'chooseObjects'
            ? { values: next === undefined ? options.slice(0, 1) : next === '' ? [] : next.split(',') }
            : { value: next ?? options[0] ?? 'yes' }, getBattlefieldTriggeredAbilities)
          expect(answered.ok, answered.error).toBe(true)
          continue
        }
        if (!game.state.stack.length) break
        const resolved: any = resolveTopOfStack(game.seats, game.state, getBattlefieldTriggeredAbilities)
        expect(resolved.ok, resolved.error).toBe(true)
      }
      const sba: any = performStateBasedActions(game.seats, game.state)
      game.trigger(sba?.events ?? [])
      if (game.state.stack.length || game.state.pendingKeywordChoice) drain(queue)
    }
    const upkeep = (answers: string[] = []) => { advance(game, 'untap', 1); drain(answers) }
    const endStep = (answers: string[] = []) => { advance(game, 'postcombatMain', 1); expect(game.state.step).toBe('endStep'); drain(answers) }
    const fresh = (card: any) => { card.enteredTurnNumber = 0; game.state.cardsEnteredOrChangedControlThisTurn = [] }
    return { ...game, drain, upkeep, endStep, fresh }
  }

  describe('authored transforming cards (TF4D)', () => {
    it('Innocent Traveler transforms unless an opponent sacrifices a creature; Malicious Invader gets +2/+0 while an opponent controls a Human', () => {
      const game = table()
      const traveler = game.put(1, 'Innocent Traveler // Malicious Invader', 'traveler')
      game.put(2, 'Grizzly Bears', 'bears')
      game.upkeep(['yes', 'bears'])
      expect(game.onBattlefield(2, 'bears')).toBeUndefined()
      expect(traveler.isTransformed === true).toBe(false)
      game.put(2, 'Hill Giant', 'giant')
      game.upkeep(['no'])
      expect(traveler.isTransformed).toBe(true)
      expect(game.onBattlefield(2, 'giant')).toBeDefined()
      const base = game.view(traveler).power
      expect(game.view(traveler).keywords).toContain('Flying')
      game.put(2, 'Kenrith, the Returned King', 'human')
      expect(game.view(traveler).power).toBe(base + 2)
      // A Human you control doesn't count.
      game.seats[1].battlefieldCards = game.seats[1].battlefieldCards.filter((card: any) => card.id !== 'human')
      game.put(1, 'Kenrith, the Returned King', 'my-human')
      expect(game.view(traveler).power).toBe(base)
    })

    it('Wedding Announcement draws after two attackers, otherwise makes a Human, and transforms at three counters into an anthem', () => {
      const game = table()
      const wedding = game.put(1, 'Wedding Announcement // Wedding Festivity', 'wedding')
      const humans = () => game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Human')
      game.endStep()
      expect(getCounterAmount(wedding, 'invitation')).toBe(1)
      expect(humans()).toHaveLength(1)
      const bears = game.put(1, 'Grizzly Bears', 'bears'); const giant = game.put(1, 'Hill Giant', 'giant')
      game.fresh(bears)
      game.state.step = 'precombatMain'
      attack(game, 'bears', 'giant')
      game.drain()
      const hand = game.seats[0].handCards.length
      game.endStep()
      expect(game.seats[0].handCards).toHaveLength(hand + 1)
      expect(humans()).toHaveLength(1)
      expect(wedding.isTransformed === true).toBe(false)
      game.state.attackedCreatureEntriesThisTurn = []
      game.endStep()
      expect(humans()).toHaveLength(2)
      expect(wedding.isTransformed).toBe(true)
      expect(game.view(bears)).toMatchObject({ power: 3, toughness: 3 })
      expect(game.view(game.put(2, 'Grizzly Bears', 'their-bears'))).toMatchObject({ power: 2, toughness: 2 })
      expect(giant).toBeDefined()
    })

    it('Venat draws once a turn for legendary spells, exiles a nonland permanent and transforms; Hydaelyn blesses another creature', () => {
      const game = table()
      const venat = game.put(1, 'Venat, Heart of Hydaelyn // Hydaelyn, the Mothercrystal', 'venat')
      const hand = game.seats[0].handCards.length
      expect(game.cast(1, 'Kenrith, the Returned King', 'k1').ok).toBe(true)
      game.drain()
      expect(game.seats[0].handCards).toHaveLength(hand + 1)
      game.seats[0].manaCounters = full()
      expect(game.cast(1, 'Tuvasa the Sunlit', 't1').ok).toBe(true)
      game.drain()
      expect(game.seats[0].handCards).toHaveLength(hand + 1)
      game.seats[0].manaCounters = full()
      expect(game.cast(1, 'Raging Goblin', 'goblin').ok).toBe(true)
      game.drain()
      expect(game.seats[0].handCards).toHaveLength(hand + 1)
      game.put(2, 'Sol Ring', 'ring'); game.put(2, 'Island', 'land')
      game.seats[0].manaCounters = full()
      game.fresh(venat)
      game.state.prioritySeatId = 1
      expect((activateLandAbility(game.seats, game.state, 1, 'venat', 0, 'land') as any).ok).toBe(false)
      expect((activateLandAbility(game.seats, game.state, 1, 'venat', 0, 'ring') as any).ok).toBe(true)
      game.drain()
      expect(game.ids(game.seats[1].exileCards)).toContain('ring')
      expect(venat.isTransformed).toBe(true)
      expect(game.view(venat).keywords).toContain('Indestructible')
      const kenrith = game.onBattlefield(1, 'k1')
      const handBefore = game.seats[0].handCards.length
      advance(game, 'precombatMain', 1)
      game.drain(['k1'])
      expect(kenrith.plusOneCounters).toBe(1)
      expect(game.view(kenrith).keywords).toContain('Indestructible')
      expect(game.seats[0].handCards).toHaveLength(handBefore + 1)
      expect(game.state.continuousEffects.some((effect: any) => effect.duration === 'untilControllerNextTurn')).toBe(true)
    })
  })
})
