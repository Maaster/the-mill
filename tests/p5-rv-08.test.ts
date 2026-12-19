// Consolidated test suite (2 original files).
import '../server/engine/index.mjs'
import { beforeAll, describe, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities, getCardActivatedAbilityDefinition, getCardRuleDefinition, getCardSpellDefinition, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { declareBlocker } from '../server/combat-rules.mjs'
import { withTaxedManaAbilityCosts } from '../server/engine/activation-cost-helpers.mjs'
import { currentName } from '../server/engine/filters.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { activateKeywordAbility, activateLandAbility, castSpell, cycleCard, getLandManaAbilityOptionsForGame, tapBasicLandForMana } from '../server/rules-engine.mjs'
import { getManaPayment } from '../server/rules-mana.mjs'
import { performStateBasedActions } from '../server/rules-state.mjs'
import { blinkPermanentForTest, browserCast } from './support/table-helpers'
import { block, pass } from './support/combat-table'
import { familyTable } from './support/family-table'
import { loadCommanderCardMap } from './support/game-fixtures'

describe("rv47-p3-review", () => {
  // RV47 packet 3: first review of round 47 (A16 / B31 cards). One `it` per finding, asserting the right behavior.

  const NAMES = ['Hinata, Dawn-Crowned', 'Witness the Future', "Kolaghan's Command", 'Arc Trail', 'Scatter to the Winds', 'Seeds of Strength', 'Goblin Electromancer',
    'Shock', 'Grizzly Bears', 'Hill Giant', 'Island', 'Swamp', 'Gloom', 'Cryptolith Rite', 'Nyx-Fleece Ram', 'Arterial Alchemy', 'Peregrin Took', 'Sedge Sliver', 'Muscle Sliver',
    'Merfolk Trickster', 'Deeproot Pilgrimage', 'Coral Merfolk', 'Stoke the Flames', 'Activated Sleeper', 'Murder', 'Raise Dead', 'One with Nothing',
    'Thassa, God of the Sea', 'Pirated Copy', 'Craw Wurm', 'Aegis of the Gods', "Faith's Shield", 'Curse of Thirst', 'Level Up', "Memory's Journey", "Gaea's Blessing", 'Emmara, Soul of the Accord', 'Trinisphere', 'Murderous Cut', 'Dress Down', 'Serene Master',
    'Viv Vision, Teen Synthezoid', 'Tree of Perdition', "Faith's Reward", 'Thalia, Guardian of Thraben', 'Cast Out', 'Suppression Field', 'Oppressive Rays', 'Llanowar Elves',
    "Skyseer's Chariot", 'Boros Signet', 'Rune of Might', 'Short Sword', 'Curse of Opulence', 'Enduring Curiosity', 'Auriok Steelshaper', 'Summon the School']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const pool = (game: any, seatId: number) => Object.values(game.seats[seatId - 1].manaCounters).reduce((sum: number, n: any) => sum + n, 0) as number
  const size = (game: any, id: string) => { const view = game.view(game.find(id)); return [view.power, view.toughness].map(Number) }
  // The mana player 2 pays for a spell of their own (browser request) against player 1's Hinata.
  const opponentPays = (game: any, name: string, extra: any) => {
    game.put(2, name, 'spell', 'handCards')
    game.mana()
    game.state.activeSeatId = 2
    const before = pool(game, 2)
    const cast = browserCast(game, 2, 'spell', 'hand', extra)
    expect(cast.ok, cast.error).toBe(true)
    return before - pool(game, 2)
  }
  const hinataTable = () => {
    const game = familyTable(cards) as any
    game.put(1, 'Hinata, Dawn-Crowned', 'hinata')
    game.put(1, 'Hill Giant', 'giant')
    return game
  }
  const ready = (game: any) => {
    for (const seat of game.seats) for (const card of seat.battlefieldCards) card.enteredTurnNumber = -1
    game.state.cardsEnteredOrChangedControlThisTurn = []
  }

  describe('RV47 packet 3', () => {
    it('1a Hinata: targets chosen as target groups count (Witness the Future: a player and two cards, {2}{U} + 3)', () => {
      const game = hinataTable()
      for (const id of ['g1', 'g2']) game.put(1, 'Grizzly Bears', id, 'graveyardCards')
      expect(opponentPays(game, 'Witness the Future', { targetGroups: [{ seatId: 1 }, { cardIds: ['g1', 'g2'] }] })).toBe(6)
    })
    it("1b Hinata: the targets of the chosen modes count (Kolaghan's Command, two targets, {1}{B}{R} + 2)", () => {
      expect(opponentPays(hinataTable(), "Kolaghan's Command",
        { modeIndexes: [1, 3], modeTargets: [undefined, { targetSeatId: 1 }, undefined, { targetCardId: 'giant' }] })).toBe(5)
    })
    it('1c Hinata: a player as the second target counts (Arc Trail, {1}{R} + 2)', () => {
      expect(opponentPays(hinataTable(), 'Arc Trail', { targetCardId: 'giant', secondTargetSeatId: 1 })).toBe(4)
    })
    it('1d Hinata: the awaken target counts (Scatter to the Winds, awaken {4}{U}{U}, + 2)', () => {
      const game = hinataTable()
      game.put(2, 'Island', 'island')
      expect(game.cast('Shock', { targetSeatId: 2 }).ok).toBe(true)
      expect(opponentPays(game, 'Scatter to the Winds', { stackObjectId: game.state.stack[0].id, awaken: true, awakenTargetCardId: 'island' })).toBe(8)
    })
    it('1e Hinata: one object chosen for three instances of "target" is one target (Seeds of Strength, {G}{W} + 1)', () => {
      expect(opponentPays(hinataTable(), 'Seeds of Strength', { targetCardId: 'giant', secondTargetCardId: 'giant', thirdTargetCardId: 'giant' })).toBe(3)
    })
    it('2 Cost increases apply before reductions (601.2f): Shock with Goblin Electromancer against Hinata costs {R}', () => {
      const game = hinataTable()
      game.put(2, 'Goblin Electromancer', 'electromancer')
      expect(opponentPays(game, 'Shock', { targetSeatId: 1 })).toBe(1)
    })
    it('2b Thalia and Electromancer: an increase a static makes is used up by the reduction too, and Trinisphere comes last', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Thalia, Guardian of Thraben', 'thalia')
      game.put(2, 'Goblin Electromancer', 'electromancer')
      expect(opponentPays(game, 'Shock', { targetSeatId: 1 })).toBe(1)
      const other = familyTable(cards) as any
      other.put(1, 'Trinisphere', 'trinisphere')
      other.put(2, 'Goblin Electromancer', 'electromancer')
      expect(opponentPays(other, 'Shock', { targetSeatId: 1 })).toBe(3)
    })
    it('2c Delve pays for the generic mana of the total cost (702.66b): one target more under Hinata', () => {
      const game = hinataTable()
      for (const id of ['d1', 'd2', 'd3', 'd4', 'd5']) game.put(2, 'Grizzly Bears', id, 'graveyardCards')
      expect(opponentPays(game, 'Murderous Cut', { targetCardId: 'giant', delveCardIds: ['d1', 'd2', 'd3', 'd4', 'd5'] })).toBe(1)
    })
    it('2d Equip {1} with two Auriok Steelshapers and Suppression Field costs {1}: {1} + {2} - {2}', () => {
      const game = familyTable(cards) as any
      for (const id of ['s1', 's2']) game.put(1, 'Auriok Steelshaper', id)
      game.put(2, 'Suppression Field', 'field')
      game.put(1, 'Short Sword', 'sword')
      game.mana()
      const before = pool(game, 1)
      const equipped = (activateKeywordAbility as any)(game.seats, game.state, 1, 'sword', 'equip', 's1')
      expect(equipped.ok, equipped.error).toBe(true)
      expect(before - pool(game, 1)).toBe(1)
    })
    it('3 Gloom: a mana ability of a white enchantment costs {3} more too (Nyx-Fleece Ram with Cryptolith Rite)', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Gloom', 'gloom')
      game.put(1, 'Cryptolith Rite', 'rite')
      game.put(1, 'Nyx-Fleece Ram', 'ram')
      refreshBattlefieldRuleEffects(game.seats, game.state)
      for (const color of Object.keys(game.seats[0].manaCounters)) game.seats[0].manaCounters[color] = 0
      const tapped = (activateLandAbility as any)(game.seats, game.state, 1, 'ram', 0, ...Array.from({ length: 11 }, () => undefined), 'white')
      expect(tapped.ok).toBe(false)
      // The browser is told the cost, and that the pool can't pay it.
      const ram = game.find('ram')
      const listed = () => withTaxedManaAbilityCosts(ram, getCardActivatedAbilityDefinition(ram, game.seats).activatedAbilities, game.seats, game.state, getCardRuleDefinition, getManaPayment) as any[]
      expect(listed()[0]).toMatchObject({ manaCost: { generic: 3 }, unpayable: true })
      game.seats[0].manaCounters.red = 3
      expect(listed()[0].unpayable).toBeUndefined()
      expect((activateLandAbility as any)(game.seats, game.state, 1, 'ram', 0, ...Array.from({ length: 11 }, () => undefined), 'white')).toMatchObject({ ok: true })
      expect(game.seats[0].manaCounters).toMatchObject({ red: 0, white: 1 })
    })
    it('3b Oppressive Rays: the mana ability of the enchanted creature costs {3}; under Suppression Field it stays free', () => {
      for (const [tax, taxed] of [['Oppressive Rays', true], ['Suppression Field', false]] as const) {
        const game = familyTable(cards) as any
        game.put(1, 'Llanowar Elves', 'elves')
        game.put(2, tax, 'tax').attachedToCardId = taxed ? 'elves' : undefined
        refreshBattlefieldRuleEffects(game.seats, game.state)
        ready(game)
        for (const color of Object.keys(game.seats[0].manaCounters)) game.seats[0].manaCounters[color] = 0
        const elves = game.find('elves')
        const [listed] = withTaxedManaAbilityCosts(elves, getCardActivatedAbilityDefinition(elves, game.seats).activatedAbilities, game.seats, game.state, getCardRuleDefinition, getManaPayment) as any[]
        expect([listed.manaCost.generic, listed.unpayable === true]).toEqual([taxed ? 3 : 0, taxed])
        expect((activateLandAbility as any)(game.seats, game.state, 1, 'elves', 0).ok).toBe(!taxed)
      }
    })
    it("3c Skyseer's Chariot: the mana ability of a permanent with the chosen name costs {2} more; a taxed land ({T}: Add {G}) too", () => {
      const game = familyTable(cards) as any
      game.put(1, 'Boros Signet', 'signet')
      game.put(2, "Skyseer's Chariot", 'chariot').chosenCardName = 'Boros Signet'
      refreshBattlefieldRuleEffects(game.seats, game.state)
      const empty = () => { for (const color of Object.keys(game.seats[0].manaCounters)) game.seats[0].manaCounters[color] = 0 }
      empty()
      game.seats[0].manaCounters.blue = 2
      expect((activateLandAbility as any)(game.seats, game.state, 1, 'signet', 0).ok).toBe(false)
      game.seats[0].manaCounters.blue = 3
      expect((activateLandAbility as any)(game.seats, game.state, 1, 'signet', 0).ok).toBe(true)
      expect(game.seats[0].manaCounters).toMatchObject({ blue: 0, red: 1, white: 1 })
      // Oppressive Rays on a land that is a creature: the option the player is shown has the cost, and the cost is charged.
      game.put(1, 'Swamp', 'swamp')
      game.put(2, 'Oppressive Rays', 'rays').attachedToCardId = 'swamp'
      expect((getLandManaAbilityOptionsForGame as any)(game.find('swamp'), game.seats, game.state)[0].manaCost).toEqual({ generic: 3 })
      empty()
      expect((tapBasicLandForMana as any)(game.seats, game.state, 1, 'swamp').ok).toBe(false)
      game.seats[0].manaCounters.blue = 3
      expect((tapBasicLandForMana as any)(game.seats, game.state, 1, 'swamp').ok).toBe(true)
      expect(game.seats[0].manaCounters).toMatchObject({ blue: 0, black: 1 })
    })
    it('3d Gloom: a white enchantment card in a hand is no enchantment (109.2): cycling Cast Out still costs {W}', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Gloom', 'gloom')
      game.put(1, 'Cast Out', 'out', 'handCards').keywordCosts = { Cycling: { white: 1 } }
      refreshBattlefieldRuleEffects(game.seats, game.state)
      game.mana()
      const before = pool(game, 1)
      expect((cycleCard as any)(game.seats, game.state, 1, 'out', getBattlefieldTriggeredAbilities, 'cycling').ok).toBe(true)
      expect(before - pool(game, 1)).toBe(1)
    })
    it('4 Arterial Alchemy creates its Blood tokens at once: with Peregrin Took and two opponents one additional Food, not two', () => {
      const game = familyTable(cards) as any
      game.seats.push({ id: 3, resumeToken: 'seat-3', lifeTotal: 20, occupied: true, handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
        mainDeck: [], manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }, commanderDamage: {} })
      game.put(1, 'Peregrin Took', 'took')
      game.run('Arterial Alchemy')
      expect(game.tokens(1, 'Blood')).toHaveLength(2)
      expect(game.tokens(1, 'Food')).toHaveLength(1)
    })
    it('5 Sedge Sliver: a Sliver that loses all abilities loses the granted +1/+1 (Merfolk Trickster on Muscle Sliver)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Sedge Sliver', 'sedge')
      game.put(1, 'Muscle Sliver', 'muscle')
      game.put(1, 'Swamp', 'swamp')
      expect(size(game, 'muscle')).toEqual([3, 3])
      game.enter('Merfolk Trickster', 'trickster', 2)
      game.drain(['muscle'])
      expect(size(game, 'muscle')).toEqual([1, 1])
    })
    it('5b Sedge Sliver: a Sliver keeps the +1/+1 of a Sedge Sliver that entered after it lost all abilities (613.7)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Muscle Sliver', 'muscle')
      game.put(1, 'Swamp', 'swamp')
      game.enter('Merfolk Trickster', 'trickster', 2)
      game.drain(['muscle'])
      expect(size(game, 'muscle')).toEqual([1, 1])
      game.run('Sedge Sliver')
      expect(size(game, 'muscle')).toEqual([2, 2])
    })
    it('5c The granted +1/+1 of a Rune goes with the abilities of its Equipment only when they were lost later', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Short Sword', 'sword').attachedToCardId = 'bears'
      const rune = game.put(1, 'Rune of Might', 'rune')
      rune.attachedToCardId = 'sword'
      rune.battlefieldTimestamp = 5
      const loss = (timestamp: number) => {
        game.state.continuousEffects = [{ id: 'loss', targetCardId: 'sword', duration: 'permanent', layer: 'ability', timestamp, operation: { type: 'removeAllAbilities' } }]
        refreshBattlefieldRuleEffects(game.seats, game.state)
      }
      loss(9)
      const lost = size(game, 'bears')
      loss(2)
      expect(size(game, 'bears')).toEqual([lost[0] + 1, lost[1] + 1])
    })
    it('6b Emmara tapped for convoke: her trigger is on the stack above the spell', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Emmara, Soul of the Accord', 'emmara')
      const cast = game.cast('Stoke the Flames', { targetSeatId: 2 }, { convokeCardIds: ['emmara'] })
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      expect(game.state.stack.map((item: any) => item.sourceCardId ?? item.cardSnapshot?.id).at(-1)).toBe('emmara')
      expect(game.stacked('emmara')).toBe(1)
      expect(game.state.stack[0].kind).toBe('spell')
    })
    it('6 Deeproot Pilgrimage: Merfolk tapped for convoke become tapped (one trigger)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Deeproot Pilgrimage', 'pilgrimage')
      game.put(1, 'Coral Merfolk', 'm1')
      game.put(1, 'Coral Merfolk', 'm2')
      const cast = game.cast('Stoke the Flames', { targetSeatId: 2 }, { convokeCardIds: ['m1', 'm2'] })
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      expect(game.find('m1').rotation).toBe(90)
      expect(game.stacked('pilgrimage')).toBe(1)
    })
    it('6c Summon the School: four Merfolk tapped for one cost are one trigger of Deeproot Pilgrimage', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Deeproot Pilgrimage', 'pilgrimage')
      const merfolk = ['m1', 'm2', 'm3', 'm4']
      for (const id of merfolk) game.put(1, 'Coral Merfolk', id)
      game.put(1, 'Summon the School', 'school', 'graveyardCards')
      const activated = game.activate('school', { costPayments: [{ cardIds: merfolk }] })
      expect(activated.ok, activated.error).toBe(true)
      game.trigger(activated.events ?? [])
      expect(game.stacked('pilgrimage')).toBe(1)
    })
    it('7a Activated Sleeper: a card that died, returned to hand and was discarded was not put there from the battlefield (400.7)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Hill Giant', 'giant')
      game.run('Murder', { targetCardId: 'giant' })
      game.run('Raise Dead', { targetCardId: 'giant' })
      game.run('One with Nothing')
      expect(game.zone(1, 'graveyardCards')).toContain('giant')
      expect(game.cast('Activated Sleeper').ok).toBe(true)
      game.resolve()
      expect(game.offered()).not.toContain('giant')
    })
    it("7b Activated Sleeper: a creature card that wasn't a creature and left by the legend rule is offered (Thassa)", () => {
      const game = familyTable(cards) as any
      game.put(1, 'Thassa, God of the Sea', 't1')
      game.put(1, 'Thassa, God of the Sea', 't2')
      game.cast('Shock', { targetSeatId: 2 })
      game.resolve()
      if (game.choice()) game.answer(1, { value: game.offered()[0] })
      const dead = game.zone(1, 'graveyardCards').find((id: string) => id === 't1' || id === 't2')
      expect(dead).toBeTruthy()
      expect(game.cast('Activated Sleeper').ok).toBe(true)
      game.resolve()
      expect(game.offered()).toContain(dead)
    })
    it("7c Faith's Reward: a card that died twice this turn counts; one discarded after its return to hand doesn't", () => {
      const game = familyTable(cards) as any
      game.put(1, 'Hill Giant', 'giant')
      game.put(1, 'Grizzly Bears', 'bears')
      game.run('Murder', { targetCardId: 'giant' })
      game.run('Murder', { targetCardId: 'bears' })
      game.run('Raise Dead', { targetCardId: 'giant' })
      game.run('One with Nothing')
      game.run("Faith's Reward")
      expect(game.find('bears')).toBeTruthy()
      expect(game.find('giant')).toBeUndefined()
    })
    it('8 Pirated Copy: it dies in the same combat damage in which another creature with its name hits a player: you draw', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Craw Wurm', 'wurm')
      game.run('Pirated Copy', {}, {}, [['bears']])
      ready(game)
      const hand = game.seats[0].handCards.length
      game.attack('bears', 'Pirated Copy-spell')
      game.runTo('declareBlockers')
      expect((declareBlocker(game.seats, game.state, 2, 'wurm', 'Pirated Copy-spell') as any).ok).toBe(true)
      game.runTo('combatDamage')
      game.dealCombatDamage()
      game.drain()
      expect(game.find('Pirated Copy-spell')).toBeUndefined()
      expect(game.seats[1].lifeTotal).toBe(18)
      expect(game.seats[0].handCards.length).toBe(hand + 1)
    })
    it('8b Enduring Curiosity, with an ability for its own death, dies in the combat damage another creature deals to a player: you draw (603.2)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Enduring Curiosity', 'curiosity')
      game.put(2, 'Craw Wurm', 'wurm')
      ready(game)
      const hand = game.seats[0].handCards.length
      game.attack('bears', 'curiosity')
      game.runTo('declareBlockers')
      expect((declareBlocker(game.seats, game.state, 2, 'wurm', 'curiosity') as any).ok).toBe(true)
      game.runTo('combatDamage')
      game.dealCombatDamage()
      expect(game.stacked('curiosity')).toBe(2)
      game.drain()
      expect(game.seats[0].handCards.length).toBe(hand + 1)
    })
    it('9 Witness the Future: a target player who became an illegal target shuffles nothing (608.2b)', () => {
      const game = familyTable(cards) as any
      for (const id of ['g1', 'g2']) game.put(2, 'Grizzly Bears', id, 'graveyardCards')
      game.put(1, 'Witness the Future', 'witness', 'handCards')
      const cast = browserCast(game, 1, 'witness', 'hand', { targetGroups: [{ seatId: 2 }, { cardIds: ['g1', 'g2'] }] })
      expect(cast.ok, cast.error).toBe(true)
      game.put(2, 'Aegis of the Gods', 'aegis')
      refreshBattlefieldRuleEffects(game.seats, game.state)
      const library = game.zone(2, 'mainDeck')
      game.drain()
      expect(game.seats[0].handCards).toHaveLength(1)
      expect(game.zone(2, 'mainDeck')).toEqual(library)
      expect(game.zone(2, 'graveyardCards')).toEqual(['g1', 'g2'])
    })
    it.each([["Memory's Journey", 0], ["Gaea's Blessing", 1]])('9b %s: an illegal player shuffles nothing; the rest of the spell happens', (name, drawn) => {
      for (const illegal of [true, false]) {
        const game = familyTable(cards) as any
        for (const id of ['g1', 'g2']) game.put(2, 'Grizzly Bears', id, 'graveyardCards')
        game.put(1, name, 'spell', 'handCards')
        const cast = browserCast(game, 1, 'spell', 'hand', { targetGroups: [{ seatId: 2 }, { cardIds: ['g1', 'g2'] }] })
        expect(cast.ok, cast.error).toBe(true)
        if (illegal) game.put(2, 'Aegis of the Gods', 'aegis')
        refreshBattlefieldRuleEffects(game.seats, game.state)
        const library = game.zone(2, 'mainDeck').length
        game.drain()
        expect(game.seats[0].handCards).toHaveLength(drawn)
        expect(game.zone(2, 'mainDeck')).toHaveLength(library + (illegal ? 0 : 2))
        expect(game.zone(2, 'graveyardCards')).toEqual(illegal ? ['g1', 'g2'] : [])
      }
    })
    it("10b Faith's Shield keeps a Curse of another color on you", () => {
      const game = familyTable(cards) as any
      game.seats[0].lifeTotal = 5
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Curse of Opulence', 'curse').attachedToSeatId = 1
      game.run("Faith's Shield", { targetCardId: 'bears' }, {}, ['B'])
      ;(performStateBasedActions as any)(game.seats, game.state)
      expect(game.zone(2, 'battlefieldCards')).toContain('curse')
    })
    it("10 Faith's Shield, fateful hour: an Aura of the chosen color attached to you is put into the graveyard (702.16c)", () => {
      const game = familyTable(cards) as any
      game.seats[0].lifeTotal = 5
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Curse of Thirst', 'curse').attachedToSeatId = 1
      game.run("Faith's Shield", { targetCardId: 'bears' }, {}, ['B'])
      ;(performStateBasedActions as any)(game.seats, game.state)
      expect(game.zone(2, 'battlefieldCards')).not.toContain('curse')
    })
    it('11 Level Up: the creature left with power 10 before the trigger resolves: you draw (last known power, 608.2h)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears')
      game.run('Level Up', { targetCardId: 'bears' })
      game.find('bears').plusOneCounters = 8
      expect(size(game, 'bears')).toEqual([10, 10])
      const hand = game.seats[0].handCards.length
      game.attack('bears')
      expect(game.state.stack).toHaveLength(1)
      game.kill('bears')
      game.drain()
      expect(game.seats[0].handCards.length).toBe(hand + 1)
    })
    it('11b Level Up: a creature that was blinked is judged as it left, and its new object gets no counters', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears')
      game.run('Level Up', { targetCardId: 'bears' })
      game.find('bears').plusOneCounters = 8
      const hand = game.seats[0].handCards.length
      game.attack('bears')
      blinkPermanentForTest(game, 'bears')
      game.find('bears').plusOneCounters = 1
      game.drain()
      expect(game.seats[0].handCards.length).toBe(hand + 1)
      expect(game.find('bears').plusOneCounters).toBe(1)
    })
    it('11c Viv Vision: she left with power 4 before the trigger resolves: you draw', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Viv Vision, Teen Synthezoid', 'viv').plusOneCounters = 4
      const hand = game.seats[0].handCards.length
      game.attack('viv')
      game.kill('viv')
      game.drain()
      expect(game.seats[0].handCards.length).toBe(hand + 1)
    })
    it('11d Serene Master left before its trigger resolves: nothing is exchanged (701.12a)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Craw Wurm', 'wurm')
      game.put(2, 'Serene Master', 'master')
      ready(game)
      game.attack('wurm')
      game.drain()
      game.runTo('declareBlockers')
      block(game, 'master', 'wurm', 2)
      pass(game, 1)
      pass(game, 2)
      for (let i = 0; i < 4 && !game.stacked('master'); i += 1) if (game.choice()) game.answer(game.choice().chooserSeatId, { value: 'wurm', values: ['wurm'] })
      expect(game.stacked('master')).toBe(1)
      game.kill('master')
      game.drain(['wurm'])
      expect(size(game, 'wurm')).toEqual([6, 4])
    })
    it('11e Tree of Perdition left before its ability resolves: no life total changes (701.12a)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Tree of Perdition', 'tree')
      ready(game)
      expect(game.activate('tree', { targetSeatId: 2 }).ok).toBe(true)
      game.kill('tree')
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(20)
    })
  })
})

describe("rv47s-round-47-second-review", () => {
  // RV47S: second review of round 47 (7 defects from board #81).
  const NAMES = [
    'Haakon, Stromgald Scourge',
    'Urborg Scavengers',
    'Serra Angel',
    'Grizzly Bears',
    'Cloudshift',
    'Frostpyre Arcanist',
    'Stranglehold',
    'Lightning Bolt',
    'The Ruinous Powers',
    'Technomancer',
    'Soulless Jailer',
    'Ornithopter',
    'Phyrexian Metamorph',
    'Veteran Soldier',
    'Peregrin Took',
    'Isamaru, Hound of Konda',
    'Pirated Copy',
    'Island',
    'Swamp',
    'Mountain',
    'Plains',
  ]

  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('RV47S second review of round 47', () => {
    it('1. Haakon, Stromgald Scourge: cannot be cast from an opponent\'s graveyard via a graveyard cast permission (CR 109.5)', () => {
      const g: any = familyTable(cards)
      const oppHaakon = g.put(2, 'Haakon, Stromgald Scourge', 'opp-haakon', 'graveyardCards')
      g.state.spellCastingPermissions = [{
        controllerSeatId: 1,
        scope: 'creatureSpells',
        graveyardSeatId: 2,
        duration: 'endOfCurrentTurn',
        grantedAtTurnNumber: g.state.turnNumber,
      }]
      g.state.prioritySeatId = 1
      const illegal = castSpell(
        g.seats, g.state, 1, oppHaakon.id, getCardSpellDefinition(oppHaakon),
        {}, getBattlefieldTriggeredAbilities, { sourceZone: 'whispersteelDagger' } as any,
      ) as any
      expect(illegal.ok).toBe(false)
      expect(illegal.error).toMatch(/your graveyard/i)

      // Still castable from your own graveyard.
      const ownHaakon = g.put(1, 'Haakon, Stromgald Scourge', 'own-haakon', 'graveyardCards')
      g.state.prioritySeatId = 1
      const legal = castSpell(
        g.seats, g.state, 1, ownHaakon.id, getCardSpellDefinition(ownHaakon),
        {}, getBattlefieldTriggeredAbilities, { sourceZone: 'graveyard' } as any,
      ) as any
      expect(legal.ok, legal.error).toBe(true)
    })

    it('2. Urborg Scavengers: flickering breaks the exile link so keywords from earlier exiled cards are lost (CR 400.7, 607.2a)', () => {
      const g: any = familyTable(cards)
      g.put(2, 'Serra Angel', 'angel', 'graveyardCards')
      g.put(2, 'Grizzly Bears', 'bear', 'graveyardCards')

      g.run('Urborg Scavengers', {}, {}, ['angel'])
      const scavId = 'Urborg Scavengers-spell'
      const scavBefore = g.find(scavId)
      expect(scavBefore).toBeDefined()
      refreshBattlefieldRuleEffects(g.seats, g.state)
      const charsBefore = deriveCardCharacteristics(scavBefore, g.state.continuousEffects ?? [], g.seats, g.state)
      expect(charsBefore.keywords).toContain('Flying')
      expect(charsBefore.keywords).toContain('Vigilance')

      // Flicker Urborg Scavengers with Cloudshift; new object exiles Grizzly Bears.
      g.run('Cloudshift', { targetCardId: scavId }, {}, ['bear'])

      const scavAfter = g.find(scavId)
      expect(scavAfter).toBeDefined()
      expect(scavAfter.battlefieldExits).toBeGreaterThanOrEqual(1)
      refreshBattlefieldRuleEffects(g.seats, g.state)
      const charsAfter = deriveCardCharacteristics(scavAfter, g.state.continuousEffects ?? [], g.seats, g.state)
      expect(charsAfter.keywords).not.toContain('Flying')
      expect(charsAfter.keywords).not.toContain('Vigilance')
    })

    it('3. Frostpyre Arcanist: still shuffles your library when searching is prohibited by Stranglehold (CR 701.19b)', () => {
      const g: any = familyTable(cards)
      g.put(2, 'Stranglehold', 'strangle')
      g.put(1, 'Lightning Bolt', 'gy-bolt', 'graveyardCards')
      g.seats[0].mainDeck = []
      for (let i = 0; i < 6; i += 1) g.put(1, 'Island', `isl-${i}`, 'mainDeck')
      g.put(1, 'Lightning Bolt', 'lib-bolt', 'mainDeck')

      const castRes = g.cast('Frostpyre Arcanist')
      expect(castRes.ok, castRes.error).toBe(true)
      g.resolve() // creature enters -> ETB trigger queued
      const etbRes = g.resolve() // ETB trigger runs with Stranglehold active

      // Search was prohibited: Lightning Bolt was not put into hand.
      expect(g.seats[0].handCards.some((c: any) => c.id === 'lib-bolt')).toBe(false)
      // Mandatory "then shuffle" still ran.
      expect((etbRes.events ?? []).some((e: any) => e.type === 'library-shuffled' && e.seatId === 1)).toBe(true)
    })

    it('4. The Ruinous Powers: delayed trigger fires when cast from exile via its permission, not when cast from another zone', () => {
      // Case A: cast from exile via The Ruinous Powers's permission -> opponent loses life equal to MV.
      const gA: any = familyTable(cards)
      gA.put(1, 'The Ruinous Powers', 'powers')
      gA.seats[1].mainDeck = []
      gA.put(2, 'Lightning Bolt', 'opp-bolt', 'mainDeck')
      refreshBattlefieldRuleEffects(gA.seats, gA.state)
      gA.step('untap', 1)
      gA.drain()
      const exiledBoltA = gA.seats[0].exileCards.find((c: any) => c.id === 'opp-bolt')
      expect(exiledBoltA).toBeDefined()

      const oppLifeBeforeA = gA.seats[1].lifeTotal
      gA.mana()
      gA.state.prioritySeatId = 1
      const castA = castSpell(
        gA.seats, gA.state, 1, 'opp-bolt', getCardSpellDefinition(exiledBoltA),
        { targetSeatId: 2 }, getBattlefieldTriggeredAbilities, { sourceZone: 'landImpulse' } as any,
      ) as any
      expect(castA.ok, castA.error).toBe(true)
      // Delayed trigger should be on top of the stack above Lightning Bolt.
      gA.resolve()
      expect(gA.seats[1].lifeTotal).toBe(oppLifeBeforeA - 1)

      // Case B: exiled card leaves exile and is cast from hand instead -> delayed trigger must NOT fire.
      const gB: any = familyTable(cards)
      gB.put(1, 'The Ruinous Powers', 'powers')
      gB.seats[1].mainDeck = []
      gB.put(2, 'Lightning Bolt', 'opp-bolt', 'mainDeck')
      refreshBattlefieldRuleEffects(gB.seats, gB.state)
      gB.step('untap', 1)
      gB.drain()
      const idx = gB.seats[0].exileCards.findIndex((c: any) => c.id === 'opp-bolt')
      expect(idx).toBeGreaterThanOrEqual(0)
      const [movedBolt] = gB.seats[0].exileCards.splice(idx, 1)
      delete movedBolt.landImpulsePermission
      gB.seats[0].handCards.push(movedBolt)

      const oppLifeBeforeB = gB.seats[1].lifeTotal
      gB.mana()
      gB.state.prioritySeatId = 1
      const castB = castSpell(
        gB.seats, gB.state, 1, 'opp-bolt', getCardSpellDefinition(movedBolt),
        { targetSeatId: 2 }, getBattlefieldTriggeredAbilities, { sourceZone: 'hand' } as any,
      ) as any
      expect(castB.ok, castB.error).toBe(true)
      // Only Lightning Bolt should be on the stack (no Ruinous Powers delayed trigger).
      expect(gB.state.stack.filter((s: any) => s.kind === 'triggeredAbility')).toHaveLength(0)
      expect(gB.seats[1].lifeTotal).toBe(oppLifeBeforeB)
    })

    it('5. Technomancer: returns all chosen artifact creatures simultaneously (CR 603.6a, 614.12)', () => {
      // 5a: Returning Soulless Jailer (MV 2) + Ornithopter (MV 0) puts both onto the battlefield simultaneously
      // (Soulless Jailer must not block Ornithopter from entering).
      const gA: any = familyTable(cards)
      gA.seats[0].mainDeck = []
      for (let i = 0; i < 3; i += 1) gA.put(1, 'Island', `m-${i}`, 'mainDeck')
      gA.put(1, 'Soulless Jailer', 'jailer', 'graveyardCards')
      gA.put(1, 'Ornithopter', 'thopter', 'graveyardCards')

      gA.run('Technomancer', {}, {}, [['jailer'], ['thopter']])
      const bfIds = gA.seats[0].battlefieldCards.map((c: any) => c.id)
      expect(bfIds).toContain('jailer')
      expect(bfIds).toContain('thopter')

      // 5b: Returning Ornithopter (MV 0) + Phyrexian Metamorph (MV 4) does not let Metamorph copy Ornithopter.
      const gB: any = familyTable(cards)
      gB.seats[0].mainDeck = []
      for (let i = 0; i < 3; i += 1) gB.put(1, 'Island', `m-${i}`, 'mainDeck')
      gB.put(1, 'Grizzly Bears', 'bear')
      gB.put(1, 'Ornithopter', 'thopter', 'graveyardCards')
      gB.put(1, 'Phyrexian Metamorph', 'meta', 'graveyardCards')

      const castB = gB.cast('Technomancer')
      expect(castB.ok, castB.error).toBe(true)
      gB.resolve() // Technomancer enters -> ETB trigger queued
      gB.resolve() // ETB trigger runs: mills 3, asks for first artifact creature
      expect(gB.choice()).toBeTruthy()
      gB.answer(1, { cardIds: ['thopter'] })
      expect(gB.choice()).toBeTruthy()
      gB.answer(1, { cardIds: ['meta'] })
      if (gB.choice() && gB.offered().length === 0) gB.answer(1, { cardIds: [] })
      else if (gB.choice()?.decision?.prompt?.includes('total mana value')) gB.answer(1, { cardIds: [] })

      // Entry copy choice for Phyrexian Metamorph must exclude Ornithopter (entered simultaneously).
      const copyChoice = gB.choice()
      expect(copyChoice).toBeTruthy()
      const offeredIds = gB.offered()
      expect(offeredIds).toContain('bear')
      expect(offeredIds).not.toContain('thopter')
    })

    it('6. Veteran Soldier: creates tokens for all opponents simultaneously so Peregrin Took adds 1 Food total (CR 701.6)', () => {
      const g: any = familyTable(cards)
      g.seats.push({
        ...structuredClone(g.seats[1]),
        id: 3,
        playerName: 'Seat 3',
        resumeToken: 'seat-3',
        battlefieldCards: [],
        handCards: [],
        graveyardCards: [],
        exileCards: [],
        mainDeck: [],
        lifeTotal: g.seats[1].lifeTotal,
      })
      const cmd = g.put(1, 'Isamaru, Hound of Konda', 'cmd')
      g.seats[0].commanderCard = { id: cmd.id }
      g.put(1, 'Veteran Soldier', 'vet')
      g.put(1, 'Peregrin Took', 'pippin')
      refreshBattlefieldRuleEffects(g.seats, g.state)

      g.attack('cmd')
      g.pass(3)
      g.drain()

      const soldiers = g.tokens(1, 'Soldier')
      const foods = g.tokens(1, 'Food')
      expect(soldiers).toHaveLength(2)
      expect(foods).toHaveLength(1)
      const defenders = (g.state.attackers ?? [])
        .filter((a: any) => soldiers.some((s: any) => s.id === a.cardId))
        .map((a: any) => a.defenderSeatId)
        .sort()
      expect(defenders).toEqual([2, 3])
    })

    it('7. Pirated Copy: copying a face-down creature stays nameless and still triggers on its own combat damage (CR 708.2a, 201.2a)', () => {
      const g: any = familyTable(cards)
      const morphed = g.put(2, 'Grizzly Bears', 'morph-1')
      morphed.isMorphedFaceDown = true
      const otherMorph = g.put(1, 'Serra Angel', 'morph-2')
      otherMorph.isMorphedFaceDown = true
      for (let i = 0; i < 4; i += 1) g.put(1, 'Island', `draw-${i}`, 'mainDeck')

      g.run('Pirated Copy', {}, {}, [['morph-1']])
      const piratedId = 'Pirated Copy-spell'
      const pirated = g.find(piratedId)
      expect(pirated).toBeDefined()
      expect(pirated.hasNoName).toBe(true)
      expect(currentName(pirated)).toBeNull()
      expect(pirated.type_line).toMatch(/\bPirate\b/)
      expect(Number(pirated.power)).toBe(2)
      expect(Number(pirated.toughness)).toBe(2)

      // Attack with both the nameless Pirated Copy and the other face-down creature on the next turn.
      g.state.turnNumber = (g.state.turnNumber ?? 1) + 1
      pirated.enteredTurnNumber = g.state.turnNumber - 1
      otherMorph.enteredTurnNumber = g.state.turnNumber - 1
      delete pirated.controlledTurnNumber
      delete otherMorph.controlledTurnNumber
      const handBefore = g.seats[0].handCards.length
      g.attack(piratedId, 'morph-2')
      g.dealCombatDamage()

      // Only Pirated Copy itself should trigger (1 trigger -> 1 card drawn), NOT the other nameless face-down creature.
      const drawTriggers = (g.state.stack ?? []).filter((s: any) => s.kind === 'triggeredAbility')
      expect(drawTriggers).toHaveLength(1)
      g.drain()
      expect(g.seats[0].handCards.length).toBe(handBefore + 1)
    })
  })
})
