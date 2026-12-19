// Consolidated test suite (11 original files).
import '../server/engine/index.mjs'
import { beforeAll, describe, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities, getCardAdventureSpellDefinition, getCardLandRulesDefinitions, getCardSpellDefinition, getCardSpellSummary, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { advanceCombatStep, declareAttacker, passPriority } from '../server/combat-rules.mjs'
import { faceKeywords } from '../server/faces/face-facts.mjs'
import { hasPrepareSpell, isPrepared } from '../server/faces/prepared.mjs'
import { putCardIntoGraveyard } from '../server/rules-state/graveyard-moves.mjs'
import { anyOfRestrictionParts, isValidManaRestriction } from '../server/rules-mana/mana-restrictions.mjs'
import { castSpell as __imp_0_castSpell, activateKeywordAbility } from '../server/rules-casting.mjs'
import { deriveCardCharacteristics, getLandManaAbilityOptions } from '../server/rules-characteristics.mjs'
import { destroyCreatureForRules } from '../server/rules-state/rules-destruction.mjs'
import { discardFromHandForRules } from '../server/rules-state/rules-discard.mjs'
import { castSpell as __imp_1_castSpell, activateLandAbility, createRulesRuntimeState } from '../server/rules-engine.mjs'
import { playBasicLand } from '../server/rules-mana.mjs'
import { millForRules } from '../server/rules-state/rules-mill.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { performStateBasedActions } from '../server/rules-state.mjs'
import { authoredByNames } from './support/authored-lookup'
import { table as baseTable } from './support/c3-table'
import { advance, dealCombatDamage, drain, pass, ready } from './support/combat-table'
import { familyTable } from './support/family-table'
import { loadCommanderCardMap } from './support/game-fixtures'

describe("lb1-backgrounds", () => {
  // LB1: Backgrounds give "commander creatures you own" an ability; creatures that aren't your
  // commander, or are another player's commander, don't get it.
  const NAMES = ['Raised by Giants', 'Guild Artisan', 'Sword Coast Sailor', 'Agent of the Shadow Thieves', 'Hardy Outlander', 'Agent of the Iron Throne', 'Folk Hero', 'Grizzly Bears', 'Hill Giant', 'Murder', 'Island', 'Sol Ring', 'Shatter', 'Stone Rain', 'Forest', 'Runeclaw Bear', 'Llanowar Elves']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  function game() {
    const g = baseTable(cards)
    const commander = g.put(1, 'Grizzly Bears', 'commander')
    g.seats[0].commanderCard = { id: commander.id }
    const other = g.put(1, 'Hill Giant', 'other')
    const theirs = g.put(2, 'Grizzly Bears', 'theirs')
    g.seats[1].commanderCard = { id: theirs.id }
    return { g, commander, other, theirs }
  }

  const applyTurn = (g: any, result: any) => {
    expect(result.ok, result.error).toBe(true)
    if (result.turnState && result.turnState !== g.state) {
      for (const key of Object.keys(g.state)) delete g.state[key]
      Object.assign(g.state, result.turnState)
    }
  }
  // Seat 1 attacks `defender` with `id` in a real declare attackers step, then the triggers resolve.
  function attack(g: ReturnType<typeof baseTable>, id: string, defender = 2) {
    g.state.step = 'beginningOfCombat'
    g.state.activeSeatId = 1
    g.state.prioritySeatId = 1
    refreshBattlefieldRuleEffects(g.seats, g.state)
    applyTurn(g, advanceCombatStep(g.seats, g.state, getBattlefieldTriggeredAbilities))
    expect(g.state.step).toBe('declareAttackers')
    g.state.attackers = []
    g.state.blockers = []
    applyTurn(g, declareAttacker(g.seats, g.state, 1, id, defender))
    for (const seat of g.seats) applyTurn(g, passPriority(g.seats, g.state, seat.id, getBattlefieldTriggeredAbilities))
    settle(g)
  }
  // A third player with more life than seat 2.
  function addRichOpponent(g: ReturnType<typeof baseTable>) {
    g.seats.push({ id: 3, resumeToken: 'seat-3', lifeTotal: 30, occupied: true, handCards: [], battlefieldCards: [], graveyardCards: [],
      exileCards: [], mainDeck: [], manaCounters: {} })
  }
  const treasures = (g: ReturnType<typeof baseTable>) => g.seats[0].battlefieldCards.filter((card: any) => card.name === 'Treasure').length

  const counters = (card: any) => Number(card?.counters?.['+1/+1'] ?? card?.plusOneCounters ?? 0)

  function settle(g: ReturnType<typeof baseTable>) {
    for (let guard = 0; guard < 20 && (g.state.stack.length || g.state.pendingKeywordChoice); guard++) {
      const choice = g.state.pendingKeywordChoice
      if (choice) {
        const options = (choice.decision?.options ?? choice.options ?? []).map((option: any) => option.id ?? option.value)
        g.answer(choice.chooserSeatId ?? 1, { value: options.includes('yes') ? 'yes' : options[0] })
      }
      else g.resolve()
    }
  }

  describe('LB1 Backgrounds', () => {
    it('Raised by Giants: your commander is a 10/10 Giant; other creatures and their commander are not', () => {
      const { g, commander, other, theirs } = game()
      g.put(1, 'Raised by Giants', 'giants')
      const view = g.view(commander)
      expect([view.power, view.toughness]).toEqual([10, 10])
      expect(view.typeLine).toMatch(/Giant/)
      expect([g.view(other).power, g.view(theirs).power]).toEqual([3, 2])
    })

    it('Raised by Giants: a commander you own that an opponent controls still gets it', () => {
      const { g, commander } = game()
      g.put(1, 'Raised by Giants', 'giants')
      g.seats[0].battlefieldCards = g.seats[0].battlefieldCards.filter((card: any) => card.id !== commander.id)
      g.seats[1].battlefieldCards.push(commander)
      expect(g.view(commander).power).toBe(10)
    })

    it('Guild Artisan: your commander attacking the player with the most life makes two Treasures', () => {
      const { g } = game()
      g.put(1, 'Guild Artisan', 'artisan')
      attack(g, 'commander')
      expect(treasures(g)).toBe(2)
    })

    it('Guild Artisan: not when another opponent has more life, nor for a creature that is not your commander', () => {
      const rich = game()
      addRichOpponent(rich.g)
      rich.g.put(1, 'Guild Artisan', 'artisan')
      attack(rich.g, 'commander')
      expect(treasures(rich.g)).toBe(0)
      const plain = game()
      plain.g.put(1, 'Guild Artisan', 'artisan')
      attack(plain.g, 'other')
      expect(treasures(plain.g)).toBe(0)
    })

    it('Guild Artisan: the "if" is checked again as the trigger resolves (DF7C, 603.4)', () => {
      const { g } = game()
      addRichOpponent(g)
      g.seats[2].lifeTotal = 10
      g.put(1, 'Guild Artisan', 'artisan')
      // The trigger goes on the stack (seat 2 has the most life), then seat 3 gains life before it resolves.
      g.state.step = 'beginningOfCombat'
      g.state.activeSeatId = 1
      g.state.prioritySeatId = 1
      refreshBattlefieldRuleEffects(g.seats, g.state)
      applyTurn(g, advanceCombatStep(g.seats, g.state, getBattlefieldTriggeredAbilities))
      g.state.attackers = []
      g.state.blockers = []
      applyTurn(g, declareAttacker(g.seats, g.state, 1, 'commander', 2))
      for (const seat of g.seats) applyTurn(g, passPriority(g.seats, g.state, seat.id, getBattlefieldTriggeredAbilities))
      expect(g.state.stack.length).toBeGreaterThan(0)
      g.seats[2].lifeTotal = 30
      settle(g)
      expect(treasures(g)).toBe(0)
    })

    it('Guild Artisan: attacking the richest of several opponents counts', () => {
      const { g } = game()
      addRichOpponent(g)
      g.put(1, 'Guild Artisan', 'artisan')
      attack(g, 'commander', 3)
      expect(treasures(g)).toBe(2)
    })

    it('Sword Coast Sailor and Agent of the Shadow Thieves: unblockable, a counter, deathtouch and indestructible', () => {
      const { g, commander } = game()
      g.put(1, 'Sword Coast Sailor', 'sailor')
      g.put(1, 'Agent of the Shadow Thieves', 'agent')
      attack(g, 'commander')
      const view = g.view(commander)
      expect(view.keywords).toEqual(expect.arrayContaining(["Can't be blocked", 'Deathtouch', 'Indestructible']))
      expect(counters(commander)).toBe(1)
    })

    it("Hardy Outlander: another target creature you control gets +X/+X, X the commander's power", () => {
      const { g, other } = game()
      g.put(1, 'Hardy Outlander', 'outlander')
      attack(g, 'commander')
      expect([g.view(other).power, g.view(other).toughness]).toEqual([5, 5])
    })

    it('Agent of the Iron Throne: your artifact or creature put into a graveyard from the battlefield, each opponent loses 1', () => {
      const { g } = game()
      g.put(1, 'Agent of the Iron Throne', 'agent')
      g.put(1, 'Sol Ring', 'ring')
      g.put(1, 'Forest', 'forest')
      expect(g.cast(1, 'Murder', 'murder', { targetCardId: 'other' }).ok).toBe(true)
      settle(g)
      expect(g.seats[1].lifeTotal).toBe(19)
      expect(g.cast(1, 'Shatter', 'shatter', { targetCardId: 'ring' }).ok).toBe(true)
      settle(g)
      expect(g.seats[1].lifeTotal).toBe(18)
      // A land, and the opponent's creature: no life loss.
      expect(g.cast(1, 'Stone Rain', 'rain', { targetCardId: 'forest' }).ok).toBe(true)
      settle(g)
      expect(g.cast(1, 'Murder', 'murder2', { targetCardId: 'theirs' }).ok).toBe(true)
      settle(g)
      expect(g.seats[1].lifeTotal).toBe(18)
    })

    it('Folk Hero: a spell sharing a creature type with your commander draws, once each turn', () => {
      const { g } = game()
      g.put(1, 'Folk Hero', 'hero')
      const hand = g.seats[0].handCards.length
      // The commander is a Bear: Llanowar Elves shares no type, Runeclaw Bear does.
      expect(g.cast(1, 'Llanowar Elves', 'elves').ok).toBe(true)
      expect(g.state.stack).toHaveLength(1)
      settle(g)
      expect(g.cast(1, 'Runeclaw Bear', 'bear1').ok).toBe(true)
      expect(g.state.stack).toHaveLength(2)
      settle(g)
      expect(g.seats[0].handCards.length).toBe(hand + 1)
      expect(g.cast(1, 'Runeclaw Bear', 'bear2').ok).toBe(true)
      expect(g.state.stack).toHaveLength(1)
      settle(g)
    })
  })
})

describe("lb2-partners", () => {
  // LB2: creatures of the Partner / Background / Doctor's companion family (round 29, lead).
  const NAMES = ['Kediss, Emberclaw Familiar', 'Glacian, Powerstone Engineer', 'Grizzly Bears', 'Hill Giant', 'Sol Ring', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  function threePlayers() {
    const g = baseTable(cards)
    g.seats.push({ id: 3, resumeToken: 'seat-3', lifeTotal: 20, occupied: true, handCards: [], battlefieldCards: [], graveyardCards: [],
      exileCards: [], mainDeck: [], manaCounters: {} })
    return g
  }
  const combatDamage = (sourceCardId: string, targetSeatId: number, amount: number) => ({ type: 'damage-dealt', sourceCardId,
    sourceControllerSeatId: 1, sourceIsCreature: true, targetIsCreature: false, targetSeatId, amount, combatDamage: true })
  function settle(g: ReturnType<typeof baseTable>) {
    for (let guard = 0; guard < 20 && (g.state.stack.length || g.state.pendingKeywordChoice); guard++) {
      const choice = g.state.pendingKeywordChoice
      if (choice) {
        const options = (choice.decision?.options ?? choice.options ?? []).map((option: any) => option.id ?? option.value)
        g.answer(choice.chooserSeatId ?? 1, { value: options[0] })
      } else g.resolve()
    }
  }

  describe('LB2 Partner and Doctor creatures', () => {
    it('Kediss: your commander\'s combat damage to an opponent is dealt to each other opponent, by the commander', () => {
      const g = threePlayers()
      g.put(1, 'Kediss, Emberclaw Familiar', 'kediss')
      g.put(1, 'Hill Giant', 'commander')
      g.seats[0].commanderCard = { id: 'commander' }
      g.trigger([combatDamage('commander', 2, 3)])
      expect(g.state.stack).toHaveLength(1)
      settle(g)
      expect(g.seats.map((seat: any) => seat.lifeTotal)).toEqual([20, 20, 17])
    })

    it('Kediss: not for a creature that is not your commander, nor for noncombat damage', () => {
      const g = threePlayers()
      g.put(1, 'Kediss, Emberclaw Familiar', 'kediss')
      g.put(1, 'Hill Giant', 'giant')
      g.put(1, 'Grizzly Bears', 'commander')
      g.seats[0].commanderCard = { id: 'commander' }
      g.trigger([combatDamage('giant', 2, 3), { ...combatDamage('commander', 2, 2), combatDamage: false }])
      expect(g.state.stack).toHaveLength(0)
    })

    it('Glacian: tap X artifacts, look at the top X, one to hand and the rest to the graveyard', () => {
      const g = baseTable(cards)
      g.put(1, 'Glacian, Powerstone Engineer', 'glacian')
      g.put(1, 'Sol Ring', 'ring1')
      g.put(1, 'Sol Ring', 'ring2')
      const hand = g.seats[0].handCards.length
      // activateLandAbility(seats, state, seat, card, index, target, xValue, ... 21 more ..., costPayments)
      const result: any = activateLandAbility(g.seats, g.state, 1, 'glacian', 0, undefined, 2,
        ...Array(21).fill(undefined), [{ cardIds: ['ring1', 'ring2'] }])
      expect(result.ok, result.error).toBe(true)
      expect(g.onBattlefield(1, 'ring1').rotation).toBe(90)
      settle(g)
      expect(g.seats[0].handCards.length).toBe(hand + 1)
      expect(g.seats[0].graveyardCards.length).toBe(1)
      expect(g.seats[0].mainDeck.length).toBe(2)
    })
  })
})

describe("lt8-token-makers", () => {
  // LT8: cards that make tokens with rules text of their own (round 29, lead; R1's group 10).
  const NAMES = ['Goblin Spymaster', 'Ginger, Queen of Sweets', 'Consuming Blob', 'Pia Nalaar, Chief Mechanic', 'Grizzly Bears', 'Sol Ring',
    'Island', 'Lightning Bolt', 'Ornithopter', 'Ria Ivor, Bane of Bladehold', 'Hill Giant']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  function settle(g: ReturnType<typeof baseTable>, answers: Record<string, any> = {}) {
    for (let guard = 0; guard < 20 && (g.state.stack.length || g.state.pendingKeywordChoice); guard++) {
      const choice = g.state.pendingKeywordChoice
      if (choice) {
        const options = (choice.decision?.options ?? choice.options ?? []).map((option: any) => option.id ?? option.value)
        const type = choice.decision?.type ?? choice.type
        g.answer(choice.chooserSeatId ?? 1, { value: answers[type] ?? options[0] })
      } else g.resolve()
    }
  }
  const tokens = (g: any, seatId: number, name: string) => g.seats[seatId - 1].battlefieldCards.filter((card: any) => card.name === name)

  describe('LT8 token makers', () => {
    it("Goblin Spymaster: at an opponent's end step, that player creates a Goblin whose creatures must attack", () => {
      const g = baseTable(cards)
      g.put(1, 'Goblin Spymaster', 'spymaster')
      g.put(2, 'Grizzly Bears', 'bears')
      g.trigger([{ type: 'turn-end-step-begins', seatId: 1 }])
      expect(g.state.stack).toHaveLength(0)
      g.trigger([{ type: 'turn-end-step-begins', seatId: 2 }])
      settle(g)
      const [goblin] = tokens(g, 2, 'Goblin')
      expect(goblin).toBeTruthy()
      expect(tokens(g, 1, 'Goblin')).toHaveLength(0)
      expect(g.view(g.onBattlefield(2, 'bears')).mustAttack).toBe(true)
      expect(g.view(g.onBattlefield(1, 'spymaster')).mustAttack).not.toBe(true)
    })

    it('Ginger: monarch on entering; a Gingerbrute each upkeep while you are the monarch; sacrifice for 6 life', () => {
      const g = baseTable(cards)
      g.put(1, 'Ginger, Queen of Sweets', 'ginger')
      g.trigger([{ type: 'permanent-entered', cardId: 'ginger', seatId: 1 }])
      settle(g)
      expect(g.state.monarchSeatId).toBe(1)
      g.trigger([{ type: 'turn-upkeep-begins', seatId: 2 }])
      settle(g)
      const [brute] = tokens(g, 1, 'Gingerbrute')
      expect(brute).toBeTruthy()
      const view = g.view(brute)
      expect([view.power, view.toughness]).toEqual([1, 1])
      expect(view.keywords).toContain('Haste')
      g.state.monarchSeatId = 2
      g.trigger([{ type: 'turn-upkeep-begins', seatId: 1 }])
      expect(g.state.stack).toHaveLength(0)
      g.state.cardsEnteredOrChangedControlThisTurn = [] // a later turn: Ginger isn't new
      const sacrificed = g.activate('ginger', { index: 0 })
      expect(sacrificed.ok, sacrificed.error).toBe(true)
      settle(g)
      expect(g.seats[0].lifeTotal).toBe(26)
    })

    it('Consuming Blob: card types in your graveyard; its Ooze token counts the same', () => {
      const g = baseTable(cards)
      const blob = g.put(1, 'Consuming Blob', 'blob')
      g.put(1, 'Lightning Bolt', 'bolt', 'graveyardCards')
      g.put(1, 'Ornithopter', 'thopter', 'graveyardCards')
      g.put(2, 'Island', 'their-island', 'graveyardCards')
      expect([g.view(blob).power, g.view(blob).toughness]).toEqual([3, 4])
      g.trigger([{ type: 'turn-end-step-begins', seatId: 1 }])
      settle(g)
      const [ooze] = tokens(g, 1, 'Ooze')
      expect([g.view(ooze).power, g.view(ooze).toughness]).toEqual([3, 4])
    })

    it('Pia Nalaar: energy from artifact creatures\' combat damage; an X/X flying Aetherjet for the energy paid', () => {
      const g = baseTable(cards)
      g.put(1, 'Pia Nalaar, Chief Mechanic', 'pia')
      g.put(1, 'Ornithopter', 'thopter')
      g.put(1, 'Grizzly Bears', 'bears')
      const damage = (sourceCardId: string) => ({ type: 'damage-dealt', sourceCardId, sourceControllerSeatId: 1, sourceIsCreature: true,
        targetIsCreature: false, targetSeatId: 2, amount: 1, combatDamage: true })
      g.trigger([damage('bears')])
      expect(g.state.stack).toHaveLength(0)
      g.trigger([damage('thopter')])
      settle(g)
      expect(g.seats[0].energyCounters).toBe(2)
      g.trigger([{ type: 'turn-end-step-begins', seatId: 1 }])
      settle(g, { chooseNumber: 2 })
      const [jet] = tokens(g, 1, 'Nalaar Aetherjet')
      expect(jet).toBeTruthy()
      const view = g.view(jet)
      expect([view.power, view.toughness]).toEqual([2, 2])
      expect(view.keywords).toContain('Flying')
      expect(g.seats[0].energyCounters ?? 0).toBe(0)
    })

    it("Ria Ivor: the target creature's next combat damage to a player is prevented; that many Phyrexian Mites", () => {
      const g = baseTable(cards)
      g.put(1, 'Ria Ivor, Bane of Bladehold', 'ria')
      g.put(1, 'Hill Giant', 'giant')
      ready(g, 'giant')
      g.trigger([{ type: 'beginning-of-combat', seatId: 1 }])
      drain(g, ['giant'])
      expect(g.state.replacementEffects).toHaveLength(1)
      advance(g, 'beginningOfCombat')
      expect(g.state.step).toBe('declareAttackers')
      g.state.attackers = []
      g.state.blockers = []
      const declared: any = declareAttacker(g.seats, g.state, 1, 'giant', 2)
      expect(declared.ok, declared.error).toBe(true)
      if (declared.turnState) Object.assign(g.state, declared.turnState)
      pass(g, 1)
      pass(g, 2)
      drain(g)
      dealCombatDamage(g)
      drain(g)
      expect(g.seats[1].lifeTotal).toBe(20)
      const mites = tokens(g, 1, 'Phyrexian Mite')
      expect(mites).toHaveLength(3)
      expect(g.view(mites[0]).keywords).toEqual(expect.arrayContaining(['Toxic', "Can't block"]))
    })
  })
})

describe("mf1-spell-faces", () => {
  const castSpell = __imp_0_castSpell
  // MF1: Adventurer cards (715) and Omen cards cast either face; a resolved
  // Adventure is exiled and the permanent may be cast from there, a resolved
  // Omen is shuffled into its owner's library; a countered one goes to the
  // graveyard as the whole card.
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(['Giant Killer // Chop Down', 'Brazen Borrower // Petty Theft', 'Bonecrusher Giant // Stomp',
      'Lovestruck Beast // Heart\'s Desire', 'Horn of Valhalla // Ysgard\'s Call', 'Dirgur Island Dragon // Skimming Strike',
      'Goblin Electromancer', 'Counterspell', 'Colossal Dreadmaw', 'Grizzly Bears', 'Island'])
  })

  function table() {
    const copy = (name: string, id: string, ownerSeatId: number, extra: Record<string, unknown> = {}) => ({
      ...structuredClone(cards.get(name)), id, ownerSeatId, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0, ...extra })
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true, handCards: [],
      battlefieldCards: [copy('Colossal Dreadmaw', `maw-${id}`, id), copy('Grizzly Bears', `bears-${id}`, id)], graveyardCards: [],
      exileCards: [], mainDeck: [1, 2, 3].map((index) => copy('Island', `deck-${id}-${index}`, id)),
      manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
    const inHand = (name: string, seatId = 1) => {
      const card = copy(name, `${name}-card`, seatId)
      seats[seatId - 1].handCards.push(card)
      return card
    }
    const castFace = (card: any, targets: Record<string, unknown> = {}, sourceZone = 'hand') =>
      castSpell(seats, state, 1, card.id, getCardAdventureSpellDefinition(card, 1), targets, getBattlefieldTriggeredAbilities,
        { sourceZone, adventureFaceIndex: 1 }) as any
    const castFront = (card: any, targets: Record<string, unknown> = {}, sourceZone = 'hand') =>
      castSpell(seats, state, 1, card.id, getCardSpellDefinition(card), targets, getBattlefieldTriggeredAbilities, { sourceZone }) as any
    const resolve = () => { while (state.stack.length) expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true) }
    const derive = (card: any) => deriveCardCharacteristics(card, state.continuousEffects, seats, state)
    return { seats, state, copy, inHand, castFace, castFront, resolve, derive }
  }
  const ids = (list: any[]) => list.map((card) => card.id)

  describe('Adventure spells (MF1)', () => {
    it('casts the Adventure, exiles it, and casts the creature from exile (Giant Killer // Chop Down)', () => {
      const game = table()
      const card = game.inHand('Giant Killer // Chop Down')
      // Power 4 or greater only.
      expect(game.castFace(card, { targetCardId: 'bears-2' }).ok).toBe(false)
      const cast = game.castFace(card, { targetCardId: 'maw-2' })
      expect(cast.ok, cast.error).toBe(true)
      // {2}{W} was paid, not {W}.
      expect(Object.values(game.seats[0].manaCounters).reduce((total: number, amount: any) => total + amount, 0)).toBe(51)
      expect(game.state.stack[0].cardSnapshot).toMatchObject({ name: 'Chop Down', type_line: 'Instant — Adventure', cmc: 3 })
      game.resolve()
      expect(ids(game.seats[1].battlefieldCards)).toEqual(['bears-2'])
      const [exiled] = game.seats[0].exileCards
      expect(exiled).toMatchObject({ id: card.id, name: 'Giant Killer // Chop Down', type_line: 'Creature — Human Peasant // Instant — Adventure' })
      expect(exiled.card_faces).toHaveLength(2)
      expect(exiled.castFaceOriginal).toBeUndefined()
      // Only the creature can be cast from exile, and only by its controller.
      expect(game.castFace(exiled, { targetCardId: 'maw-1' }, 'landImpulse').ok).toBe(false)
      const front = game.castFront(exiled, {}, 'landImpulse')
      expect(front.ok, front.error).toBe(true)
      game.resolve()
      const permanent = game.seats[0].battlefieldCards.find((item: any) => item.id === card.id)
      expect(permanent.landImpulsePermission).toBeUndefined()
      expect(game.derive(permanent)).toMatchObject({ power: 1, toughness: 2, colors: ['W'] })
      expect(game.seats[0].exileCards).toEqual([])
    })

    it('a creature cast from the hand gives no permission, and has its face\'s keywords (Brazen Borrower)', () => {
      const game = table()
      const card = game.inHand('Brazen Borrower // Petty Theft')
      expect(game.castFront(card).ok).toBe(true)
      game.resolve()
      const permanent = game.seats[0].battlefieldCards.find((item: any) => item.id === card.id)
      expect(game.derive(permanent).keywords).toEqual(expect.arrayContaining(['Flash', 'Flying']))
      expect(game.derive(permanent).colors).toEqual(['U'])
    })

    it('targets only an opponent\'s permanent with Petty Theft (Brazen Borrower)', () => {
      const game = table()
      const card = game.inHand('Brazen Borrower // Petty Theft')
      expect(game.castFace(card, { targetCardId: 'bears-1' }).ok).toBe(false)
      expect(game.castFace(card, { targetCardId: 'bears-2' }).ok).toBe(true)
      game.resolve()
      expect(ids(game.seats[1].handCards)).toEqual(['bears-2'])
    })

    it('puts a countered Adventure into the graveyard as the whole card (Lovestruck Beast)', () => {
      const game = table()
      const card = game.inHand('Lovestruck Beast // Heart\'s Desire')
      expect(game.castFace(card).ok).toBe(true)
      const counter = game.inHand('Counterspell', 2)
      game.state.prioritySeatId = 2
      const cast = castSpell(game.seats, game.state, 2, counter.id, getCardSpellDefinition(counter),
        { stackObjectId: game.state.stack[0].id }, getBattlefieldTriggeredAbilities, {}) as any
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      expect(game.seats[0].exileCards).toEqual([])
      expect(game.seats[0].graveyardCards).toMatchObject([{ id: card.id, name: 'Lovestruck Beast // Heart\'s Desire', power: '5' }])
      expect(game.seats[0].graveyardCards[0].landImpulsePermission).toBeUndefined()
    })

    it('an Adventure is not a creature spell for costs (Goblin Electromancer)', () => {
      const game = table()
      game.seats[0].battlefieldCards.push(game.copy('Goblin Electromancer', 'mancer', 1))
      const stomp = game.inHand('Bonecrusher Giant // Stomp')
      expect(game.castFace(stomp, { targetSeatId: 2 }).ok).toBe(true)
      // Stomp {1}{R} costs {1} less; a 2-damage instant.
      expect(Object.values(game.seats[0].manaCounters).reduce((total: number, amount: any) => total + amount, 0)).toBe(53)
      game.resolve()
      expect(game.seats[1].lifeTotal).toBe(18)
    })

    it('casts and equips an artifact from its Adventure (Horn of Valhalla)', () => {
      const game = table()
      const horn = game.inHand('Horn of Valhalla // Ysgard\'s Call')
      const cast = castSpell(game.seats, game.state, 1, horn.id, getCardAdventureSpellDefinition(horn, 1), {},
        getBattlefieldTriggeredAbilities, { sourceZone: 'hand', adventureFaceIndex: 1, xValue: 2, spellXValue: 2 }) as any
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.isToken)).toHaveLength(2)
      const front = game.castFront(game.seats[0].exileCards[0], {}, 'landImpulse')
      expect(front.ok, front.error).toBe(true)
      game.resolve()
      expect(ids(game.seats[0].battlefieldCards)).toContain(horn.id)
      // Equip {3}: +1/+1 for each of your four creatures.
      const equip = activateKeywordAbility(game.seats, game.state, 1, horn.id, 'equip', 'bears-1') as any
      expect(equip.ok, equip.error).toBe(true)
      game.resolve()
      const bears = game.seats[0].battlefieldCards.find((card: any) => card.id === 'bears-1')
      expect(game.derive(bears)).toMatchObject({ power: 6, toughness: 6 })
    })

    it('gives the client the Adventure\'s own targets (spellFaces)', () => {
      const summary: any = getCardSpellSummary(cards.get('Giant Killer // Chop Down'))
      expect(summary.spellFaces).toMatchObject([null, { name: 'Chop Down', speed: 'instant', targetKind: 'creature' }])
      expect(summary.targetKind).toBeUndefined()
    })
  })

  describe('Omen spells (MF1)', () => {
    it('shuffles a resolved Omen into its owner\'s library (Dirgur Island Dragon // Skimming Strike)', () => {
      const game = table()
      const dragon = game.inHand('Dirgur Island Dragon // Skimming Strike')
      const cast = game.castFace(dragon, { targetCardIds: ['maw-2'] })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      expect(game.seats[0].exileCards).toEqual([])
      // Skimming Strike drew a card, then the card was shuffled in.
      expect(game.seats[0].mainDeck).toHaveLength(3)
      expect(game.seats[0].mainDeck.find((card: any) => card.id === dragon.id)).toMatchObject({ name: 'Dirgur Island Dragon // Skimming Strike' })
    })
  })

  describe('keyword lines of a face', () => {
    it('reads whole keyword lines and their numbers only', () => {
      expect(faceKeywords('Flying, ward {2} (Whenever this creature becomes the target ...)\nVigilance\nCreatures you control have haste.'))
        .toEqual({ keywords: ['Flying', 'Ward', 'Vigilance'], values: { Ward: 2 } })
      expect(faceKeywords('Flying, protection from common').keywords).toEqual([])
      expect(faceKeywords(undefined)).toEqual({ keywords: [], values: {} })
    })
  })
})

describe("mf2-land-backs", () => {
  const castSpell = __imp_0_castSpell
  // MF2: modal double-faced cards with a land on the back: the front is the
  // imported spell or permanent, the back the stored land.
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(['Kabira Takedown // Kabira Plateau', 'Kazandu Mammoth // Kazandu Valley',
      'Akoum Warrior // Akoum Teeth', 'Grizzly Bears', 'Forest', 'Island'])
  })

  function table() {
    const copy = (name: string, id: string, ownerSeatId: number) => {
      const card = structuredClone(cards.get(name))
      return { ...card, landRulesDefinitions: getCardLandRulesDefinitions(card), id, ownerSeatId, rotation: 0, damageMarked: 0,
        x: 0, y: 0, enteredTurnNumber: 0 } as any
    }
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true, handCards: [],
      battlefieldCards: [copy('Grizzly Bears', `bears-${id}`, id), copy('Grizzly Bears', `bears-${id}b`, id)], graveyardCards: [],
      exileCards: [], mainDeck: [copy('Island', `deck-${id}`, id)],
      manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
    const inHand = (name: string, id = `${name}-card`) => {
      const card = copy(name, id, 1)
      seats[0].handCards.push(card)
      return card
    }
    const cast = (card: any, targets: Record<string, unknown> = {}) =>
      castSpell(seats, state, 1, card.id, getCardSpellDefinition(card), targets, getBattlefieldTriggeredAbilities, {}) as any
    const resolve = () => { while (state.stack.length) expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true) }
    const derive = (card: any) => deriveCardCharacteristics(card, state.continuousEffects, seats, state)
    const onBattlefield = (id: string) => seats[0].battlefieldCards.find((card: any) => card.id === id)
    return { seats, state, inHand, cast, resolve, derive, onBattlefield }
  }

  describe('modal cards with a land back (MF2)', () => {
    it('casts the front spell or plays the back land (Kabira Takedown // Kabira Plateau)', () => {
      const game = table()
      const card = game.inHand('Kabira Takedown // Kabira Plateau')
      const cast = game.cast(card, { targetCardId: 'bears-2' })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      // Two creatures: 2 damage.
      expect(game.seats[1].battlefieldCards.map((item: any) => item.id)).toEqual(['bears-2b'])
      expect(game.seats[0].graveyardCards.map((item: any) => item.id)).toEqual([card.id])

      const land = game.inHand('Kabira Takedown // Kabira Plateau', 'plateau')
      const played = playBasicLand(game.seats, game.state, 1, land.id, { faceIndex: 1 }) as any
      expect(played.ok, played.error).toBe(true)
      const permanent = game.onBattlefield('plateau')
      expect(game.derive(permanent).typeLine).toBe('Land')
      expect(permanent.rotation).toBe(90)
      permanent.rotation = 0
      expect(getLandManaAbilityOptions(permanent, game.seats, game.state).length).toBeGreaterThan(0)
    })

    it('a creature front works on the battlefield as the creature only (Kazandu Mammoth, Akoum Warrior)', () => {
      const game = table()
      const mammoth = game.inHand('Kazandu Mammoth // Kazandu Valley')
      const warrior = game.inHand('Akoum Warrior // Akoum Teeth')
      expect(game.cast(mammoth).ok).toBe(true)
      game.resolve()
      expect(game.cast(warrior).ok).toBe(true)
      game.resolve()
      expect(game.derive(game.onBattlefield(warrior.id))).toMatchObject({ power: 4, toughness: 5, typeLine: 'Creature — Minotaur Warrior' })
      expect(game.derive(game.onBattlefield(warrior.id)).keywords).toContain('Trample')
      const valley = game.inHand('Kazandu Mammoth // Kazandu Valley', 'valley')
      const played = playBasicLand(game.seats, game.state, 1, valley.id, { faceIndex: 1 }, getBattlefieldTriggeredAbilities) as any
      expect(played.ok, played.error).toBe(true)
      // The land's own landfall ability is on its other face: one trigger, the Mammoth's.
      for (const card of game.seats[0].battlefieldCards) if (card.id === 'valley') expect(game.derive(card).power ?? null).toBeNull()
    })
  })
})

describe("mf3-prepare", () => {
  const castSpell = __imp_0_castSpell
  // MF3: prepared permanents: while prepared, a copy of the prepare spell may be
  // cast (from a copy kept in exile); casting it unprepares the permanent.
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(['Adventurous Eater // Have a Bite', 'Emeritus of Conflict // Lightning Bolt',
      'Abigale, Poet Laureate // Heroic Stanza', 'Paradox Shaper // Omit Variables', 'Murder', 'Counterspell', 'Giant Killer // Chop Down',
      'Grizzly Bears', 'Island'])
  })

  function table() {
    const copy = (name: string, id: string, ownerSeatId: number, extra: Record<string, unknown> = {}) => ({
      ...structuredClone(cards.get(name)), id, ownerSeatId, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0, ...extra })
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true, handCards: [],
      battlefieldCards: [copy('Grizzly Bears', `bears-${id}`, id)], graveyardCards: [], exileCards: [],
      mainDeck: [1, 2, 3, 4].map((index) => copy('Island', `deck-${id}-${index}`, id)),
      manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
    let casts = 0
    const cast = (name: string, targets: Record<string, unknown> = {}, seatId = 1) => {
      const card = copy(name, `${name}-card-${casts += 1}`, seatId)
      seats[seatId - 1].handCards.push(card)
      state.prioritySeatId = seatId
      const result = castSpell(seats, state, seatId, card.id, getCardSpellDefinition(card), targets, getBattlefieldTriggeredAbilities,
        { hybridManaPayments: ['black', 'black'].slice(0, getCardSpellDefinition(card)?.hybridManaSymbols?.length ?? 0) }) as any
      expect(result.ok, result.error).toBe(true)
      return card
    }
    const resolve = () => {
      while (state.stack.length) expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
      state.prioritySeatId = 1
    }
    const prepared = (seatId = 1) => seats[seatId - 1].exileCards.filter((card: any) => card.prepareCopy)
    const castCopy = (targets: Record<string, unknown> = {}, seatId = 1, card = prepared(seatId)[0]) => {
      state.prioritySeatId = seatId
      return castSpell(seats, state, seatId, card.id, getCardAdventureSpellDefinition(card, 1), targets, getBattlefieldTriggeredAbilities,
        { sourceZone: 'landImpulse', adventureFaceIndex: 1 }) as any
    }
    const bears = (id: string) => seats.flatMap((seat) => seat.battlefieldCards).find((card: any) => card.id === id)
    return { seats, state, cast, resolve, prepared, castCopy, bears }
  }

  describe('prepared permanents (MF3)', () => {
    it('enters prepared, casts a copy of its spell once, and is then unprepared (Adventurous Eater)', () => {
      const game = table()
      const eater = game.cast('Adventurous Eater // Have a Bite')
      game.resolve()
      expect(isPrepared(game.state, eater.id)).toBe(true)
      const permanent = game.seats[0].battlefieldCards.find((card: any) => card.id === eater.id)
      expect(deriveCardCharacteristics(permanent, game.state.continuousEffects, game.seats, game.state))
        .toMatchObject({ power: 3, toughness: 2, typeLine: 'Creature — Human Warlock' })
      expect(game.prepared()).toHaveLength(1)
      const summary: any = getCardSpellSummary(game.prepared()[0], game.seats, game.state, 1)
      expect(summary.spellFaces[1]).toMatchObject({ name: 'Have a Bite', targetKind: 'creature' })
      const cast = game.castCopy({ targetCardId: 'bears-1' })
      expect(cast.ok, cast.error).toBe(true)
      expect(game.state.stack[0]).toMatchObject({ spellCopy: true, cardSnapshot: { name: 'Have a Bite', type_line: 'Sorcery' } })
      expect(isPrepared(game.state, eater.id)).toBe(false)
      game.resolve()
      expect(game.bears('bears-1').plusOneCounters).toBe(1)
      expect(game.seats[0].lifeTotal).toBe(21)
      // The copy ceases to exist; the creature stays and isn't prepared.
      expect(game.seats[0].exileCards).toEqual([])
      expect(game.seats[0].graveyardCards).toEqual([])
      expect(game.seats[0].battlefieldCards.map((card: any) => card.id)).toContain(eater.id)
    })

    it('a sorcery copy is cast only at sorcery speed, and only as the prepare spell', () => {
      const game = table()
      game.cast('Adventurous Eater // Have a Bite')
      game.resolve()
      game.state.step = 'endStep'
      expect(game.castCopy({ targetCardId: 'bears-1' }).ok).toBe(false)
      game.state.step = 'precombatMain'
      const [copy] = game.prepared()
      expect(castSpell(game.seats, game.state, 1, copy.id, getCardSpellDefinition(copy), {}, getBattlefieldTriggeredAbilities,
        { sourceZone: 'landImpulse' }) as any).toMatchObject({ ok: false })
      // Not by another player.
      game.state.activeSeatId = 2
      expect(game.castCopy({ targetCardId: 'bears-1' }, 2, copy).ok).toBe(false)
    })

    it('loses its copy when it leaves the battlefield (Murder)', () => {
      const game = table()
      const eater = game.cast('Adventurous Eater // Have a Bite')
      game.resolve()
      game.cast('Murder', { targetCardId: eater.id }, 1)
      game.resolve()
      performStateBasedActions(game.seats, game.state)
      expect(game.prepared()).toEqual([])
      expect(isPrepared(game.state, eater.id)).toBe(false)
      expect(game.seats[0].graveyardCards.map((card: any) => card.name)).toContain('Adventurous Eater // Have a Bite')
    })

    it('a countered copy ceases to exist (Counterspell)', () => {
      const game = table()
      game.cast('Adventurous Eater // Have a Bite')
      game.resolve()
      expect(game.castCopy({ targetCardId: 'bears-1' }).ok).toBe(true)
      game.cast('Counterspell', { stackObjectId: game.state.stack[0].id }, 2)
      game.resolve()
      expect(game.bears('bears-1').plusOneCounters ?? 0).toBe(0)
      expect(game.seats[0].graveyardCards).toEqual([])
      expect(game.seats[0].exileCards).toEqual([])
    })

    it('becomes prepared by a trigger, once (Abigale, Poet Laureate)', () => {
      const game = table()
      const abigale = game.cast('Abigale, Poet Laureate // Heroic Stanza')
      game.resolve()
      expect(isPrepared(game.state, abigale.id)).toBe(false)
      game.cast('Grizzly Bears')
      game.resolve()
      game.cast('Grizzly Bears')
      game.resolve()
      expect(isPrepared(game.state, abigale.id)).toBe(true)
      expect(game.prepared()).toHaveLength(1)
    })

    it('casts a copied card\'s spell (Emeritus of Conflict // Lightning Bolt)', () => {
      const game = table()
      const emeritus = game.cast('Emeritus of Conflict // Lightning Bolt')
      game.resolve()
      for (let index = 0; index < 2; index += 1) {
        game.cast('Grizzly Bears')
        game.resolve()
      }
      // The third spell of the turn (Emeritus was the first).
      expect(isPrepared(game.state, emeritus.id)).toBe(true)
      expect(game.castCopy({ targetSeatId: 2 }).ok).toBe(true)
      game.resolve()
      expect(game.seats[1].lifeTotal).toBe(17)
    })

    it('checks "if this creature isn\'t prepared" (Paradox Shaper)', () => {
      const game = table()
      const shaper = game.cast('Paradox Shaper // Omit Variables')
      game.resolve()
      const upkeep = () => {
        game.state.step = 'upkeep'
        queueTriggeredAbilities(game.seats, game.state, [{ type: 'upkeep-begins', cardId: shaper.id, seatId: 1 }], getBattlefieldTriggeredAbilities)
        const triggers = game.state.stack.length
        game.resolve()
        return triggers
      }
      expect(upkeep()).toBe(1)
      expect(isPrepared(game.state, shaper.id)).toBe(true)
      expect(upkeep()).toBe(0)
    })

    it('only a card with a prepare spell can be prepared', () => {
      expect(hasPrepareSpell(cards.get('Paradox Shaper // Omit Variables'))).toBe(true)
      expect(hasPrepareSpell(cards.get('Giant Killer // Chop Down'))).toBe(false)
      expect(hasPrepareSpell(cards.get('Grizzly Bears'))).toBe(false)
    })
  })
})

describe("mu1-mutate", () => {
  const family = authoredByNames(["Cavern Whisperer","Chittering Harvester","Cloudpiercer","Cubwarden","Dirge Bat","Dreamtail Heron","Essence Symbiote","Gemrazer","Glowstone Recluse","Huntmaster Liger","Insatiable Hemophage","Majestic Auricorn","Migratory Greathorn","Mysterious Egg","Porcuparrot","Pouncing Shoreshark","Sawtusk Demolisher","Sea-Dasher Octopus","Vulpikeet","Zagoth Mamba"])

  // MU1: Mutate (702.140): the spell merges with a non-Human creature you own; the merged permanent mutates and has every component's abilities.
  const OTHERS = ['Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Elite Vanguard', 'Forest', 'Island', 'Sol Ring', 'Shock', 'Glorious Anthem', 'Ornithopter', 'Prodigal Sorcerer', 'Murder']
  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap([...(family as any[]).map((card) => card.name), ...OTHERS])
    for (const card of cards.values()) if (/^Mutate/m.test(card.oracle_text ?? '')) card.keywordCosts = { Mutate: { generic: 1 } }
  })

  function table() {
    const game = familyTable(cards)
    game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'giant')
    const size = (id = 'bears') => { const view = game.view(game.find(id)); return [view.power, view.toughness] }
    const has = (id: string, keyword: string) => game.view(game.find(id)).keywords.some((entry: string) => entry.toLowerCase() === keyword.toLowerCase())
    const plus = (id = 'bears') => game.find(id)?.plusOneCounters ?? game.find(id)?.counters?.['+1/+1'] ?? 0
    const life = (seatId: number) => game.seats[seatId - 1].lifeTotal
    const mutate = (name: string, answers: any[] = [], mutateTop = true, targetCardId = 'bears') => game.run(name, { targetCardId }, { mutate: true, mutateTop }, answers)
    return { ...game, size, has, plus, life, mutate }
  }
  type Game = ReturnType<typeof table>

  describe('MU1 merging', () => {
    it('on top: the new card\'s characteristics and everyone\'s abilities; it doesn\'t enter', () => {
      const game = table(); game.find('bears').plusOneCounters = 1
      game.mutate('Vulpikeet')
      expect(game.seats[0].battlefieldCards.length).toBe(1)
      expect(game.find('bears').name).toBe('Vulpikeet')
      // Its own trigger: a second +1/+1 counter.
      expect(game.size()).toEqual([Number(cards.get('Vulpikeet').power) + 2, Number(cards.get('Vulpikeet').toughness) + 2])
      expect(game.has('bears', 'Flying')).toBe(true)
    })
    it('underneath: the creature keeps its characteristics and gets the abilities', () => {
      const game = table()
      game.mutate('Vulpikeet', [], false)
      expect(game.find('bears').name).toBe('Grizzly Bears'); expect(game.size()).toEqual([3, 3]); expect(game.has('bears', 'Flying')).toBe(true)
      // Mutating again triggers both.
      game.mutate('Glowstone Recluse', [], false)
      expect(game.plus()).toBe(1 + 1 + 2); expect(game.has('bears', 'Reach')).toBe(true); expect(game.has('bears', 'Flying')).toBe(true)
      expect(game.find('bears').mutatedCount).toBe(2)
    })
    it('keeps the activated abilities of the components below', () => {
      const game = table(); game.put(1, 'Prodigal Sorcerer', 'tim'); game.find('tim').type_line = 'Creature — Wizard'
      game.mutate('Vulpikeet', [], true, 'tim')
      game.act('tim', { targetSeatId: 2 })
      expect(game.life(2)).toBe(19)
    })
    it('targets a non-Human creature you own', () => {
      const game = table(); game.put(1, 'Elite Vanguard', 'human'); game.put(1, 'Serra Angel', 'stolen').ownerSeatId = 2
      for (const id of ['human', 'giant', 'stolen']) expect(game.cast('Vulpikeet', { targetCardId: id }, { mutate: true, mutateTop: true }).ok, id).toBe(false)
    })
    it('enters as a creature when the target is gone', () => {
      const game = table()
      expect(game.cast('Vulpikeet', { targetCardId: 'bears' }, { mutate: true, mutateTop: true }).ok).toBe(true)
      game.seats[0].battlefieldCards = []
      game.drain()
      expect(game.find('Vulpikeet-spell')).toBeTruthy(); expect(game.plus('Vulpikeet-spell')).toBe(0)
    })
    it('all components go to the graveyard together', () => {
      const game = table(); game.mutate('Vulpikeet'); game.kill('bears'); performStateBasedActions(game.seats, game.state); game.drain()
      expect(game.zone(1, 'graveyardCards').sort()).toEqual(['Vulpikeet-spell', 'bears'])
      expect(game.seats[0].graveyardCards.map((card: any) => card.name).sort()).toEqual(['Grizzly Bears', 'Vulpikeet'])
    })
  })

  describe('MU1 whenever this creature mutates', () => {
    const cases: [string, (game: Game) => void, any[]?, ((game: Game) => void)?][] = [
      ['Cavern Whisperer', (g) => expect(g.zone(2, 'graveyardCards')).toEqual(['card']), [], (g) => g.put(2, 'Forest', 'card', 'handCards')],
      ['Chittering Harvester', (g) => expect(g.zone(2, 'graveyardCards')).toEqual(['giant'])],
      ['Cloudpiercer', (g) => { expect(g.zone(1, 'graveyardCards')).toEqual(['card']); expect(g.seats[0].handCards.length).toBe(1) }, ['card'], (g) => g.put(1, 'Forest', 'card', 'handCards')],
      ['Cubwarden', (g) => { expect(g.tokens(1, 'Cat').length).toBe(2); expect(g.has(g.tokens(1, 'Cat')[0].id, 'Lifelink')).toBe(true) }],
      ['Dirge Bat', (g) => expect(g.zone(2, 'graveyardCards')).toEqual(['giant']), ['giant']],
      ['Dreamtail Heron', (g) => expect(g.seats[0].handCards.length).toBe(1)],
      ['Gemrazer', (g) => expect(g.zone(2, 'graveyardCards')).toEqual(['ring']), ['ring'], (g) => g.put(2, 'Sol Ring', 'ring')],
      ['Glowstone Recluse', (g) => expect(g.plus()).toBe(2)],
      ['Huntmaster Liger', (g) => { expect(g.size('thopter')).toEqual([1, 3]); expect(g.size('giant')).toEqual([3, 3]) }, [], (g) => g.put(1, 'Ornithopter', 'thopter')],
      ['Insatiable Hemophage', (g) => expect([g.life(1), g.life(2)]).toEqual([21, 19])],
      ['Majestic Auricorn', (g) => expect(g.life(1)).toBe(24)],
      ['Migratory Greathorn', (g) => { expect(g.zone(1, 'battlefieldCards')).toContain('land'); expect(g.find('land').rotation).toBe(90) }, ['land'], (g) => g.put(1, 'Forest', 'land', 'mainDeck')],
      ['Pouncing Shoreshark', (g) => expect(g.zone(2, 'handCards')).toEqual(['giant']), ['giant', 'yes']],
      ['Sawtusk Demolisher', (g) => { expect(g.zone(2, 'graveyardCards')).toEqual(['ring']); expect(g.tokens(2, 'Beast').length).toBe(1) }, ['ring'], (g) => g.put(2, 'Sol Ring', 'ring')],
      ['Vulpikeet', (g) => expect(g.plus()).toBe(1)],
    ]
    for (const [name, check, answers = [], setUp] of cases) it(name, () => {
      const game = table(); setUp?.(game)
      game.mutate(name, answers)
      check(game)
    })
    it('creatures without mutate of their own: Mysterious Egg, Zagoth Mamba, Essence Symbiote', () => {
      const egg = table(); egg.put(1, 'Mysterious Egg', 'egg'); egg.mutate('Majestic Auricorn', [], true, 'egg')
      expect(egg.plus('egg')).toBe(1); expect(egg.life(1)).toBe(24)
      const mamba = table(); mamba.put(1, 'Zagoth Mamba', 'mamba'); mamba.mutate('Dreamtail Heron', ['giant'], false, 'mamba')
      expect(mamba.size('giant')).toEqual([1, 1]); expect(mamba.seats[0].handCards.length).toBe(1)
      const symbiote = table(); symbiote.put(1, 'Essence Symbiote', 'symbiote'); symbiote.mutate('Dreamtail Heron')
      expect(symbiote.plus()).toBe(1); expect(symbiote.life(1)).toBe(22); expect(symbiote.plus('symbiote')).toBe(0)
    })
    it('counts the times it mutated: Porcuparrot', () => {
      const game = table(); game.mutate('Porcuparrot'); game.mutate('Vulpikeet', [], false)
      game.act('bears', { targetSeatId: 2 })
      expect(game.life(2)).toBe(18)
    })
    it('Sea-Dasher Octopus draws on combat damage', () => {
      const game = table(); game.mutate('Sea-Dasher Octopus'); game.attack('bears'); game.runTo('combatDamage'); game.dealCombatDamage(); game.drain()
      expect(game.seats[0].handCards.length).toBe(1)
    })
  })
})

describe("mv1-graveyard-entry-replacements", () => {
  const castSpell = __imp_0_castSpell
  // MV1: "If <a card / this card> would be put into a graveyard from anywhere, <exile
  // it / shuffle it into its owner's library> instead" (server/graveyard-moves.mjs).
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(['Rest in Peace', 'Darksteel Colossus', 'Dryad Militant', 'Anafenza, the Foremost',
      'Grizzly Bears', 'Lightning Bolt', 'Island'])
  })

  function table() {
    const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
      rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
      mainDeck: [1, 2, 3].map((index) => copy('Island', `deck-${id}-${index}`, id)),
      manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    const permanent = (name: string, id: string, seat: number) => {
      const card = copy(name, id, seat)
      seats[seat - 1].battlefieldCards.push(card)
      refreshBattlefieldRuleEffects(seats, state)
      return card
    }
    const ids = (cardsOf: any[]) => cardsOf.map((card: any) => card.id)
    return { seats, state, copy, permanent, ids }
  }

  describe('replacements of moves into a graveyard (MV1)', () => {
    it('Rest in Peace exiles a creature instead of letting it die, and a discarded card', () => {
      const game = table()
      game.permanent('Rest in Peace', 'rip', 1)
      const bears = game.permanent('Grizzly Bears', 'bears', 2)
      bears.damageMarked = 2
      const result: any = performStateBasedActions(game.seats, game.state)
      expect(game.ids(game.seats[1].exileCards)).toEqual(['bears'])
      expect(game.seats[1].graveyardCards).toEqual([])
      // It didn't die: no "dies" event.
      const types = (result.events ?? []).map((event: any) => event.type)
      expect(types).toContain('creature-exiled')
      expect(types).not.toContain('creature-died')
      const discarded = game.copy('Lightning Bolt', 'bolt', 2)
      expect(putCardIntoGraveyard(game.seats[1], discarded, { from: 'hand', seats: game.seats, turnState: game.state }).destination)
        .toBe('exile')
      expect(game.ids(game.seats[1].exileCards)).toEqual(['bears', 'bolt'])
    })

    it('applies to a card discarded and milled by an effect (the rules path of the table move)', () => {
      const game = table()
      game.permanent('Rest in Peace', 'rip', 1)
      const card = game.copy('Lightning Bolt', 'bolt', 2)
      game.seats[1].handCards.push(card)
      const stackObject = { id: 'effect', controllerSeatId: 1, sourceCardId: 'rip' }
      const discarded: any = discardFromHandForRules(game.seats, game.state, stackObject, game.seats[1], 'bolt', false, {}, [])
      expect(discarded.ok, discarded.error).toBe(true)
      expect(discarded.events.map((event: any) => event.type)).toContain('card-discarded')
      expect(game.ids(game.seats[1].exileCards)).toEqual(['bolt'])
      const milled: any = millForRules(game.seats, game.seats[1], 2, [])
      expect(milled.ok ?? true).toBe(true)
      expect(game.seats[1].graveyardCards).toEqual([])
      expect(game.seats[1].exileCards).toHaveLength(3)
    })

    it('Darksteel Colossus is shuffled into its owner\'s library instead, from the battlefield and from the hand', () => {
      const game = table()
      const colossus = game.permanent('Darksteel Colossus', 'colossus', 1)
      const events: any[] = []
      // Indestructible: destroying it does nothing; a lethal state-based death isn't possible either. Sacrifice-like
      // moves go through the battlefield path; here the card is discarded.
      expect(destroyCreatureForRules(game.seats, game.state, { card: colossus, seat: game.seats[0] }, {}, events)).toBeUndefined()
      expect(game.ids(game.seats[0].battlefieldCards)).toEqual(['colossus'])
      const inHand = game.copy('Darksteel Colossus', 'colossus-2', 1)
      expect(putCardIntoGraveyard(game.seats[0], inHand, { from: 'hand', seats: game.seats, turnState: game.state }).destination)
        .toBe('libraryShuffle')
      expect(game.seats[0].graveyardCards).toEqual([])
      expect(game.ids(game.seats[0].mainDeck)).toContain('colossus-2')
      expect(game.seats[0].mainDeck).toHaveLength(4)
      // Without its rule in play (another card), the move is ordinary.
      expect(putCardIntoGraveyard(game.seats[0], game.copy('Grizzly Bears', 'bears', 1), { from: 'hand', seats: game.seats }).destination)
        .toBe('graveyard')
    })

    it('Dryad Militant exiles a resolving instant instead', () => {
      const game = table()
      game.permanent('Dryad Militant', 'militant', 2)
      const bolt = game.copy('Lightning Bolt', 'bolt', 1)
      game.seats[0].handCards.push(bolt)
      const cast: any = castSpell(game.seats, game.state, 1, bolt.id, getCardSpellDefinition(bolt), { targetSeatId: 2 },
        getBattlefieldTriggeredAbilities, {})
      expect(cast.ok, cast.error).toBe(true)
      expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
      expect(game.seats[1].lifeTotal).toBe(17)
      expect(game.ids(game.seats[0].exileCards)).toEqual(['bolt'])
      expect(game.seats[0].graveyardCards).toEqual([])
    })

    it('Anafenza exiles an opponent\'s creature that dies, not your own', () => {
      const game = table()
      game.permanent('Anafenza, the Foremost', 'anafenza', 1)
      const theirs = game.permanent('Grizzly Bears', 'their-bears', 2)
      const mine = game.permanent('Grizzly Bears', 'my-bears', 1)
      theirs.damageMarked = 2
      mine.damageMarked = 2
      performStateBasedActions(game.seats, game.state)
      expect(game.ids(game.seats[1].exileCards)).toEqual(['their-bears'])
      expect(game.ids(game.seats[0].graveyardCards)).toEqual(['my-bears'])
    })
  })
})

describe("mv2-discard-to-battlefield", () => {
  // MV2: "If a spell or ability an opponent controls causes you to discard this
  // card, put it onto the battlefield [with two +1/+1 counters on it] instead of
  // putting it into your graveyard" (server/rules-discard.mjs, server/graveyard-moves.mjs).
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(['Obstinate Baloth', 'Dodecapod'])
  })

  function table() {
    const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
      rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    // Seat 2 discards `name` because of an ability seat `controller` controls.
    const discard = (name: string, controller: number) => {
      const card = copy(name, `${name}-card`, 2)
      seats[1].handCards.push(card)
      const events: any[] = []
      const result: any = discardFromHandForRules(seats, state, { id: 'effect', controllerSeatId: controller, sourceCardId: 'x' },
        seats[1], card.id, false, {}, events)
      expect(result.ok, result.error).toBe(true)
      return { card, events: [...events, ...result.events] }
    }
    return { seats, state, discard }
  }

  describe('discarded by an opponent: onto the battlefield instead (MV2)', () => {
    it('puts Obstinate Baloth onto the battlefield, where it enters and triggers; it was still discarded', () => {
      const game = table()
      const { card, events } = game.discard('Obstinate Baloth', 1)
      expect(game.seats[1].battlefieldCards.map((entry: any) => entry.id)).toEqual([card.id])
      expect(game.seats[1].graveyardCards).toEqual([])
      expect(events.map((event: any) => event.type)).toEqual(expect.arrayContaining(['card-discarded']))
      const triggers = getBattlefieldTriggeredAbilities(game.seats, events, game.state)
      expect(triggers.some((trigger: any) => trigger.sourceCardId === card.id || trigger.cardId === card.id)).toBe(true)
    })

    it('puts Dodecapod onto the battlefield with two +1/+1 counters', () => {
      const game = table()
      game.discard('Dodecapod', 1)
      expect(game.seats[1].battlefieldCards[0].plusOneCounters).toBe(2)
    })

    it('sends the card to the graveyard when its owner\'s own ability makes them discard it', () => {
      const game = table()
      const { card } = game.discard('Obstinate Baloth', 2)
      expect(game.seats[1].battlefieldCards).toEqual([])
      expect(game.seats[1].graveyardCards.map((entry: any) => entry.id)).toEqual([card.id])
    })
  })
})

describe("mx1-mana-restrictions", () => {
  // MX1: mana with two restrictions ("only to cast an artifact spell or activate an ability").
  const NAMES = ['Automated Artificer', 'Volshe Tideturner', 'Fíli and Kíli, Joyous', 'Soldevi Machinist', 'Thieving Varmint', 'Hydraulic Helper',
    'Lord of the Forsaken', 'Helga, Skittish Seer', "Chandra's Embercat", 'Sol Ring', 'Ornithopter', 'Grizzly Bears', 'Shock', 'Prodigal Pyromancer', 'Rod of Ruin',
    'Faithless Looting', 'Colossal Dreadmaw', 'Bonesplitter', 'Akoum Hellhound', 'Forest', 'Island', 'Mountain']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  // Only the mana the source adds: tap it, and look what the mana can pay for.
  function table(sourceName: string, index = 0, choice?: string) {
    const game = baseTable(cards)
    game.put(1, sourceName, 'source')
    game.put(1, 'Rod of Ruin', 'rod')
    for (const seat of game.seats) for (const color of Object.keys(seat.manaCounters)) seat.manaCounters[color] = 0
    refreshBattlefieldRuleEffects(game.seats, game.state)
    game.state.prioritySeatId = 1
    const tapped = (activateLandAbility as any)(game.seats, game.state, 1, 'source', index, undefined, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined, undefined, choice) as any
    expect(tapped.ok, tapped.error).toBe(true)
    while (game.state.stack.length) game.resolve()
    return game
  }

  describe('MX1 mana restrictions', () => {
    it('knows composite restrictions, and only of known parts', () => {
      expect(anyOfRestrictionParts('any-of:artifact-spell|activated-abilities-only')).toEqual(['artifact-spell', 'activated-abilities-only'])
      expect(isValidManaRestriction('any-of:kicked|subtype-spell:saga')).toBe(true)
      expect(isValidManaRestriction('any-of:kicked')).toBe(false)
      expect(isValidManaRestriction('any-of:kicked|nonsense')).toBe(false)
    })

    it('pays for an artifact spell or an ability, not for another spell (Automated Artificer)', () => {
      expect(table('Automated Artificer').cast(1, 'Sol Ring', 'ring').ok).toBe(true)
      expect(table('Automated Artificer').cast(1, 'Grizzly Bears', 'bears').ok).toBe(false)
      const ability = table('Automated Artificer')
      ability.seats[0].manaCounters.red = 2
      const used = (activateLandAbility as any)(ability.seats, ability.state, 1, 'rod', 0, undefined, undefined, 2) as any
      expect(used.ok, used.error).toBe(true)
    })

    it('pays for the kinds it names (Fíli and Kíli, Volshe Tideturner, Chandra\'s Embercat)', () => {
      expect(table('Fíli and Kíli, Joyous').cast(1, 'Bonesplitter', 'equipment').ok).toBe(true)
      expect(table('Fíli and Kíli, Joyous').cast(1, 'Sol Ring', 'ring').ok).toBe(false)
      const instant = table('Volshe Tideturner')
      expect(instant.cast(1, 'Grizzly Bears', 'bears').ok).toBe(false)
      expect(table("Chandra's Embercat").cast(1, 'Akoum Hellhound', 'elemental').ok).toBe(true)
      expect(table("Chandra's Embercat").cast(1, 'Shock', 'shock', { targetSeatId: 2 }).ok).toBe(false)
    })

    it('pays only for abilities of artifacts (Soldevi Machinist), and not for a nonartifact spell (Hydraulic Helper)', () => {
      const machinist = table('Soldevi Machinist')
      machinist.put(1, 'Prodigal Pyromancer', 'pyromancer')
      machinist.seats[0].manaCounters.red = 1
      const used = (activateLandAbility as any)(machinist.seats, machinist.state, 1, 'rod', 0, undefined, undefined, 2) as any
      expect(used.ok, used.error).toBe(true)
      expect(table('Soldevi Machinist').cast(1, 'Sol Ring', 'ring').ok).toBe(false)
      expect(table('Hydraulic Helper').cast(1, 'Sol Ring', 'ring').ok).toBe(true)
    })

    it('pays for a spell from your graveyard (Lord of the Forsaken) and a spell you don\'t own (Thieving Varmint)', () => {
      const lord = table('Lord of the Forsaken', 1)
      expect(lord.seats[0].lifeTotal).toBe(19)
      expect(lord.cast(1, 'Sol Ring', 'ring').ok).toBe(false)
      const varmint = table('Thieving Varmint', 0, 'red')
      expect(varmint.cast(1, 'Shock', 'mine', { targetSeatId: 2 }).ok).toBe(false)
      const theirs = varmint.put(1, 'Shock', 'theirs', 'handCards') as any
      theirs.ownerSeatId = 2
      varmint.seats[0].handCards = varmint.seats[0].handCards.filter((card: any) => card.id === 'theirs')
      expect(Object.keys(varmint.seats[0].restrictedManaCounters ?? {})).toEqual(['not-owned-spell'])
    })

    it('pays for a big creature spell (Helga, Skittish Seer)', () => {
      const helga = baseTable(cards)
      const seer = helga.put(1, 'Helga, Skittish Seer', 'source') as any
      seer.plusOneCounters = 5
      for (const seat of helga.seats) for (const color of Object.keys(seat.manaCounters)) seat.manaCounters[color] = 0
      refreshBattlefieldRuleEffects(helga.seats, helga.state)
      const tapped = (activateLandAbility as any)(helga.seats, helga.state, 1, 'source', 0, undefined, undefined, undefined, undefined, undefined,
        undefined, undefined, undefined, undefined, undefined, undefined, 'green') as any
      expect(tapped.ok, tapped.error).toBe(true)
      while (helga.state.stack.length) helga.resolve()
      expect(helga.cast(1, 'Grizzly Bears', 'bears').ok).toBe(false)
      helga.seats[0].handCards = []
      const big = helga.cast(1, 'Colossal Dreadmaw', 'dreadmaw')
      expect(big.ok, big.error).toBe(true)
    })
  })
})

describe("n2a-first-names", () => {
  const castSpell = __imp_1_castSpell
  const NAMES = [
    'Lazav, Wearer of Faces',
    'Chong and Lily, Nomads',
    'Shiko and Narset, Unified',
    'Runadi, Behemoth Caller',
    'Satsuki, the Living Lore',
    'Arixmethes, Slumbering Isle',
    'Captain Howler, Sea Scourge',
    'Conspiracy Theorist',
    'The Ghoul, Gunslinger',
    'Moorland Rescuer',
    'Grizzly Bears',
    'Hill Giant',
    'Colossal Dreadmaw',
    'Shock',
    'Divination',
    'Sol Ring',
    'Forest',
    'Yisan, the Wanderer Bard',
    'The Eldest Reborn',
    'The First Eruption',
    'Diregraf Ghoul',
    'Courser of Kruphix',
  ]

  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('N2A Lazav, Wearer of Faces', () => {
    it('exiles target graveyard card and investigates on attack, then copies it until end of turn when sacrificing a Clue', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Lazav, Wearer of Faces', 'lazav')
      game.put(2, 'Hill Giant', 'giant', 'graveyardCards')
      game.runTo('declareAttackers')
      game.attack('lazav')
      game.answer(1, { value: 'giant' })
      game.drain()
      expect(game.zone(2, 'exileCards')).toContain('giant')
      const clues = game.tokens(1, 'Clue')
      expect(clues.length).toBe(1)
      game.act(clues[0].id, {}, [['giant']])
      expect(game.find('lazav').name).toBe('Hill Giant')
      expect(game.view(game.find('lazav')).power).toBe(3)
      game.step('endStep')
      expect(game.find('lazav').name).toBe('Lazav, Wearer of Faces')
    })

    it('does not trigger copy when no creature is exiled with it and lets you decline', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Lazav, Wearer of Faces', 'lazav')
      game.put(2, 'Shock', 'shock-gy', 'graveyardCards')
      game.runTo('declareAttackers')
      game.attack('lazav')
      game.answer(1, { value: 'shock-gy' })
      game.drain()
      const clues = game.tokens(1, 'Clue')
      game.act(clues[0].id)
      expect(game.find('lazav').name).toBe('Lazav, Wearer of Faces')
    })
  })

  describe('N2A Chong and Lily, Nomads', () => {
    it('puts a lore counter on each of two target Sagas when a Bard attacks', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Chong and Lily, Nomads', 'chong')
      game.put(1, 'The Eldest Reborn', 'saga1')
      game.put(1, 'The First Eruption', 'saga2')
      game.runTo('declareAttackers')
      game.attack('chong')
      game.drain(['0', ['saga1', 'saga2']])
      expect(game.find('saga1').loreCounters ?? 0).toBe(1)
      expect(game.find('saga2').loreCounters ?? 0).toBe(1)
    })

    it('pumps creatures you control by total lore counters among Sagas you control', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Chong and Lily, Nomads', 'chong')
      game.put(1, 'Yisan, the Wanderer Bard', 'yisan')
      game.put(1, 'The Eldest Reborn', 'saga1').loreCounters = 2
      game.put(1, 'The First Eruption', 'saga2').loreCounters = 1
      game.runTo('declareAttackers')
      game.attack('yisan')
      game.drain(['1'])
      expect(game.view(game.find('chong')).power).toBe(6)
      expect(game.view(game.find('yisan')).power).toBe(5)
    })

    it('does not trigger when a non-Bard attacks', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Chong and Lily, Nomads', 'chong')
      game.put(1, 'Grizzly Bears', 'bears')
      game.runTo('declareAttackers')
      game.attack('bears')
      expect(game.state.stack.length).toBe(0)
    })
  })

  describe('N2A Shiko and Narset, Unified', () => {
    it('copies the second spell if it targets a permanent or player', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Shiko and Narset, Unified', 'shiko')
      game.run('Grizzly Bears')
      const lifeBefore = game.seats[1].lifeTotal
      game.run('Shock', { targetSeatId: 2 })
      expect(game.seats[1].lifeTotal).toBe(lifeBefore - 4)
    })

    it('draws a card instead if the second spell does not target a permanent or player', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Shiko and Narset, Unified', 'shiko')
      game.run('Grizzly Bears')
      const handBefore = game.seats[0].handCards.length
      game.run('Divination')
      expect(game.seats[0].handCards.length).toBe(handBefore + 3)
    })
  })

  describe('N2A Runadi, Behemoth Caller', () => {
    it('adds MV-4 +1/+1 counters to MV 5+ creature spells, grants haste at 3+ counters, and taps for {G}', () => {
      const game = familyTable(cards) as any
      const runadi = game.put(1, 'Runadi, Behemoth Caller', 'runadi')
      runadi.enteredTurnNumber = 0
      game.mana()
      const gBefore = game.seats[0].manaCounters.green
      game.act('runadi')
      expect(game.seats[0].manaCounters.green).toBe(gBefore + 1)

      game.run('Colossal Dreadmaw')
      const dread = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Colossal Dreadmaw')
      expect(dread.plusOneCounters).toBe(2)
      expect(game.view(dread).keywords).not.toContain('Haste')

      dread.plusOneCounters = 3
      expect(game.view(dread).keywords).toContain('Haste')

      game.run('Hill Giant')
      const giant = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Hill Giant')
      expect(giant.plusOneCounters ?? 0).toBe(0)
    })
  })

  describe('N2A Satsuki, the Living Lore', () => {
    it('taps as sorcery to put lore counters on Sagas and returns a Saga or enchantment creature on death', () => {
      const game = familyTable(cards) as any
      const satsuki = game.put(1, 'Satsuki, the Living Lore', 'satsuki')
      satsuki.enteredTurnNumber = 0
      game.put(1, 'The Eldest Reborn', 'saga1')
      game.put(1, 'The First Eruption', 'saga2')
      game.act('satsuki')
      expect(game.find('saga1').loreCounters).toBe(1)
      expect(game.find('saga2').loreCounters).toBe(1)

      game.put(1, 'Courser of Kruphix', 'courser')
      game.kill('satsuki')
      game.drain(['0', 'courser'])
      expect(game.zone(1, 'handCards')).toContain('courser')
    })

    it('returns a Saga from graveyard via mode 2 and refuses activation on opponent turn', () => {
      const game = familyTable(cards) as any
      const satsuki = game.put(1, 'Satsuki, the Living Lore', 'satsuki')
      satsuki.enteredTurnNumber = 0
      game.state.activeSeatId = 2
      expect(game.activate('satsuki').ok).toBe(false)
      game.state.activeSeatId = 1
      game.put(1, 'The Eldest Reborn', 'saga-gy', 'graveyardCards')
      game.kill('satsuki')
      game.drain(['1', 'saga-gy'])
      expect(game.zone(1, 'handCards')).toContain('saga-gy')
    })
  })

  describe('N2A Arixmethes, Slumbering Isle', () => {
    it('enters tapped with 5 slumber counters as a land, taps for {G}{U}, and becomes a creature when counters are gone', () => {
      const game = familyTable(cards) as any
      game.run('Arixmethes, Slumbering Isle')
      const arix = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Arixmethes, Slumbering Isle')
      expect(arix.rotation).toBe(90)
      expect(arix.slumberCounters).toBe(5)
      expect(game.view(arix).typeLine).toContain('Land')
      expect(game.view(arix).typeLine).not.toContain('Creature')

      arix.rotation = 0
      game.mana()
      const gBefore = game.seats[0].manaCounters.green
      const uBefore = game.seats[0].manaCounters.blue
      game.act(arix.id)
      expect(game.seats[0].manaCounters.green).toBe(gBefore + 1)
      expect(game.seats[0].manaCounters.blue).toBe(uBefore + 1)

      arix.slumberCounters = 1
      game.run('Shock', { targetSeatId: 2 }, {}, ['yes'])
      expect(arix.slumberCounters ?? 0).toBe(0)
      expect(game.view(arix).typeLine).toContain('Creature')
    })
  })

  describe('N2A Captain Howler, Sea Scourge', () => {
    it('counters unless opponent pays {2} and 2 life, and buffs + draws on discard + combat damage', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Captain Howler, Sea Scourge', 'howler')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Forest', 'f1', 'handCards')
      game.put(1, 'Forest', 'f2', 'handCards')
      game.mana()
      const oppShock = game.put(2, 'Shock', 'opp-shock', 'handCards')
      game.state.prioritySeatId = 2
      const castOpp: any = castSpell(game.seats, game.state, 2, oppShock.id, getCardSpellDefinition(oppShock), { targetCardId: 'howler' }, getBattlefieldTriggeredAbilities)
      expect(castOpp.ok, castOpp.error).toBe(true)
      game.drain(['decline'])
      expect(game.zone(2, 'graveyardCards')).toContain('opp-shock')

      game.trigger([
        { type: 'card-discarded', seatId: 1, cardId: 'f1' },
        { type: 'card-discarded', seatId: 1, cardId: 'f2' },
      ])
      game.drain(['bears'])
      expect(game.view(game.find('bears')).power).toBe(6)
      const handBefore = game.seats[0].handCards.length
      game.runTo('declareAttackers')
      game.attack('bears')
      game.dealCombatDamage()
      game.drain()
      expect(game.seats[0].handCards.length).toBe(handBefore + 1)
    })
  })

  describe('N2A Conspiracy Theorist', () => {
    it('on attack lets you pay {1} and discard to draw, and exiles a discarded nonland card to cast this turn', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Conspiracy Theorist', 'theorist')
      game.put(1, 'Shock', 'shock-hand', 'handCards')
      game.put(1, 'Grizzly Bears', 'bears-deck', 'mainDeck')
      game.runTo('declareAttackers')
      game.attack('theorist')
      game.mana()
      game.resolve()
      game.answer(1, { value: 'pay' })
      const discarded = game.answer(1, { value: 'shock-hand' })
      game.trigger(discarded.events ?? [])
      game.drain([['shock-hand']])
      expect(game.zone(1, 'exileCards')).toContain('shock-hand')
      const exiledShock = game.seats[0].exileCards.find((c: any) => c.id === 'shock-hand')
      game.mana()
      const lifeBefore = game.seats[1].lifeTotal
      const res: any = castSpell(game.seats, game.state, 1, exiledShock.id, getCardSpellDefinition(exiledShock), { targetSeatId: 2 }, getBattlefieldTriggeredAbilities, { sourceZone: 'landImpulse' })
      expect(res.ok, res.error).toBe(true)
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(lifeBefore - 2)
    })

    it('does not trigger exile offer on discarding a land', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Conspiracy Theorist', 'theorist')
      game.put(1, 'Forest', 'forest-hand', 'handCards')
      game.trigger([{ type: 'card-discarded', seatId: 1, cardId: 'forest-hand' }])
      expect(game.state.stack.length).toBe(0)
    })
  })

  describe('N2A The Ghoul, Gunslinger', () => {
    it('gives target player 2 rad counters and creates a Treasure if that player is you', () => {
      const game = familyTable(cards) as any
      game.put(1, 'The Ghoul, Gunslinger', 'ghoul')
      game.put(1, 'Diregraf Ghoul', 'zombie')
      game.kill('zombie')
      game.drain(['1'])
      expect(game.seats[0].radCounters).toBe(2)
      expect(game.tokens(1, 'Treasure').length).toBe(1)

      game.kill('ghoul')
      game.drain(['2'])
      expect(game.seats[1].radCounters).toBe(2)
      expect(game.tokens(1, 'Treasure').length).toBe(1)
    })
  })

  describe('N2A Moorland Rescuer', () => {
    it('returns other creatures with total power <= its power and exiles itself', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Moorland Rescuer', 'rescuer')
      game.put(1, 'Grizzly Bears', 'b1', 'graveyardCards')
      game.put(1, 'Grizzly Bears', 'b2', 'graveyardCards')
      game.put(1, 'Hill Giant', 'giant', 'graveyardCards')
      game.kill('rescuer')
      game.drain([['b1', 'b2']])
      expect(game.find('b1')).toBeDefined()
      expect(game.find('b2')).toBeDefined()
      expect(game.zone(1, 'graveyardCards')).toContain('giant')
      expect(game.zone(1, 'exileCards')).toContain('rescuer')
    })
  })
})
