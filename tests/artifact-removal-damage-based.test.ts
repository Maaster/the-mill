import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { initCatalogSqlJs as initSqlJs } from './support/catalog-sql-compat'
import { beforeAll, describe, expect, it } from 'vitest'
import { triggerTargetView } from './support/trigger-targets'
import {
  getBattlefieldContinuousEffects,
  getBattlefieldReplacementEffects,
  getBattlefieldTriggeredAbilities,
  getCardActivatedAbilityDefinition,
  getCardDamagePreventionDefinition,
  getCardRuleDefinition,
} from '../server/card-rules.mjs'
import {
  executeRuleInstruction,
  isValidRuleInstruction,
} from '../server/rules-instructions.mjs'
import {
  activateKeywordAbility,
  deriveCardCharacteristics,
  resolveTopOfStack,
} from '../server/rules-engine.mjs'
import { activateLandAbility, queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { resolvePendingKeywordChoice } from '../server/rules-resolution.mjs'
import { refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { adjustPermanentCounter, getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { validateProgram } from '../server/engine/interpreter.mjs'
import { legacy, compiled } from './support/compiled'

const assignedNames = [
  "Angel's Trumpet", 'Armageddon Clock', "General's Regalia", 'Goblin Charbelcher',
  'Illusionary Mask', 'Jade Monolith', 'Jinxed Choker', 'Nova Pentacle',
  'Orbs of Warding', 'Pentagram of the Ages', "Pyromancer's Gauntlet",
  'Rage Extractor', 'Sentinel Tower', 'Sphinx-Bone Wand', 'Talon of Pain',
  'Torture Chamber', 'Unerring Sling', "Urza's Armor", 'Warmaker Gunship',
]
let cards = new Map<string, any>()

beforeAll(async () => {
  const SQL = await initSqlJs()
  const database = new SQL.Database()
  const names = assignedNames.map((name) => `'${name.replaceAll("'", "''")}'`).join(', ')
  const rows = database.exec(`SELECT id, name, type_line, mana_cost, cmc, oracle_text, keywords,
    keyword_values, keyword_costs, card_faces, colors, legalities FROM cards
    WHERE name IN (${names})`)[0]?.values ?? []
  try {
    cards = new Map()
    for (const row of rows as any[][]) {
      const [id, name, typeLine, manaCost, cmc, oracleText, keywords, keywordValues,
        keywordCosts, cardFaces, colors, legalities] = row
      if (JSON.parse(String(legalities ?? '{}')).commander !== 'legal') continue
      if (cards.has(String(name))) continue
      cards.set(String(name), {
        id: String(id), name: String(name), type_line: String(typeLine ?? ''),
        mana_cost: String(manaCost ?? ''), cmc: Number(cmc ?? 0),
        oracle_text: String(oracleText ?? ''),
        keywords: JSON.parse(String(keywords ?? '[]')),
        keywordValues: JSON.parse(String(keywordValues ?? '{}')),
        keywordCosts: JSON.parse(String(keywordCosts ?? '{}')),
        card_faces: JSON.parse(String(cardFaces ?? '[]')),
        colors: JSON.parse(String(colors ?? '[]')),
      })
    }
  } finally {
    database.close()
  }
})

const seat = (id: number, overrides = {}): any => ({
  id, resumeToken: `seat-${id}`, lifeTotal: 20,
  manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 20 },
  battlefieldCards: [] as Record<string, any>[],
  handCards: [] as Record<string, any>[],
  graveyardCards: [] as Record<string, any>[],
  exileCards: [] as Record<string, any>[],
  mainDeck: [] as Record<string, any>[],
  ...overrides,
})
const turn = (overrides = {}): any => ({
  turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
  step: 'precombatMain', stack: [] as Record<string, any>[],
  continuousEffects: [] as Record<string, any>[], replacementEffects: [],
  ...overrides,
})
const permanent = (card: Record<string, any>, ownerSeatId: number, extra = {}): any => ({
  ...card, ownerSeatId, rotation: 0, ...extra,
})
const PROGRAM_ACTIONS = new Set(['generalsRegalia', 'goblinCharbelcher', 'jadeMonolith', 'pentagramOfTheAges'])

function runAction(
  name: string,
  seats: ReturnType<typeof seat>[],
  state: ReturnType<typeof turn>,
  action: string,
  fields: Record<string, any> = {},
) {
  const sourceCard = permanent(cards.get(name)!, 1)
  if (!seats.some((owner) =>
    owner.battlefieldCards.some((card) => card.id === sourceCard.id))) {
    seats[0].battlefieldCards.push(sourceCard)
  }
  const events: Record<string, any>[] = []
  // Actions written as effect programs at the source run the card's own
  // program instruction.
  // Angel's Trumpet's end-step trigger: the event's player is its targetSeatId.
  const program = action === 'angelsTrumpet'
    ? { ...structuredClone(getCardRuleDefinition(sourceCard)?.triggeredAbilities?.[0]?.instructions?.[0]),
      targetSeatId: fields.eventSeatId }
    : PROGRAM_ACTIONS.has(action)
      ? structuredClone(getCardRuleDefinition(sourceCard)?.activatedAbilities?.[0]?.instructions?.[0]) : null
  if (program) delete program.targetCardId
  if (program) delete program.damageSourceCardId
  if (program?.targetSeatId === 'targetSeat') delete program.targetSeatId
  const instruction = program ?? (() => { throw new Error(`No effect program for the action ${action}`) })()
  for (const key of [
    'eventSeatId', 'eventManaValue', 'eventSpellNumberThisTurn',
    'chosenDamageSourceCardId', 'targetCardId', 'targetSeatId',
  ]) {
    if (fields[key] !== undefined && instruction[key] === undefined) {
      instruction[key] = key === 'chosenDamageSourceCardId'
        ? fields[key] : fields[key]
    }
  }
  if (instruction.damageSourceCardId === undefined
    && typeof fields.chosenDamageSourceCardId === 'string') {
    instruction.damageSourceCardId = fields.chosenDamageSourceCardId
  }
  const error = executeRuleInstruction(seats, state, {
    sourceCardId: sourceCard.id, controllerSeatId: 1, cardSnapshot: sourceCard, ...fields,
  }, instruction, events)
  expect(error, `${name}: ${action}`).toBeFalsy()
  return { sourceCard, events }
}
function dealDamage(
  seats: ReturnType<typeof seat>[],
  state: ReturnType<typeof turn>,
  source: Record<string, any>,
  amount: number | string | Record<string, unknown>,
  targetSeatId?: number,
  targetCardId?: string,
  stackFields: Record<string, unknown> = {},
) {
  const events: Record<string, any>[] = []
  const error = executeRuleInstruction(seats, state, {
    sourceCardId: source.id, controllerSeatId: source.ownerSeatId ?? 1,
    cardSnapshot: source, ...stackFields,
  }, compiled({ type: 'dealDamage', sourceCardId: source.id, amount, targetSeatId, targetCardId }), events)
  expect(error).toBeFalsy()
  return events
}
function addCounterInstruction(
  seats: ReturnType<typeof seat>[],
  state: ReturnType<typeof turn>,
  source: Record<string, any>,
  counterType: string,
  controllerSeatId = 1,
) {
  const events: Record<string, any>[] = []
  const error = executeRuleInstruction(seats, state, {
    sourceCardId: source.id, controllerSeatId, cardSnapshot: source,
  }, compiled({ type: 'addCounter', targetCardId: 'sourceCard', counterType, amount: 1,
    reportRemaining: true }), events)
  expect(error).toBeFalsy()
  return events
}
function activateWithChosenDamageSource(
  seats: ReturnType<typeof seat>[],
  state: ReturnType<typeof turn>,
  sourceCard: Record<string, any>,
  targetCardId: string | undefined,
  targetSeatId: number | undefined,
  chosenDamageSourceCardId: string,
) {
  return activateLandAbility(
    seats, state, 1, sourceCard.id, 0,
    targetCardId, undefined, targetSeatId,
    undefined, undefined, undefined, undefined, undefined, undefined,
    undefined, undefined, undefined, undefined, undefined, undefined,
    undefined, undefined, undefined, undefined, chosenDamageSourceCardId,
  )
}

describe('Artifact removal/control: damage-based removal', () => {
  it('audits all 19 local cards and validates their declarative profiles', () => {
    expect([...cards.keys()].sort()).toEqual([...assignedNames].sort())
    for (const name of assignedNames) {
      const card = cards.get(name)!
      const definition = getCardRuleDefinition(card)
      expect(definition, name).toBeTruthy()
      const abilities = getCardActivatedAbilityDefinition(card, [
        { id: 1, battlefieldCards: [card] },
      ])?.activatedAbilities ?? []
      const instructions = [
        ...(definition?.triggeredAbilities ?? []), ...abilities,
      ].flatMap((ability) => ability.instructions ?? [])
      expect(Object.keys(definition ?? {}).length + abilities.length, name).toBeGreaterThan(0)
      expect(instructions.every((instruction) => instruction.type === 'effectProgram'
        ? validateProgram(instruction.program) === null
        : isValidRuleInstruction(instruction)), name).toBe(true)
    }
    expect(getCardDamagePreventionDefinition(cards.get('Orbs of Warding')!)).toBeTruthy()
  })

  it('grants vigilance and taps nonattackers at each player’s end step with Angel’s Trumpet', () => {
    const owner = seat(1)
    const opponent = seat(2)
    const state = turn({ attackers: [{ cardId: 'attacked', defenderSeatId: 2 }] })
    const trump = permanent(cards.get("Angel's Trumpet")!, 1)
    const attacked: any = { id: 'attacked', name: 'Attacker', type_line: 'Creature', power: '2', toughness: '2' }
    const stayed: any = { id: 'stayed', name: 'Stayed', type_line: 'Creature', power: '2', toughness: '2' }
    owner.battlefieldCards.push(trump, attacked, stayed)
    state.continuousEffects = getBattlefieldContinuousEffects([owner, opponent])
    expect(deriveCardCharacteristics(stayed, state.continuousEffects, [owner, opponent], state)
      .keywords).toContain('Vigilance')
    runAction("Angel's Trumpet", [owner, opponent], state, 'angelsTrumpet', {
      eventSeatId: 1,
    })
    expect(stayed.rotation).toBe(90)
    expect(attacked.rotation ?? 0).toBe(0)
    expect(owner.lifeTotal).toBe(19)
  })

  it('adds doom counters, deals upkeep-scaled damage to all players, and removes doom as an upkeep cost', () => {
    const owner = seat(1)
    const opponent = seat(2)
    const state = turn({ step: 'upkeep', prioritySeatId: 2 })
    const clock = permanent(cards.get('Armageddon Clock')!, 1)
    owner.battlefieldCards.push(clock)
    const sourceCard = clock
    addCounterInstruction([owner, opponent], state, sourceCard, 'doom')
    addCounterInstruction([owner, opponent], state, sourceCard, 'doom')
    const damageEvents: Record<string, any>[] = []
    executeRuleInstruction([owner, opponent], state, {
      sourceCardId: clock.id,
      controllerSeatId: owner.id,
      instructions: [{ type: 'effectProgram', program: [{
        do: 'forEach', players: { set: 'all', seatedOnly: true }, bind: 'clockPlayer',
        body: [{ op: 'dealDamage', amount: { damageSourceCounters: 'doom' },
          targetSeatId: { binding: 'clockPlayer' } }],
      }] }],
    }, { type: 'effectProgram', program: [{
      do: 'forEach', players: { set: 'all', seatedOnly: true }, bind: 'clockPlayer',
      body: [{ op: 'dealDamage', amount: { damageSourceCounters: 'doom' },
        targetSeatId: { binding: 'clockPlayer' } }],
    }] }, damageEvents)
    expect(owner.lifeTotal).toBe(18)
    expect(opponent.lifeTotal).toBe(18)
    expect(adjustPermanentCounter(sourceCard, 'doom', -1)).toBe(-1)
    owner.manaCounters.colorless = 20
    const activated = activateLandAbility([owner, opponent], state, 2, sourceCard.id, 0)
    expect(activated.ok, activated.error).toBe(true)
    expect(getCounterAmount(sourceCard, 'doom')).toBe(0)
  })

  it('redirects damage with General’s Regalia and Jade Monolith, and lets Nova Pentacle choose an opponent creature', () => {
    const owner = seat(1)
    const opponent = seat(2)
    const state = turn()
    const friendly: any = { id: 'friendly', name: 'Friendly', type_line: 'Creature',
      power: '2', toughness: '5', ownerSeatId: 1 }
    const opposing: any = { id: 'opposing', name: 'Opposing', type_line: 'Creature',
      power: '2', toughness: '5', ownerSeatId: 2 }
    owner.battlefieldCards.push(friendly)
    opponent.battlefieldCards.push(opposing)
    runAction("General's Regalia", [owner, opponent], state, 'generalsRegalia', {
      targetCardId: friendly.id,
      chosenDamageSourceCardId: 'fire-1',
    })
    state.stack.push({ id: 'fire-spell-1', kind: 'spell', instructions: [], sourceCardId: 'fire-1',
      controllerSeatId: 2, cardSnapshot: { id: 'fire-1', ownerSeatId: 2,
        name: 'Fire', type_line: 'Sorcery' } })
    dealDamage([owner, opponent], state,
      { id: 'fire-1', ownerSeatId: 2, name: 'Fire', type_line: 'Sorcery' }, 4, 1)
    expect(owner.lifeTotal).toBe(20)
    expect(friendly.damageMarked).toBe(4)

    friendly.damageMarked = 0
    runAction('Jade Monolith', [owner, opponent], state, 'jadeMonolith', {
      targetCardId: friendly.id,
      chosenDamageSourceCardId: 'fire-2',
    })
    state.stack.push({ id: 'fire-spell-2', kind: 'spell', instructions: [], sourceCardId: 'fire-2',
      controllerSeatId: 2, cardSnapshot: { id: 'fire-2', ownerSeatId: 2,
        name: 'Fire', type_line: 'Sorcery' } })
    dealDamage([owner, opponent], state,
      { id: 'fire-2', ownerSeatId: 2, name: 'Fire', type_line: 'Sorcery' }, 3,
      undefined, friendly.id)
    expect(owner.lifeTotal).toBe(17)
    expect(friendly.damageMarked).toBe(0)

    state.stack.push({ id: 'fire-spell-3', kind: 'spell', instructions: [], sourceCardId: 'fire-3',
      controllerSeatId: 2, cardSnapshot: { id: 'fire-3', ownerSeatId: 2,
        name: 'Fire', type_line: 'Sorcery' } })
    const nova = permanent(cards.get('Nova Pentacle')!, 1)
    owner.battlefieldCards.push(nova)
    // A second creature, so the opponent has a real choice to make.
    opponent.battlefieldCards.push({ ...opposing, id: 'opposing-2', name: 'Other Opposing' })
    const novaActivation = activateWithChosenDamageSource(
      [owner, opponent], state, nova, undefined, opponent.id, 'fire-3')
    expect(novaActivation.ok, novaActivation.error).toBe(true)
    // The targeted opponent chooses through the generic engine decision, not
    // a dedicated Nova Pentacle choice record.
    expect(state.pendingKeywordChoice).toMatchObject({ kind: 'effect-decision', chooserSeatId: opponent.id })
    const novaChoice = resolvePendingKeywordChoice(
      [owner, opponent], state, opponent.id, { value: opposing.id })
    expect(novaChoice.ok, novaChoice.error).toBe(true)
    expect(state.stack.at(-1)?.targets).toContainEqual(expect.objectContaining({
      cardId: opposing.id, requireCreature: true, requireOpponentControlled: true,
    }))
    // The ability waits on the stack until it resolves.
    expect(state.stack.at(-1)?.sourceCardId).toBe(nova.id)
    const novaResolution = resolveTopOfStack([owner, opponent], state)
    expect(novaResolution.ok, novaResolution.error).toBe(true)
    dealDamage([owner, opponent], state,
      { id: 'fire-3', ownerSeatId: 2, name: 'Fire', type_line: 'Sorcery' }, 2, 1)
    expect(opposing.damageMarked).toBe(2)
  })

  it('activates General’s Regalia, Jade Monolith, and Pentagram with a chosen source through the stack', () => {
    // Activation fills both the target and the chosen damage source of the
    // effect programs.
    const owner = seat(1)
    const opponent = seat(2)
    const state = turn()
    const friendly: any = { id: 'friendly', name: 'Friendly', type_line: 'Creature',
      power: '2', toughness: '5', ownerSeatId: 1 }
    owner.battlefieldCards.push(friendly)
    const fire = { id: 'fire', name: 'Fire', type_line: 'Creature — Elemental', power: '3', toughness: '3', ownerSeatId: 2 }
    opponent.battlefieldCards.push(fire)
    const resolve = (name: string, targetCardId?: string) => {
      const card = permanent(cards.get(name)!, 1)
      owner.battlefieldCards.push(card)
      owner.manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 4 }
      const activation = activateWithChosenDamageSource([owner, opponent], state, card, targetCardId, undefined, fire.id)
      expect(activation.ok, name + ': ' + activation.error).toBe(true)
      const resolution = resolveTopOfStack([owner, opponent], state)
      expect(resolution.ok, name + ': ' + resolution.error).toBe(true)
    }
    resolve("General's Regalia", friendly.id)
    dealDamage([owner, opponent], state, fire, 2, 1)
    expect(owner.lifeTotal).toBe(20)
    expect(friendly.damageMarked).toBe(2)
    resolve('Pentagram of the Ages')
    dealDamage([owner, opponent], state, fire, 3, 1)
    expect(owner.lifeTotal).toBe(20)
    resolve('Jade Monolith', friendly.id)
    dealDamage([owner, opponent], state, fire, 1, undefined, friendly.id)
    expect(owner.lifeTotal).toBe(19)
    expect(friendly.damageMarked).toBe(2)
  })

  it('prevents one damage with Orbs of Warding and Urza’s Armor, and prevents the next chosen source with Pentagram', () => {
    const owner = seat(1)
    const opponent = seat(2)
    const state = turn()
    const creatureSource = permanent({
      id: 'damage-creature', name: 'Damage Creature', type_line: 'Creature',
      power: '2', toughness: '2',
    }, 2)
    owner.battlefieldCards.push(permanent(cards.get('Orbs of Warding')!, 1))
    owner.battlefieldCards.push(permanent(cards.get("Urza's Armor")!, 1))
    opponent.battlefieldCards.push(creatureSource)
    state.replacementEffects = getBattlefieldReplacementEffects([owner, opponent])
    dealDamage([owner, opponent], state, creatureSource, 5, 1)
    expect(owner.lifeTotal).toBe(17)
    runAction('Pentagram of the Ages', [owner, opponent], state, 'pentagramOfTheAges', {
      chosenDamageSourceCardId: creatureSource.id,
    })
    dealDamage([owner, opponent], state, creatureSource, 4, 1)
    expect(owner.lifeTotal).toBe(17)
    dealDamage([owner, opponent], state, creatureSource, 1, 1)
    expect(owner.lifeTotal).toBe(17)
  })

  it('reveals cards to the first land and deals double Charbelcher damage for a Mountain', () => {
    const owner = seat(1, { mainDeck: [
      { id: 'bottom', name: 'Bottom', type_line: 'Sorcery' },
      { id: 'mountain', name: 'Mountain', type_line: 'Basic Land — Mountain' },
      { id: 'middle', name: 'Middle', type_line: 'Instant' },
      { id: 'top', name: 'Top', type_line: 'Sorcery' },
    ] })
    const opponent = seat(2)
    const state = turn()
    runAction('Goblin Charbelcher', [owner, opponent], state, 'goblinCharbelcher', {
      targetSeatId: 2,
    })
    expect(opponent.lifeTotal).toBe(16)
    expect(owner.mainDeck).toHaveLength(4)
  })

  it('deals single Charbelcher damage when the revealed land is not a Mountain', () => {
    const owner = seat(1, { mainDeck: [
      { id: 'forest', name: 'Forest', type_line: 'Basic Land — Forest' },
      { id: 'second', name: 'Second', type_line: 'Instant' },
      { id: 'first', name: 'First', type_line: 'Sorcery' },
    ] })
    const opponent = seat(2)
    const state = turn()
    runAction('Goblin Charbelcher', [owner, opponent], state, 'goblinCharbelcher', { targetSeatId: 2 })
    expect(opponent.lifeTotal).toBe(18)
    // Every card was revealed and went to the bottom in order, so the library
    // order is unchanged.
    expect(owner.mainDeck.map((card: { id: string }) => card.id)).toEqual(['forest', 'second', 'first'])
  })

  it('casts an Illusionary Mask creature face down, then turns it face up when it deals damage', () => {
    const owner = seat(1, { handCards: [{
      id: 'mask-creature', name: 'Mask Creature', type_line: 'Creature — Human',
      mana_cost: '{1}{G}', cmc: 2, power: '3', toughness: '3',
      colors: ['G'], keywords: [], ownerSeatId: 1,
    }] })
    const state = turn()
    const mask = permanent(cards.get('Illusionary Mask')!, 1)
    owner.battlefieldCards.push(mask)
    const activated = activateLandAbility([owner], state, 1, mask.id, 0,
      'mask-creature', 2)
    expect(activated.ok, activated.error).toBe(true)
    expect(resolveTopOfStack([owner], state).ok).toBe(true)
    expect(state.stack.at(-1)?.illusionaryMaskCast).toBe(true)
    expect(resolveTopOfStack([owner], state).ok).toBe(true)
    const faceDown = owner.battlefieldCards.find((card) => card.id === 'mask-creature')!
    expect(faceDown.isIllusionaryMaskFaceDown).toBe(true)
    const faceDownCharacteristics = deriveCardCharacteristics(faceDown, [], [owner], state)
    expect(faceDownCharacteristics.typeLine).toBe('Creature')
    expect(faceDownCharacteristics.power).toBe(2)
    expect(faceDownCharacteristics.toughness).toBe(2)
    expect(faceDownCharacteristics.colors).toEqual([])
    dealDamage([owner], state, faceDown, 1, 1)
    expect(faceDown.isIllusionaryMaskFaceDown).toBeUndefined()
    expect(faceDown.isMorphedFaceDown).toBeUndefined()
  })

  it('transfers Jinxed Choker, adds charge, damages its controller, and moves charge counters by activation', () => {
    const owner = seat(1)
    const opponent = seat(2)
    const state = turn()
    const sourceCard = permanent(cards.get('Jinxed Choker')!, 1)
    owner.battlefieldCards.push(sourceCard)
    const event = { type: 'end-step-begins', seatId: 1 }
    const triggers = getBattlefieldTriggeredAbilities([owner, opponent], [event], state)
    expect(queueTriggeredAbilities([owner, opponent], state, [event], triggers)).toBe(1)
    expect(triggerTargetView(state)?.targetKind).toBe('player')
    expect(resolvePendingKeywordChoice([owner, opponent], state, 1, { value: '2' }).ok).toBe(true)
    expect(resolveTopOfStack([owner, opponent], state).ok).toBe(true)
    expect(owner.battlefieldCards).toHaveLength(0)
    expect(opponent.battlefieldCards).toContain(sourceCard)
    dealDamage([owner, opponent], state, sourceCard,
      { kind: 'sourceCounterCount', counterType: 'charge' }, 2, undefined,
      { controllerSeatId: 2 })
    expect(opponent.lifeTotal).toBe(19)
    addCounterInstruction([owner, opponent], state, sourceCard, 'charge', 2)
    state.prioritySeatId = 2
    const activation = activateLandAbility(
      [owner, opponent], state, 2, sourceCard.id, 1,
    )
    expect(activation.ok, activation.error).toBe(true)
    expect(getCounterAmount(sourceCard, 'charge')).toBe(1)
  })

  it('adds two damage to red instant and sorcery damage from Pyromancer’s Gauntlet', () => {
    const owner = seat(1)
    const opponent = seat(2)
    const state = turn()
    owner.battlefieldCards.push(permanent(cards.get("Pyromancer's Gauntlet")!, 1))
    const redSpell = { id: 'red-spell', name: 'Red Spell', type_line: 'Instant',
      colors: ['R'], mana_cost: '{R}', ownerSeatId: 1 }
    state.stack.push({ id: 'spell-object', kind: 'spell', sourceCardId: redSpell.id,
      controllerSeatId: 1, cardSnapshot: redSpell })
    refreshBattlefieldRuleEffects([owner, opponent], state)
    dealDamage([owner, opponent], state, redSpell, 3, 2)
    expect(opponent.lifeTotal).toBe(15)
  })

  it('adds nothing from Pyromancer’s Gauntlet to other damage', () => {
    // Only red instant or sorcery spells and red planeswalkers you control.
    const owner = seat(1)
    const opponent = seat(2)
    const state = turn()
    owner.battlefieldCards.push(permanent(cards.get("Pyromancer's Gauntlet")!, 1))
    const greenSpell = { id: 'green-spell', name: 'Green Spell', type_line: 'Instant',
      colors: ['G'], mana_cost: '{G}', ownerSeatId: 1 }
    const redCreature = { id: 'red-creature', name: 'Red Creature', type_line: 'Creature — Goblin',
      colors: ['R'], mana_cost: '{R}', power: '1', toughness: '1', ownerSeatId: 1 }
    owner.battlefieldCards.push(redCreature)
    state.stack.push({ id: 'green-object', kind: 'spell', sourceCardId: greenSpell.id,
      controllerSeatId: 1, cardSnapshot: greenSpell })
    refreshBattlefieldRuleEffects([owner, opponent], state)
    dealDamage([owner, opponent], state, greenSpell, 3, 2)
    expect(opponent.lifeTotal).toBe(17)
    dealDamage([owner, opponent], state, redCreature, 1, 2)
    expect(opponent.lifeTotal).toBe(16)
  })

  it('resolves Rage Extractor, Sentinel Tower, and Sphinx-Bone Wand damage and counter scaling', () => {
    const owner = seat(1)
    const opponent = seat(2)
    const state = turn()
    const rage = permanent(cards.get('Rage Extractor')!, 1)
    const tower = permanent(cards.get('Sentinel Tower')!, 1)
    const wand = permanent(cards.get('Sphinx-Bone Wand')!, 1)
    owner.battlefieldCards.push(rage, tower, wand)
    dealDamage([owner, opponent], state, rage, 4, 2)
    dealDamage([owner, opponent], state, tower, 3, 2)
    owner.battlefieldCards = owner.battlefieldCards.filter((card) => card !== rage && card !== tower)
    const event = { type: 'spell-cast', seatId: 1, cardId: 'wand-trigger-spell',
      typeLine: 'Instant', manaValue: 1 }
    const triggers = getBattlefieldTriggeredAbilities([owner, opponent], [event], state)
    expect(queueTriggeredAbilities([owner, opponent], state, [event], triggers)).toBe(1)
    expect(state.pendingKeywordChoice?.decision?.type).toBe('chooseOption')
    expect(resolvePendingKeywordChoice([owner, opponent], state, 1, { value: '2' }).ok).toBe(true)
    const wandResolution = resolveTopOfStack([owner, opponent], state)
    expect(wandResolution.ok, wandResolution.error).toBe(true)
    expect(opponent.lifeTotal).toBe(12)
    expect(wand.chargeCounters).toBe(1)
  })

  it('lets the Sphinx-Bone Wand controller decline its optional cast trigger', () => {
    const owner = seat(1)
    const opponent = seat(2)
    const state = turn()
    const wand = permanent(cards.get('Sphinx-Bone Wand')!, 1)
    owner.battlefieldCards.push(wand)
    const event = {
      type: 'spell-cast', seatId: 1, cardId: 'instant-spell',
      typeLine: 'Instant', manaValue: 1,
    }
    const triggers = getBattlefieldTriggeredAbilities([owner, opponent], [event], state)
    expect(triggers).toHaveLength(1)
    expect(queueTriggeredAbilities([owner, opponent], state, [event], triggers)).toBe(1)
    expect(state.pendingKeywordChoice?.decision?.type).toBe('chooseOption')
    expect(triggerTargetView(state)?.optionalSelection).toBe(true)
    expect(resolvePendingKeywordChoice(
      [owner, opponent], state, 1, { value: 'decline' },
    ).ok).toBe(true)
    expect(getCounterAmount(wand, 'charge')).toBe(0)
    expect(opponent.lifeTotal).toBe(20)
  })

  it('tracks opponent damage, spends Talon counters for X, and fires Torture Chamber with its removed counters', () => {
    const owner = seat(1)
    const opponent = seat(2)
    const state = turn()
    const talon = permanent(cards.get('Talon of Pain')!, 1)
    const chamber = permanent(cards.get('Torture Chamber')!, 1, { painCounters: 3 })
    const creature: any = { id: 'target-creature', name: 'Target', type_line: 'Creature',
      power: '2', toughness: '7', ownerSeatId: 2 }
    owner.battlefieldCards.push(talon, chamber)
    opponent.battlefieldCards.push(creature)
    addCounterInstruction([owner, opponent], state, talon, 'charge')
    expect(talon.chargeCounters).toBe(1)
    dealDamage([owner, opponent], state, talon, 'eventXValue', undefined, creature.id,
      { xValue: 1 })
    dealDamage([owner, opponent], state, chamber, 3, undefined, creature.id)
    expect(creature.damageMarked).toBe(4)

    const chamberDamage = getCardRuleDefinition(chamber)!.triggeredAbilities![1].instructions![0]
    expect(chamberDamage).toEqual(legacy({ type: 'dealDamage', targetSeatId: 'controller',
      amount: { kind: 'sourceCounterCount', counterType: 'pain' } }))
    dealDamage([owner, opponent], state, chamber, chamberDamage.amount, 1)
    expect(owner.lifeTotal).toBe(17)
  })

  it('taps a creature to fire Unerring Sling at a flying attacker and damages an opponent with Warmaker Gunship', () => {
    const owner = seat(1)
    const opponent = seat(2)
    const state = turn()
    const flyer = { id: 'flying-attacker', name: 'Flyer', type_line: 'Creature',
      keywords: ['Flying'], power: '2', toughness: '6', ownerSeatId: 2 }
    const tappedPowerSource = { id: 'power-source', name: 'Power Source',
      type_line: 'Creature', power: '4', toughness: '4', ownerSeatId: 1 }
    const sling = permanent(cards.get('Unerring Sling')!, 1)
    const ship = permanent(cards.get('Warmaker Gunship')!, 1)
    const artifact = { id: 'artifact-helper', name: 'Helper', type_line: 'Artifact' }
    owner.battlefieldCards.push(sling, ship, artifact, tappedPowerSource)
    opponent.battlefieldCards.push(flyer)
    state.attackers = [{ cardId: flyer.id, defenderSeatId: 1 }]
    const slingActivation = activateLandAbility([owner, opponent], state, 1, sling.id, 0,
      flyer.id, undefined, undefined, undefined, undefined, undefined, undefined,
      undefined, [tappedPowerSource.id])
    expect(slingActivation.ok, slingActivation.error).toBe(true)
    const slingResolution = resolveTopOfStack([owner, opponent], state)
    expect(slingResolution.ok, slingResolution.error).toBe(true)
    const program = { ...getCardRuleDefinition(ship)!.triggeredAbilities![0].instructions![0],
      targetCardId: flyer.id }
    state.stack = [{ id: 'warmaker-trigger', kind: 'triggeredAbility', controllerSeatId: 1,
      sourceCardId: ship.id, cardSnapshot: ship, label: 'Warmaker Gunship',
      targets: [{ cardId: flyer.id }], instructions: [program] }]
    const warmakerResult = resolveTopOfStack([owner, opponent], state)
    expect(warmakerResult.ok, JSON.stringify(warmakerResult)).toBe(true)
    expect(opponent.graveyardCards.some((card) => card.id === flyer.id)).toBe(true)
  })

  it('exposes Warmaker Gunship as a station Spacecraft with its threshold-granted flying', () => {
    const owner = seat(1)
    const ship = permanent(cards.get('Warmaker Gunship')!, 1)
    const stationer = permanent({ id: 'stationer', name: 'Stationer',
      type_line: 'Creature', power: '6', toughness: '6' }, 1)
    owner.battlefieldCards.push(ship, stationer)
    const state = turn()
    const activation = activateKeywordAbility([owner], state, 1, ship.id,
      'station', stationer.id)
    expect(activation.ok, activation.error).toBe(true)
    expect(stationer.rotation).toBe(90)
    expect(resolveTopOfStack([owner], state).ok).toBe(true)
    expect(ship.chargeCounters).toBe(6)
    const characteristics = deriveCardCharacteristics(ship, [], [owner], turn())
    expect(characteristics.typeLine).toContain('Artifact Creature')
    expect(characteristics.keywords).toContain('Flying')
  })
})
