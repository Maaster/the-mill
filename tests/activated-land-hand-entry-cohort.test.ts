import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { initCatalogSqlJs as initSqlJs } from './support/catalog-sql-compat'
import { describe, expect, it } from 'vitest'
import { triggerTargetView } from './support/trigger-targets'
import {
  activateLandAbility,
  playBasicLand,
  queueTriggeredAbilities,
  resolvePendingKeywordChoice,
  resolveTopOfStack,
} from '../server/rules-engine.mjs'
import {
  getBattlefieldTriggeredAbilities,
  getCardLandRulesDefinition,
} from '../server/card-rules.mjs'

const oracleByName = {
  'Talon Gates of Madara': [
    'When this land enters, up to one target creature phases out.',
    '{T}: Add {C}.',
    '{1}, {T}: Add one mana of any color.',
    '{4}: Put this card from your hand onto the battlefield.',
  ].join('\n'),
  'Terrain Generator': [
    '{T}: Add {C}.',
    '{2}, {T}: You may put a basic land card from your hand onto the battlefield tapped.',
  ].join('\n'),
  'Urban Retreat': [
    'This land enters tapped.',
    '{T}: Add {G}, {W}, or {U}.',
    '{2}, Return a tapped creature you control to its owner\'s hand: Put this card from your hand onto the battlefield. Activate only as a sorcery.',
  ].join('\n'),
} as const

const expectedProfiles = {
  'Talon Gates of Madara': 2,
  'Terrain Generator': 9,
  'Urban Retreat': 3,
} as const

function createSeat(id = 1): any {
  return {
    id,
    resumeToken: `seat-${id}`,
    lifeTotal: 40,
    mainDeck: [],
    handCards: [],
    handCount: 0,
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    battlefieldCards: [],
    battlefieldCount: 0,
    graveyardCards: [],
    graveyardCount: 0,
    exileCards: [],
    exileCount: 0,
    phasedOutPermanentGroups: [],
  }
}

function createTurnState(overrides = {}): any {
  return {
    turnNumber: 1,
    activeSeatId: 1,
    rulesEnabled: true,
    step: 'precombatMain',
    prioritySeatId: 1,
    passedPrioritySeatIds: [],
    landPlayUsedThisTurn: false,
    stack: [],
    continuousEffects: [],
    replacementEffects: [],
    ...overrides,
  }
}

function createCard(
  id: string,
  name: string,
  typeLine: string,
  oracleText = '',
  ownerSeatId?: number,
): any {
  const card = {
    id,
    name,
    scryfall_uri: `local-catalog:${id}`,
    type_line: typeLine,
    mana_cost: '',
    cmc: 0,
    colors: [],
    keywords: [],
    keywordValues: {},
    keywordCosts: {},
    oracle_text: oracleText,
    card_faces: [],
    tokens: [],
    rotation: 0,
    produced_mana: name === 'Talon Gates of Madara'
      ? ['B', 'C', 'G', 'R', 'U', 'W']
      : name === 'Urban Retreat' ? ['G', 'U', 'W']
        : name === 'Terrain Generator' ? ['C'] : [],
    ...(ownerSeatId === undefined ? {} : { ownerSeatId }),
  }
  const landRulesDefinition = getCardLandRulesDefinition(card)
  return landRulesDefinition ? { ...card, landRulesDefinition } : card
}

function handLand(name: keyof typeof oracleByName, id: string) {
  return createCard(id, name, 'Land', oracleByName[name])
}

describe('final three-land cohort', () => {
  it('verifies exact Commander-legal catalog Oracle text and compiles every local profile', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const names = Object.keys(oracleByName)
    const result = database.exec(`
      SELECT name, type_line, mana_cost, colors, keywords, keyword_values,
        keyword_costs, oracle_text, produced_mana, card_faces, legalities
      FROM cards
      WHERE name IN (${names.map((name) => `'${name}'`).join(', ')})
    `)
    const counts = new Map<string, number>()
    const failures: string[] = []
    try {
      for (const row of result[0]?.values ?? []) {
        const [
          nameValue, typeLine, manaCost, colors, keywords, keywordValues,
          keywordCosts, oracleText, producedMana, cardFaces, legalities,
        ] = row as [string, string, string, string, string, string, string, string, string, string, string]
        if (JSON.parse(legalities || '{}').commander !== 'legal') continue
        const name = nameValue as keyof typeof oracleByName
        counts.set(name, (counts.get(name) ?? 0) + 1)
        if (oracleText.trim() !== oracleByName[name]) {
          failures.push(`${name}: Oracle text differs from the verified local profile`)
          continue
        }
        const definition = getCardLandRulesDefinition({
          name,
          type_line: typeLine,
          mana_cost: manaCost,
          colors: JSON.parse(colors || '[]'),
          keywords: JSON.parse(keywords || '[]'),
          keywordValues: JSON.parse(keywordValues || '{}'),
          keywordCosts: JSON.parse(keywordCosts || '{}'),
          oracle_text: oracleText,
          produced_mana: JSON.parse(producedMana || '[]'),
          card_faces: JSON.parse(cardFaces || '[]'),
        })
        if (!definition) failures.push(`${name}: land definition did not compile`)
        if (name === 'Talon Gates of Madara'
          && definition?.activatedAbilities?.[0]?.activationZone !== 'hand') {
          failures.push(`${name}: hand ability was not compiled`)
        }
        if (name === 'Terrain Generator'
          && !JSON.stringify(definition?.activatedAbilities?.[0]?.instructions ?? []).includes('"basicLandOnly":true')) {
          failures.push(`${name}: basic-land-only filter was not compiled`)
        }
        if (name === 'Urban Retreat'
          && (definition?.entry?.kind !== 'tapped'
            || definition.activatedAbilities?.[0]?.sorcerySpeed !== true
            || definition.activatedAbilities?.[0]?.additionalPermanentCost?.requireTapped !== true)) {
          failures.push(`${name}: tapped entry, sorcery timing, or tapped-creature cost was not compiled`)
        }
      }
    } finally {
      database.close()
    }
    for (const [name, minCount] of Object.entries(expectedProfiles)) {
      expect(counts.get(name) ?? 0, `Expected at least ${minCount} Commander-legal printing(s) of ${name}`)
        .toBeGreaterThanOrEqual(minCount)
    }
    expect(failures).toEqual([])
  })

  it('activates Talon Gates from hand at priority without an unstated sorcery restriction and phases a chosen creature out', () => {
    const seats = [createSeat(1), createSeat(2)]
    const state = createTurnState({
      activeSeatId: 2,
      prioritySeatId: 1,
      step: 'upkeep',
    })
    const talon = handLand('Talon Gates of Madara', 'talon-hand')
    const target = createCard('target-creature', 'Target Creature', 'Creature — Scout')
    const noncreature = createCard('not-creature', 'Noncreature', 'Artifact')
    seats[0].handCards.push(talon)
    seats[0].handCount = 1
    seats[0].battlefieldCards.push(target, noncreature)
    seats[0].battlefieldCount = 2
    seats[0].manaCounters.colorless = 4

    expect(activateLandAbility(seats, state, 1, talon.id, 0)).toMatchObject({ ok: true })
    expect(seats[0].handCards).toContain(talon)
    expect(seats[0].manaCounters.colorless).toBe(0)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(triggerTargetView(state)).toMatchObject({
      kind: 'triggerTarget',
      targetKind: 'creature',
      candidateCards: [{ id: target.id }],
      optionalSelection: true,
    })
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: noncreature.id }).ok).toBe(false)
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: target.id }).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].battlefieldCards.some((card) => card.id === target.id)).toBe(false)
    expect(seats[0].phasedOutPermanentGroups?.[0].cards.map((entry) => entry.card.id))
      .toContain(target.id)
  })

  it('allows declining Talon Gates’ up-to-one target and does not phase out a vanished target', () => {
    const seats = [createSeat(1), createSeat(2)]
    const state = createTurnState()
    const talon = handLand('Talon Gates of Madara', 'talon-optional')
    const target = createCard('optional-creature', 'Optional Creature', 'Creature — Scout')
    seats[0].handCards.push(talon)
    seats[0].battlefieldCards.push(target)
    seats[0].manaCounters.colorless = 4

    expect(activateLandAbility(seats, state, 1, talon.id, 0).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: 'decline' }).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].battlefieldCards.some((card) => card.id === target.id)).toBe(true)
    expect(seats[0].phasedOutPermanentGroups).toEqual([])

    const nextTalon = handLand('Talon Gates of Madara', 'talon-vanished-target')
    seats[0].handCards.push(nextTalon)
    seats[0].manaCounters.colorless = 4
    expect(activateLandAbility(seats, state, 1, nextTalon.id, 0).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: target.id }).ok).toBe(true)
    seats[0].battlefieldCards.splice(
      seats[0].battlefieldCards.findIndex((card) => card.id === target.id),
      1,
    )
    seats[0].graveyardCards.push(target)
    expect(resolveTopOfStack(seats, state)).toMatchObject({ ok: true })
    expect(seats[0].phasedOutPermanentGroups).toEqual([])
  })

  it('queues the same optional phase-out trigger when Talon Gates is played normally', () => {
    const seats = [createSeat(1), createSeat(2)]
    const state = createTurnState()
    const talon = handLand('Talon Gates of Madara', 'talon-normal-play')
    const creature = createCard('normal-play-creature', 'Creature', 'Creature — Scout')
    seats[0].handCards.push(talon)
    seats[0].battlefieldCards.push(creature)

    expect(playBasicLand(seats, state, 1, talon.id).ok).toBe(true)
    const entryEvent = {
      type: 'permanent-entered',
      cardId: talon.id,
      seatId: 1,
      scryfallUri: talon.scryfall_uri,
      typeLine: talon.type_line,
      name: talon.name,
    }
    queueTriggeredAbilities(
      seats,
      state,
      [entryEvent],
      getBattlefieldTriggeredAbilities,
    )
    expect(triggerTargetView(state)).toMatchObject({
      kind: 'triggerTarget',
      targetKind: 'creature',
      candidateCards: [{ id: creature.id }],
      optionalSelection: true,
    })
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: creature.id }).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].battlefieldCards.some((card) => card.id === creature.id)).toBe(false)
  })

  it('resolves Talon Gates’ entry trigger without a target when no creature is legal', () => {
    const seats = [createSeat(1), createSeat(2)]
    const state = createTurnState()
    const talon = handLand('Talon Gates of Madara', 'talon-no-target')
    seats[0].handCards.push(talon)
    seats[0].manaCounters.colorless = 4

    expect(activateLandAbility(seats, state, 1, talon.id, 0).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(state.pendingKeywordChoice).toBeUndefined()
    expect(state.stack.at(-1)?.kind).toBe('triggeredAbility')
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].phasedOutPermanentGroups).toEqual([])
  })

  it('requires a legal hand source owned by the activating player and preserves ordinary Talon timing', () => {
    const seats = [createSeat(1), createSeat(2)]
    const state = createTurnState()
    const wrongOwner = handLand('Talon Gates of Madara', 'wrong-owner')
    wrongOwner.ownerSeatId = 2
    const opponentCard = handLand('Talon Gates of Madara', 'opponent-hand')
    const nonland = createCard('not-land', 'Not a Land', 'Creature — Scout')
    seats[0].handCards.push(wrongOwner, nonland)
    seats[1].handCards.push(opponentCard)
    seats[0].manaCounters.colorless = 12

    expect(activateLandAbility(seats, state, 1, wrongOwner.id, 0).ok).toBe(false)
    expect(activateLandAbility(seats, state, 1, opponentCard.id, 0).ok).toBe(false)
    nonland.landRulesDefinition = {
      activatedAbilities: [{
        kind: 'ruleSequence',
        activationZone: 'hand',
        manaCost: { generic: 0 },
        tapCost: false,
        sacrificeSource: false,
        instructions: [{ type: 'effectProgram', program: [{ op: 'putSourceFromHand' }] }],
      }],
    }
    expect(activateLandAbility(seats, state, 1, nonland.id, 0).ok).toBe(false)
    const onBattlefield = handLand('Talon Gates of Madara', 'wrong-zone')
    seats[0].handCards = []
    seats[0].battlefieldCards.push(onBattlefield)
    expect(activateLandAbility(seats, state, 1, onBattlefield.id, 0).ok).toBe(false)

    const validTalon = handLand('Talon Gates of Madara', 'instant-timing')
    seats[0].handCards.push(validTalon)
    state.activeSeatId = 2
    state.prioritySeatId = 1
    state.step = 'end'
    expect(activateLandAbility(seats, state, 1, validTalon.id, 0).ok).toBe(true)
  })

  it('filters Terrain Generator to basic lands and puts the chosen land onto the battlefield tapped', () => {
    const seats = [createSeat(1), createSeat(2)]
    const state = createTurnState()
    const generator = createCard(
      'terrain-generator',
      'Terrain Generator',
      'Land',
      oracleByName['Terrain Generator'],
    )
    generator.landRulesDefinition = getCardLandRulesDefinition(generator) ?? undefined
    const basic = createCard('basic', 'Forest', 'Basic Land — Forest')
    const nonbasic = createCard('nonbasic', 'Nonbasic Land', 'Land — Forest')
    const spell = createCard('spell', 'Spell', 'Sorcery')
    seats[0].battlefieldCards.push(generator)
    seats[0].handCards.push(nonbasic, basic, spell)
    seats[0].manaCounters.colorless = 2

    expect(activateLandAbility(seats, state, 1, generator.id, 0).ok).toBe(true)
    expect(resolveTopOfStack(seats, state)).toMatchObject({ ok: true, pendingKeywordChoice: true })
    expect(state.pendingKeywordChoice?.decision?.options?.map((option) => option.value)).toEqual([basic.id, 'decline'])
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: nonbasic.id }).ok).toBe(false)
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: basic.id }).ok).toBe(true)
    expect(state.stack).toHaveLength(0)
    expect(seats[0].battlefieldCards.find((card) => card.id === basic.id)?.rotation).toBe(90)
    expect(seats[0].handCards.map((card) => card.id)).toEqual([nonbasic.id, spell.id])
    expect(generator.rotation).toBe(90)
    expect(seats[0].manaCounters.colorless).toBe(0)
  })

  it('applies Urban Retreat’s tapped entry both on a normal land play and its hand ability', () => {
    const seats = [createSeat(1), createSeat(2)]
    const state = createTurnState()
    const normal = handLand('Urban Retreat', 'urban-normal')
    seats[0].handCards.push(normal)
    expect(playBasicLand(seats, state, 1, normal.id).ok).toBe(true)
    expect(seats[0].battlefieldCards.find((card) => card.id === normal.id)?.rotation).toBe(90)

    const activated = handLand('Urban Retreat', 'urban-activated')
    const creature = createCard('tapped-creature', 'Tapped Creature', 'Creature — Scout', '', 2)
    creature.rotation = 90
    seats[0].handCards.push(activated)
    seats[0].battlefieldCards.push(creature)
    seats[0].manaCounters.colorless = 2
    const ability = getCardLandRulesDefinition(activated)?.activatedAbilities?.[0]
    expect(ability?.activationZone).toBe('hand')
    expect(activateLandAbility(
      seats,
      state,
      1,
      activated.id,
      0,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      [creature.id],
    ).ok).toBe(true)
    expect(seats[1].handCards).toContain(creature)
    expect(seats[0].handCards).toContain(activated)
    expect(seats[0].battlefieldCards.some((card) => card.id === activated.id)).toBe(false)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].battlefieldCards.find((card) => card.id === activated.id)?.rotation).toBe(90)
    expect(seats[0].manaCounters.colorless).toBe(0)
  })

  it('enforces Urban Retreat’s tapped-creature cost and sorcery-speed restriction', () => {
    const seats = [createSeat(1), createSeat(2)]
    const untappedTiming = createTurnState({ activeSeatId: 2, prioritySeatId: 1, step: 'upkeep' })
    const urban = handLand('Urban Retreat', 'urban-wrong-timing')
    const tapped = createCard('tapped', 'Tapped Creature', 'Creature — Scout')
    tapped.rotation = 90
    seats[0].handCards.push(urban)
    seats[0].battlefieldCards.push(tapped)
    seats[0].manaCounters.colorless = 4
    const costArgs = [
      undefined, undefined, undefined, undefined, undefined, undefined,
      undefined, [tapped.id],
    ] as const

    expect(activateLandAbility(seats, untappedTiming, 1, urban.id, 0, ...costArgs).ok).toBe(false)
    expect(seats[0].battlefieldCards).toContain(tapped)

    untappedTiming.activeSeatId = 1
    untappedTiming.step = 'precombatMain'
    const wrongCreature = createCard('wrong-creature', 'Untapped Creature', 'Creature — Scout')
    seats[0].battlefieldCards.push(wrongCreature)
    expect(activateLandAbility(
      seats, untappedTiming, 1, urban.id, 0,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      [wrongCreature.id],
    ).ok).toBe(false)
    expect(seats[0].handCards).toContain(urban)
    expect(seats[0].manaCounters.colorless).toBe(4)
  })
})
