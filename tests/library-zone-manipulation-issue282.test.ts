import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { initCatalogSqlJs as initSqlJs } from './support/catalog-sql-compat'
import { beforeAll, describe, expect, it } from 'vitest'
import { legacy } from './support/compiled'
import {
  getBattlefieldTriggeredAbilities,
  getCardActivatedAbilityDefinition,
  getCardRuleDefinition,
} from '../server/card-rules.mjs'
import {
  activateKeywordAbility,
  activateLandAbility,
  resolvePendingKeywordChoice,
  resolveTopOfStack,
} from '../server/rules-engine.mjs'

const cardNames = [
  'Bag of Tricks',
  "Belbe's Portal",
  'Crystal Shard',
  'Didgeridoo',
  'Dragon Arch',
  'Erratic Portal',
  'Folio of Fancies',
  'Glasses of Urza',
  'Keening Stone',
  'Obelisk of Undoing',
  'Proteus Staff',
  'Quicksilver Amulet',
  'Rishadan Pawnshop',
  'Riverchurn Monument',
  'Scroll of Fate',
  'Soldevi Digger',
  'Tel-Jilad Stylus',
  'Thran Temporal Gateway',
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
    `)[0]?.values ?? []
    for (const row of rows) {
      const [
        name, typeLine, cmc, manaCost, colors, keywords, keywordValues,
        keywordCosts, oracleText, producedMana, cardFaces,
      ] = row as [string, string, number, string, string, string, string, string, string, string, string]
      if (catalogCards.has(name)) continue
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

function createSeat(id = 1): any {
  return {
    id,
    resumeToken: `seat-${id}`,
    isEliminated: false,
    lifeTotal: 40,
    mainDeck: [] as ReturnType<typeof createCard>[],
    deckCount: 0,
    handCards: [] as ReturnType<typeof createCard>[],
    handCount: 0,
    manaCounters: { white: 20, blue: 20, black: 20, red: 20, green: 20, colorless: 20 },
    battlefieldCards: [] as ReturnType<typeof createCard>[],
    battlefieldCount: 0,
    graveyardCards: [] as ReturnType<typeof createCard>[],
    graveyardCount: 0,
    exileCards: [] as ReturnType<typeof createCard>[],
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
    passedPrioritySeatIds: [] as number[],
    stack: [] as Record<string, unknown>[],
    continuousEffects: [] as Record<string, unknown>[],
    replacementEffects: [] as Record<string, unknown>[],
  }
}

function createCard(
  id: string,
  name: string,
  type_line: string,
  cmc = 0,
  options: Record<string, unknown> = {},
): any {
  return {
    id,
    ownerSeatId: 1,
    name,
    type_line,
    mana_cost: '',
    cmc,
    colors: [],
    keywords: [],
    keywordValues: {},
    keywordCosts: {},
    produced_mana: [],
    oracle_text: '',
    scryfall_uri: `local:${name}`,
    card_faces: [],
    tokens: [],
    rotation: 0,
    x: 50,
    y: 50,
    ...options,
  }
}

function catalogCard(name: string, id = `source-${name}`, ownerSeatId = 1) {
  const data = catalogCards.get(name)
  if (!data) throw new Error(`Local catalog is missing ${name}.`)
  return createCard(id, name, data.type_line, data.cmc, {
    ...structuredClone(data),
    id,
    ownerSeatId,
    scryfall_uri: `local:${name}`,
  })
}

function activate(
  seats: ReturnType<typeof createSeat>[],
  state: ReturnType<typeof createTurnState>,
  source: ReturnType<typeof createCard>,
  options: {
    abilityIndex?: number
    targetCardId?: string
    xValue?: number
    targetSeatId?: number
    targetSeatIds?: number[]
  } = {},
) {
  return activateLandAbility(
    seats,
    state,
    source.ownerSeatId as number,
    source.id,
    options.abilityIndex ?? 0,
    options.targetCardId,
    options.xValue,
    options.targetSeatId,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    options.targetSeatIds,
  )
}

function activateExhaust(
  seats: ReturnType<typeof createSeat>[],
  state: ReturnType<typeof createTurnState>,
  source: ReturnType<typeof createCard>,
  targetSeatIds: number[],
) {
  return activateKeywordAbility(
    seats,
    state,
    source.ownerSeatId as number,
    source.id,
    'exhaust',
    undefined,
    getBattlefieldTriggeredAbilities,
    [],
    0,
    [],
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    targetSeatIds,
  )
}

describe('issue #282 library and zone manipulation', () => {
  it('has a local activated profile for every assigned card', () => {
    expect([...catalogCards.keys()].sort()).toEqual([...cardNames].sort())
    for (const name of cardNames) {
      const card = catalogCard(name)
      expect(card.oracle_text).not.toBe('')
      const abilities = getCardActivatedAbilityDefinition(card)?.activatedAbilities ?? []
      expect(abilities.length).toBeGreaterThan(0)
      expect(abilities.every((ability) => ability.sacrificeSource === false), name).toBe(true)
    }
    expect(getCardRuleDefinition(catalogCard('Riverchurn Monument'))?.keywordAbilities?.exhaust)
      .toMatchObject([{
        sacrificeSource: false,
        targetPlayerChoice: 'anyNumber',
        instructions: [expect.objectContaining({ type: 'effectProgram', targetSeatIds: 'targetSeats',
          program: expect.arrayContaining([expect.objectContaining({ op: 'mill', amount: { graveyardSize: 'subject' } })]) })],
      }])
  })

  it.each([
    ["Belbe's Portal", 'Creature — Zombie', { chosenCreatureType: 'Zombie' }],
    ['Didgeridoo', 'Artifact — Minotaur', {}],
    ['Dragon Arch', 'Creature — Human', { colors: ['R', 'W'] }],
    ['Quicksilver Amulet', 'Creature — Bear', {}],
    ['Thran Temporal Gateway', 'Legendary Artifact', {}],
  ])('puts an eligible %s hand card onto the battlefield', (name, typeLine, options) => {
    const seat = createSeat()
    const seats = [seat]
    const state = createTurnState()
    const source = catalogCard(name, `source-${name}`)
    Object.assign(source, options)
    const handCard = createCard(`hand-${name}`, 'Eligible card', typeLine, 3, options)
    source.ownerSeatId = seat.id
    seat.battlefieldCards.push(source)
    seat.handCards.push(handCard)
    seat.handCount = 1
    seat.battlefieldCount = 1

    expect(activate(seats, state, source).ok).toBe(true)
    expect(resolveTopOfStack(seats, state)).toMatchObject({
      ok: true,
      pendingKeywordChoice: true,
    })
    expect(state.pendingKeywordChoice?.decision?.options?.map((option: { id?: string; value?: string }) => option.id ?? option.value))
      .toContain(handCard.id)
    expect(resolvePendingKeywordChoice(seats, state, seat.id, { value: handCard.id }).ok).toBe(true)
    expect(seat.handCards).toHaveLength(0)
    expect(seat.battlefieldCards).toContainEqual(expect.objectContaining({ id: handCard.id }))
    expect(seat.battlefieldCards).toContainEqual(expect.objectContaining({ id: source.id }))
  })

  it('manifests a selected card from Scroll of Fate and permits declining optional hand choices', () => {
    const seat = createSeat()
    const seats = [seat]
    const state = createTurnState()
    const scroll = catalogCard('Scroll of Fate', 'scroll')
    const instant = createCard('scroll-instant', 'Instant card', 'Instant')
    seat.battlefieldCards.push(scroll)
    seat.handCards.push(instant)
    expect(activate(seats, state, scroll).ok).toBe(true)
    // The only card in hand is manifested without a prompt.
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(state.pendingKeywordChoice ?? null).toBeNull()
    expect(seat.battlefieldCards).toContainEqual(expect.objectContaining({
      id: instant.id,
      isManifestedFaceDown: true,
    }))

    const portalState = createTurnState()
    const portal = catalogCard("Belbe's Portal", 'portal')
    portal.chosenCreatureType = 'Zombie'
    const zombie = createCard('zombie', 'Zombie', 'Creature — Zombie', 3)
    seat.battlefieldCards.push(portal)
    seat.handCards.push(zombie)
    expect(activate(seats, portalState, portal).ok).toBe(true)
    expect(resolveTopOfStack(seats, portalState).ok).toBe(true)
    expect(resolvePendingKeywordChoice(seats, portalState, 1, { value: 'decline' }).ok).toBe(true)
    expect(seat.handCards).toContainEqual(expect.objectContaining({ id: zombie.id }))
    expect(seat.battlefieldCards).not.toContainEqual(expect.objectContaining({ id: zombie.id }))
  })

  it.each([
    ['Crystal Shard', 0],
    ['Crystal Shard', 1],
    ['Erratic Portal', 0],
  ])('returns a creature with %s ability %i when its controller declines payment', (name, abilityIndex) => {
    const controller = createSeat()
    const opponent = createSeat(2)
    const seats = [controller, opponent]
    const state = createTurnState()
    const source = catalogCard(name, `source-${name}-${abilityIndex}`)
    const target = createCard('target-creature', 'Target creature', 'Creature — Bear', 2, {
      ownerSeatId: opponent.id,
    })
    controller.battlefieldCards.push(source)
    opponent.battlefieldCards.push(target)

    expect(activate(seats, state, source, {
      abilityIndex,
      targetCardId: target.id,
    }).ok).toBe(true)
    expect(resolveTopOfStack(seats, state)).toMatchObject({
      ok: true,
      pendingKeywordChoice: true,
      turnState: { pendingKeywordChoice: { kind: 'effect-decision',
        decision: { type: 'payCost', chooserSeatId: opponent.id } } },
    })
    expect(resolvePendingKeywordChoice(seats, state, opponent.id, { value: 'decline' }).ok).toBe(true)
    expect(opponent.handCards).toContainEqual(expect.objectContaining({ id: target.id }))
  })

  it('draws for each player and mills each opponent using Folio of Fancies', () => {
    const controller = createSeat()
    const opponentA = createSeat(2)
    const opponentB = createSeat(3)
    const seats = [controller, opponentA, opponentB]
    const state = createTurnState()
    const folio = catalogCard('Folio of Fancies', 'folio')
    controller.battlefieldCards.push(folio)
    for (const seat of seats) {
      seat.mainDeck = [1, 2, 3].map((number) =>
        createCard(`${seat.id}-draw-${number}`, `Draw ${number}`, 'Sorcery'))
    }
    expect(activate(seats, state, folio, { xValue: 2 }).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats.map((seat) => seat.handCards.length)).toEqual([2, 2, 2])

    const millState = createTurnState()
    const millFolio = catalogCard('Folio of Fancies', 'folio-mill')
    controller.battlefieldCards.push(millFolio)
    opponentA.handCards = [createCard('a1', 'A1', 'Instant'), createCard('a2', 'A2', 'Instant')]
    opponentB.handCards = [createCard('b1', 'B1', 'Instant')]
    opponentA.mainDeck = [createCard('a-mill-1', 'A mill 1', 'Sorcery'),
      createCard('a-mill-2', 'A mill 2', 'Sorcery')]
    opponentB.mainDeck = [createCard('b-mill-1', 'B mill 1', 'Sorcery')]
    expect(activate(seats, millState, millFolio, { abilityIndex: 1 }).ok).toBe(true)
    expect(resolveTopOfStack(seats, millState).ok).toBe(true)
    expect(opponentA.graveyardCards).toHaveLength(2)
    expect(opponentB.graveyardCards).toHaveLength(1)
  })

  it('privately exposes a target player hand and mills by the target graveyard size', () => {
    const controller = createSeat()
    const opponent = createSeat(2)
    const seats = [controller, opponent]
    const glassesState = createTurnState()
    const glasses = catalogCard('Glasses of Urza', 'glasses')
    const hiddenOne = createCard('hidden-one', 'Hidden one', 'Instant')
    const hiddenTwo = createCard('hidden-two', 'Hidden two', 'Creature — Rogue')
    controller.battlefieldCards.push(glasses)
    opponent.handCards = [hiddenOne, hiddenTwo]

    expect(activate(seats, glassesState, glasses, { targetSeatId: opponent.id }).ok).toBe(true)
    expect(resolveTopOfStack(seats, glassesState)).toMatchObject({ ok: true })
    expect(glassesState.pendingKeywordChoice).toMatchObject({ chooserSeatId: 1, decision: { type: 'look' } })
    expect(glassesState.pendingKeywordChoice?.decision?.cards?.map((card) => card.name))
      .toEqual(['Hidden one', 'Hidden two'])
    expect(resolvePendingKeywordChoice(seats, glassesState, 1, { value: 'done' }).ok).toBe(true)
    expect(glassesState.stack).toHaveLength(0)

    const millState = createTurnState()
    const keeningStone = catalogCard('Keening Stone', 'keening')
    controller.battlefieldCards.push(keeningStone)
    opponent.graveyardCards = [
      createCard('old-1', 'Old 1', 'Sorcery'),
      createCard('old-2', 'Old 2', 'Sorcery'),
    ]
    opponent.mainDeck = [1, 2, 3].map((number) =>
      createCard(`keening-${number}`, `Keening ${number}`, 'Sorcery'))
    expect(activate(seats, millState, keeningStone, { targetSeatId: opponent.id }).ok).toBe(true)
    expect(resolveTopOfStack(seats, millState).ok).toBe(true)
    expect(opponent.graveyardCards).toHaveLength(4)
    expect(opponent.mainDeck).toHaveLength(1)
  })

  it('rolls for Bag of Tricks and resolves Proteus Staff bottom-order choices', () => {
    const seat = createSeat()
    const seats = [seat]
    const bagState = createTurnState()
    const bag = catalogCard('Bag of Tricks', 'bag')
    seat.battlefieldCards.push(bag)
    seat.mainDeck = Array.from({ length: 8 }, (_, index) =>
      createCard(`bag-${index + 1}`, `Creature ${index + 1}`, 'Creature — Beast', index + 1))
    expect(activate(seats, bagState, bag).ok).toBe(true)
    expect(resolveTopOfStack(seats, bagState).ok).toBe(true)
    expect(seat.battlefieldCards.filter((card) => card.id.startsWith('bag-'))).toHaveLength(1)
    expect(seat.mainDeck).toHaveLength(7)
    expect(seat.deckCount).toBe(7)

    const staffState = createTurnState()
    const staff = catalogCard('Proteus Staff', 'staff')
    const target = createCard('staff-target', 'Target', 'Creature — Wizard', 2)
    const fillerBottom = createCard('staff-bottom', 'Bottom filler', 'Sorcery')
    const revealedOne = createCard('staff-one', 'Revealed one', 'Instant')
    const revealedTwo = createCard('staff-two', 'Revealed two', 'Sorcery')
    const revealedThree = createCard('staff-three', 'Revealed three', 'Instant')
    const revealedCreature = createCard('staff-creature', 'Revealed creature', 'Creature — Drake', 4)
    seat.battlefieldCards.push(staff, target)
    seat.mainDeck = [fillerBottom, revealedCreature, revealedOne, revealedTwo, revealedThree]
    expect(activate(seats, staffState, staff, { targetCardId: target.id }).ok).toBe(true)
    expect(resolveTopOfStack(seats, staffState)).toMatchObject({ ok: true, pendingKeywordChoice: true })
    expect(staffState.pendingKeywordChoice?.decision?.type).toBe('orderObjects')
    const initialOrder = staffState.pendingKeywordChoice?.decision?.options?.map((card: any) => card.id) ?? []
    expect(initialOrder).toHaveLength(3)
    const [first, second] = initialOrder
    // Listed top to bottom: the last card ends up on the bottom.
    expect(resolvePendingKeywordChoice(seats, staffState, 1,
      { values: [initialOrder[2], second, first] }).ok).toBe(true)
    expect(staffState.stack).toHaveLength(0)
    expect(seat.battlefieldCards).toContainEqual(expect.objectContaining({ id: revealedCreature.id }))
    expect(seat.mainDeck.slice(0, 5).map((card) => card.id))
      .toEqual([first, second, initialOrder[2], target.id, fillerBottom.id])
  })

  it('moves cards through the graveyard, hand, and owner library with the matching artifacts', () => {
    const seat = createSeat()
    const opponent = createSeat(2)
    const seats = [seat, opponent]

    const diggerState = createTurnState()
    const digger = catalogCard('Soldevi Digger', 'digger')
    const graveBottom = createCard('grave-bottom', 'Grave bottom', 'Sorcery')
    const graveTop = createCard('grave-top', 'Grave top', 'Sorcery')
    const existingLibraryCard = createCard('library-card', 'Library card', 'Sorcery')
    seat.battlefieldCards.push(digger)
    seat.graveyardCards = [graveBottom, graveTop]
    seat.graveyardCount = seat.graveyardCards.length
    seat.mainDeck.push(existingLibraryCard)
    seat.deckCount = seat.mainDeck.length
    expect(activate(seats, diggerState, digger).ok).toBe(true)
    expect(resolveTopOfStack(seats, diggerState).ok).toBe(true)
    expect(seat.mainDeck.map((card) => card.id)).toEqual([graveTop.id, existingLibraryCard.id])
    expect(seat.graveyardCount).toBe(seat.graveyardCards.length)
    expect(seat.deckCount).toBe(seat.mainDeck.length)

    const obeliskState = createTurnState()
    const obelisk = catalogCard('Obelisk of Undoing', 'obelisk')
    const returned = createCard('obelisk-target', 'Owned permanent', 'Artifact')
    seat.battlefieldCards.push(obelisk, returned)
    expect(activate(seats, obeliskState, obelisk, { targetCardId: returned.id }).ok).toBe(true)
    expect(resolveTopOfStack(seats, obeliskState).ok).toBe(true)
    expect(seat.handCards).toContainEqual(expect.objectContaining({ id: returned.id }))

    const pawnshopState = createTurnState()
    const pawnshop = catalogCard('Rishadan Pawnshop', 'pawnshop')
    const shuffled = createCard('pawnshop-target', 'Shuffled permanent', 'Artifact')
    seat.battlefieldCards.push(pawnshop, shuffled)
    expect(activate(seats, pawnshopState, pawnshop, { targetCardId: shuffled.id }).ok).toBe(true)
    expect(resolveTopOfStack(seats, pawnshopState).ok).toBe(true)
    expect(seat.battlefieldCards).not.toContainEqual(expect.objectContaining({ id: shuffled.id }))
    expect(seat.mainDeck).toContainEqual(expect.objectContaining({ id: shuffled.id }))

    const stylusState = createTurnState()
    const stylus = catalogCard('Tel-Jilad Stylus', 'stylus')
    const ownedBySeat = createCard('stylus-target', 'Owned by controller', 'Artifact', 0, {
      ownerSeatId: seat.id,
    })
    seat.battlefieldCards.push(stylus)
    opponent.battlefieldCards.push(ownedBySeat)
    expect(activate(seats, stylusState, stylus, { targetCardId: ownedBySeat.id }).ok).toBe(true)
    expect(resolveTopOfStack(seats, stylusState).ok).toBe(true)
    expect(opponent.battlefieldCards).not.toContainEqual(expect.objectContaining({ id: ownedBySeat.id }))
    expect(seat.mainDeck).toContainEqual(expect.objectContaining({ id: ownedBySeat.id }))
  })

  it('mills any number of selected players with Riverchurn Monument activations', () => {
    const controller = createSeat()
    const opponentA = createSeat(2)
    const opponentB = createSeat(3)
    const seats = [controller, opponentA, opponentB]
    const normalState = createTurnState()
    const monument = catalogCard('Riverchurn Monument', 'monument')
    controller.battlefieldCards.push(monument)
    opponentA.mainDeck = [1, 2].map((number) =>
      createCard(`normal-a-${number}`, `Normal A ${number}`, 'Sorcery'))
    opponentB.mainDeck = [1, 2].map((number) =>
      createCard(`normal-b-${number}`, `Normal B ${number}`, 'Sorcery'))
    expect(activate(seats, normalState, monument, { targetSeatIds: [2, 3] }).ok).toBe(true)
    expect(resolveTopOfStack(seats, normalState).ok).toBe(true)
    expect(opponentA.graveyardCards).toHaveLength(2)
    expect(opponentB.graveyardCards).toHaveLength(2)

    const exhaustState = createTurnState()
    const exhaustMonument = catalogCard('Riverchurn Monument', 'monument-exhaust')
    controller.battlefieldCards.push(exhaustMonument)
    opponentA.graveyardCards = [
      createCard('exhaust-old-a-1', 'Old A1', 'Sorcery'),
      createCard('exhaust-old-a-2', 'Old A2', 'Sorcery'),
    ]
    opponentB.graveyardCards = [createCard('exhaust-old-b', 'Old B', 'Sorcery')]
    opponentA.mainDeck = [1, 2].map((number) =>
      createCard(`exhaust-a-${number}`, `Exhaust A ${number}`, 'Sorcery'))
    opponentB.mainDeck = [1, 2].map((number) =>
      createCard(`exhaust-b-${number}`, `Exhaust B ${number}`, 'Sorcery'))
    expect(activateExhaust(seats, exhaustState, exhaustMonument, [2, 3]).ok).toBe(true)
    expect(resolveTopOfStack(seats, exhaustState).ok).toBe(true)
    expect(opponentA.graveyardCards).toHaveLength(4)
    expect(opponentB.graveyardCards).toHaveLength(2)
  })

  it('mills only still-legal Riverchurn Monument targets at resolution', () => {
    const controller = createSeat()
    const protectedOpponent = createSeat(2)
    const legalOpponent = createSeat(3)
    const seats = [controller, protectedOpponent, legalOpponent]
    const state = createTurnState()
    const monument = catalogCard('Riverchurn Monument', 'monument-target-legality')
    controller.battlefieldCards.push(monument)
    for (const seat of [protectedOpponent, legalOpponent]) {
      seat.mainDeck = [1, 2].map((number) =>
        createCard(`target-${seat.id}-${number}`, `Target ${seat.id} ${number}`, 'Sorcery'))
    }

    expect(activate(seats, state, monument, { targetSeatIds: [2, 3] }).ok).toBe(true)
    Object.assign(protectedOpponent, {
      protectionFromEverything: { activeFromTurnNumber: state.turnNumber },
    })
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(protectedOpponent.mainDeck).toHaveLength(2)
    expect(protectedOpponent.graveyardCards).toHaveLength(0)
    expect(legalOpponent.mainDeck).toHaveLength(0)
    expect(legalOpponent.graveyardCards).toHaveLength(2)
  })
})
