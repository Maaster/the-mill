import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { initCatalogSqlJs as initSqlJs } from './support/catalog-sql-compat'
import { describe, expect, it } from 'vitest'
import { legacy } from './support/compiled'
import { getCardLandRulesDefinition, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { playBasicLand } from '../server/rules-mana.mjs'
import { markSeatDamagedThisTurn } from '../server/rules-state.mjs'
import { activateLandAbility } from '../server/rules-stack.mjs'
import { resolvePendingKeywordChoice, resolveTopOfStack } from '../server/rules-resolution.mjs'

const hideawayNames = [
  "Clive's Hideaway",
  'Howltooth Hollow',
  'Mosswort Bridge',
  'Shelldock Isle',
  'Spinerock Knoll',
  'Windbrisk Heights',
]

type Card = any & { id: string; name: string; type_line: string }

function createSeat(id: number): any {
  return {
    id,
    resumeToken: `seat-${id}`,
    isEliminated: false,
    lifeTotal: 40,
    mainDeck: [] as Card[],
    deckCount: 0,
    handCards: [] as Card[],
    handCount: 0,
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    battlefieldCards: [] as Card[],
    graveyardCards: [] as Card[],
    graveyardCount: 0,
    exileCards: [] as Card[],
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
    stack: [] as Record<string, any>[],
    continuousEffects: [],
    replacementEffects: [],
    landPlayUsedThisTurn: false,
    attackedCardIdsThisTurn: [],
  }
}

function createCard(
  id: string,
  name: string,
  type_line: string,
  oracle_text = '',
  mana_cost = '',
  cmc = 0,
  power?: string,
  keywords: string[] = [],
): Card {
  return {
    id,
    ownerSeatId: 1,
    name,
    type_line,
    mana_cost,
    cmc,
    colors: [],
    keywords,
    keywordValues: {},
    keywordCosts: {},
    produced_mana: [],
    oracle_text,
    card_faces: [],
    tokens: [],
    scryfall_uri: `local:${name}`,
    imageUrl: '',
    rotation: 0,
    power,
    toughness: '5',
  }
}

async function getCatalogProfiles(names: string[]) {
  const SQL = await initSqlJs()
  const database = new SQL.Database()
  const placeholders = names.map(() => '?').join(', ')
  const statement = database.prepare(`
    SELECT id, name, type_line, mana_cost, cmc, colors, keywords, keyword_values,
      keyword_costs, oracle_text, produced_mana, card_faces, legalities
    FROM cards
    WHERE name IN (${placeholders})
    ORDER BY name, released_at
  `)
  statement.bind(names)
  const profiles: Card[] = []
  while (statement.step()) {
    const row = statement.getAsObject() as Record<string, any>
    if (JSON.parse(row.legalities || '{}').commander !== 'legal') continue
    profiles.push({
      ...row,
      colors: JSON.parse(row.colors || '[]'),
      keywords: JSON.parse(row.keywords || '[]'),
      keywordValues: JSON.parse(row.keyword_values || '{}'),
      keywordCosts: JSON.parse(row.keyword_costs || '{}'),
      produced_mana: JSON.parse(row.produced_mana || '[]'),
      card_faces: JSON.parse(row.card_faces || '[]'),
      ownerSeatId: 1,
      rotation: 0,
      scryfall_uri: `local:${row.name}`,
    })
  }
  statement.free()
  database.close()
  return profiles
}

function makeLinkedExile(source: Card, id = `exiled-${source.id}`) {
  return {
    ...createCard(id, 'Hideaway Spell', 'Sorcery', 'Draw a card.', '{10}', 10),
    isHideawayFaceDown: true,
    hideawaySourceCardId: source.id,
  }
}

function prepareActivation(name: string) {
  const seat = createSeat(1)
  const opponent = createSeat(2)
  const seats = [seat, opponent]
  const state = createTurnState()
  const profile = catalogProfiles.find((card) => card.name === name)!
  const land = {
    ...profile,
    id: `hideaway-${name}`,
    landRulesDefinition: getCardLandRulesDefinition(profile),
    hideawayCardId: `exiled-hideaway-${name}`,
  }
  const exiled = makeLinkedExile(land, land.hideawayCardId)
  seat.battlefieldCards.push(land)
  seat.exileCards.push(exiled)
  seat.exileCount = 1
  const mana = {
    "Clive's Hideaway": ['colorless', 2],
    'Howltooth Hollow': ['black', 1],
    'Mosswort Bridge': ['green', 1],
    'Shelldock Isle': ['blue', 1],
    'Spinerock Knoll': ['red', 1],
    'Windbrisk Heights': ['white', 1],
  }[name] as [keyof typeof seat.manaCounters, number]
  seat.manaCounters[mana[0]] = mana[1]
  return { seat, opponent, seats, state, land, exiled, mana }
}

let catalogProfiles: Card[] = []

describe('activated land Hideaway cohort', () => {
  it('compiles every Commander-legal local Oracle profile and preserves tapped entry', async () => {
    catalogProfiles = await getCatalogProfiles(hideawayNames)
    expect(new Set(catalogProfiles.map((card) => card.name))).toEqual(new Set(hideawayNames))
    for (const profile of catalogProfiles) {
      const definition = getCardLandRulesDefinition(profile)
      expect(definition, profile.name).not.toBeNull()
      expect(definition?.entry).toEqual(profile.name === "Clive's Hideaway"
        ? { kind: 'untapped' }
        : { kind: 'tapped' })
      expect(definition?.activatedAbilities).toHaveLength(1)
      expect(definition?.activatedAbilities?.[0]).toMatchObject({
        kind: 'ruleSequence',
        tapCost: true,
        instructions: [{ type: 'effectProgram', program: [{ op: 'grantHideawayPlay', source: 'source' }] }],
      })
    }
  })

  it('requires each exact condition boundary and pays the printed activation cost once', () => {
    const fixtures = hideawayNames.map((name) => prepareActivation(name))
    for (const { seat, opponent, state, land } of fixtures) {
      switch (land.name) {
        case "Clive's Hideaway":
          seat.battlefieldCards.push(...[1, 2, 3].map((index) =>
            createCard(`legendary-${index}`, 'Legendary Creature', 'Legendary Creature — Wizard', '', '', 2, '1')))
          expect(activateLandAbility([seat, opponent], state, seat.id, land.id, 0).ok).toBe(false)
          seat.battlefieldCards.push(
            createCard('legendary-4', 'Legendary Creature', 'Legendary Creature — Wizard', '', '', 2, '1'))
          break
        case 'Howltooth Hollow':
          opponent.handCards.push(createCard('hand-card', 'Hand Card', 'Sorcery'))
          expect(activateLandAbility([seat, opponent], state, seat.id, land.id, 0).ok).toBe(false)
          opponent.handCards = []
          break
        case 'Mosswort Bridge':
          seat.battlefieldCards.push(
            createCard('power-five-a', 'Creature A', 'Creature — Bear', '', '', 2, '5'),
            createCard('power-four-b', 'Creature B', 'Creature — Bear', '', '', 2, '4'),
          )
          expect(activateLandAbility([seat, opponent], state, seat.id, land.id, 0).ok).toBe(false)
          seat.battlefieldCards.push(createCard('power-one-c', 'Creature C', 'Creature — Bear', '', '', 2, '1'))
          break
        case 'Shelldock Isle':
          seat.mainDeck = Array.from({ length: 21 }, (_, index) => createCard(`library-${index}`, 'Card', 'Sorcery'))
          seat.deckCount = 21
          opponent.mainDeck = Array.from({ length: 21 }, (_, index) => createCard(`opponent-library-${index}`, 'Card', 'Sorcery'))
          expect(activateLandAbility([seat, opponent], state, seat.id, land.id, 0).ok).toBe(false)
          opponent.mainDeck.pop()
          break
        case 'Spinerock Knoll':
          markSeatDamagedThisTurn(state, opponent.id, 6)
          expect(activateLandAbility([seat, opponent], state, seat.id, land.id, 0).ok).toBe(false)
          expect(land.rotation).toBe(0)
          expect(seat.manaCounters.red).toBe(1)
          markSeatDamagedThisTurn(state, opponent.id, 1)
          break
        case 'Windbrisk Heights':
          state.attackedCreatureEntriesThisTurn = [
            { cardId: 'attacker-a', seatId: seat.id },
            { cardId: 'attacker-b', seatId: seat.id },
          ]
          expect(activateLandAbility([seat, opponent], state, seat.id, land.id, 0).ok).toBe(false)
          state.attackedCreatureEntriesThisTurn.push({ cardId: 'attacker-c', seatId: seat.id })
          break
      }
      const response = activateLandAbility([seat, opponent], state, seat.id, land.id, 0)
      expect(response, land.name).toMatchObject({ ok: true })
      expect(land.rotation).toBe(90)
      const relevantMana = land.name === "Clive's Hideaway"
        ? seat.manaCounters.colorless
        : seat.manaCounters[({
          'Howltooth Hollow': 'black',
          'Mosswort Bridge': 'green',
          'Shelldock Isle': 'blue',
          'Spinerock Knoll': 'red',
          'Windbrisk Heights': 'white',
        } as Record<string, keyof typeof seat.manaCounters>)[land.name]]
      expect(relevantMana).toBe(0)
      expect(activateLandAbility([seat, opponent], state, seat.id, land.id, 0).ok).toBe(false)
    }
  })

  // RV45 (602.2, 609.3): an ability isn't illegal to activate because its effect will do nothing; it offers no card then.
  it('does nothing when a linked card is missing or belongs to another Hideaway land', () => {
    const { seat, opponent, seats, state, land, exiled } = prepareActivation("Clive's Hideaway")
    seat.battlefieldCards.push(...[1, 2, 3, 4].map((index) =>
      createCard(
        `legendary-${index}`,
        `Legendary Creature ${index}`,
        'Legendary Creature — Wizard',
        '',
        '',
        2,
        '1',
      )))
    seat.exileCards = []
    expect(activateLandAbility(seats, state, seat.id, land.id, 0)).toMatchObject({ ok: true })
    expect(resolveTopOfStack(seats, state)).toMatchObject({ ok: true })
    expect(state.pendingKeywordChoice).toBeFalsy()
    const other = { ...exiled, hideawaySourceCardId: 'different-land' }
    seat.exileCards.push(other)
    Object.assign(land, { rotation: 0 })
    Object.assign(state, { prioritySeatId: seat.id })
    seat.manaCounters.colorless = 2
    expect(activateLandAbility(seats, state, seat.id, land.id, 0)).toMatchObject({ ok: true })
    expect(resolveTopOfStack(seats, state)).toMatchObject({ ok: true })
    expect(state.pendingKeywordChoice).toBeFalsy()
    expect(seat.exileCards).toEqual([other])
  })

  it('fails closed when Mosswort Bridge cannot derive a controlled creature power', () => {
    const { seat, opponent, state, land } = prepareActivation('Mosswort Bridge')
    seat.battlefieldCards.push(
      createCard('known-power', 'Known Power', 'Creature — Bear', '', '', 2, '10'),
      createCard('dynamic-power', 'Dynamic Power', 'Creature — Wurm', '', '', 6, '*'),
    )

    expect(activateLandAbility([seat, opponent], state, seat.id, land.id, 0)).toMatchObject({ ok: false })
    expect(land.rotation).toBe(0)
    expect(seat.manaCounters.green).toBe(1)
  })

  // RV45 (608.2g): the card is cast while the ability resolves, whatever its type and the step; no permission is left for later.
  it('offers only the correct linked card and casts it for free as the ability resolves', () => {
    const { seat, opponent, seats, state, land, exiled } = prepareActivation("Clive's Hideaway")
    seat.battlefieldCards.push(...[1, 2, 3, 4].map((index) =>
      createCard(
        `legendary-${index}`,
        `Legendary Creature ${index}`,
        'Legendary Creature — Wizard',
        '',
        '',
        2,
        '1',
      )))
    const unrelated = makeLinkedExile(land, 'unrelated-exile')
    unrelated.hideawaySourceCardId = 'other-land'
    seat.exileCards.push(unrelated)
    seat.exileCount = 2

    expect(activateLandAbility(seats, state, seat.id, land.id, 0)).toMatchObject({ ok: true })
    expect(resolveTopOfStack(seats, state)).toMatchObject({ ok: true })
    expect(exiled.landImpulsePermission).toBeUndefined()
    expect(unrelated.landImpulsePermission).toBeUndefined()
    expect(state.pendingKeywordChoice?.decision).toMatchObject({ type: 'castOffer', chooserSeatId: seat.id, options: [{ id: exiled.id }] })

    seat.manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
    state.step = 'endStep'
    const sorceryDefinition = getCardSpellDefinition(exiled)
    expect(sorceryDefinition).not.toBeNull()
    expect(castSpell(seats, state, seat.id, exiled.id, sorceryDefinition, {}, [], {
      sourceZone: 'landImpulse',
    })).toMatchObject({ ok: false })
    const freeCast = castSpell(seats, state, seat.id, exiled.id, sorceryDefinition, {}, [], {
      sourceZone: 'effect',
    })
    expect(freeCast.ok, freeCast.error).toBe(true)
    expect(seat.exileCards.some((card) => card.id === exiled.id)).toBe(false)
    expect(seat.manaCounters).toEqual({ white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 })

    state.stack = []
    state.pendingKeywordChoice = null
    state.prioritySeatId = seat.id
    const targetLand = {
      ...catalogProfiles.find((card) => card.name === "Clive's Hideaway")!,
      id: 'target-hideaway',
      landRulesDefinition: getCardLandRulesDefinition(
        catalogProfiles.find((card) => card.name === "Clive's Hideaway")!),
      hideawayCardId: 'target-exile',
      rotation: 0,
    }
    const targetSpell = {
      ...createCard(
        'target-exile',
        'Giant Growth',
        'Instant',
        'Target creature gets +3/+3 until end of turn.',
        '{G}',
        1,
      ),
      isHideawayFaceDown: true,
      hideawaySourceCardId: targetLand.id,
    }
    targetLand.hideawayCardId = targetSpell.id
    seat.battlefieldCards.push(targetLand)
    seat.exileCards.push(targetSpell)
    seat.exileCount = seat.exileCards.length
    seat.manaCounters.colorless = 2
    const target = createCard('target-creature', 'Bear', 'Creature — Bear', '', '', 2, '2')
    seat.battlefieldCards.push(target)
    expect(activateLandAbility(seats, state, seat.id, targetLand.id, 0).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    const targetSpellDefinition = getCardSpellDefinition(targetSpell)
    expect(targetSpellDefinition).not.toBeNull()
    expect(castSpell(seats, state, seat.id, targetSpell.id, targetSpellDefinition, {}, [], {
      sourceZone: 'effect',
    })).toMatchObject({ ok: false })
    const targetCast = castSpell(seats, state, seat.id, targetSpell.id, targetSpellDefinition, {
      targetCardId: target.id,
    }, [], { sourceZone: 'effect' })
    if (!targetCast.ok) throw new Error(JSON.stringify(targetCast))
    expect(targetCast.ok).toBe(true)
    expect(seat.exileCards.some((card) => card.id === targetSpell.id)).toBe(false)
  })

  it('plays an exiled land using the ordinary land-play limit and tapped-entry rules', () => {
    const { seat, seats, state, land } = prepareActivation("Clive's Hideaway")
    seat.battlefieldCards.push(...[1, 2, 3, 4].map((index) =>
      createCard(
        `legendary-${index}`,
        `Legendary Creature ${index}`,
        'Legendary Creature — Wizard',
        '',
        '',
        2,
        '1',
      )))
    seat.exileCards = []
    const exiledLand = {
      ...catalogProfiles.find((card) => card.name === 'Howltooth Hollow')!,
      id: 'hideaway-exiled-land',
      ownerSeatId: seat.id,
      rotation: 0,
      landRulesDefinition: getCardLandRulesDefinition(
        catalogProfiles.find((card) => card.name === 'Howltooth Hollow')!),
      isHideawayFaceDown: true,
      hideawaySourceCardId: land.id,
    }
    land.hideawayCardId = exiledLand.id
    seat.exileCards.push(exiledLand)
    expect(activateLandAbility(seats, state, seat.id, land.id, 0).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    seat.handCards.push({
      ...catalogProfiles.find((card) => card.name === 'Howltooth Hollow')!,
      id: 'second-land',
      ownerSeatId: seat.id,
      rotation: 0,
    })
    // RV45 (608.2g): the land is played while the ability resolves.
    expect(resolvePendingKeywordChoice(seats, state, seat.id, { value: 'yes' })).toMatchObject({ ok: true })
    state.prioritySeatId = seat.id
    expect(seat.battlefieldCards.at(-1)).toMatchObject({ id: exiledLand.id, rotation: 90 })
    expect(playBasicLand(seats, state, seat.id, 'second-land', {
      sourceZone: 'hand',
      x: 20,
      y: 20,
    })).toMatchObject({ ok: false })
  })
})
