import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { initCatalogSqlJs as initSqlJs } from './support/catalog-sql-compat'
import { beforeAll, describe, expect, it } from 'vitest'
import { legacy, animated, compiled } from './support/compiled'
import {
  getCardActivatedAbilityDefinition,
  getBattlefieldContinuousEffects,
  getCardRuleDefinition,
} from '../server/card-rules.mjs'
import {
  activateLandAbility,
  deriveCardCharacteristics,
  resolvePendingKeywordChoice,
  resolveTopOfStack,
} from '../server/rules-engine.mjs'
import { isValidRuleInstruction } from '../server/rules-instructions.mjs'

const cardNames = [
  "Alchor's Tomb",
  "Arcum's Weathervane",
  'Chimeric Idol',
  'Chimeric Staff',
  'Distorting Lens',
  'Gruul War Plow',
  'Liquimetal Coating',
  'Lithoform Engine',
  'Mirage Mirror',
  'Mizzium Transreliquat',
  'Mystic Compass',
  'Stuffed Bear',
]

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
}

async function loadCards(): Promise<Map<string, TestCard>> {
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
        keywordCosts, oracleText, producedMana, cardFaces, legalities] = row as string[]
      if (JSON.parse(legalities || '{}').commander !== 'legal' || cards.has(name)) continue
      cards.set(name, {
        id,
        name,
        type_line: typeLine,
        cmc: Number(cmc),
        mana_cost: manaCost,
        colors: JSON.parse(colors || '[]'),
        keywords: JSON.parse(keywords || '[]'),
        keywordValues: JSON.parse(keywordValues || '{}'),
        keywordCosts: JSON.parse(keywordCosts || '{}'),
        oracle_text: oracleText,
        produced_mana: JSON.parse(producedMana || '[]'),
        card_faces: JSON.parse(cardFaces || '[]'),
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

function createSeat(id = 1): any {
  return {
    id,
    resumeToken: `seat-${id}`,
    lifeTotal: 40,
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 20 },
    mainDeck: [],
    handCards: [],
    battlefieldCards: [] as TestCard[],
    graveyardCards: [],
    exileCards: [],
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

function permanent(id: string, name: string, typeLine: string, extra = {}): any {
  return {
    id,
    name,
    type_line: typeLine,
    mana_cost: '',
    cmc: 0,
    colors: [],
    keywords: [],
    keywordValues: {},
    keywordCosts: {},
    oracle_text: '',
    tokens: [],
    ownerSeatId: 1,
    rotation: 0,
    ...extra,
  }
}

function activate(
  seats: ReturnType<typeof createSeat>[],
  turnState: ReturnType<typeof createTurnState>,
  source: TestCard,
  abilityIndex: number,
  options: {
    targetCardId?: string
    xValue?: number
    additionalPermanentCostCardIds?: string[]
    targetStackObjectId?: string
  } = {},
) {
  return activateLandAbility(
    seats,
    turnState,
    1,
    source.id,
    abilityIndex,
    options.targetCardId,
    options.xValue,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    options.additionalPermanentCostCardIds,
    undefined,
    options.targetStackObjectId,
  )
}

describe('Artifact characteristics and copying issue 280', () => {
  let cards: Map<string, TestCard>

  beforeAll(async () => {
    cards = await loadCards()
  })

  it('loads structured, valid activated abilities for all twelve assigned cards', () => {
    expect([...cards.keys()].sort()).toEqual([...cardNames].sort())
    const expectedAbilityCounts: Record<string, number> = {
      "Alchor's Tomb": 1,
      "Arcum's Weathervane": 2,
      'Chimeric Idol': 1,
      'Chimeric Staff': 1,
      'Distorting Lens': 1,
      'Gruul War Plow': 1,
      'Liquimetal Coating': 1,
      'Lithoform Engine': 3,
      'Mirage Mirror': 1,
      'Mizzium Transreliquat': 2,
      'Mystic Compass': 1,
      'Stuffed Bear': 1,
    }
    for (const name of cardNames) {
      const card = cards.get(name)
      const abilities = getCardActivatedAbilityDefinition(card)?.activatedAbilities ?? []
      expect(abilities, name).toHaveLength(expectedAbilityCounts[name])
      for (const ability of abilities) {
        for (const instruction of ability.instructions ?? []) {
          expect(isValidRuleInstruction(instruction), `${name}: ${instruction.type}`).toBe(true)
        }
      }
    }
    expect(getCardRuleDefinition(cards.get('Gruul War Plow')))
      .toMatchObject({ grantedKeywordsToControlledCreatures: ['Trample'] })
  })

  it('lets Alchor’s Tomb choose a color that lasts while Tomb remains on the battlefield', () => {
    const seats = [createSeat()]
    const state = createTurnState()
    const tomb = instance(cards, "Alchor's Tomb", 'tomb')
    const target = permanent('target', 'Target Creature', 'Creature — Bear', {
      power: '2',
      toughness: '2',
      colors: ['R'],
    })
    seats[0].battlefieldCards.push(tomb, target)

    expect(activate(seats, state, tomb, 0, { targetCardId: target.id }).ok).toBe(true)
    expect(resolveTopOfStack(seats, state)).toMatchObject({ ok: true, pendingKeywordChoice: true })
    expect(state.pendingKeywordChoice).toMatchObject({ kind: 'effect-decision', decision: { type: 'chooseOption' } })
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: 'blue' }).ok).toBe(true)
    expect(state.stack).toHaveLength(0)
    expect(deriveCardCharacteristics(target, state.continuousEffects, seats, state).colors)
      .toEqual(['blue'])

    seats[0].battlefieldCards.splice(seats[0].battlefieldCards.indexOf(tomb), 1)
    expect(deriveCardCharacteristics(target, state.continuousEffects, seats, state).colors)
      .toEqual(['R'])
  })

  it('removes Snow from a snow land and adds it to a nonsnow basic land', () => {
    const seats = [createSeat()]
    const state = createTurnState()
    const weathervane = instance(cards, "Arcum's Weathervane", 'weathervane')
    const snowLand = permanent('snow-land', 'Snow-Covered Island', 'Snow Basic Land — Island')
    const basicLand = permanent('basic-land', 'Forest', 'Basic Land — Forest')
    seats[0].battlefieldCards.push(weathervane, snowLand, basicLand)

    expect(activate(seats, state, weathervane, 0, { targetCardId: snowLand.id }).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(deriveCardCharacteristics(snowLand, state.continuousEffects, seats, state).typeLine)
      .not.toMatch(/\bSnow\b/)

    expect(seats[0].battlefieldCards.map((item) => item.id)).toContain(weathervane.id)
    weathervane.rotation = 0
    seats[0].manaCounters.colorless = 20
    const secondActivation = activate(seats, state, weathervane, 1, { targetCardId: basicLand.id })
    expect(secondActivation, JSON.stringify(secondActivation)).toMatchObject({ ok: true })
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(state.continuousEffects).toHaveLength(2)
    expect(deriveCardCharacteristics(basicLand, state.continuousEffects, seats, state).typeLine)
      .toMatch(/\bSnow\b/)
  })

  it('taps all untapped lands to animate Chimeric Idol and applies X to Chimeric Staff', () => {
    const seats = [createSeat()]
    const state = createTurnState()
    const idol = instance(cards, 'Chimeric Idol', 'idol')
    const staff = instance(cards, 'Chimeric Staff', 'staff')
    const untappedLands = [
      permanent('land-a', 'Forest A', 'Basic Land — Forest'),
      permanent('land-b', 'Island B', 'Basic Land — Island'),
    ]
    const tappedLand = permanent('land-tapped', 'Swamp', 'Basic Land — Swamp', { rotation: 90 })
    seats[0].battlefieldCards.push(idol, staff, ...untappedLands, tappedLand)

    const idolAbility = getCardActivatedAbilityDefinition(idol)?.activatedAbilities ?? []
    expect(idolAbility[0].additionalPermanentCost?.count).toBe('allUntapped')
    expect(activate(seats, state, idol, 0, {
      additionalPermanentCostCardIds: untappedLands.map((land) => land.id),
    }).ok).toBe(true)
    expect(untappedLands.every((land) => land.rotation === 90)).toBe(true)
    expect(tappedLand.rotation).toBe(90)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(deriveCardCharacteristics(idol, state.continuousEffects, seats, state))
      .toMatchObject({ power: 3, toughness: 3 })

    seats[0].manaCounters.colorless = 5
    expect(activate(seats, state, staff, 0, { xValue: 5 }).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(deriveCardCharacteristics(staff, state.continuousEffects, seats, state))
      .toMatchObject({ power: 5, toughness: 5 })
  })

  it('applies target-color, artifact-type, and artifact-copy effects', () => {
    const seats = [createSeat()]
    const state = createTurnState()
    const lens = instance(cards, 'Distorting Lens', 'lens')
    const coating = instance(cards, 'Liquimetal Coating', 'coating')
    const mirror = instance(cards, 'Mirage Mirror', 'mirror')
    const transreliquat = instance(cards, 'Mizzium Transreliquat', 'transreliquat')
    const creature = permanent('creature', 'Red Bear', 'Creature — Bear', {
      power: '2', toughness: '2', colors: ['R'],
    })
    const artifact = permanent('artifact', 'Silver Relic', 'Artifact', {
      cmc: 4, mana_cost: '{4}', colors: [],
    })
    seats[0].battlefieldCards.push(lens, coating, mirror, transreliquat, creature, artifact)

    expect(activate(seats, state, lens, 0, { targetCardId: creature.id }).ok).toBe(true)
    expect(resolveTopOfStack(seats, state)).toMatchObject({ ok: true, pendingKeywordChoice: true })
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: 'green' }).ok).toBe(true)
    expect(state.stack).toHaveLength(0)
    expect(deriveCardCharacteristics(creature, state.continuousEffects, seats, state).colors)
      .toEqual(['green'])

    lens.rotation = 0
    expect(activate(seats, state, coating, 0, { targetCardId: creature.id }).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(deriveCardCharacteristics(creature, state.continuousEffects, seats, state).typeLine)
      .toMatch(/\bArtifact\b/)

    seats[0].manaCounters.colorless = 20
    expect(activate(seats, state, mirror, 0, { targetCardId: artifact.id }).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(mirror.name).toBe(artifact.name)
    expect(mirror.cmc).toBe(artifact.cmc)

    seats[0].manaCounters.colorless = 20
    seats[0].manaCounters.blue = 1
    seats[0].manaCounters.red = 1
    expect(activate(seats, state, transreliquat, 1, { targetCardId: artifact.id }).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(transreliquat.name).toBe(artifact.name)
    expect(getCardActivatedAbilityDefinition(transreliquat)?.activatedAbilities)
      .toContainEqual(expect.objectContaining({ abilityId: 'mizzium-transreliquat-copy' }))
  })

  it('grants Gruul War Plow’s trample and animates the Plow and Stuffed Bear', () => {
    const seats = [createSeat()]
    const state = createTurnState()
    const plow = instance(cards, 'Gruul War Plow', 'plow')
    const bear = instance(cards, 'Stuffed Bear', 'bear')
    const creature = permanent('ally', 'Ally Creature', 'Creature — Bear', {
      power: '2', toughness: '2',
    })
    seats[0].battlefieldCards.push(plow, bear, creature)
    state.continuousEffects = getBattlefieldContinuousEffects(seats)
    expect(getCardActivatedAbilityDefinition(bear)?.activatedAbilities?.[0])
      .toMatchObject({ sacrificeSource: false })
    expect(deriveCardCharacteristics(creature, state.continuousEffects, seats, state).keywords)
      .toContain('Trample')

    seats[0].manaCounters.colorless = 1
    seats[0].manaCounters.red = 1
    seats[0].manaCounters.green = 1
    expect(activate(seats, state, plow, 0).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(deriveCardCharacteristics(plow, state.continuousEffects, seats, state))
      .toMatchObject({ power: 4, toughness: 4 })

    seats[0].manaCounters.colorless = 2
    const bearActivation = activate(seats, state, bear, 0)
    expect(bearActivation, JSON.stringify(bearActivation)).toMatchObject({ ok: true })
    expect(state.stack.at(-1), JSON.stringify(state.stack)).toMatchObject({
      sourceCardId: bear.id,
      instructions: expect.arrayContaining([
        animated(),
        legacy({ type: 'addContinuousEffect' }),
      ]),
    })
    const bearResolution = resolveTopOfStack(seats, state)
    expect(bearResolution, JSON.stringify(bearResolution)).toMatchObject({ ok: true })
    expect(deriveCardCharacteristics(bear, state.continuousEffects, seats, state))
      .toMatchObject({ power: 4, toughness: 4, colors: ['green'] })
  })

  it('copies a controlled permanent spell with Lithoform Engine', () => {
    const seats = [createSeat()]
    const state = createTurnState()
    const engine = instance(cards, 'Lithoform Engine', 'engine')
    const spell = {
      id: 'artifact-spell',
      kind: 'spell' as const,
      permanentType: 'artifact' as const,
      controllerSeatId: 1,
      ownerSeatId: 1,
      sourceCardId: 'artifact-card',
      label: 'Silver Relic',
      targets: [],
      instructions: [],
      cardSnapshot: {
        id: 'artifact-card',
        name: 'Silver Relic',
        type_line: 'Artifact',
        mana_cost: '{2}',
        cmc: 2,
        colors: [],
        keywords: [],
        oracle_text: '',
      },
    }
    state.stack.push(spell)
    seats[0].battlefieldCards.push(engine)
    seats[0].manaCounters.colorless = 4
    const abilityIndex = getCardActivatedAbilityDefinition(engine)?.activatedAbilities
      ?.findIndex((ability) => ability.targetStackFilter === 'permanentSpell') ?? -1

    expect(abilityIndex).toBeGreaterThanOrEqual(0)
    expect(activate(seats, state, engine, abilityIndex, { targetStackObjectId: spell.id }).ok)
      .toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    const copiedSpell = state.stack.find((item) => item.spellCopy === true)
    expect(copiedSpell).toMatchObject({
      kind: 'spell',
      permanentType: 'artifact',
      cardSnapshot: { name: 'Silver Relic', isToken: true },
    })
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].battlefieldCards).toContainEqual(
      expect.objectContaining({ name: 'Silver Relic', isToken: true }),
    )
  })

  it('copies controlled activated abilities and instant or sorcery spells with Lithoform Engine', () => {
    const seats = [createSeat()]
    const state = createTurnState()
    const engine = instance(cards, 'Lithoform Engine', 'engine-targeted-copies')
    const firstCreature = permanent('first-creature', 'First Creature', 'Creature — Bear', {
      power: '4', toughness: '4',
    })
    const secondCreature = permanent('second-creature', 'Second Creature', 'Creature — Bear', {
      power: '4', toughness: '4',
    })
    const ability = {
      id: 'targeted-activated-ability',
      kind: 'activatedAbility' as const,
      controllerSeatId: 1,
      sourceCardId: 'targeted-ability-source',
      label: 'Targeted ability',
      targets: [{ cardId: firstCreature.id, requireCreature: true }],
      instructions: [compiled({ type: 'addCounter', targetCardId: firstCreature.id,
        counterType: '+1/+1', amount: 1 })],
    }
    seats[0].battlefieldCards.push(engine, firstCreature, secondCreature)
    state.stack.push(ability)
    const abilityIndex = getCardActivatedAbilityDefinition(engine)?.activatedAbilities
      ?.findIndex((item) => item.targetStackFilter === 'activatedOrTriggeredAbility') ?? -1

    expect(activate(seats, state, engine, abilityIndex, {
      targetStackObjectId: ability.id,
    }).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(resolveTopOfStack(seats, state)).toMatchObject({ ok: true, waitingForChoice: true })
    expect(state.pendingKeywordChoice?.decision?.type).toBe('chooseOption')
    expect(resolvePendingKeywordChoice(seats, state, 1, {
      value: secondCreature.id,
    }).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(secondCreature.plusOneCounters).toBe(1)

    engine.rotation = 0
    seats[0].manaCounters.colorless = 20
    const spell = {
      id: 'targeted-instant',
      kind: 'spell' as const,
      controllerSeatId: 1,
      ownerSeatId: 1,
      sourceCardId: 'instant-card',
      label: 'Targeted instant',
      targets: [{ cardId: firstCreature.id, requireCreature: true }],
      instructions: [compiled({ type: 'addCounter', targetCardId: firstCreature.id,
        counterType: '+1/+1', amount: 1 })],
      cardSnapshot: {
        id: 'instant-card',
        name: 'Targeted instant',
        type_line: 'Instant',
        mana_cost: '{1}{U}',
        cmc: 2,
        colors: ['U'],
        keywords: [],
        oracle_text: '',
      },
    }
    state.stack.push(spell)
    const spellCopyIndex = getCardActivatedAbilityDefinition(engine)?.activatedAbilities
      ?.findIndex((item) => item.targetStackFilter === 'instantSorcery') ?? -1

    expect(activate(seats, state, engine, spellCopyIndex, {
      targetStackObjectId: spell.id,
    }).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(resolveTopOfStack(seats, state)).toMatchObject({ ok: true, waitingForChoice: true })
    expect(state.pendingKeywordChoice?.decision?.type).toBe('chooseOption')
    expect(resolvePendingKeywordChoice(seats, state, 1, {
      value: secondCreature.id,
    }).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(secondCreature.plusOneCounters).toBe(2)
  })

  it('lets Mystic Compass choose a basic land type for a target land', () => {
    const seats = [createSeat()]
    const state = createTurnState()
    const compass = instance(cards, 'Mystic Compass', 'compass')
    const target = permanent('target-land', 'Target Land', 'Land')
    seats[0].battlefieldCards.push(compass, target)

    expect(activate(seats, state, compass, 0, { targetCardId: target.id }).ok).toBe(true)
    expect(resolveTopOfStack(seats, state)).toMatchObject({ ok: true, pendingKeywordChoice: true })
    expect(state.pendingKeywordChoice).toMatchObject({ kind: 'effect-decision', decision: { type: 'chooseOption' } })
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: 'Island' }).ok).toBe(true)
    expect(state.stack).toHaveLength(0)
    expect(deriveCardCharacteristics(target, state.continuousEffects, seats, state).typeLine)
      .toContain('Island')
  })
})
