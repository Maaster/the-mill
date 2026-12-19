// Consolidated test suite (6 original files).
import '../server/engine/index.mjs'
import { beforeAll, describe, expect, it } from 'vitest'
import { collectBattlefieldContinuousEffects } from '../server/card-rules/card-rule-battlefield.mjs'
import { getBattlefieldTriggeredAbilities, getCardActivatedAbilities, getCardRuleDefinition } from '../server/card-rules.mjs'
import { answerKeywordChoice } from '../server/combat-rules.mjs'
import { getSeatCommanders, isSeatCommanderCard } from '../server/rules-characteristics.mjs'
import { getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { activateKeywordAbility, castSpell, createRulesRuntimeState, deriveCardCharacteristics, performStateBasedActions, queueTriggeredAbilities, resolvePendingKeywordChoice, resolveTopOfStack } from '../server/rules-engine.mjs'
import { putPermanentCardOntoBattlefield } from '../server/rules-permanents.mjs'
import { countBattlefieldExit } from '../server/rules-state.mjs'
import { moveCardToHand } from '../server/table/card-movement.mjs'
import { loadTableState, saveTableState } from '../server/table/table-store.mjs'
import { craftTable as b2Table, pool } from './support/table-helpers'
import { addSeat } from './support/table-helpers'
import { block } from './support/combat-table'
import { familyTable } from './support/family-table'
import { loadCommanderCardMap } from './support/game-fixtures'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

describe("pre37-engine-fixes", () => {
  function makeSeats(count = 4) {
    return Array.from({ length: count }, (_, i) => ({
      id: i + 1,
      resumeToken: `seat-${i + 1}`,
      isEliminated: false,
      lifeTotal: 40,
      poisonCounters: 0,
      energyCounters: 0,
      commanderCard: null as any,
      partnerCommanderCard: null as any,
      commanderIds: [] as string[],
      commanderCastCounts: {} as Record<string, number>,
      handCards: [] as any[],
      handCount: 0,
      battlefieldCards: [] as any[],
      battlefieldCount: 0,
      graveyardCards: [] as any[],
      graveyardCount: 0,
      exileCards: [] as any[],
      exileCount: 0,
      mainDeck: [] as any[],
      deckCount: 0,
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    }))
  }

  function makeState(activeSeatId = 1) {
    return {
      ...createRulesRuntimeState(),
      rulesEnabled: true,
      turnNumber: 2,
      step: 'precombatMain',
      activeSeatId,
      prioritySeatId: activeSeatId,
      passedPrioritySeatIds: [],
      stack: [] as any[],
      continuousEffects: [] as any[],
      replacementEffects: [] as any[],
    }
  }

  describe('pre-round-37 core engine rule fixes', () => {
    it('orders simultaneous triggers in 4-player APNAP so non-active players resolve first (CR 603.3b)', () => {
      const seats = makeSeats(4)
      const state = makeState(1)
      const resolvedOrder: number[] = []
      const makeTrigger = (seatId: number) => ({
        eventType: 'creature-died',
        controllerSeatId: seatId,
        label: `Seat ${seatId} trigger`,
        instructions: [{
          type: 'effectProgram',
          program: [{ op: 'gainLife', players: { seat: seatId }, amount: 1 }],
        }],
      })
      const count = queueTriggeredAbilities(seats, state, [{ type: 'creature-died', seatId: 1 }], [
        makeTrigger(3),
        makeTrigger(1),
        makeTrigger(4),
        makeTrigger(2),
      ])
      expect(count).toBe(4)
      // Bottom-to-top push order: AP (1), then NAPs in turn order (2, 3, 4).
      expect(state.stack.map((item) => item.controllerSeatId)).toEqual([1, 2, 3, 4])

      // Resolution pops LIFO: Seat 4 -> 3 -> 2 -> 1 (Active Player last).
      while (state.stack.length > 0) {
        const topSeat = state.stack.at(-1).controllerSeatId
        expect(resolveTopOfStack(seats, state).ok).toBe(true)
        resolvedOrder.push(topSeat)
      }
      expect(resolvedOrder).toEqual([4, 3, 2, 1])
    })

    it('applies asymmetric P/T counters in Layer 7c before Layer 7d P/T switching (CR 613.4c/d)', () => {
      const seats = makeSeats(2)
      const state = makeState(1)
      const creature: any = {
        id: 'bear-1',
        name: 'Grizzly Bears',
        type_line: 'Creature — Bear',
        power: '2',
        toughness: '2',
        counters: { '+1/+2': 1 },
        ownerSeatId: 1,
      }
      seats[0].battlefieldCards.push(creature)
      // With +1/+2 counter, creature is 3/4 before switch -> 4/3 after switch (not 3/4).
      const derived = deriveCardCharacteristics(creature, [{
        id: 'switch-1',
        targetCardId: 'bear-1',
        controllerSeatId: 1,
        duration: 'untilEndOfTurn',
        layer: 'powerToughnessSwitch',
        operation: { type: 'switchPowerToughness' },
        timestamp: 10,
      }], seats, state)
      expect(derived.power).toBe(4)
      expect(derived.toughness).toBe(3)
    })

    it('assigns monotonic entry timestamps to static battlefield continuous effects (CR 613.7d)', () => {
      const seats = makeSeats(2)
      const state = makeState(1)
      const events: any[] = []
      const first: any = { id: 'static-1', name: 'Static A', type_line: 'Enchantment', ownerSeatId: 1 }
      const second: any = { id: 'static-2', name: 'Static B', type_line: 'Enchantment', ownerSeatId: 1 }
      putPermanentCardOntoBattlefield(seats, state, seats[0], first, events, 'stack')
      putPermanentCardOntoBattlefield(seats, state, seats[0], second, events, 'stack')

      expect(first.battlefieldTimestamp).toBeGreaterThan(0)
      expect(second.battlefieldTimestamp).toBeGreaterThan(first.battlefieldTimestamp)

      const effects = collectBattlefieldContinuousEffects(seats, (card) => ({
        continuousEffects: [{
          targetSelector: 'allCreatures',
          layer: 'powerToughnessSet',
          operation: { type: 'setPowerToughness', power: card.id === 'static-1' ? 1 : 5, toughness: card.id === 'static-1' ? 1 : 5 },
        }],
      }))
      expect(effects).toHaveLength(2)
      expect(effects[1].timestamp).toBeGreaterThan(effects[0].timestamp)

      const bear: any = { id: 'bear-1', name: 'Bear', type_line: 'Creature — Bear', power: '2', toughness: '2', ownerSeatId: 1 }
      seats[0].battlefieldCards.push(bear)
      // Later-entering Static B (5/5) must win over earlier-entering Static A (1/1).
      const derived = deriveCardCharacteristics(bear, effects, seats, state)
      expect(derived.power).toBe(5)
      expect(derived.toughness).toBe(5)
    })

    it('fizzles spells targeting a permanent that flickered off and back onto the battlefield (CR 400.7)', () => {
      const seats = makeSeats(2)
      const state = makeState(1)
      const creature: any = {
        id: 'target-bear',
        name: 'Grizzly Bears',
        type_line: 'Creature — Bear',
        power: '2',
        toughness: '2',
        ownerSeatId: 2,
        damageMarked: 0,
        rotation: 0,
      }
      seats[1].battlefieldCards.push(creature)
      seats[1].battlefieldCount = 1

      const shock: any = {
        id: 'shock-1',
        name: 'Shock',
        type_line: 'Instant',
        mana_cost: '{R}',
        cmc: 1,
        colors: ['R'],
        ownerSeatId: 1,
      }
      seats[0].handCards.push(shock)
      seats[0].handCount = 1
      seats[0].manaCounters.red = 1

      const cast = castSpell(seats, state, 1, 'shock-1', {
        speed: 'instant',
        manaCost: { red: 1 },
        targetKind: 'creature',
        instructions: [{
          type: 'effectProgram',
          targets: [{ cardId: 'targetCard', requireCreature: true }],
          targetCardId: 'targetCard',
          program: [{ op: 'destroy', objects: { card: { slot: 'targetCardId' } } }],
        }],
      }, { targetCardId: 'target-bear' })
      expect(cast.ok).toBe(true)

      // Simulate blink/flicker: creature leaves battlefield (incrementing battlefieldExits) and returns with same id.
      countBattlefieldExit(creature)

      const resolved = resolveTopOfStack(seats, state)
      expect(resolved.ok).toBe(true)
      // Spell fizzled: creature survived on the battlefield and Shock went to graveyard.
      expect(seats[1].battlefieldCards.some((c) => c.id === 'target-bear')).toBe(true)
      expect(seats[0].graveyardCards.some((c) => c.id === 'shock-1')).toBe(true)
    })

    it('clears counters and damage when a permanent leaves the battlefield to hand', () => {
      const seats = makeSeats(2)
      const card: any = {
        id: 'perm-1',
        name: 'Grizzly Bears',
        type_line: 'Creature — Bear',
        ownerSeatId: 1,
        plusOneCounters: 3,
        damageMarked: 1,
        counters: { charge: 2 },
        isMonstrous: true,
      }
      seats[0].battlefieldCards.push(card)
      seats[0].battlefieldCount = 1

      expect(moveCardToHand(seats, { id: 'perm-1', targetSeatId: 1 })).toEqual({ ok: true })
      expect(seats[0].handCards).toHaveLength(1)
      expect(card.plusOneCounters).toBe(0)
      expect(card.damageMarked).toBe(0)
      expect(card.counters).toBeUndefined()
      expect(card.isMonstrous).toBe(false)
    })

    it('enforces SBAs on animated planeswalkers/battles, sweeps non-battlefield tokens, and loops after aura drop (CR 704)', () => {
      const seats = makeSeats(2)
      const state = makeState(1)

      // Animated creature-planeswalker at 0 loyalty must still go to graveyard (CR 704.5i).
      const gideon: any = {
        id: 'pw-1',
        name: 'Animated Walker',
        type_line: 'Legendary Planeswalker — Gideon',
        loyalty: '4',
        numberCounter: 0,
        ownerSeatId: 1,
      }
      // Animated creature-battle at 0 defense must still leave (CR 704.5v).
      const battle: any = {
        id: 'battle-1',
        name: 'Animated Battle',
        type_line: 'Battle',
        defense: '3',
        defenseCounters: 0,
        ownerSeatId: 1,
      }
      // Token lingering in hand must cease to exist (CR 704.5d).
      const handToken: any = {
        id: 'tok-hand',
        name: 'Soldier',
        type_line: 'Token Creature — Soldier',
        isToken: true,
        ownerSeatId: 1,
      }
      seats[0].battlefieldCards.push(gideon, battle)
      seats[0].battlefieldCount = 2
      seats[0].handCards.push(handToken)
      seats[0].handCount = 1
      state.continuousEffects.push(
        {
          id: 'anim-pw',
          targetCardId: 'pw-1',
          controllerSeatId: 1,
          duration: 'untilEndOfTurn',
          layer: 'type',
          operation: { type: 'addCardType', cardType: 'Creature' },
        },
        {
          id: 'anim-pw-pt',
          targetCardId: 'pw-1',
          controllerSeatId: 1,
          duration: 'untilEndOfTurn',
          layer: 'powerToughnessSet',
          operation: { type: 'setPowerToughness', power: 4, toughness: 4 },
        },
        {
          id: 'anim-battle',
          targetCardId: 'battle-1',
          controllerSeatId: 1,
          duration: 'untilEndOfTurn',
          layer: 'type',
          operation: { type: 'addCardType', cardType: 'Creature' },
        },
        {
          id: 'anim-battle-pt',
          targetCardId: 'battle-1',
          controllerSeatId: 1,
          duration: 'untilEndOfTurn',
          layer: 'powerToughnessSet',
          operation: { type: 'setPowerToughness', power: 3, toughness: 3 },
        },
      )

      performStateBasedActions(seats, state)
      expect(seats[0].battlefieldCards).toHaveLength(0)
      expect(seats[0].graveyardCards.some((c) => c.id === 'pw-1')).toBe(true)
      expect(seats[0].exileCards.some((c) => c.id === 'battle-1')).toBe(true)
      expect(seats[0].handCards).toHaveLength(0)
      expect(seats[0].handCount).toBe(0)
    })

    it('casts commanders from command zone with +{2} tax, preserves commander identity, and persists partner/energy', () => {
      const seats = makeSeats(2)
      const state = makeState(1)
      const commander: any = {
        id: 'cmd-1',
        name: 'Isamaru, Hound of Konda',
        type_line: 'Legendary Creature — Dog',
        mana_cost: '{W}',
        cmc: 1,
        power: '2',
        toughness: '2',
        colors: ['W'],
        color_identity: ['W'],
        ownerSeatId: 1,
        isCommander: true,
      }
      seats[0].commanderCard = commander
      seats[0].commanderIds = ['cmd-1']
      seats[0].manaCounters.white = 1

      const spellDef = { speed: 'sorcery', manaCost: { white: 1 }, permanentType: 'creature', instructions: [] }
      // First cast from command zone costs {W} (0 tax).
      const firstCast = castSpell(seats, state, 1, 'cmd-1', spellDef, {}, [], { sourceZone: 'commander' })
      expect(firstCast.ok).toBe(true)
      expect(seats[0].commanderCard).toBeNull()
      expect(seats[0].commanderCastCounts['cmd-1']).toBe(1)

      expect(resolveTopOfStack(seats, state).ok).toBe(true)
      const onBattlefield = seats[0].battlefieldCards.find((c) => c.id === 'cmd-1')
      expect(onBattlefield).toBeTruthy()
      // Commander identity persists on battlefield even though seat.commanderCard is now null.
      expect(isSeatCommanderCard(seats[0], onBattlefield)).toBe(true)
      expect(getSeatCommanders(seats[0], seats).some((c) => c.id === 'cmd-1')).toBe(true)

      // Return commander to command zone and attempt 2nd cast: requires {2}{W} tax.
      seats[0].battlefieldCards = []
      seats[0].commanderCard = onBattlefield
      seats[0].manaCounters.white = 1
      seats[0].manaCounters.colorless = 1 // only {1}{W}, short by {1}
      const shortCast = castSpell(seats, state, 1, 'cmd-1', spellDef, {}, [], { sourceZone: 'commander' })
      expect(shortCast.ok).toBe(false)

      seats[0].manaCounters.colorless = 2 // {2}{W} pays tax
      const secondCast = castSpell(seats, state, 1, 'cmd-1', spellDef, {}, [], { sourceZone: 'commander' })
      expect(secondCast.ok).toBe(true)
      expect(seats[0].commanderCastCounts['cmd-1']).toBe(2)

      // table-store round-trip for partnerCommanderCard, commanderIds, and energyCounters.
      const dir = mkdtempSync(join(tmpdir(), 'table-store-pre37-'))
      try {
        const storePath = join(dir, 'table-state.json')
        seats[0].partnerCommanderCard = { id: 'cmd-2', name: 'Partner', isCommander: true }
        seats[0].commanderIds = ['cmd-1', 'cmd-2']
        seats[0].energyCounters = 7
        saveTableState(storePath, seats, state)
        const reloaded = loadTableState(storePath, makeSeats(2))
        expect(reloaded[0].partnerCommanderCard?.id).toBe('cmd-2')
        expect(reloaded[0].commanderIds).toEqual(['cmd-1', 'cmd-2'])
        expect(reloaded[0].energyCounters).toBe(7)
      } finally {
        rmSync(dir, { recursive: true, force: true })
      }
    })
  })
})

describe("pre40-round-40-prep", () => {
  const NAMES = [
    'Oteclan Landmark // Oteclan Levitator',
    'Circuit Mender',
    'Ornithopter',
    'Innocent Bystander',
    'Darien, King of Kjeldor',
    "Yawgmoth's Agenda",
    'Maestros Ascendancy',
    'Grizzly Bears',
    'Plains',
    'Swamp',
  ]

  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('PRE40: Craft LTB events', () => {
    it('emits LTB/exile events and fires leaves-the-battlefield triggers when Craft exiles its source and battlefield materials', () => {
      const game = b2Table(cards)
      game.put(1, 'Oteclan Landmark // Oteclan Levitator', 'landmark')
      game.put(1, 'Circuit Mender', 'mender')
      game.put(1, 'Plains', 'draw-1', 'mainDeck')
      game.seats[0].manaCounters = pool({ white: 1, colorless: 2 })
      game.state.prioritySeatId = 1

      const activated: any = activateKeywordAbility(
        game.seats, game.state, 1, 'landmark', 'craft', undefined, getBattlefieldTriggeredAbilities as any, [], undefined, ['mender'],
      )
      expect(activated.ok, activated.error).toBe(true)
      expect(Array.isArray(activated.events)).toBe(true)
      expect(activated.events.some((e: any) => e.cardId === 'landmark' && e.leftBattlefield === true && e.destination === 'exile')).toBe(true)
      expect(activated.events.some((e: any) => e.cardId === 'mender' && e.leftBattlefield === true && e.destination === 'exile')).toBe(true)
      // Circuit Mender's "When this creature leaves the battlefield, draw a card" must trigger.
      expect(activated.queuedTriggerCount).toBeGreaterThanOrEqual(1)
      expect(game.state.stack.some((obj: any) => obj.sourceCardId === 'mender')).toBe(true)
      game.drain()
      expect(game.seats[0].handCards.some((c: any) => c.id === 'draw-1')).toBe(true)
    })

    it('emits card-exiled when Craft exiles a graveyard material', () => {
      const game = b2Table(cards)
      game.put(1, 'Oteclan Landmark // Oteclan Levitator', 'landmark')
      game.put(1, 'Ornithopter', 'gy-thopter', 'graveyardCards')
      game.seats[0].manaCounters = pool({ white: 1, colorless: 2 })
      game.state.prioritySeatId = 1

      const activated: any = activateKeywordAbility(
        game.seats, game.state, 1, 'landmark', 'craft', undefined, [], [], undefined, ['gy-thopter'],
      )
      expect(activated.ok, activated.error).toBe(true)
      expect(activated.events.some((e: any) => e.type === 'card-exiled' && e.cardId === 'gy-thopter' && e.sourceZone === 'graveyard')).toBe(true)
    })
  })

  describe('PRE40: Innocent Bystander batch damage threshold', () => {
    it('triggers once when two 2/2 blockers deal 2+2=4 damage simultaneously, and not when dealt 2 damage', () => {
      const game = b2Table(cards)
      game.put(1, 'Innocent Bystander', 'bystander')
      game.put(2, 'Grizzly Bears', 'bear-1')
      game.put(2, 'Grizzly Bears', 'bear-2')

      // Single 2-damage event: below threshold (3) -> no trigger.
      const lowEvents = [{ type: 'damage-dealt', sourceCardId: 'bear-1', sourceControllerSeatId: 2, targetCardId: 'bystander', amount: 2, combatDamage: true }]
      const lowCount = queueTriggeredAbilities(game.seats, game.state, lowEvents, getBattlefieldTriggeredAbilities(game.seats, lowEvents, game.state))
      expect(lowCount).toBe(0)

      // Two separate non-simultaneous batches of 2 damage each: neither batch reaches 3 -> no trigger.
      const secondLowEvents = [{ type: 'damage-dealt', sourceCardId: 'bear-2', sourceControllerSeatId: 2, targetCardId: 'bystander', amount: 2, combatDamage: true }]
      const secondLowCount = queueTriggeredAbilities(game.seats, game.state, secondLowEvents, getBattlefieldTriggeredAbilities(game.seats, secondLowEvents, game.state))
      expect(secondLowCount).toBe(0)

      // Simultaneous 2 + 2 = 4 damage in one batch -> triggers ONCE and creates 1 Clue token.
      const batchEvents = [
        { type: 'damage-dealt', sourceCardId: 'bear-1', sourceControllerSeatId: 2, targetCardId: 'bystander', amount: 2, combatDamage: true },
        { type: 'damage-dealt', sourceCardId: 'bear-2', sourceControllerSeatId: 2, targetCardId: 'bystander', amount: 2, combatDamage: true },
      ]
      const batchCount = queueTriggeredAbilities(game.seats, game.state, batchEvents, getBattlefieldTriggeredAbilities(game.seats, batchEvents, game.state))
      expect(batchCount).toBe(1)
      game.drain()
      expect(game.seats[0].battlefieldCards.filter((c: any) => c.name === 'Clue')).toHaveLength(1)
    })
  })

  describe('PRE40: B1 castFromGraveyard audit & recipientBatchDamage fixes', () => {
    it("keeps Yawgmoth's Agenda castFromGraveyard unlimited while Maestros Ascendancy remains once-per-turn", () => {
      const agendaDef = getCardRuleDefinition(cards.get("Yawgmoth's Agenda"))
      const agendaCast = (agendaDef?.playerStatics ?? []).find((a: any) => a.castFromGraveyard)?.castFromGraveyard
      expect(agendaCast?.unlimited).toBe(true)

      const maestrosDef = getCardRuleDefinition(cards.get('Maestros Ascendancy'))
      const maestrosCast = (maestrosDef?.playerStatics ?? []).find((a: any) => a.castFromGraveyard)?.castFromGraveyard
      expect(maestrosCast?.unlimited).toBeUndefined()
    })

    it('batches simultaneous combat damage to you on Darien, King of Kjeldor into one trigger for the total', () => {
      const game = b2Table(cards)
      game.put(1, 'Darien, King of Kjeldor', 'darien')
      game.put(2, 'Grizzly Bears', 'bear-1')
      game.put(2, 'Grizzly Bears', 'bear-2')

      const dmgEvents = [
        { type: 'damage-dealt', sourceCardId: 'bear-1', sourceControllerSeatId: 2, targetSeatId: 1, amount: 2, combatDamage: true },
        { type: 'damage-dealt', sourceCardId: 'bear-2', sourceControllerSeatId: 2, targetSeatId: 1, amount: 2, combatDamage: true },
      ]
      const count = queueTriggeredAbilities(game.seats, game.state, dmgEvents, getBattlefieldTriggeredAbilities(game.seats, dmgEvents, game.state))
      expect(count).toBe(1)
      game.drain(['yes'])
      expect(game.seats[0].battlefieldCards.filter((c: any) => c.name === 'Soldier')).toHaveLength(4)
    })
  })
})

describe("pre44-read-ahead-and-first-draw", () => {
  // PRE44: two defects RV42 and RV42S left open: a Saga with read ahead that enters without being cast chooses its starting chapter
  // (702.155a), and the "reveal the first card you draw" trigger doesn't show what the card is when its player doesn't reveal it.
  const NAMES = ['The Elder Dragon War', 'Founding the Third Path', "Sevinne's Reclamation", 'Extravagant Replication',
    'God-Eternal Kefnet', 'Inquisitor Eisenhorn', 'Island', 'Shock']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any
  const topDeck = (game: any, seatId: number, name: string, id: string) => {
    const seat = game.seats[seatId - 1]
    seat.mainDeck.push({ ...structuredClone(cards.get(name)), id, ownerSeatId: seatId }); seat.deckCount = seat.mainDeck.length
  }

  describe('PRE44: read ahead on a Saga that enters without being cast', () => {
    const chapters = (game: any) => game.state.stack.map((item: any) => item.label).filter((label: string) => /chapter \d/.test(label ?? ''))
    const choose = (game: any, chapter: number) => {
      const choice = game.choice()
      expect(choice?.decision?.type).toBe('chooseOption')
      expect(choice.decision.options.map((option: any) => option.value ?? option.id)).toEqual(['1', '2', '3'])
      expect(chapters(game)).toEqual([])
      const answered: any = resolvePendingKeywordChoice(game.seats, game.state, 1, { value: String(chapter) }, getBattlefieldTriggeredAbilities)
      expect(answered.ok, answered.error).toBe(true)
    }
    for (const chapter of [1, 2, 3]) it(`Founding the Third Path returned from the graveyard starts with chapter ${chapter}, and only that chapter triggers`, () => {
      const game = table()
      game.put(1, 'Founding the Third Path', 'saga', 'graveyardCards')
      expect(game.cast("Sevinne's Reclamation", { targetCardId: 'saga' }).ok).toBe(true)
      game.resolve()
      choose(game, chapter)
      // The last chapter's ability is on the stack, so the Saga is still there (714.4).
      expect(game.find('saga').loreCounters).toBe(chapter)
      expect(chapters(game)).toEqual([`Founding the Third Path chapter ${chapter}`])
    })
    it('a token copy chooses its own chapter, and the copied Saga keeps its counters', () => {
      const game = table()
      game.put(1, 'Extravagant Replication', 'replication'); game.put(1, 'The Elder Dragon War', 'saga').loreCounters = 1
      game.step('untap', 1)
      if (game.choice()) game.answer(1, { value: 'saga' })
      game.resolve()
      choose(game, 3)
      const token = game.seats[0].battlefieldCards.find((card: any) => card.isToken && card.name === 'The Elder Dragon War')
      expect(token.loreCounters).toBe(3)
      expect(game.find('saga').loreCounters).toBe(1)
      expect(chapters(game)).toEqual(['The Elder Dragon War chapter 3'])
      game.drain()
      expect(game.tokens(1, 'Dragon')).toHaveLength(1)
      expect(game.seats[0].battlefieldCards.some((card: any) => card.isToken && card.name === 'The Elder Dragon War')).toBe(false)
    })
    it('cast for its last chapter, the Saga stays until that chapter has resolved', () => {
      const game = table()
      expect(game.cast('The Elder Dragon War', {}, { readAheadChapter: 3 }).ok).toBe(true)
      game.resolve()
      expect(game.find('The Elder Dragon War-spell')?.loreCounters).toBe(3)
      expect(chapters(game)).toEqual(['The Elder Dragon War chapter 3'])
      game.drain()
      expect(game.tokens(1, 'Dragon')).toHaveLength(1)
      expect(game.zone(1, 'graveyardCards')).toContain('The Elder Dragon War-spell')
    })
  })

  describe('PRE44: "You may reveal the first card you draw each turn"', () => {
    for (const name of ['God-Eternal Kefnet', 'Inquisitor Eisenhorn']) it(`${name}: the trigger is the same for a land and an instant until the card is revealed`, () => {
      const shown = ['Island', 'Shock'].map((drawn) => {
        const game = table()
        game.put(1, name, 'source'); topDeck(game, 1, drawn, 'drawn')
        game.state.turnNumber += 1; game.state.cardsDrawnThisTurnBySeatId = {}
        game.step('upkeep', 1)
        const item = game.state.stack.at(-1)
        game.resolve()
        const prompt = game.choice()?.decision?.prompt
        game.answer(1, { value: 'no' })
        game.drain()
        expect(game.tokens(1, 'Cherubael')).toHaveLength(0)
        expect(game.state.stack).toHaveLength(0)
        return { label: item?.label, prompt }
      })
      expect(shown[0].label).toBeTruthy()
      expect(shown[0]).toEqual(shown[1])
    })
    it('a revealed land does nothing', () => {
      const game = table()
      game.put(1, 'Inquisitor Eisenhorn', 'source'); topDeck(game, 1, 'Island', 'drawn')
      game.state.turnNumber += 1; game.state.cardsDrawnThisTurnBySeatId = {}
      game.step('upkeep', 1); game.drain(['yes'])
      expect(game.tokens(1, 'Cherubael')).toHaveLength(0)
    })
  })
})

describe("pre45-mana-abilities-without-the-stack", () => {
  // PRE45: activated mana abilities don't use the stack (605.3a-b): they resolve at once, nobody gets priority, and the player who
  // activated one keeps priority. Which abilities are mana abilities is read off their effect (605.1a).
  const NAMES = ['Birds of Paradise', 'Phyrexian Altar', 'Ashnod\'s Altar', 'Blood Artist', 'Grizzly Bears', 'Haruspex', 'Petalmane Baku', 'Mana Cache',
    'Evendo Brushrazer', 'Valleymaker', 'Selvala, Explorer Returned', 'Intrepid Paleontologist', 'Shadowblood Egg', 'Vexing Puzzlebox', 'Witch Engine',
    'Deathrite Shaman', 'Radiant Lotus', 'Soulbright Flamekin', 'Chandra, Torch of Defiance', 'Altar of Dementia', 'Shock', 'Forest', 'Island', 'Mountain',
    'City of Brass', 'Elves of Deep Shadow', 'Rings of Brighthearth', 'Krosan Grip', 'Sol Ring', 'Gemstone Array', 'Mana Reflection', 'Diabolic Tutor',
    'Ulvenwald Captive // Ulvenwald Abomination']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const EMPTY = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const table = () => {
    const game = familyTable(cards) as any
    const empty = () => { for (const seat of game.seats) seat.manaCounters = { ...EMPTY } }
    // Activates with an empty pool refilled first (familyTable), so what was there is taken off.
    const added = (run: () => any) => {
      const before: any = {}
      const result = run()
      for (const color of Object.keys(EMPTY)) before[color] = game.seats[0].manaCounters[color] - 20
      return { result, added: before }
    }
    return { ...game, empty, added }
  }
  const isMana = (name: string, index = 0) => getCardActivatedAbilities({ ...structuredClone(cards.get(name)), id: 'x' })[index]?.mana?.ability === true

  describe('PRE45 which abilities are mana abilities (605.1a)', () => {
    it.each(['Birds of Paradise', 'Ashnod\'s Altar', 'Phyrexian Altar', 'Haruspex', 'Petalmane Baku', 'Mana Cache', 'Evendo Brushrazer',
      'Intrepid Paleontologist', 'Shadowblood Egg', 'Vexing Puzzlebox', 'Selvala, Explorer Returned'])('%s: one of its abilities', (name) => {
      expect([0, 1, 2].some((index) => isMana(name, index))).toBe(true)
    })
    it('not one with a target, nor a loyalty ability', () => {
      for (const name of ['Witch Engine', 'Deathrite Shaman', 'Radiant Lotus', 'Soulbright Flamekin', 'Chandra, Torch of Defiance']) {
        for (const index of [0, 1, 2, 3]) expect(isMana(name, index), `${name} ${index}`).toBe(false)
      }
    })
  })

  describe('PRE45 a mana ability resolves at once (605.3b)', () => {
    it('adds its mana in response to a spell that stays on the stack, and its player keeps priority', () => {
      const game = table()
      game.put(1, 'Birds of Paradise', 'birds')
      expect(game.cast('Shock', { targetSeatId: 2 }, {}, 2).ok).toBe(true)
      game.state.prioritySeatId = 1; game.state.passedPrioritySeatIds = [2]
      const { result, added } = game.added(() => game.activate('birds', { color: 'red' }))
      expect(result.ok, result.error).toBe(true)
      expect(added.red).toBe(1)
      expect(game.state.stack.map((item: any) => item.kind)).toEqual(['spell'])
      expect(game.state.prioritySeatId).toBe(1)
      expect(game.seats[1].lifeTotal).toBe(20)
    })
    it('keeps priority with a nonactive player too', () => {
      const game = table()
      game.put(2, 'Birds of Paradise', 'birds')
      game.state.prioritySeatId = 2
      expect(game.activate('birds', { seatId: 2, color: 'green' }).ok).toBe(true)
      expect(game.state.prioritySeatId).toBe(2)
      expect(game.state.stack).toEqual([])
    })
    it('can be activated while a spell with split second is on the stack (702.61b)', () => {
      const game = table()
      game.put(1, 'Birds of Paradise', 'birds'); game.put(1, 'Sol Ring', 'ring')
      expect(game.cast('Krosan Grip', { targetCardId: 'ring' }, {}, 1).ok).toBe(true)
      expect(game.activate('birds', { color: 'red' }).ok).toBe(true)
      expect(game.state.stack).toHaveLength(1)
    })
    it('a color its effect asks for: the mana ability waits for the answer only, above nothing else', () => {
      const game = table()
      game.put(1, 'Intrepid Paleontologist', 'paleo')
      const result = game.activate('paleo', {})
      expect(result).toMatchObject({ ok: true, waitingForChoice: true })
      const before = game.seats[0].manaCounters.blue
      const answered: any = answerKeywordChoice(game.seats, game.state, 1, { value: 'blue' }, getBattlefieldTriggeredAbilities)
      expect(answered.ok, answered.error).toBe(true)
      expect(game.seats[0].manaCounters.blue).toBe(before + 1)
      expect(game.state.stack).toEqual([])
      // The answer doesn't pass priority.
      expect(game.state.prioritySeatId).toBe(1)
      expect(game.state.passedPrioritySeatIds).toEqual([])
    })
    it('a nonactive player who answers keeps priority as well', () => {
      const game = table()
      game.put(2, 'Intrepid Paleontologist', 'paleo')
      game.state.prioritySeatId = 2
      expect(game.activate('paleo', { seatId: 2 }).waitingForChoice).toBe(true)
      expect((answerKeywordChoice(game.seats, game.state, 2, { value: 'red' }, getBattlefieldTriggeredAbilities) as any).ok).toBe(true)
      expect(game.state.prioritySeatId).toBe(2)
    })
    it('does the rest of its effect too: Shadowblood Egg draws a card', () => {
      const game = table()
      game.put(1, 'Shadowblood Egg', 'egg'); game.put(1, 'Island', 'top', 'mainDeck')
      const { result, added } = game.added(() => game.activate('egg'))
      expect(result.ok, result.error).toBe(true)
      expect(added).toMatchObject({ black: 1, red: 1 })
      expect(game.zone(1, 'handCards')).toContain('top')
      expect(game.zone(1, 'graveyardCards')).toContain('egg')
      expect(game.state.stack).toEqual([])
    })
    it('Elves of Deep Shadow deal their damage at once; at 1 life their player loses', () => {
      const game = table()
      game.put(1, 'Elves of Deep Shadow', 'elves')
      expect(game.activate('elves').ok).toBe(true)
      expect(game.seats[0].lifeTotal).toBe(19)
      game.find('elves').rotation = 0
      game.seats[0].lifeTotal = 1
      expect(game.activate('elves').ok).toBe(true)
      expect(game.state.gameOver).toBe(true)
    })
    it('X counters removed: Petalmane Baku adds X mana of the chosen color', () => {
      const game = table()
      game.put(1, 'Petalmane Baku', 'baku').counters = { ki: 3 }
      const result = game.activate('baku', { xValue: 2 })
      expect(result.ok, result.error).toBe(true)
      const before = game.seats[0].manaCounters.red
      game.answer(1, { value: 'R' })
      expect(game.seats[0].manaCounters.red).toBe(before + 2)
      expect(getCounterAmount(game.find('baku'), 'ki')).toBe(1)
      expect(game.state.stack).toEqual([])
    })
  })

  describe('PRE45 what a mana ability triggers', () => {
    const serverQueue = (game: any, result: any) => {
      const events = [...(result.events ?? []), ...(result.event ? [result.event] : [])]
      queueTriggeredAbilities(game.seats, game.state, events, getBattlefieldTriggeredAbilities(game.seats, events, game.state))
    }
    it('the mana first, then the trigger of the sacrificed creature, once', () => {
      const game = table()
      game.put(1, 'Ashnod\'s Altar', 'altar'); game.put(1, 'Blood Artist', 'artist'); game.put(1, 'Grizzly Bears', 'bears')
      const { result, added } = game.added(() => game.activate('altar', { additionalPermanentCostCardIds: ['bears'] }))
      expect(result.ok, result.error).toBe(true)
      expect(added.colorless).toBe(2)
      serverQueue(game, result)
      expect(game.stacked('artist')).toBe(1)
      game.drain(['2'])
      expect(game.seats[1].lifeTotal).toBe(19)
      expect(game.seats[0].lifeTotal).toBe(21)
    })
    it('a creature sacrificed for an ability on the stack triggers once too', () => {
      const game = table()
      game.put(1, 'Altar of Dementia', 'altar'); game.put(1, 'Blood Artist', 'artist'); game.put(1, 'Grizzly Bears', 'bears')
      const result = game.activate('altar', { additionalPermanentCostCardIds: ['bears'], targetSeatId: 2 })
      expect(result.ok, result.error).toBe(true)
      serverQueue(game, result)
      expect(game.stacked('artist')).toBe(1)
      expect(game.stacked('altar')).toBe(1)
    })
    it('Rings of Brighthearth doesn\'t see it', () => {
      const game = table()
      game.put(1, 'Rings of Brighthearth', 'rings'); game.put(1, 'Birds of Paradise', 'birds')
      const result = game.activate('birds', { color: 'red' })
      serverQueue(game, result)
      expect(game.state.stack).toEqual([])
    })
  })

  describe('PRE45 answering an effect\'s choice doesn\'t pass priority', () => {
    it('a trigger\'s target: its controller keeps priority with the trigger on the stack', () => {
      const game = table()
      game.put(1, 'Blood Artist', 'artist'); game.put(1, 'Grizzly Bears', 'bears')
      game.kill('bears')
      expect(game.choice()).toBeTruthy()
      const answered: any = answerKeywordChoice(game.seats, game.state, 1, { value: '2' }, getBattlefieldTriggeredAbilities)
      expect(answered.ok, answered.error).toBe(true)
      expect(game.state.prioritySeatId).toBe(1)
      expect(game.state.passedPrioritySeatIds).toEqual([])
      expect(game.state.stack).toHaveLength(1)
    })
  })
})

describe("pre45-one-target-per-opponent-recheck", () => {
  // PRE45 (608.2b): "for each opponent, up to one target ... that player controls": a target another player controls by the time the
  // effect resolves is illegal, and the others still count.
  const NAMES = ['Dismantling Wave', 'Havoc Eater', 'Tri-Sentinel, Act of Vengeance', 'Windgrace\'s Judgment', 'Vronos, Masked Inquisitor', 'Run Away Together',
    'Protector of the Wastes', 'Turf War', 'Sepulchral Primordial', 'Mass Mutiny', 'Grizzly Bears', 'Hill Giant', 'Sol Ring', 'Mind Stone', 'Forest', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const table = () => {
    const game = familyTable(cards) as any
    addSeat(game, cards)
    // A permanent changes controllers (as an Act of Treason would do it).
    const give = (id: string, toSeatId: number) => {
      const from = game.seats.find((seat: any) => seat.battlefieldCards.some((card: any) => card.id === id))
      const [card] = from.battlefieldCards.splice(from.battlefieldCards.findIndex((item: any) => item.id === id), 1)
      game.seats.find((seat: any) => seat.id === toSeatId).battlefieldCards.push(card)
    }
    return { ...game, give }
  }
  const ok = (result: any) => { expect(result.ok, result.error).toBe(true); return result }

  describe('PRE45 a target that changed controllers is illegal', () => {
    it.each([[3, ['stone']], [1, ['stone']], [2, ['ring', 'stone']]])('a spell (Dismantling Wave): the Sol Ring controlled by player %i', (toSeatId, destroyed) => {
      const game = table()
      game.put(2, 'Sol Ring', 'ring'); game.put(3, 'Mind Stone', 'stone')
      ok(game.cast('Dismantling Wave', { targetCardIds: ['ring', 'stone'] }))
      if (toSeatId !== 2) game.give('ring', toSeatId)
      game.drain()
      for (const id of ['ring', 'stone']) expect(Boolean(game.find(id)), id).toBe(!destroyed.includes(id))
    })
    it('every target illegal: nothing happens', () => {
      const game = table()
      game.put(2, 'Grizzly Bears', 'bears')
      ok(game.cast('Mass Mutiny', { targetCardIds: ['bears'] }))
      game.give('bears', 3)
      game.drain()
      expect(game.seatOf('bears')).toBe(3)
    })
    it('a trigger (Tri-Sentinel): only the creature its player still controls is dealt damage', () => {
      const game = table()
      game.put(2, 'Grizzly Bears', 'bears'); game.put(3, 'Hill Giant', 'giant')
      game.enter('Tri-Sentinel, Act of Vengeance', 'tri')
      game.answer(1, { values: ['bears', 'giant'], cardIds: ['bears', 'giant'] })
      game.give('bears', 3)
      game.drain()
      expect(game.seatOf('bears')).toBe(3)
      expect(game.find('giant')).toBeUndefined()
    })
    it('an activated ability (Vronos)', () => {
      const game = table()
      const vronos = game.put(1, 'Vronos, Masked Inquisitor', 'vronos'); vronos.loyaltyCounters = 5; vronos.loyalty = 5
      game.put(2, 'Sol Ring', 'ring'); game.put(3, 'Mind Stone', 'stone')
      const result = [0, 1, 2].map((index) => game.activate('vronos', { index, targetCardIds: ['ring', 'stone'] })).find((entry: any) => entry.ok)
      ok(result)
      game.give('ring', 3)
      game.drain()
      expect(game.seatOf('ring')).toBe(3)
      expect(game.find('stone')).toBeUndefined()
    })
    it('a card in a graveyard (Sepulchral Primordial) is unaffected', () => {
      const game = table()
      game.put(2, 'Grizzly Bears', 'bears', 'graveyardCards'); game.put(3, 'Hill Giant', 'giant', 'graveyardCards')
      game.enter('Sepulchral Primordial', 'sep')
      game.drain([['bears', 'giant']])
      expect([game.seatOf('bears'), game.seatOf('giant')]).toEqual([1, 1])
    })
  })

  describe('PRE45 "controlled by different players"', () => {
    const cast = (change?: (game: any) => void) => {
      const game = table()
      game.put(2, 'Grizzly Bears', 'bears'); game.put(3, 'Hill Giant', 'giant')
      ok(game.cast('Run Away Together', { targetCardIds: ['bears', 'giant'] }))
      change?.(game)
      game.drain()
      return ['bears', 'giant'].filter((id) => game.find(id))
    }
    it('both are returned, also when one moved to a third player', () => {
      expect(cast()).toEqual([])
      expect(cast((game) => game.give('bears', 1))).toEqual([])
    })
    it('neither is, when one player controls both', () => {
      expect(cast((game) => game.give('bears', 3))).toEqual(['bears', 'giant'])
    })
    it('the other one still is, when one has left', () => {
      expect(cast((game) => game.kill('bears'))).toEqual([])
    })
  })
})

describe("pre47-dealt-damage-batches", () => {
  // PRE47: "whenever this is dealt damage" triggers once for all the damage dealt at the same time (603.2c), and "that much" is all of it;
  // "whenever a source deals damage to this" triggers for each source.

  const NAMES = ['Ripjaw Raptor', 'Boros Reckoner', 'Hungering Hydra', 'Nested Ghoul', 'Reaper of Sheoldred', 'Phyrexian Obliterator', "Azor's Elocutors", 'Sun Droplet',
    'Rite of Passage', 'Repercussion', 'Wrathful Raptors', 'Blazing Sunsteel', 'Fungus Sliver', 'Sliver Hivelord', "Chandra's Spitfire", 'Arcbond', 'Green Dragon', 'Contested Game Ball',
    'Grizzly Bears', 'Hill Giant', 'Island', 'Forest', 'Colossal Dreadmaw']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const T = () => familyTable(cards) as any
  // Damage dealt at the same time: [source, recipient card or seat, amount].
  const damage = (g: any, hits: [string, string | number, number][], combatDamage = false) => g.trigger(hits.map(([sourceCardId, to, amount]) => ({
    type: 'damage-dealt', sourceCardId, sourceControllerSeatId: g.seatOf(sourceCardId), sourceIsCreature: true, amount, combatDamage,
    ...(typeof to === 'number' ? { targetSeatId: to } : { targetCardId: to, targetIsCreature: true, targetControllerSeatId: g.seatOf(to) }) })))
  const bears = (g: any) => { g.put(2, 'Grizzly Bears', 'a'); g.put(2, 'Hill Giant', 'b') }

  describe('PRE47: damage dealt at the same time', () => {
    it('enrage triggers once for two blockers in a real combat', () => {
      const g = T(); g.put(1, 'Ripjaw Raptor', 'raptor'); bears(g)
      g.attack('raptor'); g.runTo('declareBlockers')
      block(g, 'a', 'raptor'); block(g, 'b', 'raptor'); g.dealCombatDamage()
      expect(g.stacked('raptor')).toBe(1)
    })
    it('"that much" is all the damage', () => {
      const g = T(); g.put(1, 'Hungering Hydra', 'hydra').plusOneCounters = 9; bears(g)
      damage(g, [['a', 'hydra', 2], ['b', 'hydra', 3]])
      expect(g.stacked('hydra')).toBe(1); g.drain()
      expect(getCounterAmount(g.find('hydra'), '+1/+1')).toBe(14)
    })
    it('Boros Reckoner deals the sum once', () => {
      const g = T(); g.put(1, 'Boros Reckoner', 'reckoner'); bears(g); const life = g.seats[1].lifeTotal
      damage(g, [['a', 'reckoner', 2], ['b', 'reckoner', 3]], true)
      expect(g.stacked('reckoner')).toBe(1); g.drain(['2'])
      expect(g.seats[1].lifeTotal).toBe(life - 5)
    })
    it('damage dealt later triggers again', () => {
      const g = T(); g.put(1, 'Ripjaw Raptor', 'raptor'); bears(g)
      damage(g, [['a', 'raptor', 1]]); damage(g, [['b', 'raptor', 1]])
      expect(g.stacked('raptor')).toBe(2)
    })
    it('"a source deals damage to this" triggers for each source', () => {
      for (const name of ['Nested Ghoul', 'Reaper of Sheoldred', 'Phyrexian Obliterator']) {
        const g = T(); g.put(1, name, 'own'); bears(g)
        damage(g, [['a', 'own', 1], ['b', 'own', 1]])
        expect(g.stacked('own'), name).toBe(2)
      }
      const g = T(); g.put(1, "Azor's Elocutors", 'own'); bears(g)
      damage(g, [['a', 1, 1], ['b', 1, 1]])
      expect(g.stacked('own')).toBe(2)
    })
    it('a player dealt damage by several sources', () => {
      const g = T(); g.put(1, 'Sun Droplet', 'droplet'); bears(g)
      damage(g, [['a', 1, 2], ['b', 1, 3]])
      expect(g.stacked('droplet')).toBe(1); g.drain()
      expect(getCounterAmount(g.find('droplet'), 'charge')).toBe(5)
      g.put(1, 'Contested Game Ball', 'ball'); damage(g, [['a', 1, 2], ['b', 1, 3]], true)
      expect(g.stacked('ball')).toBe(1)
    })
    it('an opponent dealt noncombat damage by several sources', () => {
      const g = T(); g.put(1, "Chandra's Spitfire", 'spitfire'); g.put(1, 'Grizzly Bears', 'a'); g.put(1, 'Hill Giant', 'b')
      damage(g, [['a', 2, 1], ['b', 2, 1]])
      expect(g.stacked('spitfire')).toBe(1)
    })
    it('once for each creature dealt damage, not for each source', () => {
      const g = T(); g.put(1, 'Rite of Passage', 'rite'); g.put(1, 'Repercussion', 'repercussion'); g.put(1, 'Hill Giant', 'x'); g.put(1, 'Colossal Dreadmaw', 'y'); bears(g)
      const life = g.seats[0].lifeTotal
      damage(g, [['a', 'x', 1], ['b', 'x', 1], ['a', 'y', 2]])
      expect(g.stacked('rite')).toBe(2); expect(g.stacked('repercussion')).toBe(2); g.drain()
      expect(g.seats[0].lifeTotal).toBe(life - 4)
      for (const id of ['x', 'y']) expect(getCounterAmount(g.find(id), '+1/+1')).toBe(1)
    })
    it('each Dinosaur dealt damage, an equipped creature, a granted ability', () => {
      const g = T(); g.put(1, 'Wrathful Raptors', 'raptors'); g.put(1, 'Ripjaw Raptor', 'ripjaw'); bears(g)
      damage(g, [['a', 'ripjaw', 1], ['b', 'ripjaw', 1]])
      expect(g.stacked('raptors')).toBe(1)
      const h = T(); h.put(1, 'Hill Giant', 'x'); h.put(1, 'Blazing Sunsteel', 'steel').attachedToCardId = 'x'; bears(h)
      damage(h, [['a', 'x', 1], ['b', 'x', 1]])
      expect(h.stacked('steel')).toBe(1)
      const s = T(); s.put(1, 'Fungus Sliver', 'fungus'); s.put(1, 'Sliver Hivelord', 'lord'); bears(s)
      damage(s, [['a', 'lord', 1], ['b', 'lord', 1]])
      expect(s.stacked('lord')).toBe(1)
    })
    it('a "this turn" trigger: once with the sum for that creature, once for each creature', () => {
      const g = T(); g.put(1, 'Colossal Dreadmaw', 'x'); bears(g)
      const life = g.seats[1].lifeTotal
      g.run('Arcbond', { targetCardId: 'x' })
      damage(g, [['a', 'x', 1], ['b', 'x', 2]])
      expect(g.state.stack.length).toBe(1); g.drain()
      expect(g.seats[1].lifeTotal).toBe(life - 3)
      const h = T(); h.put(1, 'Hill Giant', 'mine'); h.put(1, 'Grizzly Bears', 'mine2'); bears(h); h.enter('Green Dragon', 'dragon'); h.drain()
      damage(h, [['mine', 'b', 1], ['mine2', 'b', 1], ['mine', 'a', 1]])
      expect(h.state.stack.length).toBe(2)
    })
  })
})
