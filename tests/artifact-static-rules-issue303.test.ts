import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { initCatalogSqlJs as initSqlJs } from './support/catalog-sql-compat'
import { beforeAll, describe, expect, it } from 'vitest'
import { legacy } from './support/compiled'
import { getBattlefieldContinuousEffects, getBattlefieldTriggeredAbilities, getCardSpellDefinition, hasNoMaximumHandSize } from '../server/card-rules.mjs'
import { ruleDefinitionWithStatics as getCardRuleDefinition } from './support/rule-view'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { advanceCombatStep, beginTurn } from '../server/combat-rules.mjs'
import { castSpell } from '../server/rules-engine.mjs'
import {
  resolvePendingKeywordChoice,
  resolveTopOfStack,
} from '../server/rules-resolution.mjs'
import { cycleCard } from '../server/rules-stack.mjs'
import { getManaPayment, playBasicLand, spendManaPayment } from '../server/rules-mana.mjs'
import { moveResolvedCreatureToBattlefield } from '../server/rules-instructions.mjs'
import { destroyPermanentForRules, performStateBasedActions } from '../server/rules-state.mjs'

const issueCardNames = [
  "Avacyn's Memorial",
  'Defense Grid',
  'Eon Hub',
  'Fist of Suns',
  'Masterwork of Ingenuity',
  'Mirror Gallery',
  'Orb of Dreams',
  'Spellbook',
  'Sphere of Resistance',
  'Stabilizer',
  'Sunglasses of Urza',
  'Thran Lens',
  'Winter Moon',
]

type Card = Record<string, any>
type Seat = Record<string, any>
type State = Record<string, any>

const cardsByName = new Map<string, Card[]>()

async function loadCommanderLegalCards(): Promise<void> {
  const SQL = await initSqlJs()
  const database = new SQL.Database()
  const escapedNames = [...issueCardNames, 'Plains']
    .map((name) => `'${name.replaceAll("'", "''")}'`)
    .join(', ')
  try {
    const rows = database.exec(`
      SELECT id, name, type_line, cmc, mana_cost, colors, keywords, keyword_values,
        keyword_costs, oracle_text, produced_mana, card_faces, legalities
      FROM cards
      WHERE name IN (${escapedNames})
    `)[0]?.values ?? []
    for (const row of rows) {
      const [
        id, name, typeLine, cmc, manaCost, colors, keywords, keywordValues,
        keywordCosts, oracleText, producedMana, faceData, legalities,
      ] = row as Array<string | number | null>
      if (JSON.parse(String(legalities ?? '{}')).commander !== 'legal') continue
      const cardName = String(name)
      const cardFaces = JSON.parse(String(faceData ?? '[]'))
      const card = {
        id: String(id),
        name: cardName,
        type_line: String(typeLine ?? ''),
        cmc: Number(cmc ?? 0),
        mana_cost: String(manaCost ?? ''),
        colors: JSON.parse(String(colors ?? '[]')),
        keywords: JSON.parse(String(keywords ?? '[]')),
        keywordValues: JSON.parse(String(keywordValues ?? '{}')),
        keywordCosts: JSON.parse(String(keywordCosts ?? '{}')),
        oracle_text: String(oracleText ?? cardFaces.map((face: Card) =>
          face.oracle_text ?? '').join(' // ')),
        produced_mana: JSON.parse(String(producedMana ?? '[]')),
        card_faces: cardFaces,
      }
      cardsByName.set(cardName, [...(cardsByName.get(cardName) ?? []), card])
    }
  } finally {
    database.close()
  }
}

beforeAll(loadCommanderLegalCards)

function cardFromProfile(name: string, id: string, ownerSeatId = 1): Card {
  const profile = cardsByName.get(name)?.[0]
  if (!profile) throw new Error(`Missing Commander-legal local profile for ${name}`)
  return {
    ...structuredClone(profile),
    id,
    ownerSeatId,
    rotation: 0,
  }
}

function createCard(name: string, typeLine: string, id: string, overrides: Card = {}): Card {
  return {
    id,
    name,
    type_line: typeLine,
    ownerSeatId: 1,
    mana_cost: '',
    cmc: 0,
    colors: [],
    keywords: [],
    keywordValues: {},
    keywordCosts: {},
    card_faces: [],
    rotation: 0,
    ...overrides,
  }
}

function createSeat(id: number): Seat {
  return {
    id,
    resumeToken: `seat-${id}`,
    isEliminated: false,
    lifeTotal: 40,
    handCards: [],
    battlefieldCards: [],
    graveyardCards: [],
    exileCards: [],
    mainDeck: Array.from({ length: 5 }, (_, index) => ({
      id: `library-${id}-${index}`,
      name: `Library card ${index}`,
      type_line: 'Sorcery',
      cmc: 1,
    })),
    manaCounters: { white: 20, blue: 20, black: 20, red: 20, green: 20, colorless: 20 },
    snowManaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    restrictedManaCounters: {},
  }
}

function createState(overrides: State = {}): State {
  return {
    turnNumber: 1,
    activeSeatId: 1,
    rulesEnabled: true,
    step: 'precombatMain',
    prioritySeatId: 1,
    passedPrioritySeatIds: [],
    stack: [],
    continuousEffects: [],
    replacementEffects: [],
    ...overrides,
  }
}

describe('artifact static rules (issue #303)', () => {
  it('profiles all Commander-legal printings in the issue cohort', () => {
    expect([...cardsByName.keys()].sort()).toEqual([...issueCardNames, 'Plains'].sort())
    for (const cardName of issueCardNames) {
      const printings = cardsByName.get(cardName)
      expect(printings?.length, cardName).toBeGreaterThan(0)
      for (const card of printings ?? []) {
        const definition = getCardRuleDefinition(card)
        if (cardName === 'Spellbook') {
          expect(definition?.noMaximumHandSize).toBe(true)
        } else if (cardName === "Avacyn's Memorial") {
          expect(definition?.continuousEffects).toContainEqual(expect.objectContaining({
            targetSelector: 'otherLegendaryPermanentsYouControl',
            operation: { type: 'addKeyword', keyword: 'Indestructible' },
          }))
        } else if (cardName === 'Defense Grid') {
          expect(definition?.spellCostIncreases).toContainEqual({
            spellType: 'any', generic: 3, scope: 'notActivePlayerTurn',
          })
        } else if (cardName === 'Eon Hub') {
          expect(definition?.skipsUpkeepStepsForAllPlayers).toBe(true)
        } else if (cardName === 'Fist of Suns') {
          expect(definition?.allowsAlternativeCostOfWubrg).toBe(true)
        } else if (cardName === 'Masterwork of Ingenuity') {
          expect(getCardSpellDefinition(card)?.instructions).toContainEqual(expect.objectContaining({
            type: 'effectProgram', entersAsCopyChoice: true,
            program: expect.arrayContaining([expect.objectContaining({ from: { typeLineHas: 'Equipment' } })]),
          }))
        } else if (cardName === 'Mirror Gallery') {
          expect(definition?.ignoresLegendRuleForAllPlayers).toBe(true)
        } else if (cardName === 'Orb of Dreams') {
          expect(definition?.permanentsEnterTapped).toBe(true)
        } else if (cardName === 'Sphere of Resistance') {
          expect(definition?.spellCostIncreases).toContainEqual({
            spellType: 'any', generic: 1, scope: 'all',
          })
        } else if (cardName === 'Stabilizer') {
          expect(definition?.prohibitsCycling).toBe(true)
        } else if (cardName === 'Sunglasses of Urza') {
          expect(definition?.allowsWhiteManaAsRedForController).toBe(true)
        } else if (cardName === 'Thran Lens') {
          expect(definition?.continuousEffects).toContainEqual(expect.objectContaining({
            targetSelector: 'allPermanents',
            layer: 'color',
            operation: { type: 'setColors', colors: [] },
          }))
        } else if (cardName === 'Winter Moon') {
          expect(getCardSpellDefinition(card)?.untapRestriction).toEqual({
            type: 'nonbasicLand',
            maximum: 1,
          })
        }
      }
    }
  })

  it('grants indestructible only to other legendary permanents you control and makes permanents colorless', () => {
    const seats = [createSeat(1), createSeat(2)]
    const memorial = cardFromProfile("Avacyn's Memorial", 'memorial')
    const lens = cardFromProfile('Thran Lens', 'lens')
    const controlledLegend = createCard('Legendary Equipment', 'Legendary Artifact — Equipment', 'controlled')
    const opposingLegend = createCard(
      'Opposing Legend',
      'Legendary Creature — Human',
      'opposing',
      { ownerSeatId: 2, colors: ['R'] },
    )
    seats[0].battlefieldCards.push(memorial, controlledLegend, lens)
    seats[1].battlefieldCards.push(opposingLegend)

    const effects = getBattlefieldContinuousEffects(seats)
    expect(deriveCardCharacteristics(controlledLegend, effects, seats, createState()).keywords)
      .toContain('Indestructible')
    expect(deriveCardCharacteristics(opposingLegend, effects, seats, createState()).keywords)
      .not.toContain('Indestructible')
    expect(deriveCardCharacteristics(opposingLegend, effects, seats, createState()).colors).toEqual([])
  })

  it('removes the legend rule globally and gives its controller no maximum hand size', () => {
    const first = createSeat(1)
    const second = createSeat(2)
    const duplicateOne = createCard('Legendary Relic', 'Legendary Artifact', 'legend-one')
    const duplicateTwo = createCard('Legendary Relic', 'Legendary Artifact', 'legend-two')
    first.battlefieldCards.push(duplicateOne, duplicateTwo)
    const firstState = createState()
    performStateBasedActions([first, second], firstState)
    expect(firstState.pendingKeywordChoice?.decision?.type).toBe('chooseObjects')

    const gallery = cardFromProfile('Mirror Gallery', 'gallery', 2)
    second.battlefieldCards.push(gallery)
    const galleryState = createState()
    performStateBasedActions([first, second], galleryState)
    expect(galleryState.pendingKeywordChoice).toBeUndefined()

    first.battlefieldCards.push(cardFromProfile('Spellbook', 'spellbook'))
    expect(hasNoMaximumHandSize([first, second], first.id)).toBe(true)
  })

  it('applies Defense Grid and Sphere of Resistance costs with their correct turn scopes', () => {
    const caster = createSeat(1)
    const activePlayer = createSeat(2)
    caster.battlefieldCards.push(
      cardFromProfile('Defense Grid', 'defense-grid'),
      cardFromProfile('Sphere of Resistance', 'sphere'),
    )
    const instant = createCard('Test Instant', 'Instant', 'instant', { mana_cost: '{0}' })
    caster.handCards.push(instant)
    caster.manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 3 }
    const opponentTurn = createState({
      activeSeatId: activePlayer.id,
      prioritySeatId: caster.id,
    })
    const spellDefinition = {
      speed: 'instant',
      manaCost: { generic: 0 },
      instructions: [],
    }
    expect(castSpell(
      [caster, activePlayer], opponentTurn, caster.id, instant.id, spellDefinition,
    ).ok).toBe(false)

    caster.manaCounters.colorless = 4
    const opponentTurnCast = castSpell(
      [caster, activePlayer], opponentTurn, caster.id, instant.id, spellDefinition,
    )
    expect(opponentTurnCast.ok, opponentTurnCast.error).toBe(true)

    const ownTurnCaster = createSeat(1)
    const ownTurn = createState()
    ownTurnCaster.battlefieldCards.push(
      cardFromProfile('Defense Grid', 'own-defense-grid'),
      cardFromProfile('Sphere of Resistance', 'own-sphere'),
    )
    const ownTurnInstant = createCard('Test Instant', 'Instant', 'own-turn-instant', {
      mana_cost: '{0}',
    })
    ownTurnCaster.handCards.push(ownTurnInstant)
    ownTurnCaster.manaCounters = {
      white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 1,
    }
    const ownTurnCast = castSpell(
      [ownTurnCaster], ownTurn, ownTurnCaster.id, ownTurnInstant.id, spellDefinition,
    )
    expect(ownTurnCast.ok, ownTurnCast.error).toBe(true)
  })

  it('casts spells for Fist of Suns’s five-color alternative cost and rejects its absence', () => {
    const seat = createSeat(1)
    seat.battlefieldCards.push(cardFromProfile('Fist of Suns', 'fist-of-suns'))
    const spell = createCard('Test Artifact', 'Artifact', 'fist-spell', { mana_cost: '{1}' })
    seat.handCards.push(spell)
    seat.manaCounters = { white: 1, blue: 1, black: 1, red: 1, green: 1, colorless: 0 }
    const definition = {
      speed: 'sorcery',
      permanentType: 'artifact',
      manaCost: { generic: 1 },
      instructions: [],
    }
    const cast = castSpell(
      [seat],
      createState(),
      seat.id,
      spell.id,
      definition,
      {},
      [],
      { fistOfSunsAlternativeCost: true },
    )
    expect(cast.ok, cast.error).toBe(true)
    expect(seat.manaCounters).toEqual({
      white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0,
    })

    const noFistSeat = createSeat(1)
    noFistSeat.handCards.push({ ...spell, id: 'without-fist' })
    const rejected = castSpell(
      [noFistSeat],
      createState(),
      noFistSeat.id,
      'without-fist',
      definition,
      {},
      [],
      { fistOfSunsAlternativeCost: true },
    )
    expect(rejected).toMatchObject({ ok: false, error: expect.stringContaining('Fist of Suns') })
  })

  it('lets its controller spend white mana as red mana with Sunglasses of Urza', () => {
    const seat = createSeat(1)
    seat.battlefieldCards.push(cardFromProfile('Sunglasses of Urza', 'sunglasses'))
    seat.manaCounters = {
      white: 1, blue: 0, black: 0, red: 0, green: 0, colorless: 0,
    }
    const payment = getManaPayment(seat, { red: 1 })
    expect(payment).toMatchObject({ white: 1, red: 0 })
    spendManaPayment(seat, payment!)
    expect(seat.manaCounters.white).toBe(0)

    const opponent = createSeat(2)
    opponent.manaCounters = {
      white: 1, blue: 0, black: 0, red: 0, green: 0, colorless: 0,
    }
    expect(getManaPayment(opponent, { red: 1 })).toBeNull()
  })

  it('has Orb of Dreams tap spells, land plays, and other permanent entries', () => {
    const first = createSeat(1)
    const second = createSeat(2)
    const orb = cardFromProfile('Orb of Dreams', 'orb', second.id)
    second.battlefieldCards.push(orb)
    const state = createState()
    const artifact = createCard('Test Artifact', 'Artifact', 'entering-artifact')
    const entry = moveResolvedCreatureToBattlefield(
      [first, second],
      {
        id: 'artifact-spell',
        kind: 'spell',
        controllerSeatId: first.id,
        ownerSeatId: first.id,
        permanentType: 'artifact',
        cardSnapshot: artifact,
      },
      state,
      [],
    )
    expect(entry.ok, entry.error).toBe(true)
    expect(entry.card.rotation).toBe(90)

    const plains = cardFromProfile('Plains', 'plains', first.id)
    first.handCards.push(plains)
    const landPlay = playBasicLand([first, second], state, first.id, plains.id)
    expect(landPlay).toMatchObject({ ok: true, entersTapped: true })
    expect(first.battlefieldCards.find((card: Card) => card.id === plains.id)?.rotation).toBe(90)

    const token = createCard('Soldier Token', 'Creature — Soldier', 'soldier-token', {
      isToken: true,
      ownerSeatId: first.id,
    })
    first.battlefieldCards.push(token)
    const event = { type: 'permanent-entered', cardId: token.id, seatId: first.id }
    getBattlefieldTriggeredAbilities([first, second], [event], state)
    expect(token.rotation).toBe(90)
    expect(event).toMatchObject({ enteredTapped: true })
  })

  it('skips upkeep steps while Eon Hub is on the battlefield', () => {
    const active = createSeat(1)
    const opponent = createSeat(2)
    opponent.battlefieldCards.push(cardFromProfile('Eon Hub', 'eon-hub', opponent.id))
    const turn = beginTurn([active, opponent], createState(), active.id)
    const result = advanceCombatStep([active, opponent], turn, getBattlefieldTriggeredAbilities)
    expect(result.ok, result.error).toBe(true)
    expect(result.turnState?.step).toBe('draw')
  })

  it('limits each player to untapping one nonbasic land with Winter Moon', () => {
    const active = createSeat(1)
    const opponent = createSeat(2)
    opponent.battlefieldCards.push(cardFromProfile('Winter Moon', 'winter-moon', opponent.id))
    const firstNonbasic = createCard('Nonbasic One', 'Land — Island', 'nonbasic-one', {
      rotation: 90,
    })
    const secondNonbasic = createCard('Nonbasic Two', 'Land — Forest', 'nonbasic-two', {
      rotation: 90,
    })
    const basic = createCard('Basic Plains', 'Basic Land — Plains', 'basic-plains', {
      rotation: 90,
    })
    active.battlefieldCards.push(firstNonbasic, secondNonbasic, basic)
    const untap = beginTurn([active, opponent], createState(), active.id)
    expect(untap.optionalUntapCardIds).toEqual(expect.arrayContaining([
      firstNonbasic.id,
      secondNonbasic.id,
    ]))
    expect(untap.optionalUntapCardIds).not.toContain(basic.id)
    expect(advanceCombatStep([active, opponent], untap).error)
      .toMatch(/no more than 1 nonbasic land/)
    expect(advanceCombatStep(
      [active, opponent],
      untap,
      [],
      [secondNonbasic.id],
    ).ok).toBe(true)
  })

  it('prevents all players from cycling while Stabilizer is on the battlefield', () => {
    const first = createSeat(1)
    const second = createSeat(2)
    second.battlefieldCards.push(cardFromProfile('Stabilizer', 'stabilizer', second.id))
    const cyclingCard = createCard('Cycling Card', 'Instant', 'cycling-card', {
      keywords: ['Cycling'],
      keywordValues: { Cycling: 1 },
      keywordCosts: { Cycling: { generic: 1 } },
    })
    first.handCards.push(cyclingCard)
    const result = cycleCard([first, second], createState(), first.id, cyclingCard.id)
    expect(result).toMatchObject({
      ok: false,
      error: expect.stringContaining('Stabilizer'),
    })
  })

  it('restricts Masterwork of Ingenuity to Equipment and copies the selected permanent', () => {
    const seat = createSeat(1)
    const state = createState()
    const masterwork = cardFromProfile('Masterwork of Ingenuity', 'masterwork')
    const equipment = createCard('Test Equipment', 'Artifact — Equipment', 'equipment')
    const nonEquipment = createCard('Test Treasure', 'Artifact — Treasure', 'treasure')
    seat.handCards.push(masterwork)
    seat.battlefieldCards.push(equipment, nonEquipment)

    const cast = castSpell(
      [seat], state, seat.id, masterwork.id, getCardSpellDefinition(masterwork),
    )
    expect(cast.ok, cast.error).toBe(true)
    expect(resolveTopOfStack([seat], state)).toMatchObject({ ok: true })
    expect(state.pendingKeywordChoice.decision.options.map((candidate: Card) => candidate.id))
      .toEqual([equipment.id])
    expect(resolvePendingKeywordChoice(
      [seat], state, seat.id, { value: equipment.id },
    ).ok).toBe(true)
    expect(state.stack).toHaveLength(0)
    expect(seat.battlefieldCards.find((card: Card) => card.id === masterwork.id))
      .toMatchObject({ name: equipment.name, type_line: equipment.type_line })
    expect(destroyPermanentForRules([seat], state, masterwork.id)).not.toBeNull()
    expect(seat.graveyardCards.find((card: Card) => card.id === masterwork.id)?.name)
      .toBe('Masterwork of Ingenuity')
  })
})
