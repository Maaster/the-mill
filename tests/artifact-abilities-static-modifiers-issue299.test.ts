import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { initCatalogSqlJs as initSqlJs } from './support/catalog-sql-compat'
import { beforeAll, describe, expect, it } from 'vitest'
import { legacy } from './support/compiled'
import {
  getBattlefieldContinuousEffects,
  getCardActivatedAbilityDefinition,
  getCardRuleDefinition,
  getCardSpellDefinition,
  getCardSpellSummary,
  getMaximumHandSize,
} from '../server/card-rules.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { beginTurn, advanceCombatStep } from '../server/combat-rules.mjs'
import { castSpell } from '../server/rules-engine.mjs'
import { resolvePendingKeywordChoice, resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility } from '../server/rules-stack.mjs'
import { getManaPayment } from '../server/rules-mana.mjs'
import { destroyPermanentForRules } from '../server/rules-state.mjs'

const cohortNames = [
  'Cursed Rack',
  'Encroaching Mycosynth',
  'Imi Statue',
  'Inspiring Statuary',
  'Manascape Refractor',
  'Mycosynth Lattice',
  'Necrogen Censer',
  "Peter Parker's Camera",
  'Sculpting Steel',
  'Shriekhorn',
  'Time Sieve',
]
const fixtureNames = ['Forest', 'Grizzly Bears']
const preferredCardIds: Record<string, string> = {
  'Cursed Rack': '28cbcab8-5593-4ef0-8689-77e71fb1c41a',
  'Encroaching Mycosynth': '65a2fcc9-2317-48a1-a5eb-234fb3300364',
  'Imi Statue': '91c33332-8a72-4b81-a8e9-a73aaac6013c',
  'Inspiring Statuary': '0df38640-e06d-4776-9c25-99d04cd3c1a6',
  'Manascape Refractor': '7f164226-99e4-474e-a67d-b3fbff015a64',
  'Mycosynth Lattice': '188dfd03-010b-48ca-b0a3-dd9d77947215',
  'Necrogen Censer': '4f707119-ede9-4697-b723-d6cea96e6f2b',
  "Peter Parker's Camera": '47875dff-c046-4cb0-b1e3-f926cbe25b59',
  'Sculpting Steel': '32839d7e-bbd0-4a7a-b1f0-2c32fe1634f2',
  Shriekhorn: 'bb41269f-007d-43ba-a682-d3929cc69696',
  'Time Sieve': '2b86e588-86f1-4b65-9e84-522f9cae9997',
}

type Card = Record<string, any>
type Seat = Record<string, any>
type State = Record<string, any>

let cards = new Map<string, Card>()

function createSeat(id = 1): Seat {
  return {
    id,
    resumeToken: `seat-${id}`,
    lifeTotal: 40,
    mainDeck: Array.from({ length: 10 }, (_, index) => ({
      id: `library-${id}-${index}`,
      name: `Library card ${index + 1}`,
      type_line: 'Sorcery',
      cmc: 1,
    })),
    handCards: [],
    battlefieldCards: [],
    graveyardCards: [],
    exileCards: [],
    manaCounters: { white: 20, blue: 20, black: 20, red: 20, green: 20, colorless: 20 },
    snowManaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    restrictedManaCounters: {},
  }
}

function createState(): State {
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
  }
}

function cardFromProfile(name: string, overrides: Card = {}): Card {
  const card = cards.get(name)
  if (!card) throw new Error(`Missing local Commander-legal profile for ${name}`)
  return { ...structuredClone(card), ...overrides }
}

function cardOnBattlefield(name: string, overrides: Card = {}): Card {
  return { ...cardFromProfile(name), ownerSeatId: 1, rotation: 0, ...overrides }
}

async function loadCommanderLegalProfiles() {
  const SQL = await initSqlJs()
  const database = new SQL.Database()
  const names = [...cohortNames, ...fixtureNames]
  const escapedNames = names.map((name) => `'${name.replaceAll("'", "''")}'`).join(', ')
  const rows = database.exec(`
    SELECT id, name, type_line, cmc, mana_cost, colors, keywords, keyword_values,
      keyword_costs, oracle_text, produced_mana, card_faces, legalities
    FROM cards WHERE name IN (${escapedNames})
  `)[0]?.values ?? []
  const profiles = new Map<string, Set<string>>()
  const loadedCards = new Map<string, Card>()
  for (const row of rows) {
    const [
      id, name, typeLine, cmc, manaCost, colors, keywords, keywordValues,
      keywordCosts, oracleText, producedMana, faceData, legalities,
    ] = row as Array<string | number | null>
    if (JSON.parse(String(legalities ?? '{}')).commander !== 'legal') continue
    const cardName = String(name)
    const faces = JSON.parse(String(faceData ?? '[]'))
    const profile = String(oracleText ?? faces.map((face: Card) =>
      face.oracle_text ?? '').join(' // '))
    const existing = profiles.get(cardName) ?? new Set<string>()
    existing.add(profile)
    profiles.set(cardName, existing)
    if (preferredCardIds[cardName] && preferredCardIds[cardName] !== String(id)) continue
    if (loadedCards.has(cardName)) continue
    loadedCards.set(cardName, {
      id: String(id),
      name: cardName,
      type_line: String(typeLine ?? ''),
      cmc: Number(cmc ?? 0),
      mana_cost: String(manaCost ?? ''),
      colors: JSON.parse(String(colors ?? '[]')),
      keywords: JSON.parse(String(keywords ?? '[]')),
      keywordValues: JSON.parse(String(keywordValues ?? '{}')),
      keywordCosts: JSON.parse(String(keywordCosts ?? '{}')),
      oracle_text: profile,
      produced_mana: JSON.parse(String(producedMana ?? '[]')),
      card_faces: faces,
    })
  }
  database.close()
  return { profiles, loadedCards }
}

beforeAll(async () => {
  const loaded = await loadCommanderLegalProfiles()
  cards = loaded.loadedCards
})

describe('artifact abilities and static modifiers issue 299', () => {
  it('loads every requested Commander-legal Oracle profile from the local catalog', async () => {
    const { profiles } = await loadCommanderLegalProfiles()
    expect([...profiles.keys()].filter((name) => cohortNames.includes(name)).sort())
      .toEqual([...cohortNames].sort())
    expect(cohortNames.every((name) => profiles.get(name)?.size === 1)).toBe(true)
    const expectedManaCosts: Record<string, Card> = {
      'Cursed Rack': { generic: 4 },
      'Encroaching Mycosynth': { generic: 3, blue: 1 },
      'Imi Statue': { generic: 3 },
      'Inspiring Statuary': { generic: 3 },
      'Manascape Refractor': { generic: 3 },
      'Mycosynth Lattice': { generic: 6 },
      'Necrogen Censer': { generic: 3 },
      "Peter Parker's Camera": { generic: 1 },
      'Sculpting Steel': { generic: 3 },
      Shriekhorn: { generic: 1 },
      'Time Sieve': { blue: 1, black: 1 },
    }
    for (const [name, manaCost] of Object.entries(expectedManaCosts)) {
      expect(getCardSpellDefinition(cardFromProfile(name))?.manaCost, name).toEqual(manaCost)
    }
  })

  it('applies Cursed Rack only to its chosen opponent', () => {
    const rack = cardFromProfile('Cursed Rack', { ownerSeatId: 1 })
    const seats = [createSeat(), createSeat(2), createSeat(3)]
    const state = createState()
    seats[0].handCards.push(rack)

    expect(getCardRuleDefinition(rack)?.maximumHandSizeForChosenPlayer).toBe(4)
    expect(getMaximumHandSize(seats, 1)).toBe(7)
    expect(castSpell(seats, state, 1, rack.id, getCardSpellDefinition(rack)).ok).toBe(true)
    expect(resolveTopOfStack(seats, state)).toMatchObject({
      ok: true,
      pendingKeywordChoice: true,
    })
    expect(state.pendingKeywordChoice).toMatchObject({
      kind: 'effect-decision',
      decision: { type: 'choosePlayer', options: [expect.objectContaining({ seatId: 2 }),
        expect.objectContaining({ seatId: 3 })] },
    })
    expect(resolvePendingKeywordChoice(seats, state, 1, { seatId: 3 }).ok).toBe(true)
    expect(seats[0].battlefieldCards).toContainEqual(expect.objectContaining({
      id: rack.id,
      chosenOpponentSeatId: 3,
    }))
    expect(getMaximumHandSize(seats, 2)).toBe(7)
    expect(getMaximumHandSize(seats, 3)).toBe(4)
  })

  it('applies Encroaching Mycosynth and Mycosynth Lattice characteristics by zone and controller', () => {
    const encroaching = cardOnBattlefield('Encroaching Mycosynth')
    const controllerPermanent = cardFromProfile('Grizzly Bears', {
      id: 'controlled-creature',
      ownerSeatId: 1,
    })
    const opponentPermanent = cardFromProfile('Grizzly Bears', {
      id: 'opponent-creature',
      ownerSeatId: 2,
    })
    const handCard = cardFromProfile('Grizzly Bears', { id: 'hand-creature' })
    handCard.ownerSeatId = 1
    const encroachingSeats = [createSeat(), createSeat(2)]
    encroachingSeats[0].battlefieldCards.push(encroaching, controllerPermanent)
    encroachingSeats[1].battlefieldCards.push(opponentPermanent)
    encroachingSeats[0].handCards.push(handCard)
    const encroachingEffects = getBattlefieldContinuousEffects(encroachingSeats)

    expect(deriveCardCharacteristics(
      controllerPermanent, encroachingEffects, encroachingSeats, createState(),
    ).typeLine).toContain('Artifact')
    expect(deriveCardCharacteristics(
      opponentPermanent, encroachingEffects, encroachingSeats, createState(),
    ).typeLine).not.toContain('Artifact')
    expect(deriveCardCharacteristics(
      handCard, encroachingEffects, encroachingSeats, createState(),
    ).typeLine).toContain('Artifact')

    const lattice = cardOnBattlefield('Mycosynth Lattice')
    encroachingSeats[1].battlefieldCards.push(lattice)
    const latticeEffects = getBattlefieldContinuousEffects(encroachingSeats)
    const spellSnapshot = cardFromProfile('Grizzly Bears', {
      id: 'stack-creature',
      type_line: 'Creature — Bear',
      colors: ['G'],
    })
    expect(deriveCardCharacteristics(
      opponentPermanent, latticeEffects, encroachingSeats, createState(),
    ).typeLine).toContain('Artifact')
    expect(deriveCardCharacteristics(
      handCard, latticeEffects, encroachingSeats, createState(),
    ).colors).toEqual([])
    expect(deriveCardCharacteristics(
      spellSnapshot, latticeEffects, encroachingSeats, createState(),
    ).colors).toEqual([])
  })

  it('lets Mycosynth Lattice make every player’s mana usable for any colored cost', () => {
    const first = createSeat()
    const second = createSeat(2)
    first.manaCounters = { white: 0, blue: 0, black: 0, red: 1, green: 0, colorless: 0 }
    const lattice = cardOnBattlefield('Mycosynth Lattice', { ownerSeatId: 2 })
    second.battlefieldCards.push(lattice)

    expect(getManaPayment(first, { blue: 1 }, undefined, false, false, [first, second]))
      .toMatchObject({ red: 1, blue: 0 })
    expect(getManaPayment(first, { blue: 1 })).toBeNull()
  })

  it('grants Inspiring Statuary improvise only to nonartifact spells and allows casting with artifacts', () => {
    const seat = createSeat()
    const state = createState()
    const statuary = cardOnBattlefield('Inspiring Statuary')
    const rock = cardOnBattlefield('Mycosynth Lattice', {
      id: 'improvise-rock',
      name: 'Artifact mana source',
      oracle_text: '',
    })
    const spell = cardFromProfile('Grizzly Bears', {
      id: 'improvise-spell',
      ownerSeatId: 1,
      type_line: 'Creature — Bear',
      mana_cost: '{2}{U}',
      cmc: 3,
      colors: ['U'],
      keywords: [],
      card_faces: [],
    })
    seat.battlefieldCards.push(statuary, rock)
    seat.handCards.push(spell)
    seat.manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 1, colorless: 20 }

    expect(getCardSpellSummary(spell, [seat], state, 1)?.improvise).toBe(true)
    const spellDefinition = getCardSpellDefinition(spell)
    expect(spellDefinition?.manaCost).toEqual({ generic: 1, green: 1 })
    expect(getManaPayment(seat, { green: 1 })).not.toBeNull()
    const cast = castSpell(
      [seat],
      state,
      1,
      spell.id,
      spellDefinition,
      {},
      [],
      { improviseCardIds: [rock.id] },
    )
    expect(cast.ok, cast.error).toBe(true)
    expect(rock.rotation).toBe(90)

    const artifactSpell = cardFromProfile('Sculpting Steel', { ownerSeatId: 1 })
    expect(getCardSpellSummary(artifactSpell, [seat], state, 1)?.improvise).toBeUndefined()
  })

  it('keeps Imi Statue’s artifact untap limit active while the Statue is tapped', () => {
    const statue = cardOnBattlefield('Imi Statue', { rotation: 90 })
    const firstArtifact = cardFromProfile('Mycosynth Lattice', {
      id: 'tapped-artifact-1',
      rotation: 90,
    })
    const secondArtifact = cardFromProfile('Mycosynth Lattice', {
      id: 'tapped-artifact-2',
      rotation: 90,
    })
    const tappedCreature = cardFromProfile('Grizzly Bears', {
      id: 'tapped-creature',
      rotation: 90,
    })
    const seats = [createSeat(), createSeat(2)]
    seats[0].battlefieldCards.push(statue)
    seats[1].battlefieldCards.push(firstArtifact, secondArtifact, tappedCreature)

    const untap = beginTurn(seats, createState(), 2)
    expect(untap.optionalUntapCardIds).toEqual(expect.arrayContaining([
      firstArtifact.id,
      secondArtifact.id,
    ]))
    expect(untap.optionalUntapCardIds).not.toContain(tappedCreature.id)
    expect(advanceCombatStep(seats, untap).error).toMatch(/no more than 1 artifact/)
    expect(advanceCombatStep(seats, untap, [], [secondArtifact.id]).ok).toBe(true)
  })

  it('copies activated abilities from battlefield lands with any-color activation payment', () => {
    const refractor = cardOnBattlefield('Manascape Refractor')
    expect(getCardSpellDefinition(refractor)?.entersTapped).toBe(true)
    const port = {
      id: 'rishadan-port',
      name: 'Rishadan Port',
      type_line: 'Land',
      oracle_text: '{T}: Add {C}.\n{G}, {T}: Tap target land.',
      mana_cost: '',
      keywords: [],
      card_faces: [],
      produced_mana: ['C'],
      ownerSeatId: 2,
      rotation: 0,
    }
    const targetLand = cardFromProfile('Forest', { id: 'port-target', ownerSeatId: 1 })
    const seats = [createSeat(), createSeat(2)]
    seats[0].battlefieldCards.push(refractor)
    seats[0].battlefieldCards.push(targetLand)
    seats[1].battlefieldCards.push(port)

    const copiedAbilities = getCardActivatedAbilityDefinition(refractor, seats)?.activatedAbilities ?? []
    const isTapTargetLand = (ability: Card) =>
      ability.targetFilter === 'land'
      && ability.instructions?.some((inst: { program?: { op?: string }[] }) =>
        inst.program?.some((step) => step.op === 'tap')) === true
    const copiedTapAbilityIndex = copiedAbilities.findIndex((ability: Card) =>
      isTapTargetLand(ability) && ability.manaAsAnyColor === true
        && ability.manaCost?.green === 1)
    expect(copiedTapAbilityIndex).toBeGreaterThanOrEqual(0)
    seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 1, green: 0, colorless: 0 }
    const activation = activateLandAbility(
      seats, createState(), 1, refractor.id, copiedTapAbilityIndex, targetLand.id,
    )
    expect(activation.ok, activation.error).toBe(true)
    expect(seats[0].manaCounters.red).toBe(0)

    seats[1].battlefieldCards.splice(seats[1].battlefieldCards.indexOf(port), 1)
    seats[1].graveyardCards.push(port)
    expect((getCardActivatedAbilityDefinition(refractor, seats)?.activatedAbilities ?? []).some(isTapTargetLand))
      .toBe(false)
  })

  it('sets the printed starting counters and activated abilities for Censer, Camera, and Shriekhorn', () => {
    const expected = [
      ['Necrogen Censer', 'chargeCounters', 2],
      ["Peter Parker's Camera", 'filmCounters', 3],
      ['Shriekhorn', 'chargeCounters', 3],
    ] as const
    for (const [name, counterField, amount] of expected) {
      const card = cardOnBattlefield(name)
      expect(getCardSpellDefinition(card)?.entryCounters).toContainEqual({
        counterType: counterField === 'filmCounters' ? 'film' : 'charge',
        amount,
      })
      expect(getCardActivatedAbilityDefinition(card)?.activatedAbilities?.length).toBeGreaterThan(0)
    }
  })

  it('resolves Censer and Shriekhorn activations and copies a controlled ability with the Camera', () => {
    const seat = createSeat()
    const opponent = createSeat(2)
    const seats = [seat, opponent]
    const state = createState()
    const censer = cardOnBattlefield('Necrogen Censer', { chargeCounters: 2 })
    const horn = cardOnBattlefield('Shriekhorn', { chargeCounters: 3 })
    seat.battlefieldCards.push(censer, horn)

    expect(activateLandAbility(seats, state, 1, censer.id, 0,
      undefined, undefined, 2).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(opponent.lifeTotal).toBe(38)
    expect(censer.chargeCounters).toBe(1)

    expect(activateLandAbility(seats, state, 1, horn.id, 0,
      undefined, undefined, 2).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(opponent.mainDeck).toHaveLength(8)
    expect(opponent.graveyardCards).toHaveLength(2)
    expect(horn.chargeCounters).toBe(2)

    const camera = cardOnBattlefield("Peter Parker's Camera", { filmCounters: 3 })
    const sieve = cardOnBattlefield('Time Sieve')
    const sacrifices = Array.from({ length: 5 }, (_, index) =>
      cardFromProfile('Mycosynth Lattice', {
        id: `camera-sieve-sacrifice-${index}`,
        name: `Camera sacrifice ${index + 1}`,
        ownerSeatId: 1,
      }))
    seat.battlefieldCards.push(camera, sieve, ...sacrifices)
    seat.manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 2 }
    expect(activateLandAbility(seats, state, 1, sieve.id, 0,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      sacrifices.map((card) => card.id)).ok).toBe(true)
    const sieveAbilityId = state.stack.at(-1)?.id
    expect(typeof sieveAbilityId).toBe('string')
    expect(activateLandAbility(seats, state, 1, camera.id, 0,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      undefined, undefined, sieveAbilityId).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(state.stack).toHaveLength(2)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(state.extraTurnSeatIds).toEqual([1, 1])
    expect(camera.filmCounters).toBe(2)
  })

  it('sacrifices five artifacts to Time Sieve and schedules an extra turn', () => {
    const seat = createSeat()
    const state = createState()
    const sieve = cardOnBattlefield('Time Sieve')
    const sacrifices = Array.from({ length: 5 }, (_, index) =>
      cardFromProfile('Mycosynth Lattice', {
        id: `sieve-sacrifice-${index}`,
        name: `Artifact ${index + 1}`,
        ownerSeatId: 1,
      }))
    seat.battlefieldCards.push(sieve, ...sacrifices)

    const activation = activateLandAbility(
      [seat],
      state,
      1,
      sieve.id,
      0,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      sacrifices.map((card) => card.id),
    )
    expect(activation.ok, activation.error).toBe(true)
    expect(seat.battlefieldCards).not.toEqual(expect.arrayContaining(sacrifices))
    expect(resolveTopOfStack([seat], state).ok).toBe(true)
    expect(state.extraTurnSeatIds).toContain(1)
  })

  it('chooses a battlefield artifact as Sculpting Steel enters and restores the copy when it leaves', () => {
    const seat = createSeat()
    const state = createState()
    const steel = cardFromProfile('Sculpting Steel', { ownerSeatId: 1 })
    const sieve = cardOnBattlefield('Time Sieve')
    seat.handCards.push(steel)
    seat.battlefieldCards.push(sieve)

    const cast = castSpell([seat], state, 1, steel.id, getCardSpellDefinition(steel))
    expect(cast.ok, cast.error).toBe(true)
    expect(state.stack.at(-1)?.instructions).toContainEqual(expect.objectContaining({ type: 'effectProgram', entersAsCopyChoice: true }))
    expect(resolveTopOfStack([seat], state)).toMatchObject({ ok: true })
    expect(state.pendingKeywordChoice?.decision).toMatchObject({ type: 'chooseObjects', min: 0, max: 1,
      options: [expect.objectContaining({ id: sieve.id })] })
    expect(resolvePendingKeywordChoice([seat], state, 1, { value: sieve.id }).ok).toBe(true)
    expect(state.stack).toHaveLength(0)

    const copy = seat.battlefieldCards.find((card) => card.id === steel.id)
    expect(copy).toMatchObject({
      name: 'Time Sieve',
      type_line: sieve.type_line,
      sculptingSteelCopied: true,
    })
    expect(getCardActivatedAbilityDefinition(copy, [seat])?.activatedAbilities?.[0])
      .toMatchObject({ additionalPermanentCost: { action: 'sacrifice', filter: 'artifact', count: 5 } })

    expect(destroyPermanentForRules([seat], state, copy.id)).not.toBeNull()
    expect(seat.graveyardCards.find((card) => card.id === steel.id)).toMatchObject({
      name: 'Sculpting Steel',
      type_line: 'Artifact',
    })
  })
})
