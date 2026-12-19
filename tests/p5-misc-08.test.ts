// Consolidated test suite (20 original files).
import '../server/engine/index.mjs'
import { describe, beforeAll, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, getCardActivatedAbilityDefinition, getCardSpellSummary, refreshBattlefieldRuleEffects, getCardSpell, getCardTriggers } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { table as makeTable } from './support/c3-table'
import { loadCommanderCardMap, loadCommanderCardProfiles } from './support/game-fixtures'
import { advance, attack, drain as __imp_drain_1, dealCombatDamage, runTo, attackAs, block, finishBlocks } from './support/combat-table'
import { getClassLevel, setClassLevel } from '../shared/class-level.ts'
import { getPermanentCounterTypes } from '../server/rules-state/rules-counters.mjs'
import { getClassLevelLabel } from '../shared/class-level'
import { familyTable } from './support/family-table'
import { activateKeywordAbility, abilityHasTargetGroups, activateLandAbility, castSpell as __imp_castSpell_2 } from '../server/rules-engine.mjs'
import { addSeat } from './support/table-helpers'
import { takePublicReveals } from '../server/engine/damage-history.mjs'
import { addTargetGroup } from '../src/features/target-group-prompt'
import { chooseTargetGroup } from './support/target-group-sync'
import { clientCastOptions, clientCastTargets, findCastCard } from '../server/rules-casting/client-cast.mjs'
import { castOfferTable as b24Table } from './support/family-table'
import { SCENARIOS, runScenario } from './support/effect-migration-scenarios.mjs'
import { resolveLandcycling } from '../server/table/library-actions.mjs'
import { destroyCreatureForRules } from '../server/rules-state/rules-destruction.mjs'
import { findBattlefieldCard, isCreature } from '../server/rules-characteristics.mjs'
import { declareBlocker } from '../server/combat-rules.mjs'
import { getLandManaOptionsForGame } from '../server/rules-mana.mjs'
import * as engine from '../server/rules-engine.mjs'
import { authoredByNames } from './support/authored-lookup'
const family = authoredByNames(["Inspiring Refrain","Arc Blade","Reality Strobe","Cyclical Evolution","Festering March","Suspended Sentence","Charnel Serenade","Rousing Refrain"])
const noManaCost = authoredByNames(["Crashing Footfalls","Wheel of Fate","Profane Tutor"])
const __imp_family_3 = authoredByNames(["Overlord of the Mistmoors","Overlord of the Floodpits","Overlord of the Boilerbilges","Overlord of the Hauntwoods","Overlord of the Balemurk"])

describe("r1c-left-your-graveyard", () => {
  const drain = __imp_drain_1
  // R1C: "if a card left your graveyard this turn" (cardLeftYourGraveyardThisTurn), at an end step.
  let cards: Map<string, any>
  const NAMES = ['Relic Retriever', 'Primary Research', 'Gau, Feral Youth', 'Zombify', 'Grizzly Bears', 'Alex Wilder, Runaway', 'Island', 'Sol Ring']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => makeTable(cards)
  const named = (game: any, seatId: number, name: string) => game.seats[seatId - 1].battlefieldCards.filter((card: any) => card.name === name)
  const zombify = (game: any, id = 'dead') => {
    game.put(1, 'Grizzly Bears', id, 'graveyardCards')
    expect(game.cast(1, 'Zombify', `zombify-${id}`, { targetCardId: id }).ok).toBe(true)
    drain(game)
  }

  describe('R1C a card left your graveyard this turn', () => {
    it('Relic Retriever: a Treasure at each end step (an opponent\'s too) after a card left your graveyard; none otherwise', () => {
      const game = table()
      game.put(1, 'Relic Retriever', 'retriever')
      advance(game, 'postcombatMain')
      drain(game)
      expect(named(game, 1, 'Treasure')).toHaveLength(0)
      const second = table()
      second.put(1, 'Relic Retriever', 'retriever')
      zombify(second)
      advance(second, 'postcombatMain')
      drain(second)
      expect(named(second, 1, 'Treasure')).toHaveLength(1)
      // A card leaving an opponent's graveyard isn't yours.
      const third = table()
      third.put(1, 'Relic Retriever', 'retriever')
      third.state.cardLeftOwnGraveyardThisTurnBySeatId = { 2: third.state.turnNumber }
      advance(third, 'postcombatMain', 2)
      drain(third)
      expect(named(third, 1, 'Treasure')).toHaveLength(0)
    })
    it('Relic Retriever: a card cast from your graveyard (escape, a cost) counts too', () => {
      const game = table()
      game.put(1, 'Relic Retriever', 'retriever')
      game.put(1, 'Alex Wilder, Runaway', 'alex', 'graveyardCards')
      for (const id of ['g1', 'g2', 'g3']) game.put(1, 'Island', id, 'graveyardCards')
      game.state.prioritySeatId = 1
      const alex = game.seats[0].graveyardCards.find((card: any) => card.id === 'alex')
      const result: any = castSpell(game.seats, game.state, 1, 'alex', getCardSpellDefinition(alex), {}, getBattlefieldTriggeredAbilities,
        { sourceZone: 'escape', escapeCardIds: ['g1', 'g2', 'g3'] })
      expect(result.ok, result.error).toBe(true)
      drain(game)
      advance(game, 'postcombatMain')
      drain(game)
      expect(named(game, 1, 'Treasure')).toHaveLength(1)
    })
    it('Primary Research returns a nonland permanent card with mana value 3 or less; draws at your end step only after a card left your graveyard', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears', 'graveyardCards')
      game.put(1, 'Island', 'island', 'graveyardCards')
      expect(game.cast(1, 'Primary Research', 'research').ok).toBe(true)
      game.resolve()
      const options = (game.state.pendingKeywordChoice?.decision?.options ?? []).map((option: any) => option.id ?? option.value)
      expect(options).not.toContain('island')
      drain(game, ['bears'])
      expect(game.onBattlefield(1, 'bears')).toBeDefined()
      const hand = game.seats[0].handCards.length
      advance(game, 'postcombatMain')
      drain(game)
      expect(game.seats[0].handCards.length).toBe(hand + 1)
      const quiet = table()
      quiet.put(1, 'Primary Research', 'research')
      const quietHand = quiet.seats[0].handCards.length
      advance(quiet, 'postcombatMain')
      drain(quiet)
      expect(quiet.seats[0].handCards.length).toBe(quietHand)
    })
    it('Gau: rage counter on attack; at the end step it deals its power to each opponent after a card left your graveyard', () => {
      const game = table()
      const gau = game.put(1, 'Gau, Feral Youth', 'gau')
      attack(game, 'gau')
      drain(game)
      expect(gau.plusOneCounters).toBe(1)
      const quiet = table()
      quiet.put(1, 'Gau, Feral Youth', 'gau')
      advance(quiet, 'postcombatMain')
      drain(quiet)
      expect(quiet.seats[1].lifeTotal).toBe(20)
      const second = table()
      second.put(1, 'Gau, Feral Youth', 'gau')
      zombify(second)
      advance(second, 'postcombatMain')
      drain(second)
      expect(second.seats[1].lifeTotal).toBe(18)
      expect(second.seats[0].lifeTotal).toBe(20)
    })
  })
})

describe("r1d-dealt-damage-this-turn", () => {
  const drain = __imp_drain_1
  // R1D: "a player who was dealt damage this turn" (the player filter dealtDamageThisTurn), at an end step.
  let cards: Map<string, any>
  const NAMES = ['Furious Spinesplitter', 'Antagonism', 'Lightning Phoenix', 'Lightning Bolt', 'Shock', 'Island']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => makeTable(cards)
  const burn = (game: any, name: string, seatId: number, id = name) => {
    expect(game.cast(1, name, id, { targetSeatId: seatId }).ok).toBe(true)
    drain(game)
  }

  describe('R1D dealt damage this turn', () => {
    it('Furious Spinesplitter: a +1/+1 counter at your end step for each opponent dealt damage this turn; none otherwise', () => {
      const game = table()
      const ogre = game.put(1, 'Furious Spinesplitter', 'ogre')
      burn(game, 'Shock', 2)
      advance(game, 'postcombatMain')
      drain(game)
      expect(ogre.plusOneCounters).toBe(1)
      const quiet = table()
      const calm = quiet.put(1, 'Furious Spinesplitter', 'ogre')
      burn(quiet, 'Shock', 1)
      advance(quiet, 'postcombatMain')
      drain(quiet)
      expect(calm.plusOneCounters ?? 0).toBe(0)
    })
    it('Antagonism deals 2 to the player whose end step it is unless one of their opponents was dealt damage this turn', () => {
      const game = table()
      game.put(1, 'Antagonism', 'antagonism')
      advance(game, 'postcombatMain')
      drain(game)
      expect(game.seats[0].lifeTotal).toBe(18)
      const spared = table()
      spared.put(1, 'Antagonism', 'antagonism')
      burn(spared, 'Shock', 2)
      advance(spared, 'postcombatMain')
      drain(spared)
      expect(spared.seats[0].lifeTotal).toBe(20)
      // The opponent's end step: their opponent (you) was dealt damage, so they are spared; otherwise they take 2.
      const theirs = table()
      theirs.put(1, 'Antagonism', 'antagonism')
      burn(theirs, 'Shock', 1)
      advance(theirs, 'postcombatMain', 2)
      drain(theirs)
      expect(theirs.seats[1].lifeTotal).toBe(20)
      const theirsHurt = table()
      theirsHurt.put(1, 'Antagonism', 'antagonism')
      advance(theirsHurt, 'postcombatMain', 2)
      drain(theirsHurt)
      expect(theirsHurt.seats[1].lifeTotal).toBe(18)
    })
    it('Lightning Phoenix returns from your graveyard for {R} at your end step after an opponent was dealt 3 or more damage', () => {
      const game = table()
      game.put(1, 'Lightning Phoenix', 'phoenix', 'graveyardCards')
      burn(game, 'Lightning Bolt', 2)
      advance(game, 'postcombatMain')
      expect(game.state.stack).toHaveLength(1)
      game.seats[0].manaCounters.red = 1
      drain(game, ['pay'])
      expect(game.onBattlefield(1, 'phoenix')).toBeDefined()
      expect(game.seats[0].manaCounters.red).toBe(0)
      // Declined: it stays in the graveyard.
      const declined = table()
      declined.put(1, 'Lightning Phoenix', 'phoenix', 'graveyardCards')
      burn(declined, 'Lightning Bolt', 2)
      advance(declined, 'postcombatMain')
      declined.seats[0].manaCounters.red = 1
      drain(declined, ['decline'])
      expect(declined.onBattlefield(1, 'phoenix')).toBeUndefined()
      // Two damage isn't enough.
      const weak = table()
      weak.put(1, 'Lightning Phoenix', 'phoenix', 'graveyardCards')
      burn(weak, 'Shock', 2)
      advance(weak, 'postcombatMain')
      expect(weak.state.stack).toHaveLength(0)
      expect(weak.onBattlefield(1, 'phoenix')).toBeUndefined()
    })
    it('Lightning Phoenix can\'t block', () => {
      const game = table()
      const phoenix = game.put(1, 'Lightning Phoenix', 'phoenix')
      expect(game.view(phoenix).keywords).toContain("Can't block")
    })
  })
})

describe("r1e-damaged-an-opponent", () => {
  const drain = __imp_drain_1
  // R1E: "if this creature dealt damage to an opponent this turn" (damagedOpponentThisTurn), at each end step.
  let cards: Map<string, any>
  const NAMES = ['Dunerider Outlaw', 'Whirling Dervish', 'Hill Giant', 'Island']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => makeTable(cards)

  describe('R1E dealt damage to an opponent this turn', () => {
    for (const [name, id] of [['Dunerider Outlaw', 'outlaw'], ['Whirling Dervish', 'dervish']]) {
      it(`${name}: a +1/+1 counter at the end step after it dealt combat damage to an opponent; none when it didn't`, () => {
        const game = table()
        const creature = game.put(1, name, id)
        attack(game, id)
        dealCombatDamage(game)
        expect(game.seats[1].lifeTotal).toBe(19)
        drain(game)
        runTo(game, 'end')
        drain(game)
        expect(creature.plusOneCounters).toBe(1)
        const quiet = table()
        const idle = quiet.put(1, name, id)
        advance(quiet, 'postcombatMain')
        drain(quiet)
        expect(idle.plusOneCounters ?? 0).toBe(0)
      })
    }
    it('Dunerider Outlaw: damage it dealt to its controller this turn doesn\'t count', () => {
      const game = table()
      const outlaw = game.put(1, 'Dunerider Outlaw', 'outlaw')
      game.state.damageSourceCardIdsBySeatThisTurn = { 1: ['outlaw'] }
      game.state.damageTrackingTurnNumber = game.state.turnNumber
      advance(game, 'postcombatMain')
      drain(game)
      expect(outlaw.plusOneCounters ?? 0).toBe(0)
      expect(game.view(outlaw).keywords.join(' ')).toMatch(/Protection/)
    })
  })
})

describe("r1f-alternative-cost-paid", () => {
  const drain = __imp_drain_1
  // R1F: "if its surge (prowl, madness) cost was paid" (paidOptionalCosts, the costPaid condition).
  let cards: Map<string, any>
  const NAMES = ['Reckless Bushwhacker', 'Earwig Squad', 'Grave Scrabbler', 'Shock', 'Grizzly Bears', 'Island']
  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
    // The map leaves out the catalog's keyword values and costs (Earwig Squad's Prowl {2}{B}).
    for (const profile of await loadCommanderCardProfiles(NAMES)) {
      Object.assign(cards.get(profile.name), { keywordValues: profile.keywordValues, keywordCosts: profile.keywordCosts })
    }
  })
  const table = () => makeTable(cards)

  describe('R1F alternative cost paid', () => {
    it('Reckless Bushwhacker: surged, other creatures you control get +1/+0 and haste; cast normally, nothing', () => {
      const game = table()
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      expect(game.cast(1, 'Shock', 'shock', { targetSeatId: 2 }).ok).toBe(true)
      drain(game)
      const red = game.seats[0].manaCounters.red
      const result = game.cast(1, 'Reckless Bushwhacker', 'bushwhacker', {}, { surge: true })
      expect(result.ok, result.error).toBe(true)
      expect(game.seats[0].manaCounters.red).toBe(red - 1)
      game.resolve()
      expect(game.state.stack).toHaveLength(1)
      drain(game)
      expect(game.view(bears).power).toBe(3)
      expect(game.view(bears).keywords).toContain('Haste')
      expect(game.view(game.onBattlefield(1, 'bushwhacker')).power).toBe(2)
      const plain = table()
      plain.put(1, 'Grizzly Bears', 'bears')
      expect(plain.cast(1, 'Reckless Bushwhacker', 'bushwhacker').ok).toBe(true)
      plain.resolve()
      expect(plain.state.stack).toHaveLength(0)
    })
    it('Earwig Squad: prowled, it exiles three cards of the target opponent\'s library; cast normally, nothing', () => {
      const game = table()
      game.state.prowlDamageThisTurn = [{ seatId: 1, subtypes: ['goblin'] }]
      const result = game.cast(1, 'Earwig Squad', 'squad', {}, { prowl: true })
      expect(result.ok, result.error).toBe(true)
      game.resolve()
      expect(game.state.stack).toHaveLength(1)
      drain(game, ['2', 'deck-2-1,deck-2-2,deck-2-3'])
      expect(game.ids(game.seats[1].exileCards).sort()).toEqual(['deck-2-1', 'deck-2-2', 'deck-2-3'])
      expect(game.seats[1].mainDeck).toHaveLength(1)
      const plain = table()
      expect(plain.cast(1, 'Earwig Squad', 'squad').ok).toBe(true)
      plain.resolve()
      expect(plain.state.stack).toHaveLength(0)
    })
    it('Grave Scrabbler: cast for madness, may return a creature card from a graveyard to its owner\'s hand; cast normally, nothing', () => {
      const game = table()
      game.put(2, 'Grizzly Bears', 'their-bears', 'graveyardCards')
      const scrabbler = game.put(1, 'Grave Scrabbler', 'scrabbler', 'exileCards')
      game.seats[0].exileCards = game.seats[0].exileCards.filter((card: any) => card.id !== 'scrabbler')
      game.seats[0].pendingMadness = { card: scrabbler }
      game.state.prioritySeatId = 1
      const result: any = castSpell(game.seats, game.state, 1, 'scrabbler', getCardSpellDefinition(scrabbler), {}, getBattlefieldTriggeredAbilities,
        { sourceZone: 'madness' })
      expect(result.ok, result.error).toBe(true)
      game.resolve()
      expect(game.state.stack).toHaveLength(1)
      drain(game, ['their-bears', 'yes'])
      expect(game.ids(game.seats[1].handCards)).toContain('their-bears')
      const plain = table()
      plain.put(1, 'Grizzly Bears', 'bears', 'graveyardCards')
      expect(plain.cast(1, 'Grave Scrabbler', 'scrabbler').ok).toBe(true)
      plain.resolve()
      expect(plain.state.stack).toHaveLength(0)
    })
  })
})

describe("r1g-cast-from-hand", () => {
  const drain = __imp_drain_1
  // R1G: "if you haven't cast a spell from your hand this turn" (the cast history's fromHand).
  let cards: Map<string, any>
  const NAMES = ['Wrangler of the Damned', 'Jem Lightfoote, Sky Explorer', 'Emergent Haunting', 'Shock', 'Island']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => makeTable(cards)
  const spirits = (game: any) => game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Spirit')
  const shockFromExile = (game: any) => {
    const shock = game.put(1, 'Shock', 'exiled-shock', 'exileCards')
    shock.landImpulsePermission = { controllerSeatId: 1, sourceCardId: 'test', kind: 'play', duration: 'endOfTurn', grantedAtTurnNumber: game.state.turnNumber }
    game.state.prioritySeatId = 1
    const result: any = castSpell(game.seats, game.state, 1, 'exiled-shock', getCardSpellDefinition(shock), { targetSeatId: 2 },
      getBattlefieldTriggeredAbilities, { sourceZone: 'landImpulse' })
    expect(result.ok, result.error).toBe(true)
    drain(game)
  }

  describe('R1G cast from your hand this turn', () => {
    it('Wrangler of the Damned: a 2/2 flying Spirit at your end step without a spell from your hand; a spell from exile doesn\'t count; one from hand stops it', () => {
      const game = table()
      game.put(1, 'Wrangler of the Damned', 'wrangler')
      shockFromExile(game)
      advance(game, 'postcombatMain')
      drain(game)
      expect(spirits(game)).toHaveLength(1)
      expect(game.view(spirits(game)[0]).keywords).toContain('Flying')
      const cast = table()
      cast.put(1, 'Wrangler of the Damned', 'wrangler')
      expect(cast.cast(1, 'Shock', 'shock', { targetSeatId: 2 }).ok).toBe(true)
      drain(cast)
      advance(cast, 'postcombatMain')
      drain(cast)
      expect(spirits(cast)).toHaveLength(0)
    })
    it('Jem Lightfoote: draws at your end step without a spell from your hand; an opponent\'s spell from hand doesn\'t matter', () => {
      const game = table()
      game.put(1, 'Jem Lightfoote, Sky Explorer', 'jem')
      game.state.prioritySeatId = 2
      expect(game.cast(2, 'Shock', 'their-shock', { targetSeatId: 1 }).ok).toBe(true)
      drain(game)
      const hand = game.seats[0].handCards.length
      advance(game, 'postcombatMain')
      drain(game)
      expect(game.seats[0].handCards.length).toBe(hand + 1)
      const cast = table()
      cast.put(1, 'Jem Lightfoote, Sky Explorer', 'jem')
      expect(cast.cast(1, 'Shock', 'shock', { targetSeatId: 2 }).ok).toBe(true)
      drain(cast)
      const castHand = cast.seats[0].handCards.length
      advance(cast, 'postcombatMain')
      drain(cast)
      expect(cast.seats[0].handCards.length).toBe(castHand)
    })
    it('Emergent Haunting becomes a 3/3 flying Spirit creature; once a creature it doesn\'t trigger; {2}{U}: surveil 1', () => {
      const game = table()
      const haunting = game.put(1, 'Emergent Haunting', 'haunting')
      advance(game, 'postcombatMain')
      drain(game)
      const view = game.view(haunting)
      expect(view.type_line ?? view.typeLine).toMatch(/Creature/)
      expect(view.power).toBe(3)
      expect(view.keywords).toContain('Flying')
      game.state.turnNumber += 1
      advance(game, 'postcombatMain')
      expect(game.state.stack).toHaveLength(0)
      const surveil = table()
      surveil.put(1, 'Emergent Haunting', 'haunting')
      const result = surveil.activate('haunting')
      expect(result.ok, result.error).toBe(true)
      surveil.resolve()
      // Surveil 1: the top card is looked at (the library choice of surveil).
      expect(surveil.seats[0].pendingInspection).toBeTruthy()
    })
  })
})

describe("r1h-life-lost-last-turn", () => {
  const drain = __imp_drain_1
  // R1H: "if you (an opponent) lost life last turn", at the beginning of each upkeep.
  let cards: Map<string, any>
  const NAMES = ['First Response', 'Feast on the Fallen', 'Shock', 'Grizzly Bears', 'Island']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => makeTable(cards)
  const soldiers = (game: any) => game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Soldier')
  // Ends this turn and runs to the next turn's upkeep (the opponent's), its triggers on the stack.
  const nextUpkeep = (game: any) => {
    advance(game, 'postcombatMain')
    drain(game)
    runTo(game, 'upkeep')
    expect(game.state.step).toBe('upkeep')
    expect(game.state.activeSeatId).toBe(2)
  }

  describe('R1H life lost last turn', () => {
    it('First Response: a 1/1 Soldier at the next upkeep (the opponent\'s) after you lost life; none after only the opponent did', () => {
      const game = table()
      game.put(1, 'First Response', 'response')
      expect(game.cast(1, 'Shock', 'shock', { targetSeatId: 1 }).ok).toBe(true)
      drain(game)
      nextUpkeep(game)
      drain(game)
      expect(soldiers(game)).toHaveLength(1)
      const other = table()
      other.put(1, 'First Response', 'response')
      expect(other.cast(1, 'Shock', 'shock', { targetSeatId: 2 }).ok).toBe(true)
      drain(other)
      nextUpkeep(other)
      drain(other)
      expect(soldiers(other)).toHaveLength(0)
    })
    it('Feast on the Fallen: a +1/+1 counter on target creature you control at the next upkeep after an opponent lost life; none when only you did', () => {
      const game = table()
      game.put(1, 'Feast on the Fallen', 'feast')
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Grizzly Bears', 'their-bears')
      expect(game.cast(1, 'Shock', 'shock', { targetSeatId: 2 }).ok).toBe(true)
      drain(game)
      nextUpkeep(game)
      const options = (game.state.pendingKeywordChoice?.decision?.options ?? []).map((option: any) => option.id ?? option.value)
      expect(options).not.toContain('their-bears')
      drain(game, ['bears'])
      expect(bears.plusOneCounters).toBe(1)
      const other = table()
      other.put(1, 'Feast on the Fallen', 'feast')
      const calm = other.put(1, 'Grizzly Bears', 'bears')
      expect(other.cast(1, 'Shock', 'shock', { targetSeatId: 1 }).ok).toBe(true)
      drain(other)
      nextUpkeep(other)
      drain(other)
      expect(calm.plusOneCounters ?? 0).toBe(0)
    })
  })
})

describe("r1i-attacked-or-blocked", () => {
  const drain = __imp_drain_1
  // R1I: "if this creature (it) attacked or blocked this turn" (blockedThisTurn beside attackedThisTurn).
  let cards: Map<string, any>
  const NAMES = ['Inferno Hellion', 'Vizier of Deferment', 'Grizzly Bears', 'Hill Giant', 'Island']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => makeTable(cards)
  const inLibrary = (game: any, seatId: number, id: string) => game.seats[seatId - 1].mainDeck.some((card: any) => card.id === id)

  describe('R1I attacked or blocked this turn', () => {
    it('Inferno Hellion: shuffled into its owner\'s library at the end step after it attacked; it stays when it didn\'t', () => {
      const game = table()
      game.put(1, 'Inferno Hellion', 'hellion')
      attack(game, 'hellion')
      drain(game)
      runTo(game, 'end')
      drain(game)
      expect(game.onBattlefield(1, 'hellion')).toBeUndefined()
      expect(inLibrary(game, 1, 'hellion')).toBe(true)
      const idle = table()
      idle.put(1, 'Inferno Hellion', 'hellion')
      advance(idle, 'postcombatMain')
      drain(idle)
      expect(idle.onBattlefield(1, 'hellion')).toBeDefined()
    })
    it('Inferno Hellion: shuffled after it blocked (the opponent\'s turn)', () => {
      const game = table()
      game.put(1, 'Inferno Hellion', 'hellion')
      game.put(2, 'Grizzly Bears', 'bears')
      attackAs(game, 2, 'bears')
      runTo(game, 'declareBlockers')
      block(game, 'hellion', 'bears', 1)
      finishBlocks(game)
      drain(game)
      runTo(game, 'end')
      drain(game)
      expect(inLibrary(game, 1, 'hellion')).toBe(true)
    })
    it('Vizier of Deferment: may exile a creature that attacked this turn until the next end step; one that didn\'t isn\'t exiled', () => {
      const game = table()
      game.put(2, 'Grizzly Bears', 'bears')
      game.put(2, 'Hill Giant', 'giant')
      attackAs(game, 2, 'bears')
      drain(game)
      game.state.prioritySeatId = 1
      game.seats[0].manaCounters = { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 }
      const flash = game.cast(1, 'Vizier of Deferment', 'vizier')
      expect(flash.ok, flash.error).toBe(true)
      game.resolve()
      drain(game, ['bears', 'yes'])
      expect(game.onBattlefield(2, 'bears')).toBeUndefined()
      expect(game.ids(game.seats[1].exileCards)).toContain('bears')
      runTo(game, 'end')
      drain(game)
      expect(game.onBattlefield(2, 'bears')).toBeDefined()
      const other = table()
      other.put(2, 'Hill Giant', 'giant')
      other.put(2, 'Grizzly Bears', 'bears')
      attackAs(other, 2, 'bears')
      drain(other)
      other.state.prioritySeatId = 1
      other.seats[0].manaCounters = { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 }
      expect(other.cast(1, 'Vizier of Deferment', 'vizier').ok).toBe(true)
      other.resolve()
      drain(other, ['giant', 'yes'])
      expect(other.onBattlefield(2, 'giant')).toBeDefined()
    })
  })
})

describe("r1j-completed-a-dungeon", () => {
  const drain = __imp_drain_1
  // R1J: "if you've completed a dungeon" (completedDungeon).
  let cards: Map<string, any>
  const NAMES = ['Caves of Chaos Adventurer', 'Island']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => makeTable(cards)

  describe('R1J completed a dungeon', () => {
    it('Caves of Chaos Adventurer: entering, you take the initiative', () => {
      const game = table()
      expect(game.cast(1, 'Caves of Chaos Adventurer', 'caves').ok).toBe(true)
      game.resolve()
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      // Taking the initiative ventures into the Undercity (its first room's search is now pending).
      expect(game.state.initiativeSeatId).toBe(1)
    })
    it('Caves of Chaos Adventurer: attacking, the top card is playable this turn, free once you completed a dungeon', () => {
      const game = table()
      game.put(1, 'Caves of Chaos Adventurer', 'caves')
      attack(game, 'caves')
      drain(game)
      const exiled = game.seats[0].exileCards[0]
      expect(exiled.landImpulsePermission?.controllerSeatId).toBe(1)
      expect(exiled.landImpulsePermission?.free).not.toBe(true)
      const done = table()
      done.put(1, 'Caves of Chaos Adventurer', 'caves')
      done.state.completedDungeonSeatIds = [1]
      attack(done, 'caves')
      drain(done)
      expect(done.seats[0].exileCards[0].landImpulsePermission?.free).toBe(true)
      // An opponent's completed dungeon isn't yours.
      const theirs = table()
      theirs.put(1, 'Caves of Chaos Adventurer', 'caves')
      theirs.state.completedDungeonSeatIds = [2]
      attack(theirs, 'caves')
      drain(theirs)
      expect(theirs.seats[0].exileCards[0].landImpulsePermission?.free).not.toBe(true)
    })
  })
})

describe("r45-class-levels", () => {
  const NAMES = ['Wizard Class', 'Doubling Season', "Tezzeret's Gambit", 'Grizzly Bears', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const T = () => familyTable(cards) as any
  const level = (g: any, id = 'w') => getClassLevel(g.find(id))

  describe('R45: a Class level is a designation, not a counter (716.2)', () => {
    it('enters at level 1 without a counter, also with Doubling Season, and each level is gained in order', () => {
      const g = T(); g.put(1, 'Doubling Season', 'd'); for (let i = 0; i < 4; i += 1) g.put(1, 'Island', `i${i}`, 'mainDeck'); g.run('Wizard Class')
      const id = 'Wizard Class-spell'; expect(level(g, id)).toBe(1); expect(getPermanentCounterTypes(g.find(id))).toEqual([])
      expect(g.activate(id, { index: 1 }).ok).toBe(false)
      const hand = g.seats[0].handCards.length; g.act(id, { index: 0 })
      expect(level(g, id)).toBe(2); expect(g.seats[0].handCards.length - hand).toBe(2); expect(g.activate(id, { index: 0 }).ok).toBe(false)
      g.act(id, { index: 1 }); expect(level(g, id)).toBe(3)
    })
    it('proliferate does not offer it and does not raise it', () => {
      const g = T(); setClassLevel(g.put(1, 'Wizard Class', 'w'), 2); g.put(1, 'Grizzly Bears', 'b').plusOneCounters = 1
      for (let i = 0; i < 4; i += 1) g.put(1, 'Island', `i${i}`, 'mainDeck')
      g.run("Tezzeret's Gambit", {}, {}, [['b']]); expect(g.find('b').plusOneCounters).toBe(2); expect(level(g)).toBe(2)
    })
    it('a copy of a level 3 Class, and a Class that left and came back, are level 1', () => {
      const g = T(); const w = g.put(1, 'Wizard Class', 'w'); setClassLevel(w, 3)
      expect(getClassLevelLabel(w)).toBe('Level 3')
      const copy = { ...w, id: 'copy' }; expect(getClassLevel(copy)).toBe(1); expect(getClassLevelLabel(copy)).toBe('Level 1')
      const back = { ...w, battlefieldExits: (w.battlefieldExits ?? 0) + 1 }; expect(getClassLevel(back)).toBe(1); expect(getClassLevelLabel(back)).toBe('Level 1')
    })
  })
})

describe("r45-keyword-copy-doublers", () => {
  const NAMES = ['Angel of Sanctions', 'Adorned Pouncer', 'Impulsive Pilferer', 'Doubling Season', 'Peregrin Took', 'Island', 'Herald of the Host',
    'Hill Giant']
  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
    // The map leaves the keyword costs out (RULES.md section 4).
    for (const [name, keyword, mana] of [['Angel of Sanctions', 'Embalm', { generic: 5, white: 1 }], ['Adorned Pouncer', 'Eternalize', { generic: 3, white: 2 }],
      ['Impulsive Pilferer', 'Encore', { generic: 3, red: 1 }]] as const) cards.set(name, { ...cards.get(name), keywordCosts: { [keyword]: { mana } } })
  })
  const T = (seats = 2) => { const g = familyTable(cards) as any; for (let id = 3; id <= seats; id += 1) addSeat(g, cards, id); return g }
  const named = (g: any, name: string) => g.tokens(1, name)
  const keyword = (g: any, id: string, ability: string) => {
    g.mana(); const done: any = activateKeywordAbility(g.seats, g.state, 1, id, ability); expect(done.ok, done.error).toBe(true); g.trigger(done.events ?? []); g.resolve()
  }

  describe('R45: replacements of token creation apply to keyword copies', () => {
    it('eternalize: Doubling Season makes two, Peregrin Took adds a Food', () => {
      const plain = T(); plain.put(1, 'Adorned Pouncer', 'p', 'graveyardCards'); keyword(plain, 'p', 'eternalize'); expect(named(plain, 'Adorned Pouncer')).toHaveLength(1)
      const g = T(); g.put(1, 'Doubling Season', 'd'); g.put(1, 'Adorned Pouncer', 'p', 'graveyardCards'); keyword(g, 'p', 'eternalize')
      expect(named(g, 'Adorned Pouncer').map((card: any) => [card.power, card.type_line.includes('Zombie')])).toEqual([['4', true], ['4', true]])
      const h = T(); h.put(1, 'Peregrin Took', 't'); h.put(1, 'Adorned Pouncer', 'p', 'graveyardCards'); keyword(h, 'p', 'eternalize')
      expect(named(h, 'Adorned Pouncer')).toHaveLength(1); expect(named(h, 'Food')).toHaveLength(1)
    })
    it("an opponent's Doubling Season does nothing", () => {
      const g = T(); g.put(2, 'Doubling Season', 'd'); g.put(1, 'Adorned Pouncer', 'p', 'graveyardCards'); keyword(g, 'p', 'eternalize')
      expect(named(g, 'Adorned Pouncer')).toHaveLength(1)
    })
    it('embalm: two tokens', () => {
      const g = T(); g.put(1, 'Doubling Season', 'd'); g.put(1, 'Angel of Sanctions', 'a', 'graveyardCards'); keyword(g, 'a', 'embalm')
      expect(named(g, 'Angel of Sanctions')).toHaveLength(2)
    })
    it('encore with two opponents: two tokens for each, one Food for all of them', () => {
      const g = T(3); g.put(1, 'Doubling Season', 'd'); g.put(1, 'Impulsive Pilferer', 'i', 'graveyardCards'); keyword(g, 'i', 'encore')
      expect(named(g, 'Impulsive Pilferer').map((card: any) => card.mustAttackSeatId).sort()).toEqual([2, 2, 3, 3])
      const h = T(3); h.put(1, 'Peregrin Took', 't'); h.put(1, 'Impulsive Pilferer', 'i', 'graveyardCards'); keyword(h, 'i', 'encore')
      expect(named(h, 'Impulsive Pilferer')).toHaveLength(2); expect(named(h, 'Food')).toHaveLength(1)
    })
    it('myriad with two opponents: two tokens attack the other one', () => {
      const g = T(3); g.put(1, 'Doubling Season', 'd'); g.put(1, 'Herald of the Host', 'b'); g.attack('b'); g.pass(3); g.drain(['yes'])
      const copies = named(g, 'Herald of the Host').map((card: any) => card.id); expect(copies).toHaveLength(2)
      expect(g.state.attackers.filter((attack: any) => copies.includes(attack.cardId)).map((attack: any) => attack.defenderSeatId)).toEqual([3, 3])
    })
  })
})

describe("r45-public-reveals", () => {
  const NAMES = ['Allure of the Unknown', 'Grizzly Bears', 'Hill Giant', 'Shock', 'Island', 'Forest', 'Murder']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('R45: revealed cards are known as they are revealed, not when the effect has finished', () => {
    it('Allure of the Unknown: the six cards are noted before its controller chooses', () => {
      const g = familyTable(cards) as any
      const six = ['Island', 'Grizzly Bears', 'Hill Giant', 'Shock', 'Forest', 'Murder']
      g.seats[0].mainDeck = []; six.forEach((name, index) => g.put(1, name, `c${index}`, 'mainDeck'))
      const cast = g.cast('Allure of the Unknown'); g.trigger(cast.events ?? []); g.resolve()
      expect(g.state.pendingKeywordChoice).toBeTruthy()
      expect(takePublicReveals(g.state)).toEqual([{ seatId: 1, cardNames: [...six].reverse() }])
      expect(takePublicReveals(g.state)).toEqual([]); expect(JSON.stringify(g.state)).not.toContain('cardNames')
      // The next steps of the same effect do not note them again.
      g.answer(2, { values: [g.offered()[0]] }); expect(takePublicReveals(g.state)).toEqual([])
    })
    it('a drawn card is not noted', () => {
      const g = familyTable(cards) as any; g.put(1, 'Island', 'i', 'mainDeck'); g.step('untap'); g.drain()
      expect(takePublicReveals(g.state)).toEqual([])
    })
  })
})

describe("r45-target-group-activations", () => {
  const BOARD = ['Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Sol Ring', 'Glorious Anthem', 'Island', 'Forest']
  // [name, ability index, zone]
  const ABILITIES: [string, number, 'battlefieldCards' | 'graveyardCards'][] = [['Combine Guildmage', 1, 'battlefieldCards'], ['Crop Sigil', 0, 'battlefieldCards'],
    ['Denethor, Stone Seer', 0, 'battlefieldCards'], ['Djinn of Infinite Deceits', 0, 'battlefieldCards'], ['Leech Bonder', 0, 'battlefieldCards'],
    ['Nullmage Advocate', 0, 'battlefieldCards'], ["Planeswalker's Favor", 0, 'battlefieldCards'], ["Planeswalker's Scorn", 0, 'battlefieldCards'],
    ['Restoration Specialist', 0, 'battlefieldCards'], ['Shapesharer', 0, 'battlefieldCards'], ['Shieldmage Advocate', 0, 'battlefieldCards'],
    ['Shuri, Wakandan Inventor', 0, 'battlefieldCards'], ['Soul of Shandalar', 0, 'battlefieldCards'], ['Soul of Shandalar', 1, 'graveyardCards'],
    ['Spurnmage Advocate', 0, 'battlefieldCards'], ['Stiltzkin, Moogle Merchant', 0, 'battlefieldCards'], ['Survey Mechan', 0, 'battlefieldCards']]
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap([...new Set([...BOARD, ...ABILITIES.map(([name]) => name)])]) })

  function table() {
    const g = familyTable(cards) as any
    for (const seat of [1, 2]) for (const name of BOARD) {
      g.put(seat, name, `${name}-${seat}`)
      g.put(seat, name, `${name}-g${seat}`, 'graveyardCards')
    }
    return g
  }
  // The client's activation: `answers` are typed into the prompts, in order; without one the first targets are chosen.
  function clientActivate(g: any, cardId: string, index: number, answers: (string | null)[] = [], positional: unknown[] = []) {
    const asked: any[] = []
    const targetGroups: any[] = []
    for (let guard = 0; guard < 8; guard += 1) {
      g.mana()
      g.state.prioritySeatId = 1
      const response = activateLandAbility(g.seats, g.state, 1, cardId, index, ...Array.from({ length: 25 }, (_, at) => positional[at]), targetGroups, true) as any
      if (!response.targetGroupChoice) return { response, asked }
      expect(g.state.stack).toHaveLength(0)
      asked.push(response.targetGroupChoice)
      const value = chooseTargetGroup(response.targetGroupChoice, 'the ability', (seatId) => `Player ${seatId}`, () => answers.length > 0 ? answers.shift()!
        : Array.from({ length: Math.max(1, response.targetGroupChoice.min) }, (_, at) => at + 1).join(','))
      if (value === 'cancelled' || value === 'invalid') return { response: { ok: false, error: value }, asked }
      targetGroups.push(value)
    }
    throw new Error('The activation never finished.')
  }

  describe('R45L: target groups of activated abilities, chosen in the client', () => {
    it.each(ABILITIES)('%s (ability %i) can be activated', (name, index, zone) => {
      const g = table()
      const card = g.put(1, name, 'source', zone)
      if (name === 'Leech Bonder') card.rotation = 90
      if (name.startsWith('Shuri')) g.put(1, 'Sol Ring', 'second ring')
      if (name === 'Spurnmage Advocate') Object.assign(g.state, { activeSeatId: 2, step: 'declareBlockers', attackers: [{ cardId: 'Hill Giant-2', defenderSeatId: 1 }] })
      const definition = getCardActivatedAbilityDefinition(card, g.seats, { turnState: g.state }) as any
      expect(abilityHasTargetGroups(definition.activatedAbilities[index])).toBe(true)
      const { response, asked } = clientActivate(g, 'source', index)
      expect(response.ok, response.error).toBe(true)
      expect(asked.length).toBeGreaterThan(0)
      expect(g.state.stack).toHaveLength(1)
    })
    it('a later group only offers what the earlier choice allows (Nullmage Advocate)', () => {
      const g = table(); g.put(1, 'Nullmage Advocate', 'n')
      const { response, asked } = clientActivate(g, 'n', 0, ['1,2', '1'])
      expect(response.ok, response.error).toBe(true)
      expect(asked[0]).toMatchObject({ listKey: 'cardIds', min: 2, max: 2, total: 2 })
      expect(asked[0].candidates.every((entry: any) => entry.seatId === 2)).toBe(true)
      expect(asked[1].candidates.map((entry: any) => entry.name).sort()).toEqual(['Glorious Anthem', 'Glorious Anthem', 'Sol Ring', 'Sol Ring'])
      g.drain(); expect(g.seats[1].handCards).toHaveLength(2)
    })
    it('cancelled: nothing is paid and nothing is on the stack', () => {
      const g = table(); const card = g.put(1, 'Nullmage Advocate', 'n')
      expect(clientActivate(g, 'n', 0, ['1,2', null]).response.error).toBe('cancelled')
      expect([card.rotation ?? 0, g.state.stack.length]).toEqual([0, 0])
    })
    it('too few legal targets are reported', () => {
      const g = familyTable(cards) as any; g.put(1, 'Nullmage Advocate', 'n')
      expect(clientActivate(g, 'n', 0).response.error).toBe('There are not enough legal targets for this ability.')
    })
  })
})

describe("r45-target-group-casts", () => {
  const castSpell = __imp_castSpell_2
  const BOARD = ['Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Sol Ring', 'Glorious Anthem', 'Island', 'Forest', 'Wall of Wood', 'Ornithopter']
  const GRAVEYARD = [...BOARD, 'Shock', 'Think Twice', 'Divination']
  const SPELLS = ["Barrin's Spite", 'Betrayal at the Vault', 'Bioshift', 'Breaking of the Fellowship', 'Cannibalize', 'Cathartic Parting', 'Display of Power',
    'Domineering Will', "Donatello's Science Lesson", "Drafna's Restoration", 'Dwell on the Past', 'Fiery Annihilation', "Gaea's Blessing", 'Incriminate',
    "Katara's Reversal", 'Krosan Reclamation', "Memory's Journey", 'Modify Memory', 'Mutiny', "Nissa's Judgment", 'Pull Through the Weft', 'Rise from the Wreck',
    'Rite of Renewal', "Rivals' Duel", 'Seismic Shift', 'Spinning Wheel Kick', 'Stream of Consciousness', 'Terrific Team-Up', 'The Fall of Kroog', 'Unfinished Business']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap([...SPELLS, ...GRAVEYARD, 'Quandrix Command']) })

  // The client's cast: `answers` are typed into the prompts, in order.
  function clientCast(g: any, cardId: string, answers: (string | null)[], extra: any = {}) {
    const asked: { text: string; choice: any }[] = []
    let targets: any = {}; let options: any = extra
    for (let guard = 0; guard < 8; guard += 1) {
      const payload = { cardId, ...targets, ...options, askTargetGroups: true }
      g.state.prioritySeatId = 1
      const card = findCastCard(g.seats, g.state, g.seats[0], 'hand', cardId)
      const response: any = castSpell(g.seats, g.state, 1, cardId, getCardSpellDefinition(card), clientCastTargets(payload), getBattlefieldTriggeredAbilities,
        { ...clientCastOptions(payload), sourceZone: 'hand' } as any)
      if (!response.targetGroupChoice) return { response, asked, sent: { ...targets, ...options } }
      const value: any = chooseTargetGroup(response.targetGroupChoice, g.nameOf ?? 'the spell', (seatId) => `Player ${seatId}`, (text) => {
        asked.push({ text, choice: response.targetGroupChoice })
        return answers.length > 0 ? answers.shift()! : Array.from({ length: Math.max(1, response.targetGroupChoice.min) }, (_, index) => index + 1).join(',')
      })
      if (value === 'cancelled' || value === 'invalid') return { response: { ok: false, error: value } as any, asked, sent: targets }
      ;[targets, options] = addTargetGroup(targets, options, response.targetGroupChoice, value)
    }
    throw new Error('The cast never finished.')
  }
  function table(...names: string[]) {
    const g = b24Table(cards) as any
    for (const seat of [1, 2]) {
      for (const name of BOARD) g.put(seat, name, `${name}-${seat}`)
      for (const name of GRAVEYARD) g.put(seat, name, `${name}-g${seat}`, 'graveyardCards')
    }
    for (const name of names) g.put(1, name, name, 'handCards')
    return g
  }

  describe('R45: target groups from the client', () => {
    it.each(SPELLS)('%s can be cast', (name) => {
      const g = table(name)
      const summary: any = getCardSpellSummary(g.seats[0].handCards.find((card: any) => card.id === name), g.seats, g.state, 1)
      expect([summary.targetGroups, summary.targetKind, summary.pairedTargetRequirements, summary.targetCount]).toEqual([true, undefined, undefined, undefined])
      const { response } = clientCast(g, name, [], name === 'Bioshift' ? { hybridManaPayments: ['green'] } : {})
      expect(response.ok, response.error).toBe(true)
      expect(g.state.stack).toHaveLength(1)
    })
    it('a later group lists what the earlier choice allows', () => {
      const g = table("Gaea's Blessing")
      const { response, asked } = clientCast(g, "Gaea's Blessing", ['2', '1,2'])
      expect(response.ok, response.error).toBe(true)
      expect(asked[0].choice.candidates.map((entry: any) => entry.value)).toEqual([{ seatId: 1 }, { seatId: 2 }])
      expect(asked[0].text).toContain('1. Player 1'); expect(asked[0].text).toContain('(choice 1 of 2)')
      expect(new Set(asked[1].choice.candidates.map((entry: any) => entry.seatId))).toEqual(new Set([2]))
      const graveyard = g.seats[1].graveyardCards.length; g.drain()
      expect(g.seats[1].graveyardCards.length).toBe(graveyard - 2)
    })
    it('nothing happens until every group is chosen, and cancelling leaves the spell in hand', () => {
      const g = table('Mutiny'); const before = JSON.stringify([g.seats, g.state.stack])
      const { response } = clientCast(g, 'Mutiny', ['1', null])
      expect(response).toEqual({ ok: false, error: 'cancelled' })
      expect(JSON.stringify([g.seats, g.state.stack])).toBe(before)
    })
    it('a choice the server did not offer is refused', () => {
      const g = table('Mutiny'); g.state.prioritySeatId = 1
      const card = g.seats[0].handCards.find((entry: any) => entry.id === 'Mutiny')
      const response: any = castSpell(g.seats, g.state, 1, 'Mutiny', getCardSpellDefinition(card), { targetGroups: [{ cardId: 'Hill Giant-1' }] } as any,
        getBattlefieldTriggeredAbilities, { sourceZone: 'hand', askTargetGroups: true } as any)
      expect([response.ok, response.targetGroupChoice]).toEqual([false, undefined])
    })
    it('an optional target may be declined', () => {
      const g = table("Nissa's Judgment"); const { response, sent } = clientCast(g, "Nissa's Judgment", ['1', '0'])
      expect(response.ok, response.error).toBe(true); expect((sent as any).targetGroups[1]).toBeNull()
    })
    it('a spell without legal targets is refused with a reason', () => {
      const g = b24Table(cards) as any; g.put(1, 'Mutiny', 'Mutiny', 'handCards')
      expect(clientCast(g, 'Mutiny', []).response.error).toBe('There are not enough legal targets for this spell.')
    })
    it('a face-down permanent is not named', () => {
      const g = table('Mutiny'); g.seats[1].battlefieldCards.find((card: any) => card.id === 'Hill Giant-2').isMorphedFaceDown = true
      const { asked } = clientCast(g, 'Mutiny', [])
      expect(asked[0].choice.candidates.map((entry: any) => entry.name)).toContain('Face-down card'); expect(asked[0].text).not.toContain('Hill Giant')
    })
    it('a mode with target groups asks for them beside the other mode\'s target', () => {
      const g = table('Quandrix Command')
      const summary: any = getCardSpellSummary(g.seats[0].handCards[0], g.seats, g.state, 1)
      const grouped = summary.modes.findIndex((mode: any) => mode.targetGroups === true)
      expect(summary.modes[grouped].targetKind).toBeUndefined()
      const other = summary.modes.findIndex((mode: any) => /counters? on target creature/i.test(mode.label))
      const { response, asked } = clientCast(g, 'Quandrix Command', ['2', '1'], { modeIndexes: [other, grouped].sort(), modeTargets: { [other]: { targetCardId: 'Grizzly Bears-1' } } })
      expect(response.ok, response.error).toBe(true); expect(asked).toHaveLength(2)
    })
  })
})

describe("r46-lead-amass", () => {
  // Round 46, lead: "If it isn't a [subtype], it becomes a [subtype] in addition to its other types" (701.47a) holds for every amass,
  // not only for the cards that asked for it.
  const amass = (name: string) => {
    const { seats, turnState } = runScenario(engine, SCENARIOS.find((scenario: any) => scenario[0] === name)) as any
    return { seats, turnState, typeLine: (id: string) => engine.deriveCardCharacteristics(
      seats[0].battlefieldCards.find((card: any) => card.id === id), turnState.continuousEffects ?? [], seats, turnState).typeLine }
  }

  describe('amass on an existing Army', () => {
    it('makes a Zombie Army an Orc too, without end', () => {
      const { turnState, typeLine } = amass('amass two armies')
      expect(typeLine('army2')).toMatch(/Zombie/)
      expect(typeLine('army2')).toMatch(/Orc/)
      expect(turnState.continuousEffects[0].duration).toBe('permanent')
    })

    it('adds nothing to an Army that already has the subtype', () => {
      expect(amass('amass one army').turnState.continuousEffects ?? []).toEqual([])
    })
  })
})

describe("r46-lead-leave-once", () => {
  // Round 46, lead (found by B28): a permanent bound twice, because two choices named it, leaves the battlefield once. It used to be
  // put into the graveyard twice, in place of another card.
  const creature = (id: string) => ({ id, name: id, type_line: 'Creature — Bear', power: '2', toughness: '2', ownerSeatId: 1, colors: ['G'], keywords: [], oracle_text: '', cmc: 2 })
  const twice = { do: 'chooseObjects', chooser: 'you', all: true, append: true, prompt: 'x', bind: 'chosen', from: { types: ['Creature'], controller: 'you' } }
  const run = (step: any) => runScenario(engine, ['leave once', { type: 'effectProgram', program: [twice, twice, step] },
    (table: any) => { table.seats[0].battlefieldCards = [creature('one'), creature('two'), creature('three')] }, null] as any) as any
  const ids = (list: any[]) => (list ?? []).map((card) => card.id).filter((id) => ['one', 'two', 'three'].includes(id)).sort()

  describe('a permanent bound twice', () => {
    it.each([
      [{ op: 'destroy', objects: { binding: 'chosen' } }, 'graveyardCards'],
      [{ op: 'sacrifice', objects: { binding: 'chosen' } }, 'graveyardCards'],
      [{ op: 'move', to: 'exile', objects: { binding: 'chosen' } }, 'exileCards'],
      [{ op: 'move', to: 'hand', objects: { binding: 'chosen' } }, 'handCards'],
    ])('%j moves each once', (step, zone) => {
      const { seats } = run(step)
      expect(ids(seats[0][zone as string])).toEqual(['one', 'three', 'two'])
      expect(ids(seats[0].battlefieldCards)).toEqual([])
    })
  })
})

describe("rw1-review-23000-fixes", () => {
  const table = makeTable
  // RW1: defects found by the 23,000 review, each played through the rules engine.
  const NAMES = ['Public Execution', 'Darksteel Myr', 'Grizzly Bears', 'Hill Giant', 'Academy Rector', 'Pacifism',
    'Gitaxian Anatomist', 'Rotisserie Elemental', 'Thalakos Deceiver', 'Goblin Grenadiers', 'Fresh Meat', 'Urborg Justice',
    'Lasting Tarfire', 'Battlegrowth', 'Strategic Intervention', "Captain America's Shield", 'Island', 'Forest', 'Plains', 'Swamp', 'Mountain']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  function drain(game: any, answers: string[] = []) {
    const queue = [...answers]
    for (let guard = 0; guard < 40 && (game.state.stack.length || game.state.pendingKeywordChoice || game.seats.some((seat: any) => seat.pendingLandcycling)); guard += 1) {
      const searching = game.seats.find((seat: any) => seat.pendingLandcycling)
      if (searching && !game.state.pendingKeywordChoice) {
        expect(resolveLandcycling(searching, searching.pendingLandcycling.candidateCardIds[0], undefined, false, game.state, game.seats).ok).toBe(true)
        continue
      }
      const choice = game.state.pendingKeywordChoice
      if (!choice) { game.resolve(); continue }
      const options = choice.decision?.options ?? choice.options ?? []
      game.answer(choice.chooserSeatId, { value: queue.shift() ?? options[0]?.value ?? options[0]?.id ?? 'yes' })
    }
  }
  const kill = (game: any, id: string) => {
    const events: any[] = []
    destroyCreatureForRules(game.seats, game.state, findBattlefieldCard(game.seats, id), {}, events)
    game.trigger(events)
  }
  // Move a card to exile, as if removed in response.
  const remove = (game: any, seatId: number, zone: string, id: string) => {
    const seat = game.seats[seatId - 1]
    const [card] = seat[zone].splice(seat[zone].findIndex((entry: any) => entry.id === id), 1)
    seat.exileCards.push(card)
  }
  // Give the permanent to the other seat (its owner stays).
  const steal = (game: any, from: number, to: number, id: string) => {
    const seat = game.seats[from - 1]
    const [card] = seat.battlefieldCards.splice(seat.battlefieldCards.findIndex((entry: any) => entry.id === id), 1)
    game.seats[to - 1].battlefieldCards.push(card)
  }
  const tokens = (game: any, seatId: number) => game.seats[seatId - 1].battlefieldCards.filter((card: any) => card.isToken)

  describe('RW1: the 23,000 review', () => {
    it('Public Execution leaves the surviving target out of "each other creature"', () => {
      const game = table(cards)
      const myr = game.put(2, 'Darksteel Myr', 'myr')
      myr.power = '3'
      const giant = game.put(2, 'Hill Giant', 'giant')
      expect(game.cast(1, 'Public Execution', 'execution', { targetCardId: 'myr' }).ok).toBe(true)
      drain(game)
      expect(game.onBattlefield(2, 'myr')).toBeTruthy()
      expect(game.view(myr).power).toBe(3)
      expect(game.view(giant).power).toBe(1)
    })

    it('Academy Rector searches only if it was exiled', () => {
      for (const removed of [true, false]) {
        const game = table(cards)
        game.put(1, 'Academy Rector', 'rector')
        game.put(1, 'Strategic Intervention', 'found', 'mainDeck')
        kill(game, 'rector')
        if (removed) remove(game, 1, 'graveyardCards', 'rector')
        drain(game)
        expect(game.ids(game.seats[0].exileCards)).toContain('rector')
        expect(Boolean(game.onBattlefield(1, 'found'))).toBe(!removed)
      }
    })

    it('Gitaxian Anatomist proliferates only if it was tapped', () => {
      for (const tapped of [true, false]) {
        const game = table(cards)
        const anatomist = game.put(1, 'Gitaxian Anatomist', 'anatomist')
        const bears = game.put(1, 'Grizzly Bears', 'bears') as any
        bears.plusOneCounters = 1
        anatomist.rotation = tapped ? 90 : 0
        game.trigger([{ type: 'permanent-entered', cardId: 'anatomist', seatId: 1 }])
        for (let guard = 0; guard < 20 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
          const choice = game.state.pendingKeywordChoice
          if (!choice) game.resolve()
          else if (/choose any number/i.test(JSON.stringify(choice))) game.answer(1, { values: ['bears'] })
          else game.answer(1, { value: 'yes' })
        }
        expect(bears.plusOneCounters).toBe(tapped ? 1 : 2)
      }
    })

    it('Rotisserie Elemental, Thalakos Deceiver and Goblin Grenadiers do nothing when they are gone', () => {
      const elemental = table(cards)
      elemental.put(1, 'Rotisserie Elemental', 'elemental')
      elemental.trigger([{ type: 'damage-dealt', sourceCardId: 'elemental', sourceSeatId: 1, targetSeatId: 2, amount: 1, combatDamage: true }])
      expect(elemental.state.stack).toHaveLength(1)
      remove(elemental, 1, 'battlefieldCards', 'elemental')
      drain(elemental)
      expect(elemental.seats[0].exileCards).toHaveLength(1)
      const deceiver = table(cards)
      deceiver.put(1, 'Thalakos Deceiver', 'deceiver')
      deceiver.put(2, 'Hill Giant', 'giant')
      deceiver.trigger([{ type: 'attacker-unblocked', cardId: 'deceiver', seatId: 1, defenderSeatId: 2 }])
      while (deceiver.state.pendingKeywordChoice) deceiver.answer(1, { value: 'giant' })
      expect(deceiver.state.stack).toHaveLength(1)
      remove(deceiver, 1, 'battlefieldCards', 'deceiver')
      drain(deceiver)
      expect(deceiver.onBattlefield(2, 'giant')).toBeTruthy()
      const grenadiers = table(cards)
      grenadiers.put(1, 'Goblin Grenadiers', 'grenadiers')
      grenadiers.put(2, 'Hill Giant', 'giant')
      grenadiers.put(2, 'Island', 'island')
      grenadiers.trigger([{ type: 'attacker-unblocked', cardId: 'grenadiers', seatId: 1, defenderSeatId: 2 }])
      for (const value of ['giant', 'island']) if (grenadiers.state.pendingKeywordChoice) grenadiers.answer(1, { value })
      expect(grenadiers.state.stack).toHaveLength(1)
      remove(grenadiers, 1, 'battlefieldCards', 'grenadiers')
      drain(grenadiers)
      expect(grenadiers.onBattlefield(2, 'giant')).toBeTruthy()
      expect(grenadiers.onBattlefield(2, 'island')).toBeTruthy()
    })

    it('Fresh Meat and Urborg Justice count creatures put into your graveyard, not those you controlled', () => {
      const game = table(cards)
      game.put(1, 'Grizzly Bears', 'lent')
      game.put(2, 'Hill Giant', 'borrowed')
      game.put(2, 'Hill Giant', 'borrowed-2')
      game.put(1, 'Hill Giant', 'own')
      steal(game, 1, 2, 'lent')
      steal(game, 2, 1, 'borrowed')
      steal(game, 2, 1, 'borrowed-2')
      for (const id of ['lent', 'borrowed', 'borrowed-2', 'own']) kill(game, id)
      // Yours: the lent creature and your own; not the two borrowed ones.
      expect(game.cast(1, 'Fresh Meat', 'meat').ok).toBe(true)
      drain(game)
      expect(tokens(game, 1)).toHaveLength(2)
      for (const id of ['a', 'b', 'c']) game.put(2, 'Grizzly Bears', id)
      expect(game.cast(1, 'Urborg Justice', 'justice', { targetSeatId: 2 }).ok).toBe(true)
      for (let guard = 0; guard < 10 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
        if (game.state.pendingKeywordChoice) game.answer(2, { values: ['a', 'b'] })
        else game.resolve()
      }
      expect(game.ids(game.seats[1].battlefieldCards)).toEqual(['c'])
    })

    it('Lasting Tarfire counts the counters you put, on any creature', () => {
      for (const putter of [1, 2]) {
        const game = table(cards)
        game.put(1, 'Lasting Tarfire', 'tarfire')
        // Each player puts a counter on the other's creature.
        game.put(putter === 1 ? 2 : 1, 'Grizzly Bears', 'bears')
        const spell = game.cast(putter, 'Battlegrowth', 'growth', { targetCardId: 'bears' })
        expect(spell.ok, spell.error).toBe(true)
        drain(game)
        game.trigger([{ type: 'turn-end-step-begins', seatId: 1 }])
        drain(game)
        expect(game.seats[1].lifeTotal).toBe(putter === 1 ? 18 : 20)
      }
    })

    it("Strategic Intervention and Captain America's Shield tap only the defending player's creatures", () => {
      for (const name of ['Strategic Intervention', "Captain America's Shield"]) {
        const game = table(cards)
        game.seats.push({ ...structuredClone(game.seats[1]), id: 3, resumeToken: 'seat-3' })
        const source = game.put(1, name, 'source') as any
        game.put(1, 'Grizzly Bears', 'bears')
        if (name !== 'Strategic Intervention') source.attachedToCardId = 'bears'
        const defending = game.put(2, 'Hill Giant', 'defending')
        const bystander = game.put(3, 'Hill Giant', 'bystander')
        game.trigger([{ type: 'creature-attacks', cardId: 'bears', seatId: 1, defenderSeatId: 2, targetSeatId: 2 },
          { type: 'creature-attacks-alone', cardId: 'bears', seatId: 1, defenderSeatId: 2 }])
        const offered = JSON.stringify(game.state.pendingKeywordChoice ?? {})
        expect(offered).toContain('defending')
        expect(offered).not.toContain('bystander')
        drain(game, ['defending'])
        expect([defending.rotation, bystander.rotation]).toEqual([90, 0])
      }
    })
  })
})

describe("rw2-review-23000-second-half", () => {
  const baseTable = makeTable
  // RW2: defects found by the second half of the 23,000 review, each played through the rules engine.
  const NAMES = ['Soul Search', 'Paradoxical Outcome', 'Whiplash Trap', 'Pitchstone Wall', 'Arena Rector', 'Vizkopa Guildmage', 'Jace Beleren',
    'Heartlash Cinder', 'Outrage Shaman', 'Altar of the Pantheon', 'Uglúk of the White Hand', 'Venom, Eddie Brock', 'Champion of Lambholt',
    "Tiana, Ship's Caretaker", 'Pacifism', 'Stormsurge Kraken', "W'Kabi, Shield of the Nation", 'Sol Ring', 'Ornithopter', 'Grizzly Bears', 'Hill Giant',
    'Goblin Piker', 'Llanowar Elves', 'Solemn Simulacrum', 'Forest', 'Island', 'Swamp', 'Mountain', 'Plains']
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
      for (let guard = 0; guard < 40 && (game.state.stack.length || game.state.pendingKeywordChoice || game.seats.some((seat: any) => seat.pendingLandcycling)); guard += 1) {
        const searching = game.seats.find((seat: any) => seat.pendingLandcycling)
        if (searching && !game.state.pendingKeywordChoice) {
          expect(resolveLandcycling(searching, searching.pendingLandcycling.candidateCardIds[0], undefined, false, game.state, game.seats).ok).toBe(true)
          continue
        }
        const choice = game.state.pendingKeywordChoice
        if (!choice) { game.resolve(); continue }
        const options = choice.decision?.options ?? choice.options ?? []
        const wanted = queue.shift()
        game.answer(choice.chooserSeatId, Array.isArray(wanted) ? { values: wanted } : { value: wanted ?? options[0]?.value ?? options[0]?.id ?? 'yes' })
      }
    }
    const kill = (id: string) => {
      const events: any[] = []
      destroyCreatureForRules(game.seats, game.state, findBattlefieldCard(game.seats, id), {}, events)
      game.trigger(events)
    }
    const remove = (seatId: number, zone: string, id: string) => {
      const seat = game.seats[seatId - 1]
      const [card] = seat[zone].splice(seat[zone].findIndex((entry: any) => entry.id === id), 1)
      seat.exileCards.push(card)
    }
    const give = (id: string, to: number) => {
      const from = game.seats.find((seat: any) => seat.battlefieldCards.some((card: any) => card.id === id))
      const [card] = from.battlefieldCards.splice(from.battlefieldCards.findIndex((entry: any) => entry.id === id), 1)
      game.seats[to - 1].battlefieldCards.push(card)
      refill()
    }
    const cast = (name: string, id: string, targets: any = {}, choices?: any) => { refill(); return game.cast(1, name, id, targets, choices) }
    refill()
    return { ...game, refill, drain, kill, remove, give, cast }
  }
  const tokens = (game: any) => game.seats[0].battlefieldCards.filter((card: any) => card.isToken)

  describe('RW2: the 23,000 review, second half', () => {
    it('Soul Search makes a Spirit only for a card that was exiled', () => {
      const game = table()
      game.put(2, 'Island', 'land', 'handCards')
      expect(game.cast('Soul Search', 'search', { targetSeatId: 2 }).ok).toBe(true)
      game.drain()
      expect(tokens(game)).toHaveLength(0)
      game.put(2, 'Sol Ring', 'ring', 'handCards')
      expect(game.cast('Soul Search', 'search-2', { targetSeatId: 2 }).ok).toBe(true)
      game.drain()
      expect(tokens(game)).toHaveLength(1)
    })

    it("Paradoxical Outcome draws only for cards returned to your own hand", () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'mine')
      game.put(2, 'Grizzly Bears', 'theirs')
      game.give('theirs', 1)
      const library = game.seats[0].mainDeck.length
      expect(game.cast('Paradoxical Outcome', 'outcome', { targetCardIds: ['mine', 'theirs'] }).ok).toBe(true)
      game.drain()
      expect(game.ids(game.seats[1].handCards)).toContain('theirs')
      expect(library - game.seats[0].mainDeck.length).toBe(1)
    })

    it('Whiplash Trap counts the creatures of one opponent', () => {
      for (const same of [true, false]) {
        const game = table()
        game.seats.push({ ...structuredClone(game.seats[1]), id: 3, resumeToken: 'seat-3' })
        game.put(2, 'Grizzly Bears', 'one')
        game.put(same ? 2 : 3, 'Hill Giant', 'two')
        game.trigger([{ type: 'permanent-entered', cardId: 'one', seatId: 2 }, { type: 'permanent-entered', cardId: 'two', seatId: same ? 2 : 3 }])
        expect(game.cast('Whiplash Trap', 'trap', { targetCardIds: ['one', 'two'] }, { costs: { alternative: 0 } }).ok).toBe(same)
      }
    })

    it('Pitchstone Wall and Arena Rector do nothing once they are gone', () => {
      const game = table()
      game.put(1, 'Pitchstone Wall', 'wall')
      game.put(1, 'Forest', 'discarded', 'graveyardCards')
      game.trigger([{ type: 'card-discarded', seatId: 1, cardId: 'discarded', cardName: 'Forest' }])
      expect(game.state.stack).toHaveLength(1)
      game.remove(1, 'battlefieldCards', 'wall')
      game.drain()
      expect(game.ids(game.seats[0].graveyardCards)).toContain('discarded')
      for (const removed of [true, false]) {
        const rector = table()
        rector.put(1, 'Arena Rector', 'rector')
        rector.put(1, 'Jace Beleren', 'jace', 'mainDeck')
        rector.kill('rector')
        if (removed) rector.remove(1, 'graveyardCards', 'rector')
        rector.drain()
        expect(Boolean(rector.onBattlefield(1, 'jace'))).toBe(!removed)
      }
    })

    it("Vizkopa Guildmage's life trigger goes on without it, for life gained only", () => {
      const game = table()
      game.put(1, 'Vizkopa Guildmage', 'guildmage')
      expect(game.activate('guildmage', { index: 1 }).ok).toBe(true)
      game.drain()
      game.remove(1, 'battlefieldCards', 'guildmage')
      game.trigger([{ type: 'life-changed', seatId: 1, delta: -2 }])
      expect(game.state.stack).toHaveLength(0)
      game.trigger([{ type: 'life-changed', seatId: 1, delta: 3 }])
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(17)
    })

    it('Chroma counts mana symbols, not devotion (Heartlash Cinder, Outrage Shaman)', () => {
      const game = table()
      game.put(1, 'Altar of the Pantheon', 'altar')
      const cinder = game.put(1, 'Heartlash Cinder', 'cinder')
      game.trigger([{ type: 'permanent-entered', cardId: 'cinder', seatId: 1 }])
      game.drain()
      expect(game.view(cinder).power).toBe(Number(cinder.power) + 1)
      game.put(1, 'Outrage Shaman', 'shaman')
      const giant = game.put(2, 'Hill Giant', 'giant') as any
      giant.toughness = '9'
      game.trigger([{ type: 'permanent-entered', cardId: 'shaman', seatId: 1 }])
      game.drain(['giant'])
      expect(giant.damageMarked).toBe(3)
    })

    it('reads a token that died (Uglúk of the White Hand, Venom, Eddie Brock)', () => {
      const game = table()
      const ugluk = game.put(1, 'Uglúk of the White Hand', 'ugluk') as any
      const token = game.put(1, 'Goblin Piker', 'goblin') as any
      token.isToken = true
      game.kill('goblin')
      game.drain()
      expect(ugluk.plusOneCounters).toBe(2)
      const venom = table()
      venom.put(1, 'Venom, Eddie Brock', 'venom')
      const villain = venom.put(2, 'Goblin Piker', 'villain') as any
      Object.assign(villain, { isToken: true, type_line: 'Token Creature — Villain' })
      const hand = venom.seats[0].handCards.length
      venom.kill('villain')
      venom.drain()
      expect(venom.seats[0].handCards.length).toBe(hand + 1)
    })

    it("Champion of Lambholt compares the blocker's power with its own, for your attackers only", () => {
      const game = table()
      game.seats.push({ ...structuredClone(game.seats[1]), id: 3, resumeToken: 'seat-3' })
      const champion = game.put(1, 'Champion of Lambholt', 'champion') as any
      champion.plusOneCounters = 3
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Hill Giant', 'giant')
      game.put(3, 'Grizzly Bears', 'others')
      game.refill()
      game.state.step = 'declareBlockers'
      game.state.attackers = [{ cardId: 'bears', defenderSeatId: 2 }, { cardId: 'others', defenderSeatId: 2 }]
      // Power 3 is less than Champion's 4, though not less than the attacker's 2.
      expect((declareBlocker(game.seats, game.state, 2, 'giant', 'bears') as any).ok).toBe(false)
      champion.plusOneCounters = 1
      game.refill()
      expect((declareBlocker(game.seats, game.state, 2, 'giant', 'bears') as any).ok).toBe(true)
      champion.plusOneCounters = 3
      game.state.blockers = []
      game.refill()
      // Another player's attacker isn't protected.
      const other: any = declareBlocker(game.seats, game.state, 2, 'giant', 'others')
      expect(other.ok, other.error).toBe(true)
    })

    it('an Aura that falls off is put into a graveyard from the battlefield (Tiana, Ship\'s Caretaker)', () => {
      const game = table()
      game.put(1, 'Tiana, Ship\'s Caretaker', 'tiana')
      const aura = game.put(1, 'Pacifism', 'aura', 'graveyardCards')
      game.trigger([{ type: 'aura-put-into-graveyard', seatId: 1, cardId: 'aura', name: 'Pacifism', typeLine: aura.type_line, ownerSeatId: 1,
        isToken: false, destination: 'graveyard', leftBattlefield: true, cardSnapshot: structuredClone(aura) }])
      expect(game.state.stack).toHaveLength(1)
    })

    it('"your commander" is the commander you own (Stormsurge Kraken, W\'Kabi)', () => {
      const game = table()
      const kraken = game.put(1, 'Stormsurge Kraken', 'kraken')
      const stolen = game.put(2, 'Grizzly Bears', 'stolen')
      game.seats[1].commanderCard = stolen
      game.give('stolen', 1)
      expect(game.view(kraken).power).toBe(Number(kraken.power))
      const own = game.put(1, 'Sol Ring', 'own')
      game.seats[0].commanderCard = own
      expect(game.view(kraken).power).toBe(Number(kraken.power) + 2)
      const wkabi = table()
      wkabi.put(1, "W'Kabi, Shield of the Nation", 'wkabi')
      wkabi.put(1, 'Solemn Simulacrum', 'solemn')
      const theirs = wkabi.put(2, 'Grizzly Bears', 'theirs')
      wkabi.seats[1].commanderCard = theirs
      wkabi.give('theirs', 1)
      wkabi.trigger([{ type: 'attackers-declared', seatId: 1, attackerCardIds: ['theirs'], defenderSeatId: 2 }])
      expect(wkabi.state.stack).toHaveLength(0)
      const mine = wkabi.put(1, 'Hill Giant', 'mine')
      wkabi.seats[0].commanderCard = mine
      wkabi.trigger([{ type: 'attackers-declared', seatId: 1, attackerCardIds: ['mine'], defenderSeatId: 2 }])
      expect(wkabi.state.stack).toHaveLength(1)
    })
  })
})

describe("rw5-gate-review", () => {
  // RW5: what the review at 25,000 found.
  const COSTS = ['Battering Craghorn', 'Damping Matrix', 'Excavator', 'Horizon Stone', 'Krovikan Rot', 'Mardu Scout', 'Overwhelming Denial', 'The Blackstaff of Waterdeep', 'The Pandorica', 'Veilstone Amulet', 'Wizard\'s Rockets', 'Worry Beads', 'Ohabi Caleria']
  const NAMES = [...COSTS, 'The Meep', 'Amalia Benavides Aguirre', 'Mighty Servant of Leuk-o', 'Phyrexian Fleshgorger', 'Boldwyr Intimidator', 'By Invitation Only', 'Vikya, Scorching Stalwart', 'Wizened Mentor', 'Simian Sling', 'Fight for the Throne',
    'Grizzly Bears', 'Hill Giant', 'Shock', 'Island', 'Goblin Piker', 'Jace Beleren', 'Serra Angel', 'Prodigal Sorcerer', 'Master of Barbs', 'Mindblade Render', 'Mystic Familiar', 'Hunted Horror', 'Grotesque Hybrid', 'Jodah\'s Avenger', 'Riftmarked Knight', 'Obsidian Acolyte', 'Paladin en-Vec']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const WORDS: Record<string, string> = { W: 'white', U: 'blue', B: 'black', R: 'red', G: 'green', C: 'colorless' }

  describe('RW5', () => {
    for (const name of COSTS) it(`${name} has its printed cost`, () => {
      const card = cards.get(name)
      const want: Record<string, number> = { generic: 0 }
      for (const [, symbol] of String(card.mana_cost).matchAll(/\{([^}]+)\}/g)) { const key = WORDS[symbol] ?? 'generic'; want[key] = (want[key] ?? 0) + (WORDS[symbol] ? 1 : Number(symbol)) }
      const cost: any = (getCardSpell(card) as any).cost.mana
      for (const key of new Set([...Object.keys(want), ...Object.keys(cost)])) expect(cost[key] ?? 0, key).toBe(want[key] ?? 0)
    })
    for (const [name, life] of [['The Meep', 3], ['Amalia Benavides Aguirre', 3], ['Phyrexian Fleshgorger', 7]] as const) it(`${name}: ward paid with ${life} life, or the spell is countered`, () => {
      for (const answer of ['pay', 'decline']) {
        const game = familyTable(cards); game.put(1, name, 'warded')
        game.state.activeSeatId = 2; game.state.prioritySeatId = 2
        const before = game.seats[1].lifeTotal
        const cast = game.cast('Shock', { targetCardId: 'warded' }, {}, 2); expect(cast.ok, cast.error).toBe(true)
        game.trigger(cast.events ?? []); game.drain([answer])
        expect(game.seats[1].lifeTotal).toBe(before - (answer === 'pay' ? life : 0))
        expect(game.find('warded')?.damageMarked ?? 0).toBe(answer === 'pay' && name !== 'Amalia Benavides Aguirre' ? 2 : 0)
      }
    })
    it('Mighty Servant keeps its crew ability beside the ward', () => {
      const game = familyTable(cards)
      const triggers = getCardTriggers(game.put(1, 'Mighty Servant of Leuk-o', 'servant')) as any[]
      expect(triggers.filter((trigger) => trigger.wardTrigger)).toHaveLength(2)
      expect(triggers.some((trigger) => trigger.event?.type === 'vehicle-crewed')).toBe(true)
    })
    it('Boldwyr Intimidator replaces the creature types', () => {
      const game = familyTable(cards); game.put(1, 'Boldwyr Intimidator', 'boldwyr'); game.put(2, 'Goblin Piker', 'piker')
      game.act('boldwyr', { targetCardId: 'piker', index: 0 })
      expect(game.view(game.find('piker')).typeLine).toMatch(/Creature — Coward$/)
      game.act('boldwyr', { targetCardId: 'piker', index: 1 })
      expect(game.view(game.find('piker')).typeLine).toMatch(/Creature — Warrior$/)
    })
    it('By Invitation Only: everyone chooses before anything is sacrificed', () => {
      const game = familyTable(cards); for (const [seat, id] of [[1, 'a'], [1, 'b'], [2, 'c'], [2, 'd']] as const) game.put(seat, 'Grizzly Bears', id)
      expect(game.cast('By Invitation Only').ok).toBe(true); game.resolve()
      game.answer(1, { value: '1', number: 1 })
      game.answer(1, { values: ['a'], cardIds: ['a'] })
      expect(game.find('a')).toBeTruthy()
      game.drain([['c']])
      expect(game.find('a') || game.find('c')).toBeFalsy(); expect(game.find('b') && game.find('d')).toBeTruthy()
    })
    it('Fight for the Throne doesn\'t trigger without your commander', () => {
      for (const commander of [false, true]) {
        const game = familyTable(cards); const mine = game.put(1, 'Serra Angel', 'angel'); game.put(2, 'Grizzly Bears', 'bears')
        if (commander) game.seats[0].commanderCard = mine
        game.run('Fight for the Throne', { targetCardId: 'angel', secondTargetCardId: 'bears' })
        expect(game.zone(2, 'graveyardCards')).toContain('bears')
        expect(game.state.monarchSeatId ?? null).toBe(commander ? 1 : null)
      }
    })
    it('Wizened Mentor sees an ability of a permanent only', () => {
      const game = familyTable(cards); game.put(1, 'Wizened Mentor', 'mentor'); game.put(2, 'Prodigal Sorcerer', 'tim'); game.put(2, 'Prodigal Sorcerer', 'dead', 'graveyardCards')
      const event = (cardId: string) => ({ type: 'activated-ability-activated', seatId: 2, cardId, sourceCardId: cardId, isManaAbility: false })
      game.trigger([event('dead')]); expect(game.stacked('mentor')).toBe(0)
      game.trigger([event('tim')]); expect(game.stacked('mentor')).toBe(1)
    })
    it('Master of Barbs and Mindblade Render trigger once for damage dealt to several opponents at once', () => {
      const game = familyTable(cards); game.put(1, 'Master of Barbs', 'barbs'); game.put(1, 'Mindblade Render', 'render')
      const third = structuredClone({ ...game.seats[1], id: 3, battlefieldCards: [], handCards: [], graveyardCards: [], mainDeck: [], exileCards: [] }); game.seats.push(third)
      const hit = (targetSeatId: number, combatDamage: boolean) => ({ type: 'damage-dealt', sourceCardId: 'render', sourceSeatId: 1, sourceControllerSeatId: 1, seatId: 1, targetSeatId, amount: 2, combatDamage })
      game.trigger([hit(2, false), hit(3, false)]); expect(game.stacked('barbs')).toBe(1)
      game.trigger([hit(2, true), hit(3, true)]); expect(game.stacked('render')).toBe(1)
    })
    it('a creature has only the protections of its own keyword lines', () => {
      const game = familyTable(cards)
      const protections = (name: string) => game.view(game.put(1, name, name)).keywords.filter((keyword: string) => /^protection from /i.test(keyword)).map((keyword: string) => keyword.toLowerCase())
      for (const name of ['Mystic Familiar', 'Hunted Horror', 'Grotesque Hybrid', 'Jodah\'s Avenger']) expect(protections(name), name).toEqual([])
      expect(protections('Riftmarked Knight')).toEqual(['protection from black'])
      expect(protections('Obsidian Acolyte')).toEqual(['protection from black'])
      expect(protections('Paladin en-Vec')).toEqual(['protection from black and from red'])
      // Mystic Familiar with threshold has it.
      for (let index = 0; index < 7; index += 1) game.put(1, 'Island', `g${index}`, 'graveyardCards')
      refreshBattlefieldRuleEffects(game.seats, game.state)
      expect(game.view(game.find('Mystic Familiar')).keywords.map((keyword: string) => keyword.toLowerCase())).toContain('protection from black')
    })
  })
})

describe("su1a-self-exiling-suspend-spells", () => {
  const castSpell = __imp_castSpell_2
  // SU1A: spells with suspend that exile themselves with three time counters as they resolve, and Suspend on an instant.
  const OTHERS = ['Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Island', 'Lightning Bolt']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap([...(family as any[]), ...(noManaCost as any[])].map((card) => card.name).concat(OTHERS)) })
  const table = () => familyTable(cards)
  const exiled = (game: any, id: string, seatId = 1) => game.seats[seatId - 1].exileCards.find((card: any) => card.id === id)
  // Seat 1's next upkeep: its suspend triggers resolve; a pending free cast stays open.
  const upkeep = (game: any) => {
    game.state.turnNumber += 1
    game.step('untap')
    for (let guard = 0; guard < 20 && game.state.stack.length && !game.state.pendingKeywordChoice; guard += 1) game.resolve()
  }
  // The suspended card's last counter came off: cast it free from exile.
  const castFree = (game: any, id: string, targets: any = {}) => {
    expect(game.state.pendingKeywordChoice?.decision?.options).toEqual([expect.objectContaining({ id, zone: 'exile', free: true })])
    const card = exiled(game, id)
    const cast: any = castSpell(game.seats, game.state, 1, id, getCardSpellDefinition(card), targets, getBattlefieldTriggeredAbilities, { sourceZone: 'effect' })
    expect(cast.ok, cast.error).toBe(true)
    game.drain()
  }

  describe('SU1A spells that exile themselves with three time counters', () => {
    it('Inspiring Refrain: draws two, is exiled suspended with three counters, and is cast again free when the last comes off', () => {
      const game = table()
      const hand = game.seats[0].handCards.length
      game.run('Inspiring Refrain')
      expect(game.seats[0].handCards.length).toBe(hand + 2)
      expect(game.seats[0].graveyardCards.map((card: any) => card.name)).not.toContain('Inspiring Refrain')
      expect(exiled(game, 'Inspiring Refrain-spell')).toMatchObject({ timeCounters: 3, suspendInExile: true, suspendControllerSeatId: 1 })
      upkeep(game)
      expect(exiled(game, 'Inspiring Refrain-spell').timeCounters).toBe(2)
      upkeep(game)
      upkeep(game)
      const before = game.seats[0].handCards.length
      castFree(game, 'Inspiring Refrain-spell')
      expect(game.seats[0].handCards.length).toBe(before + 2)
      // It exiled itself again, suspended with three new counters.
      expect(exiled(game, 'Inspiring Refrain-spell')).toMatchObject({ timeCounters: 3, suspendInExile: true })
    })
    it('Arc Blade: 2 damage to any target, then exiled; with its target gone it goes to the graveyard instead', () => {
      const game = table()
      game.run('Arc Blade', { targetSeatId: 2 })
      expect(game.seats[1].lifeTotal).toBe(18)
      expect(exiled(game, 'Arc Blade-spell')).toMatchObject({ timeCounters: 3, suspendInExile: true })
      const other = table()
      other.put(2, 'Grizzly Bears', 'bears')
      const cast = other.cast('Arc Blade', { targetCardId: 'bears' })
      expect(cast.ok, cast.error).toBe(true)
      other.seats[1].battlefieldCards = []
      other.drain()
      expect(other.zone(1, 'graveyardCards')).toContain('Arc Blade-spell')
      expect(exiled(other, 'Arc Blade-spell')).toBeUndefined()
    })
    it('Arc Blade is suspended from the hand for {2}{R} at sorcery speed only', () => {
      const game = table()
      const card = game.put(1, 'Arc Blade', 'blade', 'handCards')
      game.state.stack = [{ id: 'other', kind: 'triggeredAbility', controllerSeatId: 2, instructions: [] }]
      expect(activateKeywordAbility(game.seats, game.state, 1, card.id, 'suspend').ok).toBe(false)
      game.state.stack = []
      expect(activateKeywordAbility(game.seats, game.state, 1, card.id, 'suspend').ok).toBe(true)
      expect(exiled(game, 'blade')).toMatchObject({ timeCounters: 3, suspendInExile: true })
    })
    it('Reality Strobe returns target permanent to its owner\'s hand and is exiled with three counters', () => {
      const game = table()
      game.put(2, 'Serra Angel', 'angel')
      expect(game.cast('Reality Strobe', {}).ok).toBe(false)
      game.run('Reality Strobe', { targetCardId: 'angel' })
      expect(game.zone(2, 'handCards')).toContain('angel')
      expect(exiled(game, 'Reality Strobe-spell')).toMatchObject({ timeCounters: 3, suspendInExile: true })
    })
    it('Cyclical Evolution gives +3/+3 until end of turn and is exiled with three counters', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      game.run('Cyclical Evolution', { targetCardId: 'bears' })
      expect([game.view(game.find('bears')).power, game.view(game.find('bears')).toughness]).toEqual([5, 5])
      expect(exiled(game, 'Cyclical Evolution-spell')).toMatchObject({ timeCounters: 3, suspendInExile: true })
    })
    it('Festering March shrinks only the opponents\' creatures', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'mine')
      game.put(2, 'Hill Giant', 'theirs')
      game.run('Festering March')
      expect(game.view(game.find('mine')).power).toBe(2)
      expect([game.view(game.find('theirs')).power, game.view(game.find('theirs')).toughness]).toEqual([2, 2])
      expect(exiled(game, 'Festering March-spell')).toMatchObject({ timeCounters: 3, suspendInExile: true })
    })
    it('Suspended Sentence destroys an opponent\'s creature, its controller loses 3, and it is suspended at instant speed', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'mine')
      game.put(2, 'Hill Giant', 'theirs')
      expect(game.cast('Suspended Sentence', { targetCardId: 'mine' }).ok).toBe(false)
      game.run('Suspended Sentence', { targetCardId: 'theirs' })
      expect(game.find('theirs')).toBeUndefined()
      expect(game.seats[1].lifeTotal).toBe(17)
      expect(game.seats[0].lifeTotal).toBe(20)
      expect(exiled(game, 'Suspended Sentence-spell')).toMatchObject({ timeCounters: 3, suspendInExile: true })
      // An instant is suspended whenever it could be cast: with a spell on the stack, on the opponent's turn.
      const other = table()
      const card = other.put(1, 'Suspended Sentence', 'sentence', 'handCards')
      other.state.activeSeatId = 2
      other.state.stack = [{ id: 'other', kind: 'triggeredAbility', controllerSeatId: 2, instructions: [] }]
      expect(activateKeywordAbility(other.seats, other.state, 1, card.id, 'suspend').ok).toBe(true)
      expect(exiled(other, 'sentence')).toMatchObject({ timeCounters: 3, suspendInExile: true })
    })
    it('Charnel Serenade surveils 3, returns a creature card with a finality counter, and is exiled', () => {
      const game = table()
      game.put(1, 'Serra Angel', 'angel', 'graveyardCards')
      game.run('Charnel Serenade')
      expect(game.find('angel')).toMatchObject({ finalityCounters: 1 })
      expect(exiled(game, 'Charnel Serenade-spell')).toMatchObject({ timeCounters: 3, suspendInExile: true })
      // No creature card: nothing returns, it is still exiled.
      const other = table()
      other.run('Charnel Serenade')
      expect(other.seats[0].battlefieldCards).toEqual([])
      expect(exiled(other, 'Charnel Serenade-spell')).toMatchObject({ timeCounters: 3 })
    })
    it('Rousing Refrain adds {R} per card in the target opponent\'s hand, kept until end of turn', () => {
      const game = table()
      for (const id of ['a', 'b', 'c']) game.put(2, 'Island', id, 'handCards')
      expect(game.cast('Rousing Refrain', { targetSeatId: 1 }).ok).toBe(false)
      const result = game.cast('Rousing Refrain', { targetSeatId: 2 })
      expect(result.ok, result.error).toBe(true)
      for (const color of Object.keys(game.seats[0].manaCounters)) game.seats[0].manaCounters[color] = 0
      game.drain()
      expect(game.seats[0].manaCounters.red).toBe(3)
      expect(exiled(game, 'Rousing Refrain-spell')).toMatchObject({ timeCounters: 3, suspendInExile: true })
    })
  })

  describe('SU1A sorceries with no mana cost: suspended, then cast free', () => {
    // Suspend it from the hand, then play through its upkeeps and cast it free.
    const suspendAndCast = (game: any, name: string, upkeeps: number) => {
      const card = game.put(1, name, name, 'handCards')
      // It can't be cast for a mana cost, even with all the mana there is.
      expect(game.castRaw(1, name, `${name}-hand`, {}).ok).toBe(false)
      expect(activateKeywordAbility(game.seats, game.state, 1, card.id, 'suspend').ok).toBe(true)
      expect(exiled(game, name)).toMatchObject({ timeCounters: upkeeps, suspendInExile: true })
      for (let index = 0; index < upkeeps; index += 1) upkeep(game)
      castFree(game, name)
    }
    it('Crashing Footfalls makes two 4/4 Rhinos with trample', () => {
      const game = table()
      suspendAndCast(game, 'Crashing Footfalls', 4)
      const rhinos = game.tokens(1, 'Rhino')
      expect(rhinos.length).toBe(2)
      expect(game.view(rhinos[0])).toMatchObject({ power: 4, toughness: 4 })
      expect(game.view(rhinos[0]).keywords).toContain('Trample')
    })
    it('Wheel of Fate: each player discards their hand and draws seven', () => {
      const game = table()
      for (const seat of game.seats) seat.mainDeck.push(...Array.from({ length: 10 }, (_, index) => ({ id: `extra-${seat.id}-${index}`, name: 'Island', ownerSeatId: seat.id })))
      game.put(2, 'Island', 'their-card', 'handCards')
      suspendAndCast(game, 'Wheel of Fate', 4)
      expect(game.seats[0].handCards.length).toBe(7)
      expect(game.seats[1].handCards.length).toBe(7)
      expect(game.zone(2, 'graveyardCards')).toContain('their-card')
    })
    it('Profane Tutor puts a card from the library into the hand', () => {
      const game = table()
      game.put(1, 'Serra Angel', 'angel', 'mainDeck')
      const card = game.put(1, 'Profane Tutor', 'Profane Tutor', 'handCards')
      expect(activateKeywordAbility(game.seats, game.state, 1, card.id, 'suspend').ok).toBe(true)
      upkeep(game)
      upkeep(game)
      expect(game.state.pendingKeywordChoice?.decision?.options).toEqual([expect.objectContaining({ id: 'Profane Tutor', free: true })])
      const cast: any = castSpell(game.seats, game.state, 1, 'Profane Tutor', getCardSpellDefinition(card), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'effect' })
      expect(cast.ok, cast.error).toBe(true)
      game.drain(['angel'])
      expect(game.zone(1, 'handCards')).toContain('angel')
    })
  })
})

describe("su1b-impending-overlords", () => {
  const family = __imp_family_3
  // SU1B: the Overlords (Impending): cast for the impending cost they enter with time counters, aren't creatures until the
  // last is removed (one at the beginning of their controller's end step), and trigger when they enter or attack.
  const OTHERS = ['Grizzly Bears', 'Serra Angel', 'Island', 'Liliana of the Veil', 'Ulamog, the Defiler']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap([...(family as any[]).map((card) => card.name), ...OTHERS]) })
  const table = () => familyTable(cards)
  const creature = (game: any, id: string) => isCreature(game.find(id), game.view(game.find(id)))
  const spellId = (name: string) => `${name}-spell`
  // From the main phase to the end step of seat 1 (its end-step triggers resolve), then on to the next turn's main phase.
  const endStep = (game: any) => {
    game.step('postcombatMain')
    expect(game.state.step).toBe('endStep')
    game.drain()
  }

  describe('SU1B Impending', () => {
    it('Overlord of the Mistmoors cast for its impending cost: four counters, not a creature until the last comes off at the end step', () => {
      const game = table()
      for (const seat of game.seats) for (const color of Object.keys(seat.manaCounters)) seat.manaCounters[color] = 0
      game.seats[0].manaCounters.white = 2
      game.seats[0].manaCounters.colorless = 2
      // {2}{W}{W} pays the impending cost, not the mana cost {5}{W}{W}.
      expect(game.castRaw(1, 'Overlord of the Mistmoors', 'too-little', {}).ok).toBe(false)
      const cast = game.castRaw(1, 'Overlord of the Mistmoors', spellId('Overlord of the Mistmoors'), {}, { impending: true })
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      game.drain()
      const id = spellId('Overlord of the Mistmoors')
      expect(game.find(id).timeCounters).toBe(4)
      expect(creature(game, id)).toBe(false)
      // The enter trigger made two 2/1 flying Insects.
      expect(game.tokens(1, 'Insect').length).toBe(2)
      expect(game.view(game.tokens(1, 'Insect')[0])).toMatchObject({ power: 2, toughness: 1 })
      // Not at the upkeep, and not at an opponent's end step.
      game.step('untap')
      game.drain()
      expect(game.find(id).timeCounters).toBe(4)
      for (const left of [3, 2, 1]) {
        endStep(game)
        expect(game.find(id).timeCounters).toBe(left)
        expect(creature(game, id)).toBe(false)
      }
      game.step('postcombatMain', 2)
      game.drain()
      expect(game.find(id).timeCounters).toBe(1)
      endStep(game)
      expect(game.find(id).timeCounters ?? 0).toBe(0)
      expect(creature(game, id)).toBe(true)
    })
    it('Overlord of the Mistmoors cast for its mana cost is a creature at once; attacking makes two more Insects', () => {
      const game = table()
      game.run('Overlord of the Mistmoors')
      const id = spellId('Overlord of the Mistmoors')
      expect(game.find(id).timeCounters ?? 0).toBe(0)
      expect(creature(game, id)).toBe(true)
      expect(game.tokens(1, 'Insect').length).toBe(2)
      game.find(id).enteredTurnNumber = 0
      game.state.cardsEnteredOrChangedControlThisTurn = []
      game.attack(id)
      game.drain()
      expect(game.tokens(1, 'Insect').length).toBe(4)
    })
    it('Overlord of the Floodpits: flying; enters: draw two, then discard one', () => {
      const game = table()
      const hand = game.seats[0].handCards.length
      game.run('Overlord of the Floodpits', {}, { impending: true })
      expect(game.seats[0].handCards.length).toBe(hand + 1)
      expect(game.seats[0].graveyardCards.length).toBe(1)
      expect(game.view(game.find(spellId('Overlord of the Floodpits'))).keywords).toContain('Flying')
    })
    it('Overlord of the Boilerbilges deals 4 damage to any target as it enters; while it isn\'t a creature it can\'t target itself', () => {
      const game = table()
      game.put(2, 'Serra Angel', 'angel')
      const cast = game.cast('Overlord of the Boilerbilges', {}, { impending: true })
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      game.resolve()
      expect(game.offered()).toEqual(expect.arrayContaining(['1', '2', 'angel']))
      expect(game.offered()).not.toContain(spellId('Overlord of the Boilerbilges'))
      game.drain(['angel'])
      expect(game.find('angel')).toBeUndefined()
      // Cast for its mana cost it is a creature, a legal target of its own trigger; this time at a player.
      const other = table()
      other.run('Overlord of the Boilerbilges', {}, {}, ['2'])
      expect(other.seats[1].lifeTotal).toBe(16)
    })
    it('Overlord of the Hauntwoods makes a tapped Everywhere land with every basic land type', () => {
      const game = table()
      game.run('Overlord of the Hauntwoods', {}, { impending: true })
      const [land] = game.tokens(1, 'Everywhere')
      expect(land).toBeTruthy()
      expect(land.rotation).not.toBe(0)
      const view = game.view(land)
      expect(view.typeLine).toMatch(/Plains.*Island.*Swamp.*Mountain.*Forest/)
      expect(view.colors ?? []).toEqual([])
      // Every basic land type: it taps for any one of the five colors (305.6).
      const colors = getLandManaOptionsForGame(land, game.seats, game.state)
      expect(colors).toEqual(expect.arrayContaining(['white', 'blue', 'black', 'red', 'green']))
    })
    it('Overlord of the Balemurk mills four, then may return a non-Avatar creature or a planeswalker card', () => {
      const game = table()
      game.seats[0].mainDeck.push(...['Serra Angel', 'Ulamog, the Defiler', 'Liliana of the Veil', 'Island'].map((name, index) => ({ ...structuredClone(cards.get(name)), id: `milled-${index}`, ownerSeatId: 1 })))
      game.put(1, 'Overlord of the Balemurk', 'avatar', 'graveyardCards')
      const cast = game.cast('Overlord of the Balemurk', {}, { impending: true })
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      game.resolve()
      game.resolve()
      expect(game.zone(1, 'graveyardCards')).toEqual(expect.arrayContaining(['milled-0', 'milled-1', 'milled-2', 'milled-3']))
      const options = game.offered()
      expect(options).toEqual(expect.arrayContaining(['milled-0', 'milled-2']))
      expect(options).not.toContain('avatar')
      expect(options).not.toContain('milled-3')
      game.drain([['milled-2']])
      expect(game.zone(1, 'handCards')).toContain('milled-2')
      expect(game.find(spellId('Overlord of the Balemurk')).timeCounters).toBe(5)
    })
  })
})
