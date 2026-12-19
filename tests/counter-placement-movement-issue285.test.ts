import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { initCatalogSqlJs as initSqlJs } from './support/catalog-sql-compat'
import { beforeAll, describe, expect, it } from 'vitest'
import { compiled, legacy } from './support/compiled'
import {
  getBattlefieldContinuousEffects,
  getBattlefieldTriggeredAbilities,
  getCardActivatedAbilityDefinition,
  getCardKeywordAbilitySummary,
  getCardRuleDefinition,
  getCardSpellDefinition,
} from '../server/card-rules.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { executeRuleInstruction, isValidRuleInstruction } from '../server/rules-instructions.mjs'
import {
  castSpell,
  playBasicLand,
  resolvePendingKeywordChoice,
  resolveTopOfStack,
  sanitizeRulesRuntimeState,
} from '../server/rules-engine.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'

const cardNames = [
  'Adaptive Training Post',
  'Aether Vial',
  'Arcade Cabinet',
  'Atmospheric Greenhouse',
  'Bow of Nylea',
  'Chimeric Egg',
  'Contagion Clasp',
  'Contagion Engine',
  'Costume Closet',
  'Cursed Recording',
  'Cyclopean Tomb',
  'Dawnsire, Sunstar Dreadnought',
  "Delif's Cube",
  'Dragon Blood',
  'Energy Chamber',
  'Ent-Draught Basin',
  'Essence Bottle',
  'Exploration Broodship',
  "Explorer's Cache",
  'Fabrication Module',
  'Fell Gravship',
  'Font of Progress',
  'Foam Weapons Kiosk',
  'Galvanizing Sawship',
  'Gnarled Effigy',
  'Grindclock',
  'Ichormoon Gauntlet',
  'Inspirit, Flagship Vessel',
  'Levitating Statue',
  'Life Matrix',
  'Lux Artillery',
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

function createSeat(): any {
  return {
    id: 1,
    resumeToken: 'seat-1',
    isEliminated: false,
    lifeTotal: 40,
    mainDeck: [],
    deckCount: 0,
    handCards: [] as Record<string, unknown>[],
    handCount: 0,
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    battlefieldCards: [] as Record<string, unknown>[],
    battlefieldCount: 0,
    graveyardCards: [] as Record<string, unknown>[],
    graveyardCount: 0,
    exileCards: [] as Record<string, unknown>[],
    exileCount: 0,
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
    stack: [] as Record<string, unknown>[],
    continuousEffects: [] as Record<string, unknown>[],
    replacementEffects: [] as Record<string, unknown>[],
  }
}

function validateInstructionTree(instructions: Record<string, unknown>[] = []) {
  for (const instruction of instructions) {
    expect(isValidRuleInstruction(instruction), String(instruction.type)).toBe(true)
    for (const value of Object.values(instruction)) {
      if (Array.isArray(value)) {
        for (const item of value) {
          if (item && typeof item === 'object' && 'type' in item) {
            validateInstructionTree([item as Record<string, unknown>])
          } else if (item && typeof item === 'object' && 'instructions' in item) {
            validateInstructionTree((item as { instructions?: Record<string, unknown>[] }).instructions)
          }
        }
      }
    }
  }
}

describe('counter placement and movement issue #285', () => {
  it.each(cardNames.filter((name) => name !== 'Foam Weapons Kiosk'))(
    '%s has a valid local rules profile',
    (name) => {
      const card = catalogCards.get(name)
      expect(card, `catalog entry for ${name}`).toBeDefined()
      const profile = getCardRuleDefinition(card)
      expect(profile, `rules profile for ${name}`).toBeTruthy()
      const abilities = [
        ...(profile?.triggeredAbilities ?? []),
        ...(profile?.activatedAbilities ?? []),
        ...(getCardActivatedAbilityDefinition(card, [createSeat()])?.activatedAbilities ?? []),
      ]
      for (const ability of abilities) {
        validateInstructionTree(ability.instructions)
      }
    },
  )

  it('resolves Dragon Blood through its authored counter program', () => {
    const seat = createSeat()
    const dragonBlood = { ...catalogCards.get('Dragon Blood'), id: 'dragon-blood' }
    const target = { id: 'dragon-target', name: 'Target', type_line: 'Creature — Bear', plusOneCounters: 0 }
    seat.battlefieldCards.push(dragonBlood, target)
    const ability = getCardActivatedAbilityDefinition(dragonBlood, [seat])?.activatedAbilities[0]
    expect(ability?.instructions[0]).toMatchObject(compiled({ type: 'effectProgram' }))
    const state = createTurnState()
    state.stack.push({ id: 'dragon-blood-activation', kind: 'activatedAbility',
      sourceCardId: dragonBlood.id, controllerSeatId: seat.id, cardSnapshot: dragonBlood,
      instructions: [{ ...ability!.instructions[0], targetCardId: target.id }] })

    expect(resolveTopOfStack([seat], state).ok).toBe(true)
    expect(getCounterAmount(target, '+1/+1')).toBe(1)
  })

  it('resolves Ent-Draught Basin through its authored X counter program', () => {
    const seat = createSeat()
    const basin = { ...catalogCards.get('Ent-Draught Basin'), id: 'ent-draught-basin' }
    const target = { id: 'basin-target', name: 'Target', type_line: 'Creature — Bear', power: 2, plusOneCounters: 0 }
    seat.battlefieldCards.push(basin, target)
    const ability = getCardActivatedAbilityDefinition(basin, [seat])?.activatedAbilities[0]
    expect(ability).toMatchObject({ manaCostX: true, sorcerySpeed: true, targetPowerEqualsX: true,
      instructions: [compiled({ type: 'effectProgram' })] })
    const state = createTurnState()
    state.stack.push({ id: 'basin-activation', kind: 'activatedAbility', xValue: 2,
      sourceCardId: basin.id, controllerSeatId: seat.id, cardSnapshot: basin,
      instructions: [{ ...ability!.instructions[0], targetCardId: target.id }] })

    expect(resolveTopOfStack([seat], state).ok).toBe(true)
    expect(getCounterAmount(target, '+1/+1')).toBe(1)
  })

  it('resolves Life Matrix through its authored upkeep counter program', () => {
    const seat = createSeat()
    const matrix = { ...catalogCards.get('Life Matrix'), id: 'life-matrix' }
    const target = { id: 'matrix-target', name: 'Target', type_line: 'Creature — Bear', matrixCounters: 0 }
    seat.battlefieldCards.push(matrix, target)
    const ability = getCardActivatedAbilityDefinition(matrix, [seat])?.activatedAbilities[0]
    expect(ability).toMatchObject({ upkeepOnly: true, instructions: [compiled({ type: 'effectProgram' })] })
    const state = createTurnState()
    state.stack.push({ id: 'life-matrix-activation', kind: 'activatedAbility',
      sourceCardId: matrix.id, controllerSeatId: seat.id, cardSnapshot: matrix,
      instructions: [{ ...ability!.instructions[0], targetCardId: target.id }] })

    expect(resolveTopOfStack([seat], state).ok).toBe(true)
    expect(getCounterAmount(target, 'matrix')).toBe(1)
    expect(getCardActivatedAbilityDefinition(target, [seat])?.activatedAbilities).toHaveLength(1)
  })

  it('mills the target player for Grindclock charge counters', () => {
    const seat = createSeat()
    const opponent = { ...createSeat(), id: 2, mainDeck: [
      { id: 'mill-1', name: 'One', type_line: 'Instant' },
      { id: 'mill-2', name: 'Two', type_line: 'Sorcery' },
      { id: 'mill-3', name: 'Three', type_line: 'Instant' },
    ], deckCount: 3 }
    const clock = { ...catalogCards.get('Grindclock'), id: 'grindclock', chargeCounters: 3 }
    seat.battlefieldCards.push(clock)
    const ability = getCardActivatedAbilityDefinition(clock, [seat, opponent])?.activatedAbilities[1]
    expect(ability?.instructions[0]).toMatchObject(compiled({ type: 'effectProgram',
      program: [{ op: 'mill', amount: { counters: 'charge' } }] }))
    const state = createTurnState()
    state.stack.push({ id: 'grindclock-mill', kind: 'activatedAbility', sourceCardId: clock.id,
      controllerSeatId: seat.id, cardSnapshot: clock, targets: [{ seatId: opponent.id }],
      instructions: [{ ...ability!.instructions[0], targetSeatId: opponent.id }] })

    expect(resolveTopOfStack([seat, opponent], state).ok).toBe(true)
    expect(opponent.mainDeck).toHaveLength(0)
    expect(opponent.graveyardCards).toHaveLength(3)
  })

  it('mills the target player for Font of Progress oil counters', () => {
    const seat = createSeat()
    const opponent = { ...createSeat(), id: 2, mainDeck: [
      { id: 'font-mill-1', name: 'One', type_line: 'Instant' },
      { id: 'font-mill-2', name: 'Two', type_line: 'Sorcery' },
      { id: 'font-mill-3', name: 'Three', type_line: 'Instant' },
    ], deckCount: 3 }
    const font = { ...catalogCards.get('Font of Progress'), id: 'font-progress', oilCounters: 2 }
    seat.battlefieldCards.push(font)
    const ability = getCardActivatedAbilityDefinition(font, [seat, opponent])?.activatedAbilities[0]
    expect(ability?.instructions[0]).toMatchObject(compiled({ type: 'effectProgram',
      program: [{ op: 'mill', amount: { counters: 'oil' } }] }))
    const state = createTurnState()
    state.stack.push({ id: 'font-progress-mill', kind: 'activatedAbility', sourceCardId: font.id,
      controllerSeatId: seat.id, cardSnapshot: font, targets: [{ seatId: opponent.id }],
      instructions: [{ ...ability!.instructions[0], targetSeatId: opponent.id }] })

    expect(resolveTopOfStack([seat, opponent], state).ok).toBe(true)
    expect(opponent.mainDeck).toHaveLength(1)
    expect(opponent.graveyardCards).toHaveLength(2)
  })

  it('resolves Gnarled Effigy through its authored counter program', () => {
    const seat = createSeat()
    const effigy = { ...catalogCards.get('Gnarled Effigy'), id: 'gnarled-effigy' }
    const target = { id: 'effigy-target', name: 'Target', type_line: 'Creature — Bear', minusOneCounters: 0 }
    seat.battlefieldCards.push(effigy, target)
    const ability = getCardActivatedAbilityDefinition(effigy, [seat])?.activatedAbilities[0]
    expect(ability?.instructions[0]).toMatchObject(compiled({ type: 'effectProgram' }))
    const state = createTurnState()
    state.stack.push({ id: 'gnarled-effigy-activation', kind: 'activatedAbility',
      sourceCardId: effigy.id, controllerSeatId: seat.id, cardSnapshot: effigy,
      instructions: [{ ...ability!.instructions[0], targetCardId: target.id }] })

    expect(resolveTopOfStack([seat], state).ok).toBe(true)
    expect(getCounterAmount(target, '-1/-1')).toBe(1)
  })

  it('supports Foam Weapons Kiosk as an Attraction (#385)', () => {
    expect(getCardRuleDefinition(catalogCards.get('Foam Weapons Kiosk'))).toBeTruthy()
  })

  it.each([
    'Atmospheric Greenhouse',
    'Dawnsire, Sunstar Dreadnought',
    'Exploration Broodship',
    'Fell Gravship',
    'Galvanizing Sawship',
    'Inspirit, Flagship Vessel',
  ])('%s keeps its Station ability structured', (name) => {
    expect(getCardKeywordAbilitySummary(catalogCards.get(name))?.station).toBeDefined()
  })

  it('grants other artifacts hexproof and indestructible from Inspirit', () => {
    const seat = createSeat()
    const source = {
      ...catalogCards.get('Inspirit, Flagship Vessel'),
      id: 'inspirit',
    }
    const artifact = {
      id: 'artifact',
      name: 'Test artifact',
      type_line: 'Artifact',
      keywords: [],
      colors: [],
    }
    seat.battlefieldCards.push(source, artifact)
    const state = createTurnState()
    const effects = getBattlefieldContinuousEffects([seat])
    const characteristics = deriveCardCharacteristics(artifact, effects, [seat], state)
    expect(characteristics.keywords).toEqual(expect.arrayContaining(['Hexproof', 'Indestructible']))
  })

  it('grants Ichormoon Gauntlet loyalty abilities to controlled planeswalkers', () => {
    const seat = createSeat()
    seat.battlefieldCards.push({
      ...catalogCards.get('Ichormoon Gauntlet'),
      id: 'gauntlet',
    })
    const planeswalker = {
      id: 'planeswalker',
      name: 'Test planeswalker',
      type_line: 'Planeswalker — Test',
      loyalty: '4',
      keywords: [],
      oracle_text: '',
    }
    seat.battlefieldCards.push(planeswalker)
    const abilities = getCardActivatedAbilityDefinition(planeswalker, [seat])
      ?.activatedAbilities ?? []
    expect(abilities.map((ability) => ability.loyaltyCost)).toEqual(
      expect.arrayContaining([0, -12]),
    )
  })

  it('preserves Ichormoon Gauntlet counter choices through sanitation and resolution', () => {
    const seat = createSeat()
    const state = createTurnState()
    const gauntlet = {
      ...catalogCards.get('Ichormoon Gauntlet'),
      id: 'gauntlet',
    }
    const target = {
      id: 'counter-target',
      name: 'Counter Target',
      type_line: 'Creature — Human',
      plusOneCounters: 1,
      shieldCounters: 1,
      keywords: [],
      colors: [],
    }
    seat.battlefieldCards.push(gauntlet, target)
    const spellCastEvent = {
      type: 'spell-cast',
      cardId: 'noncreature-spell',
      seatId: seat.id,
      controllerSeatId: seat.id,
      typeLine: 'Instant',
      cardSnapshot: { id: 'noncreature-spell', type_line: 'Instant', keywords: [] },
    }
    const triggers = getBattlefieldTriggeredAbilities([seat], [spellCastEvent], state)
    expect(queueTriggeredAbilities([seat], state, [spellCastEvent], triggers)).toBe(1)
    const stackObject = state.stack.at(-1)
    const instructions = stackObject?.instructions
    expect(Array.isArray(instructions)).toBe(true)
    const counterInstruction = (instructions as Record<string, unknown>[])[0]
    expect(counterInstruction).toMatchObject({ type: 'effectProgram', targetCardId: 'targetCard' })
    counterInstruction.targetCardId = target.id
    expect(resolveTopOfStack([seat], state)).toMatchObject({
      ok: true,
      pendingKeywordChoice: true,
    })
    const counterOptions = (choice: any) => choice?.decision?.options?.map((option: any) => option.value).sort()
    expect(state.pendingKeywordChoice).toMatchObject({ kind: 'effect-decision', decision: { type: 'chooseOption' } })
    expect(counterOptions(state.pendingKeywordChoice)).toEqual(['+1/+1', 'shield'])

    const restoredState = JSON.parse(JSON.stringify(state))
    Object.assign(restoredState, sanitizeRulesRuntimeState(restoredState))
    expect(restoredState.pendingKeywordChoice).toMatchObject({ kind: 'effect-decision' })
    expect(counterOptions(restoredState.pendingKeywordChoice)).toEqual(['+1/+1', 'shield'])
    expect(sanitizeRulesRuntimeState({
      pendingKeywordChoice: {
        ...restoredState.pendingKeywordChoice,
        decision: { ...restoredState.pendingKeywordChoice.decision, options: 'invalid' },
      },
    }).pendingKeywordChoice).toBeNull()
    expect(resolvePendingKeywordChoice([seat], restoredState, seat.id, {
      value: '+1/+1',
    }).ok).toBe(true)
    expect(target.plusOneCounters).toBe(2)
    expect(restoredState.pendingKeywordChoice).toBeNull()
    expect(restoredState.stack).toHaveLength(0)
  })

  it('limits Aether Vial to a creature matching its charge-counter count', () => {
    const seat = createSeat()
    const vial = {
      ...catalogCards.get('Aether Vial'),
      id: 'vial',
      chargeCounters: 2,
    }
    seat.battlefieldCards.push(vial)
    seat.handCards.push(
      { id: 'two-drop', name: 'Two-drop', type_line: 'Creature', cmc: 2 },
      { id: 'three-drop', name: 'Three-drop', type_line: 'Creature', cmc: 3 },
    )
    const state = createTurnState()
    const instruction = getCardActivatedAbilityDefinition(vial, [seat])
      ?.activatedAbilities[0]?.instructions[0]
    expect(instruction).toBeDefined()
    const stackObject = {
      id: 'vial-activation',
      kind: 'activatedAbility',
      sourceCardId: vial.id,
      controllerSeatId: seat.id,
      cardSnapshot: vial,
      instructions: [instruction],
    }
    state.stack.push(stackObject)

    expect(resolveTopOfStack([seat], state)).toMatchObject({ ok: true, pendingKeywordChoice: true })
    expect(state.pendingKeywordChoice?.decision?.options?.map((option: { value: string }) => option.value))
      .toEqual(['two-drop', 'decline'])
  })

  it('gains two life for each elixir counter removed with Essence Bottle', () => {
    const seat = createSeat()
    const bottle = {
      ...catalogCards.get('Essence Bottle'),
      id: 'bottle',
      elixirCounters: 0,
    }
    seat.battlefieldCards.push(bottle)
    const lifeGainAbility = getCardActivatedAbilityDefinition(bottle, [seat])
      ?.activatedAbilities[1]
    expect(lifeGainAbility).toMatchObject({
      removeAllCountersCost: { counterType: 'elixir' },
      instructions: [compiled({ type: 'effectProgram', program: [{ op: 'gainLife', players: 'you',
        amount: { times: [2, { stackX: { max: 999 } }] } }] })],
    })
    const state = createTurnState()
    state.stack.push({ id: 'essence-bottle-life-gain', kind: 'activatedAbility',
      sourceCardId: bottle.id, controllerSeatId: seat.id, cardSnapshot: bottle, eventXValue: 3,
      instructions: lifeGainAbility!.instructions })

    expect(resolveTopOfStack([seat], state).ok).toBe(true)
    expect(seat.lifeTotal).toBe(46)
  })

  it('counts only the controller-modified permanent when Costume Closet triggers', () => {
    const seat = createSeat()
    seat.battlefieldCards.push({
      ...catalogCards.get('Costume Closet'),
      id: 'closet',
    })
    const state = createTurnState()
    const event = {
      type: 'creature-died',
      cardId: 'modified-creature',
      seatId: seat.id,
      hasCounters: false,
      attachedEquipmentCardIds: [],
      attachedAuraCardIds: ['aura'],
      attachedAuraControllerSeatIds: [2],
    }

    expect(queueTriggeredAbilities(
      [seat], state, [event],
      getBattlefieldTriggeredAbilities([seat], [event], state),
    )).toBe(0)

    event.attachedAuraControllerSeatIds = [seat.id]
    expect(queueTriggeredAbilities(
      [seat], state, [event],
      getBattlefieldTriggeredAbilities([seat], [event], state),
    )).toBe(1)
  })

  it('puts a -1/-1 counter on each creature the chosen target player controls with Contagion Engine', () => {
    const seat = createSeat()
    const opponent = { ...createSeat(), id: 2 }
    const engine = { ...catalogCards.get('Contagion Engine'), id: 'contagion-engine' }
    const ownCreature = { id: 'own-creature', name: 'Own', type_line: 'Creature — Bear', ownerSeatId: 1 }
    const theirCreature = { id: 'their-creature', name: 'Theirs', type_line: 'Creature — Elf', ownerSeatId: 2 }
    seat.battlefieldCards.push(engine, ownCreature)
    opponent.battlefieldCards.push(theirCreature)
    const state = createTurnState()
    const entered = { type: 'permanent-entered', cardId: engine.id, seatId: seat.id }
    const definitions = getBattlefieldTriggeredAbilities([seat, opponent], [entered], state)

    expect(queueTriggeredAbilities([seat, opponent], state, [entered], definitions)).toBe(1)
    expect(state.pendingKeywordChoice?.decision?.options?.map((option: any) => option.value)).toEqual(['1', '2'])
    expect(resolvePendingKeywordChoice([seat, opponent], state, 1, { value: '2' }).ok).toBe(true)
    expect(resolveTopOfStack([seat, opponent], state).ok).toBe(true)
    expect(getCounterAmount(theirCreature, '-1/-1')).toBe(1)
    expect(getCounterAmount(ownCreature, '-1/-1')).toBe(0)
  })

  it('gives an artifact creature spell sunburst from the colors spent with Lux Artillery', () => {
    const seat = createSeat()
    const opponent = { ...createSeat(), id: 2 }
    seat.battlefieldCards.push({ ...catalogCards.get('Lux Artillery'), id: 'lux-artillery' })
    const state = createTurnState()
    const spell: any = { id: 'golem-spell', kind: 'spell', controllerSeatId: seat.id, sourceCardId: 'golem',
      cardSnapshot: { id: 'golem', name: 'Golem', type_line: 'Artifact Creature — Golem' }, instructions: [] }
    state.stack = [spell]
    const castEvent = { type: 'spell-cast', seatId: seat.id, cardId: 'golem', cardName: 'Golem',
      spellType: 'Artifact Creature', stackObjectId: spell.id, manaColors: ['W', 'U', 'U'] }

    const definitions = getBattlefieldTriggeredAbilities([seat, opponent], [castEvent], state)
    expect(queueTriggeredAbilities([seat, opponent], state, [castEvent], definitions)).toBe(1)
    expect(resolveTopOfStack([seat, opponent], state).ok).toBe(true)
    expect(spell.sunburstColors).toBe(2)
  })

  it('deals Lux Artillery damage only after its controller reaches thirty counters', () => {
    const seat = createSeat()
    const opponent = { ...createSeat(), id: 2, lifeTotal: 40 }
    seat.battlefieldCards.push({
      ...catalogCards.get('Lux Artillery'),
      id: 'lux-artillery',
    })
    const counters: any = {
      id: 'counter-creature',
      name: 'Counter Creature',
      type_line: 'Creature',
      plusOneCounters: 29,
    }
    seat.battlefieldCards.push(counters)
    const state = createTurnState()
    const stackObject = {
      id: 'lux-trigger',
      sourceCardId: 'lux-artillery',
      controllerSeatId: seat.id,
      instructions: [],
    }

    expect(executeRuleInstruction(
      [seat, opponent],
      state,
      stackObject,
      { type: 'effectProgram', program: [{ do: 'if', condition: { compare: { totalCounters: { controller: 'you',
        anyOf: [{ typeLineHas: 'Artifact' }, { typeLineHas: 'Creature' }] } }, is: 'gte', to: 30 },
      then: [{ do: 'forEach', players: 'opponents', bind: 'opponent',
        body: [{ op: 'dealDamage', amount: 10, targetSeatId: { binding: 'opponent' } }] }] }] },
      [],
    )).toBeNull()
    expect(opponent.lifeTotal).toBe(40)

    counters.chargeCounters = 1
    expect(executeRuleInstruction(
      [seat, opponent],
      state,
      stackObject,
      { type: 'effectProgram', program: [{ do: 'if', condition: { compare: { totalCounters: { controller: 'you',
        anyOf: [{ typeLineHas: 'Artifact' }, { typeLineHas: 'Creature' }] } }, is: 'gte', to: 30 },
      then: [{ do: 'forEach', players: 'opponents', bind: 'opponent',
        body: [{ op: 'dealDamage', amount: 10, targetSeatId: { binding: 'opponent' } }] }] }] },
      [],
    )).toBeNull()
    expect(opponent.lifeTotal).toBe(30)
  })

  it('unlocks Exploration Broodship land plays at three charge counters', () => {
    const seat = createSeat()
    seat.battlefieldCards.push({
      ...catalogCards.get('Exploration Broodship'),
      id: 'broodship',
      chargeCounters: 3,
    })
    seat.handCards.push(
      { id: 'forest-1', name: 'Forest', type_line: 'Basic Land — Forest', produced_mana: ['G'] },
      { id: 'forest-2', name: 'Forest', type_line: 'Basic Land — Forest', produced_mana: ['G'] },
      { id: 'forest-3', name: 'Forest', type_line: 'Basic Land — Forest', produced_mana: ['G'] },
    )
    const state = createTurnState()
    expect(playBasicLand([seat], state, seat.id, 'forest-1').ok).toBe(true)
    expect(playBasicLand([seat], state, seat.id, 'forest-2').ok).toBe(true)
    expect(playBasicLand([seat], state, seat.id, 'forest-3')).toMatchObject({
      ok: false,
      error: 'You have already played a land this turn.',
    })
  })

  it('casts one permanent from the graveyard with Exploration Broodship and sacrifices a land', () => {
    const seat = createSeat()
    const broodship: any = {
      ...catalogCards.get('Exploration Broodship'),
      id: 'broodship',
    }
    const land: any = {
      id: 'land',
      name: 'Test land',
      type_line: 'Land',
      ownerSeatId: seat.id,
    }
    const graveyardArtifact = {
      id: 'graveyard-artifact',
      name: 'Test artifact',
      type_line: 'Artifact',
      ownerSeatId: seat.id,
      mana_cost: '',
      cmc: 0,
      colors: [],
      keywords: [],
      oracle_text: '',
    }
    seat.battlefieldCards.push(broodship, land)
    seat.graveyardCards.push(graveyardArtifact)
    const state = createTurnState()
    const cast = castSpell(
      [seat],
      state,
      seat.id,
      graveyardArtifact.id,
      { speed: 'sorcery', permanentType: 'artifact', manaCost: { generic: 0 }, instructions: [] },
      {},
      [],
      {
        sourceZone: 'explorationBroodship',
        explorationBroodshipSacrificeLandCardId: land.id,
      },
    )
    expect(cast.ok).toBe(true)
    expect(seat.graveyardCards.map((card) => card.id)).toContain(land.id)
    expect(broodship.explorationBroodshipCastTurnNumber).toBe(state.turnNumber)
    expect(getCardSpellDefinition(broodship)?.additionalLandPlaysAtCounterThreshold).toEqual({
      counterType: 'charge',
      amount: 3,
      landPlays: 1,
    })
    state.stack = []
    const secondPermanent = { ...graveyardArtifact, id: 'second-permanent' }
    seat.graveyardCards.push(secondPermanent)
    expect(castSpell(
      [seat],
      state,
      seat.id,
      secondPermanent.id,
      { speed: 'sorcery', permanentType: 'artifact', manaCost: { generic: 0 }, instructions: [] },
      {},
      [],
      {
        sourceZone: 'explorationBroodship',
        explorationBroodshipSacrificeLandCardId: land.id,
      },
    )).toMatchObject({
      ok: false,
      error: expect.stringContaining('only permits casting'),
    })
  })

  it('queues Cyclopean Tomb cleanup for the linked land at a later upkeep', () => {
    const seat = createSeat()
    const tomb = {
      ...catalogCards.get('Cyclopean Tomb'),
      id: 'tomb',
    }
    const land: any = {
      id: 'land',
      name: 'Test land',
      type_line: 'Land',
      ownerSeatId: seat.id,
    }
    seat.battlefieldCards.push(tomb, land)
    const state = createTurnState()
    const placementEvents: Record<string, unknown>[] = []
    executeRuleInstruction(
      [seat],
      state,
      { sourceCardId: tomb.id, controllerSeatId: seat.id },
      // Cyclopean Tomb's mire counter is an effect program at the source.
      { type: 'effectProgram', targetCardId: land.id,
        program: [{ op: 'mark', mark: 'mireCounterPlaced', objects: { card: { slot: 'targetCardId' } } }] },
      placementEvents,
    )
    expect(land.mireCounters).toBe(1)

    seat.battlefieldCards.splice(seat.battlefieldCards.indexOf(tomb), 1)
    seat.graveyardCards.push(tomb)
    const departureEvent = {
      type: 'permanent-destroyed',
      cardId: tomb.id,
      seatId: seat.id,
      destination: 'graveyard',
      name: tomb.name,
      typeLine: tomb.type_line,
      oracleText: tomb.oracle_text,
      cardSnapshot: structuredClone(tomb),
    }
    const definitions = getBattlefieldTriggeredAbilities([seat], [departureEvent], state)
    expect(queueTriggeredAbilities([seat], state, [departureEvent], definitions)).toBe(1)
    expect(resolveTopOfStack([seat], state).ok).toBe(true)
    // A delayed trigger for each of its controller's upkeeps.
    expect(state.delayedTriggers).toHaveLength(1)

    queueTriggeredAbilities([seat], state, [{ type: 'turn-upkeep-begins', seatId: seat.id }])
    // The only linked land is chosen without a prompt.
    expect(resolveTopOfStack([seat], state).ok).toBe(true)
    expect(state.pendingKeywordChoice ?? null).toBeNull()
    expect(getCounterAmount(land, 'mire')).toBe(0)
    // With no mire counters left on its lands, the cleanup ends.
    queueTriggeredAbilities([seat], state, [{ type: 'turn-upkeep-begins', seatId: seat.id }])
    expect(state.stack).toHaveLength(0)
    expect(state.delayedTriggers).toEqual([])
  })
})
