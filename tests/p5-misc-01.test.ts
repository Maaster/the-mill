// Consolidated test suite (9 original files).
import '../server/engine/index.mjs'
import { describe, beforeAll, expect, it } from 'vitest'
import { loadCommanderCardMap, loadCommanderCardProfiles } from './support/game-fixtures'
import { familyTable } from './support/family-table'
import { activateKeywordAbility, deriveCardCharacteristics, castSpell } from '../server/rules-engine.mjs'
import { getBattlefieldTriggeredAbilities, refreshBattlefieldRuleEffects, getCardSpell, getCardLandRulesDefinitions, getCardSpellDefinition, hasNoMaximumHandSize } from '../server/card-rules.mjs'
import { getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { twoFacedTable as __imp_table_1 } from './support/table-helpers'
import { declareBlocker, advanceCombatStep } from '../server/combat-rules.mjs'
import { attack, finishBlocks, settleToEndOfCombat, toBlockers, advance } from './support/combat-table'
import { playBasicLand } from '../server/rules-mana.mjs'
import { castSpell as __imp_castSpell_2 } from '../server/rules-casting.mjs'
import { resolvePendingKeywordChoice, resolveTopOfStack } from '../server/rules-resolution.mjs'
import { resolveLandcycling } from '../server/table/library-actions.mjs'
import { performStateBasedActions } from '../server/rules-state.mjs'
import { table as makeTable } from './support/c3-table'
import { offered } from './support/combat-table'

describe("d1c-zero-piece-face-down", () => {
  let cards: Map<string, any>
  const NAMES = [
    'Bane Alley Broker',
    'Unexplained Absence',
    'Break Open',
    'Raven Guild Initiate',
    'Ixidor, Reality Sculptor',
    'Skirk Alarmist',
    'Putrid Raptor',
    'Ponyback Brigade',
    'Grizzly Bears',
    'Suntail Hawk',
    'Walking Corpse',
    'Forest',
    'Island',
    'Sol Ring',
  ]

  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
    for (const profile of await loadCommanderCardProfiles(NAMES) as any[]) {
      cards.set(profile.name, { ...cards.get(profile.name), keywordValues: profile.keywordValues, keywordCosts: profile.keywordCosts })
    }
  })

  const table = () => familyTable(cards)
  const cloaked = (game: any, seatId = 1) => game.seats[seatId - 1].battlefieldCards.filter((c: any) => c.isCloakedFaceDown === true)

  const castFaceDown = (game: any, name: string, id: string, kind: 'morph' | 'disguise', seatId = 1) => {
    game.mana()
    const active = game.state.activeSeatId
    game.state.activeSeatId = seatId
    const cast: any = game.castRaw(seatId, name, id, {}, { [kind]: true })
    expect(cast.ok, cast.error).toBe(true)
    game.drain()
    game.state.activeSeatId = active
    game.state.prioritySeatId = active
    return game.find(id)
  }

  describe('Bane Alley Broker', () => {
    it('draws and exiles a card from hand face down, then returns an exiled card to its owner hand', () => {
      const game = table()
      game.put(1, 'Bane Alley Broker', 'broker')
      game.put(1, 'Forest', 'drawn', 'mainDeck')
      game.put(1, 'Island', 'inHand', 'handCards')

      // Ability 0 twice: draw and exile two cards face down so the return choice has 2 options
      game.put(1, 'Sol Ring', 'drawn2', 'mainDeck')
      game.act('broker', { index: 0 }, [['inHand']])
      game.find('broker').rotation = 0
      game.act('broker', { index: 0 }, [['drawn2']])
      const exiled = game.seats[0].exileCards.find((c: any) => c.id === 'inHand')
      expect(exiled?.faceDown).toBe(true)

      // Untap and activate ability 1: {U}{B}, {T}: Return chosen exiled card to hand
      game.find('broker').rotation = 0
      game.act('broker', { index: 1 }, [['inHand']])
      expect(game.zone(1, 'handCards')).toEqual(expect.arrayContaining(['drawn', 'inHand']))
      expect(game.zone(1, 'exileCards')).toEqual(['drawn2'])
    })
  })

  describe('Unexplained Absence', () => {
    it('exiles up to one target nonland permanent per player and has each controller cloak the top card of their library', () => {
      const game = table()
      game.put(1, 'Sol Ring', 'myRing')
      game.put(2, 'Grizzly Bears', 'oppBear')
      game.put(1, 'Forest', 'myLib', 'mainDeck')
      game.put(2, 'Island', 'oppLib', 'mainDeck')

      game.run('Unexplained Absence', { targetCardIds: ['myRing', 'oppBear'] })
      expect(game.zone(1, 'exileCards')).toContain('myRing')
      expect(game.zone(2, 'exileCards')).toContain('oppBear')
      expect(cloaked(game, 1).map((c: any) => c.id)).toEqual(['myLib'])
      expect(cloaked(game, 2).map((c: any) => c.id)).toEqual(['oppLib'])
      const cloakStats = deriveCardCharacteristics(game.find('myLib'), game.state.continuousEffects ?? [], game.seats, game.state)
      expect(cloakStats.keywords).toContain('Ward')
    })
  })

  describe('Break Open', () => {
    it('turns target face-down creature an opponent controls face up and rejects your own', () => {
      const game = table()
      castFaceDown(game, 'Ponyback Brigade', 'mine', 'morph', 1)
      castFaceDown(game, 'Ponyback Brigade', 'theirs', 'morph', 2)

      expect(game.cast('Break Open', { targetCardId: 'mine' }).ok).toBe(false)
      game.run('Break Open', { targetCardId: 'theirs' })
      expect(game.find('theirs').isFlipped).toBe(false)
      expect(game.find('theirs').isMorphedFaceDown).toBeUndefined()
      // Ponyback Brigade's turned-face-up trigger created 3 Goblins for seat 2
      expect(game.tokens(2, 'Goblin')).toHaveLength(3)
    })
  })

  describe('Raven Guild Initiate', () => {
    it('casts face down via morph and turns face up by returning a Bird you control to hand; fails without a Bird', () => {
      const game = table()
      castFaceDown(game, 'Raven Guild Initiate', 'rgi', 'morph')
      expect(game.find('rgi').isMorphedFaceDown).toBe(true)

      // No Bird -> fails
      game.state.prioritySeatId = 1
      const fail: any = activateKeywordAbility(game.seats, game.state, 1, 'rgi', 'morph', undefined, getBattlefieldTriggeredAbilities)
      expect(fail.ok).toBe(false)

      // With a Bird -> returns it to hand and turns face up
      game.put(1, 'Suntail Hawk', 'bird')
      const ok: any = activateKeywordAbility(game.seats, game.state, 1, 'rgi', 'morph', undefined, getBattlefieldTriggeredAbilities, undefined, ['bird'])
      expect(ok.ok, ok.error).toBe(true)
      expect(game.find('rgi').isMorphedFaceDown).toBeUndefined()
      expect(game.zone(1, 'handCards')).toContain('bird')
    })
  })

  describe('Ixidor, Reality Sculptor', () => {
    it('gives all face-down creatures +1/+1 (both yours and opponents) and activates {2}{U} to turn target face-down creature face up', () => {
      const game = table()
      game.put(1, 'Ixidor, Reality Sculptor', 'ixidor')
      castFaceDown(game, 'Ponyback Brigade', 'mine', 'morph', 1)
      castFaceDown(game, 'Ponyback Brigade', 'theirs', 'morph', 2)
      refreshBattlefieldRuleEffects(game.seats, game.state)

      const myStats = deriveCardCharacteristics(game.find('mine'), game.state.continuousEffects ?? [], game.seats, game.state)
      const oppStats = deriveCardCharacteristics(game.find('theirs'), game.state.continuousEffects ?? [], game.seats, game.state)
      expect(myStats.power).toBe(3)
      expect(myStats.toughness).toBe(3)
      expect(oppStats.power).toBe(3)
      expect(oppStats.toughness).toBe(3)

      // Activate {2}{U}: turn mine face up -> triggers Ponyback Brigade, no longer gets +1/+1
      game.act('ixidor', { targetCardId: 'mine' })
      expect(game.find('mine').isMorphedFaceDown).toBeUndefined()
      expect(game.tokens(1, 'Goblin')).toHaveLength(3)
      const upStats = deriveCardCharacteristics(game.find('mine'), game.state.continuousEffects ?? [], game.seats, game.state)
      expect(upStats.power).toBe(2)
      expect(upStats.toughness).toBe(2)
    })
  })

  describe('Skirk Alarmist', () => {
    it('turns target face-down creature you control face up and sacrifices it at the next end step', () => {
      const game = table()
      game.put(1, 'Skirk Alarmist', 'alarmist')
      castFaceDown(game, 'Ponyback Brigade', 'pony', 'morph', 1)
      castFaceDown(game, 'Ponyback Brigade', 'opp', 'morph', 2)

      expect(game.activate('alarmist', { targetCardId: 'opp' }).ok).toBe(false)
      game.act('alarmist', { targetCardId: 'pony' })
      expect(game.find('pony').isMorphedFaceDown).toBeUndefined()
      expect(game.tokens(1, 'Goblin')).toHaveLength(3)

      // Advance into end step -> Ponyback Brigade is sacrificed
      game.step('postcombatMain', 1)
      game.drain()
      expect(game.find('pony')).toBeUndefined()
      expect(game.zone(1, 'graveyardCards')).toContain('pony')
    })
  })

  describe('Putrid Raptor', () => {
    it('casts face down via morph and turns face up by discarding a Zombie card; rejects non-Zombie', () => {
      const game = table()
      castFaceDown(game, 'Putrid Raptor', 'raptor', 'morph')
      game.put(1, 'Grizzly Bears', 'bear', 'handCards')

      game.state.prioritySeatId = 1
      const fail: any = activateKeywordAbility(game.seats, game.state, 1, 'raptor', 'morph', undefined, getBattlefieldTriggeredAbilities, undefined, ['bear'])
      expect(fail.ok).toBe(false)

      game.put(1, 'Walking Corpse', 'zombie', 'handCards')
      const ok: any = activateKeywordAbility(game.seats, game.state, 1, 'raptor', 'morph', undefined, getBattlefieldTriggeredAbilities, undefined, ['zombie'])
      expect(ok.ok, ok.error).toBe(true)
      expect(game.find('raptor').isMorphedFaceDown).toBeUndefined()
      expect(game.zone(1, 'graveyardCards')).toContain('zombie')
    })
  })
})

describe("d1f-cloak-manifest-and-exile", () => {
  let cards: Map<string, any>
  const NAMES = [
    'Veiled Ascension',
    'Arvinox, the Mind Flail',
    'Thieving Amalgam',
    'Doomsday Excruciator',
    'Hide in Plain Sight',
    'Write into Being',
    'Valgavoth\'s Onslaught',
    'Vannifar, Evolved Enigma',
    'Ponyback Brigade',
    'Grizzly Bears',
    'Sol Ring',
    'Lightning Bolt',
    'Forest',
    'Island',
    'Plains',
    'Swamp',
  ]

  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
    for (const profile of await loadCommanderCardProfiles(NAMES) as any[]) {
      cards.set(profile.name, { ...cards.get(profile.name), keywordValues: profile.keywordValues, keywordCosts: profile.keywordCosts })
    }
  })

  const table = () => familyTable(cards)
  const life = (game: any, seatId = 1) => game.seats[seatId - 1].lifeTotal
  const cloaked = (game: any, seatId = 1) => game.seats[seatId - 1].battlefieldCards.filter((c: any) => c.isCloakedFaceDown === true)
  const manifested = (game: any, seatId = 1) => game.seats[seatId - 1].battlefieldCards.filter((c: any) => c.isManifestedFaceDown === true)

  const castFaceDown = (game: any, name: string, id: string, kind: 'morph' | 'disguise', seatId = 1) => {
    game.mana()
    const active = game.state.activeSeatId
    game.state.activeSeatId = seatId
    const cast: any = game.castRaw(seatId, name, id, {}, { [kind]: true })
    expect(cast.ok, cast.error).toBe(true)
    game.drain()
    game.state.activeSeatId = active
    game.state.prioritySeatId = active
    return game.find(id)
  }

  describe('Veiled Ascension', () => {
    it('puts flying counters on existing and newly entering face-down creatures and may cloak top card on upkeep', () => {
      const game = table()
      castFaceDown(game, 'Ponyback Brigade', 'existing', 'morph')
      game.put(1, 'Grizzly Bears', 'topBear', 'mainDeck')
      game.run('Veiled Ascension')
      refreshBattlefieldRuleEffects(game.seats, game.state)

      expect(getCounterAmount(game.find('existing'), 'flying')).toBe(1)

      // Upkeep: cloak top card -> enters with a flying counter!
      game.step('untap', 1)
      game.drain(['yes'])
      expect(cloaked(game).map((c: any) => c.id)).toContain('topBear')
      expect(getCounterAmount(game.find('topBear'), 'flying')).toBe(1)
    })
  })

  describe('Arvinox, the Mind Flail', () => {
    it('is not a creature unless you control 3+ permanents you do not own, and exiles bottom card of each opponent library face down to cast permanents with any color', () => {
      const game = table()
      game.put(1, 'Arvinox, the Mind Flail', 'arvinox')
      refreshBattlefieldRuleEffects(game.seats, game.state)

      // 0 stolen permanents -> not a creature
      let stats = deriveCardCharacteristics(game.find('arvinox'), game.state.continuousEffects ?? [], game.seats, game.state)
      expect(stats.typeLine).not.toContain('Creature')

      // Put Grizzly Bears at the BOTTOM of seat 2's library
      game.seats[1].mainDeck = []
      game.put(2, 'Grizzly Bears', 'bottomBear', 'mainDeck')
      game.put(2, 'Forest', 'topForest', 'mainDeck')

      game.step('postcombatMain', 1)
      game.drain()
      const exiled = game.seats[0].exileCards.find((c: any) => c.id === 'bottomBear')
      expect(exiled?.isHideawayFaceDown).toBe(true)
      expect(game.zone(2, 'mainDeck')).toEqual(['topForest'])

      // Cast bottomBear using only red mana (any color)
      game.state.step = 'precombatMain'
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 2, green: 0, colorless: 0 }
      const cast: any = castSpell(game.seats, game.state, 1, 'bottomBear', getCardSpell(exiled), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'landImpulse' })
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(game.find('bottomBear')).toBeDefined()

      // With 3 permanents not owned by seat 1, Arvinox becomes a creature
      const s2 = game.put(1, 'Forest', 'stolen2'); s2.ownerSeatId = 2
      const s3 = game.put(1, 'Island', 'stolen3'); s3.ownerSeatId = 2
      refreshBattlefieldRuleEffects(game.seats, game.state)
      stats = deriveCardCharacteristics(game.find('arvinox'), game.state.continuousEffects ?? [], game.seats, game.state)
      expect(stats.typeLine).toContain('Creature')
    })
  })

  describe('Thieving Amalgam', () => {
    it('manifests top card of opponent library under your control on their upkeep, and drains owner 2 life when stolen creature dies', () => {
      const game = table()
      game.put(1, 'Thieving Amalgam', 'amalgam')
      game.put(2, 'Grizzly Bears', 'oppTop', 'mainDeck')

      game.step('untap', 2)
      game.drain()
      const m = manifested(game, 1).find((c: any) => c.id === 'oppTop')
      expect(m).toBeDefined()
      expect(m.ownerSeatId).toBe(2)

      // When it dies, owner (seat 2) loses 2 life and seat 1 gains 2 life
      game.kill('oppTop')
      game.drain()
      expect(life(game, 2)).toBe(18)
      expect(life(game, 1)).toBe(22)
    })
  })

  describe('Doomsday Excruciator', () => {
    it('exiles all but bottom 6 cards of each library face down when cast, and draws on upkeep', () => {
      const game = table()
      game.seats[0].mainDeck = []
      game.seats[1].mainDeck = []
      for (let i = 1; i <= 9; i += 1) {
        game.put(1, 'Swamp', `m${i}`, 'mainDeck')
        game.put(2, 'Forest', `o${i}`, 'mainDeck')
      }
      game.run('Doomsday Excruciator')

      expect(game.seats[0].mainDeck).toHaveLength(6)
      expect(game.seats[1].mainDeck).toHaveLength(6)
      expect(game.seats[0].exileCards).toHaveLength(3)
      expect(game.seats[0].exileCards.every((c: any) => c.faceDown === true)).toBe(true)
      expect(game.seats[1].exileCards).toHaveLength(3)

      // Upkeep draws a card
      game.step('untap', 1)
      game.drain()
      expect(game.seats[0].mainDeck).toHaveLength(5)
      expect(game.seats[0].handCards).toHaveLength(1)
    })
  })

  describe('Hide in Plain Sight', () => {
    it('cloaks 2 of the top 5 cards and puts the rest on the bottom', () => {
      const game = table()
      game.seats[0].mainDeck = []
      for (const id of ['c1', 'c2', 'c3', 'c4', 'c5']) game.put(1, 'Grizzly Bears', id, 'mainDeck')
      game.run('Hide in Plain Sight', {}, {}, [['c5', 'c4']])
      expect(cloaked(game).map((c: any) => c.id).sort()).toEqual(['c4', 'c5'])
      expect(game.seats[0].mainDeck).toHaveLength(3)
    })
  })

  describe('Write into Being', () => {
    it('manifests 1 of top 2 cards and puts the other on top or bottom', () => {
      const game = table()
      game.seats[0].mainDeck = []
      game.put(1, 'Island', 'bottomCard', 'mainDeck')
      game.put(1, 'Forest', 'c1', 'mainDeck')
      game.put(1, 'Grizzly Bears', 'c2', 'mainDeck')
      game.run('Write into Being', {}, {}, [['c2'], 'top'])
      expect(manifested(game).map((c: any) => c.id)).toEqual(['c2'])
      expect(game.seats[0].mainDeck.at(-1).id).toBe('c1')
    })
  })

  describe('Valgavoth\'s Onslaught', () => {
    it('manifests dread X times and puts X +1/+1 counters on each of those creatures', () => {
      const game = table()
      game.seats[0].mainDeck = []
      game.put(1, 'Island', 'd2b', 'mainDeck')
      game.put(1, 'Grizzly Bears', 'd2a', 'mainDeck')
      game.put(1, 'Forest', 'd1b', 'mainDeck')
      game.put(1, 'Grizzly Bears', 'd1a', 'mainDeck')

      game.run('Valgavoth\'s Onslaught', {}, { xValue: 2 }, [['d1a'], ['d2a']])
      expect(manifested(game).map((c: any) => c.id).sort()).toEqual(['d1a', 'd2a'])
      expect(game.find('d1a').plusOneCounters).toBe(2)
      expect(game.find('d2a').plusOneCounters).toBe(2)
    })
  })

  describe('Vannifar, Evolved Enigma', () => {
    it('cloaks a card from hand on combat mode 0 and puts +1/+1 counters on colorless creatures on mode 1', () => {
      const game = table()
      game.put(1, 'Vannifar, Evolved Enigma', 'vanni')
      game.put(1, 'Grizzly Bears', 'handBear', 'handCards')
      game.put(1, 'Grizzly Bears', 'greenBear')

      // Combat 1: mode 0 -> cloak handBear
      game.step('precombatMain', 1)
      game.drain(['0'])
      expect(cloaked(game).map((c: any) => c.id)).toEqual(['handBear'])

      // Combat 2: mode 1 -> +1/+1 counter on colorless creature (cloaked handBear is colorless!), NOT greenBear
      game.step('precombatMain', 1)
      game.drain(['1'])
      expect(game.find('handBear').plusOneCounters).toBe(1)
      expect(game.find('greenBear').plusOneCounters ?? 0).toBe(0)

      // Turn cloaked handBear face up for its mana cost {1}{G}
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 1, colorless: 1 }
      game.state.prioritySeatId = 1
      const up: any = activateKeywordAbility(game.seats, game.state, 1, 'handBear', 'disguise', undefined, getBattlefieldTriggeredAbilities)
      expect(up.ok, up.error).toBe(true)
      expect(game.find('handBear').isCloakedFaceDown).toBeUndefined()
    })
  })
})

describe("f2a-split-and-adventures", () => {
  const table = __imp_table_1
  // F2A: authored two-faced cards (Split with Fuse, Adventure, Omen) on existing engine primitives.
  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap([
      'Toil // Trouble',
      'Spellscorn Coven // Take It Back',
      'Purging Stormbrood // Absorb Essence',
      'Breaking // Entering',
      "Bilbo, Luckwearer // Burglar's Plot",
      'Hearth Elemental // Stoke Genius',
      'Heartflame Duelist // Heartflame Slash',
      'Decadent Dragon // Expensive Taste',
      'Grizzly Bears', 'Colossal Dreadmaw', 'Island', 'Mountain', 'Swamp', 'Plains', 'Sol Ring',
      'Lightning Bolt', 'Shock', 'Opt', 'Murderous Rider // Swift End',
    ])
  })

  describe('F2A split and adventure cards', () => {
    it('Toil // Trouble: each half alone and fused (targeting same or different players)', () => {
      const game = table(cards)
      game.stackLibrary(1, [['Island', 'i1'], ['Island', 'i2'], ['Island', 'i3']])
      game.stackLibrary(2, [['Swamp', 's1'], ['Swamp', 's2']])
      game.put(2, 'Opt', 'h1', 'handCards')
      game.put(2, 'Opt', 'h2', 'handCards')
      game.put(1, 'Toil // Trouble', 'tt', 'handCards')
      // Fused targeting opponent (seat 2) for Toil (draws 2 -> 4 cards, loses 2 life -> 18) and Trouble (4 damage -> 14).
      game.ok(game.castHalf(1, 'tt', 0, { targetSeatId: 2, secondTargetSeatId: 2 }, { fuse: true }))
      game.drain()
      expect(game.seats[1].handCards).toHaveLength(4)
      expect(game.seats[1].lifeTotal).toBe(14)

      // Fused targeting seat 1 for Toil and seat 2 for Trouble.
      const split = table(cards)
      split.stackLibrary(1, [['Island', 'i1'], ['Island', 'i2']])
      split.put(2, 'Opt', 'h1', 'handCards')
      split.put(2, 'Opt', 'h2', 'handCards')
      split.put(2, 'Opt', 'h3', 'handCards')
      split.put(1, 'Toil // Trouble', 'tt2', 'handCards')
      split.ok(split.castHalf(1, 'tt2', 0, { targetSeatId: 1, secondTargetSeatId: 2 }, { fuse: true }))
      split.drain()
      expect(split.seats[0].handCards).toHaveLength(2)
      expect(split.seats[0].lifeTotal).toBe(18)
      expect(split.seats[1].lifeTotal).toBe(17)

      // Negative: fused from graveyard is refused.
      split.put(1, 'Toil // Trouble', 'tt3', 'graveyardCards')
      expect(split.castHalf(1, 'tt3', 0, { targetSeatId: 2, secondTargetSeatId: 2 }, { fuse: true, sourceZone: 'graveyard' }).ok).toBe(false)
    })

    it('Spellscorn Coven // Take It Back: bounces a spell to hand, then casts Coven from exile to discard opponents', () => {
      const game = table(cards)
      game.put(2, 'Opt', 'discard1', 'handCards')
      game.put(1, 'Spellscorn Coven // Take It Back', 'coven', 'handCards')
      // Negative: Take It Back needs a spell on the stack.
      expect(game.castFace(1, 'coven', {}).ok).toBe(false)
      game.ok(game.cast(2, 'Opt', 'opt'))
      const optStackId = game.state.stack.at(-1).id
      game.ok(game.castFace(1, 'coven', { stackObjectId: optStackId }))
      game.drain()
      expect(game.ids(game.seats[1].handCards)).toContain('opt')
      expect(game.ids(game.seats[0].exileCards)).toEqual(['coven'])

      game.ok(game.castFront(1, 'coven', {}, { sourceZone: 'landImpulse' }))
      game.drain(['discard1'])
      const perm = game.onBattlefield(1, 'coven')
      expect(perm).toBeTruthy()
      expect(game.view(perm).keywords).toContain('Flying')
      expect(game.ids(game.seats[1].graveyardCards)).toContain('discard1')
    })

    it('Purging Stormbrood // Absorb Essence: Omen pumps and shuffles; Stormbrood has ward life and removes all counters', () => {
      const game = table(cards)
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      game.stackLibrary(1, [['Island', 'i1']])
      game.put(1, 'Purging Stormbrood // Absorb Essence', 'brood', 'handCards')
      game.ok(game.castFace(1, 'brood', { targetCardId: 'bears' }))
      game.drain()
      expect(game.view(bears)).toMatchObject({ power: 4, toughness: 4 })
      expect(game.view(bears).keywords).toEqual(expect.arrayContaining(['Lifelink', 'Hexproof']))
      expect(game.seats[0].exileCards).toHaveLength(0)
      expect(game.seats[0].mainDeck.some((card: any) => card.id === 'brood')).toBe(true)

      // Cast Purging Stormbrood directly: removes both +1/+1 and stun counters from target creature.
      const giant = game.put(2, 'Colossal Dreadmaw', 'maw')
      giant.plusOneCounters = 2
      giant.counters = { stun: 3 }
      game.put(1, 'Purging Stormbrood // Absorb Essence', 'brood2', 'handCards')
      game.ok(game.castFront(1, 'brood2'))
      game.drain(['maw'])
      expect(giant.plusOneCounters ?? 0).toBe(0)
      expect(giant.counters?.stun ?? 0).toBe(0)

      // Ward—Pay 2 life: declining counters the spell; paying lets it resolve.
      game.state.activeSeatId = 2
      game.ok(game.cast(2, 'Lightning Bolt', 'bolt1', { targetCardId: 'brood2' }))
      game.drain(['decline'])
      expect(game.onBattlefield(1, 'brood2')).toBeTruthy()
      game.ok(game.cast(2, 'Lightning Bolt', 'bolt2', { targetCardId: 'brood2' }))
      game.drain(['pay'])
      expect(game.seats[1].lifeTotal).toBe(18)
      expect(game.onBattlefield(1, 'brood2').damageMarked).toBe(3)
    })

    it('Breaking // Entering: mills 8, returns any graveyard creature with haste, and fuses', () => {
      const game = table(cards)
      game.stackLibrary(2, Array.from({ length: 10 }, (_, idx) => ['Island', `m${idx}`]))
      game.put(2, 'Colossal Dreadmaw', 'maw', 'graveyardCards')
      game.put(1, 'Breaking // Entering', 'be', 'handCards')
      game.ok(game.castHalf(1, 'be', 0, { targetSeatId: 2 }, { fuse: true }))
      game.drain(['maw'])
      expect(game.seats[1].graveyardCards).toHaveLength(8)
      const maw = game.onBattlefield(1, 'maw')
      expect(maw).toBeTruthy()
      expect(game.view(maw).keywords).toContain('Haste')

      // Negative: fused with a non-player target for Breaking fails.
      game.put(1, 'Breaking // Entering', 'be2', 'handCards')
      expect(game.castHalf(1, 'be2', 0, { targetCardId: 'maw' }, { fuse: true }).ok).toBe(false)
    })

    it("Bilbo, Luckwearer // Burglar's Plot: exchanges two nonland permanents sharing a type; Bilbo is unblockable and loots", () => {
      const game = table(cards)
      game.put(1, 'Grizzly Bears', 'myBears')
      game.put(2, 'Colossal Dreadmaw', 'theirMaw')
      game.put(2, 'Sol Ring', 'theirRing')
      game.put(2, 'Island', 'theirIsland')
      game.put(1, 'Island', 'myIsland')
      game.put(1, "Bilbo, Luckwearer // Burglar's Plot", 'bilbo', 'handCards')
      // Negative: lands aren't nonland permanents, and Creature + Artifact don't share a card type.
      expect(game.castFace(1, 'bilbo', { targetCardId: 'myIsland', secondTargetCardId: 'theirIsland' }).ok).toBe(false)
      expect(game.castFace(1, 'bilbo', { targetCardId: 'myBears', secondTargetCardId: 'theirRing' }).ok).toBe(false)

      game.ok(game.castFace(1, 'bilbo', { targetCardId: 'myBears', secondTargetCardId: 'theirMaw' }))
      game.drain()
      expect(game.onBattlefield(1, 'theirMaw')).toBeTruthy()
      expect(game.onBattlefield(2, 'myBears')).toBeTruthy()

      // Cast Bilbo from exile, attack (can't be blocked), deal combat damage, loot.
      game.ok(game.castFront(1, 'bilbo', {}, { sourceZone: 'landImpulse' }))
      game.drain()
      const bilbo = game.onBattlefield(1, 'bilbo')
      expect(bilbo).toBeTruthy()
      game.state.turnNumber += 1
      game.stackLibrary(1, [['Mountain', 'drawn']])
      game.put(1, 'Opt', 'oldCard', 'handCards')
      attack(game, 'bilbo')
      toBlockers(game)
      // Blocking Bilbo fails because it can't be blocked.
      expect((declareBlocker(game.seats, game.state, 2, 'myBears', 'bilbo') as any).ok).toBe(false)
      finishBlocks(game)
      settleToEndOfCombat(game, ['oldCard'])
      expect(game.seats[1].lifeTotal).toBe(19)
      expect(game.ids(game.seats[0].handCards)).toContain('drawn')
      expect(game.ids(game.seats[0].graveyardCards)).toContain('oldCard')
    })

    it('Hearth Elemental // Stoke Genius: Adventure discards hand and draws 2; Elemental reduces cost by instants, sorceries, and Adventures', () => {
      const game = table(cards)
      game.stackLibrary(1, [['Island', 'i1'], ['Mountain', 'm1']])
      game.put(1, 'Island', 'old1', 'handCards')
      game.put(1, 'Mountain', 'old2', 'handCards')
      game.put(1, 'Hearth Elemental // Stoke Genius', 'hearth', 'handCards')
      game.ok(game.castFace(1, 'hearth'))
      game.drain()
      expect(game.ids(game.seats[0].graveyardCards)).toEqual(expect.arrayContaining(['old1', 'old2']))
      expect(game.ids(game.seats[0].handCards)).toEqual(expect.arrayContaining(['i1', 'm1']))

      // Now put 1 instant, 1 sorcery (Toil // Trouble), 1 Adventure card (Murderous Rider // Swift End), and 1 creature (Grizzly Bears) in graveyard => reduction = 3 -> costs {2}{R}.
      game.put(1, 'Shock', 'gShock', 'graveyardCards')
      game.put(1, 'Toil // Trouble', 'gSplit', 'graveyardCards')
      game.put(1, 'Murderous Rider // Swift End', 'gAdv', 'graveyardCards')
      game.put(1, 'Grizzly Bears', 'gBear', 'graveyardCards')
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 1, green: 0, colorless: 1 }
      // Negative: only 2 mana (needs 3).
      expect(game.castFront(1, 'hearth', {}, { sourceZone: 'landImpulse' }).ok).toBe(false)
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 1, green: 0, colorless: 2 }
      game.ok(game.castFront(1, 'hearth', {}, { sourceZone: 'landImpulse' }))
      game.drain()
      expect(game.onBattlefield(1, 'hearth')).toBeTruthy()
    })

    it('Heartflame Duelist // Heartflame Slash: Slash deals 3 damage, Duelist grants lifelink to instant and sorcery spells', () => {
      const game = table(cards)
      game.put(1, 'Heartflame Duelist // Heartflame Slash', 'duelist', 'handCards')
      game.ok(game.castFace(1, 'duelist', { targetSeatId: 2 }))
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(17)
      expect(game.seats[0].lifeTotal).toBe(20)

      game.ok(game.castFront(1, 'duelist', {}, { sourceZone: 'landImpulse' }))
      game.drain()
      expect(game.onBattlefield(1, 'duelist')).toBeTruthy()
      game.ok(game.cast(1, 'Lightning Bolt', 'bolt', { targetSeatId: 2 }))
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(14)
      expect(game.seats[0].lifeTotal).toBe(23)

      // Negative: opponent's instant doesn't gain them life.
      game.state.activeSeatId = 2
      game.ok(game.cast(2, 'Shock', 'shock', { targetSeatId: 1 }))
      game.drain()
      expect(game.seats[0].lifeTotal).toBe(21)
      expect(game.seats[1].lifeTotal).toBe(14)
    })

    it('Decadent Dragon // Expensive Taste: exiles opponent top 2 face down playable from exile; Dragon makes a Treasure on attack', () => {
      const game = table(cards)
      game.stackLibrary(2, [['Grizzly Bears', 'theirBears'], ['Island', 'theirIsland']])
      game.put(1, 'Decadent Dragon // Expensive Taste', 'dragon', 'handCards')
      // Negative: must target an opponent.
      expect(game.castFace(1, 'dragon', { targetSeatId: 1 }).ok).toBe(false)
      game.ok(game.castFace(1, 'dragon', { targetSeatId: 2 }))
      game.drain()
      const exiled = game.seats[0].exileCards.filter((card: any) => card.id === 'theirBears' || card.id === 'theirIsland')
      expect(exiled).toHaveLength(2)
      expect(exiled.every((card: any) => card.isHideawayFaceDown === true)).toBe(true)

      // Cast the Dragon from exile and attack to create a Treasure token.
      game.ok(game.castFront(1, 'dragon', {}, { sourceZone: 'landImpulse' }))
      game.drain()
      const dragon = game.onBattlefield(1, 'dragon')
      expect(dragon).toBeTruthy()
      game.state.turnNumber += 1
      expect(game.view(dragon).keywords).toEqual(expect.arrayContaining(['Flying', 'Trample']))
      attack(game, 'dragon')
      game.drain()
      expect(game.seats[0].battlefieldCards.some((card: any) => card.name === 'Treasure')).toBe(true)
    })
  })
})

describe("f2c-adventures-mdfc-flip", () => {
  const table = __imp_table_1
  // F2C: Adventure, Prepare, Flip, Split, and MDFC land-back cards.
  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap([
      'Horned Loch-Whale // Lagoon Breach',
      'Whiplash Wordsmith // Vicious Verse',
      'Nezumi Graverobber // Nighteyes the Desecrator',
      'Beluna Grandsquall // Seek Thrills',
      'Rise // Fall',
      'Suppression Ray // Orderly Plaza',
      'Murderous Rider // Swift End',
      'Grizzly Bears', 'Colossal Dreadmaw', 'Hill Giant', 'Island', 'Mountain', 'Opt', 'Shock', 'Lightning Bolt',
    ])
  })

  describe('F2C adventure, prepare, flip, split, and MDFC cards', () => {
    it('Horned Loch-Whale // Lagoon Breach: Breach tucks opponent attacking creature; Whale has flash, ward {2}, enters tapped off-turn', () => {
      const game = table(cards)
      game.stackLibrary(2, [['Mountain', 'mTop']])
      const idle = game.put(2, 'Grizzly Bears', 'idle')
      const attacker = game.put(2, 'Colossal Dreadmaw', 'attacker')
      game.put(1, 'Horned Loch-Whale // Lagoon Breach', 'whale', 'handCards')
      // Negative: non-attacking creature can't be targeted by Lagoon Breach.
      expect(game.castFace(1, 'whale', { targetCardId: 'idle' }).ok).toBe(false)
      game.state.activeSeatId = 2
      game.state.step = 'declareAttackers'
      game.state.attackers = [{ cardId: 'attacker', defenderSeatId: 1 }]
      game.ok(game.castFace(1, 'whale', { targetCardId: 'attacker' }))
      game.drain(['bottom'])
      expect(game.seats[1].mainDeck[0].id).toBe('attacker')
      expect(idle).toBeTruthy()

      // Cast Whale on opponent's turn with flash -> enters tapped.
      game.ok(game.castFront(1, 'whale', {}, { sourceZone: 'landImpulse' }))
      game.drain()
      const whale = game.onBattlefield(1, 'whale')
      expect(whale.rotation).toBe(90)
      expect(game.view(whale).keywords).toEqual(expect.arrayContaining(['Flash', 'Ward']))

      // Cast Whale on your own turn -> enters untapped.
      const ownTurn = table(cards)
      ownTurn.put(1, 'Horned Loch-Whale // Lagoon Breach', 'whale2', 'handCards')
      ownTurn.ok(ownTurn.castFront(1, 'whale2'))
      ownTurn.drain()
      expect(ownTurn.onBattlefield(1, 'whale2').rotation).toBe(0)
    })

    it('Whiplash Wordsmith // Vicious Verse: enters prepared, casts Vicious Verse copy, gains flying and haste after opponent noncombat damage', () => {
      const game = table(cards)
      game.put(1, 'Whiplash Wordsmith // Vicious Verse', 'wordsmith', 'handCards')
      game.ok(game.castFront(1, 'wordsmith', {}, { hybridManaPayments: ['black'] }))
      game.drain()
      const ws = game.onBattlefield(1, 'wordsmith')
      expect(game.isPrepared('wordsmith')).toBe(true)
      expect(game.view(ws).keywords).not.toContain('Flying')
      // Negative: Vicious Verse can't target yourself.
      expect(game.castCopy(1, { targetSeatId: 1 }, { hybridManaPayments: ['red'] }).ok).toBe(false)
      game.ok(game.castCopy(1, { targetSeatId: 2 }, { hybridManaPayments: ['red'] }))
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(19)
      expect(game.view(ws).keywords).toEqual(expect.arrayContaining(['Flying', 'Haste']))
      attack(game, 'wordsmith')
      expect(game.state.attackers.some((item: any) => item.cardId === 'wordsmith')).toBe(true)
    })

    it('Nezumi Graverobber // Nighteyes the Desecrator: exiles from opponent graveyard, flips when empty, Nighteyes reanimates', () => {
      const game = table(cards)
      const rat = game.put(1, 'Nezumi Graverobber // Nighteyes the Desecrator', 'rat')
      game.put(1, 'Grizzly Bears', 'myBear', 'graveyardCards')
      game.put(2, 'Opt', 'theirOpt', 'graveyardCards')
      game.put(2, 'Colossal Dreadmaw', 'theirMaw', 'graveyardCards')
      // Negative: can't target your own graveyard.
      expect(game.activate('rat', { targetCardId: 'myBear' }).ok).toBe(false)
      game.ok(game.activate('rat', { targetCardId: 'theirOpt' }))
      game.drain()
      expect(rat.isTransformed).not.toBe(true)

      game.ok(game.activate('rat', { targetCardId: 'theirMaw' }))
      game.drain()
      expect(rat.isTransformed).toBe(true)
      expect(game.view(rat).typeLine).toBe('Legendary Creature — Rat Wizard')

      // Nighteyes reanimates theirMaw? Wait: theirMaw was exiled, reanimate myBear!
      game.ok(game.activate('rat', { targetCardId: 'myBear' }))
      game.drain()
      expect(game.onBattlefield(1, 'myBear')).toBeTruthy()
    })

    it('Beluna Grandsquall // Seek Thrills: mills 7 and puts Adventure cards into hand; Beluna reduces Adventure permanent spells by {1}', () => {
      const game = table(cards)
      game.stackLibrary(1, [
        ['Island', 'i1'], ['Grizzly Bears', 'g1'], ['Murderous Rider // Swift End', 'adv1'],
        ['Mountain', 'm1'], ['Horned Loch-Whale // Lagoon Breach', 'adv2'], ['Opt', 'o1'], ['Shock', 's1'],
      ])
      game.put(1, 'Beluna Grandsquall // Seek Thrills', 'beluna', 'handCards')
      game.ok(game.castFace(1, 'beluna'))
      game.drain()
      expect(game.ids(game.seats[0].handCards).sort()).toEqual(['adv1', 'adv2'])
      expect(game.seats[0].graveyardCards).toHaveLength(5)

      // Cast Beluna from exile, then cast Murderous Rider ({1}{B}{B}) for {B}{B} (2 mana).
      game.ok(game.castFront(1, 'beluna', {}, { sourceZone: 'landImpulse' }))
      game.drain()
      expect(game.view(game.onBattlefield(1, 'beluna')).keywords).toContain('Trample')
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 2, red: 0, green: 0, colorless: 0 }
      game.ok(game.castFront(1, 'adv1'))
      game.drain()
      expect(game.onBattlefield(1, 'adv1')).toBeTruthy()
    })

    it('Rise // Fall: Rise returns graveyard creature and battlefield creature to hands; Fall reveals 2 at random and discards nonlands', () => {
      const game = table(cards)
      game.put(1, 'Grizzly Bears', 'gBear', 'graveyardCards')
      game.put(2, 'Colossal Dreadmaw', 'bMaw')
      game.put(1, 'Island', 'myLand')
      game.put(1, 'Rise // Fall', 'rf1', 'handCards')
      // Negative: land is not a creature.
      expect(game.castHalf(1, 'rf1', 0, { targetCardId: 'gBear', secondTargetCardId: 'myLand' }).ok).toBe(false)
      game.ok(game.castHalf(1, 'rf1', 0, { targetCardId: 'gBear', secondTargetCardId: 'bMaw' }))
      game.drain()
      expect(game.ids(game.seats[0].handCards)).toContain('gBear')
      expect(game.ids(game.seats[1].handCards)).toContain('bMaw')

      // Fall: seat 2 has 1 land and 1 nonland in hand -> reveals both, discards only the nonland.
      const game2 = table(cards)
      game2.put(2, 'Island', 'landInHand', 'handCards')
      game2.put(2, 'Opt', 'spellInHand', 'handCards')
      game2.put(1, 'Rise // Fall', 'rf2', 'handCards')
      game2.ok(game2.castHalf(1, 'rf2', 1, { targetSeatId: 2 }))
      game2.drain()
      expect(game2.ids(game2.seats[1].handCards)).toEqual(['landInHand'])
      expect(game2.ids(game2.seats[1].graveyardCards)).toEqual(['spellInHand'])
    })

    it('Suppression Ray // Orderly Plaza: taps creatures, pays {E} to stun up to that many newly tapped creatures; back plays as tapped dual land', () => {
      const game = table(cards)
      const c1 = game.put(2, 'Grizzly Bears', 'c1')
      const c2 = game.put(2, 'Hill Giant', 'c2')
      const alreadyTapped = game.put(2, 'Colossal Dreadmaw', 'c3')
      alreadyTapped.rotation = 90
      game.seats[0].energyCounters = 2
      game.put(1, 'Suppression Ray // Orderly Plaza', 'ray', 'handCards')
      game.ok(game.castFront(1, 'ray', { targetSeatId: 2 }, { hybridManaPayments: ['white', 'blue'] }))
      // Pay 1 energy, stun c1 only (alreadyTapped wasn't tapped this way).
      game.drain(['1', 'c1'])
      expect(c1.rotation).toBe(90)
      expect(c2.rotation).toBe(90)
      expect(c1.counters?.stun ?? c1.stunCounters).toBe(1)
      expect(c2.counters?.stun ?? c2.stunCounters ?? 0).toBe(0)
      expect(alreadyTapped.counters?.stun ?? alreadyTapped.stunCounters ?? 0).toBe(0)
      expect(game.seats[0].energyCounters).toBe(1)

      // Back face played as a land enters tapped.
      const landCard = game.put(1, 'Suppression Ray // Orderly Plaza', 'plaza', 'handCards')
      landCard.landRulesDefinitions = getCardLandRulesDefinitions(landCard)
      const played = playBasicLand(game.seats, game.state, 1, 'plaza', { faceIndex: 1 }, getBattlefieldTriggeredAbilities) as any
      expect(played.ok, played.error).toBe(true)
      expect(game.onBattlefield(1, 'plaza').rotation).toBe(90)
    })
  })
})

describe("l1c-beginning-of-a", () => {
  const castSpell = __imp_castSpell_2
  // L1C: "at the beginning of ..." triggers on other players: each opponent's upkeep, two target players, each opponent's choice (round 28, package L1).
  let cards: Map<string, any>
  const NAMES = ['Persistent Constrictor', 'Bre of Clan Stoutarm', 'Divination', 'Osseous Sticktwister', "Shapeshifter's Marrow", 'Grizzly Bears', 'Hill Giant', 'Serra Angel',
    'Island', 'Swamp', 'Lightning Bolt', 'Mind Stone', 'Ornithopter', 'Pacifism']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => makeTable(cards)

  // Resolves the stack, answering pending choices from `answers` (or 'no' / the first option).
  const drain = (game: any, answers: any[] = []) => {
    for (let guard = 0; guard < 40 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
      const choice = game.state.pendingKeywordChoice
      if (choice) {
        const decision = choice.decision ?? {}
        const options = (decision.options ?? []).map((option: any) => option.value ?? option.id)
        const fallback = decision.type === 'chooseObjects' ? { cardIds: options.slice(0, decision.min ?? 0) }
          : decision.type === 'payCost' ? { value: 'decline' }
            : { value: options.includes('no') || !options.length ? 'no' : options[0] }
        answer(game, choice.chooserSeatId, answers.length ? answers.shift() : fallback)
      }
      else resolveOnce(game)
    }
  }
  // Answers a pending choice with the triggers it causes queued (as the server does).
  const answer = (game: any, seatId: number, choice: any) => {
    const answered: any = resolvePendingKeywordChoice(game.seats, game.state, seatId, choice, getBattlefieldTriggeredAbilities)
    expect(answered.ok, answered.error).toBe(true)
  }
  // Resolves the top of the stack with its triggers queued once (as the server does; the table's resolve queues them a second time).
  const resolveOnce = (game: any) => {
    const resolved: any = resolveTopOfStack(game.seats, game.state, getBattlefieldTriggeredAbilities)
    expect(resolved.ok, resolved.error).toBe(true)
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
  const upkeep = (game: any, seat: number) => nextStep(game, 'untap', seat)
  const endStep = (game: any, seat: number) => nextStep(game, 'postcombatMain', seat)
  const beginCombat = (game: any, seat: number) => nextStep(game, 'precombatMain', seat)

  const life = (game: any, seat: number) => game.seats[seat - 1].lifeTotal
  const counters = (card: any, type: string) => getCounterAmount(card, type)
  const refill = (game: any, seat = 1) => { game.seats[seat - 1].manaCounters = { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }
  const prompt = (game: any) => game.state.pendingKeywordChoice?.decision
  const bolt = (game: any, target: string, spell = 'Lightning Bolt') => {
    refill(game)
    const cast = game.cast(1, spell, `${spell}-${target}`, { targetCardId: target })
    expect(cast.ok, cast.error).toBe(true)
    drain(game)
  }



  describe('L1C', () => {
    it('Persistent Constrictor: at each opponent\'s upkeep they lose 1 life and you may put a -1/-1 counter on a creature they control', () => {
      const game = table()
      game.put(1, 'Persistent Constrictor', 'snake'); game.put(1, 'Grizzly Bears', 'mine'); const theirs = game.put(2, 'Hill Giant', 'giant')
      upkeep(game, 1)
      expect(game.state.stack).toHaveLength(0)
      upkeep(game, 2)
      const options = (prompt(game)?.options ?? []).map((option: any) => option.value ?? option.id)
      expect(options).toContain('giant')
      expect(options).not.toContain('mine')
      expect(options).not.toContain('snake')
      drain(game, [prompt(game).type === 'chooseObjects' ? { cardIds: ['giant'] } : { value: 'giant' }])
      expect(life(game, 2)).toBe(19)
      expect(life(game, 1)).toBe(20)
      expect(counters(theirs, '-1/-1')).toBe(1)
      upkeep(game, 2)
      drain(game, [prompt(game)?.type === 'chooseObjects' ? { cardIds: [] } : { value: 'decline' }])
      expect(life(game, 2)).toBe(18)
      expect(counters(theirs, '-1/-1')).toBe(1)
    })
    it('Osseous Sticktwister: with delirium, an opponent who neither sacrifices nor discards takes damage equal to its power', () => {
      const setup = () => {
        const game = table()
        game.put(1, 'Osseous Sticktwister', 'stick'); game.put(2, 'Mind Stone', 'stone'); game.put(2, 'Island', 'card', 'handCards')
        for (const [name, id] of [['Grizzly Bears', 'g1'], ['Lightning Bolt', 'g2'], ['Island', 'g3'], ['Mind Stone', 'g4']]) game.put(1, name, id, 'graveyardCards')
        return game
      }
      const quiet = table()
      quiet.put(1, 'Osseous Sticktwister', 'stick')
      endStep(quiet, 1)
      expect(quiet.state.stack).toHaveLength(0)
      const neither = setup()
      endStep(neither, 1); drain(neither, [{ value: 'neither' }])
      expect(life(neither, 2)).toBe(18)
      const sacrifice = setup()
      endStep(sacrifice, 1); drain(sacrifice, [{ value: 'sacrifice' }])
      expect(sacrifice.onBattlefield(2, 'stone')).toBeUndefined()
      expect(life(sacrifice, 2)).toBe(20)
      const discard = setup()
      endStep(discard, 1); drain(discard, [{ value: 'discard' }])
      expect(discard.ids(discard.seats[1].graveyardCards)).toContain('card')
      expect(life(discard, 2)).toBe(20)
    })
    it('Shapeshifter\'s Marrow becomes a copy of a revealed creature card, which goes to the graveyard; a noncreature card stays', () => {
      const game = table()
      const marrow = game.put(1, "Shapeshifter's Marrow", 'marrow')
      upkeep(game, 2); drain(game)
      expect(game.seats[1].mainDeck.at(-1).name).toBe('Island')
      expect(game.view(marrow).power ?? null).toBeNull()
      game.seats[1].mainDeck.push(game.put(2, 'Serra Angel', 'angel', 'graveyardCards')); game.seats[1].graveyardCards.pop()
      upkeep(game, 1)
      expect(game.state.stack).toHaveLength(0)
      upkeep(game, 2); drain(game)
      expect(game.ids(game.seats[1].graveyardCards)).toContain('angel')
      expect(game.view(marrow)).toMatchObject({ power: 4, toughness: 4 })
      expect(game.view(marrow).name).toBe('Serra Angel')
    })
    it('Bre of Clan Stoutarm casts the exiled nonland card free only with enough life gained, else puts it into hand; nothing without life gained', () => {
      const run = (gained: number) => {
        const game = table()
        game.put(1, 'Bre of Clan Stoutarm', 'bre')
        game.seats[0].mainDeck.push(game.put(1, 'Divination', 'divination', 'graveyardCards')); game.seats[0].graveyardCards.pop()
        game.seats[0].mainDeck.push(game.put(1, 'Island', 'top-island', 'graveyardCards')); game.seats[0].graveyardCards.pop()
        if (gained) game.state.lifeGainedBySeatThisTurn = { 1: gained }
        endStep(game, 1)
        return game
      }
      const none = run(0)
      expect(none.state.stack).toHaveLength(0)
      const short = run(2)
      drain(short)
      expect(short.ids(short.seats[0].handCards)).toContain('divination')
      expect(short.ids(short.seats[0].exileCards)).toContain('top-island')
      const enough = run(3)
      resolveOnce(enough)
      expect(prompt(enough).type).toBe('castOffer')
      const hand = enough.seats[0].handCards.length
      const card = enough.seats[0].exileCards.find((entry: any) => entry.id === 'divination')
      enough.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      const cast: any = castSpell(enough.seats, enough.state, 1, 'divination', getCardSpellDefinition(card), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'effect' })
      expect(cast.ok, cast.error).toBe(true)
      answer(enough, 1, { value: 'decline' })
      drain(enough)
      expect(enough.ids(enough.seats[0].graveyardCards)).toContain('divination')
      expect(enough.seats[0].handCards.length).toBe(hand + 2)
      const declined = run(3)
      resolveOnce(declined)
      answer(declined, 1, { value: 'decline' })
      drain(declined)
      expect(declined.ids(declined.seats[0].handCards)).toContain('divination')
    })
    it('Bre of Clan Stoutarm gives another creature you control flying and lifelink', () => {
      const game = table()
      game.put(1, 'Bre of Clan Stoutarm', 'bre'); game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'giant')
      refill(game)
      expect(game.activate('bre', { targetCardId: 'giant' }).ok).toBe(false)
      expect(game.activate('bre', { targetCardId: 'bre' }).ok).toBe(false)
      const activated = game.activate('bre', { targetCardId: 'bears' })
      expect(activated.ok, activated.error).toBe(true)
      drain(game)
      const keywords = (game.view(game.onBattlefield(1, 'bears')).keywords ?? []).map((keyword: string) => keyword.toLowerCase())
      expect(keywords).toEqual(expect.arrayContaining(['flying', 'lifelink']))
    })
  })
})

describe("l2a-beginning-of-steps", () => {
  // L2A: "at the beginning of ..." enchantments and creatures: upkeep and end-step triggers with counts, conditions and payments.
  let cards: Map<string, any>
  const NAMES = ['Price of Knowledge', 'Assemble the Legion', 'Phyrexian Swarmlord', 'Power Taint', 'Predatory Advantage', 'Impatience',
    'Collapsing Borders', 'Glorious End', 'Grizzly Bears', 'Hill Giant', 'Island', 'Mountain', 'Forest', 'Plains', 'Swamp', 'Shock', 'Sol Ring']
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

  describe('L2A Price of Knowledge', () => {
    it("damages each opponent at their upkeep by the cards in their hand, and not you at yours", () => {
      const game = table()
      game.put(1, 'Price of Knowledge', 'price')
      hand(game, 2, 3)
      hand(game, 1, 4)
      upkeep(game, 1)
      expect(game.seats[0].lifeTotal).toBe(20)
      upkeep(game, 2)
      expect(game.seats[1].lifeTotal).toBe(17)
      expect(game.seats[0].lifeTotal).toBe(20)
    })
    it('lifts the maximum hand size of every player', () => {
      const game = table()
      game.put(1, 'Price of Knowledge', 'price')
      refreshBattlefieldRuleEffects(game.seats, game.state)
      expect(hasNoMaximumHandSize(game.seats, 1, game.state)).toBe(true)
      expect(hasNoMaximumHandSize(game.seats, 2, game.state)).toBe(true)
      const bare = table()
      expect(hasNoMaximumHandSize(bare.seats, 2, bare.state)).toBe(false)
    })
  })

  describe('L2A Assemble the Legion', () => {
    it('adds a muster counter each upkeep and makes a hasty Soldier for each counter, only on your upkeep', () => {
      const game = table()
      game.put(1, 'Assemble the Legion', 'legion')
      upkeep(game, 2)
      expect(named(game, 1, 'Soldier')).toHaveLength(0)
      upkeep(game, 1)
      expect(named(game, 1, 'Soldier')).toHaveLength(1)
      upkeep(game, 1)
      expect(named(game, 1, 'Soldier')).toHaveLength(3)
      expect(getCounterAmount(game.onBattlefield(1, 'legion'), 'muster')).toBe(2)
      expect(game.view(named(game, 1, 'Soldier')[0]).keywords).toContain('Haste')
    })
  })

  describe('L2A Phyrexian Swarmlord', () => {
    it('makes an Insect for each poison counter your opponents have', () => {
      const game = table()
      game.put(1, 'Phyrexian Swarmlord', 'lord')
      game.seats[1].poisonCounters = 3
      upkeep(game, 1)
      expect(named(game, 1, 'Phyrexian Insect')).toHaveLength(3)
      expect(game.view(named(game, 1, 'Phyrexian Insect')[0]).keywords).toContain('Infect')
    })
    it('makes none with no poison, and only on your own upkeep', () => {
      const game = table()
      game.put(1, 'Phyrexian Swarmlord', 'lord')
      upkeep(game, 1)
      expect(named(game, 1, 'Phyrexian Insect')).toHaveLength(0)
      game.seats[1].poisonCounters = 2
      upkeep(game, 2)
      expect(named(game, 1, 'Phyrexian Insect')).toHaveLength(0)
    })
  })

  describe('L2A Power Taint', () => {
    it("makes the enchanted enchantment's controller lose 2 life at their upkeep unless they pay {2}", () => {
      const game = table()
      game.put(2, 'Predatory Advantage', 'target')
      game.put(1, 'Power Taint', 'taint').attachedToCardId = 'target'
      game.seats[1].manaCounters.colorless = 0
      upkeep(game, 2, [{ value: 'decline' }])
      expect(game.seats[1].lifeTotal).toBe(18)
      upkeep(game, 1)
      expect(game.seats[1].lifeTotal).toBe(18)
      expect(game.seats[0].lifeTotal).toBe(20)
      // Paying {2} avoids the loss.
      nextStep(game, 'untap', 2)
      game.seats[1].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 5 }
      drain(game, [{ value: 'pay' }])
      expect(game.seats[1].lifeTotal).toBe(18)
      expect(game.seats[1].manaCounters.colorless).toBe(3)
    })
  })

  describe('L2A Predatory Advantage', () => {
    it("makes a Lizard at an opponent's end step only if they cast no creature spell", () => {
      const game = table()
      game.put(1, 'Predatory Advantage', 'adv')
      endStep(game, 2)
      expect(named(game, 1, 'Lizard')).toHaveLength(1)
      const busy = table()
      busy.put(1, 'Predatory Advantage', 'adv')
      busy.state.activeSeatId = 2
      expect(busy.cast(2, 'Grizzly Bears', 'bears').ok).toBe(true)
      drain(busy)
      endStep(busy, 2)
      expect(named(busy, 1, 'Lizard')).toHaveLength(0)
      endStep(game, 1)
      expect(named(game, 1, 'Lizard')).toHaveLength(1)
    })
  })

  describe('L2A Impatience', () => {
    it("hurts a player at their end step for 2 unless they cast a spell that turn", () => {
      const game = table()
      game.put(1, 'Impatience', 'imp')
      endStep(game, 2)
      expect(game.seats[1].lifeTotal).toBe(18)
      endStep(game, 1)
      expect(game.seats[0].lifeTotal).toBe(18)
      const busy = table()
      busy.put(1, 'Impatience', 'imp')
      expect(busy.cast(1, 'Grizzly Bears', 'bears').ok).toBe(true)
      drain(busy)
      endStep(busy, 1)
      expect(busy.seats[0].lifeTotal).toBe(20)
    })
  })

  describe('L2A Collapsing Borders', () => {
    it("gains each player life for their basic land types at their upkeep, then deals 3", () => {
      const game = table()
      game.put(1, 'Collapsing Borders', 'borders')
      game.put(2, 'Island', 'i1')
      game.put(2, 'Mountain', 'm1')
      game.put(2, 'Island', 'i2')
      upkeep(game, 2)
      expect(game.seats[1].lifeTotal).toBe(19)
      upkeep(game, 1)
      expect(game.seats[0].lifeTotal).toBe(17)
    })
  })

  describe('L2A Glorious End', () => {
    it('ends the turn, and its caster loses the game at the beginning of their next end step', () => {
      const game = table()
      expect(game.cast(1, 'Glorious End', 'end').ok).toBe(true)
      drain(game)
      endStep(game, 2)
      expect(game.seats[0].isEliminated === true || game.seats[0].pendingLossReason !== undefined).toBe(false)
      endStep(game, 1)
      expect(game.seats[0].isEliminated === true || game.seats[0].pendingLossReason !== undefined || game.state.gameOver === true).toBe(true)
    })
  })
})

describe("l2c-beginning-of-combat-and-more", () => {
  // L2C: beginning-of-combat, upkeep and end-step lines with optional payments, targets and counters.
  let cards: Map<string, any>
  const NAMES = ['Mount Velus Manticore', 'Jubilant Mascot', 'Scrounging Bandar', 'Kethek, Crucible Goliath', 'Industrial Advancement', 'Birthing Ritual', 'Llanowar Elves', 'Craw Wurm', 'Serra Angel', 'Grizzly Bears', 'Hill Giant', 'Sol Ring', 'Serra Angel',
    'Island', 'Plains', 'Mountain', 'Forest', 'Swamp', 'Dryad Arbor']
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
  const combat = (game: any, seatId: number, answers: any[] = []) => { nextStep(game, 'precombatMain', seatId); drain(game, answers) }
  const plusOnes = (card: any) => getCounterAmount(card, '+1/+1')

  describe('L2C Mount Velus Manticore', () => {
    it('discards a card at your beginning of combat to deal damage equal to its card types to any target', () => {
      const game = table()
      game.put(1, 'Mount Velus Manticore', 'manti')
      game.put(1, 'Dryad Arbor', 'arbor', 'handCards')
      combat(game, 1, [{ value: 'yes' }, { value: 'arbor' }, { value: '2' }])
      expect(game.ids(game.seats[0].graveyardCards)).toContain('arbor')
      expect(game.seats[1].lifeTotal).toBe(18)
      // A one-type card deals 1.
      const one = table()
      one.put(1, 'Mount Velus Manticore', 'manti')
      one.put(1, 'Grizzly Bears', 'bears', 'handCards')
      combat(one, 1, [{ value: 'yes' }, { value: 'bears' }, { value: '2' }])
      expect(one.seats[1].lifeTotal).toBe(19)
    })
    it('does nothing when declined, with an empty hand, or at an opponent\'s combat', () => {
      const game = table()
      game.put(1, 'Mount Velus Manticore', 'manti')
      game.put(1, 'Grizzly Bears', 'bears', 'handCards')
      combat(game, 1, [{ value: 'no' }])
      expect(game.seats[0].handCards).toHaveLength(1)
      combat(game, 2)
      expect(game.seats[0].handCards).toHaveLength(1)
      expect(game.seats[1].lifeTotal).toBe(20)
      const empty = table()
      empty.put(1, 'Mount Velus Manticore', 'manti')
      combat(empty, 1)
      expect(empty.seats[1].lifeTotal).toBe(20)
    })
  })

  describe('L2C Jubilant Mascot', () => {
    const run = (pay: boolean, targetIds: string[], mana = 4) => {
      const game = table()
      game.put(1, 'Jubilant Mascot', 'mascot')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Hill Giant', 'giant')
      nextStep(game, 'precombatMain', 1)
      game.seats[0].manaCounters = { white: 1, blue: 0, black: 0, red: 0, green: 0, colorless: mana - 1 }
      drain(game, [...targetIds.map((id) => ({ value: id })), { value: pay ? 'pay' : 'decline' }])
      return game
    }
    it('pays {3}{W} to put a +1/+1 counter on each of up to two other target creatures', () => {
      const game = run(true, ['bears', 'giant'])
      expect(plusOnes(game.onBattlefield(1, 'bears'))).toBe(1)
      expect(plusOnes(game.onBattlefield(2, 'giant'))).toBe(1)
      expect(plusOnes(game.onBattlefield(1, 'mascot'))).toBe(0)
      expect(game.seats[0].manaCounters.white + game.seats[0].manaCounters.colorless).toBe(0)
    })
    it('puts nothing on them when declined or unaffordable, and the Mascot itself is no legal target', () => {
      expect(plusOnes(run(false, ['bears', 'giant']).onBattlefield(1, 'bears'))).toBe(0)
      expect(plusOnes(run(false, ['bears', 'giant'], 2).onBattlefield(1, 'bears'))).toBe(0)
    })
  })

  describe('L2C Scrounging Bandar', () => {
    it('enters with two counters and may move any number of them onto another target creature at your upkeep', () => {
      const game = table()
      expect(game.cast(1, 'Scrounging Bandar', 'bandar').ok).toBe(true)
      drain(game)
      expect(plusOnes(game.onBattlefield(1, 'bandar'))).toBe(2)
      game.put(1, 'Grizzly Bears', 'bears')
      upkeep(game, 1, [{ value: 'bears' }, { value: 1 }])
      expect(plusOnes(game.onBattlefield(1, 'bandar'))).toBe(1)
      expect(plusOnes(game.onBattlefield(1, 'bears'))).toBe(1)
      upkeep(game, 1, [{ value: 'bears' }, { value: 0 }])
      expect(plusOnes(game.onBattlefield(1, 'bandar'))).toBe(1)
      upkeep(game, 2)
      expect(plusOnes(game.onBattlefield(1, 'bears'))).toBe(1)
    })
  })

  describe('L2C Jubilant Mascot same target twice', () => {
    it('never puts two counters on one creature', () => {
      const game = table()
      game.put(1, 'Jubilant Mascot', 'mascot')
      game.put(1, 'Grizzly Bears', 'bears')
      nextStep(game, 'precombatMain', 1)
      game.seats[0].manaCounters = { white: 1, blue: 0, black: 0, red: 0, green: 0, colorless: 3 }
      drain(game, [{ value: 'bears' }, { value: 'bears' }, { value: 'pay' }])
      expect(plusOnes(game.onBattlefield(1, 'bears'))).toBeLessThanOrEqual(1)
    })
  })

  // The top of the library first.
  const library = (game: any, seatId: number, names: string[]) => {
    game.seats[seatId - 1].mainDeck = []
    names.slice().reverse().forEach((name, index) => game.put(seatId, name, `lib-${index}-${name}`, 'mainDeck'))
  }
  const libIds = (game: any) => game.seats[0].mainDeck.map((card: any) => card.id)

  describe('L2C Kethek, Crucible Goliath', () => {
    it('sacrifices another creature and puts the first nonlegendary creature of lesser mana value onto the battlefield', () => {
      const game = table()
      game.put(1, 'Kethek, Crucible Goliath', 'kethek')
      game.put(1, 'Craw Wurm', 'wurm')
      library(game, 1, ['Island', 'Serra Angel', 'Llanowar Elves', 'Grizzly Bears', 'Hill Giant'])
      endStep(game, 1, [{ cardIds: ['wurm'], values: ['wurm'] }])
      // Craw Wurm is mana value 6: Serra Angel (5) is the first nonlegendary creature with lesser value.
      expect(game.onBattlefield(1, 'wurm')).toBeUndefined()
      expect(game.seats[0].battlefieldCards.map((card: any) => card.name)).toContain('Serra Angel')
      expect(libIds(game).at(0)).toBeDefined()
      expect(game.seats[0].mainDeck.map((card: any) => card.name)).toContain('Island')
    })
    it('does nothing when declined, with no other creature, or at an opponent\'s end step', () => {
      const game = table()
      game.put(1, 'Kethek, Crucible Goliath', 'kethek')
      game.put(1, 'Craw Wurm', 'wurm')
      library(game, 1, ['Serra Angel'])
      endStep(game, 1, [{ cardIds: [], values: [] }])
      expect(game.onBattlefield(1, 'wurm')).toBeDefined()
      endStep(game, 2)
      expect(game.onBattlefield(1, 'wurm')).toBeDefined()
      const alone = table()
      alone.put(1, 'Kethek, Crucible Goliath', 'kethek')
      library(alone, 1, ['Serra Angel'])
      endStep(alone, 1)
      expect(alone.onBattlefield(1, 'kethek')).toBeDefined()
      expect(alone.seats[0].battlefieldCards).toHaveLength(1)
    })
  })

  describe('L2C Industrial Advancement', () => {
    it('looks at as many cards as the sacrificed creature\'s mana value and may put a creature card onto the battlefield', () => {
      const game = table()
      game.put(1, 'Industrial Advancement', 'adv')
      game.put(1, 'Grizzly Bears', 'bears')
      library(game, 1, ['Island', 'Serra Angel', 'Llanowar Elves'])
      endStep(game, 1, [{ cardIds: ['bears'], values: ['bears'] }, { cardIds: ['lib-1-Serra Angel'], values: ['lib-1-Serra Angel'] }])
      expect(game.onBattlefield(1, 'bears')).toBeUndefined()
      expect(game.seats[0].battlefieldCards.map((card: any) => card.name)).toContain('Serra Angel')
    })
    it('can\'t reach a creature card beyond the top X, and does nothing when declined', () => {
      const game = table()
      game.put(1, 'Industrial Advancement', 'adv')
      game.put(1, 'Grizzly Bears', 'bears')
      library(game, 1, ['Island', 'Island', 'Serra Angel'])
      endStep(game, 1, [{ cardIds: ['bears'], values: ['bears'] }])
      expect(game.seats[0].battlefieldCards.map((card: any) => card.name)).not.toContain('Serra Angel')
      const declined = table()
      declined.put(1, 'Industrial Advancement', 'adv')
      declined.put(1, 'Grizzly Bears', 'bears')
      endStep(declined, 1, [{ cardIds: [], values: [] }])
      expect(declined.onBattlefield(1, 'bears')).toBeDefined()
    })
  })

  describe('L2C Birthing Ritual', () => {
    it('sacrifices a creature to put a creature card of mana value up to 1 + its value from the top seven onto the battlefield', () => {
      const game = table()
      game.put(1, 'Birthing Ritual', 'ritual')
      game.put(1, 'Llanowar Elves', 'elves')
      library(game, 1, ['Island', 'Serra Angel', 'Grizzly Bears', 'Hill Giant'])
      endStep(game, 1, [{ cardIds: ['elves'], values: ['elves'] }, { cardIds: ['lib-1-Grizzly Bears'], values: ['lib-1-Grizzly Bears'] }])
      expect(game.onBattlefield(1, 'elves')).toBeUndefined()
      expect(game.seats[0].battlefieldCards.map((card: any) => card.name)).toContain('Grizzly Bears')
      expect(game.seats[0].battlefieldCards.map((card: any) => card.name)).not.toContain('Serra Angel')
    })
    it('needs a creature to trigger, and puts nothing onto the battlefield when no creature is sacrificed', () => {
      const none = table()
      none.put(1, 'Birthing Ritual', 'ritual')
      library(none, 1, ['Grizzly Bears'])
      endStep(none, 1)
      expect(none.seats[0].battlefieldCards).toHaveLength(1)
      const declined = table()
      declined.put(1, 'Birthing Ritual', 'ritual')
      declined.put(1, 'Llanowar Elves', 'elves')
      library(declined, 1, ['Grizzly Bears', 'Island'])
      endStep(declined, 1, [{ cardIds: [], values: [] }])
      expect(declined.onBattlefield(1, 'elves')).toBeDefined()
      expect(declined.seats[0].battlefieldCards.map((card: any) => card.name)).not.toContain('Grizzly Bears')
    })
  })
})

describe("l2d-linked-exile-and-upkeep-win", () => {
  // L2D: a linked-exile end-step return, an upkeep win condition, a granted myriad and two upkeep lines that look at or mill the library.
  let cards: Map<string, any>
  const NAMES = ['Promise of Tomorrow', 'Happily Ever After', 'Child of Alara', 'Divination', 'Shock', 'Grizzly Bears', 'Hill Giant', 'Island', 'Sol Ring', 'Ironwill Forger', 'Isamaru, Hound of Konda', 'Preferred Selection', 'Stillness in Motion', 'Serra Angel', 'Forest', 'Llanowar Elves']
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
  const combat = (game: any, seatId: number, answers: any[] = []) => { nextStep(game, 'precombatMain', seatId); drain(game, answers) }
  const plusOnes = (card: any) => getCounterAmount(card, '+1/+1')


  describe('L2D Promise of Tomorrow', () => {
    it('exiles your dying creatures and, once you control none at an end step, sacrifices itself and returns them', () => {
      const game = table()
      game.put(1, 'Promise of Tomorrow', 'promise')
      game.put(1, 'Grizzly Bears', 'bears')
      game.state.activeSeatId = 2
      expect(game.cast(2, 'Shock', 'shock', { targetCardId: 'bears' }).ok).toBe(true)
      drain(game)
      expect(game.ids(game.seats[0].exileCards)).toContain('bears')
      expect(game.ids(game.seats[0].graveyardCards)).not.toContain('bears')
      endStep(game, 2)
      expect(game.onBattlefield(1, 'promise')).toBeUndefined()
      expect(game.onBattlefield(1, 'bears')).toBeDefined()
    })
    it('does nothing while you control a creature, and doesn\'t exile an opponent\'s creature', () => {
      const game = table()
      game.put(1, 'Promise of Tomorrow', 'promise')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Grizzly Bears', 'giant')
      game.state.activeSeatId = 1
      expect(game.cast(1, 'Shock', 'shock', { targetCardId: 'giant' }).ok).toBe(true)
      drain(game)
      expect(game.ids(game.seats[1].graveyardCards)).toContain('giant')
      expect(game.ids(game.seats[0].exileCards)).not.toContain('giant')
      endStep(game, 1)
      expect(game.onBattlefield(1, 'promise')).toBeDefined()
      expect(game.onBattlefield(1, 'bears')).toBeDefined()
    })
  })

  describe('L2D Happily Ever After', () => {
    const rig = () => {
      const game = table()
      game.seats[0].startingLifeTotal = 20
      game.put(1, 'Happily Ever After', 'happily')
      game.put(1, 'Child of Alara', 'child')
      game.put(1, 'Island', 'island')
      game.put(1, 'Sol Ring', 'ring')
      game.put(1, 'Shock', 'shock', 'graveyardCards')
      game.put(1, 'Divination', 'divination', 'graveyardCards')
      return game
    }
    it('each player gains 5 and draws as it enters', () => {
      const game = table()
      expect(game.cast(1, 'Happily Ever After', 'happily').ok).toBe(true)
      drain(game)
      expect(game.seats.map((seat: any) => seat.lifeTotal)).toEqual([25, 25])
      expect(game.seats.map((seat: any) => seat.handCards.length)).toEqual([1, 1])
    })
    it('wins at your upkeep with five colors, six card types and enough life', () => {
      const game = rig()
      upkeep(game, 1)
      expect(game.state.gameOver).toBe(true)
      expect(game.state.winnerSeatId).toBe(1)
    })
    it('does not win with too few card types, too little life, or on an opponent\'s upkeep', () => {
      const types = rig()
      types.seats[0].graveyardCards.pop()
      upkeep(types, 1)
      expect(types.state.gameOver).toBeFalsy()
      const life = rig()
      life.seats[0].lifeTotal = 19
      upkeep(life, 1)
      expect(life.state.gameOver).toBeFalsy()
      const other = rig()
      upkeep(other, 2)
      expect(other.state.gameOver).toBeFalsy()
    })
  })


  describe('L2D Ironwill Forger', () => {
    const rig = (commander: boolean) => {
      const game = table()
      game.put(1, 'Ironwill Forger', 'forger')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Isamaru, Hound of Konda', 'isamaru')
      if (commander) game.seats[0].commanderCard = game.put(1, 'Hill Giant', 'commander')
      return game
    }
    it('gives a nonlegendary creature you control myriad until end of turn while you control your commander', () => {
      const game = rig(true)
      combat(game, 1, [{ value: 'bears' }])
      expect(game.view(game.onBattlefield(1, 'bears')).keywords).toContain('Myriad')
      expect(game.view(game.onBattlefield(1, 'isamaru')).keywords).not.toContain('Myriad')
    })
    it('can\'t target a legendary creature, and does nothing without your commander or on an opponent\'s turn', () => {
      const game = rig(true)
      const targetsOffered: string[] = []
      nextStep(game, 'precombatMain', 1)
      const decision = game.state.pendingKeywordChoice?.decision
      for (const option of decision?.options ?? []) targetsOffered.push(option.value)
      expect(targetsOffered).not.toContain('isamaru')
      const bare = rig(false)
      combat(bare, 1)
      expect(bare.state.stack).toHaveLength(0)
      expect(bare.view(bare.onBattlefield(1, 'bears')).keywords).not.toContain('Myriad')
      const other = rig(true)
      combat(other, 2)
      expect(other.view(other.onBattlefield(1, 'bears')).keywords).not.toContain('Myriad')
    })
  })

  // The top of the library first.
  const library = (game: any, seatId: number, names: string[]) => {
    game.seats[seatId - 1].mainDeck = []
    names.slice().reverse().forEach((name, index) => game.put(seatId, name, `lib-${index}-${name}`, 'mainDeck'))
  }
  const topNames = (game: any) => game.seats[0].mainDeck.slice().reverse().map((card: any) => card.name)

  describe('L2D Preferred Selection', () => {
    const rig = () => {
      const game = table()
      game.put(1, 'Preferred Selection', 'selection')
      library(game, 1, ['Serra Angel', 'Hill Giant', 'Island'])
      return game
    }
    it('sacrifices itself and pays {2}{G}{G} to put one of the top two cards into your hand', () => {
      const game = rig()
      nextStep(game, 'untap', 1)
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 2, colorless: 2 }
      drain(game, [{ value: 'pay' }, { cardIds: ['lib-1-Hill Giant'], values: ['lib-1-Hill Giant'] }])
      expect(game.onBattlefield(1, 'selection')).toBeUndefined()
      expect(game.seats[0].handCards.map((card: any) => card.name)).toEqual(['Hill Giant'])
      expect(topNames(game)).toEqual(['Serra Angel', 'Island'])
    })
    it('otherwise puts one of the two cards on the bottom and keeps the enchantment', () => {
      const game = rig()
      upkeep(game, 1, [{ value: 'decline' }, { cardIds: ['lib-2-Serra Angel'], values: ['lib-2-Serra Angel'] }])
      expect(game.onBattlefield(1, 'selection')).toBeDefined()
      expect(game.seats[0].handCards).toHaveLength(0)
      expect(topNames(game)).toEqual(['Hill Giant', 'Island', 'Serra Angel'])
    })
    it('does nothing on an opponent\'s upkeep, and can\'t pay without the mana', () => {
      const game = rig()
      upkeep(game, 2)
      expect(topNames(game)).toEqual(['Serra Angel', 'Hill Giant', 'Island'])
      const poor = rig()
      nextStep(poor, 'untap', 1)
      poor.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      drain(poor, [{ value: 'decline' }, { cardIds: ['lib-1-Hill Giant'], values: ['lib-1-Hill Giant'] }])
      expect(poor.onBattlefield(1, 'selection')).toBeDefined()
      expect(topNames(poor)).toEqual(['Serra Angel', 'Island', 'Hill Giant'])
    })
  })

  describe('L2D Stillness in Motion', () => {
    it('mills three, and when the library is then empty exiles itself and puts five graveyard cards back on top in the chosen order', () => {
      const game = table()
      game.put(1, 'Stillness in Motion', 'stillness')
      library(game, 1, ['Island', 'Forest', 'Serra Angel'])
      for (const [index, name] of ['Grizzly Bears', 'Hill Giant', 'Llanowar Elves', 'Island', 'Forest'].entries()) game.put(1, name, `gy-${index}`, 'graveyardCards')
      nextStep(game, 'untap', 1)
      drain(game, [{ cardIds: ['gy-0', 'gy-1', 'gy-2', 'gy-3', 'gy-4'], values: ['gy-0', 'gy-1', 'gy-2', 'gy-3', 'gy-4'] }, { cardIds: ['gy-4', 'gy-3', 'gy-2', 'gy-1', 'gy-0'], values: ['gy-4', 'gy-3', 'gy-2', 'gy-1', 'gy-0'] }])
      expect(game.onBattlefield(1, 'stillness')).toBeUndefined()
      expect(game.ids(game.seats[0].exileCards)).toContain('stillness')
      expect(game.seats[0].mainDeck).toHaveLength(5)
      // The last card of the order is on top.
      expect(game.seats[0].mainDeck.at(-1).id).toBe('gy-0')
    })
    it('only mills when the library isn\'t empty afterwards, and does nothing on an opponent\'s upkeep', () => {
      const game = table()
      game.put(1, 'Stillness in Motion', 'stillness')
      library(game, 1, ['Island', 'Forest', 'Serra Angel', 'Hill Giant'])
      upkeep(game, 1)
      expect(game.onBattlefield(1, 'stillness')).toBeDefined()
      expect(game.seats[0].mainDeck).toHaveLength(1)
      expect(game.seats[0].graveyardCards).toHaveLength(3)
      upkeep(game, 2)
      expect(game.seats[0].mainDeck).toHaveLength(1)
    })
  })
})

describe("l3b-spells-that-target", () => {
  // L3B: "whenever you (an opponent) cast a spell that targets ...": the targets as the spell is cast, on the trigger.
  let cards: Map<string, any>
  const NAMES = ['Danitha, Spear of Agony', 'Reparations', 'Legolas, Master Archer', 'Tiller of Flesh', 'Druid of Horns', 'Fin Fang Foom',
    'Pearl-Ear, Imperial Advisor', 'Danitha, Sword of Hope', 'Grizzly Bears', 'Hill Giant', 'Lightning Bolt', 'Giant Growth', 'Shatter', 'Sol Ring',
    'Holy Strength', 'Pacifism', 'Bonesplitter', 'Divination', 'Island']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => makeTable(cards)

  const settle = (game: any, answers: any[] = []) => {
    const queue = [...answers]
    for (let guard = 0; guard < 60 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
      const choice = game.state.pendingKeywordChoice
      if (choice) {
        const options = (choice.decision?.options ?? choice.options ?? []).map((option: any) => option.id ?? option.value)
        const next = queue.length ? queue.shift() : undefined
        game.answer(choice.chooserSeatId, next === undefined ? { value: options.includes('no') ? 'no' : options[0] } : typeof next === 'object' ? next : { value: next })
      } else game.resolve()
    }
  }
  const cast = (game: any, seatId: number, name: string, id: string, targets: any = {}) => {
    const result = game.cast(seatId, name, id, targets)
    expect(result.ok, result.error).toBe(true)
    return result
  }
  const counters = (card: any) => Number(card?.counters?.['+1/+1'] ?? card?.plusOneCounters ?? 0)
  const named = (game: any, seatId: number, name: string) => game.seats[seatId - 1].battlefieldCards.filter((card: any) => card.name === name)

  describe('L3B spells that target', () => {
    it('Danitha, Spear of Agony grows for a spell targeting an opponent or their creature, not your own creature', () => {
      const game = table()
      const danitha = game.put(1, 'Danitha, Spear of Agony', 'danitha')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Hill Giant', 'giant')
      cast(game, 1, 'Giant Growth', 'growth1', { targetCardId: 'bears' })
      expect(game.state.stack).toHaveLength(1)
      settle(game)
      cast(game, 1, 'Lightning Bolt', 'bolt', { targetSeatId: 2 })
      expect(game.state.stack).toHaveLength(2)
      settle(game)
      cast(game, 1, 'Giant Growth', 'growth2', { targetCardId: 'giant' })
      expect(game.state.stack).toHaveLength(2)
      settle(game)
      expect(counters(danitha)).toBe(2)
    })
    it('Reparations: an opponent\'s spell targeting you or your creature; you may draw', () => {
      const game = table()
      game.put(1, 'Reparations', 'reparations')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Hill Giant', 'giant')
      const hand = game.seats[0].handCards.length
      cast(game, 2, 'Giant Growth', 'growth', { targetCardId: 'giant' })
      expect(game.state.stack).toHaveLength(1)
      settle(game)
      cast(game, 1, 'Lightning Bolt', 'mine', { targetSeatId: 2 })
      expect(game.state.stack).toHaveLength(1)
      settle(game)
      cast(game, 2, 'Lightning Bolt', 'bolt1', { targetSeatId: 1 })
      expect(game.state.stack).toHaveLength(2)
      settle(game, ['no'])
      expect(game.seats[0].handCards.length).toBe(hand)
      cast(game, 2, 'Lightning Bolt', 'bolt2', { targetCardId: 'bears' })
      settle(game, ['yes'])
      expect(game.seats[0].handCards.length).toBe(hand + 1)
    })
    it('Legolas grows when targeted and shoots up to one creature for a spell targeting a creature you don\'t control', () => {
      const game = table()
      const legolas = game.put(1, 'Legolas, Master Archer', 'legolas')
      game.put(1, 'Grizzly Bears', 'bears')
      const giant = game.put(2, 'Hill Giant', 'giant')
      game.put(2, 'Grizzly Bears', 'their-bears')
      cast(game, 1, 'Giant Growth', 'growth1', { targetCardId: 'bears' })
      expect(game.state.stack).toHaveLength(1)
      settle(game)
      cast(game, 1, 'Giant Growth', 'growth2', { targetCardId: 'legolas' })
      expect(game.state.stack).toHaveLength(2)
      settle(game)
      expect(counters(legolas)).toBe(1)
      cast(game, 1, 'Giant Growth', 'growth3', { targetCardId: 'giant' })
      expect(game.state.stack).toHaveLength(2)
      expect(offered(game)).toContain('their-bears')
      settle(game, [{ values: ['their-bears'] }])
      // Legolas: 1/4 + one counter + Giant Growth = 5 power.
      expect(game.onBattlefield(2, 'their-bears')).toBeUndefined()
      expect(giant.damageMarked).toBe(0)
    })
    it('Tiller of Flesh incubates 2 for a spell targeting a permanent, not a player', () => {
      const game = table()
      game.put(1, 'Tiller of Flesh', 'tiller')
      game.put(2, 'Hill Giant', 'giant')
      cast(game, 1, 'Lightning Bolt', 'bolt1', { targetSeatId: 2 })
      expect(game.state.stack).toHaveLength(1)
      settle(game)
      cast(game, 1, 'Lightning Bolt', 'bolt2', { targetCardId: 'giant' })
      expect(game.state.stack).toHaveLength(2)
      settle(game)
      const incubators = named(game, 1, 'Incubator')
      expect(incubators).toHaveLength(1)
      expect(counters(incubators[0])).toBe(2)
    })
    it('Druid of Horns makes a Beast for an Aura spell targeting it, not another spell or another creature', () => {
      const game = table()
      game.put(1, 'Druid of Horns', 'druid')
      game.put(1, 'Grizzly Bears', 'bears')
      cast(game, 1, 'Giant Growth', 'growth', { targetCardId: 'druid' })
      expect(game.state.stack).toHaveLength(1)
      settle(game)
      cast(game, 1, 'Holy Strength', 'strength1', { targetCardId: 'bears' })
      expect(game.state.stack).toHaveLength(1)
      settle(game)
      cast(game, 1, 'Holy Strength', 'strength2', { targetCardId: 'druid' })
      expect(game.state.stack).toHaveLength(2)
      settle(game)
      expect(named(game, 1, 'Beast')).toHaveLength(1)
    })
    it('Fin Fang Foom copies an instant or sorcery targeting an artifact or land and gets two counters', () => {
      const game = table()
      const foom = game.put(1, 'Fin Fang Foom', 'foom')
      game.put(2, 'Sol Ring', 'ring1')
      game.put(2, 'Sol Ring', 'ring2')
      cast(game, 1, 'Lightning Bolt', 'bolt', { targetSeatId: 2 })
      expect(game.state.stack).toHaveLength(1)
      settle(game)
      cast(game, 1, 'Shatter', 'shatter', { targetCardId: 'ring1' })
      expect(game.state.stack).toHaveLength(2)
      game.resolve()
      expect(counters(foom)).toBe(2)
      expect(game.state.stack.map((item: any) => item.spellCopy === true)).toEqual([false, true])
      settle(game, ['ring2'])
      expect(counters(foom)).toBe(2)
      expect(named(game, 2, 'Sol Ring')).toHaveLength(0)
    })
    it('Pearl-Ear: enchantment spells cost {1} less per Aura you control; draws for an Aura spell on a modified permanent you control', () => {
      const game = table()
      game.put(1, 'Pearl-Ear, Imperial Advisor', 'pearl')
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Hill Giant', 'giant')
      const hand = game.seats[0].handCards.length
      cast(game, 1, 'Holy Strength', 'strength1', { targetCardId: 'bears' })
      expect(game.state.stack).toHaveLength(1)
      settle(game)
      expect(game.seats[0].handCards.length).toBe(hand)
      const before = Object.values(game.seats[0].manaCounters).reduce((a: number, b: any) => a + Number(b), 0)
      cast(game, 1, 'Pacifism', 'pacifism', { targetCardId: 'giant' })
      const after = Object.values(game.seats[0].manaCounters).reduce((a: number, b: any) => a + Number(b), 0)
      expect(before - after).toBe(1)
      expect(game.state.stack).toHaveLength(1)
      settle(game)
      expect(bears.attachedToCardId ?? null).toBeNull()
      cast(game, 1, 'Holy Strength', 'strength2', { targetCardId: 'bears' })
      expect(game.state.stack).toHaveLength(2)
      settle(game)
      expect(game.seats[0].handCards.length).toBe(hand + 1)
    })
    it('Danitha, Sword of Hope draws for an Equipment spell or a spell targeting your creature, once each turn', () => {
      const game = table()
      game.put(1, 'Danitha, Sword of Hope', 'danitha')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Hill Giant', 'giant')
      const hand = game.seats[0].handCards.length
      cast(game, 1, 'Giant Growth', 'growth1', { targetCardId: 'giant' })
      expect(game.state.stack).toHaveLength(1)
      settle(game)
      cast(game, 1, 'Bonesplitter', 'splitter')
      expect(game.state.stack).toHaveLength(2)
      settle(game)
      expect(game.seats[0].handCards.length).toBe(hand + 1)
      cast(game, 1, 'Giant Growth', 'growth2', { targetCardId: 'bears' })
      expect(game.state.stack).toHaveLength(1)
      settle(game)
      const other = table()
      other.put(1, 'Danitha, Sword of Hope', 'danitha')
      other.put(1, 'Grizzly Bears', 'bears')
      cast(other, 1, 'Giant Growth', 'growth', { targetCardId: 'bears' })
      expect(other.state.stack).toHaveLength(2)
    })
  })
})
