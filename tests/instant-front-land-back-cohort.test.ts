import { getStoredCardDefinition } from '../server/card-scripts/generated/index.mjs'
import { getAuthoredCardDefinition } from '../server/card-scripts/authored/index.mjs'

// TF2A: a front is imported, or authored (`faces`).
const hasFrontDefinition = (profile: any) => getStoredCardDefinition(profile) !== null || getAuthoredCardDefinition(profile) !== null
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { initCatalogSqlJs as initSqlJs } from './support/catalog-sql-compat'
import { describe, expect, it } from 'vitest'
import {
  getCardLandRulesDefinitions,
  getCardSpellDefinition,
} from '../server/card-rules.mjs'
import { deriveCardCharacteristics, getLandManaAbilityOptions } from '../server/rules-characteristics.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { playBasicLand } from '../server/rules-mana.mjs'
import { resolvePendingKeywordChoice, resolveTopOfStack } from '../server/rules-resolution.mjs'

const expectedCards = new Map([
  ['Beyeen Veil // Beyeen Coast', { printings: 1, mana: ['U'], spell: 'supported' }],
  ['Fell the Profane // Fell Mire', { printings: 1, mana: ['B'], payLife: 3, spell: 'supported' }],
  ['Hagra Mauling // Hagra Broodpit', { printings: 4, mana: ['B'], spell: 'blocked' }],
  ['Jwari Disruption // Jwari Ruins', { printings: 1, mana: ['U'], spell: 'blocked' }],
  ['Kabira Takedown // Kabira Plateau', { printings: 1, mana: ['W'], spell: 'blocked' }],
  ["Kazuul's Fury // Kazuul's Cliffs", { printings: 1, mana: ['R'], spell: 'blocked' }],
  ['Khalni Ambush // Khalni Territory', { printings: 1, mana: ['G'], spell: 'blocked' }],
  ['Legion Leadership // Legion Stronghold', { printings: 1, mana: ['R', 'W'], spell: 'blocked' }],
  ['Malakir Rebirth // Malakir Mire', { printings: 1, mana: ['B'], spell: 'blocked' }],
  ['Razorgrass Ambush // Razorgrass Field', { printings: 1, mana: ['W'], payLife: 3, spell: 'blocked' }],
  ['Revitalizing Repast // Old-Growth Grove', { printings: 1, mana: ['B', 'G'], spell: 'blocked' }],
  ['Rush of Inspiration // Crackling Falls', { printings: 1, mana: ['U', 'R'], spell: 'blocked' }],
  ['Sejiri Shelter // Sejiri Glacier', { printings: 1, mana: ['W'], spell: 'supported' }],
  ['Silundi Vision // Silundi Isle', { printings: 1, mana: ['U'], spell: 'blocked' }],
  ['Sink into Stupor // Soporific Springs', { printings: 1, mana: ['U'], payLife: 3, spell: 'blocked' }],
  ['Spikefield Hazard // Spikefield Cave', { printings: 1, mana: ['R'], spell: 'blocked' }],
  ['Valakut Awakening // Valakut Stoneforge', { printings: 4, mana: ['R'], spell: 'blocked' }],
  ['Vastwood Fortification // Vastwood Thicket', { printings: 1, mana: ['G'], spell: 'supported' }],
  ['Waterlogged Teachings // Inundated Archive', { printings: 1, mana: ['U', 'B'], spell: 'blocked' }],
])

type Card = any

function jsonValue(value: unknown, fallback: unknown) {
  return typeof value === 'string' ? JSON.parse(value) : fallback
}

async function loadCommanderProfiles() {
  const SQL = await initSqlJs()
  const database = new SQL.Database()
  const names = [...expectedCards.keys()].map((name) => `'${name.replaceAll("'", "''")}'`).join(', ')
  const rows = database.exec(`
    SELECT id, name, type_line, mana_cost, colors, keywords, keyword_values, keyword_costs,
      oracle_text, power, toughness, produced_mana, card_faces, legalities
    FROM cards
    WHERE name IN (${names}) AND json_extract(legalities, '$.commander') = 'legal'
    ORDER BY name, id
  `)[0]?.values ?? []
  try {
    return rows.map((row) => {
      const [
        id, name, typeLine, manaCost, colors, keywords, keywordValues, keywordCosts,
        oracleText, power, toughness, producedMana, cardFaces, legalities,
      ] = row
      const profile = {
        id,
        name,
        type_line: typeLine,
        mana_cost: manaCost,
        colors: jsonValue(colors, []),
        keywords: jsonValue(keywords, []),
        keywordValues: jsonValue(keywordValues, {}),
        keywordCosts: jsonValue(keywordCosts, {}),
        oracle_text: oracleText,
        power,
        toughness,
        produced_mana: jsonValue(producedMana, []),
        card_faces: jsonValue(cardFaces, []),
        legalities: jsonValue(legalities, {}),
        ownerSeatId: 1,
        rotation: 0,
      }
      const landRulesDefinitions = getCardLandRulesDefinitions(profile)
      return {
        ...profile,
        landRulesDefinitions,
        landRulesDefinition: landRulesDefinitions[0] ?? null,
      }
    })
  } finally {
    database.close()
  }
}

function createSeat(id: number, handCards: Card[] = []): any {
  return {
    id,
    resumeToken: `cohort-seat-${id}`,
    lifeTotal: 40,
    energyCounters: 0,
    mainDeck: [{ id: `library-${id}`, name: 'Library card' }],
    handCards,
    handCount: handCards.length,
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    battlefieldCards: [] as Card[],
    graveyardCards: [] as Card[],
    graveyardCount: 0,
    exileCards: [] as Card[],
    exileCount: 0,
  }
}

function createTurnState(step = 'precombatMain'): any {
  return {
    turnNumber: 1,
    activeSeatId: 1,
    rulesEnabled: true,
    step,
    prioritySeatId: 1,
    passedPrioritySeatIds: [],
    stack: [] as Card[],
    continuousEffects: [] as Card[],
    replacementEffects: [] as Card[],
    landPlayUsedThisTurn: false,
  }
}

function addMana(seat: ReturnType<typeof createSeat>, amount = 10) {
  for (const color of Object.keys(seat.manaCounters)) seat.manaCounters[color] = amount
}

function creature(id: string, ownerSeatId: number, power = '2', toughness = '2'): any {
  return {
    id,
    ownerSeatId,
    controllerSeatId: ownerSeatId,
    name: id,
    type_line: 'Creature',
    power,
    toughness,
    rotation: 0,
  }
}

describe('instant-front/land-back Commander cohort', () => {
  it('audits every legal local profile and the supported/blocked front-face boundary', async () => {
    const profiles = await loadCommanderProfiles()
    const observed = new Map<string, Card[]>()
    for (const profile of profiles) {
      const expected = expectedCards.get(profile.name)
      expect(expected, profile.name).toBeTruthy()
      const bucket = observed.get(profile.name) ?? []
      bucket.push(profile)
      observed.set(profile.name, bucket)

      expect(profile.legalities.commander).toBe('legal')
      expect(profile.card_faces).toHaveLength(2)
      expect(profile.card_faces[0].type_line).toMatch(/\bInstant\b/)
      expect(profile.card_faces[1].type_line).toMatch(/\bLand\b/)
      expect(profile.card_faces[0].oracle_text).toBeTruthy()
      expect(profile.card_faces[1].oracle_text).toBeTruthy()

      const spell = getCardSpellDefinition(profile)
      if (expected!.spell === 'supported') {
        expect(spell, `${profile.name} front`).toBeTruthy()
        expect(spell!.speed).toBe('instant')
      } else {
        // MF2: the front is imported where the import converts it.
      expect(spell !== null, `${profile.name} front remains unimplemented`).toBe(hasFrontDefinition(profile))
      }

      const [frontRules, backRules] = getCardLandRulesDefinitions(profile)
      expect(frontRules, `${profile.name} front is not a land`).toBeNull()
      expect(backRules, `${profile.name} back land`).toBeTruthy()
      expect(backRules!.manaProductions.flat()).toEqual(expected!.mana)
      expect(backRules!.entry).toEqual(expected!.payLife
        ? { kind: 'payLifeOrTapped', amount: expected!.payLife }
        : { kind: 'tapped' })
    }

    expect([...observed.keys()].sort()).toEqual([...expectedCards.keys()].sort())
    for (const [name, expected] of expectedCards) {
      const legalProfiles = observed.get(name) ?? []
      expect(legalProfiles, name).toHaveLength(expected.printings)
      const faceSignatures = new Set(legalProfiles.map((profile) =>
        JSON.stringify(profile.card_faces.map((face: Card) =>
          [face.name, face.type_line, face.mana_cost, face.oracle_text]))))
      expect(faceSignatures, `${name} Commander-legal Oracle profiles`).toHaveLength(1)
    }
    expect(profiles).toHaveLength(25)
  })

  it('requires selecting the land back from hand and enforces land timing and entry choices', async () => {
    const profiles = await loadCommanderProfiles()
    for (const profile of profiles) {
      const expected = expectedCards.get(profile.name)!
      const seat = createSeat(1, [profile])
      const state = createTurnState('upkeep')
      expect(playBasicLand([seat], state, 1, profile.id, { faceIndex: 1 }).ok).toBe(false)
      expect(seat.handCards).toHaveLength(1)

      state.step = 'precombatMain'
      expect(playBasicLand([seat], state, 1, profile.id).ok).toBe(false)
      expect(playBasicLand([seat], state, 1, profile.id, { faceIndex: 0 }).ok).toBe(false)
      expect(playBasicLand([seat], state, 1, profile.id, { faceIndex: 2 }).ok).toBe(false)
      const played = playBasicLand([seat], state, 1, profile.id, {
        faceIndex: 1,
        ...(expected.payLife ? { payLifeForUntapped: false } : {}),
      })
      expect(played.ok, `${profile.name}: ${played.error}`).toBe(true)
      expect(seat.handCards).toHaveLength(0)
      expect(seat.battlefieldCards).toHaveLength(1)
      expect(seat.battlefieldCards[0].isTransformed).toBe(true)
      expect(seat.battlefieldCards[0].rotation).toBe(90)
      expect(deriveCardCharacteristics(seat.battlefieldCards[0], [], [seat], state).typeLine)
        .toMatch(/\bLand\b/)
      expect(getLandManaAbilityOptions(seat.battlefieldCards[0]).flatMap((option: Card) =>
        option.colors)).toEqual(expected.mana.map((symbol) => ({
        W: 'white', U: 'blue', B: 'black', R: 'red', G: 'green',
      }[symbol])))
      expect(playBasicLand([seat], state, 1, profile.id, { faceIndex: 1 }).ok).toBe(false)

      if (expected.payLife) {
        const paidCard = { ...profile, id: `${profile.id}-paid` }
        const paidSeat = createSeat(1, [paidCard])
        const paid = playBasicLand(
          [paidSeat], createTurnState(), 1, paidCard.id,
          { faceIndex: 1, payLifeForUntapped: true },
        )
        expect(paid.ok, profile.name).toBe(true)
        expect(paidSeat.lifeTotal).toBe(37)
        expect(paidSeat.battlefieldCards[0].rotation).toBe(0)

        const lowLifeCard = { ...profile, id: `${profile.id}-low-life` }
        const lowLifeSeat = createSeat(1, [lowLifeCard])
        lowLifeSeat.lifeTotal = 2
        expect(playBasicLand(
          [lowLifeSeat], createTurnState(), 1, lowLifeCard.id,
          { faceIndex: 1, payLifeForUntapped: true },
        ).ok).toBe(false)
        expect(lowLifeSeat.handCards).toHaveLength(1)
      }
    }
  })

  it('casts and resolves each implemented front effect with its instant timing and costs', async () => {
    const profiles = await loadCommanderProfiles()
    const supported = profiles.filter((profile) =>
      expectedCards.get(profile.name)?.spell === 'supported')
    expect(supported.map((profile) => profile.name)).toEqual([
      'Beyeen Veil // Beyeen Coast',
      'Fell the Profane // Fell Mire',
      'Sejiri Shelter // Sejiri Glacier',
      'Vastwood Fortification // Vastwood Thicket',
    ])

    for (const card of supported) {
      const spell = getCardSpellDefinition(card)!
      const caster = createSeat(1, [card])
      const opponent = createSeat(2)
      const seats = [caster, opponent]
      const state = createTurnState('upkeep')
      const opposingCreature = creature(`opponent-${card.id}`, 2)
      const friendlyCreature = creature(`friendly-${card.id}`, 1)
      opponent.battlefieldCards.push(opposingCreature)
      caster.battlefieldCards.push(friendlyCreature)

      expect(castSpell(seats, state, 1, card.id, spell).ok).toBe(false)
      expect(caster.handCards).toHaveLength(1)
      addMana(caster)

      const targets = card.name.startsWith('Fell the Profane')
        ? { targetCardId: opposingCreature.id }
        : card.name.startsWith('Sejiri Shelter') || card.name.startsWith('Vastwood Fortification')
          ? { targetCardId: friendlyCreature.id }
          : {}
      const cast = castSpell(seats, state, 1, card.id, spell, targets)
      expect(cast.ok, card.name).toBe(true)
      expect(caster.handCards).toHaveLength(0)
      expect(state.stack).toHaveLength(1)

      if (card.name.startsWith('Beyeen Veil')) {
        expect(resolveTopOfStack(seats, state).ok).toBe(true)
        expect(deriveCardCharacteristics(opposingCreature, state.continuousEffects, seats, state).power).toBe(0)
        expect(deriveCardCharacteristics(friendlyCreature, state.continuousEffects, seats, state).power).toBe(2)
      } else if (card.name.startsWith('Fell the Profane')) {
        expect(resolveTopOfStack(seats, state).ok).toBe(true)
        expect(opponent.battlefieldCards).toHaveLength(0)
      } else if (card.name.startsWith('Sejiri Shelter')) {
        const pending = resolveTopOfStack(seats, state)
        expect(pending).toMatchObject({ ok: true, pendingKeywordChoice: true })
        const colorChoice = resolvePendingKeywordChoice(seats, state, 1, { value: 'blue' })
        expect(colorChoice.ok, colorChoice.error).toBe(true)
        expect(state.stack).toHaveLength(0)
        expect(deriveCardCharacteristics(friendlyCreature, state.continuousEffects, seats, state).keywords)
          .toContain('protection from blue')
      } else {
        expect(resolveTopOfStack(seats, state).ok).toBe(true)
        expect(friendlyCreature.plusOneCounters).toBe(1)
      }
    }
  })

  it('plays the land face from exile only when an effect grants play permission', async () => {
    const card = (await loadCommanderProfiles())
      .find((profile) => profile.name === 'Beyeen Veil // Beyeen Coast')!
    const seat = createSeat(1)
    seat.exileCards = [{ ...card }]
    seat.exileCount = 1
    const state = createTurnState()

    expect(playBasicLand([seat], state, 1, card.id, {
      sourceZone: 'landImpulse',
      faceIndex: 1,
    }).ok).toBe(false)
    expect(seat.exileCards).toHaveLength(1)

    seat.exileCards[0].landImpulsePermission = {
      controllerSeatId: 1,
      sourceCardId: 'permission-source',
      kind: 'play',
      duration: 'endOfCurrentTurn',
      grantedAtTurnNumber: 1,
    }
    const played = playBasicLand([seat], state, 1, card.id, {
      sourceZone: 'landImpulse',
      faceIndex: 1,
    })
    expect(played.ok, played.error).toBe(true)
    expect(seat.exileCards).toHaveLength(0)
    expect(seat.battlefieldCards[0].isTransformed).toBe(true)
  })

  it('rejects invalid targets and keeps unsupported Oracle effects visibly unsupported', async () => {
    const profiles = await loadCommanderProfiles()
    const fell = profiles.find((card) => card.name.startsWith('Fell the Profane'))!
    const spell = getCardSpellDefinition(fell)!
    const caster = createSeat(1, [fell])
    const opponent = createSeat(2)
    const noncreature = {
      id: 'opponent-enchantment',
      ownerSeatId: 2,
      controllerSeatId: 2,
      name: 'Enchantment',
      type_line: 'Enchantment',
    }
    opponent.battlefieldCards.push(noncreature)
    addMana(caster)
    const invalidCast = castSpell(
      [caster, opponent], createTurnState(), 1, fell.id, spell,
      { targetCardId: noncreature.id },
    )
    expect(invalidCast.ok).toBe(false)
    expect(caster.handCards).toHaveLength(1)

    for (const profile of profiles) {
      const expected = expectedCards.get(profile.name)!
      if (expected.spell === 'blocked') {
        // MF2: the front is imported where the import converts it.
      expect(getCardSpellDefinition(profile) !== null, profile.name).toBe(hasFrontDefinition(profile))
      }
    }
  })
})
