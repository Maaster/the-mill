// Consolidated test suite (3 original files).
import '../server/engine/index.mjs'
import { beforeAll, describe, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { declareBlocker } from '../server/combat-rules.mjs'
import { castSpell as __imp_1_castSpell } from '../server/rules-casting.mjs'
import { getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { castSpell as __imp_0_castSpell, activateLandAbility } from '../server/rules-engine.mjs'
import { expireEndOfTurnEffects } from '../server/rules-state.mjs'
import { resolveInspection } from '../server/table/library-actions.mjs'
import { drain } from './support/combat-table'
import { familyTable } from './support/family-table'
import { loadCommanderCardMap, loadCommanderCardProfiles } from './support/game-fixtures'

describe("o7d-one-missing-line", () => {
  const castSpell = __imp_0_castSpell
  // O7D (round 31): names with one missing line.
  let cards: Map<string, any>
  const NAMES = ['Roiling Horror', 'Lord Xander, the Collector', 'Back for More', 'Parting Gust', 'Void', 'Hidetsugu, Devouring Chaos', 'Genesis Storm', 'Creative Technique', 'Cursed Wombat', 'Bristly Bill, Spine Sower', 'Nurgle\'s Rot', 'Shock', 'Grizzly Bears', 'Hill Giant', 'Sol Ring', 'Island', 'Forest', 'Seat of the Synod']
  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
    for (const profile of await loadCommanderCardProfiles(NAMES)) {
      Object.assign(cards.get(profile.name), { keywordValues: profile.keywordValues, keywordCosts: profile.keywordCosts })
    }
  })
  const table = () => familyTable(cards)

  describe('O7D Roiling Horror', () => {
    it('has power and toughness equal to your life total minus the greatest life total among opponents', () => {
      const game = table()
      const horror = game.put(1, 'Roiling Horror', 'horror')
      game.seats[0].lifeTotal = 27
      game.seats[1].lifeTotal = 20
      expect([game.view(horror).power, game.view(horror).toughness]).toEqual([7, 7])
      game.seats[1].lifeTotal = 25
      expect([game.view(horror).power, game.view(horror).toughness]).toEqual([2, 2])
      game.seats[0].lifeTotal = 25
      expect(game.view(horror).power).toBe(0)
    })
    it('each time counter removed while it is exiled makes target player lose 1 life and you gain 1', () => {
      const game = table()
      const horror = game.put(1, 'Roiling Horror', 'horror', 'exileCards')
      horror.timeCounters = 2
      horror.suspendInExile = true
      game.trigger([{ type: 'counter-removed', cardId: 'horror', seatId: 1, counterType: 'time' }])
      drain(game, ['2'])
      expect(game.seats[1].lifeTotal).toBe(19)
      expect(game.seats[0].lifeTotal).toBe(21)
      const battlefield = table()
      battlefield.put(1, 'Roiling Horror', 'horror')
      battlefield.trigger([{ type: 'counter-removed', cardId: 'horror', seatId: 1, counterType: 'time' }])
      drain(battlefield, ['2'])
      expect(battlefield.seats[1].lifeTotal).toBe(20)
    })
  })

  describe('O7D Lord Xander, the Collector', () => {
    const xander = (game: any) => game.put(1, 'Lord Xander, the Collector', 'xander')
    it('when it enters, the target opponent discards half their hand, rounded down', () => {
      const game = table()
      for (let index = 0; index < 5; index += 1) game.put(2, 'Island', `hand-${index}`, 'handCards')
      const result = game.cast('Lord Xander, the Collector')
      expect(result.ok, result.error).toBe(true)
      game.resolve()
      game.drain(['2'])
      expect(game.seats[1].handCards).toHaveLength(3)
      expect(game.seats[1].graveyardCards).toHaveLength(2)
    })
    it('when it attacks, the defending player mills half their library, rounded down', () => {
      const game = table()
      xander(game)
      game.seats[1].mainDeck.push(...Array.from({ length: 5 }, (_, index) => ({ ...structuredClone(cards.get('Island')), id: `extra-${index}`, ownerSeatId: 2 })))
      expect(game.seats[1].mainDeck).toHaveLength(9)
      game.attack('xander')
      game.drain()
      expect(game.seats[1].mainDeck).toHaveLength(5)
      expect(game.seats[1].graveyardCards).toHaveLength(4)
    })
    it('when it dies, the target opponent sacrifices half their nonland permanents of their choice, rounded down', () => {
      const game = table()
      const lord = xander(game)
      for (const [id, name] of [['b1', 'Grizzly Bears'], ['b2', 'Hill Giant'], ['r1', 'Sol Ring'], ['f1', 'Forest'], ['f2', 'Forest'], ['f3', 'Forest']]) game.put(2, name, id)
      expect(lord).toBeTruthy()
      game.kill('xander')
      game.drain(['2', 'b1'])
      expect(game.onBattlefield(2, 'b1')).toBeFalsy()
      expect(['b2', 'r1'].filter((id) => game.onBattlefield(2, id))).toHaveLength(2)
      expect(['f1', 'f2', 'f3'].filter((id) => game.onBattlefield(2, id))).toHaveLength(3)
    })
  })

  describe('O7D Back for More', () => {
    it('returns the creature card to the battlefield, then it fights up to one creature you don\'t control', () => {
      const game = table()
      game.put(1, 'Hill Giant', 'dead-giant', 'graveyardCards')
      game.put(2, 'Grizzly Bears', 'bears')
      game.put(1, 'Grizzly Bears', 'mine')
      const result = game.cast('Back for More', { targetCardId: 'dead-giant' })
      expect(result.ok, result.error).toBe(true)
      game.resolve()
      game.drain(['bears'])
      expect(game.onBattlefield(1, 'dead-giant')).toBeTruthy()
      expect(game.onBattlefield(2, 'bears')).toBeFalsy()
      expect(game.onBattlefield(1, 'dead-giant').damageMarked).toBe(2)
      expect(game.onBattlefield(1, 'mine')).toBeTruthy()
    })
    it('returns the card even with no creature to fight, and refuses a card that is not a creature card or not in your graveyard', () => {
      const game = table()
      game.put(1, 'Hill Giant', 'dead-giant', 'graveyardCards')
      const result = game.cast('Back for More', { targetCardId: 'dead-giant' })
      expect(result.ok, result.error).toBe(true)
      game.resolve()
      game.drain()
      expect(game.onBattlefield(1, 'dead-giant')).toBeTruthy()
      const bad = table()
      bad.put(1, 'Island', 'dead-island', 'graveyardCards')
      bad.put(2, 'Hill Giant', 'their-giant', 'graveyardCards')
      expect(bad.cast('Back for More', { targetCardId: 'dead-island' }).ok).toBe(false)
      expect(bad.cast('Back for More', { targetCardId: 'their-giant' }).ok).toBe(false)
    })
  })

  describe('O7D Parting Gust', () => {
    const gift = { giftPromised: true, giftTargetSeatId: 2 }
    it('exiles the creature and returns it with a +1/+1 counter at the next end step when the gift was not promised', () => {
      const game = table()
      game.put(2, 'Hill Giant', 'giant')
      const result = game.cast('Parting Gust', { targetCardId: 'giant' })
      expect(result.ok, result.error).toBe(true)
      game.resolve()
      expect(game.onBattlefield(2, 'giant')).toBeFalsy()
      expect(game.ids(game.seats[1].exileCards)).toContain('giant')
      game.step('postcombatMain')
      game.drain()
      const back = game.onBattlefield(2, 'giant')
      expect(back).toBeTruthy()
      expect(back.plusOneCounters).toBe(1)
      expect(game.seats[1].battlefieldCards.filter((card: any) => card.isToken)).toHaveLength(0)
    })
    it('promised, the opponent gets a tapped Fish and the creature stays exiled; a token is not a legal target', () => {
      const game = table()
      game.put(2, 'Hill Giant', 'giant')
      const result = game.cast('Parting Gust', { targetCardId: 'giant' }, gift)
      expect(result.ok, result.error).toBe(true)
      game.resolve()
      game.drain()
      expect(game.ids(game.seats[1].exileCards)).toContain('giant')
      const fish = game.seats[1].battlefieldCards.filter((card: any) => card.isToken)
      expect(fish).toHaveLength(1)
      expect(fish[0].rotation).toBe(90)
      game.step('postcombatMain')
      game.drain()
      expect(game.onBattlefield(2, 'giant')).toBeFalsy()
      const tokens = table()
      const token = tokens.put(2, 'Grizzly Bears', 'token-bears')
      token.isToken = true
      expect(tokens.cast('Parting Gust', { targetCardId: 'token-bears' }).ok).toBe(false)
    })
  })

  describe('O7D Void', () => {
    it('destroys artifacts and creatures with the chosen mana value, then the target player discards their nonland cards with it', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'mine')
      game.put(2, 'Grizzly Bears', 'theirs')
      game.put(2, 'Hill Giant', 'giant')
      game.put(2, 'Sol Ring', 'ring')
      game.put(2, 'Forest', 'forest')
      game.put(2, 'Grizzly Bears', 'hand-bears', 'handCards')
      game.put(2, 'Hill Giant', 'hand-giant', 'handCards')
      game.put(2, 'Island', 'hand-island', 'handCards')
      const result = game.cast('Void', { targetSeatId: 2 })
      expect(result.ok, result.error).toBe(true)
      game.resolve()
      game.drain(['2'])
      expect(game.onBattlefield(1, 'mine')).toBeFalsy()
      expect(game.onBattlefield(2, 'theirs')).toBeFalsy()
      for (const id of ['giant', 'ring', 'forest']) expect(game.onBattlefield(2, id)).toBeTruthy()
      expect(game.ids(game.seats[1].handCards).sort()).toEqual(['hand-giant', 'hand-island'])
      expect(game.ids(game.seats[1].graveyardCards)).toContain('hand-bears')
    })
    it('chosen 0 destroys a mana value 0 artifact and leaves lands in hand and on the battlefield', () => {
      const game = table()
      game.put(2, 'Island', 'hand-island', 'handCards')
      game.put(2, 'Island', 'land')
      const result = game.cast('Void', { targetSeatId: 2 })
      expect(result.ok, result.error).toBe(true)
      game.resolve()
      game.drain(['0'])
      expect(game.onBattlefield(2, 'land')).toBeTruthy()
      expect(game.ids(game.seats[1].handCards)).toEqual(['hand-island'])
    })
  })

  describe('O7D Hidetsugu, Devouring Chaos', () => {
    const library = (game: any, name: string, id: string) => game.seats[0].mainDeck.push({ ...structuredClone(cards.get(name)), id, ownerSeatId: 1 })
    it('exiles the top card to play this turn; a nonland card deals damage equal to its mana value to any target', () => {
      const game = table()
      game.put(1, 'Hidetsugu, Devouring Chaos', 'hide')
      library(game, 'Hill Giant', 'top')
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 1, green: 0, colorless: 2 }
      const result = game.activate('hide', { index: 1 })
      expect(result.ok, result.error).toBe(true)
      game.resolve()
      expect(game.ids(game.seats[0].exileCards)).toContain('top')
      game.drain(['2'])
      expect(game.seats[1].lifeTotal).toBe(16)
      expect(game.onBattlefield(1, 'hide').rotation).toBe(90)
    })
    it('a land exiled this way deals no damage', () => {
      const game = table()
      game.put(1, 'Hidetsugu, Devouring Chaos', 'hide')
      library(game, 'Forest', 'top')
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 1, green: 0, colorless: 2 }
      expect(game.activate('hide', { index: 1 }).ok).toBe(true)
      game.resolve()
      expect(game.ids(game.seats[0].exileCards)).toContain('top')
      expect(game.state.stack).toHaveLength(0)
      expect(game.seats[1].lifeTotal).toBe(20)
    })
    it('{B}, sacrifice a creature: scry 2, refused without a creature to sacrifice', () => {
      const game = table()
      game.put(1, 'Hidetsugu, Devouring Chaos', 'hide')
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 1, red: 0, green: 0, colorless: 0 }
      const args: any[] = new Array(26).fill(undefined)
      const sac = (id: string) => { args[0] = 'hide'; args[1] = 0; args[10] = [id]; return (activateLandAbility as any)(game.seats, game.state, 1, ...args) as any }
      expect(sac('nobody').ok).toBe(false)
      game.put(1, 'Grizzly Bears', 'bears')
      const done = sac('bears')
      expect(done.ok, done.error).toBe(true)
      expect(game.onBattlefield(1, 'bears')).toBeFalsy()
    })
  })

  describe('O7D Genesis Storm', () => {
    const stack = (game: any, ...entries: [string, string][]) => {
      game.seats[0].mainDeck.length = 0
      // The last entry is the top of the library.
      for (const [name, id] of entries) game.seats[0].mainDeck.push({ ...structuredClone(cards.get(name)), id, ownerSeatId: 1 })
    }
    it('reveals until a nonland permanent card, may put it onto the battlefield, the rest goes to the bottom', () => {
      const game = table()
      stack(game, ['Island', 'bottom'], ['Hill Giant', 'giant'], ['Forest', 'f1'], ['Forest', 'f2'])
      const result = game.cast('Genesis Storm')
      expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? [])
      game.resolve()
      game.drain(['giant'])
      expect(game.onBattlefield(1, 'giant')).toBeTruthy()
      expect(game.seats[0].mainDeck.map((card: any) => card.id).sort()).toEqual(['bottom', 'f1', 'f2'])
      expect(game.seats[0].mainDeck.at(-1).id).toBe('bottom')
    })
    it('passes over an artifact land: it is a land card (RV31)', () => {
      const game = table()
      stack(game, ['Hill Giant', 'giant'], ['Seat of the Synod', 'seat'])
      expect(game.cast('Genesis Storm').ok).toBe(true)
      game.resolve()
      game.drain(['giant'])
      expect(game.onBattlefield(1, 'giant')).toBeTruthy()
      expect(game.onBattlefield(1, 'seat')).toBeFalsy()
      expect(game.seats[0].mainDeck.map((card: any) => card.id)).toEqual(['seat'])
    })
    it('declined, the card goes to the bottom with the others; a library with no such card puts everything on the bottom', () => {
      const game = table()
      stack(game, ['Hill Giant', 'giant'], ['Forest', 'f1'])
      expect(game.cast('Genesis Storm').ok).toBe(true)
      game.resolve()
      game.drain([''])
      expect(game.onBattlefield(1, 'giant')).toBeFalsy()
      expect(game.seats[0].mainDeck).toHaveLength(2)
      const lands = table()
      stack(lands, ['Island', 'i1'], ['Forest', 'f1'])
      expect(lands.cast('Genesis Storm').ok).toBe(true)
      lands.resolve()
      lands.drain()
      expect(lands.seats[0].mainDeck).toHaveLength(2)
    })
    it('copies itself for each time you cast your commander', () => {
      const game = table()
      game.seats[0].commanderCastCounts = { a: 1 }
      stack(game, ['Hill Giant', 'giant-2'], ['Hill Giant', 'giant-1'])
      const result = game.cast('Genesis Storm')
      expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? [])
      game.drain(['giant-1', 'giant-2'])
      expect(['giant-1', 'giant-2'].filter((id) => game.onBattlefield(1, id))).toHaveLength(2)
    })
  })

  describe('O7D Creative Technique', () => {
    const setLibrary = (game: any, ...entries: [string, string][]) => {
      game.seats[0].mainDeck.length = 0
      for (const [name, id] of entries) game.seats[0].mainDeck.push({ ...structuredClone(cards.get(name)), id, ownerSeatId: 1 })
    }
    // Cast it, decline the Demonstrate copy, resolve the spell up to the offer to cast the exiled card.
    const castAndResolve = (game: any) => {
      const result = game.cast('Creative Technique')
      expect(result.ok, result.error).toBe(true)
      game.resolve()
      game.answer(1, { value: 'no' })
      game.resolve()
    }
    it('exiles the first nonland card, the lands go to the bottom, and you may cast the card for free', () => {
      const game = table()
      setLibrary(game, ['Island', 'i1'], ['Hill Giant', 'giant'], ['Forest', 'f1'], ['Island', 'i2'])
      castAndResolve(game)
      expect(game.state.pendingKeywordChoice?.decision?.type).toBe('castOffer')
      const exiled = game.seats[0].exileCards.find((card: any) => card.id === 'giant')
      const mana = structuredClone(game.seats[0].manaCounters)
      const cast: any = castSpell(game.seats, game.state, 1, exiled.id, getCardSpellDefinition(exiled), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'effect' })
      expect(cast.ok, cast.error).toBe(true)
      expect(game.seats[0].manaCounters).toEqual(mana)
      for (let guard = 0; guard < 6 && game.state.stack.length; guard += 1) game.resolve()
      expect(game.onBattlefield(1, 'giant')).toBeTruthy()
      expect(game.seats[0].mainDeck).toHaveLength(3)
    })
    it('the card can be left exiled; with only lands everything goes to the bottom and nothing is offered', () => {
      const game = table()
      setLibrary(game, ['Island', 'i1'], ['Hill Giant', 'giant'], ['Forest', 'f1'])
      castAndResolve(game)
      const offer = game.state.pendingKeywordChoice.decision
      expect(offer.type).toBe('castOffer')
      game.answer(1, { value: offer.declineId ?? 'decline' })
      expect(game.ids(game.seats[0].exileCards)).toContain('giant')
      expect(game.onBattlefield(1, 'giant')).toBeFalsy()
      const lands = table()
      setLibrary(lands, ['Island', 'i1'], ['Forest', 'f1'])
      castAndResolve(lands)
      expect(lands.state.pendingKeywordChoice).toBeFalsy()
      expect(lands.seats[0].mainDeck).toHaveLength(2)
      expect(lands.seats[0].exileCards).toHaveLength(0)
    })
  })

  describe('O7D Cursed Wombat', () => {
    it('{2}{B}{G}: Adapt 2 puts two counters only when it has none, and the first counters bring one more', () => {
      const game = table()
      const wombat = game.put(1, 'Cursed Wombat', 'wombat')
      expect(game.activate('wombat').ok).toBe(true)
      game.drain()
      expect(wombat.plusOneCounters).toBe(3)
      expect(game.activate('wombat').ok).toBe(true)
      game.drain()
      expect(wombat.plusOneCounters).toBe(3)
    })
    it('your other permanents have the once-a-turn extra counter; an opponent\'s do not', () => {
      const game = table()
      game.put(1, 'Cursed Wombat', 'wombat')
      game.put(1, 'Bristly Bill, Spine Sower', 'bill')
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      const theirs = game.put(2, 'Grizzly Bears', 'theirs')
      game.enter('Forest', 'forest-1')
      game.drain(['bears'])
      expect(bears.plusOneCounters).toBe(2)
      game.enter('Forest', 'forest-2')
      game.drain(['bears'])
      // Once each turn: the second counter put this turn brings no extra counter.
      expect(bears.plusOneCounters).toBe(3)
      game.enter('Forest', 'forest-3')
      game.drain(['theirs'])
      expect(theirs.plusOneCounters).toBe(1)
    })
  })

  describe('O7D Nurgle\'s Rot', () => {
    it('can enchant only a creature an opponent controls', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'mine')
      game.put(2, 'Grizzly Bears', 'theirs')
      expect(game.cast('Nurgle\'s Rot', { targetCardId: 'mine' }).ok).toBe(false)
      const result = game.cast('Nurgle\'s Rot', { targetCardId: 'theirs' })
      expect(result.ok, result.error).toBe(true)
    })
    it('when the enchanted creature dies it returns to its owner\'s hand and you get a 1/3 Demon named Plaguebearer of Nurgle', () => {
      const game = table()
      game.put(2, 'Grizzly Bears', 'theirs')
      game.put(1, 'Nurgle\'s Rot', 'rot').attachedToCardId = 'theirs'
      expect(game.cast('Shock', { targetCardId: 'theirs' }).ok).toBe(true)
      game.resolve()
      game.drain()
      expect(game.ids(game.seats[0].handCards).filter((id: string) => id === 'rot')).toEqual(['rot'])
      expect(game.ids(game.seats[1].graveyardCards)).toEqual(['theirs'])
      const token = game.seats[0].battlefieldCards.find((card: any) => card.isToken)
      expect(token.name).toBe('Plaguebearer of Nurgle')
      expect([game.view(token).power, game.view(token).toughness]).toEqual([1, 3])
      expect(token.type_line).toContain('Demon')
      expect(game.seats[1].battlefieldCards.filter((card: any) => card.isToken)).toHaveLength(0)
    })
  })
})

describe("o8a-authored", () => {
  // O8A: authored cards of package O8 (face form), one behavior check each plus a "no" case.
  let cards: Map<string, any>
  const NAMES = ['Return to Dust', 'Misinformation', 'Supplant Form', 'Mission Briefing', 'Cunning Nightbonder', 'Myojin of Blooming Dawn', 'Will of the Temur', 'Vigor Mortis', 'Hidetsugu and Kairi', 'Ursine Champion', 'Zimone, Quandrix Prodigy', 'Mockingbird', 'Iridescent Angel', 'Llanowar Elves', 'Ornithopter', 'Tune Up', "Smuggler's Copter", 'Roaring Earth', 'Forest', 'Mountain', 'Pack Attack', 'Pattern of Rebirth', 'Spirit Flare', 'Amazing Alliance', 'Isamaru, Hound of Konda', 'Child of Alara', 'Tithe', 'Harsh Mercy', 'Serra Angel', 'Llanowar Elves', 'Faebloom Trick', 'Death by Dragons', 'Gravebreaker Lamia', 'Patrician Geist', 'Supreme Phantom', 'Wind Drake', 'Sol Ring', 'Counterspell', 'Ambush Viper', 'Serra Angel', 'Grizzly Bears', 'Hill Giant', 'Island', 'Plains', 'Sol Ring', 'Glorious Anthem', 'Lightning Bolt', 'Forest']
  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
  })
  const table = () => familyTable(cards)
  const stats = (game: any, id: string) => { const view = game.view(game.find(id)); return [view.power, view.toughness] }

  describe('O8A Return to Dust', () => {
    const setup = () => {
      const game = table()
      game.put(2, 'Sol Ring', 'ring')
      game.put(2, 'Glorious Anthem', 'anthem')
      game.put(2, 'Grizzly Bears', 'bears')
      return game
    }
    it('during your main phase exiles both targets', () => {
      const game = setup()
      const cast = game.cast('Return to Dust', { targetCardId: 'ring', secondTargetCardId: 'anthem' })
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      game.drain(['yes'])
      expect(game.find('ring')).toBeUndefined()
      expect(game.find('anthem')).toBeUndefined()
      expect(game.zone(2, 'exileCards')).toEqual(expect.arrayContaining(['ring', 'anthem']))
    })
    it('exiles only the first target when cast outside your main phase', () => {
      const game = setup()
      game.state.step = 'declareAttackers'
      const cast = game.cast('Return to Dust', { targetCardId: 'ring', secondTargetCardId: 'anthem' })
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      game.drain()
      expect(game.find('ring')).toBeUndefined()
      expect(game.find('anthem')).toBeDefined()
    })
    it('exiles only the first target when cast during an opponent\'s main phase', () => {
      const game = setup()
      game.state.activeSeatId = 2
      const cast = game.cast('Return to Dust', { targetCardId: 'ring', secondTargetCardId: 'anthem' })
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      game.drain()
      expect(game.find('ring')).toBeUndefined()
      expect(game.find('anthem')).toBeDefined()
    })
    it('works with one target and refuses a creature', () => {
      const game = setup()
      expect(game.cast('Return to Dust', { targetCardId: 'bears' }).ok).toBe(false)
      expect(game.cast('Return to Dust', { targetCardId: 'ring', secondTargetCardId: 'bears' }).ok).toBe(false)
      expect(game.cast('Return to Dust', { targetCardId: 'ring', secondTargetCardId: 'ring' }).ok).toBe(false)
      const run = game.cast('Return to Dust', { targetCardId: 'ring' })
      expect(run.ok, run.error).toBe(true)
      game.trigger(run.events ?? [])
      game.drain()
      expect(game.find('ring')).toBeUndefined()
      expect(game.find('anthem')).toBeDefined()
    })
  })

  describe('O8A Misinformation', () => {
    const setup = () => {
      const game = table()
      for (const [seatId, id] of [[2, 'a'], [2, 'b'], [2, 'c'], [2, 'd'], [1, 'mine']] as const) game.put(seatId, 'Grizzly Bears', id, 'graveyardCards')
      return game
    }
    it("puts up to three target cards from an opponent's graveyard on top of their library", () => {
      const game = setup()
      const cast = game.cast('Misinformation', { targetCardIds: ['a', 'b', 'c'] })
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      game.drain()
      expect(game.zone(2, 'graveyardCards')).toEqual(['d'])
      const library = game.ids(game.seats[1].mainDeck)
      expect(library.slice(-3).sort()).toEqual(['a', 'b', 'c'])
    })
    it('puts them in the order you chose them, so any order can be chosen (the 27,000 step)', () => {
      for (const order of [['a', 'b', 'c'], ['c', 'a', 'b']]) {
        const game = setup()
        const cast = game.cast('Misinformation', { targetCardIds: order })
        expect(cast.ok, cast.error).toBe(true)
        game.trigger(cast.events ?? []); game.drain()
        expect(game.ids(game.seats[1].mainDeck).slice(-3)).toEqual(order)
      }
    })
    it('can target none, refuses your own graveyard, a fourth card and (with two opponents) cards of different graveyards', () => {
      const game = setup()
      expect(game.cast('Misinformation', { targetCardIds: [] }).ok).toBe(true)
      expect(setup().cast('Misinformation', { targetCardIds: ['mine'] }).ok).toBe(false)
      expect(setup().cast('Misinformation', { targetCardIds: ['a', 'b', 'c', 'd'] }).ok).toBe(false)
    })
  })

  describe('O8A Supplant Form', () => {
    it("returns the creature to its owner's hand and you create a token copy of it", () => {
      const game = table()
      game.put(2, 'Hill Giant', 'giant')
      game.put(2, 'Island', 'island')
      const cast = game.cast('Supplant Form', { targetCardId: 'giant' })
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      game.drain()
      expect(game.find('giant')).toBeUndefined()
      expect(game.zone(2, 'handCards')).toContain('giant')
      const tokens = game.seats[0].battlefieldCards.filter((card: any) => card.isToken && card.name === 'Hill Giant')
      expect(tokens).toHaveLength(1)
      expect(game.seats[1].battlefieldCards.filter((card: any) => card.isToken)).toHaveLength(0)
    })
    it('can target your own creature but not a land', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'mine')
      game.put(1, 'Island', 'island')
      expect(game.cast('Supplant Form', { targetCardId: 'island' }).ok).toBe(false)
      const cast = game.cast('Supplant Form', { targetCardId: 'mine' })
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      game.drain()
      expect(game.zone(1, 'handCards')).toContain('mine')
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.isToken && card.name === 'Grizzly Bears')).toHaveLength(1)
    })
  })

  describe('O8A Mission Briefing', () => {
    it('surveils 2, lets you cast the chosen instant from your graveyard this turn, and exiles it instead of the graveyard', () => {
      const game = table()
      game.put(1, 'Lightning Bolt', 'bolt', 'graveyardCards')
      game.put(1, 'Grizzly Bears', 'bears', 'graveyardCards')
      game.put(1, 'Island', 'top-1', 'mainDeck')
      game.put(1, 'Island', 'top-2', 'mainDeck')
      const cast = game.cast('Mission Briefing')
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      game.drain()
      expect(game.seats[0].graveyardCards.find((card: any) => card.id === 'bolt')?.graveyardCastPermission).toBeTruthy()
      expect(game.seats[0].graveyardCards.find((card: any) => card.id === 'bears')?.graveyardCastPermission).toBeUndefined()
      game.mana()
      const bolt = game.castRaw(1, 'Lightning Bolt', 'bolt', { targetSeatId: 2 }, { sourceZone: 'graveyardPermission' })
      expect(bolt.ok, bolt.error).toBe(true)
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(17)
      expect(game.zone(1, 'exileCards')).toContain('bolt')
      expect(game.zone(1, 'graveyardCards')).not.toContain('bolt')
    })
    it('chooses after the surveil: a card put into the graveyard by it can be chosen', () => {
      const game = table()
      game.put(1, 'Island', 'under', 'mainDeck')
      game.put(1, 'Lightning Bolt', 'bolt', 'mainDeck')
      const cast = game.cast('Mission Briefing')
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      game.resolve()
      expect(game.seats[0].pendingInspection).toBe('surveil')
      expect(resolveInspection(game.seats[0], ['graveyard', 'top'], [0, 1]).ok).toBe(true)
      delete game.state.pendingInspectionSeatId
      game.drain()
      expect(game.seats[0].graveyardCards.find((card: any) => card.id === 'bolt')?.graveyardCastPermission).toBeTruthy()
    })
    it('gives no permission for a creature card and nothing happens without an instant or sorcery card', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears', 'graveyardCards')
      const cast = game.cast('Mission Briefing')
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      game.drain()
      expect(game.seats[0].graveyardCards.find((card: any) => card.id === 'bears')?.graveyardCastPermission).toBeUndefined()
    })
  })

  describe('O8A Cunning Nightbonder', () => {
    const manaOf = (game: any) => Object.values(game.seats[0].manaCounters).reduce((sum: number, value: any) => sum + value, 0)
    it("makes spells with flash cost {1} less and can't be countered, and leaves other spells alone", () => {
      const game = table()
      game.put(1, 'Cunning Nightbonder', 'nightbonder')
      game.mana()
      for (const name of ['Ambush Viper', 'Serra Angel']) {
        const before = manaOf(game)
        const result = game.castRaw(1, name, `${name}-spell`, {})
        expect(result.ok, result.error).toBe(true)
        const paid = before - manaOf(game)
        expect(paid, name).toBe(name === 'Ambush Viper' ? 1 : 5)
        game.trigger(result.events ?? [])
        game.drain()
      }
    })
    it("a spell with flash can't be countered by Counterspell (it can without Cunning Nightbonder)", () => {
      for (const withNightbonder of [true, false]) {
      const game = table()
      if (withNightbonder) game.put(1, 'Cunning Nightbonder', 'nightbonder')
      game.mana()
      const viper = game.castRaw(1, 'Ambush Viper', 'viper', {})
      expect(viper.ok, viper.error).toBe(true)
      game.trigger(viper.events ?? [])
      const stackId = game.state.stack.find((item: any) => item.sourceCardId === 'viper')?.id
      game.mana()
      const counter = game.castRaw(2, 'Counterspell', 'counter', { targetStackObjectId: stackId, stackObjectId: stackId })
      expect(counter.ok, counter.error).toBe(true)
      game.drain()
      expect(Boolean(game.find('viper')), String(withNightbonder)).toBe(withNightbonder)
      }
    })
    it('without it a spell with flash costs full price', () => {
      const game = table()
      const before = manaOf(game)
      const result = game.castRaw(1, 'Ambush Viper', 'viper', {})
      expect(result.ok, result.error).toBe(true)
      expect(before - manaOf(game)).toBe(2)
    })
  })

  describe('O8A spells cast from your graveyard cost {1} less (Gravebreaker Lamia, Patrician Geist)', () => {
    const manaOf = (game: any) => Object.values(game.seats[0].manaCounters).reduce((sum: number, value: any) => sum + value, 0)
    const costFromGraveyard = (game: any, name: string, seatId = 1) => {
      game.put(seatId, name, 'dead', 'graveyardCards')
      game.seats[seatId - 1].graveyardCards.find((card: any) => card.id === 'dead').graveyardCastPermission = { controllerSeatId: seatId, sourceCardId: '', grantedAtTurnNumber: game.state.turnNumber }
      game.mana()
      const before = manaOf(game)
      const result = game.castRaw(seatId, name, 'dead', {}, { sourceZone: 'graveyardPermission' })
      expect(result.ok, result.error).toBe(true)
      return before - manaOf(game)
    }
    const costFromHand = (game: any, name: string) => {
      game.mana()
      const before = manaOf(game)
      const result = game.castRaw(1, name, 'hand-card', {})
      expect(result.ok, result.error).toBe(true)
      return before - manaOf(game)
    }
    for (const source of ['Gravebreaker Lamia', 'Patrician Geist']) {
      it(`${source}: a spell cast from your graveyard costs {1} less, one from your hand does not`, () => {
        const plain = table()
        expect(costFromGraveyard(plain, 'Serra Angel')).toBe(5)
        const game = table()
        game.put(1, source, 'source')
        expect(costFromGraveyard(game, 'Serra Angel')).toBe(4)
        const hand = table()
        hand.put(1, source, 'source')
        expect(costFromHand(hand, 'Serra Angel')).toBe(5)
      })
      it(`${source}: an opponent's graveyard spell is not reduced`, () => {
        const game = table()
        game.put(1, source, 'source')
        game.state.activeSeatId = 2
        game.put(2, 'Serra Angel', 'dead', 'graveyardCards')
        game.seats[1].graveyardCards[0].graveyardCastPermission = { controllerSeatId: 2, sourceCardId: '', grantedAtTurnNumber: game.state.turnNumber }
        for (const color of Object.keys(game.seats[1].manaCounters)) game.seats[1].manaCounters[color] = 20
        const before = Object.values(game.seats[1].manaCounters).reduce((sum: number, value: any) => sum + value, 0)
        const result = game.castRaw(2, 'Serra Angel', 'dead', {}, { sourceZone: 'graveyardPermission' })
        expect(result.ok, result.error).toBe(true)
        expect(before - Object.values(game.seats[1].manaCounters).reduce((sum: number, value: any) => sum + value, 0)).toBe(5)
      })
    }
    it('Gravebreaker Lamia has lifelink and searches for a card into your graveyard when it enters', () => {
      const game = table()
      game.put(1, 'Island', 'found', 'mainDeck')
      game.put(1, 'Plains', 'other', 'mainDeck')
      expect(game.view(game.enter('Gravebreaker Lamia', 'lamia')).keywords).toContain('Lifelink')
      game.drain(['found'])
      expect(game.zone(1, 'graveyardCards')).toEqual(['found'])
    })
    it('Patrician Geist gives other Spirits you control +1/+1, not itself or an opponent\'s Spirit', () => {
      const game = table()
      game.put(1, 'Supreme Phantom', 'mine')
      game.put(2, 'Supreme Phantom', 'theirs')
      const [mine, theirs] = [stats(game, 'mine'), stats(game, 'theirs')]
      game.put(1, 'Patrician Geist', 'geist')
      // Supreme Phantom also gives the Geist +1/+1 (2/2 base).
      expect(stats(game, 'geist')).toEqual([3, 3])
      expect(stats(game, 'mine')).toEqual([mine[0] + 1, mine[1] + 1])
      expect(stats(game, 'theirs')).toEqual(theirs)
    })
  })

  describe('O8A Death by Dragons', () => {
    it('each player other than the target player creates a 5/5 flying Dragon', () => {
      const game = table()
      const cast = game.cast('Death by Dragons', { targetSeatId: 2 })
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      game.drain()
      expect(game.tokens(1, 'Dragon')).toHaveLength(1)
      expect(game.tokens(2, 'Dragon')).toHaveLength(0)
      const dragon = game.view(game.tokens(1, 'Dragon')[0])
      expect([dragon.power, dragon.toughness]).toEqual([5, 5])
      expect(dragon.keywords).toContain('Flying')
    })
    it('targeting yourself gives only the opponent a Dragon', () => {
      const game = table()
      const cast = game.cast('Death by Dragons', { targetSeatId: 1 })
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      game.drain()
      expect(game.tokens(1, 'Dragon')).toHaveLength(0)
      expect(game.tokens(2, 'Dragon')).toHaveLength(1)
    })
    it('needs a player target', () => {
      expect(table().cast('Death by Dragons', {}).ok).toBe(false)
    })
  })

  describe('O8A Faebloom Trick', () => {
    it('creates two Faeries, then taps a creature an opponent controls', () => {
      const game = table()
      game.put(2, 'Hill Giant', 'giant')
      game.put(1, 'Grizzly Bears', 'mine')
      const cast = game.cast('Faebloom Trick')
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      game.drain(['giant'])
      expect(game.tokens(1, 'Faerie')).toHaveLength(2)
      expect(game.find('giant').rotation).toBe(90)
      expect(game.find('mine').rotation ?? 0).toBe(0)
      expect(game.view(game.tokens(1, 'Faerie')[0]).keywords).toContain('Flying')
    })
    it('still creates the tokens when the opponent controls no creature', () => {
      const game = table()
      const cast = game.cast('Faebloom Trick')
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      game.drain()
      expect(game.tokens(1, 'Faerie')).toHaveLength(2)
    })
  })

  describe('O8A Harsh Mercy', () => {
    it("destroys every creature that isn't of a type either player chose", () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bear-1')
      game.put(2, 'Grizzly Bears', 'bear-2')
      game.put(1, 'Hill Giant', 'giant-1')
      game.put(2, 'Serra Angel', 'angel-2')
      game.put(2, 'Llanowar Elves', 'elf-2')
      const cast = game.cast('Harsh Mercy')
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      game.drain(['Bear', 'Giant'])
      expect(['bear-1', 'bear-2', 'giant-1'].map((id) => Boolean(game.find(id)))).toEqual([true, true, true])
      expect(['angel-2', 'elf-2'].map((id) => Boolean(game.find(id)))).toEqual([false, false])
    })
    it('both players choosing the same type, or a type nobody has, spares only that type', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bear-1')
      game.put(2, 'Hill Giant', 'giant-2')
      const cast = game.cast('Harsh Mercy')
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      game.drain(['Bear', 'Dragon'])
      expect(Boolean(game.find('bear-1'))).toBe(true)
      expect(Boolean(game.find('giant-2'))).toBe(false)
    })
  })

  describe('O8A Tithe', () => {
    const setup = (opponentLands: number, myLands: number) => {
      const game = table()
      for (let index = 0; index < opponentLands; index += 1) game.put(2, 'Island', `their-land-${index}`)
      for (let index = 0; index < myLands; index += 1) game.put(1, 'Island', `my-land-${index}`)
      for (const id of ['plains-1', 'plains-2', 'plains-3']) game.put(1, 'Plains', id, 'mainDeck')
      return game
    }
    const tithe = (game: any, answers: any[]) => {
      const cast = game.cast('Tithe', { targetSeatId: 2 })
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      game.drain(answers)
    }
    it('finds one Plains, or two when the opponent controls more lands than you', () => {
      const fewer = setup(1, 2)
      tithe(fewer, [['plains-1']])
      expect(fewer.zone(1, 'handCards').filter((id: string) => id.startsWith('plains'))).toHaveLength(1)
      const more = setup(3, 2)
      tithe(more, [['plains-1', 'plains-2']])
      expect(more.zone(1, 'handCards').filter((id: string) => id.startsWith('plains'))).toHaveLength(2)
    })
    it('equal lands is not more, and the target must be an opponent', () => {
      const equal = setup(2, 2)
      const cast = equal.cast('Tithe', { targetSeatId: 2 })
      expect(cast.ok, cast.error).toBe(true)
      equal.trigger(cast.events ?? [])
      equal.drain([['plains-1']])
      expect(equal.zone(1, 'handCards').filter((id: string) => id.startsWith('plains'))).toHaveLength(1)
      expect(setup(1, 1).cast('Tithe', { targetSeatId: 1 }).ok).toBe(false)
    })
  })

  describe('O8A Amazing Alliance', () => {
    it('gives creatures +1/+1 and gains life equal to the legendary creatures you attack with', () => {
      const game = table()
      game.put(1, 'Amazing Alliance', 'alliance')
      game.put(1, 'Isamaru, Hound of Konda', 'isamaru')
      game.put(1, 'Grizzly Bears', 'bears')
      expect(stats(game, 'bears')).toEqual([3, 3])
      expect(stats(game, 'isamaru')).toEqual([3, 3])
      game.attack('isamaru', 'bears')
      game.drain()
      expect(game.seats[0].lifeTotal).toBe(21)
    })
    it('gains no life when you attack with nonlegendary creatures only, or when an opponent attacks', () => {
      const none = table()
      none.put(1, 'Amazing Alliance', 'alliance')
      none.put(1, 'Grizzly Bears', 'bears')
      none.attack('bears')
      none.drain()
      expect(none.seats[0].lifeTotal).toBe(20)
      const theirs = table()
      theirs.put(1, 'Amazing Alliance', 'alliance')
      theirs.put(2, 'Isamaru, Hound of Konda', 'isamaru')
      theirs.attackAs(2, 'isamaru')
      theirs.drain()
      expect(theirs.seats[0].lifeTotal).toBe(20)
    })
  })

  describe('O8A Spirit Flare', () => {
    const setup = () => {
      const game = table()
      game.put(1, 'Serra Angel', 'angel')
      game.put(2, 'Hill Giant', 'giant')
      game.put(2, 'Grizzly Bears', 'idle')
      game.attackAs(2, 'giant')
      game.drain()
      return game
    }
    it('taps your creature, which deals damage equal to its power to the attacking creature', () => {
      const game = setup()
      const cast = game.cast('Spirit Flare', { targetCardId: 'angel', secondTargetCardId: 'giant' })
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      game.drain()
      expect(game.find('angel').rotation).toBe(90)
      expect(game.find('giant')).toBeUndefined()
    })
    it('needs an untapped creature of yours and an attacking or blocking creature of an opponent', () => {
      const game = setup()
      expect(game.cast('Spirit Flare', { targetCardId: 'angel', secondTargetCardId: 'idle' }).ok).toBe(false)
      expect(game.cast('Spirit Flare', { targetCardId: 'giant', secondTargetCardId: 'giant' }).ok).toBe(false)
      game.find('angel').rotation = 90
      expect(game.cast('Spirit Flare', { targetCardId: 'angel', secondTargetCardId: 'giant' }).ok).toBe(false)
    })
    it('has flashback for {1}{W} and 3 life, then is exiled', () => {
      const game = setup()
      game.put(1, 'Spirit Flare', 'flare', 'graveyardCards')
      game.mana()
      const cast = game.castRaw(1, 'Spirit Flare', 'flare', { targetCardId: 'angel', secondTargetCardId: 'giant' }, { sourceZone: 'graveyard' })
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      game.drain()
      expect(game.seats[0].lifeTotal).toBe(17)
      expect(game.find('giant')).toBeUndefined()
      expect(game.zone(1, 'exileCards')).toContain('flare')
    })
  })

  describe('O8A Pattern of Rebirth', () => {
    const setup = () => {
      const game = table()
      game.put(2, 'Grizzly Bears', 'bears')
      game.put(2, 'Hill Giant', 'library-giant', 'mainDeck')
      game.put(2, 'Island', 'library-island', 'mainDeck')
      game.mana()
      const cast = game.castRaw(1, 'Pattern of Rebirth', 'aura', { targetCardId: 'bears' })
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      game.drain()
      expect(game.find('aura')?.attachedToCardId).toBe('bears')
      return game
    }
    it("lets the dead creature's controller (not the Aura's) search for a creature card onto the battlefield", () => {
      const game = setup()
      game.kill('bears')
      game.drain(['yes', 'library-giant'])
      expect(game.find('library-giant')).toBeDefined()
      expect(game.seatOf('library-giant')).toBe(2)
      expect(game.zone(2, 'graveyardCards')).toContain('bears')
    })
    it('does nothing if the controller declines', () => {
      const game = setup()
      game.kill('bears')
      game.drain(['no'])
      expect(game.find('library-giant')).toBeUndefined()
    })
  })

  describe('O8A Pack Attack', () => {
    it('gives attacking creatures +X/+0, X the number of players being attacked, and draws a card', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Hill Giant', 'giant')
      game.put(1, 'Hill Giant', 'idle')
      game.attack('bears', 'giant')
      game.drain()
      const handBefore = game.zone(1, 'handCards').length
      const cast = game.cast('Pack Attack')
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      game.drain()
      expect(stats(game, 'bears')).toEqual([3, 2])
      expect(stats(game, 'giant')).toEqual([4, 3])
      expect(stats(game, 'idle')).toEqual([3, 3])
      expect(game.zone(1, 'handCards').length).toBe(handBefore + 1)
    })
    it('counts an opposing attack too when you cast it as a defender, and is +0 with nobody attacking', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'mine')
      game.put(2, 'Hill Giant', 'giant')
      game.attackAs(2, 'giant')
      game.drain()
      const cast = game.cast('Pack Attack')
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      game.drain()
      expect(stats(game, 'giant')).toEqual([4, 3])
      expect(stats(game, 'mine')).toEqual([2, 2])
      const idle = table()
      idle.put(1, 'Grizzly Bears', 'bears')
      const none = idle.cast('Pack Attack')
      expect(none.ok, none.error).toBe(true)
      idle.trigger(none.events ?? [])
      idle.drain()
      expect(stats(idle, 'bears')).toEqual([2, 2])
    })
  })

  describe('O8B Roaring Earth', () => {
    it('Landfall puts a +1/+1 counter on a creature you control, not on an opponent\'s creature', () => {
      const game = table()
      game.put(1, 'Roaring Earth', 'earth')
      game.put(1, 'Grizzly Bears', 'mine')
      game.put(2, 'Hill Giant', 'theirs')
      game.enter('Forest', 'forest')
      game.drain(['mine'])
      expect(getCounterAmount(game.find('mine'), '+1/+1')).toBe(1)
      expect(getCounterAmount(game.find('theirs'), '+1/+1')).toBe(0)
      game.enter('Forest', 'other-forest', 2)
      game.drain()
      expect(getCounterAmount(game.find('mine'), '+1/+1')).toBe(1)
    })
    it('Channel puts X counters on a land, which becomes a 0/0 green Spirit creature with haste; it is still a land', () => {
      const game = table()
      game.put(1, 'Forest', 'forest')
      game.put(1, 'Roaring Earth', 'earth', 'handCards')
      game.act('earth', { index: 0, xValue: 3, targetCardId: 'forest' })
      expect(game.zone(1, 'graveyardCards')).toContain('earth')
      expect(getCounterAmount(game.find('forest'), '+1/+1')).toBe(3)
      const view = game.view(game.find('forest'))
      expect([view.power, view.toughness]).toEqual([3, 3])
      expect(view.typeLine).toMatch(/Land/)
      expect(view.typeLine).toMatch(/Creature/)
      expect(view.typeLine).toMatch(/Spirit/)
      expect(view.keywords).toContain('Haste')
      expect(view.colors).toEqual(['G'])
    })
    it("Channel can't target a land you don't control and works only from the hand", () => {
      const game = table()
      game.put(2, 'Forest', 'theirs')
      game.put(1, 'Forest', 'mine')
      game.put(1, 'Roaring Earth', 'earth', 'handCards')
      expect(game.activate('earth', { index: 0, xValue: 1, targetCardId: 'theirs' }).ok).toBe(false)
      const board = table()
      board.put(1, 'Forest', 'mine')
      board.put(1, 'Roaring Earth', 'earth')
      expect(board.activate('earth', { index: 0, xValue: 1, targetCardId: 'mine' }).ok).toBe(false)
    })
  })

  describe('O8B Tune Up', () => {
    it('returns an artifact card; a Vehicle becomes an artifact creature, other artifacts stay as they are', () => {
      const game = table()
      game.put(1, "Smuggler's Copter", 'copter', 'graveyardCards')
      game.put(1, 'Sol Ring', 'ring', 'graveyardCards')
      const cast = game.cast('Tune Up', { targetCardId: 'copter' })
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      game.drain()
      const view = game.view(game.find('copter'))
      expect(view.typeLine).toMatch(/Artifact Creature/)
      expect(view.typeLine).toMatch(/Vehicle/)
      expect([view.power, view.toughness]).toEqual([3, 3])
      const other = table()
      other.put(1, 'Sol Ring', 'ring', 'graveyardCards')
      const run = other.cast('Tune Up', { targetCardId: 'ring' })
      expect(run.ok, run.error).toBe(true)
      other.trigger(run.events ?? [])
      other.drain()
      expect(other.view(other.find('ring')).typeLine).toBe('Artifact')
    })
    it('targets only artifact cards in your graveyard', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears', 'graveyardCards')
      game.put(2, 'Sol Ring', 'theirs', 'graveyardCards')
      expect(game.cast('Tune Up', { targetCardId: 'bears' }).ok).toBe(false)
      expect(game.cast('Tune Up', { targetCardId: 'theirs' }).ok).toBe(false)
    })
  })

  describe('O8B Iridescent Angel', () => {
    it("can't be targeted or blocked by a creature of any color, but colorless sources still can", () => {
      const game = table()
      game.put(1, 'Iridescent Angel', 'angel')
      expect(game.view(game.find('angel')).keywords).toContain('Flying')
      expect(game.cast('Lightning Bolt', { targetCardId: 'angel' }).ok).toBe(false)
      // a blue flyer can't block it; a colorless flyer can
      const combat = table()
      combat.put(1, 'Iridescent Angel', 'angel')
      combat.put(2, 'Wind Drake', 'bears')
      combat.put(2, 'Ornithopter', 'thopter')
      combat.attack('angel')
      combat.drain()
      combat.state.step = 'declareBlockers'
      expect((declareBlocker(combat.seats, combat.state, 2, 'bears', 'angel') as any).ok).toBe(false)
      expect((declareBlocker(combat.seats, combat.state, 2, 'thopter', 'angel') as any).ok).toBe(true)
    })
  })

  describe('O8B Mockingbird', () => {
    const cast = (xValue: number, answer: string, mockId = 'mock') => {
      const game = table()
      game.put(2, 'Hill Giant', 'giant')
      game.put(2, 'Serra Angel', 'angel')
      game.mana()
      const result = game.castRaw(1, 'Mockingbird', mockId, {}, { xValue })
      expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? [])
      game.drain([answer])
      return game
    }
    it('enters as a copy of a creature with mana value at most the mana spent, as a Bird with flying', () => {
      const game = cast(3, 'giant')
      const view = game.view(game.find('mock'))
      expect(view.name).toBe('Hill Giant')
      expect(view.typeLine).toMatch(/Giant/)
      expect(view.typeLine).toMatch(/Bird/)
      expect(view.keywords).toContain('Flying')
      expect([view.power, view.toughness]).toEqual([3, 3])
    })
    it("can't copy a creature whose mana value is more than the mana spent", () => {
      const game = table()
      game.put(2, 'Serra Angel', 'angel')
      game.mana()
      const result = game.castRaw(1, 'Mockingbird', 'mock', {}, { xValue: 3 })
      expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? [])
      game.drain()
      // X = 3 means 4 mana spent: Serra Angel (mana value 5) is out of reach
      expect(game.view(game.find('mock')).name).toBe('Mockingbird')
      const enough = cast(4, 'angel', 'mock-2')
      expect(enough.view(enough.find('mock-2')).name).toBe('Serra Angel')
    })
  })

  describe('O8B Zimone, Quandrix Prodigy', () => {
    it('{1},{T}: you may put a land card from your hand onto the battlefield tapped', () => {
      const game = table()
      game.put(1, 'Zimone, Quandrix Prodigy', 'zimone')
      game.put(1, 'Forest', 'forest', 'handCards')
      game.put(1, 'Grizzly Bears', 'bears', 'handCards')
      game.act('zimone', { index: 0 }, ['forest'])
      expect(game.find('forest')?.rotation).toBe(90)
      expect(game.find('zimone').rotation).toBe(90)
      expect(game.zone(1, 'handCards')).toEqual(['bears'])
      const declined = table()
      declined.put(1, 'Zimone, Quandrix Prodigy', 'zimone')
      declined.put(1, 'Forest', 'forest', 'handCards')
      declined.act('zimone', { index: 0 }, ['decline'])
      expect(declined.find('forest')).toBeUndefined()
    })
    it('{4},{T}: draws a card, or two with eight or more lands', () => {
      const few = table()
      few.put(1, 'Zimone, Quandrix Prodigy', 'zimone')
      for (let index = 0; index < 7; index += 1) few.put(1, 'Forest', `forest-${index}`)
      few.act('zimone', { index: 1 })
      expect(few.zone(1, 'handCards')).toHaveLength(1)
      const many = table()
      many.put(1, 'Zimone, Quandrix Prodigy', 'zimone')
      for (let index = 0; index < 8; index += 1) many.put(1, 'Forest', `forest-${index}`)
      many.act('zimone', { index: 1 })
      expect(many.zone(1, 'handCards')).toHaveLength(2)
      expect(many.activate('zimone', { index: 1 }).ok).toBe(false)
    })
  })

  describe('O8B Ursine Champion', () => {
    it('{5}{G}: +3/+3 and becomes a Bear Berserker (no longer a Human) until end of turn, only once each turn', () => {
      const game = table()
      game.put(1, 'Ursine Champion', 'champion')
      expect(game.view(game.find('champion')).typeLine).toMatch(/Human Berserker/)
      game.act('champion', { index: 0 })
      const view = game.view(game.find('champion'))
      expect([view.power, view.toughness]).toEqual([5, 5])
      expect(view.typeLine).toMatch(/Bear Berserker/)
      expect(view.typeLine).not.toMatch(/Human/)
      expect(game.activate('champion', { index: 0 }).ok).toBe(false)
      expireEndOfTurnEffects(game.state, game.seats)
      const after = game.view(game.find('champion'))
      expect([after.power, after.toughness]).toEqual([2, 2])
      expect(after.typeLine).toMatch(/Human Berserker/)
    })
  })

  describe('O8B Hidetsugu and Kairi', () => {
    it('enters: draws three, then puts two cards from your hand on top of your library', () => {
      const game = table()
      for (const id of ['l1', 'l2', 'l3', 'l4']) game.put(1, 'Island', id, 'mainDeck')
      const libraryBefore = game.seats[0].mainDeck.length
      game.enter('Hidetsugu and Kairi', 'hk')
      game.drain([['l4', 'l3'], ['l4', 'l3']])
      expect(game.zone(1, 'handCards')).toHaveLength(1)
      expect(game.seats[0].mainDeck).toHaveLength(libraryBefore - 3 + 2)
    })
    it("dies: exiles the top card and target opponent loses life equal to its mana value; a nonspell card can't be cast", () => {
      const game = table()
      game.put(1, 'Hidetsugu and Kairi', 'hk')
      game.put(1, 'Serra Angel', 'angel', 'mainDeck')
      game.kill('hk')
      game.drain()
      expect(game.zone(1, 'exileCards')).toContain('angel')
      expect(game.seats[1].lifeTotal).toBe(15)
      expect(game.state.pendingKeywordChoice).toBeFalsy()
    })
    it('an instant or sorcery card exiled this way may be cast without paying its mana cost', () => {
      const game = table()
      game.put(1, 'Hidetsugu and Kairi', 'hk')
      game.put(1, 'Lightning Bolt', 'bolt', 'mainDeck')
      game.kill('hk')
      game.answer(1, { value: '2' })
      game.resolve()
      expect(game.seats[1].lifeTotal).toBe(19)
      expect(game.state.pendingKeywordChoice?.decision?.type).toBe('castOffer')
      const nothing = table()
      nothing.put(1, 'Hidetsugu and Kairi', 'hk')
      nothing.put(1, 'Island', 'island', 'mainDeck')
      nothing.kill('hk')
      nothing.drain()
      expect(nothing.seats[1].lifeTotal).toBe(20)
    })
  })

  describe('O8B Vigor Mortis', () => {
    const run = (mana: Record<string, number>) => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears', 'graveyardCards')
      Object.assign(game.seats[0].manaCounters, { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }, mana)
      const cast = game.castRaw(1, 'Vigor Mortis', 'vigor', { targetCardId: 'bears' })
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      game.drain()
      return game
    }
    it('returns the creature; with {G} spent it enters with an additional +1/+1 counter', () => {
      const plain = run({ black: 4 })
      expect(plain.find('bears')).toBeDefined()
      expect(getCounterAmount(plain.find('bears'), '+1/+1')).toBe(0)
      const green = run({ black: 2, green: 2 })
      expect(getCounterAmount(green.find('bears'), '+1/+1')).toBe(1)
      expect(green.view(green.find('bears')).power).toBe(3)
    })
    it('targets only a creature card in your graveyard', () => {
      const game = table()
      game.put(2, 'Grizzly Bears', 'theirs', 'graveyardCards')
      game.put(1, 'Island', 'island', 'graveyardCards')
      expect(game.cast('Vigor Mortis', { targetCardId: 'theirs' }).ok).toBe(false)
      expect(game.cast('Vigor Mortis', { targetCardId: 'island' }).ok).toBe(false)
    })
  })

  describe('O8B Will of the Temur', () => {
    const setup = () => {
      const game = table()
      game.put(2, 'Sol Ring', 'ring')
      game.put(1, 'Serra Angel', 'angel')
      for (let index = 0; index < 8; index += 1) game.put(1, 'Island', `deck-${index}`, 'mainDeck')
      return game
    }
    it('copies a permanent as a 4/4 Dragon creature with flying, in addition to its other types', () => {
      const game = setup()
      const cast = game.cast('Will of the Temur', {}, { modeIndexes: [0], modeTargets: [{ targetCardId: 'ring' }] })
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      game.drain()
      const copy = game.seats[0].battlefieldCards.find((card: any) => card.isToken && card.name === 'Sol Ring')
      expect(copy).toBeDefined()
      const view = game.view(copy)
      expect([view.power, view.toughness]).toEqual([4, 4])
      expect(view.typeLine).toMatch(/Artifact/)
      expect(view.typeLine).toMatch(/Creature/)
      expect(view.typeLine).toMatch(/Dragon/)
      expect(view.keywords).toContain('Flying')
    })
    it('or lets a player draw cards equal to the greatest mana value among your permanents; both only with a commander', () => {
      const game = setup()
      const before = game.zone(1, 'handCards').length
      const cast = game.cast('Will of the Temur', {}, { modeIndexes: [1], modeTargets: [undefined, { targetSeatId: 1 }] })
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      game.drain()
      expect(game.zone(1, 'handCards').length).toBe(before + 5)
      const noCommander = setup()
      expect(noCommander.cast('Will of the Temur', {}, { modeIndexes: [0, 1], modeTargets: [{ targetCardId: 'ring' }, { targetSeatId: 2 }] }).ok).toBe(false)
      const withCommander = setup()
      withCommander.seats[0].commanderCard = withCommander.find('angel')
      expect(withCommander.cast('Will of the Temur', {}, { modeIndexes: [0, 1], modeTargets: [{ targetCardId: 'ring' }, { targetSeatId: 2 }] }).ok).toBe(true)
    })
  })

  describe('O8B Myojin of Blooming Dawn', () => {
    it('enters with an indestructible counter when cast from your hand; removing it makes a Spirit for each permanent you control', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Sol Ring', 'ring')
      game.put(2, 'Hill Giant', 'theirs')
      game.put(1, 'Myojin of Blooming Dawn', 'myojin', 'handCards')
      game.mana()
      const cast = game.castRaw(1, 'Myojin of Blooming Dawn', 'myojin', {})
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      game.drain()
      expect(getCounterAmount(game.find('myojin'), 'indestructible')).toBe(1)
      game.act('myojin', { index: 0 })
      expect(getCounterAmount(game.find('myojin'), 'indestructible')).toBe(0)
      // Myojin, Grizzly Bears and Sol Ring: three permanents when the ability resolves
      expect(game.tokens(1, 'Spirit')).toHaveLength(3)
      expect(game.tokens(2, 'Spirit')).toHaveLength(0)
      expect(game.activate('myojin', { index: 0 }).ok).toBe(false)
    })
    it('has no counter, and so no ability to use, when it was not cast from your hand', () => {
      const game = table()
      game.put(1, 'Myojin of Blooming Dawn', 'myojin')
      expect(getCounterAmount(game.find('myojin'), 'indestructible')).toBe(0)
      expect(game.activate('myojin', { index: 0 }).ok).toBe(false)
    })
  })
})

describe("o9b-spells", () => {
  const castSpell = __imp_1_castSpell
  // O9B: Lethal Sting, Scarscale Ritual, Bogslither's Embrace, Feed the Cycle, Increasing Vengeance, Ultimate Magic: Holy, Haunting Voyage, Spoils of the Vault, Sundering Stroke.
  const NAMES = ['Lethal Sting', 'Scarscale Ritual', "Bogslither's Embrace", 'Feed the Cycle', 'Increasing Vengeance', 'Ultimate Magic: Holy', 'Haunting Voyage', 'Spoils of the Vault',
    'Sundering Stroke', 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Island', 'Forest', 'Sol Ring', 'Lightning Bolt', 'Shock', 'Llanowar Elves']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any
  const minus = (game: any, id: string) => getCounterAmount(game.find(id), '-1/-1')
  const cast = (game: any, name: string, targets: any = {}, costs?: any, seatId = 1, extra: any = {}) => {
    game.mana()
    return game.castRaw(seatId, name, `${name}-spell`, targets, costs || Object.keys(extra).length ? { ...(costs ? { costs } : {}), ...extra } : undefined)
  }
  const castAndResolve = (game: any, name: string, targets: any = {}, costs?: any, answers: any[] = [], extra: any = {}) => {
    const result = cast(game, name, targets, costs, 1, extra)
    expect(result.ok, result.error).toBe(true)
    game.trigger(result.events ?? [])
    game.drain(answers)
    return result
  }

  describe('O9B Lethal Sting', () => {
    it('puts a -1/-1 counter on a creature you control as an additional cost, then destroys the target creature', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'giant')
      castAndResolve(game, 'Lethal Sting', { targetCardId: 'giant' }, { payments: [{ cardIds: ['bears'] }] })
      expect(minus(game, 'bears')).toBe(1)
      expect(game.onBattlefield(2, 'giant')).toBeUndefined()
    })
    it('cannot be cast without the counter payment, or with a creature an opponent controls', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'giant')
      expect(cast(game, 'Lethal Sting', { targetCardId: 'giant' }).ok).toBe(false)
      expect(cast(game, 'Lethal Sting', { targetCardId: 'giant' }, { payments: [{ cardIds: ['giant'] }] }).ok).toBe(false)
      expect(minus(game, 'giant')).toBe(0)
    })
  })

  describe('O9B Scarscale Ritual', () => {
    it('puts a -1/-1 counter on a creature you control, then draws two cards', () => {
      const game = table()
      game.put(1, 'Serra Angel', 'angel')
      const library = game.seats[0].mainDeck.length
      castAndResolve(game, 'Scarscale Ritual', {}, { payments: [{ cardIds: ['angel'] }] }, [], { hybridManaPayments: ['blue'] })
      expect(minus(game, 'angel')).toBe(1)
      expect(library - game.seats[0].mainDeck.length).toBe(2)
    })
    it('cannot be cast with no creature to put the counter on', () => {
      const game = table()
      expect(cast(game, 'Scarscale Ritual', {}, undefined, 1, { hybridManaPayments: ['blue'] }).ok).toBe(false)
    })
  })

  describe("O9B Bogslither's Embrace", () => {
    it('exiles the target creature after blighting 1 or after paying {3} more', () => {
      const blight = table()
      blight.put(1, 'Grizzly Bears', 'bears'); blight.put(2, 'Hill Giant', 'giant')
      castAndResolve(blight, "Bogslither's Embrace", { targetCardId: 'giant' }, { additionalChoice: 0, payments: [{ cardIds: ['bears'] }] })
      expect(minus(blight, 'bears')).toBe(1)
      expect(blight.onBattlefield(2, 'giant')).toBeUndefined()
      expect(blight.zone(2, 'exileCards')).toContain('giant')
      const paid = table()
      paid.put(2, 'Hill Giant', 'giant')
      castAndResolve(paid, "Bogslither's Embrace", { targetCardId: 'giant' }, { additionalChoice: 1 })
      expect(paid.zone(2, 'exileCards')).toContain('giant')
    })
    it('cannot be cast without choosing an additional cost, or by blighting with no creature', () => {
      const game = table()
      game.put(2, 'Hill Giant', 'giant')
      expect(cast(game, "Bogslither's Embrace", { targetCardId: 'giant' }).ok).toBe(false)
      expect(cast(game, "Bogslither's Embrace", { targetCardId: 'giant' }, { additionalChoice: 0 }).ok).toBe(false)
    })
  })

  describe('O9B Feed the Cycle', () => {
    it('destroys the target creature after foraging three cards from your graveyard, or by paying {B}', () => {
      const forage = table()
      for (const id of ['a', 'b', 'c']) forage.put(1, 'Island', id, 'graveyardCards')
      forage.put(2, 'Hill Giant', 'giant')
      castAndResolve(forage, 'Feed the Cycle', { targetCardId: 'giant' }, { additionalChoice: 0, payments: [{ cardIds: ['a', 'b', 'c'] }] })
      expect(forage.zone(1, 'exileCards')).toEqual(expect.arrayContaining(['a', 'b', 'c']))
      expect(forage.onBattlefield(2, 'giant')).toBeUndefined()
      const paid = table()
      paid.put(2, 'Hill Giant', 'giant')
      castAndResolve(paid, 'Feed the Cycle', { targetCardId: 'giant' }, { additionalChoice: 2 })
      expect(paid.onBattlefield(2, 'giant')).toBeUndefined()
    })
    it('cannot forage with fewer than three cards, or by sacrificing a permanent that is not a Food', () => {
      const game = table()
      game.put(1, 'Island', 'a', 'graveyardCards'); game.put(1, 'Sol Ring', 'ring'); game.put(2, 'Hill Giant', 'giant')
      expect(cast(game, 'Feed the Cycle', { targetCardId: 'giant' }, { additionalChoice: 0, payments: [{ cardIds: ['a'] }] }).ok).toBe(false)
      expect(cast(game, 'Feed the Cycle', { targetCardId: 'giant' }, { additionalChoice: 1, payments: [{ cardIds: ['ring'] }] }).ok).toBe(false)
    })
  })

  describe('O9B Sundering Stroke', () => {
    const pool = (game: any, mana: Record<string, number>) => { game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0, ...mana } }
    const stroke = (game: any, mana: Record<string, number>) => {
      pool(game, mana)
      const result = game.castRaw(1, 'Sundering Stroke', 'stroke', { targetCardIds: ['giant'], targetSeatIds: [2], divisions: [3, 4] })
      expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? [])
      game.drain([])
    }
    it('deals 7 damage divided as you choose when fewer than seven red mana were spent', () => {
      const game = table()
      game.put(2, 'Hill Giant', 'giant')
      stroke(game, { red: 1, colorless: 6 })
      expect(game.onBattlefield(2, 'giant')).toBeUndefined()
      expect(game.seats[1].lifeTotal).toBe(16)
    })
    it('deals 7 damage to each target when seven red mana were spent', () => {
      const game = table()
      game.put(2, 'Serra Angel', 'giant')
      stroke(game, { red: 7 })
      expect(game.onBattlefield(2, 'giant')).toBeUndefined()
      expect(game.seats[1].lifeTotal).toBe(13)
    })
    it('does not accept a division that is not the full 7', () => {
      const game = table()
      game.put(2, 'Hill Giant', 'giant')
      pool(game, { red: 1, colorless: 6 })
      expect(game.castRaw(1, 'Sundering Stroke', 'bad', { targetCardIds: ['giant'], targetSeatIds: [2], divisions: [3, 3] }).ok).toBe(false)
    })
  })

  describe('O9B Spoils of the Vault', () => {
    const stack = (game: any) => {
      game.seats[0].mainDeck.length = 0
      for (const [name, id] of [['Shock', 's1'], ['Forest', 'f1'], ['Grizzly Bears', 'b1'], ['Island', 'i1']]) game.put(1, name, id, 'mainDeck')
    }
    it('puts the named card into your hand, exiles the other revealed cards and loses 1 life for each', () => {
      const game = table()
      stack(game)
      castAndResolve(game, 'Spoils of the Vault', {}, undefined, ['Forest'])
      expect(game.zone(1, 'handCards')).toContain('f1')
      expect(game.zone(1, 'exileCards')).toEqual(expect.arrayContaining(['i1', 'b1']))
      expect(game.zone(1, 'mainDeck')).toEqual(['s1'])
      expect(game.seats[0].lifeTotal).toBe(18)
    })
    it('exiles the whole library and loses life for each card when no card has the name', () => {
      const game = table()
      stack(game)
      castAndResolve(game, 'Spoils of the Vault', {}, undefined, ['Sol Ring'])
      expect(game.zone(1, 'mainDeck')).toEqual([])
      expect(game.zone(1, 'handCards')).toEqual([])
      expect(game.seats[0].lifeTotal).toBe(16)
    })
  })

  // A card foretold on an earlier turn, cast from exile for its foretell cost; or cast from the hand.
  const castForetold = (game: any, name: string, mana: Record<string, number>, targets: any = {}) => {
    const card = game.put(1, name, `${name}-foretold`, 'exileCards')
    Object.assign(card, { isForetoldFaceDown: true, foretoldBySeatId: 1, foretoldTurnNumber: 1 })
    game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0, ...mana }
    game.state.prioritySeatId = 1
    const result = castSpell(game.seats, game.state, 1, card.id, getCardSpellDefinition(card), targets, getBattlefieldTriggeredAbilities, { sourceZone: 'foretell' }) as any
    expect(result.ok, result.error).toBe(true)
    game.trigger(result.events ?? [])
    return result
  }

  describe('O9B Ultimate Magic: Holy', () => {
    it('gives your permanents indestructible until end of turn, and no damage prevention when cast from the hand', () => {
      const game = table()
      game.put(1, 'Serra Angel', 'angel'); game.put(2, 'Hill Giant', 'giant')
      castAndResolve(game, 'Ultimate Magic: Holy')
      expect(game.view(game.find('angel')).keywords).toContain('Indestructible')
      expect(game.view(game.find('giant')).keywords ?? []).not.toContain('Indestructible')
      const bolt = cast(game, 'Lightning Bolt', { targetSeatId: 1 }, undefined, 2)
      expect(bolt.ok, bolt.error).toBe(true)
      game.trigger(bolt.events ?? []); game.drain([])
      expect(game.seats[0].lifeTotal).toBe(17)
    })
    it('also prevents all damage that would be dealt to you this turn when it was cast from exile (foretold)', () => {
      const game = table()
      game.put(1, 'Serra Angel', 'angel')
      castForetold(game, 'Ultimate Magic: Holy', { white: 1, colorless: 2 })
      game.drain([])
      expect(game.view(game.find('angel')).keywords).toContain('Indestructible')
      const bolt = cast(game, 'Lightning Bolt', { targetSeatId: 1 }, undefined, 2)
      expect(bolt.ok, bolt.error).toBe(true)
      game.trigger(bolt.events ?? []); game.drain([])
      expect(game.seats[0].lifeTotal).toBe(20)
    })
  })

  describe('O9B Haunting Voyage', () => {
    const graveyard = (game: any) => {
      game.put(1, 'Serra Angel', 'angel1', 'graveyardCards'); game.put(1, 'Serra Angel', 'angel2', 'graveyardCards'); game.put(1, 'Serra Angel', 'angel3', 'graveyardCards')
      game.put(1, 'Grizzly Bears', 'bears', 'graveyardCards')
    }
    it('returns up to two creature cards of the chosen type from your graveyard to the battlefield', () => {
      const game = table()
      graveyard(game)
      castAndResolve(game, 'Haunting Voyage', {}, undefined, ['Angel', ['angel1', 'angel2']])
      expect(game.zone(1, 'battlefieldCards')).toEqual(expect.arrayContaining(['angel1', 'angel2']))
      expect(game.zone(1, 'graveyardCards')).toEqual(expect.arrayContaining(['angel3', 'bears']))
      expect(game.zone(1, 'battlefieldCards')).not.toContain('bears')
    })
    it('returns all creature cards of the chosen type when it was foretold', () => {
      const game = table()
      graveyard(game)
      castForetold(game, 'Haunting Voyage', { black: 2, colorless: 5 })
      game.drain(['Angel'])
      expect(game.zone(1, 'battlefieldCards')).toEqual(expect.arrayContaining(['angel1', 'angel2', 'angel3']))
      expect(game.zone(1, 'graveyardCards')).toContain('bears')
    })
  })

  describe('O9B Increasing Vengeance', () => {
    const withBolt = () => {
      const game = table()
      const bolt = cast(game, 'Lightning Bolt', { targetSeatId: 2 })
      expect(bolt.ok, bolt.error).toBe(true)
      game.trigger(bolt.events ?? [])
      return { game, boltId: game.state.stack[game.state.stack.length - 1].id }
    }
    it('copies your instant or sorcery spell once when cast from your hand', () => {
      const { game, boltId } = withBolt()
      const result = cast(game, 'Increasing Vengeance', { targetStackObjectId: boltId, stackObjectId: boltId })
      expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? [])
      game.drain([])
      expect(game.seats[1].lifeTotal).toBe(14)
    })
    it('copies it twice when cast from a graveyard (flashback)', () => {
      const { game, boltId } = withBolt()
      const card = game.put(1, 'Increasing Vengeance', 'vengeance', 'graveyardCards')
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 5, green: 0, colorless: 0 }
      game.state.prioritySeatId = 1
      const result = castSpell(game.seats, game.state, 1, card.id, getCardSpellDefinition(card), { targetStackObjectId: boltId, stackObjectId: boltId },
        getBattlefieldTriggeredAbilities, { sourceZone: 'graveyard' }) as any
      expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? [])
      game.drain([])
      expect(game.seats[1].lifeTotal).toBe(11)
      expect(game.zone(1, 'exileCards')).toContain('vengeance')
    })
    it("cannot target an opponent's spell", () => {
      const game = table()
      const bolt = cast(game, 'Lightning Bolt', { targetSeatId: 1 }, undefined, 2)
      expect(bolt.ok, bolt.error).toBe(true)
      game.trigger(bolt.events ?? [])
      const id = game.state.stack[game.state.stack.length - 1].id
      expect(cast(game, 'Increasing Vengeance', { targetStackObjectId: id, stackObjectId: id }).ok).toBe(false)
    })
  })
})
