import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { initCatalogSqlJs as initSqlJs } from './support/catalog-sql-compat'
import { describe, expect, it } from 'vitest'
import {
  activateLandAbility,
  deriveCardCharacteristics,
  resolvePendingKeywordChoice,
  resolveTopOfStack,
} from '../server/rules-engine.mjs'
import { getCardLandRulesDefinition } from '../server/card-rules.mjs'
import { applyReplacementEffects } from '../server/rules-state.mjs'

const cohortNames = [
  'Blinkmoth Well',
  'Hammerheim',
  'Ice Floe',
  'Oasis',
  "Rogue's Passage",
  'Sandstorm Verge',
  "Sorrow's Path",
  'The Black Gate',
  'Tolaria',
  'Urborg',
]

function createSeat(id: number, lifeTotal = 40): any {
  return {
    id,
    resumeToken: `seat-${id}`,
    lifeTotal,
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    snowManaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    mainDeck: [] as Array<Record<string, unknown>>,
    handCards: [] as Array<Record<string, unknown>>,
    handCount: 0,
    battlefieldCards: [] as Array<Record<string, unknown>>,
    battlefieldCount: 0,
    graveyardCards: [] as Array<Record<string, unknown>>,
    graveyardCount: 0,
    exileCards: [] as Array<Record<string, unknown>>,
    exileCount: 0,
  }
}

function createSeats(lifeTotals = [40, 40, 40]): any {
  return lifeTotals.map((life, index) => createSeat(index + 1, life))
}

function createTurnState(step = 'precombatMain'): any {
  return {
    turnNumber: 1,
    activeSeatId: 1,
    rulesEnabled: true,
    step,
    prioritySeatId: 1,
    passedPrioritySeatIds: [],
    stack: [],
    attackers: [],
    blockers: [],
    continuousEffects: [],
    replacementEffects: [],
  }
}

function createLand(name: string, oracleText: string, producedMana: string[] = []): any {
  const card = {
    id: name.toLocaleLowerCase('en').replaceAll(/[^a-z0-9]+/g, '-'),
    name,
    ownerSeatId: 1,
    type_line: 'Land',
    mana_cost: '',
    cmc: 0,
    colors: [],
    keywords: [],
    keywordValues: {},
    keywordCosts: {},
    produced_mana: producedMana,
    oracle_text: oracleText,
    card_faces: [],
    tokens: [],
    rotation: 0,
  }
  return { ...card, landRulesDefinition: getCardLandRulesDefinition(card) }
}

function createPermanent(
  id: string,
  name: string,
  typeLine: string,
  ownerSeatId: number,
  options: { power?: string; toughness?: string; keywords?: string[]; rotation?: number } = {},
): any {
  return {
    id,
    name,
    ownerSeatId,
    type_line: typeLine,
    cmc: 0,
    mana_cost: '',
    colors: [],
    keywords: options.keywords ?? [],
    keywordValues: {},
    keywordCosts: {},
    produced_mana: [],
    oracle_text: '',
    card_faces: [],
    rotation: options.rotation ?? 0,
    ...(options.power !== undefined ? { power: options.power } : {}),
    ...(options.toughness !== undefined ? { toughness: options.toughness } : {}),
  }
}

describe('tap, combat, evasion, and ability-constraint land cohort', () => {
  it('compiles every Commander-legal Oracle profile in the ten-name cohort', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const escapedNames = cohortNames.map((name) => `'${name.replaceAll("'", "''")}'`).join(', ')
    const result = database.exec(`
      SELECT name, type_line, cmc, mana_cost, colors, keywords, keyword_values,
        keyword_costs, oracle_text, produced_mana, card_faces, legalities
      FROM cards
      WHERE name IN (${escapedNames})
    `)
    const supportedNames = new Set<string>()
    const failures: string[] = []
    let profileCount = 0
    try {
      for (const row of result[0]?.values ?? []) {
        const [
          name, typeLine, cmc, manaCost, colors, keywords, keywordValues,
          keywordCosts, oracleText, producedMana, cardFaces, legalities,
        ] = row as [string, string, number, string, string, string, string, string, string, string, string, string]
        if (JSON.parse(legalities || '{}').commander !== 'legal') continue
        supportedNames.add(name)
        const card = {
          name,
          type_line: typeLine,
          cmc,
          mana_cost: manaCost,
          colors: JSON.parse(colors || '[]'),
          keywords: JSON.parse(keywords || '[]'),
          keywordValues: JSON.parse(keywordValues || '{}'),
          keywordCosts: JSON.parse(keywordCosts || '{}'),
          oracle_text: oracleText,
          produced_mana: JSON.parse(producedMana || '[]'),
          card_faces: JSON.parse(cardFaces || '[]'),
        }
        profileCount += 1
        const definition = getCardLandRulesDefinition(card)
        if (!definition
          || (!definition.activatedAbilities?.length && !definition.triggeredAbility)) {
          failures.push(`${name}: ${oracleText}`)
        }
      }
    } finally {
      database.close()
    }
    expect([...supportedNames].sort()).toEqual([...cohortNames].sort())
    expect(profileCount).toBeGreaterThan(cohortNames.length)
    expect(failures).toEqual([])
  })

  it('taps only a target noncreature artifact with Blinkmoth Well', () => {
    const seats = createSeats()
    const state = createTurnState()
    const well = createLand('Blinkmoth Well', '{T}: Add {C}.\n{2}, {T}: Tap target noncreature artifact.', ['C'])
    const artifact = createPermanent('artifact', 'Artifact', 'Artifact', 2)
    const artifactCreature = createPermanent('artifact-creature', 'Artifact Creature', 'Artifact Creature', 2)
    seats[0].battlefieldCards.push(well)
    seats[1].battlefieldCards.push(artifact, artifactCreature)
    seats[0].manaCounters.colorless = 2

    expect(activateLandAbility(seats, state, 1, well.id, 0, artifact.id).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(artifact.rotation).toBe(90)
    expect(artifactCreature.rotation).toBe(0)
  })

  it('removes all landwalk abilities with Hammerheim', () => {
    const seats = createSeats()
    const state = createTurnState()
    const hammerheim = createLand(
      'Hammerheim',
      '{T}: Add {R}.\n{T}: Target creature loses all landwalk abilities until end of turn.',
      ['R'],
    )
    const target = createPermanent('target', 'Landwalker', 'Creature', 2, {
      keywords: ['Islandwalk', 'Landwalk'],
    })
    seats[0].battlefieldCards.push(hammerheim)
    seats[1].battlefieldCards.push(target)

    expect(activateLandAbility(seats, state, 1, hammerheim.id, 0, target.id).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(deriveCardCharacteristics(target, state.continuousEffects, seats, state).keywords)
      .not.toEqual(expect.arrayContaining(['Islandwalk', 'Landwalk']))
  })

  it('taps an attacking nonflying creature with Ice Floe and tracks its tapped source', () => {
    const seats = createSeats()
    const state = createTurnState()
    const floe = createLand(
      'Ice Floe',
      "You may choose not to untap this land during your untap step.\n{T}: Tap target creature without flying that's attacking you. It doesn't untap during its controller's untap step for as long as this land remains tapped.",
    )
    const attacker = createPermanent('attacker', 'Attacker', 'Creature', 2, {
      power: '2',
      toughness: '2',
      rotation: 90,
    })
    seats[0].battlefieldCards.push(floe)
    seats[1].battlefieldCards.push(attacker)
    state.attackers.push({ cardId: attacker.id, defenderSeatId: 1 })

    expect(floe.landRulesDefinition?.mayChooseNotToUntap).toBe(true)
    expect(activateLandAbility(seats, state, 1, floe.id, 0, attacker.id).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(attacker).toMatchObject({
      rotation: 90,
      doesNotUntapWhileSourceTappedCardIds: [floe.id],
    })
  })

  it('prevents exactly the next point of damage to an Oasis target', () => {
    const seats = createSeats()
    const state = createTurnState()
    const oasis = createLand(
      'Oasis',
      '{T}: Prevent the next 1 damage that would be dealt to target creature this turn.',
    )
    const target = createPermanent('target', 'Target', 'Creature', 2, { toughness: '4' })
    seats[0].battlefieldCards.push(oasis)
    seats[1].battlefieldCards.push(target)

    expect(activateLandAbility(seats, state, 1, oasis.id, 0, target.id).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(applyReplacementEffects(seats, state, {
      type: 'damage',
      targetCardId: target.id,
      amount: 3,
    }).event.amount).toBe(2)
  })

  it('grants unblockable to Rogue’s Passage and applies Sandstorm Verge’s blocking restriction', () => {
    const seats = createSeats()
    const state = createTurnState()
    const passage = createLand(
      "Rogue's Passage",
      "{T}: Add {C}.\n{4}, {T}: Target creature can't be blocked this turn.",
      ['C'],
    )
    const verge = createLand(
      'Sandstorm Verge',
      "{T}: Add {C}.\n{3}, {T}: Target creature can't block this turn. Activate only as a sorcery.",
      ['C'],
    )
    const attacker = createPermanent('attacker', 'Attacker', 'Creature', 1)
    const blocker = createPermanent('blocker', 'Blocker', 'Creature', 2)
    seats[0].battlefieldCards.push(passage, verge, attacker)
    seats[1].battlefieldCards.push(blocker)
    seats[0].manaCounters.colorless = 7

    expect(activateLandAbility(seats, state, 1, passage.id, 0, attacker.id).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(deriveCardCharacteristics(attacker, state.continuousEffects, seats, state).keywords)
      .toContain("Can't be blocked")
    passage.rotation = 0
    expect(activateLandAbility(seats, state, 1, verge.id, 0, blocker.id).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(deriveCardCharacteristics(blocker, state.continuousEffects, seats, state).keywords)
      .toContain("Can't block")
    expect(verge.landRulesDefinition?.activatedAbilities?.[0].sorcerySpeed).toBe(true)
  })

  it('switches Sorrow’s Path blocker assignments only when both creatures can block the reassigned attackers', () => {
    const seats = createSeats()
    const state = createTurnState('declareBlockers')
    const path = createLand(
      "Sorrow's Path",
      '{T}: Choose two target blocking creatures controlled by the same opponent. If each of those creatures could block all creatures that the other is blocking, remove both of them from combat. Each one then blocks all creatures the other was blocking.\nWhenever this land becomes tapped, it deals 2 damage to you and each creature you control.',
    )
    const firstAttacker = createPermanent('attacker-1', 'Attacker 1', 'Creature', 1, { power: '2' })
    const secondAttacker = createPermanent('attacker-2', 'Attacker 2', 'Creature', 1, { power: '2' })
    const firstBlocker = createPermanent('blocker-1', 'Blocker 1', 'Creature', 2, {
      power: '2',
      toughness: '3',
    })
    const secondBlocker = createPermanent('blocker-2', 'Blocker 2', 'Creature', 2, {
      power: '2',
      toughness: '3',
    })
    const ownCreature = createPermanent('own-creature', 'Own Creature', 'Creature', 1, {
      power: '2',
      toughness: '3',
    })
    seats[0].battlefieldCards.push(path, firstAttacker, secondAttacker, ownCreature)
    seats[1].battlefieldCards.push(firstBlocker, secondBlocker)
    state.attackers.push(
      { cardId: firstAttacker.id, defenderSeatId: 2, blockerOrder: [firstBlocker.id] },
      { cardId: secondAttacker.id, defenderSeatId: 2, blockerOrder: [secondBlocker.id] },
    )
    state.blockers.push(
      { cardId: firstBlocker.id, attackerId: firstAttacker.id },
      { cardId: secondBlocker.id, attackerId: secondAttacker.id },
    )

    expect(activateLandAbility(
      seats, state, 1, path.id, 0, firstBlocker.id, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined, undefined, secondBlocker.id,
    ).ok).toBe(true)
    expect(state.stack).toHaveLength(2)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].lifeTotal).toBe(38)
    expect(ownCreature.damageMarked).toBe(2)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(state.blockers).toEqual([
      { cardId: secondBlocker.id, attackerId: firstAttacker.id },
      { cardId: firstBlocker.id, attackerId: secondAttacker.id },
    ])
  })

  it('chooses a tied player with the most life for The Black Gate restriction', () => {
    const seats = createSeats([20, 40, 40])
    const state = createTurnState()
    const gate = createLand(
      'The Black Gate',
      "As The Black Gate enters, you may pay 3 life. If you don't, it enters tapped.\n{T}: Add {B}.\n{1}{B}, {T}: Choose a player with the most life or tied for most life. Target creature can't be blocked by creatures that player controls this turn.",
      ['B'],
    )
    const target = createPermanent('target', 'Target', 'Creature', 1)
    seats[0].battlefieldCards.push(gate, target)
    seats[0].manaCounters.black = 1
    seats[0].manaCounters.colorless = 1

    expect(gate.landRulesDefinition?.entry).toEqual({ kind: 'payLifeOrTapped', amount: 3 })
    expect(activateLandAbility(seats, state, 1, gate.id, 0, target.id).ok).toBe(true)
    expect(resolveTopOfStack(seats, state)).toMatchObject({ ok: true, pendingKeywordChoice: true })
    expect(state.pendingKeywordChoice?.decision?.options?.map((option: any) => option.seatId)).toEqual([2, 3])
    expect(resolvePendingKeywordChoice(seats, state, 1, { seatId: 2 }).ok).toBe(true)
    expect(state.stack).toHaveLength(0)
    expect(target.cantBeBlockedBySeatIdsUntilTurn).toEqual({
      turnNumber: state.turnNumber,
      seatIds: [2],
    })
  })

  it('removes banding and all bands-with-other keywords with Tolaria', () => {
    const seats = createSeats()
    const state = createTurnState()
    const tolaria = createLand(
      'Tolaria',
      '{T}: Add {U}.\n{T}: Target creature loses banding and all "bands with other" abilities until end of turn. Activate only during any upkeep step.',
      ['U'],
    )
    const target = createPermanent('target', 'Target', 'Creature', 2, {
      keywords: ['Banding', 'Bands with other legendary creatures'],
    })
    seats[0].battlefieldCards.push(tolaria)
    seats[1].battlefieldCards.push(target)

    expect(tolaria.landRulesDefinition?.activatedAbilities?.[0].upkeepOnly).toBe(true)
    expect(activateLandAbility(seats, state, 1, tolaria.id, 0, target.id).ok).toBe(false)
    state.step = 'upkeep'
    expect(activateLandAbility(seats, state, 1, tolaria.id, 0, target.id).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(deriveCardCharacteristics(target, state.continuousEffects, seats, state).keywords)
      .not.toEqual(expect.arrayContaining(['Banding', 'Bands with other legendary creatures']))
  })

  it('chooses first strike or swampwalk for Urborg', () => {
    const seats = createSeats()
    const state = createTurnState()
    const urborg = createLand(
      'Urborg',
      '{T}: Add {B}.\n{T}: Target creature loses first strike or swampwalk until end of turn.',
      ['B'],
    )
    const target = createPermanent('target', 'Target', 'Creature', 2, {
      keywords: ['First strike', 'Swampwalk'],
    })
    seats[0].battlefieldCards.push(urborg)
    seats[1].battlefieldCards.push(target)

    expect(activateLandAbility(seats, state, 1, urborg.id, 0, target.id).ok).toBe(true)
    expect(resolveTopOfStack(seats, state)).toMatchObject({ ok: true, pendingKeywordChoice: true })
    expect(state.pendingKeywordChoice?.decision?.options?.map((option: any) => option.value))
      .toEqual(['First strike', 'Swampwalk'])
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: 'First strike' }).ok).toBe(true)
    expect(state.stack).toHaveLength(0)
    const keywords = deriveCardCharacteristics(target, state.continuousEffects, seats, state).keywords
    expect(keywords).not.toContain('First strike')
    expect(keywords).toContain('Swampwalk')
  })
})
