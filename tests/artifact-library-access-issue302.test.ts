import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { initCatalogSqlJs as initSqlJs } from './support/catalog-sql-compat'
import { describe, expect, it } from 'vitest'
import { isLibrarySearchProhibited } from '../server/card-rules.mjs'
import { ruleDefinitionWithStatics as getCardRuleDefinition } from './support/rule-view'
import {
  fetchBasicLand,
  getLibrarySearchCards,
} from '../server/table/library-actions.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { executeRuleInstruction } from '../server/rules-instructions.mjs'
import { compiled } from './support/compiled'

type TestCard = {
  id: string
  name: string
  type_line: string
  oracle_text?: string
  tags?: string[]
}

type TestSeat = {
  id: number
  isEliminated: boolean
  lifeTotal: number
  mainDeck: TestCard[]
  handCards: TestCard[]
  graveyardCards: TestCard[]
  battlefieldCards: TestCard[]
  exileCards: TestCard[]
  attractionPile: TestCard[]
  fetchableBasicLands: string[]
  pendingLandcycling?: { candidateCardIds?: string[] }
}

const cardName = 'Mindlock Orb'
let mindlockOrbCardsPromise: Promise<TestCard[]> | undefined

async function loadMindlockOrbCards(): Promise<TestCard[]> {
  mindlockOrbCardsPromise ??= (async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    try {
      const rows = database.exec(`
        SELECT id, name, type_line, oracle_text, legalities
        FROM cards
        WHERE name = '${cardName}'
      `)[0]?.values ?? []
      return rows
        .filter((row) => JSON.parse(String(row[4] ?? '{}')).commander === 'legal')
        .map((row) => ({
          id: String(row[0]),
          name: String(row[1]),
          type_line: String(row[2]),
          oracle_text: String(row[3]),
        }))
    } finally {
      database.close()
    }
  })()
  return mindlockOrbCardsPromise
}

function createSeat(id: number): TestSeat {
  return {
    id,
    isEliminated: false,
    lifeTotal: 40,
    mainDeck: [],
    handCards: [],
    graveyardCards: [],
    battlefieldCards: [],
    exileCards: [],
    attractionPile: [],
    fetchableBasicLands: [],
  }
}

function createState() {
  return {
    turnNumber: 1,
    activeSeatId: 1,
    rulesEnabled: true,
    step: 'precombatMain',
    prioritySeatId: 1,
    passedPrioritySeatIds: [],
    stack: [] as Record<string, unknown>[],
    continuousEffects: [] as Record<string, unknown>[],
    replacementEffects: [] as Record<string, unknown>[],
    pendingKeywordChoice: undefined as any,
  }
}

function createLibraryCard(id: string, name: string): TestCard {
  return { id, name, type_line: 'Basic Land — Plains', tags: ['Basic Land', 'Plains'] }
}

function createSearchInstruction() {
  return compiled({
    type: 'searchLibraryForCard',
    seatId: 1,
    searchKind: 'basic-land',
    searchValue: 'Basic',
    searchLabel: 'basic land',
    keyword: 'Mindlock Orb test',
  })
}

describe('Mindlock Orb library access (issue #302)', () => {
  it('profiles every Commander-legal local printing with the library-search prohibition', async () => {
    const cards = await loadMindlockOrbCards()
    expect(cards.length).toBeGreaterThan(0)
    for (const card of cards) {
      expect(card.oracle_text).toBe("Players can't search libraries.")
      expect(getCardRuleDefinition(card)).toMatchObject({ prohibitsLibrarySearch: true })
    }
  })

  it('prevents shared search instructions while allowing them when absent', async () => {
    const [orb] = await loadMindlockOrbCards()
    const seats = [createSeat(1), createSeat(2)]
    const forest = createLibraryCard('forest', 'Forest')
    seats[0].mainDeck.push(forest)
    const state = createState()
    const stackObject = { controllerSeatId: 1, cardSnapshot: { name: 'Search effect' } }
    const events: Record<string, unknown>[] = []

    expect(isLibrarySearchProhibited(seats)).toBe(false)
    expect(executeRuleInstruction(
      seats, state, stackObject, createSearchInstruction(), events,
    )).toBeNull()
    expect(seats[0].pendingLandcycling?.candidateCardIds).toEqual([forest.id])

    seats[0].pendingLandcycling = undefined
    seats[1].battlefieldCards.push(orb)
    const blockedState = createState()
    const blockedEvents: Record<string, unknown>[] = []
    expect(isLibrarySearchProhibited(seats)).toBe(true)
    expect(executeRuleInstruction(
      seats, blockedState, stackObject, createSearchInstruction(), blockedEvents,
    )).toBeNull()
    expect(seats[0].pendingLandcycling).toBeUndefined()
    expect(seats[0].mainDeck).toEqual([forest])
    expect(blockedEvents).toEqual([])
  })

  it('blocks manual library access and basic-land fetching without blocking supplemental piles', async () => {
    const [orb] = await loadMindlockOrbCards()
    const seats = [createSeat(1), createSeat(2)]
    const forest = createLibraryCard('forest', 'Forest')
    seats[0].mainDeck.push(forest)
    seats[0].fetchableBasicLands.push('Plains')
    seats[0].attractionPile.push({ id: 'attraction', name: 'Aerialephant', type_line: 'Attraction' })
    seats[1].battlefieldCards.push(orb)

    expect(getLibrarySearchCards(seats[0], 'library', seats)).toMatchObject({
      ok: false,
      error: expect.stringContaining('cannot search libraries'),
    })
    expect(getLibrarySearchCards(seats[0], 'attraction', seats).ok).toBe(true)
    expect(fetchBasicLand(seats[0], 'Plains', () => 0, seats)).toMatchObject({
      ok: false,
      error: expect.stringContaining('cannot search libraries'),
    })
    expect(seats[0].mainDeck).toEqual([forest])
    expect(seats[0].battlefieldCards).toEqual([])
  })

  it('retains graveyard choices when a named library-or-graveyard search is prohibited', async () => {
    const [orb] = await loadMindlockOrbCards()
    const seats = [createSeat(1), createSeat(2)]
    const libraryCard = { id: 'library-sol-ring', name: 'Sol Ring', type_line: 'Artifact' }
    const graveyardCard = { id: 'graveyard-sol-ring', name: 'Sol Ring', type_line: 'Artifact' }
    seats[0].mainDeck.push(libraryCard)
    seats[0].graveyardCards.push(graveyardCard)
    seats[1].battlefieldCards.push(orb)
    const state = createState()
    state.stack.push({
      id: 'named-search', kind: 'activatedAbility', controllerSeatId: 1, sourceCardId: 'named-source',
      cardSnapshot: { name: 'Named-card effect' }, targets: [],
      // The named-card search program (library searches are prohibited here).
      instructions: [{"type":"effectProgram","program":[{"do":"if","condition":{"fact":"librarySearchProhibited"},"then":[{"do":"chooseOption","chooser":"you","bind":"namedCard","prompt":"You may search for Sol Ring and put it into your hand.","from":{"cards":{"player":"you","zones":[{"zone":"graveyard","labelSuffix":"(graveyard)","where":{"nameInOtherZones":"Sol Ring","token":false}}],"decline":"Decline"}}}],"else":[{"do":"chooseOption","chooser":"you","bind":"namedCard","prompt":"You may search for Sol Ring and put it into your hand.","from":{"cards":{"player":"you","zones":[{"zone":"library","top":500,"labelSuffix":"(library)","where":{"nameInOtherZones":"Sol Ring"}},{"zone":"graveyard","labelSuffix":"(graveyard)","where":{"nameInOtherZones":"Sol Ring","token":false}}],"decline":"Decline"}}}]},{"do":"if","condition":{"bound":"namedCard"},"then":[{"op":"mark","mark":"namedCardFoundToHand","player":"you","cardFrom":"namedCard"}]}]}],
    })

    expect(resolveTopOfStack(seats, state)).toMatchObject({ ok: true, pendingKeywordChoice: true })
    expect(state.pendingKeywordChoice?.decision?.options).toEqual([
      expect.objectContaining({ value: graveyardCard.id }),
      { value: 'decline', label: 'Decline' },
    ])
  })

  it.each([
    ['Jester’s Cap', { type: 'effectProgram', program: [{"do":"require","condition":{"playerExists":{"seat":2}},"error":"The target player library is unavailable."},{"do":"if","condition":{"not":{"fact":"librarySearchProhibited"}},"then":[{"do":"chooseObjects","chooser":"you","bind":"capCards","count":3,"prompt":"Choose 3 cards from the target player's library to exile.","from":{"cards":{"player":{"seat":2},"zones":[{"zone":"library","top":500}]}}},{"do":"forEach","entries":"capCards","bind":"capCard","body":[{"op":"mark","mark":"libraryCardExiled","cardFrom":"capCard","data":{"reason":"jester-cap"}}]}]},{"op":"shuffle","players":{"seat":2}}] }],
    ['Jester’s Mask', { type: 'effectProgram', program: [{"do":"require","condition":{"playerExists":{"seat":2}},"error":"The targeted player is no longer in the game."},{"op":"bindNumber","bind":"maskCount","amount":1},{"do":"if","condition":{"not":{"fact":"librarySearchProhibited"}},"then":[{"do":"chooseObjects","chooser":"you","bind":"maskSearch","count":{"boundNumber":"maskCount"},"prompt":"Choose cards from that player's library to put into their hand.","from":{"cards":{"player":{"seat":2},"zones":[{"zone":"library","top":500}]}}},{"do":"forEach","entries":"maskSearch","bind":"maskFound","body":[{"op":"mark","mark":"libraryCardToHand","cardFrom":"maskFound"}]}]},{"op":"shuffle","players":{"seat":2}}] }],
    ['Grinning Totem', { type: 'effectProgram', program: [{"do":"require","condition":{"all":[{"playerExists":{"seat":2}},{"playerExists":"you"}]},"error":"The target player’s library is unavailable."},{"do":"if","condition":{"fact":"librarySearchProhibited"},"then":[{"op":"shuffle","players":{"seat":2}}],"else":[{"do":"if","condition":{"compare":{"librarySize":{"seat":2}},"is":"gt","to":0},"then":[{"do":"chooseOption","chooser":"you","bind":"totemCard","prompt":"Choose a card from the target player's library to exile with {source}, or decline to find one.","from":{"cards":{"player":{"seat":2},"zones":[{"zone":"library","top":500}],"decline":"Decline to find a card"}}},{"do":"if","condition":{"bound":"totemCard"},"then":[{"op":"mark","mark":"grinningTotemExiled","cardFrom":"totemCard"}]},{"op":"shuffle","players":{"seat":2}}]}]}] }],
  ])('prevents the bespoke %s search while preserving the explicit shuffle', async (_name, instruction) => {
    const [orb] = await loadMindlockOrbCards()
    const seats = [createSeat(1), createSeat(2)]
    const libraryCards = [
      { id: 'card-a', name: 'Card A', type_line: 'Artifact' },
      { id: 'card-b', name: 'Card B', type_line: 'Artifact' },
    ]
    seats[1].mainDeck.push(...libraryCards)
    seats[1].battlefieldCards.push(orb)
    const state = createState()
    state.stack.push({
      id: 'library-search',
      kind: 'activatedAbility',
      controllerSeatId: 1,
      sourceCardId: 'source',
      cardSnapshot: { name: _name, type_line: 'Artifact' },
      instructions: [instruction],
    })

    const resolved = resolveTopOfStack(seats, state)
    expect(resolved).toMatchObject({ ok: true })
    expect(resolved.events).toContainEqual({ type: 'library-shuffled', seatId: 2 })
    expect(state.pendingKeywordChoice).toBeUndefined()
    expect(seats[1].mainDeck.map((card) => card.id).sort()).toEqual(['card-a', 'card-b'])
  })
})
