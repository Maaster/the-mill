import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { initCatalogSqlJs as initSqlJs } from './support/catalog-sql-compat'
import { beforeAll, describe, expect, it } from 'vitest'
import { legacy, compiled } from './support/compiled'
import { exileUntilSourceLeavesForRules } from '../server/rules-state/rules-linked-exile.mjs'
import { destroyPermanentForRules } from '../server/rules-state.mjs'
import {
  advanceCombatStep,
  declareAttacker,
} from '../server/combat-rules.mjs'
import {
  getBattlefieldContinuousEffects,
  getBattlefieldTriggeredAbilities,
  getCardActivatedAbilityDefinition,
  getCardKeywordAbilitySummary,
  getCardRuleDefinition,
} from '../server/card-rules.mjs'
import { activateKeywordAbility } from '../server/rules-casting.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { activateLandAbility, queueTriggeredAbilities } from '../server/rules-stack.mjs'
import {
  resolvePendingKeywordChoice,
  resolveTopOfStack,
} from '../server/rules-resolution.mjs'
import { getLandManaOptionsForGame } from '../server/rules-mana.mjs'
import {
  executeRuleInstruction,
  isValidRuleInstruction,
} from '../server/rules-instructions.mjs'

const cardNames = [
  'Luxa River Shrine',
  "Magistrate's Scepter",
  'Magnetic Web',
  'Mercadian Lift',
  'Mindsplice Apparatus',
  'Moxite Refinery',
  'Naked Singularity',
  'Netherborn Altar',
  'Otherworld Atlas',
  'Pinnacle Kill-Ship',
  'Power Conduit',
  'Relic Amulet',
  'Rescue Skiff',
  'Rimefire Torque',
  'Serrated Arrows',
  'Sledge-Class Seedship',
  'Smokestack',
  'Specimen Freighter',
  'Sun Droplet',
  'Surge Node',
  'Susurian Dirgecraft',
  'Synthesizer Labship',
  'That Which Was Taken',
  'The Earth Crystal',
  'The Millennium Calendar',
  'The Ozolith',
  'Trigon of Corruption',
  'Trigon of Mending',
  'Vat of Rebirth',
  'Weapon Rack',
]

type CatalogCard = {
  name: string
  type_line: string
  cmc: number
  mana_cost: string
  colors: string[]
  keywords: string[]
  keywordValues: Record<string, unknown>
  keywordCosts: Record<string, unknown>
  oracle_text: string
  produced_mana: string[]
  card_faces: unknown[]
}

const catalogCards = new Map<string, CatalogCard>()

beforeAll(async () => {
  const SQL = await initSqlJs()
  const database = new SQL.Database()
  const escapedNames = cardNames.map((name) => `'${name.replaceAll("'", "''")}'`).join(', ')
  try {
    const rows = database.exec(`
      SELECT name, type_line, cmc, mana_cost, colors, keywords, keyword_values,
        keyword_costs, oracle_text, produced_mana, card_faces
      FROM cards
      WHERE name IN (${escapedNames})
      GROUP BY name
    `)[0]?.values ?? []
    for (const row of rows) {
      const [
        name, typeLine, cmc, manaCost, colors, keywords, keywordValues,
        keywordCosts, oracleText, producedMana, cardFaces,
      ] = row as [string, string, number, string, string, string, string, string, string, string, string]
      catalogCards.set(name, {
        name,
        type_line: typeLine,
        cmc,
        mana_cost: manaCost,
        colors: JSON.parse(colors || '[]') as string[],
        keywords: JSON.parse(keywords || '[]') as string[],
        keywordValues: JSON.parse(keywordValues || '{}') as Record<string, unknown>,
        keywordCosts: JSON.parse(keywordCosts || '{}') as Record<string, unknown>,
        oracle_text: oracleText,
        produced_mana: JSON.parse(producedMana || '[]') as string[],
        card_faces: JSON.parse(cardFaces || '[]') as unknown[],
      })
    }
  } finally {
    database.close()
  }
})

function validateInstructions(instructions: Record<string, unknown>[] = []) {
  for (const instruction of instructions) {
    expect(isValidRuleInstruction(instruction), String(instruction.type)).toBe(true)
    for (const value of Object.values(instruction)) {
      if (!Array.isArray(value)) continue
      for (const item of value) {
        if (item && typeof item === 'object' && 'type' in item) {
          validateInstructions([item as Record<string, unknown>])
        } else if (item && typeof item === 'object' && 'instructions' in item) {
          validateInstructions((item as { instructions?: Record<string, unknown>[] }).instructions)
        }
      }
    }
  }
}

describe('counter placement and movement issue #286', () => {
  it.each(cardNames)('%s has a valid local rules profile', (name) => {
    const card = catalogCards.get(name)
    expect(card, `catalog entry for ${name}`).toBeDefined()
    const profile = getCardRuleDefinition(card)
    expect(profile, `rules profile for ${name}`).toBeTruthy()
    const abilities = [
      ...(profile?.triggeredAbilities ?? []),
      ...(profile?.activatedAbilities ?? []),
      ...(getCardActivatedAbilityDefinition(card, [])?.activatedAbilities ?? []),
    ]
    for (const ability of abilities) {
      validateInstructions(ability.instructions)
    }
  })

  it('uses the authored Serrated Arrows counter shot and zero-counter upkeep sacrifice', () => {
    const arrows: any = { ...catalogCards.get('Serrated Arrows'), id: 'arrows', rotation: 0,
      arrowheadCounters: 3 }
    const target: any = { id: 'arrows-target', name: 'Arrows Target', type_line: 'Creature — Test',
      power: '2', toughness: '2', colors: [], keywords: [], rotation: 0 }
    const seat = { id: 1, resumeToken: 'one', lifeTotal: 40,
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 5 },
      battlefieldCards: [arrows, target], handCards: [], graveyardCards: [], exileCards: [] }
    const seats = [seat]
    const turnState: any = { rulesEnabled: true, turnNumber: 1, step: 'precombatMain', activeSeatId: 1,
      prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    const profile = getCardRuleDefinition(arrows)
    expect(profile?.entryCounters).toEqual([{ counterType: 'arrowhead', amount: 3 }])
    expect(profile?.activatedAbilities?.[0]?.instructions[0]).toMatchObject({
      type: 'effectProgram', program: [{ op: 'addCounters', counterType: '-1/-1', amount: 1 }],
    })

    expect(activateLandAbility(seats, turnState, 1, arrows.id, 0, target.id).ok).toBe(true)
    expect(arrows.arrowheadCounters).toBe(2)
    expect(resolveTopOfStack(seats, turnState).ok).toBe(true)
    expect(target.minusOneCounters).toBe(1)

    arrows.arrowheadCounters = 1
    expect(queueTriggeredAbilities(seats, turnState, [{ type: 'upkeep-begins', seatId: 1 }],
      getBattlefieldTriggeredAbilities)).toBe(0)
    arrows.arrowheadCounters = 0
    arrows.counters = { arrowhead: 0 }
    expect(queueTriggeredAbilities(seats, turnState, [{ type: 'upkeep-begins', seatId: 1 }],
      getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, turnState).ok).toBe(true)
    expect(seat.battlefieldCards).not.toContain(arrows)
    expect(seat.graveyardCards).toContain(arrows)
  })

  it.each([
    'Pinnacle Kill-Ship',
    'Rescue Skiff',
    'Sledge-Class Seedship',
    'Specimen Freighter',
    'Susurian Dirgecraft',
    'Synthesizer Labship',
  ])('%s keeps its Station ability structured', (name) => {
    expect(getCardKeywordAbilitySummary(catalogCards.get(name))?.station).toBeDefined()
  })

  it('pays Moxite Refinery X from a second permanent and uses X for its chosen mode', () => {
    const refinery = { ...catalogCards.get('Moxite Refinery'), id: 'refinery', rotation: 0 }
    const target: any = {
      id: 'counter-target',
      name: 'Counter Target',
      type_line: 'Artifact',
      rotation: 0,
      chargeCounters: 0,
    }
    const paymentPermanent = {
      id: 'shrouded-counter-source',
      name: 'Shrouded Counter Source',
      type_line: 'Artifact',
      keywords: ['Shroud'],
      rotation: 0,
      chargeCounters: 4,
    }
    const seat = {
      id: 1,
      resumeToken: 'one',
      lifeTotal: 40,
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 2 },
      battlefieldCards: [refinery, target, paymentPermanent],
      handCards: [],
      graveyardCards: [],
      exileCards: [],
    }
    const seats = [seat]
    const turnState: any = {
      rulesEnabled: true,
      step: 'precombatMain',
      turnNumber: 1,
      activeSeatId: 1,
      prioritySeatId: 1,
      passedPrioritySeatIds: [],
      stack: [],
      continuousEffects: [],
      replacementEffects: [],
    }
    const activation = activateLandAbility(
      seats, turnState, 1, refinery.id, 0,
      target.id, 2, undefined, undefined, undefined, undefined, undefined, undefined,
      undefined, paymentPermanent.id, undefined, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined, { charge: 2 }, 'charge',
    )

    expect(activation.ok, activation.error).toBe(true)
    expect(paymentPermanent.chargeCounters).toBe(2)
    expect(target.chargeCounters).toBe(0)
    expect(turnState.stack[0].xValue).toBe(2)
    expect(turnState.stack[0].instructions).toEqual([legacy({
      type: 'addCounter',
      targetCardId: target.id,
      targetFilter: 'artifact',
      counterType: 'charge',
      amount: 'eventXValue',
    })])
    const resolution = resolveTopOfStack(seats, turnState)
    expect(resolution.ok, resolution.error).toBe(true)
    expect(target.chargeCounters).toBe(2)
  })

  it('moves a counter from a cost permanent to the target chosen for Power Conduit mode', () => {
    const conduit = { ...catalogCards.get('Power Conduit'), id: 'conduit', rotation: 0 }
    const target: any = {
      id: 'conduit-target',
      name: 'Conduit Target',
      type_line: 'Creature — Test',
      rotation: 0,
      plusOneCounters: 0,
    }
    const counterSource = {
      id: 'conduit-counter-source',
      name: 'Conduit Counter Source',
      type_line: 'Artifact',
      rotation: 0,
      chargeCounters: 1,
    }
    const seat = {
      id: 1,
      resumeToken: 'one',
      lifeTotal: 40,
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
      battlefieldCards: [conduit, target, counterSource],
      handCards: [],
      graveyardCards: [],
      exileCards: [],
    }
    const seats = [seat]
    const turnState: any = {
      rulesEnabled: true,
      step: 'precombatMain',
      turnNumber: 1,
      activeSeatId: 1,
      prioritySeatId: 1,
      passedPrioritySeatIds: [],
      stack: [],
      continuousEffects: [],
      replacementEffects: [],
    }

    const activation = activateLandAbility(
      seats, turnState, 1, conduit.id, 0,
      target.id, undefined, undefined, undefined, undefined, undefined, undefined,
      undefined, undefined, counterSource.id, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined, undefined, { charge: 1 }, 'plus-one',
    )

    expect(activation.ok, activation.error).toBe(true)
    expect(counterSource.chargeCounters).toBeUndefined()
    expect(resolveTopOfStack(seats, turnState).ok).toBe(true)
    expect(target.plusOneCounters).toBe(1)
  })

  it('applies Naked Singularity to basic land mana options', () => {
    const singularity = { ...catalogCards.get('Naked Singularity'), id: 'singularity' }
    const seats = [{
      id: 1,
      resumeToken: 'one',
      battlefieldCards: [singularity],
    }]
    const basicLands = [
      ['Plains', 'W', 'red'],
      ['Island', 'U', 'green'],
      ['Swamp', 'B', 'white'],
      ['Mountain', 'R', 'blue'],
      ['Forest', 'G', 'black'],
    ] as const
    for (const [name, producedMana, expectedColor] of basicLands) {
      const land = {
        id: name.toLocaleLowerCase('en'),
        name,
        type_line: `Basic Land — ${name}`,
        produced_mana: [producedMana],
      }
      expect(getLandManaOptionsForGame(land, seats, {}), name).toEqual([expectedColor])
    }
  })

  it('adds one Millennium Calendar time counter per permanent untapped during the untap step', () => {
    const calendar: any = { ...catalogCards.get('The Millennium Calendar'), id: 'calendar' }
    const seat = {
      id: 1,
      resumeToken: 'one',
      battlefieldCards: [calendar],
      handCards: [],
    }
    const seats = [seat]
    const turnState: any = {
      turnNumber: 1,
      activeSeatId: 1,
      stack: [],
      continuousEffects: [],
    }
    const events = [
      { type: 'permanent-became-untapped', cardId: 'land-one', seatId: 1, duringUntapStep: true },
      { type: 'permanent-became-untapped', cardId: 'land-two', seatId: 1, duringUntapStep: true },
    ]

    expect(queueTriggeredAbilities(seats, turnState, events, getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, turnState).ok).toBe(true)
    expect(calendar.timeCounters).toBe(2)
  })

  it('adds Sun Droplet counters equal to damage dealt to its controller', () => {
    const droplet: any = { ...catalogCards.get('Sun Droplet'), id: 'droplet' }
    const seat = {
      id: 1,
      resumeToken: 'one',
      battlefieldCards: [droplet],
      handCards: [],
    }
    const seats = [seat]
    const turnState: any = {
      turnNumber: 1,
      activeSeatId: 1,
      stack: [],
      continuousEffects: [],
    }
    const events = [{ type: 'damage-dealt', targetSeatId: 1, amount: 3 }]

    expect(queueTriggeredAbilities(seats, turnState, events, getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, turnState).ok).toBe(true)
    expect(droplet.chargeCounters).toBe(3)
  })

  it('moves all counter types from a departing creature to The Ozolith', () => {
    const ozolith: any = { ...catalogCards.get('The Ozolith'), id: 'ozolith' }
    const departedSnapshot = {
      id: 'departed-creature',
      name: 'Departed Creature',
      type_line: 'Creature — Test',
      counters: { charge: 2, experience: 3 },
    }
    const seat = {
      id: 1,
      resumeToken: 'one',
      battlefieldCards: [ozolith],
      handCards: [],
    }
    const seats = [seat]
    const turnState: any = {
      turnNumber: 1,
      activeSeatId: 1,
      stack: [],
      continuousEffects: [],
    }
    const events = [{
      type: 'permanent-left-battlefield',
      seatId: 1,
      cardId: departedSnapshot.id,
      typeLine: 'Creature — Test',
      cardSnapshot: departedSnapshot,
    }]

    expect(queueTriggeredAbilities(seats, turnState, events, getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, turnState).ok).toBe(true)
    expect(ozolith.chargeCounters).toBe(2)
    expect(ozolith.experienceCounters).toBe(3)
  })

  it('moves counters to The Ozolith when a creature is exiled until a source leaves (Portcullis)', () => {
    const ozolith: any = { ...catalogCards.get('The Ozolith'), id: 'ozolith', ownerSeatId: 1 }
    const creature: any = { id: 'counter-creature', name: 'Counter Creature', type_line: 'Creature — Test',
      power: '1', toughness: '1', ownerSeatId: 1, plusOneCounters: 2 }
    const portcullis = { id: 'portcullis', name: 'Portcullis', type_line: 'Artifact', ownerSeatId: 2 }
    const seats = [
      { id: 1, resumeToken: 'one', lifeTotal: 20, battlefieldCards: [ozolith, creature], handCards: [], exileCards: [] },
      { id: 2, resumeToken: 'two', lifeTotal: 20, battlefieldCards: [portcullis], handCards: [], exileCards: [] },
    ]
    const turnState: any = { turnNumber: 1, activeSeatId: 1, stack: [], continuousEffects: [] }
    const events: Record<string, any>[] = []
    expect(exileUntilSourceLeavesForRules(seats, turnState,
      { sourceCardId: portcullis.id, controllerSeatId: 2 }, { targetCardId: creature.id }, events)).toBeUndefined()
    expect(seats[0].exileCards).toContain(creature)
    // The common battlefield exile event: counters at the time it left.
    expect(events[0]).toMatchObject({ type: 'creature-exiled', cardId: creature.id,
      cardSnapshot: { id: creature.id, plusOneCounters: 2 }, plusOneCounters: 2, sourceCardId: portcullis.id })

    expect(queueTriggeredAbilities(seats, turnState, events, getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, turnState).ok).toBe(true)
    expect(ozolith.plusOneCounters).toBe(2)
  })

  it('exiles until a source leaves through the common battlefield exile', () => {
    // Counters are lost and a token ceases to exist, as in any other exile;
    // the returned card comes back without them.
    const creature: any = { id: 'linked-creature', name: 'Linked Creature', type_line: 'Creature — Test',
      power: '1', toughness: '1', ownerSeatId: 1, plusOneCounters: 2 }
    const token = { id: 'linked-token', name: 'Linked Token', type_line: 'Token Creature — Test',
      power: '1', toughness: '1', ownerSeatId: 1, isToken: true }
    const portcullis = { id: 'portcullis', name: 'Portcullis', type_line: 'Artifact', ownerSeatId: 2 }
    const seats = [
      { id: 1, resumeToken: 'one', lifeTotal: 20, battlefieldCards: [creature, token], handCards: [], exileCards: [] },
      { id: 2, resumeToken: 'two', lifeTotal: 20, battlefieldCards: [portcullis], handCards: [], exileCards: [] },
    ]
    const turnState: any = { turnNumber: 1, activeSeatId: 1, stack: [], continuousEffects: [] }
    const events: Record<string, any>[] = []
    const stackObject = { sourceCardId: portcullis.id, controllerSeatId: 2 }
    expect(exileUntilSourceLeavesForRules(seats, turnState, stackObject, { targetCardId: creature.id }, events)).toBeUndefined()
    expect(exileUntilSourceLeavesForRules(seats, turnState, stackObject, { targetCardId: token.id }, events)).toBeUndefined()
    expect(seats[0].battlefieldCards).toEqual([])
    expect(seats[0].exileCards.map((card: any) => card.id)).toEqual([creature.id])
    expect(seats[0].exileCards[0]).toMatchObject({ exiledWithCardId: portcullis.id, plusOneCounters: 0 })
    expect(events.map((event) => event.type)).toEqual(['creature-exiled', 'creature-exiled'])
    expect(events[1]).toMatchObject({ cardId: token.id, isToken: true, destination: 'ceases to exist' })
    expect(portcullis).toMatchObject({ returnLinkedExileOnLeave: true })
  })

  it('moves counters to The Ozolith when a creature with +1/+1 counters is destroyed', () => {
    // The leaving permanent's snapshot keeps its counters (last known
    // information), although the card itself loses them.
    const ozolith: any = { ...catalogCards.get('The Ozolith'), id: 'ozolith', ownerSeatId: 1 }
    const creature: any = { id: 'dying-creature', name: 'Dying Creature', type_line: 'Creature — Test',
      power: '1', toughness: '1', ownerSeatId: 1, plusOneCounters: 3 }
    const seats = [
      { id: 1, resumeToken: 'one', lifeTotal: 20, battlefieldCards: [ozolith, creature], handCards: [],
        graveyardCards: [], exileCards: [] },
      { id: 2, resumeToken: 'two', lifeTotal: 20, battlefieldCards: [], handCards: [], graveyardCards: [], exileCards: [] },
    ]
    const turnState: any = { turnNumber: 1, activeSeatId: 1, stack: [], continuousEffects: [] }
    const destroyed = destroyPermanentForRules(seats, turnState, creature.id)
    expect(destroyed?.event).toMatchObject({ type: 'creature-died', cardSnapshot: { plusOneCounters: 3 } })
    expect(creature.plusOneCounters).toBe(0)

    expect(queueTriggeredAbilities(seats, turnState, [destroyed.event], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, turnState).ok).toBe(true)
    expect(ozolith.plusOneCounters).toBe(3)
  })

  it('moves The Ozolith counters onto a targeted creature at the beginning of combat', () => {
    const ozolith: any = {
      ...catalogCards.get('The Ozolith'),
      id: 'ozolith',
      counters: { charge: 2, experience: 3 },
    }
    const creature: any = {
      id: 'ozolith-target',
      name: 'Ozolith Target',
      type_line: 'Creature — Test',
      plusOneCounters: 1,
    }
    const seat = {
      id: 1,
      resumeToken: 'one',
      lifeTotal: 20,
      battlefieldCards: [ozolith, creature],
      handCards: [],
      graveyardCards: [],
    }
    const seats = [seat]
    const turnState: any = {
      rulesEnabled: true,
      step: 'beginningOfCombat',
      turnNumber: 1,
      activeSeatId: 1,
      prioritySeatId: 1,
      passedPrioritySeatIds: [],
      stack: [],
      continuousEffects: [],
    }
    const events = [{ type: 'beginning-of-combat', seatId: 1 }]

    expect(queueTriggeredAbilities(
      seats, turnState, events, getBattlefieldTriggeredAbilities,
    )).toBe(1)
    expect(turnState.pendingKeywordChoice?.decision?.type).toBe('chooseOption')
    expect(resolvePendingKeywordChoice(seats, turnState, 1, {
      value: creature.id,
    }).ok).toBe(true)
    expect(resolveTopOfStack(seats, turnState).ok).toBe(true)
    expect(ozolith.counters).toEqual({})
    expect(creature.chargeCounters).toBe(2)
    expect(creature.experienceCounters).toBe(3)
    expect(creature.plusOneCounters).toBe(1)
  })

  it('sacrifices a permanent for each Smokestack soot counter during each upkeep', () => {
    const smokestack: any = {
      ...catalogCards.get('Smokestack'),
      id: 'smokestack',
      sootCounters: 1,
    }
    const seat = {
      id: 1,
      resumeToken: 'one',
      lifeTotal: 40,
      battlefieldCards: [smokestack],
      handCards: [],
      graveyardCards: [],
    }
    const opponentPermanents = [
      { id: 'opponent-permanent-one', name: 'Permanent One', type_line: 'Artifact' },
      { id: 'opponent-permanent-two', name: 'Permanent Two', type_line: 'Creature — Test' },
    ]
    const opponent = {
      id: 2,
      resumeToken: 'two',
      battlefieldCards: opponentPermanents,
      handCards: [],
      graveyardCards: [],
    }
    const seats = [seat, opponent]
    const turnState: any = {
      turnNumber: 1,
      activeSeatId: 1,
      stack: [],
      continuousEffects: [],
    }

    expect(queueTriggeredAbilities(seats, turnState, [{
      type: 'upkeep-begins',
      seatId: 2,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, turnState).ok).toBe(true)
    expect(turnState.pendingKeywordChoice).toMatchObject({
      kind: 'effect-decision',
      chooserSeatId: 2,
      decision: { type: 'chooseObjects', min: 1, max: 1 },
    })
  })

  it('lets Smokestack add a soot counter on its controller upkeep', () => {
    const smokestack: any = {
      ...catalogCards.get('Smokestack'),
      id: 'smokestack',
    }
    const seat = {
      id: 1,
      resumeToken: 'one',
      lifeTotal: 40,
      battlefieldCards: [smokestack],
      handCards: [],
      graveyardCards: [],
    }
    const seats = [seat]
    const turnState: any = {
      rulesEnabled: true,
      step: 'upkeep',
      turnNumber: 1,
      activeSeatId: 1,
      prioritySeatId: 1,
      passedPrioritySeatIds: [],
      stack: [],
      continuousEffects: [],
    }

    expect(queueTriggeredAbilities(seats, turnState, [{
      type: 'upkeep-begins',
      seatId: 1,
    }], getBattlefieldTriggeredAbilities)).toBe(2)
    while (turnState.stack.length > 0 && !turnState.pendingKeywordChoice) {
      expect(resolveTopOfStack(seats, turnState).ok).toBe(true)
    }
    expect(turnState.pendingKeywordChoice?.kind).toBe('effect-decision')
    expect(resolvePendingKeywordChoice(seats, turnState, 1, { value: 'yes' }).ok).toBe(true)
    expect(smokestack.sootCounters).toBe(1)
  })

  it('makes each opponent sacrifice a nontoken creature when Susurian Dirgecraft enters', () => {
    const ship: any = { ...catalogCards.get('Susurian Dirgecraft'), id: 'dirgecraft' }
    const creature: any = {
      id: 'opponent-creature',
      name: 'Opponent Creature',
      type_line: 'Creature — Test',
    }
    const token = {
      id: 'opponent-token',
      name: 'Opponent Token',
      type_line: 'Creature — Test',
      isToken: true,
    }
    const seat = {
      id: 1,
      resumeToken: 'one',
      lifeTotal: 40,
      battlefieldCards: [ship],
      handCards: [],
      graveyardCards: [],
    }
    const opponent = {
      id: 2,
      resumeToken: 'two',
      lifeTotal: 40,
      battlefieldCards: [creature, token],
      handCards: [],
      graveyardCards: [],
    }
    const seats = [seat, opponent]
    const turnState: any = {
      turnNumber: 1,
      activeSeatId: 1,
      stack: [],
      continuousEffects: [],
    }

    expect(queueTriggeredAbilities(seats, turnState, [{
      type: 'permanent-entered',
      seatId: 1,
      cardId: ship.id,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    // The token can't be chosen, so the only nontoken creature is sacrificed without a prompt.
    expect(resolveTopOfStack(seats, turnState).ok).toBe(true)
    expect(turnState.pendingKeywordChoice ?? null).toBeNull()
    expect(opponent.battlefieldCards).toEqual([token])
    expect(opponent.graveyardCards).toContainEqual(expect.objectContaining({ id: creature.id }))
  })

  it.each([
    ['Pinnacle Kill-Ship', 7],
    ['Rescue Skiff', 10],
    ['Sledge-Class Seedship', 7],
    ['Specimen Freighter', 9],
    ['Susurian Dirgecraft', 7],
    ['Synthesizer Labship', 9],
  ])('%s becomes an artifact creature at its Station threshold', (name, threshold) => {
    const ship: any = { ...catalogCards.get(name), id: 'station-ship', rotation: 0 }
    const stationer = {
      id: 'stationer',
      name: 'Stationer',
      type_line: 'Creature — Test',
      power: threshold,
      toughness: threshold,
      rotation: 0,
    }
    const seats = [{
      id: 1,
      resumeToken: 'one',
      battlefieldCards: [ship, stationer],
      handCards: [],
    }]
    const turnState: any = {
      rulesEnabled: true,
      step: 'precombatMain',
      turnNumber: 1,
      activeSeatId: 1,
      prioritySeatId: 1,
      passedPrioritySeatIds: [],
      stack: [],
      continuousEffects: [],
      replacementEffects: [],
    }

    expect(activateKeywordAbility(seats, turnState, 1, ship.id, 'station', stationer.id).ok)
      .toBe(true)
    expect(resolveTopOfStack(seats, turnState).ok).toBe(true)
    expect(ship.chargeCounters).toBe(threshold)
    expect(deriveCardCharacteristics(
      ship, getBattlefieldContinuousEffects(seats), seats, turnState,
    ).typeLine).toMatch(/Artifact Creature/)
  })

  it('doubles The Earth Crystal controller creature counter placement', () => {
    const crystal = { ...catalogCards.get('The Earth Crystal'), id: 'crystal' }
    const creature: any = {
      id: 'crystal-creature',
      name: 'Crystal Creature',
      type_line: 'Creature — Test',
      plusOneCounters: 0,
    }
    const artifact = {
      id: 'crystal-artifact',
      name: 'Crystal Artifact',
      type_line: 'Artifact',
      plusOneCounters: 0,
    }
    const seat = {
      id: 1,
      resumeToken: 'one',
      battlefieldCards: [crystal, creature, artifact],
      handCards: [],
    }
    const opponentCreature = {
      id: 'opponent-crystal-creature',
      name: 'Opponent Crystal Creature',
      type_line: 'Creature — Test',
      plusOneCounters: 0,
    }
    const opponent = {
      id: 2,
      resumeToken: 'two',
      battlefieldCards: [opponentCreature],
      handCards: [],
    }
    const seats = [seat, opponent]
    const turnState: any = { turnNumber: 1, continuousEffects: [] }
    const stackObject = {
      id: 'counter-effect',
      controllerSeatId: 1,
      sourceCardId: 'other-source',
    }

    expect(executeRuleInstruction(seats, turnState, stackObject, compiled({
      type: 'addCounter',
      targetCardId: creature.id,
      counterType: '+1/+1',
      amount: 2,
    }), [])).toBeNull()
    expect(creature.plusOneCounters).toBe(4)
    expect(executeRuleInstruction(seats, turnState, stackObject, compiled({
      type: 'addCounter',
      targetCardId: artifact.id,
      counterType: '+1/+1',
      amount: 2,
    }), [])).toBeNull()
    expect(artifact.plusOneCounters).toBe(2)
    expect(executeRuleInstruction(seats, turnState, stackObject, compiled({
      type: 'addCounter',
      targetCardId: opponentCreature.id,
      counterType: '+1/+1',
      amount: 2,
    }), [])).toBeNull()
    expect(opponentCreature.plusOneCounters).toBe(2)
  })

  it('requires other magnet-counter creatures to attack after one attacks', () => {
    const web = { ...catalogCards.get('Magnetic Web'), id: 'web' }
    const attacker = {
      id: 'magnet-attacker',
      name: 'Magnet Attacker',
      type_line: 'Creature — Test',
      power: '2',
      toughness: '2',
      counters: { magnet: 1 },
      rotation: 0,
    }
    const requiredAttacker = {
      ...attacker,
      id: 'required-attacker',
      name: 'Required Attacker',
      rotation: 0,
    }
    const seats = [
      { id: 1, resumeToken: 'one', battlefieldCards: [web, attacker, requiredAttacker] },
      { id: 2, resumeToken: 'two', battlefieldCards: [] },
    ]
    const turnState: any = {
      rulesEnabled: true,
      step: 'declareAttackers',
      turnNumber: 1,
      activeSeatId: 1,
      prioritySeatId: 1,
      passedPrioritySeatIds: [],
      attackers: [],
    }

    expect(declareAttacker(seats, turnState, 1, attacker.id, 2)).toEqual({ ok: true })
    expect(advanceCombatStep(seats, turnState)).toMatchObject({
      ok: false,
      error: 'Required Attacker must attack this combat if able.',
    })
  })

  it('requires magnet-counter creatures to block the magnet attacker that attacked', () => {
    const web = { ...catalogCards.get('Magnetic Web'), id: 'web' }
    const attacker = {
      id: 'magnet-attacker',
      name: 'Magnet Attacker',
      type_line: 'Creature — Test',
      power: '2',
      toughness: '2',
      counters: { magnet: 1 },
      rotation: 0,
    }
    const blocker = {
      ...attacker,
      id: 'magnet-blocker',
      name: 'Magnet Blocker',
      rotation: 0,
    }
    const seats = [
      { id: 1, resumeToken: 'one', battlefieldCards: [web, attacker] },
      { id: 2, resumeToken: 'two', battlefieldCards: [blocker] },
    ]
    const turnState: any = {
      rulesEnabled: true,
      step: 'declareAttackers',
      turnNumber: 1,
      activeSeatId: 1,
      prioritySeatId: 1,
      passedPrioritySeatIds: [],
      attackers: [],
      blockers: [],
    }

    expect(declareAttacker(seats, turnState, 1, attacker.id, 2)).toEqual({ ok: true })
    turnState.step = 'declareBlockers'
    expect(advanceCombatStep(seats, turnState)).toMatchObject({
      ok: false,
      error: 'Magnet Blocker must block Magnet Attacker if able.',
      blockerCorrectionSeatId: 2,
    })
  })
})
