import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { initCatalogSqlJs as initSqlJs } from './support/catalog-sql-compat'
import { describe, expect, it } from 'vitest'
import { legacy } from './support/compiled'
import {
  activateLandAbility,
  resolvePendingKeywordChoice,
  resolveTopOfStack,
} from '../server/rules-engine.mjs'
import { getCardLandRulesDefinition } from '../server/card-rules.mjs'

const librarySelectionLandNames = [
  'Avengers Tower',
  'Bucolic Ranch',
  'Fomori Vault',
  'Isolated Watchtower',
  'Lupinflower Village',
  'Memorial to Unity',
  'Monumental Henge',
  'Moonring Island',
  'Scrying Sheets',
]

function createSeat(id = 1): any {
  return {
    id,
    resumeToken: `seat-${id}`,
    lifeTotal: 40,
    mainDeck: [],
    handCards: [],
    handCount: 0,
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    battlefieldCards: [],
    graveyardCards: [],
    graveyardCount: 0,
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
    stack: [],
    continuousEffects: [],
    replacementEffects: [],
  }
}

function createCard(
  id: string,
  name: string,
  typeLine: string,
  oracleText = '',
  colors: string[] = [],
  producedMana: string[] = [],
): any {
  const card = {
    id,
    name,
    type_line: typeLine,
    mana_cost: '',
    cmc: 0,
    colors,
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

describe('activated library-inspection and selection lands', () => {
  it('compiles every Commander-legal Oracle profile in the nine-name cohort', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const escapedNames = librarySelectionLandNames
      .map((name) => `'${name.replaceAll("'", "''")}'`)
      .join(', ')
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
        if (!getCardLandRulesDefinition(card)?.activatedAbilities?.length) {
          failures.push(`${name}: ${oracleText}`)
        }
      }
    } finally {
      database.close()
    }
    expect([...supportedNames].sort()).toEqual([...librarySelectionLandNames].sort())
    expect(profileCount).toBeGreaterThan(librarySelectionLandNames.length)
    expect(failures).toEqual([])
  })

  it('searches the top cards, lets the controller choose a creature, and bottoms the remainder', () => {
    const seat = createSeat()
    const seats = [seat]
    const state = createTurnState()
    seat.manaCounters.green = 1
    seat.manaCounters.colorless = 2
    const memorial = createCard(
      'memorial',
      'Memorial to Unity',
      'Land',
      '{T}: Add {G}.\n{2}{G}, {T}, Sacrifice this land: Look at the top five cards of your library. You may reveal a creature card from among them and put it into your hand. Put the rest on the bottom of your library in a random order.',
      [],
      ['G'],
    )
    seat.battlefieldCards.push(memorial)
    const creature = createCard('creature', 'Creature Card', 'Creature — Bear')
    const noncreature = createCard('noncreature', 'Noncreature Card', 'Sorcery')
    seat.mainDeck = [
      createCard('older', 'Older Card', 'Instant'),
      noncreature,
      creature,
    ]
    seat.deckCount = seat.mainDeck.length

    expect(activateLandAbility(seats, state, seat.id, memorial.id, 0)).toMatchObject({ ok: true })
    expect(resolveTopOfStack(seats, state)).toMatchObject({
      ok: true,
      pendingKeywordChoice: true,
    })
    expect(state.pendingKeywordChoice?.decision).toMatchObject({
      type: 'chooseObjects',
      options: [expect.objectContaining({ id: creature.id, name: creature.name })],
    })

    expect(resolvePendingKeywordChoice(seats, state, seat.id, { value: creature.id }).ok).toBe(true)
    expect(seat.handCards).toContainEqual(creature)
    expect(seat.mainDeck).toHaveLength(2)
    expect(seat.deckCount).toBe(2)
  })

  it('lets Avengers Tower choose the order of the unselected cards', () => {
    const seat = createSeat()
    const seats = [seat]
    const state = createTurnState()
    seat.manaCounters.colorless = 4
    const tower = createCard(
      'tower',
      'Avengers Tower',
      'Land',
      '{T}: Add {C}.\n{T}: Add one mana of any color. Spend this mana only to cast a Hero spell or to activate an ability of a Hero source.\n{4}, {T}: Look at the top three cards of your library. You may reveal a Hero card from among them and put it into your hand. Put the rest on the bottom of your library in any order.',
      [],
      ['C', 'W', 'U', 'B', 'R', 'G'],
    )
    seat.battlefieldCards.push(tower)
    const lowerCard = createCard('lower', 'Lower Card', 'Instant')
    const otherCard = createCard('other', 'Other Card', 'Sorcery')
    const hero = createCard('hero', 'Hero Card', 'Creature — Human Hero')
    seat.mainDeck = [lowerCard, otherCard, hero]

    expect(activateLandAbility(seats, state, seat.id, tower.id, 0)).toMatchObject({ ok: true })
    expect(resolveTopOfStack(seats, state)).toMatchObject({
      ok: true,
      pendingKeywordChoice: true,
    })
    expect(resolvePendingKeywordChoice(seats, state, seat.id, { value: hero.id })).toMatchObject({ ok: true })
    expect(state.pendingKeywordChoice?.decision).toMatchObject({
      type: 'orderObjects',
      options: expect.arrayContaining([
        expect.objectContaining({ id: lowerCard.id }),
        expect.objectContaining({ id: otherCard.id }),
      ]),
    })
    // The first card in the order goes on the very bottom.
    expect(resolvePendingKeywordChoice(seats, state, seat.id, { values: [lowerCard.id, otherCard.id] }).ok).toBe(true)
    expect(seat.handCards).toContainEqual(hero)
    expect(seat.mainDeck.map((card) => card.id)).toEqual([lowerCard.id, otherCard.id])
  })

  it('uses the artifact count for Fomori Vault and pays its discard cost', () => {
    const seat = createSeat()
    const seats = [seat]
    const state = createTurnState()
    seat.manaCounters.colorless = 3
    const vault = createCard(
      'vault',
      'Fomori Vault',
      'Land',
      '{T}: Add {C}.\n{3}, {T}, Discard a card: Look at the top X cards of your library, where X is the number of artifacts you control. Put one of those cards into your hand and the rest on the bottom of your library in a random order.',
      [],
      ['C'],
    )
    const discard = createCard('discard', 'Discard Card', 'Instant')
    const artifactOne = createCard('artifact-one', 'Artifact One', 'Artifact')
    const artifactTwo = createCard('artifact-two', 'Artifact Two', 'Artifact')
    const chosen = createCard('chosen', 'Chosen Card', 'Sorcery')
    const unchosen = createCard('unchosen', 'Unchosen Card', 'Creature')
    const untouched = createCard('untouched', 'Untouched Card', 'Instant')
    seat.battlefieldCards.push(vault, artifactOne, artifactTwo)
    seat.handCards.push(discard)
    seat.mainDeck = [untouched, unchosen, chosen]

    expect(activateLandAbility(
      seats,
      state,
      seat.id,
      vault.id,
      0,
      undefined,
      undefined,
      undefined,
      discard.id,
    )).toMatchObject({ ok: true })
    expect(seat.graveyardCards).toContainEqual(discard)
    expect(resolveTopOfStack(seats, state)).toMatchObject({
      ok: true,
      pendingKeywordChoice: true,
    })
    expect(state.pendingKeywordChoice?.decision?.options?.map((card: any) => card.id).sort())
      .toEqual([chosen.id, unchosen.id].sort())
    expect(resolvePendingKeywordChoice(seats, state, seat.id, { value: chosen.id }).ok).toBe(true)
    expect(seat.handCards).toContainEqual(chosen)
    expect(seat.mainDeck).toHaveLength(2)
    expect(seat.mainDeck).toContainEqual(untouched)
  })

  it('enforces Watchtower and Moonring activation conditions and parses snow and discard costs', () => {
    const seat = createSeat()
    const opponent = createSeat(2)
    const seats = [seat, opponent]
    const state = createTurnState()
    seat.manaCounters.colorless = 2
    const watchtower = createCard(
      'watchtower',
      'Isolated Watchtower',
      'Land',
      '{T}: Add {C}.\n{2}, {T}: Scry 1, then you may reveal the top card of your library. If a basic land card is revealed this way, put it onto the battlefield tapped. Activate only if an opponent controls at least two more lands than you.',
      [],
      ['C'],
    )
    seat.battlefieldCards.push(watchtower)
    expect(activateLandAbility(seats, state, seat.id, watchtower.id, 0)).toMatchObject({
      ok: false,
      error: 'That ability requires an opponent to control at least two more lands than you.',
    })
    opponent.battlefieldCards.push(
      createCard('opp-land-1', 'Land One', 'Land'),
      createCard('opp-land-2', 'Land Two', 'Land'),
      createCard('opp-land-3', 'Land Three', 'Land'),
    )
    expect(activateLandAbility(seats, state, seat.id, watchtower.id, 0)).toMatchObject({ ok: true })
    expect(state.stack.at(-1)?.instructions).toEqual([
      legacy({ type: 'scry', count: 1, seatId: seat.id }),
      {"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":"you"},"error":"The library for this land ability is unavailable."},{"do":"chooseObjects","chooser":"you","all":true,"prompt":"The top card of your library.","bind":"top","from":{"cards":{"player":"you","zones":[{"zone":"library","top":1}]}}},{"do":"if","condition":{"bound":"top"},"then":[{"do":"if","condition":{"cardIn":{"cardFrom":"top","zone":"library","where":{"types":["Land"],"typeLineHas":"Basic"}}},"then":[{"do":"chooseOption","chooser":"you","bind":"topCard","prompt":"The top card is {bound:top}. Choose what to do with it.","from":{"values":[{"value":"battlefieldTapped","label":"Put it onto the battlefield tapped"},{"value":"leave","label":"Leave it on top"}]}}]},{"do":"if","condition":{"chosen":"topCard","value":"battlefieldTapped"},"then":[{"op":"mark","mark":"libraryCardOntoBattlefieldTapped","cardFrom":"top"}]}]}]},
    ])

    const moonring = createCard(
      'moonring',
      'Moonring Island',
      'Land — Island',
      "{T}: Add {U}.\n{U}, {T}: Look at the top card of target player's library. Activate only if you control two or more blue permanents.",
      [],
      ['U'],
    )
    seat.manaCounters.blue = 1
    seat.battlefieldCards.push(moonring)
    const moonringState = createTurnState()
    expect(activateLandAbility(seats, moonringState, seat.id, moonring.id, 0, undefined, undefined, opponent.id)).toMatchObject({
      ok: false,
      error: 'That ability requires at least 2 blue permanents.',
    })
    const bluePermanent = createCard('blue-permanent', 'Blue Permanent', 'Creature', '', ['U'])
    seat.battlefieldCards.push(bluePermanent)
    seat.battlefieldCards.push(createCard('blue-permanent-2', 'Second Blue Permanent', 'Creature', '', ['U']))
    opponent.mainDeck.push(createCard('top', 'Hidden Card', 'Sorcery'))
    expect(activateLandAbility(seats, moonringState, seat.id, moonring.id, 0, undefined, undefined, opponent.id)).toMatchObject({ ok: true })
    expect(resolveTopOfStack(seats, moonringState)).toMatchObject({ ok: true })
    expect(moonringState.pendingKeywordChoice?.decision).toMatchObject({
      type: 'look',
      cards: [{ name: 'Hidden Card', seatId: opponent.id }],
    })

    const fomori = createCard(
      'vault',
      'Fomori Vault',
      'Land',
      '{T}: Add {C}.\n{3}, {T}, Discard a card: Look at the top X cards of your library, where X is the number of artifacts you control. Put one of them into your hand and the rest on the bottom of your library in a random order.',
      [],
      ['C'],
    )
    expect(fomori.landRulesDefinition?.activatedAbilities?.[0]).toMatchObject({
      discardCostCount: 1,
      instructions: [{"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":"you"},"error":"The library for this land ability is unavailable."},{"op":"bindNumber","bind":"inspectCount","amount":{"count":{"controller":"you","types":["Artifact"]}}},{"do":"chooseObjects","chooser":"you","all":true,"bind":"inspected","prompt":"The top cards of your library.","from":{"cards":{"player":"you","zones":[{"zone":"library","top":{"boundNumber":"inspectCount"}}]}}},{"do":"if","condition":{"bound":"inspected"},"then":[{"do":"if","condition":{"compare":{"boundCards":"inspected","where":{}},"is":"gt","to":0},"then":[{"do":"chooseObjects","chooser":"you","bind":"librarySelected","min":1,"max":1,"prompt":"Choose a qualifying card to put into your hand.","from":{"cards":{"player":"you","zones":[{"zone":"library","top":{"boundNumber":"inspectCount"},"where":{}}]}}},{"op":"mark","mark":"librarySelectedCardsMoved","cardsFrom":"librarySelected","data":{"destination":"hand"}},{"op":"mark","mark":"libraryInspectedRemainder","cardIdsFrom":"inspected","data":{"keep":"librarySelected","ordered":false}}],"else":[{"op":"mark","mark":"libraryInspectedRemainder","cardIdsFrom":"inspected"}]}]}]}],
    })
    const sheets = createCard(
      'sheets',
      'Scrying Sheets',
      'Snow Land',
      '{T}: Add {C}.\n{1}{S}, {T}: Look at the top card of your library. If that card is snow, you may reveal it and put it into your hand. ({S} can be paid with one mana from a snow source.)',
      [],
      ['C'],
    )
    expect(sheets.landRulesDefinition?.activatedAbilities?.[0]?.manaCost).toMatchObject({
      generic: 1,
      snow: 1,
    })
    const tower = createCard(
      'tower-mana',
      'Avengers Tower',
      'Land',
      '{T}: Add {C}.\n{T}: Add one mana of any color. Spend this mana only to cast a Hero spell or to activate an ability of a Hero source.\n{4}, {T}: Look at the top three cards of your library. You may reveal a Hero card from among them and put it into your hand. Put the rest on the bottom of your library in any order.',
      [],
      ['C', 'W', 'U', 'B', 'R', 'G'],
    )
    expect(tower.landRulesDefinition?.manaProductionSpellRestrictions).toContain('hero')
    const ranch = createCard(
      'ranch',
      'Bucolic Ranch',
      'Land — Desert',
      '{T}: Add {C}.\n{T}: Add one mana of any color. Spend this mana only to cast a Mount spell.',
      [],
      ['C', 'W', 'U', 'B', 'R', 'G'],
    )
    expect(ranch.landRulesDefinition?.manaProductionSpellRestrictions).toContain('mount')
  })
})
