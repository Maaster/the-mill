import { getStoredCardDefinition } from '../server/card-scripts/generated/index.mjs'
import { getAuthoredCardDefinition } from '../server/card-scripts/authored/index.mjs'

// TF2A: a front is imported, or authored (`faces`).
const hasFrontDefinition = (profile: any) => getStoredCardDefinition(profile) !== null || getAuthoredCardDefinition(profile) !== null
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { initCatalogSqlJs as initSqlJs } from './support/catalog-sql-compat'
import { describe, expect, it } from 'vitest'
import { legacy } from './support/compiled'
import { getCardLandRulesDefinitions, getCardSpellDefinition } from '../server/card-rules.mjs'
import { deriveCardCharacteristics, getLandManaAbilityOptions } from '../server/rules-characteristics.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { playBasicLand, tapBasicLandForMana } from '../server/rules-mana.mjs'

const expectedCards = new Map([
  ["Agadeem's Awakening // Agadeem, the Undercrypt", {
    printings: 3, mana: ['B'], payLife: true,
    blocker: 'X-dependent return of multiple graveyard creature targets with distinct mana values is not modeled.',
  }],
  ['Bala Ged Recovery // Bala Ged Sanctuary', {
    printings: 2, mana: ['G'], payLife: false,
    blocker: 'Targeting and returning an arbitrary card from a graveyard to its owner’s hand is not modeled.',
  }],
  ['Bloodsoaked Insight // Sanguine Morass', {
    printings: 1, mana: ['B', 'R'], payLife: false,
    blocker: 'Life-loss-based cost reduction and delayed permission to play cards exiled from an opponent’s library are not modeled.',
  }],
  ['Bridgeworks Battle // Tanglespan Bridgeworks', {
    printings: 1, mana: ['G'], payLife: true,
    blocker: 'A target creature you control fighting up to one target opposing creature is not modeled.',
  }],
  ["Emeria's Call // Emeria, Shattered Skyclave", {
    printings: 3, mana: ['W'], payLife: true,
    blocker: 'Creating the specified Angel Warrior tokens and granting non-Angel creatures indestructible until your next turn are not modeled.',
  }],
  ['Makindi Stampede // Makindi Mesas', {
    printings: 1, mana: ['W'], payLife: false,
  }],
  ['Ondu Inversion // Ondu Skyruins', {
    printings: 4, mana: ['W'], payLife: false,
    blocker: 'Destroying all nonland permanents with the required type exclusion is not modeled.',
  }],
  ['Pelakka Predation // Pelakka Caverns', {
    printings: 1, mana: ['B'], payLife: false,
    blocker: 'Revealing a target opponent’s hand and choosing a qualifying card for discard is not modeled.',
  }],
  ['Sea Gate Restoration // Sea Gate, Reborn', {
    printings: 3, mana: ['U'], payLife: true,
    blocker: 'Drawing a hand-size-dependent number of cards and changing the maximum hand size for the rest of the game are not modeled.',
  }],
  ['Shatterskull Smashing // Shatterskull, the Hammer Pass', {
    printings: 3, mana: ['R'], payLife: true,
    blocker: 'Choosing and dividing X damage among up to two targets, including the X-at-least-six multiplier, is not modeled.',
  }],
  ['Song-Mad Treachery // Song-Mad Ruins', {
    printings: 1, mana: ['R'], payLife: false,
    blocker: 'Temporary creature control, untapping, and granting haste are not modeled.',
  }],
  ['Stump Stomp // Burnwillow Clearing', {
    printings: 1, mana: ['R', 'G'], payLife: false,
    blocker: 'Targeted power-based damage from a creature you control to an opposing creature or planeswalker is not modeled.',
  }],
  ['Sundering Eruption // Volcanic Fissure', {
    printings: 1, mana: ['R'], payLife: true,
    blocker: 'Target land destruction with an optional basic-land search and the no-flying-can’t-block effect are not modeled.',
  }],
  ['Suppression Ray // Orderly Plaza', {
    printings: 1, mana: ['W', 'U'], payLife: false,
    blocker: 'Tapping a target player’s creatures, choosing an energy payment, and placing stun counters are not modeled.',
  }],
  ['Turntimber Symbiosis // Turntimber, Serpentine Wood', {
    printings: 3, mana: ['G'], payLife: true,
    blocker: 'Looking at seven cards, choosing and putting a creature onto the battlefield, conditional counters, and random bottom ordering are not modeled.',
  }],
  ['Zof Consumption // Zof Bloodbog', {
    printings: 1, mana: ['B'], payLife: false,
    blocker: 'Each-opponent life loss and corresponding controller life gain are not modeled.',
  }],
])

type Card = Record<string, any>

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
    resumeToken: `sorcery-land-cohort-seat-${id}`,
    lifeTotal: 40,
    mainDeck: [{ id: `library-${id}`, name: 'Library card' }],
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

describe('sorcery-front/land-back Commander cohort', () => {
  it('audits every Commander-legal local profile and records the supported front-effect boundary', async () => {
    const profiles = await loadCommanderProfiles()
    const observed = new Map<string, Card[]>()

    for (const profile of profiles) {
      const expected = expectedCards.get(profile.name)
      expect(expected, profile.name).toBeTruthy()
      const matching = observed.get(profile.name) ?? []
      matching.push(profile)
      observed.set(profile.name, matching)

      expect(profile.legalities.commander).toBe('legal')
      expect(profile.card_faces).toHaveLength(2)
      expect(profile.card_faces[0].type_line).toMatch(/\bSorcery\b/)
      expect(profile.card_faces[1].type_line).toMatch(/\bLand\b/)

      const [frontRules, backRules] = getCardLandRulesDefinitions(profile)
      expect(frontRules, `${profile.name} front is not a land`).toBeNull()
      expect(backRules?.manaProductions.flat()).toEqual(expected!.mana)
      expect(backRules?.entry).toEqual(expected!.payLife
        ? { kind: 'payLifeOrTapped', amount: 3 }
        : { kind: 'tapped' })

      const spell = getCardSpellDefinition(profile)
      if (profile.name === 'Makindi Stampede // Makindi Mesas') {
        expect(spell).toMatchObject({
          speed: 'sorcery',
          manaCost: { generic: 3, white: 2 },
          instructions: [legacy({
            type: 'addContinuousEffect',
            effect: {
              layer: 'powerToughnessModify',
              duration: 'untilEndOfTurn',
              operation: { type: 'modifyPowerToughness', power: 2, toughness: 2 },
              targetSelector: 'creaturesYouControl',
              controllerSeatId: 'controller',
            },
          })],
        })
      } else {
        // MF2: the front is imported where the import converts it.
      expect(spell !== null, `${profile.name}: ${expected!.blocker}`).toBe(hasFrontDefinition(profile))
      }
    }

    expect([...observed.keys()].sort()).toEqual([...expectedCards.keys()].sort())
    for (const [name, expected] of expectedCards) {
      const legalProfiles = observed.get(name) ?? []
      expect(legalProfiles, name).toHaveLength(expected.printings)
      const faceSignatures = new Set(legalProfiles.map((profile) =>
        JSON.stringify(profile.card_faces.map((face: Card) =>
          [face.name, face.type_line, face.mana_cost, face.oracle_text]))))
      expect(faceSignatures, `${name} Commander-legal face profiles`).toHaveLength(1)
    }
    expect(profiles).toHaveLength(30)
  })

  it('plays only land backs, enforces land timing and once-per-turn limits, and applies entry choices', async () => {
    for (const profile of await loadCommanderProfiles()) {
      const expected = expectedCards.get(profile.name)!
      const seat = createSeat(1, [profile])
      const state = createTurnState('upkeep')

      expect(playBasicLand([seat], state, 1, profile.id, { faceIndex: 1 }).ok).toBe(false)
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
      expect(seat.battlefieldCards[0].isTransformed).toBe(true)
      expect(seat.battlefieldCards[0].rotation).toBe(90)
      expect(deriveCardCharacteristics(seat.battlefieldCards[0], [], [seat], state).typeLine)
        .toMatch(/\bLand\b/)
      expect(playBasicLand([seat], state, 1, profile.id, { faceIndex: 1 }).ok).toBe(false)

      if (expected.payLife) {
        const paidCard = { ...profile, id: `${profile.id}-pay-life` }
        const paidSeat = createSeat(1, [paidCard])
        const paid = playBasicLand([paidSeat], createTurnState(), 1, paidCard.id, {
          faceIndex: 1,
          payLifeForUntapped: true,
        })
        expect(paid.ok, profile.name).toBe(true)
        expect(paidSeat.lifeTotal).toBe(37)
        expect(paidSeat.battlefieldCards[0].rotation).toBe(0)

        const tooLittleLifeCard = { ...profile, id: `${profile.id}-low-life` }
        const tooLittleLifeSeat = createSeat(1, [tooLittleLifeCard])
        tooLittleLifeSeat.lifeTotal = 2
        expect(playBasicLand([tooLittleLifeSeat], createTurnState(), 1, tooLittleLifeCard.id, {
          faceIndex: 1,
          payLifeForUntapped: true,
        }).ok).toBe(false)
        expect(tooLittleLifeSeat.handCards).toHaveLength(1)
      }
    }
  })

  it('exposes each back-face mana choice and produces the selected mana', async () => {
    for (const profile of await loadCommanderProfiles()) {
      const seat = createSeat(1)
      const land = { ...profile, isTransformed: true, controllerSeatId: 1, rotation: 0 }
      seat.battlefieldCards.push(land)

      const options = getLandManaAbilityOptions(land)
      const expectedColors = expectedCards.get(profile.name)!.mana.map((symbol) =>
        ({ W: 'white', U: 'blue', B: 'black', R: 'red', G: 'green' })[symbol])
      expect(options.flatMap((option: Card) => option.colors).sort()).toEqual([...expectedColors].sort())

      const color = options[0].colors[0]
      expect(tapBasicLandForMana([seat], createTurnState('upkeep'), 1, profile.id, color).ok)
        .toBe(true)
      expect(seat.manaCounters[color]).toBe(1)
      expect(land.rotation).toBe(90)
      expect(tapBasicLandForMana([seat], createTurnState(), 1, profile.id, color).ok).toBe(false)
    }
  })

  it('casts and resolves the supported sorcery front with its cost, timing, and a card-identity boundary', async () => {
    const profile = (await loadCommanderProfiles())
      .find((card) => card.name === 'Makindi Stampede // Makindi Mesas')!
    const spell = getCardSpellDefinition(profile)!
    const caster = createSeat(1, [profile])
    const opponent = createSeat(2)
    const friendly = {
      id: 'friendly-creature',
      ownerSeatId: 1,
      controllerSeatId: 1,
      name: 'Friendly creature',
      type_line: 'Creature',
      power: '2',
      toughness: '2',
      rotation: 0,
    }
    const opposing = {
      ...friendly,
      id: 'opposing-creature',
      ownerSeatId: 2,
      controllerSeatId: 2,
    }
    caster.battlefieldCards.push(friendly)
    opponent.battlefieldCards.push(opposing)
    const seats = [caster, opponent]
    const state = createTurnState('upkeep')

    expect(castSpell(seats, state, 1, profile.id, spell).ok).toBe(false)
    expect(caster.handCards).toHaveLength(1)
    state.step = 'precombatMain'
    caster.manaCounters.white = 4
    expect(castSpell(seats, state, 1, profile.id, spell).ok).toBe(false)
    expect(caster.handCards).toHaveLength(1)
    caster.manaCounters.white = 1
    caster.manaCounters.red = 4
    expect(castSpell(seats, state, 1, profile.id, spell).ok).toBe(false)
    expect(caster.handCards).toHaveLength(1)
    caster.manaCounters.white = 2
    caster.manaCounters.red = 3

    const cast = castSpell(seats, state, 1, profile.id, spell)
    expect(cast.ok).toBe(true)
    expect(caster.handCards).toHaveLength(0)
    expect(state.stack).toHaveLength(1)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(deriveCardCharacteristics(friendly, state.continuousEffects, seats, state))
      .toMatchObject({ power: 4, toughness: 4 })
    expect(deriveCardCharacteristics(opposing, state.continuousEffects, seats, state))
      .toMatchObject({ power: 2, toughness: 2 })

    // Card identity is name plus Oracle profile, not the instance id (a game
    // card gets a random id, #333): the same card under another id has the
    // same definition, and other Oracle text is another card.
    expect(getCardSpellDefinition({ ...profile, id: 'another-instance-id' })).toEqual(spell)
    expect(getCardSpellDefinition({ ...profile, id: 'unlisted-profile-near-miss',
      oracle_text: `${profile.oracle_text}\nThis card has other Oracle text.` })).toBeNull()
  })
})
