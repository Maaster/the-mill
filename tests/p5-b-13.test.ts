// Consolidated test suite (19 original files).
import '../server/engine/index.mjs'
import { describe, beforeAll, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { declareAttacker, declareBlocker } from '../server/combat-rules.mjs'
import { activateKeywordAbility, castSpell, activateLandAbility, activateManaAbility } from '../server/rules-engine.mjs'
import { clientCastOptions, clientCastTargets, findCastCard } from '../server/rules-casting/client-cast.mjs'
import { advance, runTo } from './support/combat-table'
import { familyTable } from './support/family-table'
import { loadCommanderCardMap } from './support/game-fixtures'
import { withLocalCatalogData } from '../server/decks/deck-cards.mjs'
import { resolveLandcycling } from '../server/table/library-actions.mjs'
import { addSeat } from './support/table-helpers'
import { addTargetGroup } from '../src/features/target-group-prompt'
import { chooseTargetGroup } from './support/target-group-sync'
import { coloredManaSymbolsOf, countersAmongPlayersAndPermanents } from '../server/engine/counter-helpers.mjs'

describe("b30a-open-sweep", () => {
  // B30A: Branded Brawlers, Fortune's Favor, Epiphany at the Drownyard, Leonin Shikari, Dual Strike, Rock Slide, Meteor Shower.
  const NAMES = ['Branded Brawlers', "Fortune's Favor", 'Epiphany at the Drownyard', 'Leonin Shikari', 'Dual Strike', 'Rock Slide', 'Meteor Shower',
    'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Forest', 'Island', 'Plains', 'Swamp', 'Mountain', 'Bonesplitter', 'Lightning Bolt', 'Divination', 'Shock', 'Hurricane']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const library = (game: any, seatId: number, ids: string[]) => {
    game.seats[seatId - 1].mainDeck = []
    // The top of the library is the end of the list: `ids` from the top down.
    ids.map((id, index) => [id, index] as const).reverse().forEach(([id, index]) => game.put(seatId, ['Forest', 'Island', 'Plains', 'Swamp', 'Mountain'][index % 5], id, 'mainDeck'))
  }

  describe('B30A Branded Brawlers', () => {
    it('costs {R}; can\'t attack a defending player with an untapped land; can when it is tapped', () => {
      const paid: any = familyTable(cards)
      paid.seats[0].manaCounters = { ...none, colorless: 1 }
      expect(paid.castRaw(1, 'Branded Brawlers', 'b').ok).toBe(false)
      paid.seats[0].manaCounters = { ...none, red: 1 }
      const cast = paid.castRaw(1, 'Branded Brawlers', 'brawlers')
      expect(cast.ok, cast.error).toBe(true)
      expect(paid.seats[0].manaCounters.red).toBe(0)
      paid.drain()
      expect(paid.find('brawlers')).toBeTruthy()
      const game: any = familyTable(cards)
      game.put(1, 'Branded Brawlers', 'brawlers')
      const land = game.put(2, 'Forest', 'their-land')
      game.put(1, 'Forest', 'my-land')
      advance(game, 'beginningOfCombat', 1)
      refreshBattlefieldRuleEffects(game.seats, game.state)
      expect((declareAttacker(game.seats, game.state, 1, 'brawlers', 2) as any).ok).toBe(false)
      land.rotation = 90
      refreshBattlefieldRuleEffects(game.seats, game.state)
      const declared: any = declareAttacker(game.seats, game.state, 1, 'brawlers', 2)
      expect(declared.ok, declared.error).toBe(true)
    })
    it('can\'t block while its controller controls an untapped land', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Grizzly Bears', 'attacker')
      game.put(2, 'Branded Brawlers', 'brawlers')
      const land = game.put(2, 'Forest', 'their-land')
      game.attack('attacker')
      refreshBattlefieldRuleEffects(game.seats, game.state)
      expect((declareBlocker(game.seats, game.state, 2, 'brawlers', 'attacker', { probe: true }) as any).ok).toBe(false)
      land.rotation = 90
      refreshBattlefieldRuleEffects(game.seats, game.state)
      expect((declareBlocker(game.seats, game.state, 2, 'brawlers', 'attacker') as any).ok).toBe(true)
    })
  })

  describe("B30A Fortune's Favor", () => {
    it('{3}{U}: the target opponent splits your top four cards; you choose the pile for your hand, the other goes to your graveyard', () => {
      const game: any = familyTable(cards)
      library(game, 1, ['c1', 'c2', 'c3', 'c4', 'c5'])
      game.seats[0].manaCounters = { ...none, blue: 1, colorless: 2 }
      expect(game.castRaw(1, "Fortune's Favor", 'short', { targetSeatId: 2 }).ok).toBe(false)
      game.seats[0].manaCounters = { ...none, blue: 1, colorless: 3 }
      // An opponent only: not yourself.
      expect(game.castRaw(1, "Fortune's Favor", 'self', { targetSeatId: 1 }).ok).toBe(false)
      const cast = game.castRaw(1, "Fortune's Favor", 'favor', { targetSeatId: 2 })
      expect(cast.ok, cast.error).toBe(true)
      expect(game.seats[0].manaCounters.blue + game.seats[0].manaCounters.colorless).toBe(0)
      game.resolve()
      expect(game.state.pendingKeywordChoice?.chooserSeatId).toBe(2)
      game.drain([['c1'], 'face-down'])
      expect(game.zone(1, 'handCards')).toEqual(expect.arrayContaining(['c2', 'c3', 'c4']))
      expect(game.zone(1, 'graveyardCards')).toEqual(expect.arrayContaining(['c1']))
      expect(game.zone(1, 'mainDeck')).toEqual(['c5'])
    })
  })

  describe('B30A Epiphany at the Drownyard', () => {
    it('X plus one cards (X = 2: three); the opponent chooses the pile for your hand', () => {
      const game: any = familyTable(cards)
      library(game, 1, ['c1', 'c2', 'c3', 'c4'])
      game.seats[0].manaCounters = { ...none, blue: 1, colorless: 2 }
      const cast = game.castRaw(1, 'Epiphany at the Drownyard', 'epiphany', {}, { xValue: 2 })
      expect(cast.ok, cast.error).toBe(true)
      expect(game.seats[0].manaCounters.blue + game.seats[0].manaCounters.colorless).toBe(0)
      game.drain([['c1'], 'pile-two'])
      expect(game.zone(1, 'handCards').sort()).toEqual(['c2', 'c3'])
      expect(game.zone(1, 'graveyardCards').sort()).toEqual(['c1', 'epiphany'])
      expect(game.zone(1, 'mainDeck')).toEqual(['c4'])
    })
    it('X = 0 reveals one card', () => {
      const game: any = familyTable(cards)
      library(game, 1, ['c1', 'c2'])
      game.run('Epiphany at the Drownyard', {}, { xValue: 0 }, [['c1'], 'pile-one'])
      expect(game.zone(1, 'handCards')).toContain('c1')
      expect(game.zone(1, 'mainDeck')).toEqual(['c2'])
    })
  })

  describe('B30A Leonin Shikari', () => {
    it('{1}{W}; equip abilities at instant speed, on an opponent\'s turn too; without it only as a sorcery', () => {
      const game: any = familyTable(cards)
      game.seats[0].manaCounters = { ...none, white: 1, colorless: 1 }
      const cast = game.castRaw(1, 'Leonin Shikari', 'shikari')
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      game.put(1, 'Bonesplitter', 'sword')
      game.put(1, 'Grizzly Bears', 'bears')
      const without: any = familyTable(cards)
      without.put(1, 'Bonesplitter', 'sword')
      without.put(1, 'Grizzly Bears', 'bears')
      for (const g of [game, without]) Object.assign(g.state, { activeSeatId: 2, prioritySeatId: 1, step: 'declareAttackers' })
      without.seats[0].manaCounters = { ...none, colorless: 1 }
      expect(activateKeywordAbility(without.seats, without.state, 1, 'sword', 'equip', 'bears').ok).toBe(false)
      game.seats[0].manaCounters = { ...none, colorless: 1 }
      const equipped: any = activateKeywordAbility(game.seats, game.state, 1, 'sword', 'equip', 'bears')
      expect(equipped.ok, equipped.error).toBe(true)
      game.drain()
      expect(game.find('sword').attachedToCardId).toBe('bears')
    })
  })

  const castForetold = (game: any, id: string, mana: Record<string, number>) => {
    game.seats[0].manaCounters = { ...none, ...mana }
    game.state.prioritySeatId = 1
    const card = game.seats[0].exileCards.find((entry: any) => entry.id === id)
    return castSpell(game.seats, game.state, 1, id, getCardSpellDefinition(card), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'foretell' }) as any
  }

  describe('B30A Dual Strike', () => {
    it('{R}{R}: the next instant or sorcery with mana value 4 or less this turn is copied; only that one', () => {
      const game: any = familyTable(cards)
      game.seats[0].manaCounters = { ...none, red: 1, colorless: 1 }
      expect(game.castRaw(1, 'Dual Strike', 'short').ok).toBe(false)
      game.seats[0].manaCounters = { ...none, red: 2 }
      const cast = game.castRaw(1, 'Dual Strike', 'dual')
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      game.run('Lightning Bolt', { targetSeatId: 2 })
      expect(game.seats[1].lifeTotal).toBe(14)
      game.run('Lightning Bolt', { targetSeatId: 2 })
      expect(game.seats[1].lifeTotal).toBe(11)
    })
    it('a creature spell or a spell with mana value 5 or more is not copied and does not use it up', () => {
      const game: any = familyTable(cards)
      game.run('Dual Strike')
      game.put(2, 'Serra Angel', 'angel')
      // Hurricane with X = 4 has mana value 5: not copied.
      game.run('Hurricane', {}, { xValue: 4 })
      expect(game.seats[1].lifeTotal).toBe(16)
      game.run('Shock', { targetSeatId: 2 })
      expect(game.seats[1].lifeTotal).toBe(12)
    })
    it('foretell for {2}, cast on a later turn for {R}; the trigger ends with the turn', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Dual Strike', 'dual', 'handCards')
      game.seats[0].manaCounters = { ...none, colorless: 2 }
      const foretold: any = activateKeywordAbility(game.seats, game.state, 1, 'dual', 'foretell', undefined, getBattlefieldTriggeredAbilities)
      expect(foretold.ok, foretold.error).toBe(true)
      expect(castForetold(game, 'dual', { red: 1 }).ok).toBe(false)
      game.state.turnNumber += 1
      expect(castForetold(game, 'dual', { colorless: 1 }).ok).toBe(false)
      const cast = castForetold(game, 'dual', { red: 1 })
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      // The next turn: the trigger of the earlier turn is gone.
      game.state.turnNumber += 1
      game.run('Lightning Bolt', { targetSeatId: 2 })
      expect(game.seats[1].lifeTotal).toBe(17)
    })
  })

  describe('B30A Rock Slide', () => {
    it('{X}{R}: X damage divided among attacking or blocking creatures without flying', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Hill Giant', 'giant')
      game.put(1, 'Serra Angel', 'angel')
      game.put(2, 'Hill Giant', 'idle')
      game.attack('bears', 'giant', 'angel')
      // A flyer, or a creature not in combat, can't be a target.
      expect(game.cast('Rock Slide', { targetCardIds: ['angel'], divisions: [3] }, { xValue: 3 }).ok).toBe(false)
      game.state.stack = []
      expect(game.cast('Rock Slide', { targetCardIds: ['idle'], divisions: [3] }, { xValue: 3 }).ok).toBe(false)
      game.state.stack = []
      game.seats[0].manaCounters = { ...none, red: 1, colorless: 5 }
      const cast = game.castRaw(1, 'Rock Slide', 'slide', { targetCardIds: ['bears', 'giant'], divisions: [3, 2] }, { xValue: 5 })
      expect(cast.ok, cast.error).toBe(true)
      expect(game.seats[0].manaCounters.red + game.seats[0].manaCounters.colorless).toBe(0)
      game.drain()
      expect(game.find('bears')).toBeUndefined()
      expect(game.find('giant').damageMarked).toBe(2)
    })
  })

  describe('B30A Meteor Shower', () => {
    it('{X}{X}{R}: X plus 1 damage divided among any targets (X = 2: three damage, five mana)', () => {
      const game: any = familyTable(cards)
      game.put(2, 'Grizzly Bears', 'bears')
      game.seats[0].manaCounters = { ...none, red: 1, colorless: 3 }
      expect(game.castRaw(1, 'Meteor Shower', 'short', { targetCardIds: ['bears'], targetSeatIds: [2], divisions: [2, 1] }, { xValue: 2 }).ok).toBe(false)
      game.seats[0].manaCounters = { ...none, red: 1, colorless: 4 }
      expect(game.castRaw(1, 'Meteor Shower', 'wrong', { targetCardIds: ['bears'], targetSeatIds: [2], divisions: [1, 1] }, { xValue: 2 }).ok).toBe(false)
      game.state.stack = []
      const cast = game.castRaw(1, 'Meteor Shower', 'meteor', { targetCardIds: ['bears'], targetSeatIds: [2], divisions: [2, 1] }, { xValue: 2 })
      expect(cast.ok, cast.error).toBe(true)
      expect(game.seats[0].manaCounters.red + game.seats[0].manaCounters.colorless).toBe(0)
      game.drain()
      expect(game.find('bears')).toBeUndefined()
      expect(game.seats[1].lifeTotal).toBe(19)
    })
    it('X = 0 still deals 1 damage to one target, through the client request', () => {
      const game: any = familyTable(cards)
      game.mana()
      game.put(1, 'Meteor Shower', 'meteor', 'handCards')
      const payload = { cardId: 'meteor', targetSeatIds: [2], divisions: [1], xValue: 0 }
      const card = findCastCard(game.seats, game.state, game.seats[0], 'hand', 'meteor')
      game.state.prioritySeatId = 1
      const cast: any = castSpell(game.seats, game.state, 1, 'meteor', getCardSpellDefinition(card), clientCastTargets(payload), getBattlefieldTriggeredAbilities,
        { ...clientCastOptions(payload), sourceZone: 'hand' } as any)
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(19)
    })
  })
})

describe("b30b-open-sweep", () => {
  // B30B: Nettling Imp, Nalathni Dragon, Barbarian Ring, Scaled Nurturer, Sudden Setback.
  const NAMES = ['Nettling Imp', 'Nalathni Dragon', 'Barbarian Ring', 'Scaled Nurturer', 'Sudden Setback',
    'Grizzly Bears', 'Hill Giant', 'Wall of Wood', 'Island', 'Forest', 'Lightning Bolt', 'Divination', 'Shivan Dragon', 'Craw Wurm']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const top = (game: any, seatId: number) => game.seats[seatId - 1].mainDeck.at(-1)?.id
  const bottom = (game: any, seatId: number) => game.seats[seatId - 1].mainDeck[0]?.id

  describe('B30B Nettling Imp', () => {
    it('{2}{B}; on an opponent\'s turn before attackers, forces their creature to attack and destroys it at end step if it didn\'t', () => {
      const game: any = familyTable(cards)
      game.seats[0].manaCounters = { ...none, black: 1, colorless: 2 }
      const cast = game.castRaw(1, 'Nettling Imp', 'imp')
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(game.find('imp')).toBeTruthy()
      game.seats[0].battlefieldCards = []
      game.put(1, 'Nettling Imp', 'imp2')
      game.put(2, 'Grizzly Bears', 'bears')
      game.put(2, 'Wall of Wood', 'wall')
      game.put(1, 'Hill Giant', 'mine')
      // On your own turn: refused.
      Object.assign(game.state, { activeSeatId: 1, prioritySeatId: 1, step: 'upkeep' })
      expect(game.activate('imp2', { targetCardId: 'bears' }).ok).toBe(false)
      Object.assign(game.state, { activeSeatId: 2, prioritySeatId: 1, step: 'upkeep' })
      // Not a Wall, not your own creature.
      expect(game.activate('imp2', { targetCardId: 'wall' }).ok).toBe(false)
      expect(game.activate('imp2', { targetCardId: 'mine' }).ok).toBe(false)
      // Not after attackers are declared.
      game.state.step = 'declareBlockers'
      expect(game.activate('imp2', { targetCardId: 'bears' }).ok).toBe(false)
      game.state.step = 'upkeep'
      game.act('imp2', { targetCardId: 'bears' })
      const bears = game.find('bears')
      expect(bears.mustAttackTurnNumber).toBe(game.state.turnNumber)
      expect(bears.destroyIfDidNotAttackAtNextEndStepTurnNumber).toBe(game.state.turnNumber)
      expect(game.find('imp2').rotation).toBe(90)
    })
  })

  describe('B30B Nalathni Dragon', () => {
    it('{2}{R}{R}, flying and banding; {R}: +1/+0; three activations keep it, the fourth sacrifices it at the next end step', () => {
      const game: any = familyTable(cards)
      game.seats[0].manaCounters = { ...none, red: 2, colorless: 2 }
      const cast = game.castRaw(1, 'Nalathni Dragon', 'dragon')
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(game.view(game.find('dragon')).keywords).toEqual(expect.arrayContaining(['Flying', 'Banding']))
      game.seats[0].battlefieldCards = []
      game.put(1, 'Nalathni Dragon', 'dragon2')
      game.seats[0].manaCounters = { ...none, colorless: 1 }
      game.state.prioritySeatId = 1
      expect((activateLandAbility(game.seats, game.state, 1, 'dragon2', 0) as any).ok).toBe(false)
      for (let index = 0; index < 3; index += 1) game.act('dragon2')
      expect(game.view(game.find('dragon2')).power).toBe(4)
      game.step('postcombatMain', 1)
      game.drain()
      expect(game.zone(1, 'battlefieldCards')).toContain('dragon2')
      const fourth: any = familyTable(cards)
      fourth.put(1, 'Nalathni Dragon', 'dragon')
      for (let index = 0; index < 4; index += 1) fourth.act('dragon')
      expect(fourth.view(fourth.find('dragon')).power).toBe(5)
      fourth.step('postcombatMain', 1)
      fourth.drain()
      expect(fourth.zone(1, 'graveyardCards')).toContain('dragon')
    })
  })

  describe('B30B Barbarian Ring', () => {
    it('{T}: Add {R} and deals 1 damage to you; threshold: {R}, {T}, sacrifice: 2 damage to any target', () => {
      const game: any = familyTable(cards)
      // A deck's card carries its land rules from the local catalog (deck-cards.mjs).
      const ring = game.put(1, 'Barbarian Ring', 'ring')
      Object.assign(ring, withLocalCatalogData(ring, cards.get('Barbarian Ring')), { id: 'ring' })
      game.put(2, 'Grizzly Bears', 'bears')
      game.seats[0].manaCounters = { ...none }
      game.state.prioritySeatId = 1
      const tapped: any = activateManaAbility(game.seats, game.state, 1, 'ring', 'red')
      expect(tapped.ok, tapped.error).toBe(true)
      game.trigger(tapped.events ?? []); game.drain()
      expect(game.seats[0].manaCounters.red).toBe(1)
      expect(game.seats[0].lifeTotal).toBe(19)
      game.find('ring').rotation = 0
      // Six cards in your graveyard: no threshold.
      for (let index = 0; index < 6; index += 1) game.put(1, 'Island', `g${index}`, 'graveyardCards')
      const threshold = (options: any) => (activateLandAbility as any)(game.seats, game.state, 1, 'ring', 0, options.targetCardId, undefined, options.targetSeatId)
      game.seats[0].manaCounters = { ...none, red: 1 }
      expect(threshold({ targetCardId: 'bears' }).ok).toBe(false)
      game.put(1, 'Island', 'g6', 'graveyardCards')
      game.seats[0].manaCounters = { ...none, colorless: 1 }
      expect(threshold({ targetCardId: 'bears' }).ok).toBe(false)
      game.seats[0].manaCounters = { ...none, red: 1 }
      const used = threshold({ targetCardId: 'bears' })
      expect(used.ok, used.error).toBe(true)
      expect(game.zone(1, 'graveyardCards')).toContain('ring')
      game.trigger(used.events ?? []); game.drain()
      expect(game.find('bears')).toBeUndefined()
      // A player target.
      const other: any = familyTable(cards)
      other.put(1, 'Barbarian Ring', 'ring')
      for (let index = 0; index < 7; index += 1) other.put(1, 'Island', `g${index}`, 'graveyardCards')
      other.seats[0].manaCounters = { ...none, red: 1 }
      other.state.prioritySeatId = 1
      const face: any = (activateLandAbility as any)(other.seats, other.state, 1, 'ring', 0, undefined, undefined, 2)
      expect(face.ok, face.error).toBe(true)
      other.drain()
      expect(other.seats[1].lifeTotal).toBe(18)
    })
  })

  describe('B30B Scaled Nurturer', () => {
    it('{1}{G}: its {G} spent on a Dragon creature spell gains 2 life; not on another creature', () => {
      const game: any = familyTable(cards)
      game.seats[0].manaCounters = { ...none, green: 1, colorless: 1 }
      const cast = game.castRaw(1, 'Scaled Nurturer', 'nurturer')
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      game.seats[0].battlefieldCards = []
      game.put(1, 'Scaled Nurturer', 'nurturer2')
      const tap = () => {
        game.state.prioritySeatId = 1
        const done: any = activateLandAbility(game.seats, game.state, 1, 'nurturer2', 0)
        expect(done.ok, done.error).toBe(true)
        game.drain()
      }
      game.seats[0].manaCounters = { ...none, green: 1, colorless: 4 }
      tap()
      const wurm = game.castRaw(1, 'Craw Wurm', 'wurm'); expect(wurm.ok, wurm.error).toBe(true)
      game.trigger(wurm.events ?? []); game.drain()
      expect(game.seats[0].lifeTotal).toBe(20)
      game.find('nurturer2').rotation = 0
      game.seats[0].manaCounters = { ...none, red: 2, colorless: 3 }
      tap()
      const dragon = game.castRaw(1, 'Shivan Dragon', 'shivan'); expect(dragon.ok, dragon.error).toBe(true)
      game.trigger(dragon.events ?? []); game.drain()
      expect(game.seats[0].lifeTotal).toBe(22)
    })
  })

  describe('B30B Sudden Setback', () => {
    it('{2}{U}{U}: a spell goes to the top of its owner\'s library (not countered)', () => {
      const game: any = familyTable(cards)
      game.state.activeSeatId = 2
      game.cast('Lightning Bolt', { targetSeatId: 1 }, {}, 2)
      const bolt = game.state.stack[0]
      game.state.prioritySeatId = 1
      game.seats[0].manaCounters = { ...none, blue: 2, colorless: 1 }
      expect(game.castRaw(1, 'Sudden Setback', 'short', { stackObjectId: bolt.id }).ok).toBe(false)
      game.seats[0].manaCounters = { ...none, blue: 2, colorless: 2 }
      const cast = game.castRaw(1, 'Sudden Setback', 'setback', { stackObjectId: bolt.id })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      expect(game.choice().chooserSeatId).toBe(2)
      game.drain(['top'])
      expect(top(game, 2)).toBe('Lightning Bolt-spell')
      expect(game.seats[0].lifeTotal).toBe(20)
    })
    it('a nonland permanent goes to the bottom; a land is not a legal target', () => {
      const game: any = familyTable(cards)
      game.put(2, 'Grizzly Bears', 'bears')
      game.put(2, 'Island', 'island')
      expect(game.cast('Sudden Setback', { targetCardId: 'island' }).ok).toBe(false)
      game.state.stack = []
      game.run('Sudden Setback', { targetCardId: 'bears' }, {}, ['bottom'])
      expect(bottom(game, 2)).toBe('bears')
    })
  })
})

describe("b30c-open-sweep", () => {
  // B30C: Firestorm, Realms Uncharted, Elemental Teachings, Celebrate the Harvest.
  const NAMES = ['Firestorm', 'Realms Uncharted', 'Elemental Teachings', 'Celebrate the Harvest',
    'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Forest', 'Island', 'Plains', 'Mountain', 'Swamp', 'Evolving Wilds', 'Command Tower', 'Lightning Bolt', 'Sol Ring']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const library = (game: any, entries: [string, string][]) => {
    game.seats[0].mainDeck = []
    for (const [name, id] of entries) game.put(1, name, id, 'mainDeck')
  }
  const find = (game: any, ids: string[]) => {
    for (const id of ids) {
      if (!game.seats[0].pendingLandcycling) game.resolve()
      const found: any = resolveLandcycling(game.seats[0], id, undefined, false, game.state, game.seats)
      expect(found.ok, found.error).toBe(true)
    }
    if (!game.state.pendingKeywordChoice) game.resolve()
  }

  describe('B30C Firestorm', () => {
    it('{R} and discard X cards: X damage to each of X targets (X = 2: a creature and a player)', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Island', 'h1', 'handCards'); game.put(1, 'Forest', 'h2', 'handCards'); game.put(1, 'Plains', 'h3', 'handCards')
      game.put(2, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'giant')
      game.seats[0].manaCounters = { ...none, red: 1 }
      // One discarded card for X = 2, or three targets: refused.
      expect(game.castRaw(1, 'Firestorm', 'bad', { targetCardIds: ['bears'], targetSeatIds: [2] }, { xValue: 2, costs: { payments: [{ cardIds: ['h1'] }] } }).ok).toBe(false)
      expect(game.castRaw(1, 'Firestorm', 'bad2', { targetCardIds: ['bears', 'giant'], targetSeatIds: [2] }, { xValue: 2, costs: { payments: [{ cardIds: ['h1', 'h2'] }] } }).ok).toBe(false)
      game.seats[0].manaCounters = { ...none, colorless: 1 }
      expect(game.castRaw(1, 'Firestorm', 'bad3', { targetCardIds: ['bears'], targetSeatIds: [2] }, { xValue: 2, costs: { payments: [{ cardIds: ['h1', 'h2'] }] } }).ok).toBe(false)
      game.seats[0].manaCounters = { ...none, red: 1 }
      const cast = game.castRaw(1, 'Firestorm', 'storm', { targetCardIds: ['bears'], targetSeatIds: [2] }, { xValue: 2, costs: { payments: [{ cardIds: ['h1', 'h2'] }] } })
      expect(cast.ok, cast.error).toBe(true)
      expect(game.seats[0].manaCounters.red).toBe(0)
      expect(game.zone(1, 'graveyardCards')).toEqual(expect.arrayContaining(['h1', 'h2']))
      expect(game.zone(1, 'handCards').filter((id: string) => id.startsWith('h'))).toEqual(['h3'])
      game.drain()
      expect(game.find('bears')).toBeUndefined()
      expect(game.seats[1].lifeTotal).toBe(18)
      expect(game.find('giant').damageMarked ?? 0).toBe(0)
    })
    it('through the client request: X = 3 with three discards and three targets', () => {
      const game: any = familyTable(cards)
      game.mana()
      for (const id of ['h1', 'h2', 'h3']) game.put(1, 'Island', id, 'handCards')
      game.put(1, 'Firestorm', 'storm', 'handCards')
      game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Serra Angel', 'angel')
      const payload = { cardId: 'storm', targetCardIds: ['giant', 'angel'], targetSeatIds: [2], xValue: 3, costs: { payments: [{ cardIds: ['h1', 'h2', 'h3'] }] }, askTargetGroups: true }
      game.state.prioritySeatId = 1
      const card = findCastCard(game.seats, game.state, game.seats[0], 'hand', 'storm')
      const cast: any = castSpell(game.seats, game.state, 1, 'storm', getCardSpellDefinition(card), clientCastTargets(payload), getBattlefieldTriggeredAbilities,
        { ...clientCastOptions(payload), sourceZone: 'hand' } as any)
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(game.find('giant')).toBeUndefined()
      expect(game.find('angel').damageMarked).toBe(3)
      expect(game.seats[1].lifeTotal).toBe(17)
    })
  })

  describe('B30C Realms Uncharted', () => {
    it('{2}{G}: up to four lands with different names; an opponent puts two into your graveyard, the rest go to your hand', () => {
      const game: any = familyTable(cards)
      library(game, [['Forest', 'f1'], ['Forest', 'f2'], ['Island', 'i1'], ['Plains', 'p1'], ['Mountain', 'm1'], ['Lightning Bolt', 'bolt']])
      game.seats[0].manaCounters = { ...none, green: 1, colorless: 1 }
      expect(game.castRaw(1, 'Realms Uncharted', 'short').ok).toBe(false)
      game.seats[0].manaCounters = { ...none, green: 1, colorless: 2 }
      const cast = game.castRaw(1, 'Realms Uncharted', 'realms')
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      // A nonland card isn't among the candidates.
      expect(game.seats[0].pendingLandcycling.candidateCardIds).not.toContain('bolt')
      find(game, ['f1', 'i1', 'p1', 'm1'])
      expect(game.state.pendingKeywordChoice.chooserSeatId).toBe(2)
      game.drain([['f1', 'm1']])
      expect(game.zone(1, 'graveyardCards')).toEqual(expect.arrayContaining(['f1', 'm1']))
      expect(game.zone(1, 'handCards').filter((id: string) => id !== 'short').sort()).toEqual(['i1', 'p1'])
      expect(game.zone(1, 'mainDeck').sort()).toEqual(['bolt', 'f2'])
    })
  })

  describe('B30C Elemental Teachings', () => {
    it('{4}{G}: the two the opponent chooses go to your graveyard, the rest onto the battlefield tapped', () => {
      const game: any = familyTable(cards)
      library(game, [['Forest', 'f1'], ['Island', 'i1'], ['Plains', 'p1'], ['Evolving Wilds', 'wilds'], ['Grizzly Bears', 'bears']])
      game.seats[0].manaCounters = { ...none, green: 1, colorless: 3 }
      expect(game.castRaw(1, 'Elemental Teachings', 'short').ok).toBe(false)
      game.seats[0].manaCounters = { ...none, green: 1, colorless: 4 }
      const cast = game.castRaw(1, 'Elemental Teachings', 'teachings')
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      find(game, ['f1', 'i1', 'p1', 'wilds'])
      expect(game.state.pendingKeywordChoice.chooserSeatId).toBe(2)
      game.drain([['f1', 'i1']])
      expect(game.zone(1, 'graveyardCards')).toEqual(expect.arrayContaining(['f1', 'i1']))
      expect(game.find('p1').rotation).toBe(90)
      expect(game.find('wilds').rotation).toBe(90)
      expect(game.zone(1, 'mainDeck')).toEqual(['bears'])
    })
    it('with only two lands found, both go to the graveyard and nothing enters', () => {
      const game: any = familyTable(cards)
      library(game, [['Forest', 'f1'], ['Island', 'i1'], ['Grizzly Bears', 'bears']])
      game.run('Elemental Teachings', {}, {}, ['f1', 'i1'])
      expect(game.zone(1, 'graveyardCards')).toEqual(expect.arrayContaining(['f1', 'i1']))
      expect(game.zone(1, 'battlefieldCards')).toEqual([])
    })
  })

  describe('B30C Celebrate the Harvest', () => {
    it('{3}{G}: as many basic lands as different powers among your creatures (2, 2, 3: two), tapped', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Grizzly Bears', 'b1'); game.put(1, 'Grizzly Bears', 'b2'); game.put(1, 'Hill Giant', 'giant')
      game.put(2, 'Serra Angel', 'angel')
      library(game, [['Forest', 'f1'], ['Island', 'i1'], ['Plains', 'p1'], ['Command Tower', 'tower']])
      game.seats[0].manaCounters = { ...none, green: 1, colorless: 3 }
      const cast = game.castRaw(1, 'Celebrate the Harvest', 'harvest')
      expect(cast.ok, cast.error).toBe(true)
      game.drain(['f1', 'i1'])
      expect(game.find('f1').rotation).toBe(90)
      expect(game.find('i1').rotation).toBe(90)
      expect(game.zone(1, 'mainDeck').sort()).toEqual(['p1', 'tower'])
    })
    it('no creatures: no search', () => {
      const game: any = familyTable(cards)
      library(game, [['Forest', 'f1']])
      game.run('Celebrate the Harvest')
      expect(game.zone(1, 'mainDeck')).toEqual(['f1'])
    })
  })
})

describe("b30d-halo-forager", () => {
  // B30D: Halo Forager.
  const NAMES = ['Halo Forager', 'Lightning Bolt', 'Divination', 'Shock', 'Grizzly Bears', 'Ancestral Vision', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const total = (seat: any) => Object.values(seat.manaCounters).reduce((sum: number, n: any) => sum + n, 0) as number

  // Cast Halo Forager and answer its enter trigger up to the reflexive trigger's target (or the end).
  function enter(game: any, x: number | null, mana: Record<string, number>) {
    game.seats[0].manaCounters = { ...none, blue: 1, black: 1, colorless: 1 }
    const cast = game.castRaw(1, 'Halo Forager', 'forager')
    expect(cast.ok, cast.error).toBe(true)
    expect(total(game.seats[0])).toBe(0)
    game.resolve()
    game.resolve()
    if (x === null) { game.answer(1, { value: 'no' }); return }
    game.answer(1, { value: 'yes' })
    game.answer(1, { value: String(x), number: x })
    game.seats[0].manaCounters = { ...none, ...mana }
    if (x > 0) {
      // The payment is offered only when it can be made (3 for X = 3 with two mana: declined).
      const canPay = total(game.seats[0]) >= x
      game.answer(1, { value: canPay ? 'pay' : 'decline' })
    }
    if (!game.choice() && game.state.stack.length) game.resolve()
  }
  const castOffered = (game: any, id: string, seatId: number, targets: any = {}) => {
    expect(game.choice()?.decision?.type).toBe('castOffer')
    const card = game.seats[seatId - 1].graveyardCards.find((entry: any) => entry.id === id)
    game.state.prioritySeatId = 1
    return castSpell(game.seats, game.state, 1, id, getCardSpellDefinition(card), targets, getBattlefieldTriggeredAbilities, { sourceZone: 'effect' }) as any
  }

  describe('B30D Halo Forager', () => {
    it('pays X = 1: casts an opponent\'s Lightning Bolt from their graveyard for free (not the mana value 3 card); it is exiled after', () => {
      const game: any = familyTable(cards)
      game.put(2, 'Lightning Bolt', 'bolt', 'graveyardCards')
      game.put(2, 'Divination', 'div', 'graveyardCards')
      enter(game, 1, { colorless: 1 })
      expect(game.seats[0].manaCounters.colorless).toBe(0)
      expect(game.choice().decision.options.map((option: any) => option.value)).toEqual(['bolt'])
      game.answer(1, { value: 'bolt' })
      game.resolve()
      const cast = castOffered(game, 'bolt', 2, { targetSeatId: 2 })
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(17)
      expect(game.zone(2, 'exileCards')).toContain('bolt')
      expect(game.zone(2, 'graveyardCards')).not.toContain('bolt')
    })
    it('X = 3 targets the mana value 3 card in your own graveyard; X can\'t be paid without the mana', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Divination', 'div', 'graveyardCards')
      game.put(1, 'Lightning Bolt', 'bolt', 'graveyardCards')
      for (let index = 0; index < 3; index += 1) game.put(1, 'Island', `lib${index}`, 'mainDeck')
      enter(game, 3, { colorless: 3 })
      expect(game.choice().decision.options.map((option: any) => option.value)).toEqual(['div'])
      game.answer(1, { value: 'div' })
      game.resolve()
      const cast = castOffered(game, 'div', 1)
      expect(cast.ok, cast.error).toBe(true)
      const hand = game.seats[0].handCards.length
      game.drain()
      expect(game.seats[0].handCards.length).toBe(hand + 2)
      expect(game.zone(1, 'exileCards')).toContain('div')
      // Two mana for X = 3: not paid, nothing happens.
      const poor: any = familyTable(cards)
      poor.put(1, 'Divination', 'div', 'graveyardCards')
      enter(poor, 3, { colorless: 2 })
      poor.drain()
      expect(poor.zone(1, 'graveyardCards')).toContain('div')
      expect(poor.state.stack).toHaveLength(0)
    })
    it('paying {0} still triggers (a mana value 0 sorcery); declining does nothing', () => {
      const game: any = familyTable(cards)
      game.put(2, 'Ancestral Vision', 'vision', 'graveyardCards')
      game.put(2, 'Lightning Bolt', 'bolt', 'graveyardCards')
      enter(game, 0, {})
      expect(game.choice().decision.options.map((option: any) => option.value)).toEqual(['vision'])
      const declined: any = familyTable(cards)
      declined.put(2, 'Lightning Bolt', 'bolt', 'graveyardCards')
      enter(declined, null, {})
      declined.drain()
      expect(declined.state.stack).toHaveLength(0)
      expect(declined.zone(2, 'graveyardCards')).toContain('bolt')
    })
  })
})

describe("b30e-open-sweep", () => {
  // B30E: Fang-Druid Summoner, Militant Angel, Pendrell Flux.
  const NAMES = ['Fang-Druid Summoner', 'Militant Angel', 'Pendrell Flux', 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Island', 'Forest', 'Disenchant']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }

  describe('B30E Fang-Druid Summoner', () => {
    it('{3}{G}: searches the library for a creature card with no abilities (not one with abilities)', () => {
      const game: any = familyTable(cards)
      game.seats[0].mainDeck = []
      game.put(1, 'Serra Angel', 'angel', 'mainDeck'); game.put(1, 'Grizzly Bears', 'bears', 'mainDeck'); game.put(1, 'Island', 'isl', 'mainDeck')
      game.seats[0].manaCounters = { ...none, green: 1, colorless: 3 }
      const cast = game.castRaw(1, 'Fang-Druid Summoner', 'druid')
      expect(cast.ok, cast.error).toBe(true)
      expect(game.seats[0].manaCounters.green + game.seats[0].manaCounters.colorless).toBe(0)
      game.resolve()
      game.resolve()
      game.answer(1, { value: 'yes' })
      expect(game.seats[0].pendingLandcycling.candidateCardIds).toEqual(['bears'])
      game.drain(['bears'])
      expect(game.zone(1, 'handCards')).toContain('bears')
    })
    it('takes one from the graveyard instead; declining does nothing', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Hill Giant', 'giant', 'graveyardCards'); game.put(1, 'Serra Angel', 'angel', 'graveyardCards')
      game.enter('Fang-Druid Summoner', 'druid')
      game.drain(['yes', ['giant'], 'no'])
      expect(game.zone(1, 'handCards')).toEqual(['giant'])
      const declined: any = familyTable(cards)
      declined.put(1, 'Hill Giant', 'giant', 'graveyardCards')
      declined.enter('Fang-Druid Summoner', 'druid')
      declined.drain(['no'])
      expect(declined.zone(1, 'graveyardCards')).toEqual(['giant'])
    })
  })

  describe('B30E Militant Angel', () => {
    it('{3}{W}{W}: a Knight for each opponent you attacked this turn (two of three; none before attacking)', () => {
      const game: any = familyTable(cards)
      addSeat(game, cards, 3)
      game.put(1, 'Grizzly Bears', 'b1'); game.put(1, 'Grizzly Bears', 'b2'); game.put(1, 'Hill Giant', 'giant')
      game.enter('Militant Angel', 'first')
      game.drain()
      expect(game.tokens(1, 'Knight')).toHaveLength(0)
      advance(game, 'beginningOfCombat', 1)
      game.state.attackers = []
      game.state.blockers = []
      for (const [id, defender] of [['b1', 2], ['b2', 2], ['giant', 3]] as const) {
        const declared: any = declareAttacker(game.seats, game.state, 1, id, defender)
        expect(declared.ok, declared.error).toBe(true)
        if (declared.turnState && declared.turnState !== game.state) {
          for (const key of Object.keys(game.state)) delete game.state[key]
          Object.assign(game.state, declared.turnState)
        }
      }
      runTo(game, 'postcombatMain'); game.drain()
      game.seats[0].manaCounters = { ...none, white: 2, colorless: 3 }
      const cast = game.castRaw(1, 'Militant Angel', 'angel')
      expect(cast.ok, cast.error).toBe(true)
      expect(game.seats[0].manaCounters.white + game.seats[0].manaCounters.colorless).toBe(0)
      game.drain()
      const knights = game.tokens(1, 'Knight')
      expect(knights).toHaveLength(2)
      expect(game.view(knights[0])).toMatchObject({ power: 2, toughness: 2 })
      expect(game.view(knights[0]).keywords).toContain('Vigilance')
      expect(game.view(game.find('angel')).keywords).toEqual(expect.arrayContaining(['Flying', 'Lifelink']))
    })
  })

  describe('B30E Pendrell Flux', () => {
    it('{1}{U}: the enchanted creature\'s controller pays its mana cost at their upkeep or sacrifices it', () => {
      const game: any = familyTable(cards)
      game.put(2, 'Grizzly Bears', 'bears')
      game.seats[0].manaCounters = { ...none, blue: 1, colorless: 1 }
      const cast = game.castRaw(1, 'Pendrell Flux', 'flux', { targetCardId: 'bears' })
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(game.find('flux').attachedToCardId).toBe('bears')
      // Not the Aura's controller's upkeep.
      game.step('untap', 1); game.drain()
      expect(game.find('bears')).toBeTruthy()
      game.step('untap', 2); game.seats[1].manaCounters = { ...none, green: 1, colorless: 1 }; game.drain(['pay'])
      expect(game.find('bears')).toBeTruthy()
      expect(game.seats[1].manaCounters.green + game.seats[1].manaCounters.colorless).toBe(0)
      game.step('untap', 2); game.seats[1].manaCounters = { ...none, colorless: 2 }; game.drain(['decline'])
      expect(game.find('bears')).toBeUndefined()
    })
    it('can\'t enchant a noncreature permanent', () => {
      const game: any = familyTable(cards)
      game.put(2, 'Forest', 'land')
      expect(game.cast('Pendrell Flux', { targetCardId: 'land' }).ok).toBe(false)
    })
  })
})

describe("b30f-open-sweep", () => {
  // B30F: Berg Strider, Dream Thief, Blazing Shoal, Nourishing Shoal, Sickening Shoal.
  const NAMES = ['Berg Strider', 'Dream Thief', 'Blazing Shoal', 'Nourishing Shoal', 'Sickening Shoal',
    'Grizzly Bears', 'Hill Giant', 'Sol Ring', 'Island', 'Forest', 'Opt', 'Shock', 'Lightning Bolt', 'Shivan Dragon', 'Craw Wurm', 'Llanowar Elves', 'Gravedigger', 'Sengir Vampire']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }

  // The client's request for a card in hand (findCastCard, clientCastTargets, clientCastOptions).
  const request = (game: any, id: string, payload: any, mana: Record<string, number>) => {
    game.seats[0].manaCounters = { ...none, ...mana }
    game.state.prioritySeatId = 1
    const card = findCastCard(game.seats, game.state, game.seats[0], 'hand', id)
    const result = castSpell(game.seats, game.state, 1, id, getCardSpellDefinition(card), clientCastTargets({ cardId: id, ...payload }), getBattlefieldTriggeredAbilities,
      { ...clientCastOptions({ cardId: id, ...payload, askTargetGroups: true }), sourceZone: 'hand' } as any) as any
    if (result.ok) { game.trigger(result.events ?? []); game.drain() }
    return result
  }

  describe('B30F Berg Strider', () => {
    it('{4}{U} with snow mana: taps an opponent\'s artifact, which doesn\'t untap during its controller\'s next untap step', () => {
      const game: any = familyTable(cards)
      game.put(2, 'Sol Ring', 'ring')
      game.put(1, 'Grizzly Bears', 'mine')
      game.seats[0].manaCounters = { ...none, blue: 1, colorless: 4 }
      game.seats[0].snowManaCounters = { ...none, colorless: 1 }
      const cast = game.castRaw(1, 'Berg Strider', 'strider')
      expect(cast.ok, cast.error).toBe(true)
      expect(game.seats[0].manaCounters.blue + game.seats[0].manaCounters.colorless).toBe(0)
      game.resolve()
      // Your own creature isn't a legal target.
      expect(game.offered()).not.toContain('mine')
      game.drain(['ring'])
      expect(game.find('ring').rotation).toBe(90)
      game.step('cleanup', 1); game.drain()
      expect(game.find('ring').rotation).toBe(90)
    })
    it('without snow mana: tapped only; it untaps as usual', () => {
      const game: any = familyTable(cards)
      game.put(2, 'Hill Giant', 'giant')
      game.seats[0].manaCounters = { ...none, blue: 1, colorless: 4 }
      game.seats[0].snowManaCounters = { ...none }
      expect(game.castRaw(1, 'Berg Strider', 'strider').ok).toBe(true)
      game.drain(['giant'])
      expect(game.find('giant').rotation).toBe(90)
      game.step('cleanup', 1); game.drain()
      expect(game.find('giant').rotation ?? 0).toBe(0)
    })
  })

  describe('B30F Dream Thief', () => {
    it('{2}{U}: draws if you cast another blue spell this turn; its own cast doesn\'t count, nor a red spell', () => {
      const game: any = familyTable(cards)
      for (const id of ['d1', 'd2', 'd3', 'd4']) game.put(1, 'Island', id, 'mainDeck')
      game.run('Shock', { targetSeatId: 2 })
      game.seats[0].manaCounters = { ...none, blue: 1, colorless: 2 }
      const cast = game.castRaw(1, 'Dream Thief', 'thief')
      expect(cast.ok, cast.error).toBe(true)
      const hand = game.seats[0].handCards.length
      game.drain()
      expect(game.seats[0].handCards.length).toBe(hand)
      const blue: any = familyTable(cards)
      for (const id of ['d1', 'd2', 'd3', 'd4']) blue.put(1, 'Island', id, 'mainDeck')
      blue.run('Opt', {}, {}, [])
      const before = blue.seats[0].handCards.length
      blue.run('Dream Thief')
      expect(blue.seats[0].handCards.length).toBe(before + 1)
    })
  })

  describe('B30F Shoals', () => {
    it('Blazing Shoal: for {X}{R}{R} (X = 2) +2/+0; for its alternative cost, X is the exiled red card\'s mana value (Shivan Dragon: 6)', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Blazing Shoal', 'shoal', 'handCards')
      expect(request(game, 'shoal', { targetCardId: 'bears', xValue: 2 }, { red: 2, colorless: 1 }).ok).toBe(false)
      const paid = request(game, 'shoal', { targetCardId: 'bears', xValue: 2 }, { red: 2, colorless: 2 })
      expect(paid.ok, paid.error).toBe(true)
      expect(game.view(game.find('bears')).power).toBe(4)
      const alt: any = familyTable(cards)
      alt.put(1, 'Grizzly Bears', 'bears')
      alt.put(1, 'Blazing Shoal', 'shoal', 'handCards')
      alt.put(1, 'Shivan Dragon', 'dragon', 'handCards')
      alt.put(1, 'Craw Wurm', 'wurm', 'handCards')
      // A green card can't pay it.
      expect(request(alt, 'shoal', { targetCardId: 'bears', costs: { alternative: 0, payments: [{ cardIds: ['wurm'] }] } }, {}).ok).toBe(false)
      const free = request(alt, 'shoal', { targetCardId: 'bears', costs: { alternative: 0, payments: [{ cardIds: ['dragon'] }] } }, {})
      expect(free.ok, free.error).toBe(true)
      expect(alt.zone(1, 'exileCards')).toContain('dragon')
      expect(alt.view(alt.find('bears'))).toMatchObject({ power: 8, toughness: 2 })
    })
    it('Nourishing Shoal: X life (X = 3 paid; or a green card with mana value 6)', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Nourishing Shoal', 'shoal', 'handCards')
      const paid = request(game, 'shoal', { xValue: 3 }, { green: 2, colorless: 3 })
      expect(paid.ok, paid.error).toBe(true)
      expect(game.seats[0].lifeTotal).toBe(23)
      game.put(1, 'Nourishing Shoal', 'shoal2', 'handCards')
      game.put(1, 'Craw Wurm', 'wurm', 'handCards')
      const free = request(game, 'shoal2', { costs: { alternative: 0, payments: [{ cardIds: ['wurm'] }] } }, {})
      expect(free.ok, free.error).toBe(true)
      expect(game.seats[0].lifeTotal).toBe(29)
    })
    it('Sickening Shoal: -X/-X (exiling a black card with mana value 5: the Hill Giant... dies)', () => {
      const game: any = familyTable(cards)
      game.put(2, 'Hill Giant', 'giant')
      game.put(2, 'Grizzly Bears', 'bears')
      game.put(1, 'Sickening Shoal', 'shoal', 'handCards')
      game.put(1, 'Sengir Vampire', 'vampire', 'handCards')
      game.put(1, 'Shivan Dragon', 'dragon', 'handCards')
      expect(request(game, 'shoal', { targetCardId: 'giant', costs: { alternative: 0, payments: [{ cardIds: ['dragon'] }] } }, {}).ok).toBe(false)
      const free = request(game, 'shoal', { targetCardId: 'giant', costs: { alternative: 0, payments: [{ cardIds: ['vampire'] }] } }, {})
      expect(free.ok, free.error).toBe(true)
      expect(game.find('giant')).toBeUndefined()
      game.put(1, 'Sickening Shoal', 'shoal2', 'handCards')
      const paid = request(game, 'shoal2', { targetCardId: 'bears', xValue: 1 }, { black: 2, colorless: 1 })
      expect(paid.ok, paid.error).toBe(true)
      expect(game.view(game.find('bears'))).toMatchObject({ power: 1, toughness: 1 })
    })
  })
})

describe("b30g-open-sweep", () => {
  // B30G: Aggravated Assault, Scalelord Reckoner, Forgotten Ancient.
  const NAMES = ['Aggravated Assault', 'Scalelord Reckoner', 'Forgotten Ancient', 'Grizzly Bears', 'Hill Giant', 'Shivan Dragon', 'Sol Ring', 'Forest',
    'Lightning Bolt', 'Shock', 'Murder', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const opponentCasts = (game: any, seatId: number, name: string, targets: any) => {
    game.state.prioritySeatId = seatId
    game.state.activeSeatId = seatId
    const cast = game.castRaw(seatId, name, `${name}-${seatId}`, targets)
    expect(cast.ok, cast.error).toBe(true)
    return cast
  }

  describe('B30G Aggravated Assault', () => {
    it('{2}{R}; {3}{R}{R}, as a sorcery: untaps your creatures and adds a combat and a main phase after this main phase', () => {
      const game: any = familyTable(cards)
      game.seats[0].manaCounters = { ...none, red: 1, colorless: 2 }
      const cast = game.castRaw(1, 'Aggravated Assault', 'assault')
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      const mine = game.put(1, 'Grizzly Bears', 'bears'); mine.rotation = 90
      const theirs = game.put(2, 'Hill Giant', 'giant'); theirs.rotation = 90
      Object.assign(game.state, { step: 'precombatMain', activeSeatId: 1, prioritySeatId: 1 })
      game.seats[0].manaCounters = { ...none, red: 2, colorless: 2 }
      expect((activateLandAbility(game.seats, game.state, 1, 'assault', 0) as any).ok).toBe(false)
      game.seats[0].manaCounters = { ...none, red: 2, colorless: 3 }
      const used: any = activateLandAbility(game.seats, game.state, 1, 'assault', 0)
      expect(used.ok, used.error).toBe(true)
      expect(game.seats[0].manaCounters.red + game.seats[0].manaCounters.colorless).toBe(0)
      game.drain()
      expect(game.find('bears').rotation ?? 0).toBe(0)
      expect(game.find('giant').rotation).toBe(90)
      expect(game.state.additionalCombatPhasesPending).toBe(1)
      expect(game.state.additionalMainPhasesPending).toBe(1)
    })
    it('not at instant speed (during combat or on an opponent\'s turn); not without {3}{R}{R}', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Aggravated Assault', 'assault')
      Object.assign(game.state, { step: 'declareAttackers', activeSeatId: 1, prioritySeatId: 1 })
      expect(game.activate('assault').ok).toBe(false)
      Object.assign(game.state, { step: 'precombatMain', activeSeatId: 2, prioritySeatId: 1 })
      expect(game.activate('assault').ok).toBe(false)
    })
  })

  describe('B30G Scalelord Reckoner', () => {
    it('an opponent targets a Dragon you control: destroy target nonland permanent that player controls', () => {
      const game: any = familyTable(cards)
      addSeat(game, cards, 3)
      game.put(1, 'Scalelord Reckoner', 'reckoner')
      game.put(1, 'Shivan Dragon', 'dragon')
      game.put(2, 'Sol Ring', 'ring2'); game.put(2, 'Forest', 'land2')
      game.put(3, 'Sol Ring', 'ring3')
      opponentCasts(game, 2, 'Shock', { targetCardId: 'dragon' })
      // Only seat 2's nonland permanents: not its land, not seat 3's.
      expect(game.offered().sort()).toEqual(['ring2'])
      game.drain(['ring2'])
      expect(game.find('ring2')).toBeUndefined()
      expect(game.find('ring3')).toBeTruthy()
    })
    it('itself is a Dragon; a non-Dragon creature, or your own spell, doesn\'t trigger it', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Scalelord Reckoner', 'reckoner')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Hill Giant', 'giant')
      opponentCasts(game, 2, 'Shock', { targetCardId: 'bears' })
      expect(game.state.stack).toHaveLength(1)
      game.state.stack = []
      opponentCasts(game, 1, 'Shock', { targetCardId: 'reckoner' })
      expect(game.state.stack).toHaveLength(1)
      game.state.stack = []
      opponentCasts(game, 2, 'Murder', { targetCardId: 'reckoner' })
      game.drain(['giant'])
      expect(game.find('giant')).toBeUndefined()
    })
  })

  describe('B30G Forgotten Ancient', () => {
    it('{3}{G}; whenever any player casts a spell it may get a +1/+1 counter; at your upkeep it moves them onto other creatures', () => {
      const game: any = familyTable(cards)
      game.seats[0].manaCounters = { ...none, green: 1, colorless: 3 }
      const cast = game.castRaw(1, 'Forgotten Ancient', 'ancient')
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'giant')
      game.run('Lightning Bolt', { targetSeatId: 2 }, {}, ['yes'])
      game.state.activeSeatId = 2
      game.cast('Shock', { targetSeatId: 1 }, {}, 2); game.drain(['yes'])
      game.state.activeSeatId = 1
      game.run('Lightning Bolt', { targetSeatId: 2 }, {}, ['no'])
      expect(game.find('ancient').plusOneCounters).toBe(2)
      // Upkeep: one onto the Bears, one onto the opponent's Giant, then stop (none left).
      game.step('untap', 1)
      game.drain(['bears', `ancient\u0000+1/+1`, 'done', 'giant', `ancient\u0000+1/+1`])
      expect(game.find('ancient').plusOneCounters ?? 0).toBe(0)
      expect(game.find('bears').plusOneCounters).toBe(1)
      expect(game.find('giant').plusOneCounters).toBe(1)
    })
  })
})

describe("b30h-open-sweep", () => {
  // B30H: Angel's Grace, Midnight Ritual, Torment of Hailfire, Roiling Waters, Rooftop Storm, Sauron's Ransom, Prismatic Boon.
  const NAMES = ["Angel's Grace", 'Midnight Ritual', 'Torment of Hailfire', 'Roiling Waters', 'Rooftop Storm', "Sauron's Ransom", 'Prismatic Boon',
    'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Gravedigger', 'Lightning Bolt', 'Shock', 'Sol Ring', 'Island', 'Forest', 'Plains', 'Swamp', 'Mountain', 'Walking Corpse', 'Doom Blade']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const total = (seat: any) => Object.values(seat.manaCounters).reduce((sum: number, n: any) => sum + n, 0) as number
  const library = (game: any, seatId: number, ids: string[]) => {
    game.seats[seatId - 1].mainDeck = []
    ids.map((id, index) => [id, index] as const).reverse().forEach(([id, index]) => game.put(seatId, ['Forest', 'Island', 'Plains', 'Swamp', 'Mountain'][index % 5], id, 'mainDeck'))
  }

  // The browser's cast (askTargetGroups, as tests/r45-target-group-casts.test.ts): each prompt's answer goes into the next request.
  function clientCast(g: any, cardId: string, answers: string[], extra: any = {}) {
    let targets: any = {}; let options: any = extra
    for (let guard = 0; guard < 8; guard += 1) {
      const payload = { cardId, ...targets, ...options, askTargetGroups: true }
      g.state.prioritySeatId = 1
      const card = findCastCard(g.seats, g.state, g.seats[0], 'hand', cardId)
      const response: any = castSpell(g.seats, g.state, 1, cardId, getCardSpellDefinition(card), clientCastTargets(payload), getBattlefieldTriggeredAbilities,
        { ...clientCastOptions(payload), sourceZone: 'hand' } as any)
      if (!response.targetGroupChoice) return response
      const value: any = chooseTargetGroup(response.targetGroupChoice, 'the spell', (seatId) => `Player ${seatId}`, () => answers.shift()!)
      ;[targets, options] = addTargetGroup(targets, options, response.targetGroupChoice, value)
    }
    throw new Error('The cast never finished.')
  }

  describe("B30H Angel's Grace", () => {
    it('{W}, split second: you can\'t lose this turn, opponents can\'t win, damage leaves you at 1; it ends with the turn', () => {
      const game: any = familyTable(cards)
      game.seats[0].manaCounters = { ...none, colorless: 1 }
      expect(game.castRaw(1, "Angel's Grace", 'short').ok).toBe(false)
      game.seats[0].manaCounters = { ...none, white: 1 }
      const cast = game.castRaw(1, "Angel's Grace", 'grace')
      expect(cast.ok, cast.error).toBe(true)
      // Split second: nothing else is cast while it is on the stack.
      game.state.prioritySeatId = 2
      game.seats[1].manaCounters = { ...none, red: 1 }
      expect(game.castRaw(2, 'Lightning Bolt', 'bolt', { targetSeatId: 1 }).ok).toBe(false)
      game.state.stack = game.state.stack.filter((item: any) => item.sourceCardId === 'grace')
      game.drain()
      game.seats[0].lifeTotal = 2
      game.state.activeSeatId = 2
      game.cast('Lightning Bolt', { targetSeatId: 1 }, {}, 2); game.drain()
      expect(game.seats[0].lifeTotal).toBe(1)
      const kinds = (game.state.playerEffects ?? []).filter((effect: any) => effect.seatId === 1).map((effect: any) => effect.kind)
      expect(kinds).toEqual(expect.arrayContaining(['cantLoseGame', 'damageCantReduceLifeBelowOne']))
      expect((game.state.playerEffects ?? []).filter((effect: any) => effect.seatId === 2).map((effect: any) => effect.kind)).toContain('cantWinGame')
      expect((game.state.playerEffects ?? []).every((effect: any) => effect.expires === 'endOfTurn')).toBe(true)
    })
  })

  describe('B30H Midnight Ritual', () => {
    it('{X}{2}{B} with X = 2: exiles two creature cards from your graveyard and makes two Zombies', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Grizzly Bears', 'g1', 'graveyardCards'); game.put(1, 'Hill Giant', 'g2', 'graveyardCards'); game.put(1, 'Island', 'g3', 'graveyardCards')
      game.put(2, 'Serra Angel', 'theirs', 'graveyardCards')
      game.seats[0].manaCounters = { ...none, black: 1, colorless: 3 }
      expect(game.castRaw(1, 'Midnight Ritual', 'short', { targetCardIds: ['g1', 'g2'] }, { xValue: 2 }).ok).toBe(false)
      game.seats[0].manaCounters = { ...none, black: 1, colorless: 4 }
      expect(game.castRaw(1, 'Midnight Ritual', 'opp', { targetCardIds: ['g1', 'theirs'] }, { xValue: 2 }).ok).toBe(false)
      expect(game.castRaw(1, 'Midnight Ritual', 'land', { targetCardIds: ['g1', 'g3'] }, { xValue: 2 }).ok).toBe(false)
      const cast = game.castRaw(1, 'Midnight Ritual', 'ritual', { targetCardIds: ['g1', 'g2'] }, { xValue: 2 })
      expect(cast.ok, cast.error).toBe(true)
      expect(total(game.seats[0])).toBe(0)
      game.drain()
      expect(game.zone(1, 'exileCards')).toEqual(expect.arrayContaining(['g1', 'g2']))
      const zombies = game.tokens(1, 'Zombie')
      expect(zombies).toHaveLength(2)
      expect(game.view(zombies[0])).toMatchObject({ power: 2, toughness: 2 })
    })
    it('a target that left the graveyard makes no Zombie', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Grizzly Bears', 'g1', 'graveyardCards'); game.put(1, 'Hill Giant', 'g2', 'graveyardCards')
      expect(game.cast('Midnight Ritual', { targetCardIds: ['g1', 'g2'] }, { xValue: 2 }).ok).toBe(true)
      game.seats[0].graveyardCards = game.seats[0].graveyardCards.filter((card: any) => card.id !== 'g2')
      game.drain()
      expect(game.tokens(1, 'Zombie')).toHaveLength(1)
    })
  })

  describe('B30H Torment of Hailfire', () => {
    it('{X}{B}{B} with X = 2: each opponent, twice, sacrifices a nonland permanent, discards, or loses 3 life', () => {
      const game: any = familyTable(cards)
      addSeat(game, cards, 3)
      game.put(2, 'Sol Ring', 'ring'); game.put(2, 'Forest', 'land'); game.put(2, 'Shock', 'card', 'handCards')
      game.seats[0].manaCounters = { ...none, black: 2, colorless: 1 }
      expect(game.castRaw(1, 'Torment of Hailfire', 'short', {}, { xValue: 2 }).ok).toBe(false)
      game.seats[0].manaCounters = { ...none, black: 2, colorless: 2 }
      const cast = game.castRaw(1, 'Torment of Hailfire', 'hailfire', {}, { xValue: 2 })
      expect(cast.ok, cast.error).toBe(true)
      // Pass 1: seat 2 sacrifices the Sol Ring (not its land), seat 3 loses 3 life; pass 2: seat 2 discards, seat 3 discards with an empty hand.
      game.seats[2].handCards = []
      game.drain(['sacrifice', 'life', 'discard', 'card', 'discard'])
      expect(game.find('ring')).toBeUndefined()
      expect(game.find('land')).toBeTruthy()
      expect(game.zone(2, 'graveyardCards')).toEqual(expect.arrayContaining(['ring', 'card']))
      expect(game.seats[1].lifeTotal).toBe(20)
      expect(game.seats[2].lifeTotal).toBe(14)
      expect(game.seats[0].lifeTotal).toBe(20)
    })
    it('X = 0 does nothing', () => {
      const game: any = familyTable(cards)
      game.run('Torment of Hailfire', {}, { xValue: 0 })
      expect(game.seats[1].lifeTotal).toBe(20)
    })
  })

  describe('B30H Roiling Waters', () => {
    it('{5}{U}{U} from the browser: up to two creatures your opponents control return; target player draws two', () => {
      const game: any = familyTable(cards)
      game.put(2, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'giant'); game.put(1, 'Serra Angel', 'mine')
      library(game, 2, ['d1', 'd2', 'd3'])
      game.put(1, 'Roiling Waters', 'waters', 'handCards')
      game.seats[0].manaCounters = { ...none, blue: 2, colorless: 5 }
      const cast = clientCast(game, 'waters', ['1,2', '2'])
      expect(cast.ok, cast.error).toBe(true)
      expect(total(game.seats[0])).toBe(0)
      game.drain()
      expect(game.zone(2, 'handCards')).toEqual(expect.arrayContaining(['bears', 'giant', 'd1', 'd2']))
      expect(game.find('mine')).toBeTruthy()
    })
    it('your own creature isn\'t a legal target; no creature at all still draws (an illegal one is dropped)', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Serra Angel', 'mine'); game.put(2, 'Grizzly Bears', 'bears')
      library(game, 1, ['d1', 'd2', 'd3'])
      expect(game.cast('Roiling Waters', { targetCardIds: ['mine'], targetSeatId: 1 }).ok).toBe(false)
      game.state.stack = []
      game.put(1, 'Roiling Waters', 'waters', 'handCards')
      const cast = clientCast(game, 'waters', ['1', '1'])
      expect(cast.ok, cast.error).toBe(true)
      game.kill('bears')
      game.drain()
      expect(game.zone(1, 'handCards')).toEqual(expect.arrayContaining(['d1', 'd2']))
    })
  })

  describe('B30H Rooftop Storm', () => {
    it('{5}{U}: Zombie creature spells for {0} instead of their mana cost; other creatures pay as usual', () => {
      const game: any = familyTable(cards)
      game.seats[0].manaCounters = { ...none, blue: 1, colorless: 5 }
      expect(game.castRaw(1, 'Rooftop Storm', 'storm').ok).toBe(true)
      game.drain()
      game.seats[0].manaCounters = { ...none }
      const zombie = game.castRaw(1, 'Walking Corpse', 'corpse', {}, { useFreeCastStatic: true })
      expect(zombie.ok, zombie.error).toBe(true)
      game.drain()
      expect(game.find('corpse')).toBeTruthy()
      expect(game.castRaw(1, 'Grizzly Bears', 'bears', {}, { useFreeCastStatic: true }).ok).toBe(false)
    })
  })

  describe("B30H Sauron's Ransom", () => {
    it('{1}{U}{B}: the chosen opponent splits your top four cards; you take a pile; the Ring tempts you', () => {
      const game: any = familyTable(cards)
      library(game, 1, ['c1', 'c2', 'c3', 'c4', 'c5'])
      game.put(1, 'Grizzly Bears', 'bearer')
      game.seats[0].manaCounters = { ...none, blue: 1, black: 1 }
      expect(game.castRaw(1, "Sauron's Ransom", 'short').ok).toBe(false)
      game.seats[0].manaCounters = { ...none, blue: 1, black: 1, colorless: 1 }
      const cast = game.castRaw(1, "Sauron's Ransom", 'ransom')
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      expect(game.choice().chooserSeatId).toBe(2)
      game.drain([['c1', 'c2'], 'face-up'])
      expect(game.zone(1, 'handCards')).toEqual(expect.arrayContaining(['c1', 'c2']))
      expect(game.zone(1, 'graveyardCards')).toEqual(expect.arrayContaining(['c3', 'c4']))
      expect(game.state.ringLevelsBySeatId?.[1]).toBe(1)
    })
  })

  describe('B30H Prismatic Boon', () => {
    it('{X}{W}{U}, X = 2: two creatures gain protection from the chosen color until end of turn', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Hill Giant', 'giant'); game.put(1, 'Serra Angel', 'angel')
      game.seats[0].manaCounters = { ...none, white: 1, blue: 1, colorless: 1 }
      expect(game.castRaw(1, 'Prismatic Boon', 'short', { targetCardIds: ['bears', 'giant'] }, { xValue: 2 }).ok).toBe(false)
      game.seats[0].manaCounters = { ...none, white: 1, blue: 1, colorless: 2 }
      const cast = game.castRaw(1, 'Prismatic Boon', 'boon', { targetCardIds: ['bears', 'giant'] }, { xValue: 2 })
      expect(cast.ok, cast.error).toBe(true)
      game.drain(['black'])
      expect(game.view(game.find('bears')).keywords).toContain('Protection from black')
      expect(game.view(game.find('giant')).keywords).toContain('Protection from black')
      expect(game.view(game.find('angel')).keywords).not.toContain('Protection from black')
      game.state.activeSeatId = 2
      expect(game.cast('Doom Blade', { targetCardId: 'bears' }, {}, 2).ok).toBe(false)
    })
  })
})

describe("b30i-open-sweep", () => {
  // B30I: Contractual Safeguard.
  const NAMES = ['Blood on the Snow', 'Abigale, Eloquent First-Year', 'Contractual Safeguard', 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Craw Wurm',
    'Shivan Dragon', 'Jace Beleren', 'Vampire Nighthawk', 'Island', 'Zombify']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }

  describe('B30I Contractual Safeguard', () => {
    it('{2}{W} in your main phase: a shield counter, then a counter of a chosen kind on each other creature you control', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Hill Giant', 'giant'); game.put(1, 'Serra Angel', 'angel')
      game.put(2, 'Craw Wurm', 'wurm')
      game.find('giant').plusOneCounters = 1
      Object.assign(game.state, { step: 'precombatMain', activeSeatId: 1, prioritySeatId: 1 })
      game.seats[0].manaCounters = { ...none, white: 1, colorless: 2 }
      const cast = game.castRaw(1, 'Contractual Safeguard', 'safeguard')
      expect(cast.ok, cast.error).toBe(true)
      // The shield counter on the Bears; then the Bears' shield kind onto each other creature you control.
      game.drain(['bears', 'bears'])
      expect(game.find('giant').counters?.shield ?? game.find('giant').shieldCounters).toBe(1)
      expect(game.find('angel').counters?.shield ?? game.find('angel').shieldCounters).toBe(1)
      expect(game.find('bears').counters?.shield ?? game.find('bears').shieldCounters).toBe(1)
      expect(game.find('wurm').counters?.shield ?? game.find('wurm').shieldCounters ?? 0).toBe(0)
    })
    it('outside your main phase no shield counter: the Giant\'s +1/+1 kind goes on the others', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Hill Giant', 'giant')
      game.find('giant').plusOneCounters = 1
      Object.assign(game.state, { step: 'declareAttackers', activeSeatId: 2, prioritySeatId: 1 })
      game.run('Contractual Safeguard')
      expect(game.find('bears').plusOneCounters).toBe(1)
      expect(game.find('giant').plusOneCounters).toBe(1)
    })
  })
})

describe("b30j-tidal-influence", () => {
  // B30J: Tidal Influence.
  const NAMES = ['Tidal Influence', 'Island', 'Grizzly Bears', 'Merfolk of the Pearl Trident', 'Zombify']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const power = (game: any, id: string) => { refreshBattlefieldRuleEffects(game.seats, game.state); return game.view(game.find(id)).power }
  const tides = (game: any) => game.find('tidal').tideCounters ?? 0

  describe('B30J Tidal Influence', () => {
    it('{2}{U}, one tide counter: blue creatures (both players\') get -2/-0; one each upkeep; three: +2/+0; four: all removed', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Merfolk of the Pearl Trident', 'mine'); game.put(2, 'Merfolk of the Pearl Trident', 'theirs'); game.put(1, 'Grizzly Bears', 'bears')
      game.seats[0].manaCounters = { ...none, blue: 1, colorless: 1 }
      expect(game.castRaw(1, 'Tidal Influence', 'short').ok).toBe(false)
      game.seats[0].manaCounters = { ...none, blue: 1, colorless: 2 }
      const cast = game.castRaw(1, 'Tidal Influence', 'tidal')
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(tides(game)).toBe(1)
      expect([power(game, 'mine'), power(game, 'theirs'), power(game, 'bears')]).toEqual([-1, -1, 2])
      const upkeep = (seatId = 1) => { game.step('untap', seatId); game.drain() }
      upkeep(2); expect(tides(game)).toBe(1)
      upkeep(); expect(tides(game)).toBe(2)
      expect(power(game, 'mine')).toBe(1)
      upkeep(); expect(tides(game)).toBe(3)
      expect([power(game, 'mine'), power(game, 'theirs'), power(game, 'bears')]).toEqual([3, 3, 2])
      upkeep(); game.drain()
      expect(tides(game)).toBe(0)
      expect(power(game, 'mine')).toBe(1)
    })
    it('can\'t be cast while a permanent named Tidal Influence is on the battlefield (any player\'s)', () => {
      const game: any = familyTable(cards)
      game.put(2, 'Tidal Influence', 'other')
      game.seats[0].manaCounters = { ...none, blue: 1, colorless: 2 }
      expect(game.castRaw(1, 'Tidal Influence', 'tidal').ok).toBe(false)
      game.seats[1].battlefieldCards = []
      expect(game.castRaw(1, 'Tidal Influence', 'tidal2').ok).toBe(true)
    })
  })
})

describe("b30k-talent-of-the-telepath", () => {
  // B30K: Talent of the Telepath.
  const NAMES = ['Talent of the Telepath', 'Lightning Bolt', 'Divination', 'Shock', 'Grizzly Bears', 'Island', 'Forest']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  // Seat 2's library, top card first.
  const library = (game: any, entries: [string, string][]) => {
    game.seats[1].mainDeck = []
    for (const [name, id] of [...entries].reverse()) game.put(2, name, id, 'mainDeck')
  }
  const castOffered = (game: any, id: string, targets: any = {}) => {
    expect(game.choice()?.decision?.type).toBe('castOffer')
    const card = game.seats[1].mainDeck.find((entry: any) => entry.id === id)
    game.state.prioritySeatId = 1
    const cast = castSpell(game.seats, game.state, 1, id, getCardSpellDefinition(card), targets, getBattlefieldTriggeredAbilities, { sourceZone: 'effect' }) as any
    expect(cast.ok, cast.error).toBe(true)
    return cast
  }
  const SEVEN: [string, string][] = [['Lightning Bolt', 'bolt'], ['Grizzly Bears', 'bears'], ['Shock', 'shock'], ['Island', 'i1'], ['Forest', 'f1'], ['Island', 'i2'], ['Forest', 'f2'], ['Island', 'eighth']]

  describe('B30K Talent of the Telepath', () => {
    it('{2}{U}{U}: casts one revealed instant for free; the other six go to their graveyard; the eighth card stays', () => {
      const game: any = familyTable(cards)
      library(game, SEVEN)
      game.seats[0].manaCounters = { ...none, blue: 2, colorless: 1 }
      expect(game.castRaw(1, 'Talent of the Telepath', 'short', { targetSeatId: 2 }).ok).toBe(false)
      game.seats[0].manaCounters = { ...none, blue: 2, colorless: 2 }
      expect(game.castRaw(1, 'Talent of the Telepath', 'self', { targetSeatId: 1 }).ok).toBe(false)
      const cast = game.castRaw(1, 'Talent of the Telepath', 'talent', { targetSeatId: 2 })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      castOffered(game, 'bolt', { targetSeatId: 2 })
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(17)
      expect(game.zone(2, 'graveyardCards')).toEqual(expect.arrayContaining(['bears', 'shock', 'i1', 'f1', 'i2', 'f2', 'bolt']))
      expect(game.zone(2, 'mainDeck')).toEqual(['eighth'])
    })
    it('spell mastery: two instant or sorcery cards in your graveyard let you cast two', () => {
      const game: any = familyTable(cards)
      library(game, SEVEN)
      game.put(1, 'Divination', 'g1', 'graveyardCards'); game.put(1, 'Shock', 'g2', 'graveyardCards')
      game.cast('Talent of the Telepath', { targetSeatId: 2 })
      game.resolve()
      castOffered(game, 'bolt', { targetSeatId: 2 })
      // The offer comes again at once (up to two).
      castOffered(game, 'shock', { targetSeatId: 2 })
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(15)
      expect(game.zone(2, 'mainDeck')).toEqual(['eighth'])
    })
  })
})

describe("b30l-arcane-bombardment", () => {
  const castSpellAnsweringOffers = castSpell
  // B30L: Arcane Bombardment.
  const NAMES = ['Arcane Bombardment', 'Lightning Bolt', 'Shock', 'Divination', 'Grizzly Bears', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const castCopy = (game: any, name: string, targets: any = {}) => {
    const offer = game.choice()?.decision
    expect(offer?.type).toBe('castOffer')
    const option = offer.options.find((entry: any) => entry.name === name)
    expect(option?.copy).toBe(true)
    game.state.prioritySeatId = 1
    const cast: any = castSpellAnsweringOffers(game.seats, game.state, 1, option.id, getCardSpellDefinition(option.spellCard), targets, getBattlefieldTriggeredAbilities, { sourceZone: 'effect' })
    expect(cast.ok, cast.error).toBe(true)
    return cast
  }

  describe('B30L Arcane Bombardment', () => {
    it('{4}{R}{R}; your first instant or sorcery each turn exiles one at random from your graveyard; you may cast copies of each card exiled with it', () => {
      const game: any = familyTable(cards)
      game.seats[0].manaCounters = { ...none, red: 2, colorless: 3 }
      expect(game.castRaw(1, 'Arcane Bombardment', 'short').ok).toBe(false)
      game.seats[0].manaCounters = { ...none, red: 2, colorless: 4 }
      const cast = game.castRaw(1, 'Arcane Bombardment', 'bombard')
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      game.put(1, 'Lightning Bolt', 'gy-bolt', 'graveyardCards')
      game.put(1, 'Grizzly Bears', 'gy-bears', 'graveyardCards')
      const shock = game.cast('Shock', { targetSeatId: 2 })
      game.trigger(shock.events ?? [])
      game.resolve()
      // The only instant or sorcery card: the Bolt is exiled with it, and its copy is offered.
      expect(game.zone(1, 'exileCards')).toContain('gy-bolt')
      expect(game.zone(1, 'graveyardCards')).toContain('gy-bears')
      castCopy(game, 'Lightning Bolt', { targetSeatId: 2 })
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(15)
      // The second instant this turn doesn't trigger it; the Bolt card stays exiled.
      const second = game.cast('Shock', { targetSeatId: 2 }); game.trigger(second.events ?? []); game.drain()
      expect(game.seats[1].lifeTotal).toBe(13)
      expect(game.zone(1, 'exileCards')).toContain('gy-bolt')
    })
    it('next turn: two cards exiled with it give two copies (Shock is exiled now)', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Arcane Bombardment', 'bombard')
      game.put(1, 'Lightning Bolt', 'gy-bolt', 'graveyardCards')
      const first = game.cast('Divination'); game.trigger(first.events ?? []); game.resolve()
      castCopy(game, 'Lightning Bolt', { targetSeatId: 2 })
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(17)
      // A new turn of yours (the turn's cast history starts again).
      game.step('cleanup', 1); game.drain(); game.step('cleanup', 2); game.drain()
      Object.assign(game.state, { step: 'precombatMain', prioritySeatId: 1 })
      // Only the Shock is an instant or sorcery card in your graveyard (the first Divination is put aside).
      game.seats[0].graveyardCards = []
      game.put(1, 'Shock', 'gy-shock', 'graveyardCards')
      const next = game.cast('Divination'); game.trigger(next.events ?? []); game.resolve()
      castCopy(game, 'Lightning Bolt', { targetSeatId: 2 })
      castCopy(game, 'Shock', { targetSeatId: 2 })
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(12)
    })
  })
})

describe("b30m-venture-forth", () => {
  // B30M: Venture Forth.
  const NAMES = ['Venture Forth', 'Jungle Hollow', 'Grizzly Bears', 'Lightning Bolt', 'Forest', 'Island', 'Hill Giant']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  // Your library, top card first.
  const library = (game: any, entries: [string, string][]) => {
    game.seats[0].mainDeck = []
    // A deck's cards carry their land rules from the local catalog (deck-cards.mjs).
    for (const [name, id] of [...entries].reverse()) { const card = game.put(1, name, id, 'mainDeck'); Object.assign(card, withLocalCatalogData(card, cards.get(name)), { id }) }
  }
  const exiled = (game: any, id: string) => game.seats[0].exileCards.find((card: any) => card.id === id)

  describe('B30M Venture Forth', () => {
    it('{3}{G}: exiles until a land; the land enters (tapped, with its own trigger: Jungle Hollow); the rest go to the bottom; it is exiled with three time counters', () => {
      const game: any = familyTable(cards)
      library(game, [['Grizzly Bears', 'b1'], ['Lightning Bolt', 'b2'], ['Jungle Hollow', 'hollow'], ['Hill Giant', 'after']])
      game.seats[0].manaCounters = { ...none, green: 1, colorless: 2 }
      expect(game.castRaw(1, 'Venture Forth', 'short').ok).toBe(false)
      game.seats[0].manaCounters = { ...none, green: 1, colorless: 3 }
      const cast = game.castRaw(1, 'Venture Forth', 'venture')
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(game.find('hollow')).toBeTruthy()
      expect(game.find('hollow').rotation).toBe(90)
      expect(game.seats[0].lifeTotal).toBe(21)
      const deck = game.zone(1, 'mainDeck')
      expect(deck.at(-1)).toBe('after')
      expect(deck.slice(0, 2).sort()).toEqual(['b1', 'b2'])
      expect(exiled(game, 'venture')).toMatchObject({ timeCounters: 3, suspendInExile: true })
    })
    it('no land: every card goes to the bottom; suspend 3 for {1}{G} from the hand', () => {
      const game: any = familyTable(cards)
      library(game, [['Grizzly Bears', 'b1'], ['Lightning Bolt', 'b2']])
      game.run('Venture Forth')
      expect(game.zone(1, 'mainDeck').sort()).toEqual(['b1', 'b2'])
      expect(game.zone(1, 'battlefieldCards')).toEqual([])
      const suspended: any = familyTable(cards)
      const card = suspended.put(1, 'Venture Forth', 'vf', 'handCards')
      suspended.seats[0].manaCounters = { ...none, colorless: 2 }
      expect((activateKeywordAbility(suspended.seats, suspended.state, 1, card.id, 'suspend') as any).ok).toBe(false)
      suspended.seats[0].manaCounters = { ...none, green: 1, colorless: 1 }
      expect((activateKeywordAbility(suspended.seats, suspended.state, 1, card.id, 'suspend') as any).ok).toBe(true)
      expect(suspended.seats[0].exileCards.find((entry: any) => entry.id === 'vf')).toMatchObject({ timeCounters: 3, suspendInExile: true })
    })
  })
})

describe("b30n-oriss-samite-guardian", () => {
  // B30N: Oriss, Samite Guardian.
  const NAMES = ['Oriss, Samite Guardian', 'Grizzly Bears', 'Hill Giant', 'Lightning Bolt', 'Shock', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }

  describe('B30N Oriss, Samite Guardian', () => {
    it('{1}{W}{W}; {T}: prevents all damage to target creature this turn', () => {
      const game: any = familyTable(cards)
      game.seats[0].manaCounters = { ...none, white: 2, colorless: 1 }
      const cast = game.castRaw(1, 'Oriss, Samite Guardian', 'cast-oriss')
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(game.find('cast-oriss')).toBeTruthy()
      game.seats[0].battlefieldCards = []
      game.put(1, 'Oriss, Samite Guardian', 'oriss')
      game.put(1, 'Grizzly Bears', 'bears')
      game.act('oriss', { targetCardId: 'bears' })
      expect(game.find('oriss').rotation).toBe(90)
      game.state.activeSeatId = 2
      game.cast('Lightning Bolt', { targetCardId: 'bears' }, {}, 2); game.drain()
      expect(game.find('bears')).toBeTruthy()
      expect(game.find('bears').damageMarked ?? 0).toBe(0)
    })
    it('Grandeur: discard another Oriss: the target player can\'t cast spells and their creatures can\'t attack this turn', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Oriss, Samite Guardian', 'oriss')
      game.put(2, 'Hill Giant', 'giant')
      game.put(1, 'Grizzly Bears', 'not-oriss', 'handCards')
      // Another card with another name can't pay it.
      expect(game.activate('oriss', { index: 1, targetSeatId: 2, costPayments: [{ cardIds: ['not-oriss'] }] }).ok).toBe(false)
      game.put(1, 'Oriss, Samite Guardian', 'second', 'handCards')
      game.act('oriss', { index: 1, targetSeatId: 2, costPayments: [{ cardIds: ['second'] }] })
      expect(game.zone(1, 'graveyardCards')).toContain('second')
      expect(game.find('oriss').rotation ?? 0).toBe(0)
      game.state.activeSeatId = 2; game.state.prioritySeatId = 2
      game.seats[1].manaCounters = { ...none, red: 1 }
      expect(game.castRaw(2, 'Shock', 'shock', { targetSeatId: 1 }).ok).toBe(false)
      // A creature that comes later can't attack either.
      game.put(2, 'Grizzly Bears', 'late')
      advance(game, 'beginningOfCombat', 2)
      refreshBattlefieldRuleEffects(game.seats, game.state)
      expect((declareAttacker(game.seats, game.state, 2, 'giant', 1) as any).ok).toBe(false)
      expect((declareAttacker(game.seats, game.state, 2, 'late', 1) as any).ok).toBe(false)
    })
  })
})

describe("b30o-counters-and-chroma", () => {
  // B30O: Lumbering Megasloth, Phosphorescent Feast (B30's counters among players and permanents, and chroma).
  const NAMES = ['Lumbering Megasloth', 'Phosphorescent Feast', 'Grizzly Bears', 'Hill Giant', 'Craw Wurm', 'Kitchen Finks', 'Island', 'Forest', 'Llanowar Elves', 'Zombify']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }

  describe('B30O Lumbering Megasloth', () => {
    it('costs {1} less for each counter among players (poison, energy) and permanents (any kind, either side): 5 counters, {5}{G}{G}', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Grizzly Bears', 'bears').plusOneCounters = 2
      game.put(2, 'Hill Giant', 'giant').counters = { stun: 1 }
      game.seats[1].poisonCounters = 1
      game.seats[0].energyCounters = 1
      expect(countersAmongPlayersAndPermanents(game.seats, () => 0)).toBe(2)
      game.seats[0].manaCounters = { ...none, green: 2, colorless: 4 }
      expect(game.castRaw(1, 'Lumbering Megasloth', 'short').ok).toBe(false)
      game.seats[0].manaCounters = { ...none, green: 2, colorless: 5 }
      const cast = game.castRaw(1, 'Lumbering Megasloth', 'sloth')
      expect(cast.ok, cast.error).toBe(true)
      expect(game.seats[0].manaCounters.green + game.seats[0].manaCounters.colorless).toBe(0)
      game.drain()
      expect(game.find('sloth').rotation).toBe(90)
      expect(game.view(game.find('sloth')).keywords).toContain('Trample')
    })
    it('no counters: the full {10}{G}{G}; put onto the battlefield it still enters tapped', () => {
      const game: any = familyTable(cards)
      game.seats[0].manaCounters = { ...none, green: 2, colorless: 9 }
      expect(game.castRaw(1, 'Lumbering Megasloth', 'short').ok).toBe(false)
      game.seats[0].manaCounters = { ...none, green: 2, colorless: 10 }
      expect(game.castRaw(1, 'Lumbering Megasloth', 'sloth').ok).toBe(true)
      const other: any = familyTable(cards)
      other.put(1, 'Lumbering Megasloth', 'dead', 'graveyardCards')
      other.run('Zombify', { targetCardId: 'dead' })
      expect(other.find('dead').rotation).toBe(90)
    })
  })

  describe('B30O Phosphorescent Feast', () => {
    it('{2}{G}{G}{G}: reveals hand cards and gains 2 life per green symbol (Craw Wurm 2, Kitchen Finks, two hybrid symbols, 2, Llanowar Elves 1; an Island none)', () => {
      expect(coloredManaSymbolsOf([{ mana_cost: '{1}{G/W}{G/W}' }, { mana_cost: '{X}{G}' }], 'G')).toBe(3)
      const game: any = familyTable(cards)
      game.put(1, 'Craw Wurm', 'wurm', 'handCards'); game.put(1, 'Kitchen Finks', 'finks', 'handCards')
      game.put(1, 'Llanowar Elves', 'elves', 'handCards'); game.put(1, 'Island', 'island', 'handCards')
      game.seats[0].manaCounters = { ...none, green: 2, colorless: 3 }
      expect(game.castRaw(1, 'Phosphorescent Feast', 'short').ok).toBe(false)
      game.seats[0].manaCounters = { ...none, green: 3, colorless: 2 }
      const cast = game.castRaw(1, 'Phosphorescent Feast', 'feast')
      expect(cast.ok, cast.error).toBe(true)
      game.drain([['wurm', 'finks', 'island']])
      expect(game.seats[0].lifeTotal).toBe(20 + 2 * (2 + 2))
      const all: any = familyTable(cards)
      all.put(1, 'Llanowar Elves', 'elves', 'handCards'); all.put(1, 'Craw Wurm', 'wurm', 'handCards')
      all.run('Phosphorescent Feast', {}, {}, [['elves', 'wurm']])
      expect(all.seats[0].lifeTotal).toBe(26)
      const none2: any = familyTable(cards)
      none2.put(1, 'Craw Wurm', 'wurm', 'handCards')
      none2.run('Phosphorescent Feast', {}, {}, [[]])
      expect(none2.seats[0].lifeTotal).toBe(20)
    })
  })
})

describe("b30p-feldon-of-the-third-path", () => {
  // B30P: Feldon of the Third Path (B30's createCardCopyToken `boundZone: 'graveyard'`).
  const NAMES = ['Feldon of the Third Path', 'Hill Giant', 'Grizzly Bears', 'Lightning Bolt', 'Sol Ring', 'Island', 'Doubling Season']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const tokens = (game: any) => game.seats[0].battlefieldCards.filter((card: any) => card.isToken)

  describe('B30P Feldon of the Third Path', () => {
    it('{2}{R}, {T}: a token copy of a creature card in your graveyard (the card stays), an artifact with haste, sacrificed at the next end step', () => {
      const game: any = familyTable(cards)
      game.seats[0].manaCounters = { ...none, red: 2, colorless: 1 }
      const cast = game.castRaw(1, 'Feldon of the Third Path', 'cast-feldon')
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      game.seats[0].battlefieldCards = []
      game.put(1, 'Feldon of the Third Path', 'feldon')
      game.put(1, 'Hill Giant', 'giant', 'graveyardCards')
      game.put(1, 'Lightning Bolt', 'bolt', 'graveyardCards')
      game.put(2, 'Grizzly Bears', 'theirs', 'graveyardCards')
      game.state.prioritySeatId = 1
      game.seats[0].manaCounters = { ...none, red: 1, colorless: 1 }
      expect((activateLandAbility(game.seats, game.state, 1, 'feldon', 0, 'giant') as any).ok).toBe(false)
      game.seats[0].manaCounters = { ...none, red: 1, colorless: 2 }
      // Not a noncreature card, not an opponent's graveyard.
      expect((activateLandAbility(game.seats, game.state, 1, 'feldon', 0, 'bolt') as any).ok).toBe(false)
      expect((activateLandAbility(game.seats, game.state, 1, 'feldon', 0, 'theirs') as any).ok).toBe(false)
      const used: any = activateLandAbility(game.seats, game.state, 1, 'feldon', 0, 'giant')
      expect(used.ok, used.error).toBe(true)
      game.drain()
      expect(game.zone(1, 'graveyardCards')).toContain('giant')
      const [token] = tokens(game)
      expect(token.name).toBe('Hill Giant')
      const view = game.view(token)
      expect(view.keywords).toContain('Haste')
      expect(view.typeLine ?? view.type_line).toMatch(/Artifact/)
      expect(view.power).toBe(3)
      // Still hasty after the turn's cleanup would end "until end of turn" effects: it isn't one.
      game.step('postcombatMain', 1)
      game.drain()
      expect(tokens(game)).toHaveLength(0)
    })
    it('a token doubler makes two copies; both are sacrificed', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Feldon of the Third Path', 'feldon')
      game.put(1, 'Doubling Season', 'season')
      game.put(1, 'Grizzly Bears', 'bears', 'graveyardCards')
      game.act('feldon', { targetCardId: 'bears' })
      expect(tokens(game)).toHaveLength(2)
      game.step('postcombatMain', 1)
      game.drain()
      expect(tokens(game)).toHaveLength(0)
    })
  })
})

describe("b30q-ellyn-harbreeze", () => {
  // B30Q: Ellyn Harbreeze, Busybody.
  const NAMES = ['Ellyn Harbreeze, Busybody', 'Raise the Alarm', 'Grizzly Bears', 'Island', 'Forest', 'Plains', 'Swamp', 'Mountain']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const library = (game: any, ids: string[]) => {
    game.seats[0].mainDeck = []
    ids.map((id, index) => [id, index] as const).reverse().forEach(([id, index]) => game.put(1, ['Forest', 'Island', 'Plains', 'Swamp', 'Mountain'][index % 5], id, 'mainDeck'))
  }

  describe('B30Q Ellyn Harbreeze, Busybody', () => {
    it('{3}{W}; {T}: after creating two tokens, looks at the top two, one to hand, the other to the bottom', () => {
      const game: any = familyTable(cards)
      game.seats[0].manaCounters = { ...none, white: 1, colorless: 3 }
      const cast = game.castRaw(1, 'Ellyn Harbreeze, Busybody', 'cast-ellyn')
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      game.seats[0].battlefieldCards = []
      game.put(1, 'Ellyn Harbreeze, Busybody', 'ellyn')
      library(game, ['c1', 'c2', 'c3', 'c4'])
      // An opponent's tokens and a nontoken creature of yours don't count.
      game.state.activeSeatId = 2
      game.cast('Raise the Alarm', {}, {}, 2); game.drain()
      game.state.activeSeatId = 1
      game.run('Grizzly Bears')
      game.run('Raise the Alarm')
      game.act('ellyn', {}, [['c2']])
      expect(game.zone(1, 'handCards')).toContain('c2')
      const deck = game.zone(1, 'mainDeck')
      expect(deck.at(-1)).toBe('c3')
      expect(deck[0]).toBe('c1')
    })
    it('no tokens created this turn: looks at nothing', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Ellyn Harbreeze, Busybody', 'ellyn')
      library(game, ['c1', 'c2'])
      game.act('ellyn')
      expect(game.zone(1, 'mainDeck')).toEqual(['c2', 'c1'])
      expect(game.find('ellyn').rotation).toBe(90)
    })
  })
})

describe("b30r-silver-scrutiny", () => {
  // B30R: Silver Scrutiny (B30's `announcedX` in a flash condition).
  const NAMES = ['Silver Scrutiny', 'Island', 'Divination', 'Lightning Bolt']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  // The browser's request for a card in hand (askTargetGroups; the X is a casting choice).
  const request = (game: any, id: string, payload: any, mana: Record<string, number>) => {
    game.seats[0].manaCounters = { ...none, ...mana }
    game.state.prioritySeatId = 1
    const card = findCastCard(game.seats, game.state, game.seats[0], 'hand', id)
    return castSpell(game.seats, game.state, 1, id, getCardSpellDefinition(card), clientCastTargets({ cardId: id, ...payload }), getBattlefieldTriggeredAbilities,
      { ...clientCastOptions({ cardId: id, ...payload, askTargetGroups: true }), sourceZone: 'hand' } as any) as any
  }
  const library = (game: any) => { game.seats[0].mainDeck = []; for (let index = 0; index < 6; index += 1) game.put(1, 'Island', `d${index}`, 'mainDeck') }

  describe('B30R Silver Scrutiny', () => {
    it('{X}{U}{U}: draws X; X = 3 at instant speed (an opponent\'s turn, with a spell on the stack)', () => {
      const game: any = familyTable(cards)
      library(game)
      game.put(1, 'Silver Scrutiny', 'scrutiny', 'handCards')
      Object.assign(game.state, { activeSeatId: 2, step: 'declareAttackers' })
      expect(request(game, 'scrutiny', { xValue: 3 }, { blue: 2, colorless: 2 }).ok).toBe(false)
      const cast = request(game, 'scrutiny', { xValue: 3 }, { blue: 2, colorless: 3 })
      expect(cast.ok, cast.error).toBe(true)
      expect(game.seats[0].manaCounters.blue + game.seats[0].manaCounters.colorless).toBe(0)
      game.drain()
      expect(game.zone(1, 'handCards').filter((id: string) => id.startsWith('d'))).toHaveLength(3)
    })
    it('X = 4 only as a sorcery: refused on an opponent\'s turn, allowed in your main phase', () => {
      const game: any = familyTable(cards)
      library(game)
      game.put(1, 'Silver Scrutiny', 'scrutiny', 'handCards')
      Object.assign(game.state, { activeSeatId: 2, step: 'declareAttackers' })
      expect(request(game, 'scrutiny', { xValue: 4 }, { blue: 2, colorless: 4 }).ok).toBe(false)
      Object.assign(game.state, { activeSeatId: 1, step: 'precombatMain' })
      const cast = request(game, 'scrutiny', { xValue: 4 }, { blue: 2, colorless: 4 })
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(game.zone(1, 'handCards').filter((id: string) => id.startsWith('d'))).toHaveLength(4)
    })
  })
})

describe("b30s-blood-on-the-snow", () => {
  // B30S: Blood on the Snow.
  const NAMES = ['Blood on the Snow', 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Craw Wurm', 'Jace Beleren', 'Llanowar Elves']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }

  describe('B30S Blood on the Snow', () => {
    it('{4}{B}{B} with 3 snow mana: destroys all creatures, then you return one with mana value 3 or less (not a 5 or a 6)', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'giant'); game.put(1, 'Jace Beleren', 'jace').numberCounter = 3
      game.put(1, 'Craw Wurm', 'wurm', 'graveyardCards'); game.put(1, 'Serra Angel', 'angel', 'graveyardCards'); game.put(1, 'Llanowar Elves', 'elves', 'graveyardCards')
      game.seats[0].manaCounters = { ...none, black: 2, colorless: 3 }
      expect(game.castRaw(1, 'Blood on the Snow', 'short', {}, { modeIndexes: [0] }).ok).toBe(false)
      game.seats[0].manaCounters = { ...none, black: 2, colorless: 4 }
      game.seats[0].snowManaCounters = { ...none, colorless: 3 }
      const cast = game.castRaw(1, 'Blood on the Snow', 'blood', {}, { modeIndexes: [0] })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      expect(game.offered().sort()).toEqual(['bears', 'elves'])
      game.drain(['bears'])
      expect(game.find('bears')).toBeTruthy()
      expect(game.find('giant')).toBeUndefined()
      expect(game.find('jace')).toBeTruthy()
      expect(game.zone(2, 'graveyardCards')).toContain('giant')
    })
    it('the planeswalker mode; with no snow mana only a mana value 0 card could return', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Jace Beleren', 'jace').numberCounter = 3
      game.put(1, 'Grizzly Bears', 'dead', 'graveyardCards')
      game.seats[0].snowManaCounters = { ...none }
      game.run('Blood on the Snow', {}, { modeIndexes: [1] })
      expect(game.find('jace')).toBeUndefined()
      expect(game.find('bears')).toBeTruthy()
      expect(game.zone(1, 'graveyardCards')).toContain('dead')
    })
  })
})
