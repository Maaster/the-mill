import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { initCatalogSqlJs as initSqlJs } from './support/catalog-sql-compat'
import { describe, expect, it } from 'vitest'
import { triggerTargetView } from './support/trigger-targets'
import { loadCommanderCardProfiles } from './support/game-fixtures'
import {
  activateLandAbility,
  resolvePendingKeywordChoice,
  resolveTopOfStack,
} from '../server/rules-engine.mjs'
import { getCardLandRulesDefinition } from '../server/card-rules.mjs'

const graveyardLandNames = [
  'Abstergo Entertainment',
  'Academy Ruins',
  'Buried Ruin',
  'Drownyard Temple',
  'Eden, Seat of the Sanctum',
  'Edgewall Inn',
  'Fields of Strife',
  'Forum of Amity',
  'Great Arashin City',
  "Hall of Heliod's Generosity",
  'Haunted Fengraf',
  'Haven of the Spirit Dragon',
  'Ipnu Rivulet',
  'Kishla Village',
  'Lazotep Quarry',
  'Memorial to Folly',
  'Mines of Moria',
  'Mistveil Plains',
  'Moorland Haunt',
  'Mudflat Village',
  'Ominous Asylum',
  'Paradox Gardens',
  'Petrified Field',
  'Port of Karfell',
  'Savage Mansion',
  'Scavenger Grounds',
  'Sequestered Stash',
  'Sinister Hideout',
  'Spectacle Summit',
  'Suburban Sanctuary',
  'The Biblioplex',
  "Titan's Grave",
  "Tocasia's Dig Site",
  'Tomb Fortress',
  'Trenzalore Clocktower',
  'Unholy Grotto',
  'University Campus',
  "Volrath's Stronghold",
]

function createSeats(): any {
  return [{
    id: 1,
    resumeToken: 'one',
    lifeTotal: 40,
    mainDeck: [],
    handCards: [],
    handCount: 0,
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    battlefieldCards: [],
    graveyardCards: [],
    graveyardCount: 0,
  }]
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

function createLand(
  id: string,
  name: string,
  oracleText: string,
  producedMana: string[] = [],
  typeLine = 'Land',
): any {
  const card = {
    id,
    name,
    type_line: typeLine,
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

function createCard(id: string, name: string, typeLine: string): any {
  return {
    id,
    name,
    type_line: typeLine,
    cmc: 1,
    mana_cost: '{1}',
    colors: [],
    keywords: [],
    keywordValues: {},
    keywordCosts: {},
    oracle_text: '',
    card_faces: [],
    rotation: 0,
  }
}

describe('activated graveyard-interaction lands', () => {
  it('compiles every Commander-legal Oracle profile in the 38-name cohort', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const escapedNames = graveyardLandNames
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
        if (!getCardLandRulesDefinition(card)?.activatedAbilities
          ?.some((ability) => ability.kind === 'ruleSequence')) {
          failures.push(`${name}: ${oracleText}`)
        }
      }
    } finally {
      database.close()
    }
    expect([...supportedNames].sort()).toEqual([...graveyardLandNames].sort())
    expect(profileCount).toBeGreaterThan(graveyardLandNames.length)
    expect(failures).toEqual([])
  })

  it('returns a targeted artifact from the graveyard to the top of the library', () => {
    const seats = createSeats()
    const state = createTurnState()
    seats[0].manaCounters.blue = 1
    seats[0].manaCounters.colorless = 1
    const ruins = createLand(
      'academy-ruins',
      'Academy Ruins',
      '{T}: Add {C}.\n{1}{U}, {T}: Put target artifact card from your graveyard on top of your library.',
      ['C'],
    )
    const artifact = createCard('artifact', 'Scrap Artifact', 'Artifact')
    seats[0].battlefieldCards.push(ruins)
    seats[0].graveyardCards.push(artifact)

    expect(activateLandAbility(
      seats,
      state,
      1,
      ruins.id,
      0,
      undefined,
      undefined,
      undefined,
      undefined,
      artifact.id,
    ).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].mainDeck.at(-1)).toEqual(artifact)
    expect(seats[0].graveyardCards).toEqual([])
  })

  it('offers the Biblioplex hand choice only for an instant or sorcery', () => {
    const seats = createSeats()
    const state = createTurnState()
    seats[0].manaCounters.colorless = 2
    const biblioplex = createLand(
      'biblioplex',
      'The Biblioplex',
      "{T}: Add {C}.\n{2}, {T}: Look at the top card of your library. If it's an instant or sorcery card, you may reveal it and put it into your hand. If you don't put the card into your hand, you may put it into your graveyard. Activate only if you have exactly zero or seven cards in hand.",
      ['C'],
    )
    const spell = createCard('spell', 'Instant Insight', 'Instant')
    seats[0].battlefieldCards.push(biblioplex)
    seats[0].mainDeck.push(spell)

    expect(activateLandAbility(seats, state, 1, biblioplex.id, 0).ok).toBe(true)
    expect(resolveTopOfStack(seats, state)).toMatchObject({
      ok: true,
      pendingKeywordChoice: true,
    })
    expect(state.pendingKeywordChoice?.decision?.options?.map((option: { value: string }) => option.value))
      .toEqual(['hand', 'graveyard', 'leave'])
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: 'hand' }).ok).toBe(true)
    expect(state.stack).toHaveLength(0)
    expect(seats[0].handCards).toContainEqual(spell)
    expect(seats[0].handCount).toBe(seats[0].handCards.length)
    expect(seats[0].mainDeck).toEqual([])
    expect(seats[0].deckCount).toBe(0)
  })

  it('mills before choosing a creature to return tapped', () => {
    const seats = createSeats()
    const state = createTurnState()
    seats[0].manaCounters.colorless = 1
    const land = createLand(
      'mill-land',
      'Mill Land',
      '{1}, {T}: Mill two cards, then return a creature card from your graveyard to the battlefield tapped.',
    )
    const topCard = createCard('top', 'Top Card', 'Sorcery')
    const nextCard = createCard('next', 'Next Card', 'Instant')
    const creature = createCard('creature', 'Returned Bear', 'Creature — Bear')
    seats[0].battlefieldCards.push(land)
    seats[0].mainDeck.push(nextCard, topCard)
    seats[0].graveyardCards.push(creature)

    expect(activateLandAbility(seats, state, 1, land.id, 0).ok).toBe(true)
    // The only creature card is returned without a prompt.
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(state.pendingKeywordChoice ?? null).toBeNull()
    expect(seats[0].graveyardCards.map((card) => card.id)).toContain('top')
    expect(seats[0].graveyardCards.map((card) => card.id)).toContain('next')
    expect(seats[0].battlefieldCards.find((card) => card.id === creature.id)?.rotation).toBe(90)
  })

  it('sacrifices Eden before putting its graveyard-return trigger on the stack', () => {
    const seats = createSeats()
    const state = createTurnState()
    seats[0].manaCounters.colorless = 5
    const eden = createLand(
      'eden',
      'Eden, Seat of the Sanctum',
      '{T}: Add {C}.\n{5}, {T}: Mill two cards. Then you may sacrifice this land. When you do, return another target permanent card from your graveyard to your hand.',
      ['C'],
    )
    const topCard = createCard('top', 'Top Card', 'Sorcery')
    const nextCard = createCard('next', 'Next Card', 'Instant')
    const permanent = createCard('artifact', 'Returned Relic', 'Artifact')
    seats[0].battlefieldCards.push(eden)
    seats[0].mainDeck.push(nextCard, topCard)
    seats[0].graveyardCards.push(permanent)

    expect(activateLandAbility(seats, state, 1, eden.id, 0).ok).toBe(true)
    expect(resolveTopOfStack(seats, state)).toMatchObject({ ok: true })
    expect(state.pendingKeywordChoice?.decision?.type).toBe('yesNo')
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: 'yes' }).ok).toBe(true)
    // Eden's ability finished; its reflexive trigger is on the stack, asking for its target.
    expect(state.stack).toHaveLength(1)
    expect(seats[0].graveyardCards.map((card) => card.id)).toContain(eden.id)
    expect(triggerTargetView(state)).toMatchObject({
      kind: 'triggerTarget',
      targetKind: 'graveyardCard',
    })
    // "Another" target: Eden, now in the graveyard, is not a choice.
    expect(triggerTargetView(state)?.candidateCards?.map((card: { id: string }) => card.id)).toEqual([permanent.id])
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: permanent.id }).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].handCards).toContainEqual(permanent)
    expect(seats[0].graveyardCards.map((card) => card.id)).toContain(eden.id)
  })

  it('activates Drownyard Temple from the graveyard and returns it tapped', () => {
    const seats = createSeats()
    const state = createTurnState()
    seats[0].manaCounters.colorless = 3
    const temple = createLand(
      'drownyard-temple',
      'Drownyard Temple',
      '{T}: Add {C}.\n{3}: Return this card from your graveyard to the battlefield tapped.',
      ['C'],
    )
    seats[0].graveyardCards.push(temple)

    expect(activateLandAbility(seats, state, 1, temple.id, 0).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].graveyardCards).toEqual([])
    expect(seats[0].battlefieldCards.find((card) => card.id === temple.id)?.rotation).toBe(90)
  })

  it('pays a Desert sacrifice to exile every player’s graveyard', () => {
    const seats = createSeats()
    seats.push({
      ...createSeats()[0],
      id: 2,
      resumeToken: 'two',
      graveyardCards: [],
      graveyardCount: 0,
      exileCards: [],
      exileCount: 0,
    })
    const state = createTurnState()
    seats[0].manaCounters.colorless = 2
    const grounds = createLand(
      'scavenger-grounds',
      'Scavenger Grounds',
      '{T}: Add {C}.\n{2}, {T}, Sacrifice a Desert: Exile all graveyards.',
      ['C'],
      'Land — Desert',
    )
    const desert = createLand('desert', 'Other Desert', '{T}: Add {C}.', ['C'], 'Land — Desert')
    const ownCard = createCard('own-graveyard', 'Own Card', 'Sorcery')
    const otherCard = createCard('other-graveyard', 'Other Card', 'Instant')
    seats[0].battlefieldCards.push(grounds, desert)
    seats[0].graveyardCards.push(ownCard)
    seats[1].graveyardCards.push(otherCard)

    expect(activateLandAbility(
      seats,
      state,
      1,
      grounds.id,
      0,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      desert.id,
    ).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].exileCards.map((card) => card.id)).toEqual([
      ownCard.id,
      desert.id,
    ])
    expect(seats[1].exileCards.map((card) => card.id)).toEqual([otherCard.id])
  })

  it('exiles a creature card to create its Spirit token', async () => {
    const seats = createSeats()
    const state = createTurnState()
    seats[0].manaCounters.white = 1
    seats[0].manaCounters.blue = 1
    // The catalog card as a game has it, with its linked Spirit token.
    const [catalogHaunt] = await loadCommanderCardProfiles(['Moorland Haunt'], ['Moorland Haunt'])
    const haunt = { ...catalogHaunt, id: 'moorland-haunt', rotation: 0 } as any
    haunt.landRulesDefinition = getCardLandRulesDefinition(haunt)
    const creature = createCard('spirit-source', 'Spirit Source', 'Creature — Spirit')
    seats[0].battlefieldCards.push(haunt)
    seats[0].graveyardCards.push(creature)

    expect(activateLandAbility(
      seats,
      state,
      1,
      haunt.id,
      0,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      [creature.id],
    ).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].graveyardCards).toEqual([])
    expect(seats[0].exileCards?.map((card) => card.id)).toEqual([creature.id])
    expect(seats[0].battlefieldCards).toContainEqual(expect.objectContaining({
      name: 'Spirit',
      type_line: 'Token Creature — Spirit',
      // The catalog's Spirit token (its stats are strings, as Scryfall writes them).
      power: '1',
      toughness: '1',
      keywords: ['Flying'],
    }))
  })

  it('uses X and a sacrificed Desert to create a Zombie copy of the selected creature', () => {
    const seats = createSeats()
    const state = createTurnState()
    seats[0].manaCounters.colorless = 6
    const quarry = createLand(
      'lazotep-quarry',
      'Lazotep Quarry',
      "{T}: Add {C}.\n{T}, Sacrifice a creature: Add one mana of any color.\n{X}{2}, {T}, Sacrifice a Desert: Exile target creature card with mana value X from your graveyard. Create a token that's a copy of it, except it's a 4/4 black Zombie. Activate only as a sorcery.",
      ['B', 'C', 'G', 'R', 'U', 'W'],
      'Land — Desert',
    )
    const desert = createLand('desert', 'Other Desert', '{T}: Add {C}.', ['C'], 'Land — Desert')
    const creature = createCard('zombie-source', 'Graveyard Horror', 'Creature — Horror')
    creature.cmc = 4
    seats[0].battlefieldCards.push(quarry, desert)
    seats[0].graveyardCards.push(creature)

    expect(activateLandAbility(
      seats,
      state,
      1,
      quarry.id,
      0,
      undefined,
      4,
      undefined,
      undefined,
      creature.id,
      undefined,
      desert.id,
    ).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].graveyardCards.map((card) => card.id)).toEqual([desert.id])
    expect(seats[0].battlefieldCards).toContainEqual(expect.objectContaining({
      name: 'Graveyard Horror',
      type_line: 'Token Creature — Zombie',
      power: '4',
      toughness: '4',
      colors: ['B'],
      isToken: true,
    }))
  })

  it('requires a Time Lord and the full time-counter cost before Trenzalore draws seven', () => {
    const seats = createSeats()
    const state = createTurnState()
    seats[0].manaCounters.blue = 1
    seats[0].manaCounters.colorless = 1
    const clocktower = createLand(
      'trenzalore',
      'Trenzalore Clocktower',
      '{T}: Add {U}. Put a time counter on Trenzalore Clocktower.\n{1}{U}, {T}, Remove twelve time counters from Trenzalore Clocktower and exile it: Shuffle your graveyard and hand into your library, then draw seven cards. Activate only if you control a Time Lord.',
      ['U'],
    )
    clocktower.timeCounters = 12
    const timeLord = createCard('time-lord', 'Time Lord', 'Creature — Time Lord')
    seats[0].battlefieldCards.push(clocktower, timeLord)
    seats[0].handCards.push(createCard('hand-card', 'Hand Card', 'Sorcery'))
    seats[0].handCount = 1
    seats[0].graveyardCards.push(createCard('graveyard-card', 'Graveyard Card', 'Instant'))
    seats[0].graveyardCount = 1
    seats[0].deckCount = 10
    for (let index = 0; index < 10; index += 1) {
      seats[0].mainDeck.push(createCard(`deck-${index}`, `Deck Card ${index}`, 'Sorcery'))
    }

    expect(activateLandAbility(seats, state, 1, clocktower.id, 0).ok).toBe(true)
    expect(clocktower.timeCounters ?? 0).toBe(0)
    expect(seats[0].exileCards?.map((card) => card.id)).toContain(clocktower.id)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].handCards).toHaveLength(7)
    expect(seats[0].graveyardCards).toEqual([])
    expect(seats[0].deckCount).toBe(5)
  })
})
