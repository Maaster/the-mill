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
import {
  deriveCardCharacteristics,
  getLandManaAbilityOptions,
  isTransformingDoubleFacedCard,
} from '../server/rules-characteristics.mjs'
import { playBasicLand, tapBasicLandForMana } from '../server/rules-mana.mjs'

const expectedCards = new Map([
  ['Aclazotz, Deepest Betrayal // Temple of the Dead', {
    printings: 2, entry: 'untapped', mana: [['B']], transform: true,
  }],
  ['Akoum Warrior // Akoum Teeth', { printings: 1, entry: 'tapped', mana: [['R']] }],
  ['Blackbloom Rogue // Blackbloom Bog', { printings: 1, entry: 'tapped', mana: [['B']] }],
  ['Boggart Trawler // Boggart Bog', { printings: 1, entry: 'payLifeOrTapped', life: 3, mana: [['B']] }],
  ['Disciple of Freyalise // Garden of Freyalise', { printings: 1, entry: 'payLifeOrTapped', life: 3, mana: [['G']] }],
  ['Drowner of Truth // Drowned Jungle', { printings: 1, entry: 'tapped', mana: [['G'], ['U']] }],
  ['Glasspool Mimic // Glasspool Shore', { printings: 3, entry: 'tapped', mana: [['U']] }],
  ['Golden Guardian // Gold-Forge Garrison', {
    printings: 2,
    entry: 'untapped',
    mana: [['W', 'W'], ['U', 'U'], ['B', 'B'], ['R', 'R'], ['G', 'G']],
    transform: true,
  }],
  ['Hydroelectric Specimen // Hydroelectric Laboratory', { printings: 1, entry: 'payLifeOrTapped', life: 3, mana: [['U']] }],
  ['Kazandu Mammoth // Kazandu Valley', { printings: 3, entry: 'tapped', mana: [['G']] }],
  ['Ojer Axonil, Deepest Might // Temple of Power', {
    printings: 2, entry: 'untapped', mana: [['R']], transform: true,
  }],
  ['Ojer Kaslem, Deepest Growth // Temple of Cultivation', {
    printings: 2, entry: 'untapped', mana: [['G']], transform: true,
  }],
  ['Ojer Pakpatiq, Deepest Epoch // Temple of Cyclical Time', {
    printings: 2,
    entry: 'untapped',
    mana: [],
    blocker: 'time-counter removal on the mana ability and the conditional transform activation',
    transform: true,
  }],
  ['Ojer Taq, Deepest Foundation // Temple of Civilization', {
    printings: 2, entry: 'untapped', mana: [['W']], transform: true,
  }],
  ['Pinnacle Monk // Mystic Peak', { printings: 1, entry: 'payLifeOrTapped', life: 3, mana: [['R']] }],
  ['Skyclave Cleric // Skyclave Basilica', { printings: 1, entry: 'tapped', mana: [['W']] }],
  ['Tangled Florahedron // Tangled Vale', { printings: 1, entry: 'tapped', mana: [['G']] }],
  ['Umara Wizard // Umara Skyfalls', { printings: 1, entry: 'tapped', mana: [['U']] }],
  ['Witch Enchanter // Witch-Blessed Meadow', { printings: 2, entry: 'payLifeOrTapped', life: 3, mana: [['W']] }],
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
      const card: Card = {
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
      const landRulesDefinitions = getCardLandRulesDefinitions(card)
      return {
        ...card,
        landRulesDefinitions,
        landRulesDefinition: landRulesDefinitions[0] ?? null,
      }
    })
  } finally {
    database.close()
  }
}

function createSeat(handCards: Card[], lifeTotal = 40): any {
  return {
    id: 1,
    resumeToken: 'cohort-seat',
    lifeTotal,
    mainDeck: [{ id: 'library-card', name: 'Library card' }],
    handCards,
    handCount: handCards.length,
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    battlefieldCards: [] as Card[],
    graveyardCards: [] as Card[],
    graveyardCount: 0,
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

function addToBattlefield(profile: Card, payLifeForUntapped = false) {
  const card = structuredClone(profile)
  const seat = createSeat([card])
  if (isTransformingDoubleFacedCard(card)) {
    const transformedCard = {
      ...card,
      isTransformed: true,
      ownerSeatId: 1,
      controllerSeatId: 1,
      rotation: 0,
    }
    seat.handCards = []
    seat.handCount = 0
    seat.battlefieldCards.push(transformedCard)
    return { card: transformedCard, seat, result: { ok: true } }
  }
  const result = playBasicLand(
    [seat],
    createTurnState(),
    1,
    card.id,
    { faceIndex: 1, payLifeForUntapped },
  )
  return { card, seat, result }
}

describe('creature-front/land-back Commander cohort', () => {
  it('assesses every legal local profile, its face rules, and the unsupported front-spell boundary', async () => {
    const profiles = await loadCommanderProfiles()
    const observed = new Map<string, Card[]>()
    for (const profile of profiles) {
      const bucket = observed.get(profile.name) ?? []
      bucket.push(profile)
      observed.set(profile.name, bucket)

      expect(profile.legalities.commander, profile.name).toBe('legal')
      expect(profile.card_faces, profile.name).toHaveLength(2)
      expect(profile.card_faces[0].type_line, `${profile.name} creature front`).toMatch(/\bCreature\b/)
      expect(profile.card_faces[1].type_line, `${profile.name} land back`).toMatch(/\bLand\b/)

      const [frontRules, backRules] = profile.landRulesDefinitions
      expect(frontRules, `${profile.name} front is not a land`).toBeNull()
      expect(backRules, `${profile.name} land entry`).toBeTruthy()
      const expected = expectedCards.get(profile.name)!
      expect(backRules.entry.kind, profile.name).toBe(expected.entry)
      expect(backRules.entry.amount, profile.name).toBe(expected.life)
      expect(backRules.manaProductions, profile.name).toEqual(expected.mana)
      expect(backRules.activatedAbilities ?? [], profile.name).toEqual([])
      expect(isTransformingDoubleFacedCard(profile), profile.name).toBe(expected.transform === true)

      // The card-level cast path does not yet select/compile a creature front.
      // MF2: the front is imported where the import converts it.
      expect(getCardSpellDefinition(profile) !== null, `${profile.name} remains partial`).toBe(hasFrontDefinition(profile))
    }

    expect([...observed.keys()].sort()).toEqual([...expectedCards.keys()].sort())
    for (const [name, expected] of expectedCards) {
      const legalProfiles = observed.get(name) ?? []
      expect(legalProfiles, name).toHaveLength(expected.printings)
      const faceSignatures = new Set(legalProfiles.map((profile) =>
        JSON.stringify(profile.card_faces.map((face: Card) =>
          [face.name, face.type_line, face.mana_cost, face.oracle_text]))))
      expect(faceSignatures, `${name} legal Oracle profiles`).toHaveLength(1)
    }
    expect(profiles).toHaveLength(30)
  })

  it('plays modal land backs legally and rejects transforming backs and wrong faces', async () => {
    const profiles = await loadCommanderProfiles()
    for (const profile of profiles) {
      const expected = expectedCards.get(profile.name)!
      if (expected.transform) {
        const seat = createSeat([profile])
        const state = createTurnState()
        expect(playBasicLand(
          [seat], state, 1, profile.id, { faceIndex: 1 },
        ).ok, `${profile.name} back face requires transforming`).toBe(false)
        expect(playBasicLand(
          [createSeat([profile])], createTurnState(), 1, profile.id, { faceIndex: 0 },
        ).ok).toBe(false)
        continue
      }
      const tapped = addToBattlefield(profile, false)
      expect(playBasicLand([createSeat([profile])], createTurnState('upkeep'), 1, profile.id, { faceIndex: 1 }).ok)
        .toBe(false)
      expect(tapped.result.ok, `${profile.name} (${profile.id})`).toBe(true)
      expect(tapped.seat.battlefieldCards[0].rotation)
        .toBe(expected.entry === 'tapped' || expected.entry === 'payLifeOrTapped' ? 90 : 0)
      expect(tapped.seat.lifeTotal).toBe(40)

      const frontFace = playBasicLand(
        [createSeat([profile])],
        createTurnState(),
        1,
        profile.id,
        { faceIndex: 0 },
      )
      expect(frontFace.ok, `${profile.name} creature face is not a land`).toBe(false)

      if (expected.life) {
        const paid = addToBattlefield(profile, true)
        expect(paid.result.ok, `${profile.name} pays 3 life`).toBe(true)
        expect(paid.seat.lifeTotal).toBe(37)
        expect(paid.seat.battlefieldCards[0].rotation).toBe(0)

        const unableToPay = createSeat([profile], 2)
        expect(playBasicLand(
          [unableToPay],
          createTurnState(),
          1,
          profile.id,
          { faceIndex: 1, payLifeForUntapped: true },
        ).ok).toBe(false)
      }

      expect(playBasicLand(
        [createSeat([profile])],
        createTurnState(),
        1,
        profile.id,
        { faceIndex: 2 },
      ).ok).toBe(false)
      expect(playBasicLand(
        [createSeat([profile])],
        { ...createTurnState(), landPlayUsedThisTurn: true },
        1,
        profile.id,
        { faceIndex: 1 },
      ).ok).toBe(false)
    }
  })

  it('uses supported land mana options and keeps the time-counter cost unimplemented', async () => {
    const profiles = await loadCommanderProfiles()
    const manaColorNames: Record<string, string> = {
      W: 'white',
      U: 'blue',
      B: 'black',
      R: 'red',
      G: 'green',
      C: 'colorless',
    }

    for (const profile of profiles) {
      const expected = expectedCards.get(profile.name)!
      const played = addToBattlefield(profile, Boolean(expected.life))
      expect(played.result.ok, profile.name).toBe(true)
      const battlefieldCard = played.seat.battlefieldCards[0]
      const back = deriveCardCharacteristics(battlefieldCard, [], [played.seat], createTurnState())
      expect(back.typeLine, `${profile.name} land face`).toMatch(/\bLand\b/)
      expect(back.typeLine, `${profile.name} is not a creature while on the land face`).not.toMatch(/\bCreature\b/)

      if (expected.mana.length === 0) {
        expect(getLandManaAbilityOptions(battlefieldCard)).toEqual([])
        expect(tapBasicLandForMana(
          [played.seat],
          createTurnState(),
          1,
          profile.id,
        )).toMatchObject({
          ok: false,
          error: 'That land does not have a fully supported mana ability.',
        })
        continue
      }

      battlefieldCard.rotation = 0
      const options = getLandManaAbilityOptions(battlefieldCard)
      expect(options.length, profile.name).toBe(expected.mana.length)
      expect(options.map((option: Card) => option.colors), profile.name)
        .toEqual(expected.mana.map((bundle) => bundle.map((symbol) => manaColorNames[symbol])))

      const optionIndex = expected.mana.length > 1 ? expected.mana.length - 1 : undefined
      const tapped = tapBasicLandForMana(
        [played.seat],
        createTurnState(),
        1,
        profile.id,
        undefined,
        optionIndex,
      )
      expect(tapped.ok, profile.name).toBe(true)
      const chosenBundle = expected.mana[optionIndex ?? 0]
      for (const symbol of ['W', 'U', 'B', 'R', 'G', 'C']) {
        const amount = chosenBundle.filter((item) => item === symbol).length
        expect(played.seat.manaCounters[manaColorNames[symbol]], `${profile.name} ${symbol} mana`)
          .toBe(amount)
      }
      expect(played.seat.battlefieldCards[0].rotation).toBe(90)
    }
  })
})
