import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { initCatalogSqlJs as initSqlJs } from './support/catalog-sql-compat'
import { describe, expect, it } from 'vitest'
import { getCardLandRulesDefinition } from '../server/card-rules.mjs'
import { executeRuleInstruction } from '../server/rules-instructions.mjs'
import {
  activateLandAbility,
  createRulesRuntimeState,
  resolvePendingKeywordChoice,
  resolveTopOfStack,
} from '../server/rules-engine.mjs'
import { compiled } from './support/compiled'

const oracleText: Record<string, string> = {
  'Diamond Valley':
    '{T}, Sacrifice a creature: You gain life equal to the sacrificed creature\'s toughness.',
  'High Market':
    '{T}: Add {C}.\n{T}, Sacrifice a creature: You gain 1 life.',
  'Keldon Necropolis':
    '{T}: Add {C}.\n{4}{R}, {T}, Sacrifice a creature: Keldon Necropolis deals 2 damage to any target.',
  'Miren, the Moaning Well':
    '{T}: Add {C}.\n{3}, {T}, Sacrifice a creature: You gain life equal to the sacrificed creature\'s toughness.',
}

const typeLines: Record<string, string> = {
  'Diamond Valley': 'Land',
  'High Market': 'Land',
  'Keldon Necropolis': 'Legendary Land',
  'Miren, the Moaning Well': 'Legendary Land',
}

function createSeats(): any {
  return Array.from({ length: 3 }, (_, index) => ({
    id: index + 1,
    resumeToken: `seat-${index + 1}`,
    lifeTotal: 40,
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    mainDeck: [],
    handCards: [],
    battlefieldCards: [],
    graveyardCards: [],
    exileCards: [],
  }))
}

function createState(): any {
  return {
    ...createRulesRuntimeState(),
    rulesEnabled: true,
    activeSeatId: 1,
    step: 'precombatMain',
    prioritySeatId: 1,
    passedPrioritySeatIds: [],
  }
}

function createLand(name: keyof typeof oracleText): any {
  const card = {
    id: name,
    ownerSeatId: 1,
    name,
    type_line: typeLines[name],
    mana_cost: '',
    cmc: 0,
    colors: [],
    keywords: [],
    produced_mana: name === 'Diamond Valley' ? [] : ['C'],
    oracle_text: oracleText[name],
    card_faces: [],
    tokens: [],
    rotation: 0,
  }
  const landRulesDefinition = getCardLandRulesDefinition(card)
  if (!landRulesDefinition) throw new Error(`${name} did not compile`)
  return { ...card, landRulesDefinition }
}

function createPermanent(
  id: string,
  typeLine: string,
  ownerSeatId = 1,
  options: Record<string, unknown> = {},
): any {
  return {
    id,
    ownerSeatId,
    name: id,
    type_line: typeLine,
    mana_cost: '',
    cmc: 0,
    colors: [],
    keywords: [],
    produced_mana: [],
    oracle_text: '',
    card_faces: [],
    tokens: [],
    rotation: 0,
    ...options,
  }
}

function activate(
  seats: ReturnType<typeof createSeats>,
  state: ReturnType<typeof createState>,
  land: ReturnType<typeof createLand>,
  options: {
    targetCardId?: string
    targetSeatId?: number
    sacrificeLandCardId?: string
    additionalPermanentCostCardIds?: string[]
    secondTargetCardId?: string
    secondTargetCounterRemovals?: Record<string, number>
  } = {},
) {
  return activateLandAbility(
    seats,
    state,
    1,
    land.id,
    0,
    options.targetCardId,
    undefined,
    options.targetSeatId,
    undefined,
    undefined,
    undefined,
    options.sacrificeLandCardId,
    undefined,
    options.additionalPermanentCostCardIds,
    options.secondTargetCardId,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    options.secondTargetCounterRemovals,
  )
}

describe('creature-sacrifice life and damage land cohort', () => {
  it('matches all Commander-legal local Oracle profiles and definitions', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const names = Object.keys(oracleText)
    const sqlNames = names.map((name) => `'${name.replaceAll("'", "''")}'`).join(', ')
    const results = database.exec(`
      SELECT name, type_line, mana_cost, cmc, colors, keywords, oracle_text,
        produced_mana, card_faces, legalities
      FROM cards
      WHERE name IN (${sqlNames})
    `)
    const legalPrintings = new Map<string, number>()
    const profiles = new Map<string, Set<string>>()
    const failures: string[] = []
    try {
      for (const row of results[0]?.values ?? []) {
        const [
          name, typeLine, manaCost, cmc, colors, keywords, text, mana, faces, legalities,
        ] = row as [
          string, string, string, number, string, string, string, string, string, string,
        ]
        if (JSON.parse(legalities || '{}').commander !== 'legal') continue
        legalPrintings.set(name, (legalPrintings.get(name) ?? 0) + 1)
        if (text !== oracleText[name]) failures.push(`${name}: unexpected local Oracle text.`)
        const profile = JSON.stringify({
          typeLine,
          manaCost,
          cmc,
          colors: JSON.parse(colors || '[]'),
          keywords: JSON.parse(keywords || '[]'),
          oracleText: text,
          producedMana: JSON.parse(mana || '[]'),
          faces: JSON.parse(faces || '[]'),
        })
        const nameProfiles = profiles.get(name) ?? new Set<string>()
        nameProfiles.add(profile)
        profiles.set(name, nameProfiles)
        if (JSON.parse(faces || '[]').length !== 0) {
          failures.push(`${name}: expected a single-face local profile.`)
        }
        const card = {
          name,
          type_line: typeLine,
          mana_cost: manaCost,
          cmc,
          colors: JSON.parse(colors || '[]'),
          keywords: JSON.parse(keywords || '[]'),
          oracle_text: text,
          produced_mana: JSON.parse(mana || '[]'),
          card_faces: JSON.parse(faces || '[]'),
        }
        if (!getCardLandRulesDefinition(card)) failures.push(`${name}: definition missing.`)
      }
    } finally {
      database.close()
    }

    expect([...legalPrintings.entries()].sort()).toEqual([
      ['Diamond Valley', 1],
      ['High Market', 15],
      ['Keldon Necropolis', 1],
      ['Miren, the Moaning Well', 2],
    ])
    expect([...profiles.keys()].sort()).toEqual([...names].sort())
    expect([...profiles.values()].every((nameProfiles) => nameProfiles.size === 1)).toBe(true)
    expect(failures).toEqual([])
  })

  it('lets Diamond Valley sacrifice any controlled creature and gain its toughness', () => {
    const seats = createSeats()
    const state = createState()
    const land = createLand('Diamond Valley')
    const creature = createPermanent('creature', 'Creature — Beast', 1, { toughness: '5' })
    seats[0].battlefieldCards.push(land, creature)

    expect(activate(seats, state, land).ok).toBe(false)
    expect(activate(seats, state, land, {
      additionalPermanentCostCardIds: ['missing-creature'],
    }).ok).toBe(false)
    expect(land.rotation).toBe(0)
    expect(seats[0].battlefieldCards).toContain(creature)

    expect(activate(seats, state, land, {
      additionalPermanentCostCardIds: [creature.id],
    }).ok).toBe(true)
    expect(land.rotation).toBe(90)
    expect(seats[0].graveyardCards).toContain(creature)
    expect(seats[0].lifeTotal).toBe(40)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].lifeTotal).toBe(45)
  })

  it('lets High Market sacrifice a creature for one life without requiring mana', () => {
    const seats = createSeats()
    const state = createState()
    const land = createLand('High Market')
    const creature = createPermanent('creature', 'Creature — Human')
    seats[0].battlefieldCards.push(land, creature)

    expect(activate(seats, state, land, {
      additionalPermanentCostCardIds: [creature.id],
    }).ok).toBe(true)
    expect(land.rotation).toBe(90)
    expect(seats[0].graveyardCards).toContain(creature)
    expect(seats[0].lifeTotal).toBe(40)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].lifeTotal).toBe(41)
  })

  it('rejects a prohibited sacrifice without paying any High Market activation costs', () => {
    const seats = createSeats()
    const state = createState()
    state.passedPrioritySeatIds = [2]
    seats[0].manaCounters.colorless = 2
    const land = createLand('High Market')
    const creature = createPermanent('equipped-creature', 'Creature — Human', 1, {
      toughness: '4',
      plusOneCounters: 2,
    })
    const suit = createPermanent('assault-suit', 'Artifact — Equipment', 1, {
      name: 'Assault Suit',
      attachedToCardId: creature.id,
      attachedCantBeSacrificed: true,
    })
    seats[0].battlefieldCards.push(land, creature, suit)
    const before = structuredClone({ seats, state })

    expect(activate(seats, state, land, {
      additionalPermanentCostCardIds: [creature.id],
    })).toMatchObject({
      ok: false,
      error: 'A permanent cannot be sacrificed to pay this ability cost.',
    })
    expect({ seats, state }).toEqual(before)
  })

  it('rejects a prohibited sacrifice without paying Miren mana or tapping it', () => {
    const seats = createSeats()
    const state = createState()
    seats[0].manaCounters.colorless = 3
    const land = createLand('Miren, the Moaning Well')
    const creature = createPermanent('equipped-creature', 'Creature — Human', 1, {
      toughness: '4',
      plusOneCounters: 2,
    })
    const suit = createPermanent('assault-suit', 'Artifact — Equipment', 1, {
      name: 'Assault Suit',
      attachedToCardId: creature.id,
      attachedCantBeSacrificed: true,
    })
    seats[0].battlefieldCards.push(land, creature, suit)
    const before = structuredClone({ seats, state })

    expect(activate(seats, state, land, {
      additionalPermanentCostCardIds: [creature.id],
    })).toMatchObject({
      ok: false,
      error: 'A permanent cannot be sacrificed to pay this ability cost.',
    })
    expect({ seats, state }).toEqual(before)
  })

  it('does not partially pay overlapping source counter costs', () => {
    const seats = createSeats()
    const state = createState()
    const land = createLand('High Market')
    land.chargeCounters = 1
    land.landRulesDefinition = {
      ...land.landRulesDefinition,
      activatedAbilities: [{
        kind: 'ruleSequence',
        tapCost: true,
        removeCounterCost: { counterType: 'charge', amount: 1 },
        sourceCounterCost: { counterType: 'charge', amount: 1 },
        instructions: [{ type: 'effectProgram', program: [] }],
      }],
    }
    seats[0].battlefieldCards.push(land)
    const before = structuredClone({ seats, state })

    expect(activate(seats, state, land)).toMatchObject({
      ok: false,
      error: 'The source does not have enough counters to pay the combined ability costs.',
    })
    expect({ seats, state }).toEqual(before)
  })

  it('uses canonical movement for a return-to-hand activation cost', () => {
    const seats = createSeats()
    const state = createState()
    const land = createLand('High Market')
    land.landRulesDefinition = {
      ...land.landRulesDefinition,
      activatedAbilities: [{
        kind: 'ruleSequence',
        additionalPermanentCost: {
          action: 'returnToHand',
          filter: 'creature',
          count: 1,
          requireTapped: true,
        },
        instructions: [{ type: 'effectProgram', program: [] }],
      }],
    }
    const creature = createPermanent('returned-creature', 'Creature — Human', 1, {
      rotation: 90,
    })
    const equipment = createPermanent('attached-equipment', 'Artifact — Equipment', 1, {
      attachedToCardId: creature.id,
    })
    seats[0].battlefieldCards.push(land, creature, equipment)
    seats[0].battlefieldCount = 3

    expect(activate(seats, state, land, {
      additionalPermanentCostCardIds: [creature.id],
    })).toMatchObject({ ok: true })
    expect(seats[0].battlefieldCards).not.toContain(creature)
    expect(seats[0].handCards).toContain(creature)
    expect(equipment.attachedToCardId).toBeUndefined()
    expect(seats[0].battlefieldCount).toBe(seats[0].battlefieldCards.length)
    expect(seats[0].handCount).toBe(1)
  })

  it.each(['sacrifice', 'exile', 'returnToHand'] as const)(
    'rejects overlapping source %s costs without paying either cost',
    (action) => {
    const seats = createSeats()
    const state = createState()
    const land = createLand('High Market')
    land.landRulesDefinition = {
      activatedAbilities: [{
        kind: 'ruleSequence',
        allowSourceAdditionalCost: true,
        additionalPermanentCost: {
          action,
          filter: 'permanent',
          count: 1,
        },
        instructions: [{ type: 'effectProgram', program: [] }],
      }],
    }
    seats[0].battlefieldCards.push(land)
    const before = structuredClone({ seats, state })

    expect(activate(seats, state, land, {
      additionalPermanentCostCardIds: [land.id],
    })).toMatchObject({
      ok: false,
      error: 'The source cannot pay multiple zone-changing costs.',
    })
    expect({ seats, state }).toEqual(before)
    },
  )

  it('rejects a permanent selected for both exile and sacrifice costs before mutation', () => {
    const seats = createSeats()
    const state = createState()
    const source = createLand('High Market')
    source.landRulesDefinition = {
      activatedAbilities: [{
        kind: 'ruleSequence',
        sacrificeSource: false,
        sacrificeLandCost: true,
        additionalPermanentCost: {
          action: 'exile',
          filter: 'land',
          count: 1,
        },
        instructions: [{ type: 'effectProgram', program: [] }],
      }],
    }
    const landCost = createPermanent('overlapping-land-cost', 'Land', 1)
    seats[0].battlefieldCards.push(source, landCost)
    const before = structuredClone({ seats, state })

    expect(activate(seats, state, source, {
      sacrificeLandCardId: landCost.id,
      additionalPermanentCostCardIds: [landCost.id],
    })).toMatchObject({
      ok: false,
      error: 'A permanent cannot pay more than one zone-changing cost.',
    })
    expect({ seats, state }).toEqual(before)
  })

  it('rejects overlapping counter costs on the same non-source permanent', () => {
    const seats = createSeats()
    const state = createState()
    const source = createLand('High Market')
    source.landRulesDefinition = {
      activatedAbilities: [{
        kind: 'ruleSequence',
        tapCost: true,
        sacrificeSource: false,
        secondTargetFilter: 'artifactOrCreature',
        removeCountersFromSecondTargetCost: { counterType: 'charge', amount: 1 },
        additionalPermanentCost: {
          action: 'removeCounters',
          filter: 'artifact',
          count: 1,
          counterType: 'charge',
          amount: 1,
        },
        instructions: [{ type: 'effectProgram', program: [] }],
      }],
    }
    const artifact = createPermanent('overlapping-counter-cost', 'Artifact', 1, {
      chargeCounters: 1,
    })
    seats[0].battlefieldCards.push(source, artifact)
    const before = structuredClone({ seats, state })

    expect(activate(seats, state, source, {
      additionalPermanentCostCardIds: [artifact.id],
      secondTargetCardId: artifact.id,
      secondTargetCounterRemovals: { charge: 1 },
    })).toMatchObject({
      ok: false,
      error: 'The selected permanent does not have enough counters to pay the combined ability costs.',
    })
    expect({ seats, state }).toEqual(before)
  })

  it('uses canonical movement when the activation source returns to hand', () => {
    const seats = createSeats()
    const state = createState()
    const land = createLand('High Market')
    land.landRulesDefinition = {
      ...land.landRulesDefinition,
      activatedAbilities: [{
        kind: 'ruleSequence',
        manaCost: { generic: 1 },
        sacrificeSource: false,
        returnSourceToHand: true,
        instructions: [{ type: 'effectProgram', program: [] }],
      }],
    }
    const equipment = createPermanent('attached-equipment', 'Artifact — Equipment', 1, {
      attachedToCardId: land.id,
    })
    seats[0].battlefieldCards.push(land, equipment)
    seats[0].battlefieldCount = 2
    seats[0].manaCounters.colorless = 1

    expect(activate(seats, state, land)).toMatchObject({ ok: true })
    expect(seats[0].battlefieldCards).not.toContain(land)
    expect(seats[0].handCards).toContain(land)
    expect(equipment.attachedToCardId).toBeUndefined()
    expect(seats[0].battlefieldCount).toBe(1)
    expect(seats[0].handCount).toBe(1)
  })

  it('uses canonical movement for a return-source instruction and preserves its event', () => {
    const seats = createSeats()
    const state = createState()
    const land = createLand('High Market')
    const equipment = createPermanent('attached-equipment', 'Artifact — Equipment', 1, {
      attachedToCardId: land.id,
    })
    seats[0].battlefieldCards.push(land, equipment)
    seats[0].battlefieldCount = 2
    const events: Array<Record<string, unknown>> = []

    expect(executeRuleInstruction(
      seats,
      state,
      { sourceCardId: land.id, controllerSeatId: 1 },
      { type: 'effectProgram', program: [{ op: 'move', objects: { source: true }, to: 'hand', reportDestination: true }] },
      events,
    )).toBeNull()
    expect(seats[0].battlefieldCards).not.toContain(land)
    expect(seats[0].handCards).toContain(land)
    expect(equipment.attachedToCardId).toBeUndefined()
    expect(seats[0].battlefieldCount).toBe(1)
    expect(seats[0].handCount).toBe(1)
    expect(events).toEqual([expect.objectContaining({
      type: 'permanent-returned',
      cardId: land.id,
      cardName: land.name,
      controllerSeatId: 1,
      ownerSeatId: 1,
      isToken: false,
      destination: 'hand',
      // LB1: the permanent as it last existed, for leave-the-battlefield triggers.
      leftBattlefield: true,
      seatId: 1,
      cardSnapshot: expect.objectContaining({ id: land.id }),
    })])
  })

  it('uses canonical movement to return a source from its graveyard', () => {
    const seats = createSeats()
    const state = createState()
    const land = createLand('High Market')
    seats[0].graveyardCards.push(land)
    seats[0].graveyardCount = 1
    const events: Array<Record<string, unknown>> = []

    expect(executeRuleInstruction(
      seats,
      state,
      { sourceCardId: land.id, controllerSeatId: 1 },
      { type: 'effectProgram', program: [{ op: 'mark', mark: 'graveyardCardToHand', value: 'source' }] },
      events,
    )).toBeNull()
    expect(seats[0].graveyardCards).not.toContain(land)
    expect(seats[0].handCards).toContain(land)
    expect(seats[0].graveyardCount).toBe(0)
    expect(seats[0].handCount).toBe(1)
    expect(events).toEqual([{
      type: 'card-moved',
      cardId: land.id,
      cardName: land.name,
      ownerSeatId: 1,
      from: 'graveyard',
      to: 'hand',
    // TM3: a card leaving a graveyard is always reported.
    }, { type: 'cards-left-graveyard', seatId: 1, cardIds: [land.id] }])
  })

  it('uses canonical movement when a rule instruction returns a permanent', () => {
    const seats = createSeats()
    const state = createState()
    const permanent = createPermanent('returned-permanent', 'Artifact', 1, {
      chargeCounters: 2,
    })
    const equipment = createPermanent('attached-equipment', 'Artifact — Equipment', 1, {
      attachedToCardId: permanent.id,
    })
    seats[1].battlefieldCards.push(permanent, equipment)
    seats[1].battlefieldCount = 2
    const events: Array<Record<string, unknown>> = []

    expect(executeRuleInstruction(
      seats,
      state,
      { sourceCardId: 'return-effect', controllerSeatId: 1 },
      compiled({ type: 'returnPermanent', targetCardId: permanent.id }),
      events,
    )).toBeNull()
    expect(seats[1].battlefieldCards).not.toContain(permanent)
    expect(seats[0].handCards).toContain(permanent)
    expect(equipment.attachedToCardId).toBeUndefined()
    expect(seats[1].battlefieldCount).toBe(1)
    expect(seats[0].handCount).toBe(1)
    expect(permanent.chargeCounters).toBe(0)
    expect(events).toEqual([expect.objectContaining({
      type: 'permanent-returned',
      cardId: permanent.id,
      cardName: permanent.name,
      controllerSeatId: 2,
      ownerSeatId: 1,
      isToken: false,
      // LB1: the permanent as it last existed, for leave-the-battlefield triggers.
      leftBattlefield: true,
      seatId: 2,
      cardSnapshot: expect.objectContaining({ id: permanent.id }),
    })])
    expect(events[0].destination).toBeUndefined()
  })

  it('uses canonical movement for associated exiled cards and preserves return events', () => {
    const seats = createSeats()
    const state = createState()
    const first = createPermanent('linked-first', 'Creature — Human', 3, {
      exiledWithCardId: 'return-effect',
    })
    const second = createPermanent('linked-second', 'Creature — Soldier', 1, {
      exiledWithCardId: 'return-effect',
    })
    seats[0].exileCards.push(first)
    seats[0].exileCount = 1
    seats[1].exileCards.push(second)
    seats[1].exileCount = 1
    const events: Array<Record<string, unknown>> = []

    expect(executeRuleInstruction(
      seats,
      state,
      { sourceCardId: 'return-effect', controllerSeatId: 2 },
      { type: 'effectProgram', program: [{ op: 'returnLinkedExileToHand', source: 'source', all: true }] },
      events,
    )).toBeNull()
    expect(seats[0].exileCards).not.toContain(first)
    expect(seats[1].exileCards).not.toContain(second)
    expect(seats[2].handCards).toContain(first)
    expect(seats[0].handCards).toContain(second)
    expect(seats[0].exileCount).toBe(0)
    expect(seats[1].exileCount).toBe(0)
    expect(seats[2].handCount).toBe(1)
    expect(seats[0].handCount).toBe(1)
    expect(events).toEqual([
      {
        type: 'card-returned-to-hand',
        cardId: first.id,
        seatId: 3,
        sourceCardId: 'return-effect',
      },
      {
        type: 'card-returned-to-hand',
        cardId: second.id,
        seatId: 1,
        sourceCardId: 'return-effect',
      },
    ])
  })

  it('uses canonical movement for a resumed creature-from-graveyard choice', () => {
    const seats = createSeats()
    const state = createState()
    const creature = createPermanent('graveyard-creature', 'Creature — Spirit')
    const otherCreature = createPermanent('other-graveyard-creature', 'Creature — Elf')
    seats[0].graveyardCards.push(creature, otherCreature)
    seats[0].graveyardCount = 2
    const where = { token: false, anyOf: [{ types: ['Creature'] }, { types: ['Planeswalker'] }] }
    const instruction = { type: 'effectProgram', program: [
      { do: 'chooseOption', chooser: 'you', bind: 'returned', prompt: 'Choose a card in your graveyard to return to your hand.',
        from: { cards: { player: 'you', zones: [{ zone: 'graveyard', where }] } } },
      { op: 'mark', mark: 'returnedToHand', cardFrom: 'returned' },
    ] }
    const stackObject = {
      id: 'return-graveyard-stack',
      kind: 'activatedAbility',
      sourceCardId: 'return-graveyard-source',
      controllerSeatId: 1,
      cardSnapshot: { name: 'Return Source' },
      instructions: [instruction],
    }
    state.stack.push(stackObject)

    expect(resolveTopOfStack(seats, state)).toMatchObject({ ok: true, pendingKeywordChoice: true })
    expect(state.pendingKeywordChoice).toMatchObject({ kind: 'effect-decision', decision: { type: 'chooseOption' } })
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: creature.id }).ok).toBe(true)
    expect(seats[0].graveyardCards).not.toContain(creature)
    expect(seats[0].handCards).toContain(creature)
    expect(seats[0].graveyardCount).toBe(1)
    expect(seats[0].handCount).toBe(1)
  })

  it('pays Keldon Necropolis costs and damages a legal creature, player, or planeswalker target', () => {
    const targets = [
      {
        target: createPermanent('creature-target', 'Creature — Human', 2, {
          power: '3',
          toughness: '3',
        }),
        choice: (id: string) => ({ targetCardId: id }),
        assertDamage: (target: ReturnType<typeof createPermanent>, lifeTotal: number) => {
          expect(target.damageMarked).toBe(2)
          expect(lifeTotal).toBe(40)
        },
      },
      {
        target: createPermanent('planeswalker-target', 'Planeswalker — Jace', 2, {
          loyalty: '4',
          numberCounter: 4,
        }),
        choice: (id: string) => ({ targetCardId: id }),
        assertDamage: (target: ReturnType<typeof createPermanent>, lifeTotal: number) => {
          expect(target.numberCounter).toBe(2)
          expect(lifeTotal).toBe(40)
        },
      },
      {
        target: null,
        choice: () => ({ targetSeatId: 2 }),
        assertDamage: (_target: null, lifeTotal: number) => {
          expect(lifeTotal).toBe(38)
        },
      },
    ]

    for (const { target, choice, assertDamage } of targets) {
      const seats = createSeats()
      const state = createState()
      const land = createLand('Keldon Necropolis')
      const sacrifice = createPermanent('sacrifice', 'Creature — Beast')
      seats[0].battlefieldCards.push(land, sacrifice)
      if (target) seats[1].battlefieldCards.push(target)
      seats[0].manaCounters.colorless = 4
      seats[0].manaCounters.red = 1

      expect(activate(seats, state, land, {
        ...choice(target?.id ?? ''),
        additionalPermanentCostCardIds: [sacrifice.id],
      }).ok).toBe(true)
      expect(land.rotation).toBe(90)
      expect(seats[0].graveyardCards).toContain(sacrifice)
      expect(resolveTopOfStack(seats, state).ok).toBe(true)
      assertDamage(target, seats[1].lifeTotal)
    }
  })

  it('rejects Keldon Necropolis without the full cost or with an illegal target', () => {
    const seats = createSeats()
    const state = createState()
    const land = createLand('Keldon Necropolis')
    const creature = createPermanent('creature', 'Creature — Beast')
    const landTarget = createPermanent('land-target', 'Land', 2)
    const battleTarget = createPermanent('battle-target', 'Battle — Siege', 2, {
      numberCounter: 5,
    })
    seats[0].battlefieldCards.push(land, creature)
    seats[1].battlefieldCards.push(landTarget, battleTarget)
    seats[0].manaCounters.colorless = 4

    expect(activate(seats, state, land, {
      targetSeatId: 2,
      additionalPermanentCostCardIds: [creature.id],
    }).ok).toBe(false)
    seats[0].manaCounters.red = 1
    expect(activate(seats, state, land, {
      targetCardId: landTarget.id,
      additionalPermanentCostCardIds: [creature.id],
    }).ok).toBe(false)
    expect(land.rotation).toBe(0)
    expect(seats[0].battlefieldCards).toContain(creature)
    expect(seats[0].graveyardCards).not.toContain(creature)
  })

  it('rechecks Keldon Necropolis player targets when the ability resolves', () => {
    const seats = createSeats()
    const state = createState()
    const land = createLand('Keldon Necropolis')
    const creature = createPermanent('sacrifice', 'Creature — Beast')
    seats[0].battlefieldCards.push(land, creature)
    seats[0].manaCounters.colorless = 4
    seats[0].manaCounters.red = 1

    expect(activate(seats, state, land, {
      targetSeatId: 2,
      additionalPermanentCostCardIds: [creature.id],
    }).ok).toBe(true)
    seats[1].isEliminated = true
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[1].lifeTotal).toBe(40)
    expect(seats[0].graveyardCards).toContain(creature)
  })

  it('requires Miren’s three generic mana and gains life equal to a non-Cleric creature’s toughness', () => {
    const seats = createSeats()
    const state = createState()
    const land = createLand('Miren, the Moaning Well')
    const creature = createPermanent('creature', 'Creature — Beast', 1, { toughness: '6' })
    seats[0].battlefieldCards.push(land, creature)

    expect(activate(seats, state, land, {
      additionalPermanentCostCardIds: [creature.id],
    }).ok).toBe(false)
    expect(land.rotation).toBe(0)
    expect(seats[0].battlefieldCards).toContain(creature)

    seats[0].manaCounters.colorless = 3
    expect(activate(seats, state, land, {
      additionalPermanentCostCardIds: [creature.id],
    }).ok).toBe(true)
    expect(land.rotation).toBe(90)
    expect(seats[0].graveyardCards).toContain(creature)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].lifeTotal).toBe(46)
  })
})
