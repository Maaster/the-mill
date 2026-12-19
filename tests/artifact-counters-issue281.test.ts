import { flatBattlefieldTriggers } from './support/trigger-view'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { initCatalogSqlJs as initSqlJs } from './support/catalog-sql-compat'
import { beforeAll, describe, expect, it } from 'vitest'
import {
  getCardActivatedAbilityDefinition,
  getCardRuleDefinition,
  getCardSpellDefinition,
} from '../server/card-rules.mjs'
import { compiled } from './support/compiled'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { activateLandAbility, resolveTopOfStack } from '../server/rules-engine.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { isValidRuleInstruction } from '../server/rules-instructions.mjs'

const cardNames = ['Atmospheric Greenhouse', 'Chimeric Egg', 'Contagion Clasp', 'Decimator Web', 'Fabrication Module', 'Font of Progress', 'Grindstone', 'Weapon Rack',
  'Levitating Statue', "Tawnos's Wand"]
const activatedCardNames = cardNames.filter((name) => !['Atmospheric Greenhouse', 'Contagion Clasp'].includes(name))

type TestCard = {
  id: string
  name: string
  type_line: string
  mana_cost: string
  cmc: number
  colors: string[]
  keywords: string[]
  keywordValues: Record<string, unknown>
  keywordCosts: Record<string, unknown>
  oracle_text: string
  produced_mana: string[]
  card_faces: Array<Record<string, unknown>>
  tokens: unknown[]
  ownerSeatId: number
  rotation: number
  power?: string
  toughness?: string
  counters?: Record<string, number>
  oilCounters?: number
  chargeCounters?: number
}

async function loadCards(): Promise<any> {
  const SQL = await initSqlJs()
  const database = new SQL.Database()
  const names = cardNames.map((name) => `'${name.replaceAll("'", "''")}'`).join(', ')
  try {
    const result = database.exec(`SELECT id,name,type_line,cmc,mana_cost,colors,keywords,
      keyword_values,keyword_costs,oracle_text,produced_mana,card_faces,legalities
      FROM cards WHERE name IN (${names})`)
    const cards = new Map<string, TestCard>()
    for (const row of result[0]?.values ?? []) {
      const [id, name, typeLine, cmc, manaCost, colors, keywords, keywordValues,
        keywordCosts, oracleText, producedMana, cardFaces, legalities] = row
      if (typeof name !== 'string'
        || JSON.parse(String(legalities ?? '{}')).commander !== 'legal'
        || cards.has(name)) continue
      cards.set(name, {
        id: String(id),
        name,
        type_line: String(typeLine),
        cmc: Number(cmc),
        mana_cost: String(manaCost),
        colors: JSON.parse(String(colors ?? '[]')),
        keywords: JSON.parse(String(keywords ?? '[]')),
        keywordValues: JSON.parse(String(keywordValues ?? '{}')),
        keywordCosts: JSON.parse(String(keywordCosts ?? '{}')),
        oracle_text: String(oracleText),
        produced_mana: JSON.parse(String(producedMana ?? '[]')),
        card_faces: JSON.parse(String(cardFaces ?? '[]')),
        tokens: [],
        ownerSeatId: 1,
        rotation: 0,
      })
    }
    return cards
  } finally {
    database.close()
  }
}

function createSeat(id: number): any {
  return {
    id,
    resumeToken: `seat-${id}`,
    lifeTotal: 40,
    poisonCounters: 0,
    manaCounters: { white: 0, blue: 1, black: 0, red: 0, green: 0, colorless: 20 },
    mainDeck: [] as TestCard[],
    handCards: [] as TestCard[],
    battlefieldCards: [] as TestCard[],
    graveyardCards: [] as TestCard[],
    exileCards: [] as TestCard[],
  }
}

function createTurnState(): any {
  return {
    turnNumber: 1,
    activeSeatId: 1,
    rulesEnabled: true,
    step: 'precombatMain',
    prioritySeatId: 1,
    passedPrioritySeatIds: [],
    stack: [] as Array<Record<string, any>>,
    continuousEffects: [] as Array<Record<string, any>>,
    replacementEffects: [],
  }
}

function instance(cards: Map<string, TestCard>, name: string, id: string): TestCard {
  const card = structuredClone(cards.get(name))
  if (!card) throw new Error(`Missing catalog test card: ${name}`)
  card.id = id
  return card
}

function libraryCard(id: string, colors: string[], ownerSeatId = 2): TestCard {
  return {
    id,
    name: id,
    type_line: 'Sorcery',
    mana_cost: '',
    cmc: 0,
    colors,
    keywords: [],
    keywordValues: {},
    keywordCosts: {},
    oracle_text: '',
    produced_mana: [],
    card_faces: [],
    tokens: [],
    ownerSeatId,
    rotation: 0,
  }
}

function creature(id: string, power: number): TestCard {
  return {
    ...libraryCard(id, [], 1),
    type_line: 'Creature — Bear',
    power: String(power),
    toughness: '2',
  }
}

function activate(
  seats: ReturnType<typeof createSeat>[],
  state: ReturnType<typeof createTurnState>,
  source: TestCard,
  targetCardId?: string,
  targetSeatId?: number,
) {
  return activateLandAbility(
    seats,
    state,
    1,
    source.id,
    0,
    targetCardId,
    undefined,
    targetSeatId,
  )
}

describe('Artifact counters and characteristics issue 281', () => {
  let cards: Map<string, TestCard>

  beforeAll(async () => {
    cards = await loadCards()
  })

  it('loads structured, valid activated abilities for all six assigned artifacts', () => {
    expect([...cards.keys()].sort()).toEqual([...cardNames].sort())
    for (const name of activatedCardNames) {
      const abilities = getCardActivatedAbilityDefinition(cards.get(name))?.activatedAbilities ?? []
      expect(abilities, name).toHaveLength(1)
      expect(abilities[0], name).toMatchObject({ sacrificeSource: false })
      for (const instruction of abilities[0].instructions ?? []) {
        expect(isValidRuleInstruction(instruction), `${name}: ${instruction.type}`).toBe(true)
      }
    }
    expect(getCardSpellDefinition(cards.get('Font of Progress'))?.entryCounters)
      .toEqual([{ counterType: 'oil', amount: 2 }])
    expect(getCardSpellDefinition(cards.get('Chimeric Egg'))?.permanentType).toBe('artifact')
  })

  it('makes Decimator Web drain, poison, and mill a targeted opponent', () => {
    const seats = [createSeat(1), createSeat(2)]
    const state = createTurnState()
    const web = instance(cards, 'Decimator Web', 'web')
    seats[0].battlefieldCards.push(web)
    seats[1].mainDeck.push(...Array.from({ length: 6 }, (_, index) =>
      libraryCard(`web-mill-${index}`, ['U'])))

    expect(getCardActivatedAbilityDefinition(web)?.activatedAbilities[0]?.instructions[0])
      .toMatchObject(compiled({ type: 'effectProgram', program: [
        { op: 'loseLife', amount: 2 }, { op: 'addPoison', amount: 1 }, { op: 'mill', amount: 6 },
      ] }))

    expect(activate(seats, state, web, undefined, 1).ok).toBe(false)
    expect(activate(seats, state, web, undefined, 2).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[1]).toMatchObject({ lifeTotal: 38, poisonCounters: 1 })
    expect(seats[1].graveyardCards).toHaveLength(6)
  })

  it('removes three charge counters to animate Chimeric Egg with trample for the turn', () => {
    const seats = [createSeat(1)]
    const state = createTurnState()
    const egg = instance(cards, 'Chimeric Egg', 'egg')
    egg.chargeCounters = 3
    seats[0].battlefieldCards.push(egg)

    expect(getCardActivatedAbilityDefinition(egg)?.activatedAbilities[0]?.instructions[0])
      .toMatchObject(compiled({ type: 'effectProgram', program: [{ op: 'animate', power: 6,
        toughness: 6, subtype: 'Construct', replaceSubtypes: true, addKeywords: ['Trample'] }] }))

    expect(activate(seats, state, egg).ok).toBe(true)
    expect(egg.chargeCounters ?? 0).toBe(0)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    const animated = deriveCardCharacteristics(egg, state.continuousEffects, seats, state)
    expect(animated.typeLine).toBe('Artifact Creature — Construct')
    expect(animated.power).toBe(6)
    expect(animated.toughness).toBe(6)
    expect(animated.keywords).toContain('Trample')
  })

  it('adds a charge counter when an opponent casts a nonartifact spell', () => {
    const seats = [createSeat(1), createSeat(2)]
    const state = createTurnState()
    const egg = instance(cards, 'Chimeric Egg', 'egg')
    seats[0].battlefieldCards.push(egg)
    const event = { type: 'spell-cast', cardId: 'opponent-spell', seatId: 2, controllerSeatId: 2,
      typeLine: 'Instant', cardSnapshot: { id: 'opponent-spell', type_line: 'Instant', keywords: [] } }
    const triggers = flatBattlefieldTriggers(seats, [event], state)
    expect(triggers[0]?.instructions[0]).toMatchObject(compiled({ type: 'effectProgram',
      program: [{ op: 'addCounters', counterType: 'charge', amount: 1 }] }))
    expect(queueTriggeredAbilities(seats, state, [event], triggers)).toBe(1)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(egg.chargeCounters).toBe(1)

    const artifactEvent = { ...event, cardId: 'opponent-artifact', typeLine: 'Artifact Creature',
      cardSnapshot: { id: 'opponent-artifact', type_line: 'Artifact Creature', keywords: [] } }
    const artifactTriggers = flatBattlefieldTriggers(seats, [artifactEvent], state)
    expect(queueTriggeredAbilities(seats, state, [artifactEvent], artifactTriggers)).toBe(0)
    const ownEvent = { ...event, cardId: 'own-spell', seatId: 1, controllerSeatId: 1 }
    const ownTriggers = flatBattlefieldTriggers(seats, [ownEvent], state)
    expect(queueTriggeredAbilities(seats, state, [ownEvent], ownTriggers)).toBe(0)
  })

  it('grows and animates Levitating Statue through its authored abilities', () => {
    const seats = [createSeat(1), createSeat(2)]
    const state = createTurnState()
    const statue: any = instance(cards, 'Levitating Statue', 'statue')
    seats[0].battlefieldCards.push(statue)
    expect(getCardSpellDefinition(statue)?.permanentType).toBe('artifact')
    expect(getCardActivatedAbilityDefinition(statue)?.activatedAbilities[0]?.instructions[0])
      .toMatchObject(compiled({ type: 'effectProgram', program: [{ op: 'animate',
        power: 1, toughness: 1, subtype: 'Construct', replaceSubtypes: true }] }))

    const event = { type: 'spell-cast', cardId: 'instant', seatId: 1, controllerSeatId: 1,
      typeLine: 'Instant', cardSnapshot: { id: 'instant', type_line: 'Instant', keywords: [] } }
    const triggers = flatBattlefieldTriggers(seats, [event], state)
    expect(queueTriggeredAbilities(seats, state, [event], triggers)).toBe(1)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(statue.plusOneCounters).toBe(1)

    expect(activate(seats, state, statue).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    const animated = deriveCardCharacteristics(statue, state.continuousEffects, seats, state)
    expect(animated.typeLine).toBe('Artifact Creature — Construct')
    expect(animated.power).toBe(2)
    expect(animated.toughness).toBe(2)
  })

  it('places an entry counter on each creature controlled by Atmospheric Greenhouse', () => {
    const seats = [createSeat(1), createSeat(2)]
    const state = createTurnState()
    const greenhouse = instance(cards, 'Atmospheric Greenhouse', 'greenhouse')
    const youControl: any = creature('friendly-creature', 2)
    const opponentControls: any = creature('opposing-creature', 2)
    opponentControls.ownerSeatId = 2
    seats[0].battlefieldCards.push(greenhouse, youControl)
    seats[1].battlefieldCards.push(opponentControls)

    expect(getCardSpellDefinition(greenhouse)?.permanentType).toBe('artifact')
    const event = { type: 'permanent-entered', cardId: greenhouse.id, seatId: 1,
      typeLine: greenhouse.type_line }
    const triggers = flatBattlefieldTriggers(seats, [event], state)
    expect(triggers[0]?.instructions[0]).toMatchObject(compiled({ type: 'effectProgram',
      program: [{ do: 'forEach', objects: { all: { types: ['Creature'], controller: 'you' } } }] }))
    expect(queueTriggeredAbilities(seats, state, [event], triggers)).toBe(1)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(youControl.plusOneCounters).toBe(1)
    expect(opponentControls.plusOneCounters).toBeUndefined()
  })

  it('puts a -1/-1 counter on target creature when Contagion Clasp enters', () => {
    const seats = [createSeat(1)]
    const state = createTurnState()
    const clasp = instance(cards, 'Contagion Clasp', 'clasp')
    const target: any = creature('clasp-target', 3)
    seats[0].battlefieldCards.push(clasp, target)
    const ability = getCardRuleDefinition(clasp)?.triggeredAbilities?.[0]
    expect(ability?.instructions[0]).toMatchObject(compiled({ type: 'effectProgram',
      targets: [{ cardId: 'targetCard', requireCreature: true }],
      program: [{ op: 'addCounters', counterType: '-1/-1', amount: 1 }] }))
    state.stack.push({ id: 'clasp-entry-trigger', kind: 'triggeredAbility',
      sourceCardId: clasp.id, controllerSeatId: 1, cardSnapshot: clasp,
      instructions: [{ ...ability!.instructions[0], targetCardId: target.id, targets: [{ cardId: target.id }] }] })
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(target.minusOneCounters).toBe(1)
  })

  it('puts a +1/+1 counter on a creature you control when you get energy', () => {
    const seats = [createSeat(1), createSeat(2)]
    const state = createTurnState()
    const module = instance(cards, 'Fabrication Module', 'module')
    const friendly: any = creature('module-friendly', 2)
    const opposing: any = creature('module-opposing', 2)
    opposing.ownerSeatId = 2
    seats[0].battlefieldCards.push(module, friendly)
    seats[1].battlefieldCards.push(opposing)
    const event = { type: 'counter-added', seatId: 1, cardId: 'energy-source',
      counterType: 'energy', amount: 1 }

    const definitions = flatBattlefieldTriggers(seats, [event], state)
    expect(definitions[0]).toMatchObject({ targetKind: 'creature', targetController: 'controller' })
    expect(definitions[0]?.instructions[0]).toMatchObject(compiled({ type: 'effectProgram',
      targets: [{ cardId: 'targetCard', requireCreature: true }],
      program: [{ op: 'addCounters', counterType: '+1/+1', amount: 1 }] }))
    const nonEnergyEvent = { ...event, counterType: 'charge' }
    expect(queueTriggeredAbilities(seats, state, [nonEnergyEvent], definitions)).toBe(0)
    state.stack.push({ id: 'fabrication-entry-trigger', kind: 'triggeredAbility',
      sourceCardId: module.id, controllerSeatId: 1, cardSnapshot: module,
      instructions: [{ ...definitions[0]!.instructions[0], targetCardId: friendly.id,
        targets: [{ cardId: friendly.id }] }] })
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(friendly.plusOneCounters).toBe(1)
    expect(opposing.plusOneCounters).toBeUndefined()
  })

  it('enters with three counters and transfers one with Weapon Rack’s authored ability', () => {
    const seats = [createSeat(1), createSeat(2)]
    const state = createTurnState()
    const rack = instance(cards, 'Weapon Rack', 'rack')
    const target: any = creature('rack-target', 2)
    seats[0].handCards.push(rack)
    seats[0].battlefieldCards.push(target)
    const spell = getCardSpellDefinition(rack)
    expect(spell?.entryCounters).toEqual([{ counterType: '+1/+1', amount: 3 }])
    expect(castSpell(seats, state, 1, rack.id, spell!).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)

    const enteredRack = seats[0].battlefieldCards.find((card) => card.id === rack.id)
    if (!enteredRack) throw new Error('Weapon Rack did not enter the battlefield.')
    expect(enteredRack.plusOneCounters).toBe(3)
    expect(getCardActivatedAbilityDefinition(enteredRack)?.activatedAbilities[0]?.instructions[0])
      .toMatchObject(compiled({ type: 'effectProgram', targets: [{ cardId: 'targetCard', requireCreature: true }],
        program: [{ op: 'addCounters', counterType: '+1/+1', amount: 1 }] }))

    expect(activate(seats, state, enteredRack, target.id).ok).toBe(true)
    expect(enteredRack.plusOneCounters).toBe(2)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(target.plusOneCounters).toBe(1)
  })

  it('enters with two oil counters and mills the Font counter count at resolution', () => {
    const seats = [createSeat(1), createSeat(2)]
    const state = createTurnState()
    const font = instance(cards, 'Font of Progress', 'font')
    seats[0].handCards.push(font)
    const spell = getCardSpellDefinition(font)
    if (!spell) throw new Error('Font of Progress is missing its spell profile.')
    expect(castSpell(seats, state, 1, font.id, spell).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)

    const enteredFont = seats[0].battlefieldCards.find((card) => card.id === font.id)
    expect(enteredFont?.counters?.oil ?? enteredFont?.oilCounters).toBe(2)
    if (!enteredFont) throw new Error('Font of Progress did not enter the battlefield.')
    seats[1].mainDeck.push(...Array.from({ length: 6 }, (_, index) =>
      libraryCard(`font-mill-${index}`, ['R'])))
    expect(activate(seats, state, enteredFont, undefined, 2).ok).toBe(true)
    enteredFont.counters ??= {}
    enteredFont.counters.oil = 4
    enteredFont.oilCounters = 4
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[1].graveyardCards).toHaveLength(4)
    expect(seats[1].mainDeck).toHaveLength(2)
  })

  it('repeats Grindstone milling while each pair shares a color', () => {
    const seats = [createSeat(1), createSeat(2)]
    const state = createTurnState()
    const grindstone = instance(cards, 'Grindstone', 'grindstone')
    seats[0].battlefieldCards.push(grindstone)
    seats[1].mainDeck.push(
      libraryCard('remaining-one', ['R']),
      libraryCard('remaining-two', ['G']),
      libraryCard('different-one', ['R']),
      libraryCard('different-two', ['G']),
      libraryCard('repeat-one', ['W']),
      libraryCard('repeat-two', ['W']),
      libraryCard('first-one', ['B']),
      libraryCard('first-two', ['B']),
    )

    expect(getCardActivatedAbilityDefinition(grindstone)?.activatedAbilities[0]?.instructions[0])
      .toMatchObject(compiled({ type: 'effectProgram', program: [{ op: 'mill', amount: 2,
        repeatWhileMilledCardsShareColor: true }] }))

    expect(activate(seats, state, grindstone, undefined, 2).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    // Milled one at a time from the top.
    expect(seats[1].graveyardCards.map((card) => card.id)).toEqual([
      'first-two',
      'first-one',
      'repeat-two',
      'repeat-one',
      'different-two',
      'different-one',
    ])
    expect(seats[1].mainDeck.map((card) => card.id))
      .toEqual(['remaining-one', 'remaining-two'])
  })

  it('makes a creature with power two or less unblockable for the turn', () => {
    const seats = [createSeat(1)]
    const state = createTurnState()
    const wand = instance(cards, "Tawnos's Wand", 'wand')
    const smallCreature = creature('small-creature', 2)
    const largeCreature = creature('large-creature', 3)
    seats[0].battlefieldCards.push(wand, smallCreature, largeCreature)

    expect(getCardActivatedAbilityDefinition(wand)?.activatedAbilities[0]?.instructions[0])
      .toMatchObject(compiled({ type: 'effectProgram', program: [{ op: 'modify',
        addKeywords: ["Can't be blocked"], duration: 'untilEndOfTurn' }] }))

    expect(activate(seats, state, wand, largeCreature.id).ok).toBe(false)
    expect(activate(seats, state, wand, smallCreature.id).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(deriveCardCharacteristics(smallCreature, state.continuousEffects, seats, state).keywords)
      .toContain("Can't be blocked")
    expect(deriveCardCharacteristics(largeCreature, state.continuousEffects, seats, state).keywords)
      .not.toContain("Can't be blocked")
  })
})
