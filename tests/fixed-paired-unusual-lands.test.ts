import { describe, expect, it } from 'vitest'
import { conniveProgram } from '../server/engine/common-programs.mjs'
import {
  getCardLandRulesDefinition,
  getCardSpellDefinition,
  getBattlefieldTriggeredAbilities,
} from '../server/card-rules.mjs'
import {
  executeRuleInstruction,
} from '../server/rules-instructions.mjs'
import {
  resolvePendingKeywordChoice,
  resolveTopOfStack,
} from '../server/rules-resolution.mjs'
import {
  getLandManaAbilityOptions,
} from '../server/rules-characteristics.mjs'
import {
  activateLandAbility,
  playBasicLand,
  tapBasicLandForMana,
} from '../server/rules-engine.mjs'
import {
  markSeatLostLifeThisTurn,
  sacrificePermanentForRules,
} from '../server/rules-state.mjs'
import {
  queueTriggeredAbilities,
} from '../server/rules-stack.mjs'

const fixedPairedUnusualLandNames = [
  'Amonkhet Raceway',
  'Avishkar Raceway',
  'Cascade Bluffs',
  'Dryad Arbor',
  'Dunes of the Dead',
  'Echoing Deeps',
  'Fetid Heath',
  'Fire-Lit Thicket',
  'Flooded Grove',
  "Gods' Eye, Gate to the Reikai",
  'Graven Cairns',
  'Grove of the Burnwillows',
  'Lake of the Dead',
  'Muraganda Raceway',
  'Mystic Gate',
  'Nephalia Academy',
  'Phyrexian Tower',
  'Reliquary Tower',
  'River of Tears',
  'Rugged Prairie',
  'Scorched Ruins',
  'Sunken Ruins',
  'Twilight Mire',
  'Wooded Bastion',
  'Zoetic Cavern',
]

function createCard(name: string, type_line = 'Land', produced_mana: string[] = []): any {
  const card = {
    id: name,
    name,
    type_line,
    mana_cost: '',
    keywords: [] as string[],
    keywordCosts: {},
    tokens: [] as Array<{
      name: string
      type_line: string
      scryfall_uri: string
      power: string
      toughness: string
      colors: string[]
      keywords: string[]
    }>,
    produced_mana,
    oracle_text: '',
    card_faces: [],
    ownerSeatId: 1,
    rotation: 0,
    x: 50,
    y: 50,
  }
  return { ...card, landRulesDefinition: getCardLandRulesDefinition(card) }
}

function createSeats(): any {
  return [1, 2].map((id) => ({
    id,
    resumeToken: `seat-${id}`,
    lifeTotal: 40,
    speed: 0,
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    snowManaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    handCards: [] as ReturnType<typeof createCard>[],
    handCount: 0,
    mainDeck: [] as ReturnType<typeof createCard>[],
    deckCount: 0,
    battlefieldCards: [] as ReturnType<typeof createCard>[],
    battlefieldCount: 0,
    graveyardCards: [] as ReturnType<typeof createCard>[],
    graveyardCount: 0,
    exileCards: [] as ReturnType<typeof createCard>[],
    exileCount: 0,
  }))
}

function createTurnState(): any {
  return {
    turnNumber: 1,
    activeSeatId: 1,
    rulesEnabled: true,
    step: 'precombatMain',
    prioritySeatId: 1,
    passedPrioritySeatIds: [],
    landPlayUsedThisTurn: false,
    landPlayedSeatIdsThisTurn: [] as number[],
    speedAdvancedSeatIdsThisTurn: [] as number[],
    stack: [] as Array<{ label?: string }>,
    continuousEffects: [],
    discardedCardIdsThisTurn: [] as string[],
    pendingKeywordChoice: null as {
      kind: string
      chooserSeatId: number
      stackObjectId?: string
      sourceCardId?: string
      sourceCardName?: string
      instructionIndex?: number
      candidateCards?: { id: string; name: string; seatId: number }[]
      mayPutOnLibraryTop?: boolean
    } | null,
  }
}

describe('fixed, paired, and unusual mana-output lands', () => {
  it('has structured definitions for every card in the completed cohort', () => {
    expect(fixedPairedUnusualLandNames).toHaveLength(25)
    for (const name of fixedPairedUnusualLandNames) {
      expect(getCardLandRulesDefinition(createCard(name)), name).not.toBeNull()
    }
  })

  it('starts a Raceway at speed 1 and grants the max-speed Muraganda output', () => {
    const seats = createSeats()
    const state = createTurnState()
    const muraganda = createCard('Muraganda Raceway', 'Land', ['C'])
    seats[0].handCards.push(muraganda)
    seats[0].handCount = 1

    expect(playBasicLand(seats, state, 1, muraganda.id).ok).toBe(true)
    expect(seats[0].speed).toBe(1)
    expect(getLandManaAbilityOptions(muraganda, seats, state).map((option) => option.colors)).toEqual([
      ['colorless'],
    ])

    seats[1].lifeTotal -= 1
    markSeatLostLifeThisTurn(state, 2, seats)
    seats[1].lifeTotal -= 1
    markSeatLostLifeThisTurn(state, 2, seats)
    expect(seats[0].speed).toBe(2)
    state.turnNumber = 2
    state.speedAdvancedSeatIdsThisTurn = []
    seats[1].lifeTotal -= 1
    markSeatLostLifeThisTurn(state, 2, seats)
    expect(seats[0].speed).toBe(3)
    seats[0].speed = 4
    expect(getLandManaAbilityOptions(muraganda, seats, state).map((option) => option.colors)).toEqual([
      ['colorless'],
      ['colorless', 'colorless'],
    ])
  })

  it('checks Raceway max-speed abilities and pays Avishkar Raceway discard costs', () => {
    const seats = createSeats()
    const state = createTurnState()
    const amonkhet = createCard('Amonkhet Raceway')
    const avishkar = createCard('Avishkar Raceway')
    const target = createCard('Creature', 'Creature — Human')
    const discard = createCard('Discarded card', 'Sorcery')
    amonkhet.ownerSeatId = 1
    avishkar.ownerSeatId = 1
    target.ownerSeatId = 1
    discard.ownerSeatId = 1
    seats[0].battlefieldCards.push(amonkhet, avishkar, target)
    seats[0].handCards.push(discard)
    seats[0].handCount = 1
    seats[0].speed = 3

    expect(activateLandAbility(seats, state, 1, amonkhet.id, 0, target.id).ok).toBe(false)
    seats[0].speed = 4
    expect(activateLandAbility(seats, state, 1, amonkhet.id, 0, target.id).ok).toBe(true)

    amonkhet.rotation = 0
    avishkar.rotation = 0
    seats[0].manaCounters.colorless = 3
    const activation = activateLandAbility(seats, state, 1, avishkar.id, 0, undefined, undefined, undefined, discard.id)
    expect(activation.ok).toBe(true)
    expect(seats[0].handCards).toHaveLength(0)
    expect(seats[0].graveyardCards.map((card) => card.id)).toContain(discard.id)
  })

  it('enforces Dryad Arbor summoning sickness', () => {
    const seats = createSeats()
    const state = createTurnState()
    const arbor = createCard('Dryad Arbor', 'Land Creature — Forest Dryad', ['G'])
    arbor.enteredTurnNumber = 1
    arbor.ownerSeatId = 1
    seats[0].battlefieldCards.push(arbor)

    expect(tapBasicLandForMana(seats, state, 1, arbor.id, 'green').ok).toBe(false)
    state.turnNumber = 2
    expect(tapBasicLandForMana(seats, state, 1, arbor.id, 'green').ok).toBe(true)
  })

  it('tracks River of Tears land-play mana and Grove of the Burnwillows opponent life gain', () => {
    const seats = createSeats()
    const state = createTurnState()
    const river = createCard('River of Tears', 'Land', ['U', 'B'])
    const grove = createCard('Grove of the Burnwillows', 'Land', ['C', 'R', 'G'])
    river.ownerSeatId = 1
    grove.ownerSeatId = 1
    seats[0].battlefieldCards.push(river, grove)

    expect(getLandManaAbilityOptions(river, seats, state).map((option) => option.colors)).toEqual([
      ['blue'],
    ])
    state.landPlayedSeatIdsThisTurn.push(1)
    expect(getLandManaAbilityOptions(river, seats, state).map((option) => option.colors)).toEqual([
      ['black'],
    ])

    expect(tapBasicLandForMana(seats, state, 1, grove.id, undefined, 1)).toMatchObject({
      ok: true,
      manaColor: 'red',
    })
    expect(seats[1].lifeTotal).toBe(41)
  })

  it('pays Phyrexian Tower and Lake of the Dead sacrifice costs', () => {
    const seats = createSeats()
    const state = createTurnState()
    const tower = createCard('Phyrexian Tower')
    const creature = createCard('Creature', 'Creature — Human')
    tower.ownerSeatId = 1
    creature.ownerSeatId = 1
    seats[0].battlefieldCards.push(tower, creature)

    expect(tapBasicLandForMana(seats, state, 1, tower.id, undefined, 1)).toMatchObject({
      ok: false,
      error: 'Choose a creature you control to sacrifice for that mana ability.',
    })
    expect(tapBasicLandForMana(
      seats,
      state,
      1,
      tower.id,
      undefined,
      1,
      undefined,
      undefined,
      creature.id,
    )).toMatchObject({ ok: true, manaColors: ['black', 'black'] })
    expect(seats[0].graveyardCards.map((card) => card.id)).toContain(creature.id)
  })

  it('handles Lake of the Dead entry and its Swamp sacrifice mana cost', () => {
    const seats = createSeats()
    const state = createTurnState()
    const swamp = createCard('Swamp', 'Basic Land — Swamp', ['B'])
    const lake = createCard('Lake of the Dead')
    const secondSwamp = createCard('Second Swamp', 'Basic Land — Swamp', ['B'])
    swamp.ownerSeatId = 1
    lake.ownerSeatId = 1
    secondSwamp.ownerSeatId = 1
    seats[0].battlefieldCards.push(swamp, secondSwamp)
    seats[0].handCards.push(lake)
    seats[0].handCount = 1

    expect(playBasicLand(seats, state, 1, lake.id, { sacrificeLandCardIds: [swamp.id] }).ok).toBe(true)
    expect(seats[0].graveyardCards.map((card) => card.id)).toContain(swamp.id)
    expect(tapBasicLandForMana(
      seats,
      state,
      1,
      lake.id,
      undefined,
      1,
      undefined,
      undefined,
      secondSwamp.id,
    )).toMatchObject({ ok: true, manaColors: ['black', 'black', 'black', 'black'] })
    expect(seats[0].graveyardCards.map((card) => card.id)).toContain(secondSwamp.id)
  })

  it('sacrifices exactly two untapped lands for Scorched Ruins', () => {
    const seats = createSeats()
    const state = createTurnState()
    const first = createCard('First land')
    const second = createCard('Second land')
    const ruins = createCard('Scorched Ruins')
    first.ownerSeatId = 1
    second.ownerSeatId = 1
    ruins.ownerSeatId = 1
    seats[0].battlefieldCards.push(first, second)
    seats[0].handCards.push(ruins)
    seats[0].handCount = 1

    expect(playBasicLand(seats, state, 1, ruins.id)).toMatchObject({
      ok: false,
      error: 'Choose two untapped lands to sacrifice for Scorched Ruins.',
    })
    expect(playBasicLand(seats, state, 1, ruins.id, {
      sacrificeLandCardIds: [first.id, second.id],
    }).ok).toBe(true)
    expect(seats[0].battlefieldCards.map((card) => card.id)).toContain(ruins.id)
    expect(seats[0].graveyardCards.map((card) => card.id)).toEqual(expect.arrayContaining([
      first.id,
      second.id,
    ]))
  })

  it('copies a graveyard land tapped as a Cave and restores Echoing Deeps when it leaves', () => {
    const seats = createSeats()
    const state = createTurnState()
    const deeps = createCard('Echoing Deeps', 'Land — Cave', ['C'])
    const grove = createCard('Grove of the Burnwillows')
    deeps.ownerSeatId = 1
    grove.ownerSeatId = 2
    seats[0].handCards.push(deeps)
    seats[0].handCount = 1
    seats[1].graveyardCards.push(grove)
    seats[1].graveyardCount = 1

    expect(playBasicLand(seats, state, 1, deeps.id, { copyLandCardId: grove.id }).ok).toBe(true)
    const copied = seats[0].battlefieldCards.find((card) => card.id === deeps.id)!
    expect(copied).toMatchObject({
      name: 'Grove of the Burnwillows',
      rotation: 90,
    })
    expect(copied.type_line).toContain('Cave')
    expect(getLandManaAbilityOptions(copied, seats).map((option) => option.colors)).toEqual([
      ['colorless'],
      ['red'],
      ['green'],
    ])

    expect(sacrificePermanentForRules(seats, state, copied.id)).not.toBeNull()
    expect(copied).toMatchObject({
      name: 'Echoing Deeps',
      type_line: 'Land — Cave',
    })
  })

  it("limits Dunes of the Dead and Gods' Eye death triggers to themselves", () => {
    for (const [name, tokenName] of [
      ['Dunes of the Dead', 'Zombie'],
      ["Gods' Eye, Gate to the Reikai", 'Spirit'],
    ]) {
      const seats = createSeats()
      const state = createTurnState()
      const land = createCard(name)
      const otherLand = createCard('Other land')
      land.tokens.push({
        name: tokenName,
        type_line: `Token Creature — ${tokenName}`,
        scryfall_uri: `/test-tokens/${tokenName.toLocaleLowerCase('en')}`,
        power: tokenName === 'Zombie' ? '2' : '1',
        toughness: tokenName === 'Zombie' ? '2' : '1',
        colors: tokenName === 'Zombie' ? ['B'] : [],
        keywords: [],
      })
      land.ownerSeatId = 1
      otherLand.ownerSeatId = 1
      seats[0].battlefieldCards.push(land, otherLand)

      const otherSacrifice = sacrificePermanentForRules(seats, state, otherLand.id)!
      queueTriggeredAbilities(seats, state, [otherSacrifice.event], getBattlefieldTriggeredAbilities)
      expect(state.stack).toHaveLength(0)

      const landSacrifice = sacrificePermanentForRules(seats, state, land.id)!
      queueTriggeredAbilities(seats, state, [landSacrifice.event], getBattlefieldTriggeredAbilities)
      expect(state.stack).toHaveLength(1)
      expect(state.stack[0].label).toContain(tokenName)
      const resolution = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolution, JSON.stringify(resolution)).toMatchObject({ ok: true })
      expect(seats[0].battlefieldCards.some((card) => card.name === tokenName)).toBe(true)
    }
  })

  it('offers Nephalia Academy replacement only for an opponent-caused discard', () => {
    const seats = createSeats()
    const state = createTurnState()
    const academy = createCard('Nephalia Academy')
    const discarded = createCard('Discarded card', 'Sorcery')
    const stackObject = {
      id: 'opponent-spell',
      controllerSeatId: 1,
      sourceCardId: 'opponent-spell-card',
      cardSnapshot: { name: 'Opponent spell' },
      instructions: [],
    }
    academy.ownerSeatId = 2
    discarded.ownerSeatId = 2
    seats[1].battlefieldCards.push(academy)
    seats[1].handCards.push(discarded)
    seats[1].handCount = 1
    seats[1].mainDeck.push(createCard('Library card', 'Sorcery'))
    seats[1].deckCount = 1
    state.stack.push(stackObject)

    executeRuleInstruction(
      seats,
      state,
      stackObject,
      { type: 'effectProgram', program: [{ op: 'draw', players: { seat: 2 }, amount: 1 },
        { op: 'discard', player: { seat: 2 }, count: 1 }] },
      [],
    )
    expect(state.pendingKeywordChoice?.decision?.options).toContainEqual(expect.objectContaining({
      value: `library-top:${discarded.id}` }))
    expect(resolvePendingKeywordChoice(seats, state, 2, {
      value: `library-top:${discarded.id}`,
    }).ok).toBe(true)
    expect(seats[1].mainDeck.map((card) => card.id)).toEqual([
      discarded.id,
    ])
    expect(seats[1].handCards.map((card) => card.id)).toEqual(['Library card'])
    expect(seats[1].graveyardCards).toHaveLength(0)
    expect(state.discardedCardIdsThisTurn).not.toContain(discarded.id)
  })

  it('still draws after Nephalia Academy replaces a discard-before-draw effect', () => {
    const seats = createSeats()
    const state = createTurnState()
    const academy = createCard('Nephalia Academy')
    const discarded = createCard('Discarded card', 'Sorcery')
    const stackObject = {
      id: 'opponent-loot',
      controllerSeatId: 1,
      sourceCardId: 'opponent-loot-card',
      cardSnapshot: { name: 'Opponent loot' },
      instructions: [],
    }
    academy.ownerSeatId = 2
    discarded.ownerSeatId = 2
    seats[1].battlefieldCards.push(academy)
    seats[1].handCards.push(discarded)
    seats[1].handCount = 1
    seats[1].mainDeck.push(createCard('Existing top card', 'Sorcery'))
    seats[1].deckCount = 1
    state.stack.push(stackObject)

    executeRuleInstruction(
      seats,
      state,
      stackObject,
      { type: 'effectProgram', program: [{ op: 'discard', player: { seat: 2 }, count: 1, bind: 'discarded' }, { do: 'if', condition: { bound: 'discarded' }, then: [{ op: 'draw', players: { seat: 2 }, amount: 1 }] }] },
      [],
    )
    expect(resolvePendingKeywordChoice(seats, state, 2, {
      value: `library-top:${discarded.id}`,
    }).ok).toBe(true)
    expect(seats[1].handCards.map((card) => card.id)).toEqual([discarded.id])
    expect(seats[1].mainDeck.map((card) => card.id)).toEqual(['Existing top card'])
    expect(seats[1].graveyardCards).toHaveLength(0)
  })

  it('does not replace a self-caused discard with Nephalia Academy', () => {
    const seats = createSeats()
    const state = createTurnState()
    const academy = createCard('Nephalia Academy')
    const discarded = createCard('Discarded card', 'Sorcery')
    const stackObject = {
      id: 'own-spell',
      controllerSeatId: 2,
      sourceCardId: 'own-spell-card',
      cardSnapshot: { name: 'Own spell' },
      instructions: [],
    }
    academy.ownerSeatId = 2
    discarded.ownerSeatId = 2
    seats[1].battlefieldCards.push(academy)
    seats[1].handCards.push(discarded)
    seats[1].handCount = 1
    state.stack.push(stackObject)

    executeRuleInstruction(
      seats,
      state,
      stackObject,
      { type: 'effectProgram', program: [{ op: 'discard', player: { seat: 2 }, count: 1, bind: 'discarded' }, { do: 'if', condition: { bound: 'discarded' }, then: [{ op: 'draw', players: { seat: 2 }, amount: 1 }] }] },
      [],
    )
    expect(state.pendingKeywordChoice?.mayPutOnLibraryTop).toBeUndefined()
  })

  it('applies Nephalia Academy to an opponent-caused Connive discard', () => {
    const seats = createSeats()
    const state = createTurnState()
    const academy = createCard('Nephalia Academy')
    const creature = createCard('Conniving creature', 'Creature')
    const discarded = createCard('Discarded card', 'Sorcery')
    const stackObject = {
      id: 'opponent-connive',
      kind: 'triggeredAbility',
      controllerSeatId: 1,
      sourceCardId: creature.id,
      cardSnapshot: creature,
      targets: [],
      instructions: [conniveProgram(creature.id)],
    }
    academy.ownerSeatId = 2
    creature.ownerSeatId = 2
    discarded.ownerSeatId = 2
    seats[1].battlefieldCards.push(academy, creature)
    seats[1].handCards.push(discarded)
    seats[1].handCount = 1
    seats[1].mainDeck.push(createCard('Connive draw', 'Instant'))
    state.stack.push(stackObject)
    // The conniving creature's controller (seat 2) draws, then chooses the discard.
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(state.pendingKeywordChoice).toMatchObject({ chooserSeatId: 2 })
    expect(state.pendingKeywordChoice?.decision?.options).toContainEqual(
      expect.objectContaining({ value: `library-top:${discarded.id}` }))

    const result = resolvePendingKeywordChoice(seats, state, 2, {
      value: `library-top:${discarded.id}`,
    })
    expect(result.ok).toBe(true)
    expect(seats[1].mainDeck.map((card) => card.id)).toContain(discarded.id)
    expect(seats[1].graveyardCards).toHaveLength(0)
    expect(creature.plusOneCounters).toBeUndefined()
    expect(state.discardedCardIdsThisTurn).not.toContain(discarded.id)
  })

  it("uses Zoetic Cavern's Morph cost to turn it face up", () => {
    const cavern = {
      ...createCard('Zoetic Cavern', 'Land', ['C']),
      keywords: ['Morph'],
      keywordCosts: {},
    }

    expect(getCardSpellDefinition(cavern)?.morphCost).toEqual({ generic: 2 })
    expect(getCardSpellDefinition(cavern)?.castOnlyFaceDown).toBe(true)
  })
})
