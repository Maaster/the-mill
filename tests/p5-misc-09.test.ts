// Consolidated test suite (21 original files).
import '../server/engine/index.mjs'
import { describe, beforeAll, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, getCardKeywordAbilitySummary, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { activateKeywordAbility, castSpell, activateLandAbility } from '../server/rules-engine.mjs'
import { familyTable } from './support/family-table'
import { loadCommanderCardMap } from './support/game-fixtures'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { attack, drain, toBlockers, offered, dealCombatDamage, settleToEndOfCombat } from './support/combat-table'
import { table as makeTable } from './support/c3-table'
import { getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { authoredByName, authoredByNames } from './support/authored-lookup'
const family = authoredByNames(["Dinosaurs on a Spaceship","Riftmarked Knight","Deep-Sea Kraken","Pardic Dragon","Nihilith"])
const __imp_family_1 = authoredByNames(["Suspend","Delay","Kang Prime","The Tenth Doctor","Wibbly-wobbly, Timey-wimey","All of History, All at Once","Time Beetle","The Eleventh Doctor","Sibylline Soothsayer","Wilfred Mott","Rose Tyler"])
const dust = authoredByName("Dust of Moments")
const __imp_family_2 = authoredByNames(["Aeon Chronicler","Benalish Commander","Fungal Behemoth","Detritivore"])
const __imp_family_3 = authoredByNames(["Tidewalker","Ravaging Riftwurm"])

describe("su1b-suspended-card-triggers", () => {
  // SU1B: abilities of suspended cards in exile: a time counter removed (each, the last), and "if this card is suspended".
  const OTHERS = ['Grizzly Bears', 'Island', 'Lightning Bolt', 'Raging Goblin', 'Timecrafting']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap([...(family as any[]).map((card) => card.name), ...OTHERS]) })
  const table = (): any => familyTable(cards)
  const exiled = (game: any, id: string, seatId = 1) => game.seats[seatId - 1].exileCards.find((card: any) => card.id === id)
  const suspend = (game: any, name: string, seatId = 1) => {
    const card = game.put(seatId, name, name, 'handCards')
    game.state.activeSeatId = seatId
    expect(activateKeywordAbility(game.seats, game.state, seatId, card.id, 'suspend').ok).toBe(true)
    game.state.activeSeatId = 1
    return card
  }
  // Seat 1's next upkeep: its suspend triggers (and what they set off) resolve; a pending free cast stays open.
  const upkeep = (game: any) => {
    game.state.turnNumber += 1
    game.step('untap')
    for (let guard = 0; guard < 20 && game.state.stack.length && !game.state.pendingKeywordChoice; guard += 1) game.resolve()
  }
  // Seat 2 casts Lightning Bolt at seat 1; the triggers it sets off are queued and resolved (answers for the choices).
  const opponentCasts = (game: any, answers: any[] = []) => {
    const result = game.castRaw(2, 'Lightning Bolt', `bolt-${Math.random()}`, { targetSeatId: 1 })
    expect(result.ok, result.error).toBe(true)
    game.trigger(result.events ?? [])
    game.drain(answers)
  }

  describe('SU1B time counters removed from a suspended card', () => {
    it('Dinosaurs on a Spaceship: a 2/2 flying, hasty Dinosaur for each counter removed while exiled; others get +1/+1, vigilance and trample', () => {
      const game: any = table()
      suspend(game, 'Dinosaurs on a Spaceship')
      expect(exiled(game, 'Dinosaurs on a Spaceship').timeCounters).toBe(4)
      expect(game.tokens(1, 'Dinosaur').length).toBe(0)
      upkeep(game)
      expect(exiled(game, 'Dinosaurs on a Spaceship').timeCounters).toBe(3)
      expect(game.tokens(1, 'Dinosaur').length).toBe(1)
      const token = game.tokens(1, 'Dinosaur')[0]
      expect(game.view(token).keywords).toEqual(expect.arrayContaining(['Flying', 'Haste']))
      for (const count of [2, 3, 4]) {
        upkeep(game)
        if (game.state.pendingKeywordChoice) break
        expect(game.tokens(1, 'Dinosaur').length).toBe(count)
      }
      // The last counter offers the free cast; its token trigger resolves too.
      expect(game.state.pendingKeywordChoice?.decision?.options).toEqual([expect.objectContaining({ id: 'Dinosaurs on a Spaceship', free: true })])
      const card = exiled(game, 'Dinosaurs on a Spaceship')
      const cast: any = castSpell(game.seats, game.state, 1, card.id, getCardSpellDefinition(card), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'effect' })
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(game.tokens(1, 'Dinosaur').length).toBe(4)
      // On the battlefield: other Dinosaurs get +1/+1 and vigilance and trample; it doesn't pump itself.
      expect(game.view(token)).toMatchObject({ power: 3, toughness: 3 })
      expect(game.view(token).keywords).toEqual(expect.arrayContaining(['Vigilance', 'Trample']))
      expect(game.view(game.find('Dinosaurs on a Spaceship'))).toMatchObject({ power: 7, toughness: 7 })
    })
    it('Dinosaurs on a Spaceship on the battlefield: a time counter removed from it there makes no token', () => {
      const game: any = table()
      const permanent = game.put(1, 'Dinosaurs on a Spaceship', 'dinos')
      permanent.timeCounters = 2
      game.put(1, 'Timecrafting', 'timecrafting', 'handCards')
      game.trigger([{ type: 'counter-removed', cardId: 'dinos', seatId: 1, counterType: 'time', amount: 1 }])
      game.drain()
      expect(game.tokens(1, 'Dinosaur').length).toBe(0)
    })
    it('Riftmarked Knight: a 2/2 black Knight with flanking, protection from white and haste only when the last counter comes off', () => {
      const game: any = table()
      suspend(game, 'Riftmarked Knight')
      upkeep(game)
      upkeep(game)
      expect(game.tokens(1, 'Knight').length).toBe(0)
      upkeep(game)
      // The free cast is offered; decline it (the card stays exiled) and let the Knight trigger resolve.
      expect(game.state.pendingKeywordChoice).toBeTruthy()
      game.drain(['decline'])
      const [knight] = game.tokens(1, 'Knight')
      expect(knight).toBeTruthy()
      expect(game.view(knight)).toMatchObject({ power: 2, toughness: 2 })
      expect(game.view(knight).keywords).toEqual(expect.arrayContaining(['Flanking', 'Protection from white', 'Haste']))
    })
  })

  describe('SU1B "if this card is suspended"', () => {
    it('Deep-Sea Kraken loses a counter when an opponent casts a spell, not when you do, and not once cast', () => {
      const game: any = table()
      suspend(game, 'Deep-Sea Kraken')
      expect(exiled(game, 'Deep-Sea Kraken').timeCounters).toBe(9)
      opponentCasts(game)
      expect(exiled(game, 'Deep-Sea Kraken').timeCounters).toBe(8)
      const mine = game.cast('Lightning Bolt', { targetSeatId: 2 })
      expect(mine.ok, mine.error).toBe(true)
      game.trigger(mine.events ?? [])
      game.drain()
      expect(exiled(game, 'Deep-Sea Kraken').timeCounters).toBe(8)
      // On the battlefield it no longer triggers, and it can't be blocked.
      const other = table()
      other.put(1, 'Deep-Sea Kraken', 'kraken')
      opponentCasts(other)
      expect(other.state.stack.length).toBe(0)
      expect(other.view(other.find('kraken')).keywords).toContain("Can't be blocked")
    })
    it('Deep-Sea Kraken: the opponent\'s spell that removes the last counter lets you cast it free', () => {
      const game: any = table()
      suspend(game, 'Deep-Sea Kraken')
      exiled(game, 'Deep-Sea Kraken').timeCounters = 1
      const result = game.castRaw(2, 'Lightning Bolt', 'bolt', { targetSeatId: 1 })
      game.trigger(result.events ?? [])
      for (let guard = 0; guard < 10 && game.state.stack.length && !game.state.pendingKeywordChoice; guard += 1) game.resolve()
      expect(exiled(game, 'Deep-Sea Kraken').timeCounters ?? 0).toBe(0)
      expect(game.state.pendingKeywordChoice?.decision?.options).toEqual([expect.objectContaining({ id: 'Deep-Sea Kraken', free: true })])
    })
    it('Pardic Dragon: the opponent who cast a spell may put a time counter on it', () => {
      const game: any = table()
      suspend(game, 'Pardic Dragon')
      expect(exiled(game, 'Pardic Dragon').timeCounters).toBe(2)
      const result = game.castRaw(2, 'Lightning Bolt', 'bolt', { targetSeatId: 1 })
      game.trigger(result.events ?? [])
      game.resolve()
      expect(game.choice()?.chooserSeatId).toBe(2)
      game.drain(['yes'])
      expect(exiled(game, 'Pardic Dragon').timeCounters).toBe(3)
      const declined = game.castRaw(2, 'Lightning Bolt', 'bolt-2', { targetSeatId: 1 })
      game.trigger(declined.events ?? [])
      game.drain(['no'])
      expect(exiled(game, 'Pardic Dragon').timeCounters).toBe(3)
    })
    it('Pardic Dragon on the battlefield: flying, {R}: +1/+0', () => {
      const game: any = table()
      game.put(1, 'Pardic Dragon', 'dragon')
      expect(game.view(game.find('dragon')).keywords).toContain('Flying')
      game.act('dragon')
      expect(game.view(game.find('dragon')).power).toBe(5)
    })
    it('Nihilith: you may remove a counter when a card goes to an opponent\'s graveyard, not yours', () => {
      const game: any = table()
      suspend(game, 'Nihilith')
      expect(exiled(game, 'Nihilith').timeCounters).toBe(7)
      opponentCasts(game, ['yes'])
      // The resolved Lightning Bolt went to its owner's (the opponent's) graveyard.
      expect(exiled(game, 'Nihilith').timeCounters).toBe(6)
      opponentCasts(game, ['no'])
      expect(exiled(game, 'Nihilith').timeCounters).toBe(6)
      const mine = game.cast('Lightning Bolt', { targetSeatId: 2 })
      game.trigger(mine.events ?? [])
      game.drain()
      expect(exiled(game, 'Nihilith').timeCounters).toBe(6)
    })
  })
})

describe("su1c-time-counters-and-time-travel", () => {
  const family = __imp_family_1
  // SU1C: exiling a card with time counters so that it gains suspend, and time travel.
  const OTHERS = ['Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Island', 'Lightning Bolt', 'Rift Bolt', 'Gargadon', 'Divination', 'Ornithopter', 'Llanowar Elves']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap([...(family as any[]).map((card) => card.name), ...OTHERS]) })
  const table = (): any => familyTable(cards)
  const exiled = (game: any, id: string, seatId = 1) => game.seats[seatId - 1].exileCards.find((card: any) => card.id === id)
  const library = (game: any, seatId: number, names: string[]) => {
    // The first name ends up on top.
    game.seats[seatId - 1].mainDeck = names.slice().reverse().map((name, index) => ({ ...structuredClone(cards.get(name)), id: `lib-${index}-${name}`, ownerSeatId: seatId }))
  }
  const topId = (name: string, index: number, count: number) => `lib-${count - 1 - index}-${name}`
  const suspendFromHand = (game: any, name: string, id = name) => {
    const card = game.put(1, name, id, 'handCards')
    expect(activateKeywordAbility(game.seats, game.state, 1, card.id, 'suspend').ok).toBe(true)
  }
  const ready = (game: any, id: string) => {
    game.find(id).enteredTurnNumber = 0
    game.state.cardsEnteredOrChangedControlThisTurn = []
  }

  describe('SU1C exiled with time counters, gains suspend', () => {
    it('Suspend exiles target creature with two time counters; it gains suspend and its owner can cast it later', () => {
      const game: any = table()
      game.put(2, 'Hill Giant', 'giant')
      game.run('Suspend', { targetCardId: 'giant' })
      expect(game.find('giant')).toBeUndefined()
      expect(exiled(game, 'giant', 2)).toMatchObject({ timeCounters: 2, suspendInExile: true, suspendControllerSeatId: 2, suspendGrantedInExile: true })
      // Its owner's upkeep removes the counters, not seat 1's.
      game.state.turnNumber += 1
      game.step('untap')
      game.drain()
      expect(exiled(game, 'giant', 2).timeCounters).toBe(2)
      game.state.turnNumber += 1
      game.step('untap', 2)
      for (let guard = 0; guard < 10 && game.state.stack.length && !game.state.pendingKeywordChoice; guard += 1) game.resolve()
      expect(exiled(game, 'giant', 2).timeCounters).toBe(1)
      // A token is exiled and ceases to exist.
      const other = table()
      other.put(2, 'Grizzly Bears', 'token-bears').isToken = true
      other.run('Suspend', { targetCardId: 'token-bears' })
      expect(exiled(other, 'token-bears', 2)).toBeUndefined()
      expect(other.cast('Suspend', {}).ok).toBe(false)
    })
    it('Delay counters a spell and exiles it with three time counters; it gains suspend', () => {
      const game: any = table()
      const bolt = game.castRaw(2, 'Lightning Bolt', 'bolt', { targetSeatId: 1 })
      expect(bolt.ok, bolt.error).toBe(true)
      const stackId = game.state.stack[0].id
      const delay = game.cast('Delay', { targetStackObjectId: stackId, stackObjectId: stackId })
      expect(delay.ok, delay.error).toBe(true)
      game.resolve()
      expect(game.seats[0].lifeTotal).toBe(20)
      expect(game.zone(2, 'graveyardCards')).not.toContain('bolt')
      expect(exiled(game, 'bolt', 2)).toMatchObject({ timeCounters: 3, suspendInExile: true, suspendControllerSeatId: 2 })
      // A card with suspend keeps its own (it doesn't gain it).
      const other = table()
      other.state.activeSeatId = 2
      expect(other.castRaw(2, 'Rift Bolt', 'rift', { targetSeatId: 1 }).ok).toBe(true)
      other.cast('Delay', { targetStackObjectId: other.state.stack[0].id, stackObjectId: other.state.stack[0].id })
      other.resolve()
      expect(exiled(other, 'rift', 2)).toMatchObject({ timeCounters: 3, suspendInExile: true, suspendGrantedInExile: false })
    })
    it('Kang Prime: flying; enters or attacks: exiles from the top until a nonland card, which gets two counters and suspend', () => {
      const game: any = table()
      library(game, 1, ['Island', 'Island', 'Grizzly Bears', 'Serra Angel'])
      game.run('Kang Prime')
      expect(game.view(game.find('Kang Prime-spell')).keywords).toContain('Flying')
      expect(game.zone(1, 'exileCards')).toEqual(expect.arrayContaining([topId('Island', 0, 4), topId('Island', 1, 4)]))
      expect(exiled(game, topId('Grizzly Bears', 2, 4))).toMatchObject({ timeCounters: 2, suspendInExile: true })
      expect(exiled(game, topId('Island', 0, 4)).suspendInExile).toBeUndefined()
      expect(game.seats[0].mainDeck.map((card: any) => card.name)).toEqual(['Serra Angel'])
      ready(game, 'Kang Prime-spell')
      game.attack('Kang Prime-spell')
      game.drain()
      expect(exiled(game, topId('Serra Angel', 3, 4))).toMatchObject({ timeCounters: 2, suspendInExile: true })
    })
    it('The Tenth Doctor: whenever you attack, a nonland card from the top is exiled with three counters; {7}: time travel three times, as a sorcery', () => {
      const game: any = table()
      library(game, 1, ['Island', 'Divination'])
      game.put(1, 'The Tenth Doctor', 'doctor')
      game.put(1, 'Grizzly Bears', 'bears')
      ready(game, 'doctor')
      ready(game, 'bears')
      // Attacking with another creature is enough ("whenever you attack").
      game.attack('bears')
      game.drain()
      expect(exiled(game, topId('Divination', 1, 2))).toMatchObject({ timeCounters: 3, suspendInExile: true })
      // An opponent's attack doesn't trigger it.
      const other = table()
      other.put(1, 'The Tenth Doctor', 'doctor')
      other.put(2, 'Grizzly Bears', 'their-bears')
      ready(other, 'their-bears')
      library(other, 1, ['Divination'])
      other.attackAs(2, 'their-bears')
      other.drain()
      expect(other.zone(1, 'exileCards')).toEqual([])
      // Timey-Wimey: three time travels on a suspended card, removing three counters; not with a spell on the stack.
      const third = table()
      third.put(1, 'The Tenth Doctor', 'doctor')
      suspendFromHand(third, 'Gargadon')
      third.state.stack = [{ id: 'other', kind: 'triggeredAbility', controllerSeatId: 2, instructions: [] }]
      expect(third.activate('doctor').ok).toBe(false)
      third.state.stack = []
      third.act('doctor', {}, ['remove', 'remove', 'remove'])
      expect(exiled(third, 'Gargadon').timeCounters).toBe(1)
    })
  })

  describe('SU1C time travel', () => {
    it('Wibbly-wobbly, Timey-wimey: time travel (add to one card, remove from another, leave a third), then draw', () => {
      const game: any = table()
      suspendFromHand(game, 'Gargadon')
      suspendFromHand(game, 'Rift Bolt')
      const permanent = game.put(1, 'Grizzly Bears', 'bears')
      permanent.timeCounters = 2
      // An opponent's permanent with a time counter isn't offered.
      game.put(2, 'Hill Giant', 'giant').timeCounters = 1
      const hand = game.seats[0].handCards.length
      game.run('Wibbly-wobbly, Timey-wimey', {}, {}, ['add', 'leave', 'remove'])
      expect(game.seats[0].handCards.length).toBe(hand + 1)
      expect(game.find('bears').timeCounters).toBe(3)
      expect(exiled(game, 'Gargadon').timeCounters).toBe(4)
      expect(game.find('giant').timeCounters).toBe(1)
    })
    it('Wibbly-wobbly: removing the last counter of a suspended card offers its free cast', () => {
      const game: any = table()
      suspendFromHand(game, 'Rift Bolt')
      const result = game.cast('Wibbly-wobbly, Timey-wimey')
      expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? [])
      game.resolve()
      const answered = game.answer(1, { value: 'remove' })
      // The table's answer doesn't queue the triggers of the events it returns (the server does).
      game.trigger(answered.events ?? [])
      for (let guard = 0; guard < 10 && game.state.stack.length && !game.state.pendingKeywordChoice; guard += 1) game.resolve()
      expect(game.state.pendingKeywordChoice?.decision?.options).toEqual([expect.objectContaining({ id: 'Rift Bolt', free: true })])
    })
    it('All of History, All at Once: storm copies time travel too', () => {
      const game: any = table()
      suspendFromHand(game, 'Gargadon')
      game.state.spellsCastThisTurn = undefined
      const bolt = game.castRaw(1, 'Lightning Bolt', 'bolt', { targetSeatId: 2 })
      expect(bolt.ok).toBe(true)
      game.drain()
      // One spell before it: the copy and the original each time travel.
      game.run('All of History, All at Once', {}, {}, ['remove', 'remove'])
      expect(exiled(game, 'Gargadon').timeCounters).toBe(2)
    })
    it('Time Beetle: skulk; combat damage to a player: time travel', () => {
      const game: any = table()
      game.put(1, 'Time Beetle', 'beetle')
      ready(game, 'beetle')
      expect(game.view(game.find('beetle')).keywords).toContain('Skulk')
      suspendFromHand(game, 'Gargadon')
      game.attack('beetle')
      game.dealCombatDamage()
      game.drain(['remove'])
      expect(exiled(game, 'Gargadon').timeCounters).toBe(3)
    })
  })

  describe('SU1C other time counter cards', () => {
    it('The Eleventh Doctor: after combat damage you may exile a card from your hand with counters equal to its mana value', () => {
      const game: any = table()
      game.put(1, 'The Eleventh Doctor', 'doctor')
      ready(game, 'doctor')
      game.put(1, 'Serra Angel', 'angel', 'handCards')
      game.attack('doctor')
      game.dealCombatDamage()
      game.drain(['angel'])
      expect(exiled(game, 'angel')).toMatchObject({ timeCounters: 5, suspendInExile: true, suspendGrantedInExile: true })
      // Declining exiles nothing.
      const other = table()
      other.put(1, 'The Eleventh Doctor', 'doctor')
      ready(other, 'doctor')
      other.put(1, 'Serra Angel', 'angel', 'handCards')
      other.attack('doctor')
      other.dealCombatDamage()
      other.drain(['decline'])
      expect(other.zone(1, 'handCards')).toContain('angel')
    })
    it('The Eleventh Doctor: {2}: target creature with power 3 or less can\'t be blocked this turn', () => {
      const game: any = table()
      game.put(1, 'The Eleventh Doctor', 'doctor')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Serra Angel', 'angel')
      expect(game.activate('doctor', { targetCardId: 'angel' }).ok).toBe(false)
      game.act('doctor', { targetCardId: 'bears' })
      expect(game.view(game.find('bears')).keywords).toContain("Can't be blocked")
    })
    it('Sibylline Soothsayer exiles the first nonland card with mana value 3 or more with three counters; the rest go to the bottom', () => {
      const game: any = table()
      library(game, 1, ['Island', 'Llanowar Elves', 'Hill Giant', 'Serra Angel'])
      game.run('Sibylline Soothsayer')
      expect(exiled(game, topId('Hill Giant', 2, 4))).toMatchObject({ timeCounters: 3, suspendInExile: true })
      expect(game.seats[0].mainDeck.at(-1).name).toBe('Serra Angel')
      expect(game.seats[0].mainDeck.slice(0, 2).map((card: any) => card.name).sort()).toEqual(['Island', 'Llanowar Elves'])
    })
    it('Wilfred Mott: a time counter each upkeep, then may put a nonland permanent with mana value 3 or less from the top X onto the battlefield', () => {
      const game: any = table()
      game.put(1, 'Wilfred Mott', 'mott')
      library(game, 1, ['Grizzly Bears', 'Serra Angel', 'Island'])
      game.state.turnNumber += 1
      game.step('untap')
      // X is 1: only Grizzly Bears is looked at; it can be put onto the battlefield.
      game.drain([topId('Grizzly Bears', 0, 3)])
      expect(game.find('mott').timeCounters).toBe(1)
      expect(game.seats[0].battlefieldCards.map((card: any) => card.name)).toContain('Grizzly Bears')
      // X is 2: Serra Angel (mana value 5) and the Island aren't offered; both go to the bottom.
      game.state.turnNumber += 1
      game.step('untap')
      game.resolve()
      expect(game.choice()).toBeFalsy()
      expect(game.find('mott').timeCounters).toBe(2)
      expect(game.seats[0].battlefieldCards.map((card: any) => card.name)).not.toContain('Serra Angel')
      expect(game.seats[0].mainDeck.map((card: any) => card.name).sort()).toEqual(['Island', 'Serra Angel'])
    })
    it('Rose Tyler gets +1/+1 per time counter; attacking adds one per suspended card and other permanent with a time counter', () => {
      const game: any = table()
      game.put(1, 'Rose Tyler', 'rose')
      ready(game, 'rose')
      suspendFromHand(game, 'Gargadon')
      game.put(1, 'Grizzly Bears', 'bears').timeCounters = 1
      game.put(2, 'Hill Giant', 'giant').timeCounters = 1
      expect(game.view(game.find('rose'))).toMatchObject({ power: 2, toughness: 2 })
      game.attack('rose')
      game.drain()
      expect(game.find('rose').timeCounters).toBe(2)
      expect(game.view(game.find('rose'))).toMatchObject({ power: 4, toughness: 4 })
    })
  })
})

describe("su1d-dust-of-moments", () => {
  // SU1D: Dust of Moments on permanents with time counters and suspended cards of both players.
  const OTHERS = ['Grizzly Bears', 'Hill Giant', 'Gargadon', 'Rift Bolt', 'Aven Riftwatcher']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap([(dust as any).name, ...OTHERS]) })
  const table = (): any => familyTable(cards)
  const exiled = (game: any, seatId: number, id: string) => game.seats[seatId - 1].exileCards.find((card: any) => card.id === id)
  const setUp = () => {
    const game: any = table()
    game.put(1, 'Grizzly Bears', 'bears').timeCounters = 3
    game.put(2, 'Hill Giant', 'giant').timeCounters = 1
    game.put(2, 'Grizzly Bears', 'plain')
    const gargadon = game.put(1, 'Gargadon', 'gargadon', 'handCards')
    expect(activateKeywordAbility(game.seats, game.state, 1, gargadon.id, 'suspend').ok).toBe(true)
    Object.assign(game.state, { activeSeatId: 2, prioritySeatId: 2 })
    const bolt = game.put(2, 'Rift Bolt', 'rift', 'handCards')
    expect(activateKeywordAbility(game.seats, game.state, 2, bolt.id, 'suspend').ok).toBe(true)
    Object.assign(game.state, { activeSeatId: 1, prioritySeatId: 1 })
    return game
  }

  describe('SU1D Dust of Moments', () => {
    it('first mode: two time counters off each permanent and each suspended card, any controller', () => {
      const game: any = setUp()
      // Rift Bolt's last counter comes off: its owner (seat 2) is offered the free cast and declines.
      game.run('Dust of Moments', {}, { modeIndexes: [0] }, ['decline'])
      expect(game.find('bears').timeCounters).toBe(1)
      expect(game.find('giant').timeCounters ?? 0).toBe(0)
      expect(exiled(game, 1, 'gargadon').timeCounters).toBe(2)
      expect(exiled(game, 2, 'rift')?.timeCounters ?? 0).toBe(0)
    })
    it('second mode: two time counters on each permanent with one and each suspended card; none on a permanent without', () => {
      const game: any = setUp()
      game.run('Dust of Moments', {}, { modeIndexes: [1] })
      expect(game.find('bears').timeCounters).toBe(5)
      expect(game.find('giant').timeCounters).toBe(3)
      expect(game.find('plain').timeCounters ?? 0).toBe(0)
      expect(exiled(game, 1, 'gargadon').timeCounters).toBe(6)
      expect(exiled(game, 2, 'rift').timeCounters).toBe(3)
    })
    it('a vanishing permanent losing its last counters to Dust of Moments is sacrificed', () => {
      const game: any = table()
      const aven = game.put(1, 'Aven Riftwatcher', 'aven')
      aven.timeCounters = 2
      game.run('Dust of Moments', {}, { modeIndexes: [0] })
      expect(game.find('aven')).toBeUndefined()
    })
  })
})

describe("su1d-suspend-x-creatures", () => {
  const family = __imp_family_2
  // SU1D: Suspend X (X can't be 0), the creatures' characteristic-defining P/T, and their exiled-counter triggers.
  const OTHERS = ['Grizzly Bears', 'Island', 'Elite Vanguard', 'Steam Vents', 'Forest', 'Gargadon']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap([...(family as any[]).map((card) => card.name), ...OTHERS]) })
  const table = (): any => familyTable(cards)
  const exiled = (game: any, id: string) => game.seats[0].exileCards.find((card: any) => card.id === id)
  const noMana = (game: any) => { for (const color of Object.keys(game.seats[0].manaCounters)) game.seats[0].manaCounters[color] = 0 }
  const suspendX = (game: any, name: string, x: number | undefined) => {
    const card = game.put(1, name, name, 'handCards')
    return activateKeywordAbility(game.seats, game.state, 1, card.id, 'suspend', undefined, [], [], undefined, [], undefined, undefined, undefined, undefined, x) as any
  }
  const upkeep = (game: any) => {
    game.state.turnNumber += 1
    game.step('untap')
    for (let guard = 0; guard < 20 && game.state.stack.length && !game.state.pendingKeywordChoice; guard += 1) game.resolve()
  }

  describe('SU1D Suspend X', () => {
    it('Aeon Chronicler: X can\'t be 0, X is added to the cost; X time counters; each removal draws; cast free with haste; P/T is the hand size', () => {
      const game: any = table()
      expect(getCardKeywordAbilitySummary(cards.get('Aeon Chronicler')).suspend).toMatchObject({ amountX: true, manaCost: { generic: 3, blue: 1 } })
      expect(suspendX(game, 'Aeon Chronicler', 0).ok).toBe(false)
      expect(suspendX(game, 'Aeon Chronicler', undefined).ok).toBe(false)
      noMana(game)
      game.seats[0].manaCounters.blue = 1
      game.seats[0].manaCounters.colorless = 4
      // {2}{3}{U} is six mana; five isn't enough.
      expect(suspendX(game, 'Aeon Chronicler', 2).ok).toBe(false)
      game.seats[0].manaCounters.colorless = 5
      expect(suspendX(game, 'Aeon Chronicler', 2).ok).toBe(true)
      expect(game.seats[0].manaCounters).toMatchObject({ blue: 0, colorless: 0 })
      expect(exiled(game, 'Aeon Chronicler')).toMatchObject({ timeCounters: 2, suspendInExile: true })
      game.seats[0].mainDeck.push(...Array.from({ length: 6 }, (_, index) => ({ ...structuredClone(cards.get('Island')), id: `draw-${index}`, ownerSeatId: 1 })))
      const hand = game.seats[0].handCards.length
      upkeep(game)
      expect(game.seats[0].handCards.length).toBe(hand + 1)
      upkeep(game)
      // The last counter: its draw trigger and the free cast offer.
      const card = exiled(game, 'Aeon Chronicler')
      const cast: any = castSpell(game.seats, game.state, 1, card.id, getCardSpellDefinition(card), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'effect' })
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(game.seats[0].handCards.length).toBe(hand + 2)
      const permanent = game.find('Aeon Chronicler')
      const view: any = deriveCardCharacteristics(permanent, game.state.continuousEffects, game.seats, game.state)
      expect(view.keywords).toContain('Haste')
      expect([view.power, view.toughness]).toEqual([game.seats[0].handCards.length, game.seats[0].handCards.length])
    })
    it('Suspend with a number keeps its fixed count and refuses an X', () => {
      const game: any = table()
      expect(suspendX(game, 'Gargadon', 3).ok).toBe(false)
      expect(suspendX(game, 'Gargadon', undefined).ok).toBe(true)
      expect(exiled(game, 'Gargadon').timeCounters).toBe(4)
    })
    it('Benalish Commander: a Soldier token for each counter removed while exiled; P/T counts Soldiers you control', () => {
      const game: any = table()
      expect(suspendX(game, 'Benalish Commander', 3).ok).toBe(true)
      upkeep(game)
      upkeep(game)
      expect(game.tokens(1, 'Soldier').length).toBe(2)
      game.put(1, 'Elite Vanguard', 'vanguard')
      game.put(2, 'Elite Vanguard', 'theirs')
      const commander = game.put(1, 'Benalish Commander', 'commander')
      // Two tokens, Elite Vanguard and itself (a Soldier); not the opponent's.
      expect(game.view(commander)).toMatchObject({ power: 4, toughness: 4 })
    })
    it('Fungal Behemoth: you may put a +1/+1 counter on target creature for each counter removed; P/T counts +1/+1 counters on your creatures', () => {
      const game: any = table()
      game.put(1, 'Grizzly Bears', 'bears')
      expect(suspendX(game, 'Fungal Behemoth', 3).ok).toBe(true)
      game.state.turnNumber += 1
      game.step('untap')
      game.drain(['bears', 'yes'])
      expect(game.find('bears').plusOneCounters ?? game.find('bears').counters?.['+1/+1']).toBe(1)
      game.state.turnNumber += 1
      game.step('untap')
      game.drain(['bears', 'no'])
      expect(game.find('bears').plusOneCounters ?? game.find('bears').counters?.['+1/+1']).toBe(1)
      const behemoth = game.put(1, 'Fungal Behemoth', 'behemoth')
      game.put(2, 'Grizzly Bears', 'theirs')
      game.find('theirs').plusOneCounters = 3
      expect(game.view(behemoth)).toMatchObject({ power: 1, toughness: 1 })
    })
    it('Detritivore: destroy target nonbasic land for each counter removed; P/T counts nonbasic lands in opponents\' graveyards', () => {
      const game: any = table()
      game.put(2, 'Steam Vents', 'vents')
      game.put(2, 'Forest', 'forest')
      expect(suspendX(game, 'Detritivore', 2).ok).toBe(true)
      game.state.turnNumber += 1
      game.step('untap')
      // The suspend trigger removes a counter; Detritivore's trigger asks for its target: only the nonbasic land is legal.
      game.resolve()
      expect(game.offered()).toContain('vents')
      expect(game.offered()).not.toContain('forest')
      game.drain(['vents'])
      expect(game.find('vents')).toBeUndefined()
      expect(game.find('forest')).toBeTruthy()
      const detritivore = game.put(1, 'Detritivore', 'detritivore')
      game.put(1, 'Steam Vents', 'my-vents', 'graveyardCards')
      expect(game.view(detritivore)).toMatchObject({ power: 1, toughness: 1 })
    })
  })
})

describe("su1e-vanishing-entry-counters", () => {
  const family = __imp_family_3
  // SU1E: Vanishing creatures with entry time counters: counted (Tidewalker) and from a kicker (Ravaging Riftwurm).
  const OTHERS = ['Island', 'Forest']
  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap([...(family as any[]).map((card) => card.name), ...OTHERS])
    // The fixture map leaves out the catalog's keyword values (Vanishing 2).
    cards.get('Ravaging Riftwurm').keywordValues = { Vanishing: 2 }
  })
  const table = (): any => familyTable(cards)
  const upkeep = (game: any) => {
    game.state.turnNumber += 1
    game.step('untap')
    game.drain()
  }

  describe('SU1E Vanishing with entry time counters', () => {
    it('Tidewalker enters with a time counter per Island you control; its P/T is its time counters; vanishing removes one each upkeep and sacrifices it', () => {
      const game: any = table()
      game.put(1, 'Island', 'island-1')
      game.put(1, 'Island', 'island-2')
      game.put(1, 'Forest', 'forest')
      game.put(2, 'Island', 'their-island')
      game.run('Tidewalker')
      const id = 'Tidewalker-spell'
      expect(game.find(id).timeCounters).toBe(2)
      expect(game.view(game.find(id))).toMatchObject({ power: 2, toughness: 2 })
      upkeep(game)
      expect(game.find(id).timeCounters).toBe(1)
      expect(game.view(game.find(id))).toMatchObject({ power: 1, toughness: 1 })
      upkeep(game)
      expect(game.find(id)).toBeUndefined()
      expect(game.zone(1, 'graveyardCards')).toContain(id)
    })
    it('Tidewalker with no Islands enters with no counters and dies as a 0/0', () => {
      const game: any = table()
      game.run('Tidewalker')
      expect(game.find('Tidewalker-spell')).toBeUndefined()
      expect(game.zone(1, 'graveyardCards')).toContain('Tidewalker-spell')
    })
    it('Ravaging Riftwurm: two time counters, five when kicked', () => {
      const game: any = table()
      game.run('Ravaging Riftwurm')
      expect(game.find('Ravaging Riftwurm-spell').timeCounters).toBe(2)
      const kicked = table()
      const cast = kicked.cast('Ravaging Riftwurm', {}, { costs: { optional: ['kicker'] } })
      expect(cast.ok, cast.error).toBe(true)
      kicked.drain()
      expect(kicked.find('Ravaging Riftwurm-spell').timeCounters).toBe(5)
      upkeep(kicked)
      expect(kicked.find('Ravaging Riftwurm-spell').timeCounters).toBe(4)
    })
  })
})

describe("u1a-first-names", () => {
  // U1A: Rune of Speed, Phelddagrif.
  const NAMES = ['Rune of Speed', 'Phelddagrif', 'Grizzly Bears', 'Bonesplitter']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const keywords = (game: any, id: string) => JSON.stringify(game.view(game.find(id)).keywords ?? [])

  describe('U1A Rune of Speed', () => {
    it('draws on entering and gives +1/+0 and haste to an enchanted creature', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears')
      const hand = game.zone(1, 'handCards').length
      game.run('Rune of Speed', { targetCardId: 'bears' })
      expect(game.zone(1, 'handCards').length).toBe(hand + 1)
      expect(game.view(game.find('bears'))).toMatchObject({ power: 3, toughness: 2 })
      expect(keywords(game, 'bears')).toContain('Haste')
    })
    it('on an Equipment, the equipped creature gets +1/+0 and haste; an unequipped Equipment changes nothing', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Bonesplitter', 'bone')
      game.run('Rune of Speed', { targetCardId: 'bone' })
      expect(game.view(game.find('bears'))).toMatchObject({ power: 2 })
      expect(keywords(game, 'bears')).not.toContain('Haste')
      const plain = familyTable(cards) as any
      plain.put(1, 'Grizzly Bears', 'bears')
      plain.put(1, 'Bonesplitter', 'bone').attachedToCardId = 'bears'
      game.find('bone').attachedToCardId = 'bears'
      expect(game.view(game.find('bears')).power).toBe(plain.view(plain.find('bears')).power + 1)
      expect(keywords(game, 'bears')).toContain('Haste')
    })
  })

  describe('U1A Phelddagrif', () => {
    it('{G}: trample and the opponent gets a Hippo', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Phelddagrif', 'phel')
      game.act('phel', { index: 0, targetSeatId: 2 })
      expect(keywords(game, 'phel')).toContain('Trample')
      expect(game.tokens(2, 'Hippo').length).toBe(1)
      expect(game.tokens(1, 'Hippo').length).toBe(0)
    })
    it('{W}: flying and the opponent gains 2 life', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Phelddagrif', 'phel')
      game.act('phel', { index: 1, targetSeatId: 2 })
      expect(keywords(game, 'phel')).toContain('Flying')
      expect(game.seats[1].lifeTotal).toBe(22)
      expect(game.seats[0].lifeTotal).toBe(20)
    })
    it('{U}: returns to hand and the opponent may draw (yes and no)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Phelddagrif', 'phel')
      const hand = game.zone(2, 'handCards').length
      game.act('phel', { index: 2, targetSeatId: 2 }, ['yes'])
      expect(game.find('phel')).toBeUndefined()
      expect(game.zone(1, 'handCards')).toContain('phel')
      expect(game.zone(2, 'handCards').length).toBe(hand + 1)
      const declined = familyTable(cards) as any
      declined.put(1, 'Phelddagrif', 'phel')
      declined.act('phel', { index: 2, targetSeatId: 2 }, ['no'])
      expect(declined.zone(2, 'handCards').length).toBe(hand)
    })
  })
})

describe("u1a-shuffle-and-prevent", () => {
  const NAMES = ['Dwell on the Past', 'Stream of Consciousness', 'Krosan Reclamation', "Memory's Journey", 'Remedy', 'Grizzly Bears', 'Shock', 'Forest']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const spent = (game: any, seatId = 1) => 120 - Object.values(game.seats[seatId - 1].manaCounters).reduce((sum: number, n: any) => sum + n, 0)

  describe('U1A shuffle graveyard cards into the library', () => {
    const FAMILY: [string, number, number][] = [['Dwell on the Past', 4, 1], ['Stream of Consciousness', 4, 2], ['Krosan Reclamation', 2, 2], ["Memory's Journey", 3, 2]]
    for (const [name, max, cost] of FAMILY) {
      it(`${name}: up to ${max} cards of the target player's graveyard`, () => {
        const game = familyTable(cards) as any
        const ids = Array.from({ length: max + 1 }, (_, i) => `g${i}`)
        for (const id of ids) game.put(2, 'Shock', id, 'graveyardCards')
        game.put(1, 'Shock', 'mine', 'graveyardCards')
        const deck = game.zone(2, 'mainDeck').length
        // a card from another graveyard than the player's is refused; so is one card too many
        expect(game.cast(name, { targetGroups: [{ seatId: 2 }, { cardIds: ['mine'] }] }).ok).toBe(false)
        expect(game.cast(name, { targetGroups: [{ seatId: 2 }, { cardIds: ids }] }).ok).toBe(false)
        game.mana()
        game.run(name, { targetGroups: [{ seatId: 2 }, { cardIds: ids.slice(0, max) }] })
        expect(spent(game)).toBe(cost)
        expect(game.zone(2, 'graveyardCards')).toEqual([ids[max]])
        expect(game.zone(2, 'mainDeck').length).toBe(deck + max)
        // fewer targets (even none) are legal
        const g2 = familyTable(cards) as any
        for (const id of ['a', 'b']) g2.put(1, 'Shock', id, 'graveyardCards')
        g2.run(name, { targetGroups: [{ seatId: 1 }, { cardIds: ['a'] }] })
        expect(g2.zone(1, 'graveyardCards')).toEqual(['b', `${name}-spell`])
      })
    }
    it('Krosan Reclamation and Memory\'s Journey can be cast with flashback and are exiled', () => {
      for (const [name, cost] of [['Krosan Reclamation', 2], ["Memory's Journey", 1]] as [string, number][]) {
        const game = familyTable(cards) as any
        game.put(1, 'Shock', 'x', 'graveyardCards')
        game.put(1, name, 'fb', 'graveyardCards')
        game.mana()
        const before = spent(game)
        const fb = game.castRaw(1, name, 'fb', { targetGroups: [{ seatId: 1 }, { cardIds: ['x'] }] }, { sourceZone: 'graveyard' })
        expect(fb.ok, fb.error).toBe(true)
        game.drain()
        expect(spent(game) - before).toBe(cost)
        expect(game.zone(1, 'exileCards')).toContain('fb')
        expect(game.zone(1, 'graveyardCards')).not.toContain('x')
      }
    })
  })

  describe('U1A Remedy', () => {
    it('prevents the next 5 damage divided among targets, and refuses 0 targets', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears')
      const life = game.seats[0].lifeTotal
      expect(game.castRaw(1, 'Remedy', 'rem0', { targetCardIds: [] }).ok).toBe(false)
      game.run('Remedy', { targetCardIds: ['bears'], targetSeatIds: [1], divisions: [2, 3] })
      expect(spent(game)).toBe(2)
      game.mana()
      expect(game.castRaw(2, 'Shock', 's1', { targetCardId: 'bears' }).ok).toBe(true)
      game.drain()
      expect(game.find('bears').damageMarked ?? 0).toBe(0)
      game.mana()
      expect(game.castRaw(2, 'Shock', 's2', { targetSeatId: 1 }).ok).toBe(true)
      game.drain()
      // 3 prevented of the 2+2: the player's shield of 3 absorbs a Shock of 2, then 1 left; a second Shock deals 1
      expect(game.seats[0].lifeTotal).toBe(life)
      game.mana()
      expect(game.castRaw(2, 'Shock', 's3', { targetSeatId: 1 }).ok).toBe(true)
      game.drain()
      expect(game.seats[0].lifeTotal).toBe(life - 1)
    })
  })
})

describe("u1aa-crashing-boars", () => {
  // U1AA: Crashing Boars.
  const NAMES = ['Crashing Boars', 'Grizzly Bears', 'Hill Giant']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const setup = (): any => {
    const game = familyTable(cards) as any
    game.put(1, 'Crashing Boars', 'boars')
    game.put(2, 'Grizzly Bears', 'bears')
    game.put(2, 'Hill Giant', 'giant')
    return game
  }

  describe('U1AA Crashing Boars', () => {
    it('the defending player chooses an untapped creature of theirs, which must block the Boars if able', () => {
      const game: any = setup()
      attack(game, 'boars')
      for (let guard = 0; guard < 10 && !game.state.pendingKeywordChoice; guard += 1) game.resolve()
      expect(game.state.pendingKeywordChoice.chooserSeatId).toBe(2)
      expect((game.state.pendingKeywordChoice.decision.options ?? []).map((option: any) => option.id).sort()).toEqual(['bears', 'giant'])
      game.answer(2, { values: ['giant'] })
      drain(game)
      toBlockers(game)
      expect(game.state.provokeBlockRequirements).toContainEqual(expect.objectContaining({ attackerCardId: 'boars', blockerCardId: 'giant' }))
      expect(game.state.provokeBlockRequirements).toHaveLength(1)
    })
    it('a tapped creature is not offered, and with none untapped nothing is chosen', () => {
      const game: any = setup()
      game.find('bears').rotation = 90
      attack(game, 'boars')
      for (let guard = 0; guard < 10 && !game.state.pendingKeywordChoice && game.state.stack.length; guard += 1) game.resolve()
      // One untapped creature: the choice is made without asking.
      expect(game.state.provokeBlockRequirements).toContainEqual(expect.objectContaining({ attackerCardId: 'boars', blockerCardId: 'giant' }))
      const none = setup()
      none.find('bears').rotation = 90
      none.find('giant').rotation = 90
      attack(none, 'boars')
      drain(none)
      expect(none.state.provokeBlockRequirements ?? []).toHaveLength(0)
    })
  })
})

describe("u1ab-kenriths-royal-funeral", () => {
  // U1AB: The Kenriths' Royal Funeral.
  const NAMES = ["The Kenriths' Royal Funeral", 'Isamaru, Hound of Konda', 'Kaalia of the Vast', 'Dragonlord Kolaghan', 'Grizzly Bears', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const setup = (): any => {
    const game = familyTable(cards) as any
    game.seats[0].mainDeck = []
    for (let index = 0; index < 8; index += 1) game.put(1, 'Island', `lib${index}`, 'mainDeck')
    game.put(1, 'Isamaru, Hound of Konda', 'isamaru', 'graveyardCards')
    game.put(1, 'Kaalia of the Vast', 'kaalia', 'graveyardCards')
    game.put(1, 'Grizzly Bears', 'bears', 'graveyardCards')
    return game
  }

  describe("U1AB The Kenriths' Royal Funeral", () => {
    it('exiles up to two legendary creature cards from your graveyard, then draws and loses the greatest mana value', () => {
      const game: any = setup()
      const hand = game.zone(1, 'handCards').length
      game.run("The Kenriths' Royal Funeral", {}, {}, [['isamaru', 'kaalia']])
      expect(game.zone(1, 'exileCards').sort()).toEqual(['isamaru', 'kaalia'])
      expect(game.zone(1, 'graveyardCards')).toContain('bears')
      expect(game.zone(1, 'handCards')).toHaveLength(hand + 4)
      expect(game.seats[0].lifeTotal).toBe(16)
    })
    it('offers only legendary creature cards of your own graveyard, and exiling none draws nothing', () => {
      const game: any = setup()
      const cast = game.cast("The Kenriths' Royal Funeral")
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      const options = (game.state.pendingKeywordChoice?.decision?.options ?? []).map((option: any) => option.id ?? option.value)
      expect(options.sort()).toEqual(['isamaru', 'kaalia'])
      const none = setup()
      none.run("The Kenriths' Royal Funeral", {}, {}, [[]])
      expect(none.seats[0].lifeTotal).toBe(20)
    })
    it('legendary spells cost {1} less for each card exiled with it, other spells do not', () => {
      const pool = (game: any, mana: Record<string, number>) => { game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0, ...mana } }
      // Dragonlord Kolaghan costs {4}{B}{R}: with one card exiled with the Funeral, five mana pay for it.
      const game: any = setup()
      game.put(1, "The Kenriths' Royal Funeral", 'funeral')
      game.put(1, 'Island', 'exiledCard', 'exileCards').exiledWithCardId = 'funeral'
      game.put(1, 'Dragonlord Kolaghan', 'dragon', 'handCards')
      pool(game, { black: 1, red: 1, colorless: 3 })
      expect(game.castRaw(1, 'Dragonlord Kolaghan', 'dragon', {}, {}).ok).toBe(true)
      // Two cards exiled: four mana.
      const two = setup()
      two.put(1, "The Kenriths' Royal Funeral", 'funeral')
      for (const id of ['a', 'b']) two.put(1, 'Island', id, 'exileCards').exiledWithCardId = 'funeral'
      two.put(1, 'Dragonlord Kolaghan', 'dragon', 'handCards')
      pool(two, { black: 1, red: 1, colorless: 2 })
      expect(two.castRaw(1, 'Dragonlord Kolaghan', 'dragon', {}, {}).ok).toBe(true)
      // No card exiled with it, or a card exiled with something else: five mana are not enough.
      const none = setup()
      none.put(1, "The Kenriths' Royal Funeral", 'funeral')
      none.put(1, 'Island', 'other', 'exileCards').exiledWithCardId = 'someone-else'
      none.put(1, 'Dragonlord Kolaghan', 'dragon', 'handCards')
      pool(none, { black: 1, red: 1, colorless: 3 })
      expect(none.castRaw(1, 'Dragonlord Kolaghan', 'dragon', {}, {}).ok).toBe(false)
      // A spell that is not legendary costs the same.
      const plain = setup()
      plain.put(1, "The Kenriths' Royal Funeral", 'funeral')
      plain.put(1, 'Island', 'exiledCard', 'exileCards').exiledWithCardId = 'funeral'
      plain.put(1, 'Grizzly Bears', 'plain', 'handCards')
      pool(plain, { colorless: 1 })
      expect(plain.castRaw(1, 'Grizzly Bears', 'plain', {}, {}).ok).toBe(false)
    })
  })
})

describe("u1ac-burn-at-the-stake", () => {
  // U1AC: Burn at the Stake.
  const NAMES = ['Burn at the Stake', 'Grizzly Bears', 'Hill Giant']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const setup = (): any => {
    const game = familyTable(cards) as any
    for (const id of ['b1', 'b2', 'b3']) game.put(1, 'Grizzly Bears', id)
    return game
  }

  describe('U1AC Burn at the Stake', () => {
    it('taps the chosen creatures as a cost and deals three damage for each', () => {
      const game: any = setup()
      const cast = game.cast('Burn at the Stake', { targetSeatId: 2 }, { costs: { payments: [{ cardIds: ['b1', 'b2'] }] } })
      expect(cast.ok, cast.error).toBe(true)
      expect(game.find('b1').rotation).toBe(90)
      expect(game.find('b2').rotation).toBe(90)
      expect(game.find('b3').rotation).not.toBe(90)
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(14)
    })
    it('with no creature tapped it deals no damage, and it can hit a creature', () => {
      const none = setup()
      expect(none.cast('Burn at the Stake', { targetSeatId: 2 }, { costs: { payments: [{ cardIds: [] }] } }).ok).toBe(true)
      none.drain()
      expect(none.seats[1].lifeTotal).toBe(20)
      const creature = setup()
      creature.put(2, 'Hill Giant', 'giant')
      expect(creature.cast('Burn at the Stake', { targetCardId: 'giant' }, { costs: { payments: [{ cardIds: ['b1'] }] } }).ok).toBe(true)
      creature.drain()
      expect(creature.find('giant')).toBeUndefined()
    })
    it('cannot tap a creature that is already tapped or one an opponent controls', () => {
      const game: any = setup()
      game.find('b1').rotation = 90
      game.put(2, 'Hill Giant', 'theirs')
      expect(game.cast('Burn at the Stake', { targetSeatId: 2 }, { costs: { payments: [{ cardIds: ['b1'] }] } }).ok).toBe(false)
      expect(game.cast('Burn at the Stake', { targetSeatId: 2 }, { costs: { payments: [{ cardIds: ['theirs'] }] } }).ok).toBe(false)
    })
  })
})

describe("u1ae-unnatural-selection", () => {
  // U1AE: Unnatural Selection (and `excludeCreatureTypes` of chooseName).
  const NAMES = ['Unnatural Selection', 'Grizzly Bears']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const typeLine = (game: any, id: string) => game.view(game.find(id)).typeLine

  describe('U1AE Unnatural Selection', () => {
    it('{1}: the target creature becomes the chosen type, losing its other creature types', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Unnatural Selection', 'selection')
      game.put(2, 'Grizzly Bears', 'bears')
      expect(typeLine(game, 'bears')).toContain('Bear')
      game.act('selection', { targetCardId: 'bears' }, ['Elf'])
      expect(typeLine(game, 'bears')).toContain('Elf')
      expect(typeLine(game, 'bears')).not.toContain('Bear')
    })
    it('refuses the type Wall, in any case', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Unnatural Selection', 'selection')
      game.put(2, 'Grizzly Bears', 'bears')
      const result = game.activate('selection', { targetCardId: 'bears' })
      expect(result.ok, result.error).toBe(true)
      game.resolve()
      const choice = game.state.pendingKeywordChoice
      expect(choice.decision.excludeCreatureTypes).toEqual(['Wall'])
      expect(() => game.answer(1, { value: 'wall' })).toThrow(/other than Wall/)
      expect(() => game.answer(1, { value: 'Wall' })).toThrow(/other than Wall/)
      game.answer(1, { value: 'Elf' })
      expect(typeLine(game, 'bears')).toContain('Elf')
    })
  })
})

describe("u1b-adeline", () => {
  // U1B: Adeline, Resplendent Cathar (and `attacking: { chosen: true, ofPlayer }` of createTokens).
  const NAMES = ['Adeline, Resplendent Cathar', 'Grizzly Bears', 'Chandra, Torch of Defiance']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('U1B Adeline, Resplendent Cathar', () => {
    it('has power equal to the number of creatures you control', () => {
      const game: any = makeTable(cards)
      game.put(1, 'Adeline, Resplendent Cathar', 'adeline')
      expect(game.view(game.find?.('adeline') ?? game.seats[0].battlefieldCards[0])).toMatchObject({ power: 1, toughness: 4 })
      game.put(1, 'Grizzly Bears', 'bears')
      expect(game.view(game.seats[0].battlefieldCards[0])).toMatchObject({ power: 2, toughness: 4 })
    })
    it('whenever you attack, creates a 1/1 white Human tapped and attacking the opponent', () => {
      const game: any = makeTable(cards)
      game.put(1, 'Adeline, Resplendent Cathar', 'adeline')
      game.put(1, 'Grizzly Bears', 'bears')
      attack(game, 'bears')
      drain(game)
      const humans = game.seats[0].battlefieldCards.filter((card: any) => card.isToken && card.name === 'Human')
      expect(humans).toHaveLength(1)
      expect(game.view(humans[0])).toMatchObject({ power: 1, toughness: 1 })
      expect(humans[0].rotation).toBe(90)
      expect(game.state.attackers).toContainEqual(expect.objectContaining({ cardId: humans[0].id, defenderSeatId: 2 }))
    })
    it('the controller chooses between the opponent and a planeswalker they control', () => {
      const game: any = makeTable(cards)
      game.put(1, 'Adeline, Resplendent Cathar', 'adeline')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Chandra, Torch of Defiance', 'chandra')
      attack(game, 'bears')
      for (let guard = 0; guard < 10 && !game.state.pendingKeywordChoice; guard += 1) game.resolve()
      expect(offered(game)).toEqual(['seat:2', 'card:chandra'])
      drain(game, ['card:chandra'])
      const human = game.seats[0].battlefieldCards.find((card: any) => card.isToken && card.name === 'Human')
      expect(game.state.attackers).toContainEqual(expect.objectContaining({ cardId: human.id, defenderCardId: 'chandra' }))
    })
  })
})

describe("u1b-zero-piece", () => {
  const NAMES = [
    'Training Grounds', "Visionary's Dance", 'Alien Symbiosis', 'Hail of Arrows', "Planeswalker's Favor",
    'Shuri, Wakandan Inventor', 'Stiltzkin, Moogle Merchant', 'Thunderclap Drake', 'Crop Sigil',
    'Grizzly Bears', 'Hill Giant', 'Craw Wurm', 'Sol Ring', 'Arcane Signet', 'Forest', 'Island', 'Mountain', 'Shock', 'Lightning Strike',
    'Shapesharer', 'Isamaru, Hound of Konda', 'Izzet Signet', 'Mind Stone',
  ]
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const pool = (game: any, seatId = 1) => Object.values(game.seats[seatId - 1].manaCounters).reduce((sum: number, n: any) => sum + n, 0) as number
  const spent = (game: any, seatId = 1) => 120 - pool(game, seatId)
  const actGroup = (game: any, cardId: string, groups: any, index = 0, seatId = 1) => {
    refreshBattlefieldRuleEffects(game.seats, game.state)
    game.mana()
    const before = pool(game, seatId)
    const result: any = (activateLandAbility as any)(game.seats, game.state, seatId, cardId, index, ...Array(25).fill(undefined), groups)
    return { ...result, paid: before - pool(game, seatId) }
  }

  describe('U1B Training Grounds', () => {
    it('reduces activated ability costs of creatures you control by {2} but not below 1 mana', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Training Grounds', 'tg')
      game.put(1, 'Shapesharer', 'mage') // {2}{U}: Target Shapeshifter becomes a copy...
      game.put(2, 'Shapesharer', 'opp-mage')
      game.put(1, 'Grizzly Bears', 'bears')
      expect(actGroup(game, 'mage', [{ cardId: 'mage' }, { cardId: 'bears' }]).paid).toBe(1) // {2}{U} -> {U}
      game.drain()
      // Opponent's creature is not reduced
      game.state.activeSeatId = 2
      game.state.prioritySeatId = 2
      expect(actGroup(game, 'opp-mage', [{ cardId: 'opp-mage' }, { cardId: 'bears' }], 0, 2).paid).toBe(3)
      game.state.activeSeatId = 1
      game.state.prioritySeatId = 1
      game.drain()
      // Non-creature artifact is not reduced; Shuri {1} stays {1} (minimum 1 mana)
      game.put(1, 'Shuri, Wakandan Inventor', 'shuri')
      game.put(1, 'Sol Ring', 'ring')
      game.put(1, 'Arcane Signet', 'mox')
      const r = actGroup(game, 'shuri', [{ cardId: 'ring' }, { cardId: 'mox' }])
      expect(r.ok, r.error).toBe(true)
      expect(r.paid).toBe(1) // minimum 1 mana
    })
  })

  describe("U1B Visionary's Dance", () => {
    it('creates two 3/3 flying Elemental tokens as a sorcery, and can be discarded for {2} from hand', () => {
      const game = familyTable(cards) as any
      game.run("Visionary's Dance")
      expect(spent(game)).toBe(7)
      const tokens = game.seats[0].battlefieldCards.filter((c: any) => c.name === 'Elemental')
      expect(tokens).toHaveLength(2)
      expect(game.view(tokens[0]).power).toBe(3)
      expect(game.view(tokens[0]).keywords).toContain('Flying')

      const g2 = familyTable(cards) as any
      const card = g2.put(1, "Visionary's Dance", 'vd', 'handCards')
      g2.put(1, 'Forest', 'top1', 'mainDeck')
      g2.put(1, 'Island', 'top2', 'mainDeck')
      const handBefore = g2.zone(1, 'handCards').length
      const res = g2.activate(card.id, { abilityIndex: 1, sourceZone: 'hand' })
      expect(res.ok, res.error).toBe(true)
      g2.drain()
      expect(spent(g2)).toBe(2)
      expect(g2.zone(1, 'graveyardCards')).toContain('vd')
      expect(g2.zone(1, 'graveyardCards').length).toBe(2)
      expect(g2.zone(1, 'handCards').length).toBe(handBefore) // -1 discarded, +1 kept
    })
  })

  describe('U1B Alien Symbiosis', () => {
    it('grants +1/+1, menace, and Symbiote subtype, and can be cast from graveyard by discarding a card', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Alien Symbiosis', 'sym', 'graveyardCards')
      // Refused from graveyard with empty hand (cannot discard a card)
      game.seats[0].handCards = []
      expect(game.castRaw(1, 'Alien Symbiosis', 'sym', { targetCardId: 'bears' }, { sourceZone: 'graveyard' }).ok).toBe(false)
      // Legal with a card to discard
      game.put(1, 'Forest', 'disc', 'handCards')
      const res = game.castRaw(1, 'Alien Symbiosis', 'sym', { targetCardId: 'bears' }, { sourceZone: 'graveyard', costs: { payments: [{ cardIds: ['disc'] }] } })
      expect(res.ok, res.error).toBe(true)
      game.drain()
      expect(spent(game)).toBe(2)
      expect(game.zone(1, 'graveyardCards')).toContain('disc')
      const v = game.view(game.find('bears'))
      expect(v.power).toBe(3)
      expect(v.toughness).toBe(3)
      expect(v.keywords).toContain('Menace')
      expect(v.typeLine).toContain('Symbiote')
    })
  })

  describe('U1B Hail of Arrows', () => {
    it('divides X damage among attacking creatures, and rejects non-attacking creatures or 0 targets', () => {
      const game = familyTable(cards) as any
      const a1 = game.put(2, 'Hill Giant', 'a1') // 3/3
      const a2 = game.put(2, 'Hill Giant', 'a2')
      game.put(2, 'Grizzly Bears', 'idle')
      game.state.activeSeatId = 2
      game.state.step = 'declareAttackers'
      game.state.attackers = [
        { cardId: a1.id, controllerSeatId: 2, defenderSeatId: 1 },
        { cardId: a2.id, controllerSeatId: 2, defenderSeatId: 1 },
      ]
      expect(game.cast('Hail of Arrows', { targetCardIds: ['idle'] }, { xValue: 2 }).ok).toBe(false)
      expect(game.cast('Hail of Arrows', { targetCardIds: [] }, { xValue: 2 }).ok).toBe(false)
      game.mana()
      game.run('Hail of Arrows', { targetCardIds: ['a1', 'a2'], divisions: [2, 1] }, { xValue: 3 })
      expect(spent(game)).toBe(4) // {X}{W} with X=3
      expect(game.find('a1').damageMarked).toBe(2)
      expect(game.find('a2').damageMarked).toBe(1)
    })
  })

  describe("U1B Planeswalker's Favor", () => {
    it('reveals a random card from target opponent hand and gives target creature +X/+X until end of turn', () => {
      const game = familyTable(cards) as any
      game.put(1, "Planeswalker's Favor", 'fav')
      game.seats[1].handCards = []
      game.put(2, 'Craw Wurm', 'wurmHand', 'handCards') // MV 6
      game.put(1, 'Grizzly Bears', 'bears')
      expect(actGroup(game, 'fav', [{ seatId: 1 }, { cardId: 'bears' }]).ok).toBe(false) // must be opponent
      const res = actGroup(game, 'fav', [{ seatId: 2 }, { cardId: 'bears' }])
      expect(res.ok, res.error).toBe(true)
      expect(res.paid).toBe(4)
      game.drain()
      expect(game.view(game.find('bears')).power).toBe(8)
      expect(game.view(game.find('bears')).toughness).toBe(8)
      game.step('endStep', 1)
      expect(game.view(game.find('bears')).power).toBe(2)
    })
  })

  describe('U1B Shuri, Wakandan Inventor', () => {
    it('reduces artifact spell cost by {1} and turns one artifact into a nonlegendary copy of another until EOT', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Shuri, Wakandan Inventor', 'shuri')
      // Cost reduction check on Izzet Signet ({2} -> {1})
      game.mana()
      const before = pool(game, 1)
      game.run('Izzet Signet')
      expect(before - pool(game, 1)).toBe(1)

      game.put(1, 'Sol Ring', 'ring')
      game.put(1, 'Arcane Signet', 'mox')
      // Must be different targets, and sorcery speed only
      expect(actGroup(game, 'shuri', [{ cardId: 'ring' }, { cardId: 'ring' }]).ok).toBe(false)
      game.state.step = 'declareAttackers'
      expect(actGroup(game, 'shuri', [{ cardId: 'ring' }, { cardId: 'mox' }]).ok).toBe(false)
      game.state.step = 'precombatMain'
      const res = actGroup(game, 'shuri', [{ cardId: 'ring' }, { cardId: 'mox' }])
      expect(res.ok, res.error).toBe(true)
      expect(res.paid).toBe(1)
      game.drain()
      expect(game.view(game.find('ring')).name).toBe('Arcane Signet')
      game.step('endStep', 1)
      expect(game.view(game.find('ring')).name).toBe('Sol Ring')
    })
  })

  describe('U1B Stiltzkin, Moogle Merchant', () => {
    it('gives control of another permanent you control to target opponent and draws a card', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Stiltzkin, Moogle Merchant', 'stiltz')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Forest', 'lib1', 'mainDeck')
      // Cannot target Stiltzkin itself
      expect(actGroup(game, 'stiltz', [{ seatId: 2 }, { cardId: 'stiltz' }]).ok).toBe(false)
      const handBefore = game.zone(1, 'handCards').length
      const res = actGroup(game, 'stiltz', [{ seatId: 2 }, { cardId: 'bears' }])
      expect(res.ok, res.error).toBe(true)
      expect(res.paid).toBe(2)
      game.drain()
      expect(game.seatOf('bears')).toBe(2)
      expect(game.zone(1, 'handCards').length).toBe(handBefore + 1)
    })
  })

  describe('U1B Thunderclap Drake', () => {
    it('reduces instant/sorcery cost by {1} and copies the next instant/sorcery once per commander cast', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Thunderclap Drake', 'drake')
      game.seats[0].commanderCastCounts = { cmd: 2 }
      game.put(2, 'Hill Giant', 'giant')
      game.put(2, 'Craw Wurm', 'wurm')
      // Instant/sorcery cost reduction while on battlefield: Lightning Strike ({1}{R}) costs {R} (1 mana)
      game.mana()
      const before = pool(game, 1)
      game.run('Lightning Strike', { targetCardId: 'wurm' })
      expect(before - pool(game, 1)).toBe(1)
      expect(game.find('wurm').damageMarked).toBe(3)
      const act = game.activate('drake', { abilityIndex: 0 })
      expect(act.ok, act.error).toBe(true)
      game.drain()
      expect(spent(game)).toBe(3)
      expect(game.zone(1, 'graveyardCards')).toContain('drake')
      // Cast Shock: 1 original + 2 copies = 6 damage to giant (3/3 dies)
      game.run('Shock', { targetCardId: 'giant' })
      expect(game.zone(2, 'graveyardCards')).toContain('giant')
    })
  })

  describe('U1B Crop Sigil', () => {
    it('mills on upkeep and with delirium returns up to one creature and one land from graveyard', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Crop Sigil', 'sigil')
      game.put(1, 'Forest', 'f1', 'mainDeck')
      game.step('untap', 1)
      game.drain(['yes'])
      expect(game.zone(1, 'graveyardCards')).toContain('f1')

      // Refused without 4 card types in graveyard (currently only Land)
      game.put(1, 'Grizzly Bears', 'gBear', 'graveyardCards')
      expect(actGroup(game, 'sigil', [{ cardId: 'gBear' }, { cardId: 'f1' }]).ok).toBe(false)

      // Add Instant + Artifact -> Land, Creature, Instant, Artifact = 4 types
      game.put(1, 'Shock', 'gShock', 'graveyardCards')
      game.put(1, 'Sol Ring', 'gRing', 'graveyardCards')
      const res = actGroup(game, 'sigil', [{ cardId: 'gBear' }, { cardId: 'f1' }])
      expect(res.ok, res.error).toBe(true)
      expect(res.paid).toBe(3)
      game.drain()
      expect(game.zone(1, 'handCards')).toContain('gBear')
      expect(game.zone(1, 'handCards')).toContain('f1')
      expect(game.zone(1, 'graveyardCards')).toContain('sigil')
    })
  })
})

describe("u1c-zero-piece", () => {
  const NAMES = [
    'Eternal Scourge', 'Axis of Mortality', 'Don & Leo, Problem Solvers', 'Seismic Shift',
    'Grizzly Bears', 'Hill Giant', 'Sol Ring', 'Forest', 'Shock',
  ]
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const pool = (game: any, seatId = 1) => Object.values(game.seats[seatId - 1].manaCounters).reduce((sum: number, n: any) => sum + n, 0) as number

  describe('U1C Eternal Scourge', () => {
    it('exiles itself when targeted by an opponent spell/ability and can be cast from exile', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Eternal Scourge', 'scourge')
      // Opponent casts Shock targeting scourge -> scourge exiles itself before Shock resolves
      game.mana()
      const c = game.castRaw(2, 'Shock', 's1', { targetCardId: 'scourge' })
      expect(c.ok, c.error).toBe(true)
      game.trigger(c.events ?? [])
      game.drain()
      expect(game.zone(1, 'exileCards')).toContain('scourge')

      // Cast from exile for {3}
      game.mana()
      const before = pool(game)
      const re = game.castRaw(1, 'Eternal Scourge', 'scourge', {}, { sourceZone: 'exile' })
      expect(re.ok, re.error).toBe(true)
      game.drain()
      expect(before - pool(game)).toBe(3)
      expect(game.find('scourge')).toBeTruthy()
    })
  })

  describe('U1C Axis of Mortality', () => {
    it('may have two different target players exchange life totals at upkeep', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Axis of Mortality', 'axis')
      game.seats[0].lifeTotal = 12
      game.seats[1].lifeTotal = 28
      game.step('untap', 1)
      game.drain(['1', '2', 'yes'])
      expect(game.seats[0].lifeTotal).toBe(28)
      expect(game.seats[1].lifeTotal).toBe(12)
    })
  })

  describe('U1C Don & Leo, Problem Solvers', () => {
    it('exiles and returns up to one artifact and up to one creature you control at end step', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Don & Leo, Problem Solvers', 'dl')
      game.put(1, 'Sol Ring', 'ring')
      game.put(1, 'Grizzly Bears', 'bears')
      game.step('postcombatMain', 1)
      game.drain(['ring', 'bears'])
      expect(game.find('ring')).toBeTruthy()
      expect(game.find('bears')).toBeTruthy()
    })
  })

  describe('U1C Seismic Shift', () => {
    it('destroys target land and makes up to two target creatures unable to block this turn', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Forest', 'land')
      game.put(2, 'Grizzly Bears', 'b1')
      game.put(2, 'Hill Giant', 'g1')
      game.run('Seismic Shift', { targetGroups: [{ cardId: 'land' }, { cardIds: ['b1', 'g1'] }] })
      expect(game.zone(2, 'graveyardCards')).toContain('land')
      expect(game.view(game.find('b1')).keywords).toContain("Can't block")
      expect(game.view(game.find('g1')).keywords).toContain("Can't block")
    })
  })
})

describe("u1d-dragonlord-kolaghan", () => {
  // U1D: Dragonlord Kolaghan.
  const NAMES = ['Dragonlord Kolaghan', 'Grizzly Bears', 'Hill Giant', 'Lightning Bolt', 'Serra Angel']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const keywords = (game: any, id: string) => JSON.stringify(game.view(game.find(id)).keywords ?? [])
  const setup = (): any => {
    const game = familyTable(cards) as any
    game.put(1, 'Dragonlord Kolaghan', 'dragon')
    game.state.activeSeatId = 2
    game.state.step = 'precombatMain'
    game.state.prioritySeatId = 2
    return game
  }

  describe('U1D Dragonlord Kolaghan', () => {
    it('gives other creatures you control haste, not itself twice and not the opponent\'s', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Dragonlord Kolaghan', 'dragon')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Hill Giant', 'giant')
      expect(keywords(game, 'bears')).toContain('Haste')
      expect(keywords(game, 'giant')).not.toContain('Haste')
    })
    it('makes an opponent lose 10 life when they cast a creature spell named like a card in their graveyard', () => {
      const game: any = setup()
      game.put(2, 'Grizzly Bears', 'dead', 'graveyardCards')
      const cast = game.cast('Grizzly Bears', {}, {}, 2)
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(10)
      expect(game.seats[0].lifeTotal).toBe(20)
    })
    it('does nothing without a same-named card in their graveyard, for another name or for a noncreature spell', () => {
      const plain = setup()
      expect(plain.cast('Grizzly Bears', {}, {}, 2).ok).toBe(true)
      plain.drain()
      expect(plain.seats[1].lifeTotal).toBe(20)
      const other = setup()
      other.put(2, 'Hill Giant', 'dead', 'graveyardCards')
      expect(other.cast('Grizzly Bears', {}, {}, 2).ok).toBe(true)
      other.drain()
      expect(other.seats[1].lifeTotal).toBe(20)
      const bolt = setup()
      bolt.put(2, 'Lightning Bolt', 'dead', 'graveyardCards')
      expect(bolt.cast('Lightning Bolt', { targetSeatId: 1 }, {}, 2).ok).toBe(true)
      bolt.drain()
      expect(bolt.seats[1].lifeTotal).toBe(20)
    })
    it('does not trigger for its controller\'s own spells', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Dragonlord Kolaghan', 'dragon')
      game.put(1, 'Grizzly Bears', 'dead', 'graveyardCards')
      expect(game.cast('Grizzly Bears').ok).toBe(true)
      game.drain()
      expect(game.seats[0].lifeTotal).toBe(20)
    })
  })
})

describe("u1d-zero-piece", () => {
  const NAMES = [
    'Blight Herder', 'Case of the Ransacked Lab', 'Restoration Specialist',
    'Orah, Skyclave Hierophant', 'Amy Rose', 'Modify Memory', 'Retribution',
    'Grizzly Bears', 'Hill Giant', 'Craw Wurm', 'Sol Ring', 'Savannah Lions', 'Shock', 'Opt',
    'Llanowar Elves', 'Bitterblossom', 'Bonesplitter', 'Shadowborn Apostle', 'Forest',
  ]
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const pool = (game: any, seatId = 1) => Object.values(game.seats[seatId - 1].manaCounters).reduce((sum: number, n: any) => sum + n, 0) as number
  const actGroup = (game: any, cardId: string, groups: any, index = 0, seatId = 1) => {
    refreshBattlefieldRuleEffects(game.seats, game.state)
    game.mana()
    const before = pool(game, seatId)
    const result: any = (activateLandAbility as any)(game.seats, game.state, seatId, cardId, index, ...Array(25).fill(undefined), groups)
    return { ...result, paid: before - pool(game, seatId) }
  }

  describe('U1D Blight Herder', () => {
    it('on cast, may put 2 opponent exiled cards into GYs to create 3 Eldrazi Scion tokens', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Shock', 'ex1', 'exileCards')
      game.put(2, 'Opt', 'ex2', 'exileCards')
      game.put(2, 'Forest', 'ex3', 'exileCards')
      const cast = game.castRaw(1, 'Blight Herder', 'herder', {})
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      game.drain(['yes', ['ex1', 'ex2']])
      expect(game.zone(2, 'graveyardCards')).toEqual(expect.arrayContaining(['ex1', 'ex2']))
      expect(game.tokens(1, 'Eldrazi Scion')).toHaveLength(3)

      // Declined -> no tokens
      const g2 = familyTable(cards) as any
      g2.put(2, 'Shock', 'ex1', 'exileCards')
      g2.put(2, 'Opt', 'ex2', 'exileCards')
      const c2 = g2.castRaw(1, 'Blight Herder', 'h2', {})
      g2.trigger(c2.events ?? [])
      g2.drain(['no'])
      expect(g2.tokens(1, 'Eldrazi Scion')).toHaveLength(0)
    })
  })

  describe('U1D Case of the Ransacked Lab', () => {
    it('reduces instant/sorcery by {1}, solves at end step after 4+ instant/sorceries, then draws on cast', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Case of the Ransacked Lab', 'lab')
      for (let i = 0; i < 6; i++) game.put(1, 'Forest', `d${i}`, 'mainDeck')
      // Cast 3 Opts ({U} each) -> NOT solved at end step
      for (let i = 0; i < 3; i++) game.run('Opt')
      game.step('postcombatMain', 1)
      game.drain()
      expect(game.find('lab').isCaseSolved).not.toBe(true)
      // Cast 4th Opt -> solved at end step
      game.state.step = 'precombatMain'
      game.run('Opt')
      game.step('postcombatMain', 1)
      game.drain()
      expect(game.find('lab').isCaseSolved).toBe(true)
      // Now casting Opt draws an extra card from Solved trigger
      const handBefore = game.zone(1, 'handCards').length
      game.run('Opt')
      expect(game.zone(1, 'handCards').length).toBe(handBefore + 2)
    })
  })

  describe('U1D Restoration Specialist', () => {
    it('pays {W} and sacrifices to return up to one artifact and up to one enchantment from GY', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Restoration Specialist', 'spec')
      game.put(1, 'Sol Ring', 'ring', 'graveyardCards')
      game.put(1, 'Bitterblossom', 'bb', 'graveyardCards')
      const res = actGroup(game, 'spec', [{ cardId: 'ring' }, { cardId: 'bb' }])
      expect(res.ok, res.error).toBe(true)
      expect(res.paid).toBe(1)
      game.drain()
      expect(game.zone(1, 'graveyardCards')).toContain('spec')
      expect(game.zone(1, 'handCards')).toEqual(expect.arrayContaining(['ring', 'bb']))
    })
  })

  describe('U1D Orah, Skyclave Hierophant', () => {
    it('returns a Cleric with lesser MV from GY when Orah or another Cleric dies', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Orah, Skyclave Hierophant', 'orah') // MV 4
      game.put(1, 'Shadowborn Apostle', 'apostle', 'graveyardCards') // Cleric MV 1
      game.put(1, 'Orah, Skyclave Hierophant', 'orahGy', 'graveyardCards') // Cleric MV 4 (not < 4)
      game.kill('orah')
      game.drain(['apostle'])
      expect(game.find('apostle')).toBeTruthy()
      expect(game.zone(1, 'graveyardCards')).toContain('orahGy')
    })
  })

  describe('U1D Amy Rose', () => {
    it('on attack attaches up to one Equipment to her and pumps another attacking creature by her power', () => {
      const game = familyTable(cards) as any
      const amy = game.put(1, 'Amy Rose', 'amy') // 3/3
      const equip = game.put(1, 'Bonesplitter', 'bone') // +2/+0
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      game.state.activeSeatId = 1
      game.state.step = 'declareAttackers'
      game.state.attackers = [
        { cardId: amy.id, controllerSeatId: 1, defenderSeatId: 2 },
        { cardId: bears.id, controllerSeatId: 1, defenderSeatId: 2 },
      ]
      game.trigger([{ type: 'creature-attacks', cardId: amy.id, seatId: 1, defenderSeatId: 2 }])
      game.drain(['bone', 'bears'])
      expect(game.find('bone').attachedToCardId).toBe(amy.id)
      expect(game.view(bears).power).toBe(2 + 5) // Amy is 3+2=5 when modify resolves
    })
  })

  describe('U1D Modify Memory', () => {
    it('exchanges control of two creatures of different players and draws 3 if you control neither', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'b1')
      game.put(2, 'Hill Giant', 'g2')
      // Refuses two creatures controlled by the same player
      game.put(2, 'Savannah Lions', 'l2')
      expect(game.cast('Modify Memory', { targetGroups: [{ cardId: 'g2' }, { cardId: 'l2' }] }).ok).toBe(false)
      // Legal with different controllers -> you control one, so no draw 3
      for (let i = 0; i < 4; i++) game.put(1, 'Forest', `d${i}`, 'mainDeck')
      const handBefore = game.zone(1, 'handCards').length
      game.run('Modify Memory', { targetGroups: [{ cardId: 'b1' }, { cardId: 'g2' }] })
      expect(game.seatOf('b1')).toBe(2)
      expect(game.seatOf('g2')).toBe(1)
      expect(game.zone(1, 'handCards').length).toBe(handBefore)
    })
  })

  describe('U1D Retribution', () => {
    it('target opponent sacrifices one of two chosen creatures and puts a -1/-1 counter on the other', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Grizzly Bears', 'b2')
      game.put(2, 'Hill Giant', 'g2')
      game.put(1, 'Savannah Lions', 'l1')
      // Refuses creature you control or different controllers
      expect(game.cast('Retribution', { targetCardId: 'l1', secondTargetCardId: 'b2' }).ok).toBe(false)
      game.run('Retribution', { targetCardId: 'b2', secondTargetCardId: 'g2' }, {}, ['b2'])
      expect(game.zone(2, 'graveyardCards')).toContain('b2')
      expect(getCounterAmount(game.find('g2'), '-1/-1')).toBe(1)
    })
  })
})

describe("u1e-favor-of-the-mighty", () => {
  // U1E: Favor of the Mighty.
  const NAMES = ['Favor of the Mighty', 'Grizzly Bears', 'Hill Giant', 'Serra Angel']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const keywords = (game: any, id: string) => JSON.stringify(game.view(game.find(id)).keywords ?? [])
  const protectedFromAll = (game: any, id: string) => ['white', 'blue', 'black', 'red', 'green'].every((color) => keywords(game, id).includes(`Protection from ${color}`))

  describe('U1E Favor of the Mighty', () => {
    it('gives protection from each color to every creature with the greatest mana value, either player\'s', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Favor of the Mighty', 'favor')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Hill Giant', 'giant')
      game.put(2, 'Hill Giant', 'giant2')
      expect(protectedFromAll(game, 'giant')).toBe(true)
      expect(protectedFromAll(game, 'giant2')).toBe(true)
      expect(protectedFromAll(game, 'bears')).toBe(false)
    })
    it('moves to a creature with a greater mana value as it arrives and leaves the others unprotected', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Favor of the Mighty', 'favor')
      game.put(1, 'Hill Giant', 'giant')
      expect(protectedFromAll(game, 'giant')).toBe(true)
      game.put(2, 'Serra Angel', 'angel')
      expect(protectedFromAll(game, 'angel')).toBe(true)
      expect(protectedFromAll(game, 'giant')).toBe(false)
    })
  })
})

describe("u1f-brilliant-wings", () => {
  // U1F: Brilliant Wings.
  const NAMES = ['Brilliant Wings', 'Grizzly Bears', 'Hill Giant']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const keywords = (game: any, id: string) => JSON.stringify(game.view(game.find(id)).keywords ?? [])
  const attachedTo = (game: any, id: string) => game.find(id).attachedToCardId

  describe('U1F Brilliant Wings', () => {
    it('gives flying and hexproof to the enchanted creature', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears')
      game.run('Brilliant Wings', { targetCardId: 'bears' })
      expect(keywords(game, 'bears')).toContain('Flying')
      expect(keywords(game, 'bears')).toContain('Hexproof')
    })
    it('when a creature you control enters, paying {1} moves the Aura to it', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears')
      game.run('Brilliant Wings', { targetCardId: 'bears' })
      const wings = game.seats[0].battlefieldCards.find((card: any) => card.name === 'Brilliant Wings')
      expect(wings.attachedToCardId).toBe('bears')
      game.enter('Hill Giant', 'giant')
      game.drain(['pay'])
      expect(wings.attachedToCardId).toBe('giant')
      expect(keywords(game, 'giant')).toContain('Flying')
      expect(keywords(game, 'bears')).not.toContain('Flying')
    })
    it('stays put when you decline, and for a creature an opponent controls', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears')
      game.run('Brilliant Wings', { targetCardId: 'bears' })
      const wings = game.seats[0].battlefieldCards.find((card: any) => card.name === 'Brilliant Wings')
      game.enter('Hill Giant', 'giant')
      game.drain(['decline'])
      expect(wings.attachedToCardId).toBe('bears')
      game.enter('Hill Giant', 'theirs', 2)
      game.drain()
      expect(wings.attachedToCardId).toBe('bears')
    })
  })
})

describe("u1g-silent-hallcreeper", () => {
  // U1G: Silent Hallcreeper.
  const NAMES = ['Silent Hallcreeper', 'Grizzly Bears', 'Hill Giant']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  // One combat in which the Hallcreeper hits seat 2: the modes offered as the trigger goes on the stack, then the answer.
  const combat = (game: any, answer?: string) => {
    game.state.turnNumber += 1
    game.find('hall').rotation = 0
    attack(game, 'hall')
    dealCombatDamage(game)
    const options = (game.state.pendingKeywordChoice?.decision?.options ?? []).map((option: any) => option.name)
    if (answer !== undefined) game.answer(game.state.pendingKeywordChoice.chooserSeatId, { values: [answer] })
    drain(game)
    return options
  }

  describe('U1G Silent Hallcreeper', () => {
    it('chooses a mode that has not been chosen before each time it deals combat damage to a player', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Silent Hallcreeper', 'hall')
      game.put(1, 'Grizzly Bears', 'bears')
      const hand = game.zone(1, 'handCards').length
      expect(combat(game, '0')).toHaveLength(3)
      expect(game.view(game.find('hall'))).toMatchObject({ power: 3, toughness: 3 })
      const second = combat(game, '1')
      expect(second).toHaveLength(2)
      expect(second.join(' ')).not.toContain('two +1/+1 counters')
      expect(game.zone(1, 'handCards').length).toBe(hand + 1)
      expect(game.view(game.find('hall'))).toMatchObject({ power: 3, toughness: 3 })
    })
    it('the copy mode makes it a copy of another creature you control, which lasts', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Silent Hallcreeper', 'hall')
      game.put(1, 'Hill Giant', 'giant')
      game.find('hall').chosenAbilityModes = [{ key: 'modes', exits: 0, modes: [0, 1] }]
      attack(game, 'hall')
      settleToEndOfCombat(game, [])
      expect(game.view(game.find('hall')).name).toBe('Hill Giant')
      game.endTurn()
      expect(game.view(game.find('hall')).name).toBe('Hill Giant')
    })
    it('does nothing once all three modes have been chosen', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Silent Hallcreeper', 'hall')
      game.find('hall').chosenAbilityModes = [{ key: 'modes', exits: 0, modes: [0, 1, 2] }]
      const hand = game.zone(1, 'handCards').length
      expect(combat(game)).toEqual([])
      expect(game.zone(1, 'handCards').length).toBe(hand)
      expect(game.view(game.find('hall'))).toMatchObject({ power: 1, toughness: 1 })
    })
  })
})

describe("u1h-imperial-cosmographer", () => {
  // U1H: Imperial Cosmographer (`permanentLeaves` with `destination: 'notGraveyard'`).
  const NAMES = ['Imperial Cosmographer', 'Grizzly Bears', 'Unsummon', 'Swords to Plowshares', 'Lightning Bolt']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const counters = (game: any) => game.view(game.find('cosmo')).power - 2
  const setup = (): any => {
    const game = familyTable(cards) as any
    game.put(1, 'Imperial Cosmographer', 'cosmo')
    game.put(1, 'Grizzly Bears', 'bears')
    game.put(2, 'Grizzly Bears', 'theirs')
    return game
  }

  describe('U1H Imperial Cosmographer', () => {
    it('puts two +1/+1 counters on it when another creature you control is returned to a hand', () => {
      const game: any = setup()
      game.run('Unsummon', { targetCardId: 'bears' })
      expect(game.find('bears')).toBeUndefined()
      expect(counters(game)).toBe(2)
    })
    it('does the same when it is exiled', () => {
      const game: any = setup()
      game.run('Swords to Plowshares', { targetCardId: 'bears' })
      expect(counters(game)).toBe(2)
    })
    it('does nothing when the creature dies, belongs to an opponent, or is Cosmographer itself', () => {
      const dies = setup()
      dies.run('Lightning Bolt', { targetCardId: 'bears' })
      expect(dies.find('bears')).toBeUndefined()
      expect(counters(dies)).toBe(0)
      const theirs = setup()
      theirs.run('Unsummon', { targetCardId: 'theirs' })
      expect(counters(theirs)).toBe(0)
      const itself = setup()
      itself.run('Unsummon', { targetCardId: 'cosmo' })
      expect(itself.find('cosmo')).toBeUndefined()
      expect(itself.find('bears')).toBeDefined()
    })
  })
})

describe("u1i-dyadrine", () => {
  // U1I: Dyadrine, Synthesis Amalgam.
  const NAMES = ['Dyadrine, Synthesis Amalgam', 'Grizzly Bears', 'Hill Giant']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const counters = (game: any, id: string) => game.find(id).plusOneCounters ?? 0

  describe('U1I Dyadrine, Synthesis Amalgam', () => {
    it('enters with a +1/+1 counter for each mana spent to cast it', () => {
      const game = familyTable(cards) as any
      game.run('Dyadrine, Synthesis Amalgam', {}, { xValue: 2 })
      const dyadrine = game.seats[0].battlefieldCards.find((card: any) => card.name === 'Dyadrine, Synthesis Amalgam')
      expect(dyadrine.plusOneCounters).toBe(4)
    })
    it('whenever you attack, may remove a counter from each of two creatures to draw and make a Robot', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Dyadrine, Synthesis Amalgam', 'dya').plusOneCounters = 3
      game.put(1, 'Grizzly Bears', 'bears').plusOneCounters = 1
      const hand = game.zone(1, 'handCards').length
      attack(game, 'bears')
      drain(game, ['yes', 'dya,bears'])
      expect([counters(game, 'dya'), counters(game, 'bears')]).toEqual([2, 0])
      expect(game.zone(1, 'handCards').length).toBe(hand + 1)
      const robots = game.tokens(1, 'Robot')
      expect(robots).toHaveLength(1)
      expect(game.view(robots[0])).toMatchObject({ power: 2, toughness: 2 })
      expect(game.view(robots[0]).typeLine).toContain('Artifact Creature')
    })
    it('does nothing when declined, or with fewer than two creatures that have a +1/+1 counter', () => {
      const declined = familyTable(cards) as any
      declined.put(1, 'Dyadrine, Synthesis Amalgam', 'dya').plusOneCounters = 3
      declined.put(1, 'Grizzly Bears', 'bears').plusOneCounters = 1
      attack(declined, 'bears')
      drain(declined, ['no'])
      expect([counters(declined, 'dya'), counters(declined, 'bears')]).toEqual([3, 1])
      expect(declined.tokens(1, 'Robot')).toHaveLength(0)
      const alone = familyTable(cards) as any
      alone.put(1, 'Dyadrine, Synthesis Amalgam', 'dya').plusOneCounters = 3
      alone.put(1, 'Hill Giant', 'giant')
      attack(alone, 'giant')
      drain(alone)
      expect(counters(alone, 'dya')).toBe(3)
      expect(alone.tokens(1, 'Robot')).toHaveLength(0)
    })
  })
})
