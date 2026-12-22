import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { initCatalogSqlJs as initSqlJs } from './support/catalog-sql-compat'
import { describe, expect, it } from 'vitest'
import { isDraw } from './support/compiled'
import { programHasOp } from '../shared/program-inspect.ts'
import { answerProliferate } from './support/table-helpers'
import {
  activateLandAbility,
  castSpell,
  deriveCardCharacteristics,
  expireEndOfTurnEffects,
  resolvePendingKeywordChoice,
  resolveTopOfStack,
} from '../server/rules-engine.mjs'
import {
  advanceCombatStep,
  advanceTurnWithCombat,
  declareAttacker,
} from '../server/combat-rules.mjs'
import {
  getBattlefieldTriggeredAbilities,
  getCardActivatedAbilityDefinition,
  getCardSpellDefinition,
} from '../server/card-rules.mjs'
import { resolveInspection } from '../server/table/library-actions.mjs'

const cohortNames = [
  'Bag End Banquet',
  'Basalt Monolith',
  "Bender's Waterskin",
  "Bonder's Ornament",
  'Ether',
  'Fractured Powerstone',
  "Giant's Boulder",
  'Grim Monolith',
  'Honor-Worn Shaku',
  'Ichor Elixir',
  'Laser Screwdriver',
  'Liquimetal Torque',
  'Staff of Compleation',
  'Starnheim Memento',
  'Wand of the Worldsoul',
]

type TestCard = any
type TestSeat = ReturnType<typeof createSeat>
type TestTurnState = ReturnType<typeof createTurnState>

function createSeat(id = 1): any {
  return {
    id,
    resumeToken: `seat-${id}`,
    lifeTotal: 40,
    mainDeck: [] as TestCard[],
    handCards: [] as TestCard[],
    battlefieldCards: [] as TestCard[],
    graveyardCards: [] as TestCard[],
    exileCards: [] as TestCard[],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    restrictedManaCounters: {},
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
    stack: [] as Array<Record<string, any>>,
    continuousEffects: [] as Array<Record<string, any>>,
    replacementEffects: [] as Array<Record<string, any>>,
    ...overrides,
  }
}

async function readIssue60Cards() {
  const SQL = await initSqlJs()
  const database = new SQL.Database()
  const escapedNames = cohortNames.map((name) => `'${name.replaceAll("'", "''")}'`).join(', ')
  const result = database.exec(`
    SELECT id, name, type_line, power, toughness, mana_cost, cmc, colors, keywords,
      keyword_values, keyword_costs, oracle_text, produced_mana, card_faces, all_parts, legalities
    FROM cards WHERE name IN (${escapedNames})
  `)
  const rows = result[0]?.values ?? []
  const tokenIds = new Set<string>()
  for (const row of rows) {
    const allParts = JSON.parse(String(row[14] || '[]'))
    for (const part of allParts) {
      if (part.component === 'token' && typeof part.id === 'string') tokenIds.add(part.id)
    }
  }
  const tokenById = new Map<string, TestCard>()
  if (tokenIds.size > 0) {
    const statement = database.prepare(`
      SELECT id, name, type_line, scryfall_uri, power, toughness, colors, keywords, oracle_text
      FROM cards WHERE id IN (${[...tokenIds].map(() => '?').join(', ')})
    `)
    statement.bind([...tokenIds])
    try {
      while (statement.step()) {
        const token = statement.getAsObject()
        token.colors = JSON.parse(String(token.colors || '[]'))
        token.keywords = JSON.parse(String(token.keywords || '[]'))
        tokenById.set(String(token.id), token)
      }
    } finally {
      statement.free()
    }
  }
  const profiles = new Map<string, TestCard>()
  try {
    for (const row of rows) {
      const [
        id, name, typeLine, power, toughness, manaCost, cmc, colors, keywords,
        keywordValues, keywordCosts, oracleText, producedMana, cardFaces, allParts, legalities,
      ] = row
      if (JSON.parse(String(legalities || '{}')).commander !== 'legal') continue
      const tokens = JSON.parse(String(allParts || '[]')).flatMap((part: TestCard) =>
        part.component === 'token' && typeof part.id === 'string'
          ? [tokenById.get(part.id) ?? part]
          : [])
      profiles.set(String(name), profiles.get(String(name)) ?? {
        id,
        name,
        type_line: typeLine,
        power,
        toughness,
        mana_cost: manaCost,
        cmc,
        colors: JSON.parse(String(colors || '[]')),
        keywords: JSON.parse(String(keywords || '[]')),
        keywordValues: JSON.parse(String(keywordValues || '{}')),
        keywordCosts: JSON.parse(String(keywordCosts || '{}')),
        oracle_text: oracleText,
        tokens,
        produced_mana: JSON.parse(String(producedMana || '[]')),
        card_faces: JSON.parse(String(cardFaces || '[]')),
      })
    }
  } finally {
    database.close()
  }
  return profiles
}

function makePermanent(card: TestCard, seatId = 1, id = card.id): any {
  const permanent = { ...card, id, ownerSeatId: seatId, rotation: 0 }
  return { ...permanent, ...getCardActivatedAbilityDefinition(permanent) }
}

// Abilities whose legacy instruction became an effect program at the source
// are found by a distinctive part of that program.
const PROGRAM_MARKERS: Record<string, string> = {
  proliferateChoice: '"op":"proliferate"',
  drawEachPlayerWithNamedPermanent: '"controls":{"name":"Bonder\'s Ornament"}',
  grantNextInstantSorcerySpellCopy: '"op":"grantNextSpellCopy"',
  grantNextSpellConvoke: '"kind":"convoke"',
  untapSourcePermanent: '"op":"untap","objects":{"source":true}',
  addContinuousEffect: '"op":"modify"',
  tapPermanent: '"op":"tap"',
  untapPermanent: '"op":"untap"',
  createTokens: '"op":"createTokens"',
  addCounter: '"op":"addCounters"',
  dealDamage: '"op":"dealDamage"',
  gainLife: '"op":"gainLife"',
  loseLife: '"op":"loseLife"',
  scry: '"mode":"scry"',
  surveil: '"mode":"surveil"',
  goadTargetCreature: '"goad"',
  millCards: '"op":"mill"',
  destroyPermanent: '"op":"destroy"',
  exilePermanent: '"op":"move"',
  searchLibraryForCard: '"op":"searchLibrary"',
}
function findAbilityIndex(card: TestCard, instructionType: string) {
  const abilities = getCardActivatedAbilityDefinition(card)?.activatedAbilities ?? []
  return abilities.findIndex((ability: TestCard) =>
    ability.instructions?.some((instruction: TestCard) => instructionType === 'drawCards'
      ? isDraw(instruction)
      : PROGRAM_MARKERS[instructionType] ? JSON.stringify(instruction).includes(PROGRAM_MARKERS[instructionType])
        : programHasOp(instruction, instructionType) || instruction.type === instructionType))
}

function activateAbility(
  seats: TestSeat[],
  state: TestTurnState,
  actorSeatId: number,
  source: TestCard,
  instructionType: string,
  targetCardId?: string,
  additionalPermanentCostCardIds?: string[],
) {
  return activateLandAbility(
    seats, state, actorSeatId, source.id, findAbilityIndex(source, instructionType),
    targetCardId, undefined, undefined, undefined, undefined, undefined, undefined,
    undefined, additionalPermanentCostCardIds, undefined, undefined, undefined, undefined,
    undefined, undefined, undefined, undefined,
  )
}

function createTestSpell(id: string, typeLine = 'Sorcery') {
  return {
    id,
    name: `Test ${typeLine}`,
    ownerSeatId: 1,
    type_line: typeLine,
    mana_cost: '{1}',
    cmc: 1,
    colors: [],
    keywords: [],
    keywordValues: {},
    keywordCosts: {},
    card_faces: [],
    tokens: [],
    oracle_text: '',
  }
}

function createLibraryCard(id: string) {
  return {
    id,
    name: id,
    ownerSeatId: 1,
    type_line: 'Instant',
    mana_cost: '{0}',
    cmc: 0,
    colors: [],
    keywords: [],
    card_faces: [],
    tokens: [],
    oracle_text: '',
  }
}

describe('Issue 60 residual artifact effects', () => {
  it('compiles all cohort artifacts while keeping Planechase abilities unsupported', async () => {
    const profiles = await readIssue60Cards()
    expect([...profiles.keys()].sort()).toEqual([...cohortNames].sort())
    for (const name of cohortNames) {
      expect(getCardSpellDefinition(profiles.get(name)), name).not.toBeNull()
      expect(
        getCardActivatedAbilityDefinition(profiles.get(name))?.activatedAbilities?.length,
        name,
      ).toBeGreaterThan(0)
    }

    for (const name of ['Fractured Powerstone', 'Ichor Elixir']) {
      const abilities = getCardActivatedAbilityDefinition(profiles.get(name))?.activatedAbilities ?? []
      expect(abilities.some((ability: TestCard) => ability.instructions?.some(
        (instruction: TestCard) => /planar/i.test(instruction.type),
      )), name).toBe(false)
    }
    expect(
      getCardActivatedAbilityDefinition(profiles.get('Staff of Compleation'))
        ?.activatedAbilities?.length,
    ).toBe(5)
  })

  it('resolves artifact entry triggers for Bag End Banquet and Giant’s Boulder', async () => {
    const profiles = await readIssue60Cards()
    const seats = [createSeat()]
    const state = createTurnState()
    const bag = makePermanent(profiles.get('Bag End Banquet')!)
    seats[0].handCards.push(bag)
    seats[0].manaCounters.colorless = 20

    expect(castSpell(
      seats, state, 1, bag.id, getCardSpellDefinition(bag), {},
      getBattlefieldTriggeredAbilities,
    ).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].battlefieldCards.filter((card) => card.name === 'Food')).toHaveLength(3)

    const boulderSeats = [createSeat()]
    const boulderState = createTurnState()
    const boulder = makePermanent(profiles.get("Giant's Boulder")!, 1, 'giants-boulder')
    boulderSeats[0].handCards.push(boulder)
    boulderSeats[0].mainDeck.push(createLibraryCard('scry-bottom'), createLibraryCard('scry-top'))
    boulderSeats[0].manaCounters.colorless = 20
    expect(castSpell(
      boulderSeats, boulderState, 1, boulder.id, getCardSpellDefinition(boulder), {},
      getBattlefieldTriggeredAbilities,
    ).ok).toBe(true)
    expect(resolveTopOfStack(boulderSeats, boulderState, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(resolveTopOfStack(boulderSeats, boulderState, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(boulderState.pendingInspectionSeatId).toBe(1)
    expect(resolveInspection(boulderSeats[0], ['top', 'top'], [0, 1]).ok).toBe(true)
    delete boulderState.pendingInspectionSeatId
    delete boulderState.pendingInspectionStackObjectId

    const target = {
      id: 'boulder-target',
      name: 'Target Artifact',
      ownerSeatId: 1,
      type_line: 'Artifact',
      rotation: 0,
    }
    boulderSeats[0].battlefieldCards.push(target)
    boulderSeats[0].manaCounters.colorless = 7
    const boulderActivation = activateAbility(
      boulderSeats, boulderState, 1, boulder, 'destroyPermanent', target.id,
    )
    expect(boulderActivation).toMatchObject({ ok: true })
    expect(resolveTopOfStack(boulderSeats, boulderState).ok).toBe(true)
    expect(boulderSeats[0].battlefieldCards).not.toContain(target)
    expect(boulderSeats[0].graveyardCards).toContain(target)
  })

  it('supports Basalt and Grim Monolith untapping only through their paid activations', async () => {
    const profiles = await readIssue60Cards()
    const basalt = makePermanent(profiles.get('Basalt Monolith')!, 1, 'basalt-monolith')
    const seat = createSeat()
    seat.battlefieldCards.push(basalt)
    seat.manaCounters.colorless = 3
    basalt.rotation = 90
    const state = createTurnState()

    expect(activateAbility([seat], state, 1, basalt, 'untapSourcePermanent').ok).toBe(true)
    expect(seat.manaCounters.colorless).toBe(0)
    expect(resolveTopOfStack([seat], state).ok).toBe(true)
    expect(basalt.rotation).toBe(0)

    basalt.rotation = 90
    const turnEndState = createTurnState({
      activeSeatId: 2,
      prioritySeatId: 2,
      step: 'postcombatMain',
    })
    const nextTurn = advanceTurnWithCombat([seat, createSeat(2)], turnEndState)
    expect(nextTurn.activeSeatId).toBe(1)
    expect(basalt.rotation).toBe(90)

    const grim = makePermanent(profiles.get('Grim Monolith')!, 1, 'grim-monolith')
    expect(findAbilityIndex(grim, 'untapSourcePermanent')).toBeGreaterThan(0)
    grim.rotation = 90
    const grimSeat = createSeat()
    grimSeat.battlefieldCards.push(grim)
    grimSeat.manaCounters.colorless = 4
    const grimState = createTurnState()
    expect(activateAbility(
      [grimSeat], grimState, 1, grim, 'untapSourcePermanent',
    ).ok).toBe(true)
    expect(grimSeat.manaCounters.colorless).toBe(0)
    expect(resolveTopOfStack([grimSeat], grimState).ok).toBe(true)
    expect(grim.rotation).toBe(0)
  })

  it('untaps Bender’s Waterskin during each other player’s untap step', async () => {
    const profiles = await readIssue60Cards()
    const waterskin = makePermanent(profiles.get("Bender's Waterskin")!, 1)
    waterskin.rotation = 90
    const seats = [createSeat(), createSeat(2)]
    seats[0].battlefieldCards.push(waterskin)
    const nextTurn = advanceTurnWithCombat(seats, createTurnState({
      activeSeatId: 1,
      prioritySeatId: 1,
      step: 'postcombatMain',
    }))
    expect(nextTurn.activeSeatId).toBe(2)
    expect(waterskin.rotation).toBe(0)
  })

  it('draws only for players who control Bonder’s Ornament', async () => {
    const profiles = await readIssue60Cards()
    const seats = [createSeat(), createSeat(2), createSeat(3)]
    const ornamentOne = makePermanent(profiles.get("Bonder's Ornament")!, 1)
    const ornamentTwo = makePermanent(profiles.get("Bonder's Ornament")!, 2, 'ornament-two')
    seats[0].battlefieldCards.push(ornamentOne)
    seats[1].battlefieldCards.push(ornamentTwo)
    for (const seat of seats) {
      seat.mainDeck.push(createLibraryCard(`draw-${seat.id}`))
    }
    seats[0].manaCounters.colorless = 4
    const state = createTurnState()

    expect(activateAbility(
      seats, state, 1, ornamentOne, 'drawEachPlayerWithNamedPermanent',
    ).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].handCards).toHaveLength(1)
    expect(seats[1].handCards).toHaveLength(1)
    expect(seats[2].handCards).toHaveLength(0)
  })

  it('taps an untapped legendary permanent to untap Honor-Worn Shaku', async () => {
    const profiles = await readIssue60Cards()
    const seats = [createSeat()]
    const shaku = makePermanent(profiles.get('Honor-Worn Shaku')!)
    const legendary = {
      id: 'legendary-creature',
      name: 'Legendary Creature',
      ownerSeatId: 1,
      type_line: 'Legendary Creature — Human',
      power: '2',
      toughness: '2',
      keywords: [],
      rotation: 0,
    }
    shaku.rotation = 90
    seats[0].battlefieldCards.push(shaku, legendary)
    const state = createTurnState()

    expect(activateAbility(
      seats, state, 1, shaku, 'untapSourcePermanent', undefined, [legendary.id],
    ).ok).toBe(true)
    expect(legendary.rotation).toBe(90)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(shaku.rotation).toBe(0)
  })

  it('copies the next instant or sorcery cast after Ether is exiled for blue mana', async () => {
    const profiles = await readIssue60Cards()
    const seats = [createSeat()]
    const ether = makePermanent(profiles.get('Ether')!)
    seats[0].battlefieldCards.push(ether)
    const state = createTurnState()

    expect(activateAbility(seats, state, 1, ether, 'grantNextInstantSorcerySpellCopy').ok)
      .toBe(true)
    expect(state.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(seats[0].battlefieldCards).not.toContain(ether)
    expect(seats[0].exileCards).toContain(ether)
    expect(seats[0].manaCounters.blue).toBe(1)
    expect(state.nextInstantSorcerySpellCopyPermissions).toHaveLength(1)

    const instant = createTestSpell('ether-test-instant', 'Instant')
    seats[0].handCards.push(instant)
    const spellDefinition = {
      speed: 'instant',
      manaCost: { generic: 1 },
      instructions: [],
    }
    expect(castSpell(
      seats, state, 1, instant.id, spellDefinition, {}, getBattlefieldTriggeredAbilities,
    ).ok).toBe(true)
    expect(state.stack).toHaveLength(2)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(state.stack.filter((item) => item.kind === 'spell' && item.spellCopy)).toHaveLength(1)
    expect(state.nextInstantSorcerySpellCopyPermissions).toHaveLength(0)
  })

  it('grants Convoke to the next spell and consumes the permission when cast', async () => {
    const profiles = await readIssue60Cards()
    const seats = [createSeat()]
    const wand = makePermanent(profiles.get('Wand of the Worldsoul')!)
    const creature: any = {
      id: 'convoke-creature',
      name: 'Convoke Creature',
      ownerSeatId: 1,
      type_line: 'Creature — Human',
      power: '2',
      toughness: '2',
      keywords: [],
      rotation: 0,
      enteredTurnNumber: 0,
    }
    seats[0].battlefieldCards.push(wand, creature)
    const state = createTurnState()

    expect(activateAbility(seats, state, 1, wand, 'grantNextSpellConvoke').ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(state.nextSpellConvokePermissions).toHaveLength(1)

    const spell = createTestSpell('convoke-test-sorcery')
    seats[0].handCards.push(spell)
    expect(castSpell(
      seats,
      state,
      1,
      spell.id,
      { speed: 'sorcery', manaCost: { generic: 1 }, instructions: [] },
      {},
      getBattlefieldTriggeredAbilities,
      { convokeCardIds: [creature.id] },
    ).ok).toBe(true)
    expect(creature.rotation).toBe(90)
    expect(state.nextSpellConvokePermissions).toHaveLength(0)
  })

  it('adds artifact type to a nonland permanent until end of turn', async () => {
    const profiles = await readIssue60Cards()
    const seats = [createSeat()]
    const torque = makePermanent(profiles.get('Liquimetal Torque')!)
    const target = {
      id: 'torque-target',
      name: 'Target Enchantment',
      ownerSeatId: 1,
      type_line: 'Enchantment',
      rotation: 0,
    }
    seats[0].battlefieldCards.push(torque, target)
    const state = createTurnState()

    expect(activateAbility(
      seats, state, 1, torque, 'addContinuousEffect', target.id,
    ).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(deriveCardCharacteristics(target, state.continuousEffects, seats, state).typeLine)
      .toBe('Enchantment Artifact')
    expireEndOfTurnEffects(state, seats)
    expect(deriveCardCharacteristics(target, state.continuousEffects, seats, state).typeLine)
      .toBe('Enchantment')
  })

  it('supports Laser Screwdriver’s artifact tap, surveil, and goad abilities', async () => {
    const profiles = await readIssue60Cards()
    const seats = [createSeat(), createSeat(2), createSeat(3)]
    const screwdriver = makePermanent(profiles.get('Laser Screwdriver')!)
    const artifact = {
      id: 'screwdriver-target',
      name: 'Target Artifact',
      ownerSeatId: 2,
      type_line: 'Artifact',
      rotation: 0,
    }
    const creature: any = {
      id: 'goaded-creature',
      name: 'Goaded Creature',
      ownerSeatId: 2,
      type_line: 'Creature — Human',
      power: '2',
      toughness: '2',
      keywords: [],
      rotation: 0,
      enteredTurnNumber: 0,
    }
    seats[0].battlefieldCards.push(screwdriver)
    seats[1].battlefieldCards.push(artifact, creature)
    seats[0].manaCounters.colorless = 6
    seats[0].mainDeck.push(createLibraryCard('surveil-card'))
    const state = createTurnState()

    expect(activateAbility(
      seats, state, 1, screwdriver, 'tapPermanent', artifact.id,
    ).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(artifact.rotation).toBe(90)

    screwdriver.rotation = 0
    expect(activateAbility(seats, state, 1, screwdriver, 'surveil').ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(state.pendingInspectionSeatId).toBe(1)
    state.pendingInspectionSeatId = undefined

    screwdriver.rotation = 0
    expect(activateAbility(
      seats, state, 1, screwdriver, 'goadTargetCreature', creature.id,
    ).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(creature.goadedBySeatIds).toEqual([1])

    state.step = 'declareAttackers'
    state.activeSeatId = 2
    state.prioritySeatId = 2
    expect(advanceCombatStep(seats, state).ok).toBe(false)
    expect(declareAttacker(seats, state, 2, creature.id, 1).ok).toBe(false)
    expect(declareAttacker(seats, state, 2, creature.id, 3).ok).toBe(true)
    expect(advanceCombatStep(seats, state).ok).toBe(true)

    const afterNextPlayer = advanceTurnWithCombat(seats, createTurnState({
      activeSeatId: 2,
      prioritySeatId: 2,
      step: 'postcombatMain',
    }))
    const afterGoadersTurn = advanceTurnWithCombat(seats, afterNextPlayer)
    expect(afterGoadersTurn.activeSeatId).toBe(1)
    expect(creature.goadedBySeatIds).toBeUndefined()
  })

  it('destroys a permanent owned by the Staff of Compleation controller', async () => {
    const profiles = await readIssue60Cards()
    const seats = [createSeat(), createSeat(2)]
    const staff = makePermanent(profiles.get('Staff of Compleation')!)
    const ownedPermanent = {
      id: 'owned-stolen-permanent',
      name: 'Owned Permanent',
      ownerSeatId: 1,
      type_line: 'Artifact',
      rotation: 0,
      goadedBySeatIds: [2],
    }
    const otherPermanent = {
      id: 'not-owned-permanent',
      name: 'Not Owned',
      ownerSeatId: 2,
      type_line: 'Artifact',
      rotation: 0,
    }
    seats[0].battlefieldCards.push(staff)
    seats[1].battlefieldCards.push(ownedPermanent, otherPermanent)
    const state = createTurnState()

    expect(activateAbility(
      seats, state, 1, staff, 'destroyPermanent', otherPermanent.id,
    ).ok).toBe(false)
    expect(activateAbility(
      seats, state, 1, staff, 'destroyPermanent', ownedPermanent.id,
    ).ok).toBe(true)
    expect(seats[0].lifeTotal).toBe(39)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[1].battlefieldCards).not.toContain(ownedPermanent)
    expect(seats[0].graveyardCards).toContain(ownedPermanent)
    expect(ownedPermanent.goadedBySeatIds).toBeUndefined()
  })

  it('resolves Staff of Compleation draw, proliferate, and untap abilities', async () => {
    const profiles = await readIssue60Cards()
    const staffProfile = profiles.get('Staff of Compleation')!

    const drawSeats = [createSeat()]
    const drawStaff = makePermanent(staffProfile)
    drawSeats[0].battlefieldCards.push(drawStaff)
    drawSeats[0].mainDeck.push(createLibraryCard('staff-draw'))
    const drawState = createTurnState()
    expect(activateAbility(drawSeats, drawState, 1, drawStaff, 'drawCards').ok).toBe(true)
    expect(drawSeats[0].lifeTotal).toBe(36)
    expect(resolveTopOfStack(drawSeats, drawState).ok).toBe(true)
    expect(drawSeats[0].handCards.map((card) => card.id)).toContain('staff-draw')

    const proliferateSeats = [createSeat()]
    const proliferateStaff = makePermanent(staffProfile)
    const counteredPermanent = {
      id: 'staff-proliferate-target',
      name: 'Countered Permanent',
      ownerSeatId: 1,
      type_line: 'Artifact',
      rotation: 0,
      chargeCounters: 1,
    }
    proliferateSeats[0].battlefieldCards.push(proliferateStaff, counteredPermanent)
    const proliferateState = createTurnState()
    expect(activateAbility(
      proliferateSeats, proliferateState, 1, proliferateStaff, 'proliferateChoice',
    ).ok).toBe(true)
    expect(proliferateSeats[0].lifeTotal).toBe(37)
    const pendingChoice = resolveTopOfStack(proliferateSeats, proliferateState)
    expect(pendingChoice.turnState.pendingKeywordChoice.kind).toBe('effect-decision')
    expect(answerProliferate(proliferateSeats, proliferateState, 1, [counteredPermanent.id], [])).toBe(true)
    expect(counteredPermanent.chargeCounters).toBe(2)

    const untapSeats = [createSeat()]
    const untapStaff = makePermanent(staffProfile)
    untapStaff.rotation = 90
    untapSeats[0].battlefieldCards.push(untapStaff)
    untapSeats[0].manaCounters.colorless = 5
    const untapState = createTurnState()
    expect(activateAbility(
      untapSeats, untapState, 1, untapStaff, 'untapSourcePermanent',
    ).ok).toBe(true)
    expect(untapSeats[0].lifeTotal).toBe(40)
    expect(resolveTopOfStack(untapSeats, untapState).ok).toBe(true)
    expect(untapStaff.rotation).toBe(0)
  })

  it('gives the Starnheim Memento target +1/+1 and flying until end of turn', async () => {
    const profiles = await readIssue60Cards()
    const seats = [createSeat()]
    const memento = makePermanent(profiles.get('Starnheim Memento')!)
    const creature: any = {
      id: 'memento-creature',
      name: 'Target Creature',
      ownerSeatId: 1,
      type_line: 'Creature — Human',
      power: '1',
      toughness: '1',
      keywords: [],
      rotation: 0,
      enteredTurnNumber: 0,
    }
    seats[0].battlefieldCards.push(memento, creature)
    seats[0].manaCounters.colorless = 1
    seats[0].manaCounters.white = 1
    const state = createTurnState()

    expect(activateAbility(
      seats, state, 1, memento, 'addContinuousEffect', creature.id,
    ).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    const buffed = deriveCardCharacteristics(creature, state.continuousEffects, seats, state)
    expect(buffed.power).toBe(2)
    expect(buffed.toughness).toBe(2)
    expect(buffed.keywords).toContain('Flying')
  })
})
