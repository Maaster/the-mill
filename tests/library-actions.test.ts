import { describe, expect, it } from 'vitest'
import { beginCascade, beginDiscover, beginInspection, drawCard, drawSupplementalCard, fetchBasicLand, getLibrarySearchCards, inspectOneMore, mulligan, resolveCascade, resolveDiscover, resolveInspection, resolveLandcycling, serumPowderMulligan, shuffleLibrary } from '../server/table/library-actions.mjs'
import { createRulesRuntimeState, performDrawEvent, performStateBasedActions } from '../server/rules-state.mjs'

function createSeat(): any {
  return {
    id: 1,
    mainDeck: Array.from({ length: 10 }, (_, index) => ({ name: `Deck ${index + 1}` })),
    handCards: [
      { id: 'hand-1', name: 'Hand 1' },
      { id: 'hand-2', name: 'Hand 2' },
      { id: 'hand-3', name: 'Hand 3' },
    ],
    attractionPile: [{ id: 'attraction-top', name: 'Attraction' }],
    contraptionPile: [{ id: 'contraption-top', name: 'Contraption' }],
    battlefieldCards: [],
    graveyardCards: [],
    graveyardCount: 0,
    handCount: 3,
    pendingInspection: null,
    pendingInspectionCount: 0,
  }
}

describe('supplemental decks', () => {
  it('searches each pile separately or both piles together', () => {
    const seat = createSeat()

    expect(getLibrarySearchCards(seat, 'attraction').cards.map((card) => card.name)).toEqual(['Attraction'])
    expect(getLibrarySearchCards(seat, 'contraption').cards.map((card) => card.name)).toEqual(['Contraption'])
    expect(getLibrarySearchCards(seat, 'special').cards.map((card) => card.name)).toEqual(['Attraction', 'Contraption'])
  })

  it('draws the top supplemental card to hand and updates the count', () => {
    const seat = createSeat()

    expect(drawSupplementalCard(seat, 'attraction')).toEqual({ ok: true })
    expect(seat.attractionPile).toEqual([])
    expect(seat.handCards.at(-1)).toMatchObject({ id: 'attraction-top', name: 'Attraction' })
    expect(seat.handCount).toBe(4)
  })
})

describe('drawCard', () => {
  it('draws the bottom card into hand and updates the count', () => {
    const seat = createSeat()

    expect(drawCard(seat, 'bottom')).toEqual({ ok: true })
    expect(seat.mainDeck[0].name).toBe('Deck 2')
    expect(seat.handCards.at(-1)).toMatchObject({ name: 'Deck 1' })
    expect(seat.handCount).toBe(4)
  })

  it('continues drawing from the top by default', () => {
    const seat = createSeat()

    expect(drawCard(seat)).toEqual({ ok: true })
    expect(seat.mainDeck.at(-1).name).toBe('Deck 9')
    expect(seat.handCards.at(-1)).toMatchObject({ name: 'Deck 10' })
  })
})

describe('batch card inspection', () => {
  it('reveals successive cards without changing the library', () => {
    const seat = createSeat()
    const libraryBefore = [...seat.mainDeck]

    expect(beginInspection(seat, 'scry')).toMatchObject({ ok: true, mode: 'scry', cardName: 'Deck 10' })
    expect(inspectOneMore(seat)).toMatchObject({ ok: true, mode: 'scry', cardName: 'Deck 9' })
    expect(seat.pendingInspectionCount).toBe(2)
    expect(seat.mainDeck).toEqual(libraryBefore)
  })

  it('resolves scry choices for all revealed cards in their viewed order', () => {
    const seat = createSeat()
    beginInspection(seat, 'scry')
    inspectOneMore(seat)

    expect(resolveInspection(seat, ['top', 'bottom'], [0, 1])).toMatchObject({ ok: true })
    expect(seat.mainDeck.map((card) => card.name)).toEqual([
      'Deck 9', 'Deck 1', 'Deck 2', 'Deck 3', 'Deck 4', 'Deck 5', 'Deck 6', 'Deck 7', 'Deck 8', 'Deck 10',
    ])
    expect(seat.pendingInspection).toBeNull()
    expect(seat.pendingInspectionCount).toBe(0)
  })

  it('resolves surveil choices to the top or graveyard', () => {
    const seat = createSeat()
    beginInspection(seat, 'surveil')
    inspectOneMore(seat)

    expect(resolveInspection(seat, ['graveyard', 'top'], [0, 1])).toMatchObject({ ok: true })
    expect(seat.mainDeck.at(-1).name).toBe('Deck 9')
    expect(seat.graveyardCards).toMatchObject([{ name: 'Deck 10' }])
    expect(seat.graveyardCount).toBe(1)
  })

  it('puts a land explored from a creature into its controller’s hand', () => {
    const seat = createSeat()
    seat.battlefieldCards.push({ id: 'explorer', type_line: 'Creature — Scout' })
    seat.mainDeck[seat.mainDeck.length - 1] = {
      name: 'Forest',
      type_line: 'Basic Land — Forest',
      imageUrl: '/card-back.webp',
    }

    expect(beginInspection(seat, 'explore', 1, 'explorer')).toMatchObject({
      ok: true,
      mode: 'explore',
      completed: true,
    })
    expect(seat.handCards.at(-1).name).toBe('Forest')
    expect(seat.pendingInspection).toBeNull()
    expect(seat.mainDeck).toHaveLength(9)
  })

  it('does not resolve cards when the placement list is invalid', () => {
    const seat = createSeat()
    beginInspection(seat, 'scry')
    inspectOneMore(seat)
    const libraryBefore = [...seat.mainDeck]

    expect(resolveInspection(seat, ['top', 'bottom'], [0])).toMatchObject({ ok: false })
    expect(seat.mainDeck).toEqual(libraryBefore)
    expect(seat.pendingInspectionCount).toBe(2)
  })

  it('puts top selections in the order they were chosen', () => {
    const seat = createSeat()
    beginInspection(seat, 'scry')
    inspectOneMore(seat)
    inspectOneMore(seat)

    expect(resolveInspection(seat, ['top', 'top', 'top'], [1, 0, 2])).toMatchObject({ ok: true })
    expect(seat.mainDeck.slice(-3).map((card) => card.name)).toEqual(['Deck 9', 'Deck 10', 'Deck 8'])
    expect(seat.mainDeck.at(-1).name).toBe('Deck 8')
  })

  it('reorders inspected cards with the first selected card left on top', () => {
    const seat = createSeat()
    beginInspection(seat, 'reorder', 3)

    expect(resolveInspection(seat, ['top', 'top', 'top'], [1, 0, 2])).toMatchObject({ ok: true })
    expect(seat.mainDeck.slice(-3).map((card) => card.name)).toEqual(['Deck 8', 'Deck 10', 'Deck 9'])
    expect(seat.mainDeck.at(-1).name).toBe('Deck 9')
    expect(seat.pendingInspection).toBeNull()
  })

  it('completes a reorder effect without opening a choice when the library is empty', () => {
    const seat = createSeat()
    seat.mainDeck = []

    expect(beginInspection(seat, 'reorder', 4)).toMatchObject({
      ok: true,
      mode: 'reorder',
      completed: true,
    })
    expect(seat.pendingInspection).toBeNull()
  })
})

describe('optional library search choices', () => {
  it('can decline an optional search without changing or shuffling the library', () => {
    const seat = createSeat()
    seat.pendingLandcycling = {
      landType: 'basic land',
      keyword: 'search',
      searchKind: 'basic-land',
      searchValue: 'Basic',
      optionalSearch: true,
      candidateCardIds: ['forest'],
    }
    const originalLibrary = [...seat.mainDeck]

    expect(resolveLandcycling(seat, null, () => 0, true)).toEqual({
      ok: true,
      found: false,
      declined: true,
    })
    expect(seat.mainDeck).toEqual(originalLibrary)
    expect(seat.pendingLandcycling).toBeNull()
  })

  it('allows an optional search to fail to find and shuffle after searching', () => {
    const seat = createSeat()
    seat.pendingLandcycling = {
      landType: 'basic land',
      keyword: 'search',
      searchKind: 'basic-land',
      searchValue: 'Basic',
      optionalSearch: true,
      candidateCardIds: [],
    }
    const originalLibrary = [...seat.mainDeck]

    expect(resolveLandcycling(seat, null, () => 0)).toMatchObject({
      ok: true,
      found: false,
    })
    expect(seat.mainDeck).not.toEqual(originalLibrary)
    expect(seat.pendingLandcycling).toBeNull()
  })

  it('puts a searched-for land onto the battlefield tapped when requested', () => {
    const seat = createSeat()
    seat.id = 1
    const forest = { id: 'forest', name: 'Forest', type_line: 'Basic Land — Forest' }
    seat.mainDeck = [forest]
    seat.pendingLandcycling = {
      landType: 'basic land',
      keyword: 'search',
      searchKind: 'basic-land',
      searchValue: 'Basic',
      destination: 'battlefieldTapped',
      candidateCardIds: [forest.id],
    }

    expect(resolveLandcycling(seat, forest.id)).toMatchObject({
      ok: true,
      found: true,
      destination: 'battlefieldTapped',
    })
    expect(seat.battlefieldCards).toMatchObject([{ id: forest.id, rotation: 90, ownerSeatId: 1 }])
    expect(seat.battlefieldCount).toBe(1)
    expect(seat.handCards).toHaveLength(3)
  })

  it('shuffles first, then puts a searched card on top when requested', () => {
    const seat = createSeat()
    const forest = { id: 'forest', name: 'Forest', type_line: 'Basic Land — Forest' }
    seat.mainDeck = [
      { id: 'filler-a', name: 'Filler A', type_line: 'Sorcery' },
      forest,
      { id: 'filler-b', name: 'Filler B', type_line: 'Instant' },
    ]
    seat.pendingLandcycling = {
      landType: 'basic land',
      keyword: 'search',
      searchKind: 'basic-land',
      searchValue: 'Basic',
      destination: 'libraryTop',
      reveal: true,
      candidateCardIds: [forest.id],
    }

    expect(resolveLandcycling(seat, forest.id, () => 0)).toMatchObject({
      ok: true,
      found: true,
      destination: 'libraryTop',
      revealedCardName: 'Forest',
    })
    expect(seat.mainDeck.at(-1)).toMatchObject({ id: forest.id })
    expect(seat.mainDeck).toHaveLength(3)
    expect(seat.pendingLandcycling).toBeNull()
  })
})

describe('shuffleLibrary', () => {
  it('shuffles the library without changing its cards', () => {
    const seat = createSeat()
    const originalNames = seat.mainDeck.map((card) => card.name)

    expect(shuffleLibrary(seat, () => 0)).toEqual({ ok: true })
    expect(seat.mainDeck.map((card) => card.name)).not.toEqual(originalNames)
    expect(seat.mainDeck.map((card) => card.name).sort()).toEqual(originalNames.sort())
  })

  it('returns the hand, shuffles, and draws exactly seven cards', () => {
    const seat = createSeat()

    expect(mulligan(seat, createRulesRuntimeState(), () => 0)).toEqual({ ok: true })
    expect(seat.handCards).toHaveLength(7)
    expect(seat.handCount).toBe(7)
    expect(seat.handCards.every((card) => typeof card.id === 'string')).toBe(true)
    expect(seat.mainDeck).toHaveLength(6)
    expect([...seat.handCards, ...seat.mainDeck].map((card) => card.name).sort()).toEqual(
      [...Array.from({ length: 10 }, (_, index) => `Deck ${index + 1}`), 'Hand 1', 'Hand 2', 'Hand 3'].sort(),
    )
  })

  it('draws seven from the library when the hand is empty', () => {
    const seat = createSeat()
    seat.handCards = []
    seat.handCount = 0

    expect(mulligan(seat, createRulesRuntimeState(), () => 0)).toEqual({ ok: true })
    expect(seat.handCards).toHaveLength(7)
    expect(seat.handCount).toBe(7)
    expect(seat.mainDeck).toHaveLength(3)
  })

  it('exiles the hand and draws the same number without shuffling or consuming a mulligan', () => {
    const seat = createSeat()
    const serumPowderOracle = '{T}: Add {C}.\nAny time you could mulligan and this card is in your hand, you may exile all the cards from your hand, then draw that many cards. (You can do this in addition to taking mulligans.)'
    seat.handCards = [
      { id: 'powder', name: 'Serum Powder', oracle_text: serumPowderOracle },
      { id: 'kept-out', name: 'Hand card' },
    ]
    seat.handCount = 2
    const libraryBefore = [...seat.mainDeck]
    const turnState = createRulesRuntimeState()

    expect(serumPowderMulligan(seat, (count, sourceCardId) =>
      performDrawEvent([seat], turnState, seat.id, count, sourceCardId), turnState)).toMatchObject({
      ok: true,
      exiledCount: 2,
      drawnCount: 2,
    })
    expect(seat.exileCards).toEqual([
      { id: 'powder', name: 'Serum Powder', oracle_text: serumPowderOracle },
      { id: 'kept-out', name: 'Hand card' },
    ])
    expect(seat.handCards.map((card) => card.name)).toEqual(['Deck 10', 'Deck 9'])
    expect(seat.mainDeck).toEqual(libraryBefore.slice(0, -2))
    expect(seat.handCount).toBe(2)
    expect(seat.deckCount).toBe(8)
    expect(turnState.mulliganWindowOpen).toBe(true)
  })

  it('rejects Serum Powder use unless one is in hand and the mulligan window is available', () => {
    const seat = createSeat()
    expect(serumPowderMulligan(seat, undefined, createRulesRuntimeState()))
      .toMatchObject({ ok: false, error: 'Serum Powder must be in your hand to use this ability.' })
    seat.handCards[0] = { id: 'powder', name: 'Serum Powder' }
    seat.battlefieldCards.push({ id: 'permanent' })
    expect(serumPowderMulligan(seat, undefined, createRulesRuntimeState())).toEqual({
      ok: false,
      error: 'Move all cards off your battlefield before using Serum Powder.',
    })
  })

  it('rejects regular and Serum Powder mulligans after the opening window closes', () => {
    const seat = createSeat()
    seat.handCards = [{ id: 'powder', name: 'Serum Powder', oracle_text: '{T}: Add {C}.\nAny time you could mulligan and this card is in your hand, you may exile all the cards from your hand, then draw that many cards. (You can do this in addition to taking mulligans.)' }]
    seat.handCount = 1
    const closedTurnState = {
      ...createRulesRuntimeState(),
      mulliganWindowOpen: false,
    }
    const handBefore = [...seat.handCards]
    const libraryBefore = [...seat.mainDeck]
    const closedWindowError = {
      ok: false,
      error: 'The opening-hand mulligan window has closed.',
    }

    expect(mulligan(seat, closedTurnState)).toEqual(closedWindowError)
    expect(serumPowderMulligan(seat, () => ({ ok: true, drawnCount: 1 }), closedTurnState))
      .toEqual(closedWindowError)
    expect(seat.handCards).toEqual(handBefore)
    expect(seat.mainDeck).toEqual(libraryBefore)
    expect(seat.exileCards ?? []).toEqual([])
  })

  it('rejects an undersized hand and library without changing either', () => {
    const seat = createSeat()
    seat.mainDeck = seat.mainDeck.slice(0, 2)
    const deckBefore = [...seat.mainDeck]
    const handBefore = [...seat.handCards]

    expect(mulligan(seat, createRulesRuntimeState())).toMatchObject({ ok: false })
    expect(seat.mainDeck).toEqual(deckBefore)
    expect(seat.handCards).toEqual(handBefore)
    expect(seat.handCount).toBe(3)
  })

  it('draws the full exiled hand size and loses if the library runs out', () => {
    const seat = createSeat()
    seat.handCards = [
      { id: 'powder', name: 'Serum Powder', oracle_text: '{T}: Add {C}.\nAny time you could mulligan and this card is in your hand, you may exile all the cards from your hand, then draw that many cards. (You can do this in addition to taking mulligans.)' },
      { id: 'hand-1', name: 'Hand 1' },
      { id: 'hand-2', name: 'Hand 2' },
    ]
    seat.handCount = 3
    seat.mainDeck = [{ id: 'library-card', name: 'Library card' }]
    seat.deckCount = 1
    const turnState = createRulesRuntimeState()
    const response = serumPowderMulligan(seat, (count, sourceCardId) =>
      performDrawEvent([seat], turnState, seat.id, count, sourceCardId), turnState)

    expect(response).toMatchObject({ ok: true, exiledCount: 3, drawnCount: 1 })
    expect(seat.exileCards).toHaveLength(3)
    expect(seat.handCards.map((card) => card.name)).toEqual(['Library card'])
    expect(seat.mainDeck).toHaveLength(0)
    expect(seat.pendingLossReason).toBe('draw')
    expect(performStateBasedActions([seat], turnState).eliminatedSeatIds).toEqual([seat.id])
    expect(seat.isEliminated).toBe(true)
  })

  it('returns a pending Dredge replacement choice from Serum Powder draws', () => {
    const seat = createSeat()
    seat.handCards = [{ id: 'powder', name: 'Serum Powder', oracle_text: '{T}: Add {C}.\nAny time you could mulligan and this card is in your hand, you may exile all the cards from your hand, then draw that many cards. (You can do this in addition to taking mulligans.)' }]
    seat.handCount = 1
    const turnState = createRulesRuntimeState()
    const pendingDredgeChoice = {
      seatId: seat.id,
      count: 1,
      sourceCardId: 'powder',
      candidates: [{ id: 'dredge-card', name: 'Dredge card', seatId: seat.id }],
    }

    expect(serumPowderMulligan(seat, () => ({
      ok: true,
      pendingDredgeChoice,
      drawnCount: 0,
    }), turnState)).toMatchObject({
      ok: true,
      exiledCount: 1,
      drawnCount: 0,
      pendingDredgeChoice,
    })
  })

  it('rejects mulligans while a card is on the battlefield without changing state', () => {
    const seat = createSeat()
    seat.battlefieldCards.push({ id: 'battlefield-card', name: 'Creature' })
    const deckBefore = [...seat.mainDeck]
    const handBefore = [...seat.handCards]

    expect(mulligan(seat, createRulesRuntimeState())).toEqual({ ok: false, error: 'Move all cards off your battlefield before taking a mulligan.' })
    expect(seat.mainDeck).toEqual(deckBefore)
    expect(seat.handCards).toEqual(handBefore)
    expect(seat.handCount).toBe(3)
  })
})

describe('fetchBasicLand', () => {
  it('puts a matching basic onto the battlefield and shuffles the remaining library', () => {
    const seat = createSeat()
    seat.fetchableBasicLands = ['Forest']
    seat.mainDeck = [
      { id: 'mountain', name: 'Mountain', tags: ['Land', 'Basic Land', 'Mountain'] },
      { id: 'forest', name: 'Forest', tags: ['Land', 'Basic Land', 'Forest'], cmc: 0 },
      { id: 'island', name: 'Island', tags: ['Land', 'Basic Land', 'Island'] },
    ]

    expect(fetchBasicLand(seat, 'Forest', () => 0)).toEqual({ ok: true })
    expect(seat.battlefieldCards[0]).toMatchObject({
      id: 'forest', name: 'Forest', cmc: 0, isFlipped: false, x: 50, y: 50,
    })
    expect(seat.mainDeck.map((card) => card.id)).toEqual(['island', 'mountain'])
    expect(seat.fetchableBasicLands).toEqual(['Forest'])
  })

  it('can fetch Wastes as a basic land without treating it as a basic land type', () => {
    const seat = createSeat()
    seat.fetchableBasicLands = ['Wastes']
    seat.mainDeck = [{ id: 'wastes', name: 'Wastes', tags: ['Land', 'Basic Land'] }]

    expect(fetchBasicLand(seat, 'Wastes', () => 0)).toEqual({ ok: true })
    expect(seat.battlefieldCards[0]).toMatchObject({ id: 'wastes', name: 'Wastes' })
  })

  it('rejects a type absent from the import snapshot without changing state', () => {
    const seat = createSeat()
    seat.fetchableBasicLands = ['Forest']
    seat.mainDeck = [{ id: 'island', tags: ['Land', 'Basic Land', 'Island'] }]
    const libraryBefore = [...seat.mainDeck]

    expect(fetchBasicLand(seat, 'Island').ok).toBe(false)
    expect(seat.mainDeck).toEqual(libraryBefore)
    expect(seat.battlefieldCards).toEqual([])
  })

  it('does not change state when the selected basic is no longer in the library', () => {
    const seat = createSeat()
    seat.fetchableBasicLands = ['Forest']
    seat.mainDeck = [{ id: 'nonbasic-forest', tags: ['Land', 'Forest'] }]
    const libraryBefore = [...seat.mainDeck]

    expect(fetchBasicLand(seat, 'Forest')).toMatchObject({ ok: false })
    expect(seat.mainDeck).toEqual(libraryBefore)
    expect(seat.battlefieldCards).toEqual([])
  })
})

describe('Discover', () => {
  it('exiles through lands and over-limit cards, then randomly bottoms them around the found card', () => {
    const seat = createSeat()
    seat.mainDeck = [
      { id: 'remaining', name: 'Remaining', cmc: 1, type_line: 'Sorcery' },
      { id: 'found', name: 'Found Creature', cmc: 3, type_line: 'Creature — Elf' },
      { id: 'land', name: 'Forest', cmc: 0, type_line: 'Basic Land — Forest' },
      { id: 'too-expensive', name: 'Expensive', cmc: 4, type_line: 'Sorcery' },
    ]

    expect(beginDiscover(seat, 3, () => 0)).toMatchObject({
      ok: true,
      found: true,
      pendingDiscover: { manaValue: 3, card: { id: 'found' }, exiledCount: 3 },
    })
    expect(seat.mainDeck.map((card) => card.id)).toEqual(['land', 'too-expensive', 'remaining'])
    expect(resolveDiscover(seat, 'hand')).toEqual({ ok: true, destination: 'hand' })
    expect(seat.handCards.at(-1)).toMatchObject({ id: 'found', name: 'Found Creature' })
    expect(seat.pendingDiscover).toBeNull()
  })

  it('requires a discovered card to use the spell-casting path instead of entering directly', () => {
    const seat = createSeat()
    seat.pendingDiscover = { manaValue: 4, card: { id: 'creature', type_line: 'Creature — Elf' } }

    expect(resolveDiscover(seat, 'cast')).toMatchObject({ ok: false })
    expect(seat.battlefieldCards).toHaveLength(0)
    expect(seat.pendingDiscover?.card.id).toBe('creature')
  })

  it('bottoms all exiled cards in random order when nothing qualifies', () => {
    const seat = createSeat()
    seat.mainDeck = [
      { id: 'one', cmc: 1, type_line: 'Creature' },
      { id: 'land', cmc: 0, type_line: 'Basic Land — Island' },
      { id: 'two', cmc: 2, type_line: 'Sorcery' },
    ]
    const result = beginDiscover(seat, 0, () => 0)

    expect(result).toMatchObject({ ok: true, found: false, exiledCount: 3 })
    expect(seat.mainDeck.map((card) => card.id)).toEqual(['land', 'one', 'two'])
    expect(seat.pendingDiscover).toBeUndefined()
  })

  it('rejects invalid mana values without changing the library', () => {
    const seat = createSeat()
    const originalLibrary = [...seat.mainDeck]

    expect(beginDiscover(seat, -1).ok).toBe(false)
    expect(beginDiscover(seat, 1.5).ok).toBe(false)
    expect(seat.mainDeck).toEqual(originalLibrary)
  })

  it('blocks conflicting library actions until the Discover choice is resolved', () => {
    const seat = createSeat()
    seat.pendingDiscover = { manaValue: 2, card: { id: 'found', name: 'Found' }, exiledCount: 1 }
    const originalLibrary = [...seat.mainDeck]

    expect(shuffleLibrary(seat)).toMatchObject({ ok: false })
    expect(beginInspection(seat, 'scry')).toMatchObject({ ok: false })
    expect(beginDiscover(seat, 2)).toMatchObject({ ok: false })
    expect(seat.mainDeck).toEqual(originalLibrary)
  })
})

describe('Cascade', () => {
  it('exiles until finding a nonland with mana value strictly below X', () => {
    const seat = createSeat()
    seat.mainDeck = [
      { id: 'remaining', name: 'Remaining', cmc: 0, type_line: 'Creature' },
      { id: 'found', name: 'Found', cmc: 2, type_line: 'Sorcery' },
      { id: 'equal', name: 'Equal', cmc: 3, type_line: 'Instant' },
      { id: 'land', name: 'Land', cmc: 0, type_line: 'Basic Land — Forest' },
    ]

    expect(beginCascade(seat, 3)).toMatchObject({
      ok: true,
      found: true,
      pendingCascade: { manaValue: 3, card: { id: 'found' }, exiledCount: 3 },
    })
    expect(seat.mainDeck.map((card) => card.id)).toEqual(['remaining'])
    expect(resolveCascade(seat, 'cast', () => 0)).toEqual({ ok: true, destination: 'battlefield' })
    expect(seat.battlefieldCards[0]).toMatchObject({ id: 'found', type_line: 'Sorcery' })
    expect(seat.mainDeck.map((card) => card.id).sort()).toEqual(['equal', 'land', 'remaining'])
    expect(seat.pendingCascade).toBeNull()
  })

  it('puts the hit card and all skipped cards on the bottom when not cast', () => {
    const seat = createSeat()
    seat.mainDeck = [
      { id: 'remaining', cmc: 0, type_line: 'Creature' },
      { id: 'found', cmc: 1, type_line: 'Creature' },
      { id: 'equal', cmc: 2, type_line: 'Instant' },
    ]

    beginCascade(seat, 2)
    expect(resolveCascade(seat, 'bottom', () => 0)).toEqual({ ok: true, destination: 'library' })
    expect(seat.mainDeck.map((card) => card.id).sort()).toEqual(['equal', 'found', 'remaining'])
    expect(seat.battlefieldCards).toEqual([])
  })

  it('returns every card to the library in random order when no card qualifies', () => {
    const seat = createSeat()
    seat.mainDeck = [
      { id: 'creature', cmc: 1, type_line: 'Creature' },
      { id: 'land', cmc: 0, type_line: 'Land' },
    ]
    const result = beginCascade(seat, 1, () => 0)

    expect(result).toMatchObject({ ok: true, found: false, exiledCount: 2 })
    expect(seat.mainDeck.map((card) => card.id)).toEqual(['creature', 'land'])
    expect(seat.pendingCascade).toBeUndefined()
  })

  it('blocks other library actions while a Cascade choice is pending', () => {
    const seat = createSeat()
    seat.pendingCascade = {
      manaValue: 3,
      card: { id: 'cascade-hit', name: 'Hit' },
      exiledCards: [],
      exiledCount: 1,
    }
    const originalLibrary = [...seat.mainDeck]

    expect(shuffleLibrary(seat)).toMatchObject({ ok: false })
    expect(beginDiscover(seat, 3)).toMatchObject({ ok: false })
    expect(beginInspection(seat, 'scry')).toMatchObject({ ok: false })
    expect(seat.mainDeck).toEqual(originalLibrary)
  })
})

describe('library search projection', () => {
  it('returns searchable details for the selected library and assigns missing IDs', () => {
    const seat = {
      mainDeck: [
        { name: 'Forest', type_line: 'Basic Land', imageUrl: 'https://cards.scryfall.io/forest.jpg' },
        { id: 'existing-id', name: 'Bear', type_line: 'Creature', imageUrl: 'https://cards.scryfall.io/bear.jpg', tags: ['Creature'] },
      ],
    }

    const result = getLibrarySearchCards(seat)

    expect(result).toMatchObject({ ok: true, assignedIds: true, cards: [
      { name: 'Forest', type_line: 'Basic Land', imageUrl: 'https://cards.scryfall.io/forest.jpg' },
      { id: 'existing-id', name: 'Bear', tags: ['Creature'] },
    ] })
    expect(typeof seat.mainDeck[0].id).toBe('string')
  })

  it('rejects an unavailable library', () => {
    expect(getLibrarySearchCards(undefined)).toMatchObject({ ok: false })
  })
})
