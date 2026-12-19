import { describe, expect, it } from 'vitest'
import { adjustCardNumberCounter, adjustCardPowerToughness, adjustPlusOneCounters, copyCardToBattlefield, createTokenOnBattlefield, deleteBattlefieldCard, denoteCardAsToken, exileAllGraveyard, makeTokenCopy, moveCardToExile, moveCardToBattlefield, moveCardToCommandZone, moveCardToGraveyard, moveCardToHand, moveCardToLibrary, moveTopCardToBattlefield, reorderHandCards, rotateBattlefieldCard, setDungeonRoom, sortHandByManaValue, toggleCardCounters, toggleCardFace, toggleCardNumberCounter, toggleCardPowerToughness, toggleCardTransform, untapBattlefieldCards, getFetchableBasicLands } from '../server/table/card-movement.mjs'
import { drawCard } from '../server/table/library-actions.mjs'

function createSeats(): any {
  return [
    {
      id: 1,
      mainDeck: [{ name: 'Island' }, { name: 'Forest' }, { name: 'Mountain' }],
      handCount: 1,
      handCards: [{ id: 'hand-card', name: 'Forest', type_line: 'Land', scryfall_uri: 'https://scryfall.com/card/forest', imageUrl: 'https://cards.scryfall.io/forest.jpg' }],
      graveyardCount: 1,
      graveyardCards: [{ id: 'graveyard-card', name: 'Wastes', type_line: 'Land', scryfall_uri: 'https://scryfall.com/card/wastes', imageUrl: 'https://cards.scryfall.io/wastes.jpg' }],
      exileCount: 1,
      exileCards: [{ id: 'exile-card', name: 'Plains', type_line: 'Land', scryfall_uri: 'https://scryfall.com/card/plains', imageUrl: 'https://cards.scryfall.io/plains.jpg' }],
      commanderCard: null,
      companionCard: null,
      battlefieldCards: [{ id: 'board-card', name: 'Elf', type_line: 'Creature', scryfall_uri: 'https://scryfall.com/card/elf', imageUrl: 'https://cards.scryfall.io/elf.jpg', x: 20, y: 30 }],
    },
    { id: 2, mainDeck: [], handCount: 0, handCards: [], graveyardCount: 0, graveyardCards: [], exileCount: 0, exileCards: [], commanderCard: null, companionCard: null, battlefieldCards: [] },
  ]
}

describe('command zones', () => {
  it('moves one of the seat cards into an empty slot and allows dragging it to a battlefield', () => {
    const seats = createSeats()

    expect(moveCardToCommandZone(seats, { id: 'hand-card', targetSeatId: 1, zone: 'commander' })).toEqual({ ok: true })
    expect(seats[0].handCards).toEqual([])
    expect(seats[0].handCount).toBe(0)
    expect(seats[0].commanderCard).toMatchObject({ id: 'hand-card', name: 'Forest' })

    expect(moveCardToBattlefield(seats, { id: 'hand-card', targetSeatId: 1, x: 55, y: 45 })).toEqual({ ok: true })
    expect(seats[0].commanderCard).toBeNull()
    expect(seats[0].battlefieldCards.at(-1)).toMatchObject({ id: 'hand-card', x: 55, y: 45 })
  })

  it('rejects another card when the requested slot is occupied without losing either card', () => {
    const seats = createSeats()
    seats[0].commanderCard = { id: 'commander', name: 'Commander' }

    expect(moveCardToCommandZone(seats, { id: 'hand-card', targetSeatId: 1, zone: 'commander' })).toMatchObject({ ok: false })
    expect(seats[0].handCards).toHaveLength(1)
    expect(seats[0].commanderCard.id).toBe('commander')
  })

  it('allows dragging a command card back to hand, library, and graveyard', () => {
    const handSeats = createSeats()
    handSeats[0].commanderCard = { id: 'commander-hand', name: 'Commander' }
    expect(moveCardToHand(handSeats, { id: 'commander-hand', targetSeatId: 1 })).toEqual({ ok: true })
    expect(handSeats[0].commanderCard).toBeNull()
    expect(handSeats[0].handCards.at(-1)).toMatchObject({ id: 'commander-hand' })

    const librarySeats = createSeats()
    librarySeats[0].companionCard = { id: 'companion-library', name: 'Companion' }
    expect(moveCardToLibrary(librarySeats, { id: 'companion-library', targetSeatId: 1 })).toEqual({ ok: true })
    expect(librarySeats[0].companionCard).toBeNull()
    expect(librarySeats[0].mainDeck.at(-1)).toMatchObject({ name: 'Companion' })

    const graveyardSeats = createSeats()
    graveyardSeats[0].commanderCard = { id: 'commander-graveyard', name: 'Commander' }
    expect(moveCardToGraveyard(graveyardSeats, { id: 'commander-graveyard', targetSeatId: 1 })).toEqual({ ok: true })
    expect(graveyardSeats[0].commanderCard).toBeNull()
    expect(graveyardSeats[0].graveyardCards.at(-1)).toMatchObject({ id: 'commander-graveyard' })
  })

  it('moves Attraction and Contraption cards from their separate piles to the battlefield', () => {
    const seats = createSeats()
    seats[0].attractionPile = [{ id: 'attraction-top', name: 'Theater of Horrors', type_line: 'Artifact — Attraction' }]
    seats[0].contraptionPile = [{ id: 'contraption-top', name: 'Contraption', type_line: 'Artifact — Contraption' }]

    expect(moveCardToBattlefield(seats, { id: 'attraction-top', targetSeatId: 1, x: 20, y: 30 })).toEqual({ ok: true })
    expect(moveCardToBattlefield(seats, { id: 'contraption-top', targetSeatId: 1, x: 40, y: 50 })).toEqual({ ok: true })
    expect(seats[0].attractionPile).toEqual([])
    expect(seats[0].contraptionPile).toEqual([])
    expect(seats[0].battlefieldCards.slice(-2)).toMatchObject([
      { id: 'attraction-top', isFlipped: false, x: 20, y: 30 },
      { id: 'contraption-top', isFlipped: false, x: 40, y: 50 },
    ])
  })

  it('moves the top card of a supplemental deck face-up to the battlefield', () => {
    const seats = createSeats()
    seats[0].attractionPile = [{ id: 'attraction-top', name: 'Attraction' }]

    expect(moveTopCardToBattlefield(seats, {
      sourceSeatId: 1,
      targetSeatId: 1,
      pile: 'attraction',
      x: 35,
      y: 45,
    })).toEqual({ ok: true })
    expect(seats[0].attractionPile).toEqual([])
    expect(seats[0].battlefieldCards.at(-1)).toMatchObject({
      id: 'attraction-top', isFlipped: false, x: 35, y: 45,
    })
  })
})

describe('moveCardToBattlefield', () => {
  it('moves a hand card to another seat battlefield and decrements the hand count', () => {
    const seats = createSeats()

    const result = moveCardToBattlefield(seats, { id: 'hand-card', targetSeatId: 2, x: 65, y: 40 })

    expect(result).toEqual({ ok: true })
    expect(seats[0].handCards).toEqual([])
    expect(seats[0].handCount).toBe(0)
    expect(seats[1].battlefieldCards[0]).toMatchObject({ id: 'hand-card', name: 'Forest', x: 65, y: 40 })
  })

  it('moves the selected Library card face down and preserves its tags', () => {
    const seats = createSeats()
    seats[0].mainDeck = [{ id: 'library-forest', name: 'Forest', type_line: 'Basic Land — Forest', cmc: 0, tags: ['Land', 'Basic Land', 'Forest'] }]

    expect(moveCardToBattlefield(seats, { id: 'library-forest', targetSeatId: 2, x: 30, y: 45 })).toEqual({ ok: true })
    expect(seats[0].mainDeck).toEqual([])
    expect(seats[1].battlefieldCards[0]).toMatchObject({
      id: 'library-forest',
      name: 'Forest',
      cmc: 0,
      tags: ['Land', 'Basic Land', 'Forest'],
      isFlipped: true,
      x: 30,
      y: 45,
    })
  })

  it('moves a battlefield card between seats and clamps its position', () => {
    const seats = createSeats()

    const result = moveCardToBattlefield(seats, { id: 'board-card', targetSeatId: 2, x: 120, y: -10 })

    expect(result).toEqual({ ok: true })
    expect(seats[0].battlefieldCards).toEqual([])
    expect(seats[1].battlefieldCards[0]).toMatchObject({ id: 'board-card', x: 100, y: 0 })
  })

  it('moves a graveyard card to a battlefield and decrements its graveyard count', () => {
    const seats = createSeats()

    expect(moveCardToBattlefield(seats, { id: 'graveyard-card', targetSeatId: 2, x: 45, y: 55 })).toEqual({ ok: true })
    expect(seats[0].graveyardCards).toEqual([])
    expect(seats[0].graveyardCount).toBe(0)
    expect(seats[1].battlefieldCards[0]).toMatchObject({ id: 'graveyard-card', name: 'Wastes', x: 45, y: 55 })
  })

  it('moves an exiled card to a battlefield and decrements its exile count', () => {
    const seats = createSeats()

    expect(moveCardToBattlefield(seats, { id: 'exile-card', targetSeatId: 2, x: 45, y: 55 })).toEqual({ ok: true })
    expect(seats[0].exileCards).toEqual([])
    expect(seats[0].exileCount).toBe(0)
    expect(seats[1].battlefieldCards[0]).toMatchObject({ id: 'exile-card', name: 'Plains', x: 45, y: 55 })
  })

  it('rejects invalid targets, coordinates, or cards without mutating state', () => {
    const seats = createSeats()

    expect(moveCardToBattlefield(seats, { id: 'hand-card', targetSeatId: 9, x: 50, y: 50 }).ok).toBe(false)
    expect(moveCardToBattlefield(seats, { id: 'hand-card', targetSeatId: 2, x: Number.NaN, y: 50 }).ok).toBe(false)
    expect(moveCardToBattlefield(seats, { id: 'missing-card', targetSeatId: 2, x: 50, y: 50 }).ok).toBe(false)
    expect(seats[0].handCards).toHaveLength(1)
    expect(seats[0].battlefieldCards).toHaveLength(1)
    expect(seats[1].battlefieldCards).toHaveLength(0)
  })
})

describe('moveCardToExile', () => {
  it('moves from the requested graveyard and updates both zone counts', () => {
    const seats = createSeats()
    const duplicate = { id: 'same-id', name: 'Same ID', type_line: 'Artifact' }
    seats[0].graveyardCards.push(duplicate)
    seats[0].graveyardCount = 2
    seats[1].graveyardCards = [{ ...duplicate }]
    seats[1].graveyardCount = 1

    expect(moveCardToExile(seats, {
      id: duplicate.id,
      sourceZone: 'graveyard',
      sourceSeatId: 2,
      targetSeatId: 1,
    })).toEqual({ ok: true })
    expect(seats[0].graveyardCards.map((card) => card.id)).toEqual([
      'graveyard-card', duplicate.id,
    ])
    expect(seats[1].graveyardCards).toEqual([])
    expect(seats[1].graveyardCount).toBe(0)
    expect(seats[0].exileCards.at(-1)).toMatchObject({ id: duplicate.id })
    expect(seats[0].exileCount).toBe(2)
  })

  it('rejects a missing card without changing counts or zones', () => {
    const seats = createSeats()

    expect(moveCardToExile(seats, {
      id: 'missing',
      sourceZone: 'graveyard',
      sourceSeatId: 1,
      targetSeatId: 1,
    })).toMatchObject({ ok: false })
    expect(seats[0].graveyardCards).toHaveLength(1)
    expect(seats[0].graveyardCount).toBe(1)
    expect(seats[0].exileCards).toHaveLength(1)
    expect(seats[0].exileCount).toBe(1)
  })

  it('moves a hand card to exile while updating both counts', () => {
    const seats = createSeats()

    expect(moveCardToExile(seats, {
      id: 'hand-card',
      sourceZone: 'hand',
      sourceSeatId: 1,
      targetSeatId: 1,
    })).toEqual({ ok: true })
    expect(seats[0].handCards).toEqual([])
    expect(seats[0].handCount).toBe(0)
    expect(seats[0].exileCards.at(-1)).toMatchObject({ id: 'hand-card' })
    expect(seats[0].exileCount).toBe(2)
  })

  it('moves a card from the requested library to another seat’s exile', () => {
    const seats = createSeats()
    const selected = { id: 'selected-library-card', name: 'Selected', type_line: 'Sorcery' }
    seats[1].mainDeck.push(selected)
    seats[1].deckCount = seats[1].mainDeck.length

    expect(moveCardToExile(seats, {
      id: selected.id,
      sourceZone: 'library',
      sourceSeatId: 2,
      targetSeatId: 1,
    })).toEqual({ ok: true })
    expect(seats[1].mainDeck).toHaveLength(0)
    expect(seats[1].deckCount).toBe(0)
    expect(seats[0].exileCards.at(-1)).toBe(selected)
    expect(seats[0].exileCount).toBe(2)
  })

  it('supports legacy libraryCards sources for explicit zone moves', () => {
    const seats = createSeats()
    const exileCard = { id: 'legacy-exile-card' }
    const handCard = { id: 'legacy-hand-card' }
    const graveyardCard = { id: 'legacy-graveyard-card' }
    Object.assign(seats[1], {
      mainDeck: undefined,
      libraryCards: [exileCard, handCard, graveyardCard],
      deckCount: 3,
    })

    expect(moveCardToExile(seats, {
      id: exileCard.id, sourceZone: 'library', sourceSeatId: 2, targetSeatId: 1,
    })).toEqual({ ok: true })
    expect(moveCardToHand(seats, {
      id: handCard.id, sourceZone: 'library', sourceSeatId: 2, targetSeatId: 1,
    })).toEqual({ ok: true })
    expect(moveCardToGraveyard(seats, {
      id: graveyardCard.id, sourceZone: 'library', sourceSeatId: 2, targetSeatId: 1,
    })).toEqual({ ok: true })
    expect(seats[1].libraryCards).toEqual([])
    expect(seats[1].deckCount).toBe(0)
    expect(seats[0].exileCount).toBe(2)
    expect(seats[0].handCount).toBe(2)
    expect(seats[0].graveyardCount).toBe(2)
  })

  it('moves an explicitly sourced battlefield card without taking a library duplicate', () => {
    const seats = createSeats()
    const selected = seats[0].battlefieldCards[0]
    seats[0].mainDeck.push({ ...selected, name: 'Library Duplicate' })

    expect(moveCardToExile(seats, {
      id: selected.id,
      sourceZone: 'battlefield',
      sourceSeatId: 1,
      targetSeatId: 2,
    })).toEqual({ ok: true })
    expect(seats[0].battlefieldCards).toHaveLength(0)
    expect(seats[0].battlefieldCount).toBe(0)
    expect(seats[0].mainDeck.at(-1).name).toBe('Library Duplicate')
    expect(seats[1].exileCards.at(-1)).toBe(selected)
    expect(seats[1].exileCount).toBe(seats[1].exileCards.length)
  })

  it('moves a pending discover card into exile and clears the transient source', () => {
    const seats = createSeats()
    const selected = { id: 'pending-discover', name: 'Pending Card' }
    seats[0].pendingDiscover = { card: selected, manaValue: 3 }

    expect(moveCardToExile(seats, {
      id: selected.id,
      sourceZone: 'pendingDiscover',
      sourceSeatId: 1,
      targetSeatId: 1,
    })).toEqual({ ok: true })
    expect(seats[0].pendingDiscover).toBeNull()
    expect(seats[0].exileCards.at(-1)).toBe(selected)
    expect(seats[0].exileCount).toBe(seats[0].exileCards.length)
  })
})

describe('toggleCardFace', () => {
  it('toggles the face state of a battlefield card', () => {
    const seats = createSeats()

    expect(toggleCardFace(seats, 'board-card')).toEqual({ ok: true })
    expect(seats[0].battlefieldCards[0].isFlipped).toBe(true)
    expect(toggleCardFace(seats, 'board-card')).toEqual({ ok: true })
    expect(seats[0].battlefieldCards[0].isFlipped).toBe(false)
  })

  it('rejects missing cards without mutating state', () => {
    const seats = createSeats()

    expect(toggleCardFace(seats, 'missing-card').ok).toBe(false)
    expect(seats[0].battlefieldCards[0].isFlipped).toBeUndefined()
  })
})

describe('toggleCardTransform', () => {
  it('toggles a double-faced card in hand and on the battlefield', () => {
    const seats = createSeats()
    seats[0].handCards[0].backImageUrl = 'https://cards.scryfall.io/forest-back.jpg'
    seats[0].battlefieldCards[0].backImageUrl = 'https://cards.scryfall.io/elf-back.jpg'

    expect(toggleCardTransform(seats, 'hand-card')).toEqual({ ok: true })
    expect(seats[0].handCards[0].isTransformed).toBe(true)
    expect(toggleCardTransform(seats, 'board-card')).toEqual({ ok: true })
    expect(seats[0].battlefieldCards[0].isTransformed).toBe(true)
    expect(toggleCardTransform(seats, 'board-card')).toEqual({ ok: true })
    expect(seats[0].battlefieldCards[0].isTransformed).toBe(false)
  })

  it('rejects cards without a transformed face', () => {
    const seats = createSeats()

    expect(toggleCardTransform(seats, 'board-card').ok).toBe(false)
    expect(toggleCardTransform(seats, 'missing-card').ok).toBe(false)
    expect(seats[0].battlefieldCards[0].isTransformed).toBeUndefined()
  })
})

describe('deleteBattlefieldCard', () => {
  it('deletes a battlefield card and rejects cards that are not present', () => {
    const seats = createSeats()

    expect(deleteBattlefieldCard(seats, 'board-card')).toEqual({ ok: true })
    expect(seats[0].battlefieldCards).toEqual([])
    expect(deleteBattlefieldCard(seats, 'missing-card').ok).toBe(false)
  })
})

describe('copyCardToBattlefield', () => {
  it('copies a card to the requested coordinates and preserves its face data', () => {
    const seats = createSeats()
    const card = {
      ...seats[0].battlefieldCards[0],
      cmc: 2,
      mana_cost: '{1}{G}',
      keywordValues: { Toxic: 2 },
      backImageUrl: 'https://cards.scryfall.io/back.jpg',
      tags: ['Creature'],
      tokens: [{
        id: 'treefolk-token',
        name: 'Treefolk',
        type_line: 'Token Creature — Treefolk',
        scryfall_uri: 'https://scryfall.com/card/tecl/3/treefolk',
        imageUrl: 'https://cards.scryfall.io/normal/treefolk.jpg',
        power: '3',
        toughness: '4',
        colors: ['G'],
        oracle_text: 'Reach',
      }],
      isFlipped: true,
      rotation: 90,
    }

    expect(copyCardToBattlefield(seats, { card, targetSeatId: 2, x: 63.5, y: 41.25 })).toEqual({ ok: true })
    expect(seats[1].battlefieldCards[0]).toMatchObject({
      name: 'Elf',
      cmc: 2,
      mana_cost: '{1}{G}',
      keywordValues: { Toxic: 2 },
      backImageUrl: card.backImageUrl,
      tags: ['Creature'],
      tokens: card.tokens,
      isFlipped: true,
      rotation: 90,
      x: 63.5,
      y: 41.25,
    })
    expect(seats[1].battlefieldCards[0].id).not.toBe(card.id)
    expect(seats[0].battlefieldCards).toHaveLength(1)
  })

  it('rejects invalid card data without changing either battlefield', () => {
    const seats = createSeats()

    expect(copyCardToBattlefield(seats, { card: {}, targetSeatId: 2, x: 50, y: 50 }).ok).toBe(false)
    expect(copyCardToBattlefield(seats, {
      card: {
        name: 'Creature',
        type_line: 'Creature',
        scryfall_uri: 'https://scryfall.com/card/creature',
        imageUrl: 'https://cards.scryfall.io/creature.jpg',
        keywordValues: { Unknown: 2 },
      },
      targetSeatId: 2,
      x: 50,
      y: 50,
    }).ok).toBe(false)
    expect(seats[0].battlefieldCards).toHaveLength(1)
    expect(seats[1].battlefieldCards).toHaveLength(0)
  })
})

describe('createTokenOnBattlefield', () => {
  it('creates a battlefield card from token metadata on the source card', () => {
    const seats = createSeats()
    seats[0].battlefieldCards[0].tokens = [{
      id: 'treefolk-token',
      name: 'Treefolk',
      type_line: 'Token Creature — Treefolk',
      scryfall_uri: 'https://scryfall.com/card/tecl/3/treefolk',
      imageUrl: 'https://cards.scryfall.io/normal/treefolk.jpg',
      power: '3',
      toughness: '4',
      colors: ['G'],
      keywords: ['Toxic'],
      keywordValues: { Toxic: 1 },
      oracle_text: 'Reach',
    }]

    expect(createTokenOnBattlefield(seats, { cardId: 'board-card', tokenId: 'treefolk-token' })).toEqual({ ok: true })
    expect(seats[0].battlefieldCards).toHaveLength(2)
    expect(seats[0].battlefieldCards.at(-1)).toMatchObject({
      name: 'Treefolk',
      type_line: 'Token Creature — Treefolk',
      imageUrl: 'https://cards.scryfall.io/normal/treefolk.jpg',
      power: '3',
      toughness: '4',
      colors: ['G'],
      keywordValues: { Toxic: 1 },
      oracle_text: 'Reach',
      x: 28,
      y: 38,
    })
    expect(seats[0].battlefieldCards.at(-1).id).not.toBe('board-card')
  })

  it('creates all related tokens, including an emblem, in one request', () => {
    const seats = createSeats()
    seats[0].battlefieldCards[0].tokens = [
      {
        id: 'cat-token',
        name: 'Cat',
        type_line: 'Token Creature — Cat',
        scryfall_uri: 'https://scryfall.com/card/tst/1/cat',
        colors: ['W'],
        power: '2',
        toughness: '2',
      },
      {
        id: 'ajani-emblem',
        name: 'Ajani Emblem',
        type_line: 'Emblem',
        scryfall_uri: 'https://scryfall.com/card/tst/2/ajani-emblem',
        colors: [],
        oracle_text: 'Whenever a creature enters the battlefield under your control, you may draw a card.',
      },
    ]

    expect(createTokenOnBattlefield(seats, { cardId: 'board-card', tokenIds: ['cat-token', 'ajani-emblem'] })).toEqual({ ok: true })
    expect(seats[0].battlefieldCards.slice(1).map(({ name, type_line }) => ({ name, type_line }))).toEqual([
      { name: 'Cat', type_line: 'Token Creature — Cat' },
      { name: 'Ajani Emblem', type_line: 'Emblem' },
    ])
    expect(seats[0].battlefieldCards[1].x).not.toBe(seats[0].battlefieldCards[2].x)
  })

  it('rejects tokens not associated with the source card', () => {
    const seats = createSeats()

    expect(createTokenOnBattlefield(seats, { cardId: 'board-card', tokenId: 'unrelated-token' }).ok).toBe(false)
    expect(seats[0].battlefieldCards).toHaveLength(1)
  })
})

describe('setDungeonRoom', () => {
  it('changes a room only for a Dungeon on the requesting seat battlefield', () => {
    const seats = createSeats()
    const dungeon = seats[0].battlefieldCards[0]
    dungeon.type_line = 'Dungeon'
    dungeon.oracle_text = 'Cave Entrance — Scry 1.\nGoblin Lair — Create a token.'

    expect(setDungeonRoom(seats, 1, { cardId: 'board-card', roomIndex: 1 })).toEqual({ ok: true })
    expect(dungeon.dungeonRoom).toBe(1)
    expect(setDungeonRoom(seats, 2, { cardId: 'board-card', roomIndex: 0 }).ok).toBe(false)
    expect(setDungeonRoom(seats, 1, { cardId: 'board-card', roomIndex: 2 }).ok).toBe(false)
    expect(dungeon.dungeonRoom).toBe(1)
  })
})

describe('makeTokenCopy', () => {
  it('copies the selected battlefield card and marks only the copy as a token', () => {
    const seats = createSeats()
    seats[0].battlefieldCards[0].tags = ['Creature']
    seats[0].battlefieldCards[0].power = '2'
    seats[0].battlefieldCards[0].toughness = '2'
    seats[0].battlefieldCards[0].colors = ['G']
    seats[0].battlefieldCards[0].keywordValues = { Bushido: 1 }

    expect(makeTokenCopy(seats, 'board-card')).toEqual({ ok: true })
    expect(seats[0].battlefieldCards).toHaveLength(2)
    expect(seats[0].battlefieldCards[0]).not.toHaveProperty('isToken', true)
    expect(seats[0].battlefieldCards[1]).toMatchObject({
      name: 'Elf',
      type_line: 'Creature',
      imageUrl: 'https://cards.scryfall.io/elf.jpg',
      power: '2',
      toughness: '2',
      colors: ['G'],
      keywordValues: { Bushido: 1 },
      isToken: true,
      tags: ['Creature', 'Token'],
      x: 28,
      y: 38,
    })
    expect(seats[0].battlefieldCards[1].id).not.toBe('board-card')
  })

  it('rejects cards no longer on a battlefield without adding a copy', () => {
    const seats = createSeats()

    expect(makeTokenCopy(seats, 'missing-card').ok).toBe(false)
    expect(seats[0].battlefieldCards).toHaveLength(1)
  })
})

describe('denoteCardAsToken', () => {
  it('marks the selected battlefield card without creating a copy', () => {
    const seats = createSeats()
    seats[0].battlefieldCards[0].tags = ['Creature']

    expect(denoteCardAsToken(seats, 'board-card')).toEqual({ ok: true })
    expect(seats[0].battlefieldCards).toHaveLength(1)
    expect(seats[0].battlefieldCards[0]).toMatchObject({ isToken: true, tags: ['Creature', 'Token'] })
    expect(denoteCardAsToken(seats, 'board-card')).toEqual({ ok: true })
    expect(seats[0].battlefieldCards[0].tags).toEqual(['Creature', 'Token'])
  })

  it('rejects a card that is no longer on a battlefield', () => {
    const seats = createSeats()

    expect(denoteCardAsToken(seats, 'missing-card').ok).toBe(false)
    expect(seats[0].battlefieldCards).toHaveLength(1)
  })
})

describe('creature plus-one counters', () => {
  it('toggles the display and adjusts the count through zero into negatives', () => {
    const seats = createSeats()
    const card = seats[0].battlefieldCards[0]

    expect(toggleCardCounters(seats, card.id)).toEqual({ ok: true })
    expect(card.showPlusOneCounters).toBe(true)
    expect(card.plusOneCounters).toBe(0)
    expect(adjustPlusOneCounters(seats, { cardId: card.id, delta: 1 })).toEqual({ ok: true })
    expect(adjustPlusOneCounters(seats, { cardId: card.id, delta: 1 })).toEqual({ ok: true })
    expect(adjustPlusOneCounters(seats, { cardId: card.id, delta: -1 })).toEqual({ ok: true })
    expect(adjustPlusOneCounters(seats, { cardId: card.id, delta: -1 })).toEqual({ ok: true })
    expect(adjustPlusOneCounters(seats, { cardId: card.id, delta: -1 })).toEqual({ ok: true })
    expect(card.plusOneCounters).toBe(-1)
    expect(toggleCardCounters(seats, card.id)).toEqual({ ok: true })
    expect(card.showPlusOneCounters).toBe(false)
    expect(card.plusOneCounters).toBe(-1)
  })

  it('allows non-creatures and rejects invalid adjustments without mutation', () => {
    const seats = createSeats()
    seats[0].battlefieldCards[0].type_line = 'Enchantment'
    const card = seats[0].battlefieldCards[0]

    expect(toggleCardCounters(seats, card.id)).toEqual({ ok: true })
    expect(adjustPlusOneCounters(seats, { cardId: card.id, delta: 1 })).toEqual({ ok: true })
    expect(adjustPlusOneCounters(seats, { cardId: card.id, delta: 2 }).ok).toBe(false)
    expect(card.showPlusOneCounters).toBe(true)
    expect(card.plusOneCounters).toBe(1)
  })
})

describe('power and toughness modifiers', () => {
  it('toggles two independent modifiers and retains them when hidden', () => {
    const seats = createSeats()
    const card = seats[0].battlefieldCards[0]
    card.power = '2'
    card.toughness = '3'

    expect(toggleCardPowerToughness(seats, card.id)).toEqual({ ok: true })
    expect(card.showPowerToughness).toBe(true)
    expect(card.powerModifier).toBe(0)
    expect(card.toughnessModifier).toBe(0)
    expect(adjustCardPowerToughness(seats, { cardId: card.id, stat: 'power', delta: 1 })).toEqual({ ok: true })
    expect(adjustCardPowerToughness(seats, { cardId: card.id, stat: 'toughness', delta: -1 })).toEqual({ ok: true })
    expect(card.powerModifier).toBe(1)
    expect(card.toughnessModifier).toBe(-1)
    expect(toggleCardPowerToughness(seats, card.id)).toEqual({ ok: true })
    expect(card.showPowerToughness).toBe(false)
    expect(card.powerModifier).toBe(1)
    expect(card.toughnessModifier).toBe(-1)
  })

  it('toggles and adjusts P/T for a non-creature without printed stats', () => {
    const seats = createSeats()
    const card = seats[0].battlefieldCards[0]
    card.type_line = 'Enchantment'

    expect(toggleCardPowerToughness(seats, card.id)).toEqual({ ok: true })
    expect(card.showPowerToughness).toBe(true)
    expect(adjustCardPowerToughness(seats, { cardId: card.id, stat: 'power', delta: 1 })).toEqual({ ok: true })
    expect(card.powerModifier).toBe(1)
    expect(card.toughnessModifier).toBe(0)
    expect(adjustCardPowerToughness(seats, { cardId: card.id, stat: 'both', delta: 1 }).ok).toBe(false)
    expect(adjustCardPowerToughness(seats, { cardId: card.id, stat: 'power', delta: 2 }).ok).toBe(false)
  })
})

describe('rotateBattlefieldCard', () => {
  it('rotates in either direction and wraps through 360 degrees', () => {
    const seats = createSeats()

    expect(rotateBattlefieldCard(seats, 'board-card', 1)).toEqual({ ok: true })
    expect(seats[0].battlefieldCards[0].rotation).toBe(90)
    expect(rotateBattlefieldCard(seats, 'board-card', -1)).toEqual({ ok: true })
    expect(seats[0].battlefieldCards[0].rotation).toBe(0)
    expect(rotateBattlefieldCard(seats, 'board-card', -1)).toEqual({ ok: true })
    expect(seats[0].battlefieldCards[0].rotation).toBe(270)
  })

  it('rejects invalid directions and cards without mutating state', () => {
    const seats = createSeats()

    expect(rotateBattlefieldCard(seats, 'board-card', 0).ok).toBe(false)
    expect(rotateBattlefieldCard(seats, 'missing-card', 1).ok).toBe(false)
    expect(seats[0].battlefieldCards[0].rotation).toBeUndefined()
  })
})

describe('untapBattlefieldCards', () => {
  it('resets every card on the seat battlefield to its untapped rotation', () => {
    const seats = createSeats()
    seats[0].battlefieldCards.push({ id: 'second-card', rotation: 270 })
    seats[0].battlefieldCards[0].rotation = 90

    expect(untapBattlefieldCards(seats[0])).toEqual({ ok: true })
    expect(seats[0].battlefieldCards.map((card) => card.rotation)).toEqual([0, 0])
  })

  it('rejects an invalid battlefield', () => {
    expect(untapBattlefieldCards(null)).toEqual({ ok: false, error: 'The battlefield is invalid.' })
  })
})

describe('moveCardToHand', () => {
  it('moves the selected Library card into the requested hand and preserves its tags', () => {
    const seats = createSeats()
    seats[0].mainDeck = [{ id: 'library-elf', name: 'Llanowar Elves', type_line: 'Creature — Elf Druid', tags: ['Creature', 'Elf', 'Druid'] }]
    seats[0].deckCount = 1

    expect(moveCardToHand(seats, { id: 'library-elf', targetSeatId: 2 })).toEqual({ ok: true })
    expect(seats[0].mainDeck).toEqual([])
    expect(seats[0].deckCount).toBe(0)
    expect(seats[1].handCards[0]).toMatchObject({
      id: 'library-elf',
      name: 'Llanowar Elves',
      tags: ['Creature', 'Elf', 'Druid'],
    })
    expect(seats[1].handCount).toBe(1)
  })

  it('moves a partner commander from its command zone into the requested hand', () => {
    const seats = createSeats()
    seats[0].partnerCommanderCard = { id: 'partner-commander', name: 'Partner Commander' }

    expect(moveCardToHand(seats, { id: 'partner-commander', targetSeatId: 1 })).toEqual({ ok: true })
    expect(seats[0].partnerCommanderCard).toBeNull()
    expect(seats[0].handCards).toContainEqual(expect.objectContaining({ id: 'partner-commander' }))
    expect(seats[0].handCount).toBe(seats[0].handCards.length)
  })

  it('moves a battlefield card into the requested hand and preserves card state', () => {
    const seats = createSeats()
    Object.assign(seats[0].battlefieldCards[0], {
      backImageUrl: 'https://cards.scryfall.io/back.jpg',
      cmc: 3,
      isFlipped: true,
      rotation: 90,
    })

    expect(moveCardToHand(seats, { id: 'board-card', targetSeatId: 2 })).toEqual({ ok: true })
    expect(seats[0].battlefieldCards).toEqual([])
    expect(seats[1].handCount).toBe(1)
    expect(seats[1].handCards[0]).toMatchObject({
      id: 'board-card',
      cmc: 3,
      backImageUrl: 'https://cards.scryfall.io/back.jpg',
      isFlipped: true,
      rotation: 90,
    })
  })

  it('moves a graveyard card into the requested hand and decrements its graveyard count', () => {
    const seats = createSeats()
    seats[0].graveyardCount = 4

    expect(moveCardToHand(seats, { id: 'graveyard-card', targetSeatId: 2 })).toEqual({ ok: true })
    expect(seats[0].graveyardCards).toEqual([])
    expect(seats[0].graveyardCount).toBe(0)
    expect(seats[1].handCount).toBe(1)
    expect(seats[1].handCards[0]).toMatchObject({ id: 'graveyard-card', name: 'Wastes' })
  })

  it('moves an exiled card into the requested hand and decrements its exile count', () => {
    const seats = createSeats()
    seats[0].exileCount = 4

    expect(moveCardToHand(seats, { id: 'exile-card', targetSeatId: 2 })).toEqual({ ok: true })
    expect(seats[0].exileCards).toEqual([])
    expect(seats[0].exileCount).toBe(0)
    expect(seats[1].handCount).toBe(1)
    expect(seats[1].handCards[0]).toMatchObject({ id: 'exile-card', name: 'Plains' })
  })

  it('moves an explicitly sourced exile card into hand despite a duplicate ID', () => {
    const seats = createSeats()
    const duplicate = { id: 'shared-exile', name: 'Other Card' }
    const selected = { id: 'shared-exile', name: 'Selected Card' }
    seats[0].exileCards.push(duplicate)
    seats[0].exileCount = seats[0].exileCards.length
    seats[1].exileCards.push(selected)
    seats[1].exileCount = seats[1].exileCards.length

    expect(moveCardToHand(seats, {
      id: selected.id,
      sourceZone: 'exile',
      sourceSeatId: 2,
      targetSeatId: 1,
    })).toEqual({ ok: true })
    expect(seats[0].exileCards).toContain(duplicate)
    expect(seats[0].handCards).toContain(selected)
    expect(seats[0].exileCount).toBe(seats[0].exileCards.length)
    expect(seats[0].handCount).toBe(seats[0].handCards.length)
    expect(seats[1].exileCards).toHaveLength(0)
    expect(seats[1].exileCount).toBe(0)
  })

  it('moves an explicitly sourced graveyard card into hand despite a duplicate ID', () => {
    const seats = createSeats()
    const duplicate = { id: 'shared-graveyard', name: 'Other Card' }
    const selected = { id: 'shared-graveyard', name: 'Selected Card' }
    seats[0].graveyardCards.push(duplicate)
    seats[0].graveyardCount = seats[0].graveyardCards.length
    seats[1].graveyardCards.push(selected)
    seats[1].graveyardCount = seats[1].graveyardCards.length

    expect(moveCardToHand(seats, {
      id: selected.id,
      sourceZone: 'graveyard',
      sourceSeatId: 2,
      targetSeatId: 1,
    })).toEqual({ ok: true })
    expect(seats[0].graveyardCards).toContain(duplicate)
    expect(seats[0].handCards).toContain(selected)
    expect(seats[0].graveyardCount).toBe(seats[0].graveyardCards.length)
    expect(seats[0].handCount).toBe(seats[0].handCards.length)
    expect(seats[1].graveyardCards).toHaveLength(0)
    expect(seats[1].graveyardCount).toBe(0)
  })

  it('moves an explicitly sourced library card into hand despite a duplicate ID', () => {
    const seats = createSeats()
    const duplicate = { id: 'shared-library-hand', name: 'Other Card' }
    const selected = { id: 'shared-library-hand', name: 'Selected Card' }
    seats[0].mainDeck.push(duplicate)
    seats[0].deckCount = seats[0].mainDeck.length
    seats[1].mainDeck.push(selected)
    seats[1].deckCount = seats[1].mainDeck.length

    expect(moveCardToHand(seats, {
      id: selected.id,
      sourceZone: 'library',
      sourceSeatId: 2,
      targetSeatId: 1,
    })).toEqual({ ok: true })
    expect(seats[0].mainDeck).toContain(duplicate)
    expect(seats[0].handCards).toContain(selected)
    expect(seats[0].deckCount).toBe(seats[0].mainDeck.length)
    expect(seats[0].handCount).toBe(seats[0].handCards.length)
    expect(seats[1].mainDeck).toHaveLength(0)
    expect(seats[1].deckCount).toBe(0)
  })

  it('rejects missing cards and invalid hands without changing state', () => {
    const seats = createSeats()

    expect(moveCardToHand(seats, { id: 'board-card', targetSeatId: 99 }).ok).toBe(false)
    expect(moveCardToHand(seats, { id: 'missing-card', targetSeatId: 2 }).ok).toBe(false)
    expect(seats[0].battlefieldCards).toHaveLength(1)
    expect(seats[1].handCount).toBe(0)
  })
})

describe('getFetchableBasicLands', () => {
  it('returns only basic-land subtypes from the imported cards in stable menu order', () => {
    const cards = [
      { tags: ['Land', 'Basic Land', 'Forest'] },
      { tags: ['Land', 'Basic Land', 'Island'] },
      { name: 'Wastes', tags: ['Land', 'Basic Land'] },
      { name: 'Snow-Covered Wastes', tags: ['Land', 'Basic Land'] },
      { tags: ['Land', 'Forest'] },
      { tags: ['Creature', 'Forest'] },
      { tags: ['Land', 'Basic Land', 'Island'] },
    ]

    expect(getFetchableBasicLands(cards)).toEqual(['Island', 'Forest', 'Wastes'])
    expect(getFetchableBasicLands([])).toEqual([])
  })
})

describe('reorderHandCards', () => {
  it('reorders cards by stable ID without changing the hand count', () => {
    const seats = createSeats()
    seats[0].handCards.push({ id: 'second-hand-card', name: 'Island' })
    seats[0].handCount = 2

    expect(reorderHandCards(seats[0], ['second-hand-card', 'hand-card'])).toEqual({ ok: true })
    expect(seats[0].handCards.map((card) => card.id)).toEqual(['second-hand-card', 'hand-card'])
    expect(seats[0].handCount).toBe(2)
  })

  it('rejects incomplete, duplicate, or unknown card IDs without changing order', () => {
    const seats = createSeats()
    const originalOrder = [...seats[0].handCards]

    expect(reorderHandCards(seats[0], []).ok).toBe(false)
    expect(reorderHandCards(seats[0], ['hand-card', 'hand-card']).ok).toBe(false)
    expect(reorderHandCards(seats[0], ['unknown-card']).ok).toBe(false)
    expect(seats[0].handCards).toEqual(originalOrder)
  })
})

describe('sortHandByManaValue', () => {
  it('puts lands first, sorts other cards by CMC, and preserves equal-value order', () => {
    const seat = createSeats()[0]
    seat.handCards = [
      { id: 'three-drop', cmc: 3, type_line: 'Creature — Beast' },
      { id: 'island', cmc: 0, type_line: 'Basic Land — Island' },
      { id: 'first-one-drop', cmc: 1, type_line: 'Sorcery' },
      { id: 'forest', cmc: 0, type_line: 'Basic Land — Forest' },
      { id: 'second-one-drop', cmc: 1, type_line: 'Instant' },
    ]

    expect(sortHandByManaValue(seat)).toEqual({ ok: true })
    expect(seat.handCards.map((card) => card.id)).toEqual([
      'island', 'forest', 'first-one-drop', 'second-one-drop', 'three-drop',
    ])
  })

  it('places cards without a CMC after known mana values, preserving their order', () => {
    const seat = createSeats()[0]
    seat.handCards = [
      { id: 'unknown-one' },
      { id: 'one-drop', cmc: 1 },
      { id: 'unknown-two' },
    ]

    expect(sortHandByManaValue(seat)).toEqual({ ok: true })
    expect(seat.handCards.map((card) => card.id)).toEqual(['one-drop', 'unknown-one', 'unknown-two'])
  })

  it('fills missing CMC values from verified card IDs before sorting', () => {
    const seat = createSeats()[0]
    seat.handCards = [
      { id: 'three-drop', type_line: 'Creature — Beast' },
      { id: 'one-drop', cmc: 1, type_line: 'Sorcery' },
    ]

    expect(sortHandByManaValue(seat, [{ id: 'three-drop', cmc: 3 }])).toEqual({ ok: true })
    expect(seat.handCards.map((card) => card.id)).toEqual(['one-drop', 'three-drop'])
    expect(seat.handCards[1].cmc).toBe(3)
  })

  it('rejects invalid CMC updates without changing cards or order', () => {
    const seat = createSeats()[0]
    seat.handCards = [{ id: 'unknown', type_line: 'Creature' }]

    expect(sortHandByManaValue(seat, [{ id: 'unknown', cmc: -1 }]).ok).toBe(false)
    expect(seat.handCards).toEqual([{ id: 'unknown', type_line: 'Creature' }])
  })
})

describe('moveCardToGraveyard', () => {
  it('moves a library card into the requested graveyard and updates its source count', () => {
    const seats = createSeats()

    expect(moveCardToGraveyard(seats, { id: 'library-elf', targetSeatId: 2 })).toEqual({
      ok: false,
      error: 'That card is no longer available to move.',
    })
    seats[0].mainDeck.push({ id: 'library-card', name: 'Library Card' })
    seats[0].deckCount = seats[0].mainDeck.length

    expect(moveCardToGraveyard(seats, { id: 'library-card', targetSeatId: 2 })).toEqual({ ok: true })
    expect(seats[0].deckCount).toBe(seats[0].mainDeck.length)
    expect(seats[1].graveyardCount).toBe(seats[1].graveyardCards.length)
    expect(seats[1].graveyardCards).toContainEqual(expect.objectContaining({ id: 'library-card' }))
  })

  it('moves an explicitly sourced library card into a graveyard despite a duplicate ID', () => {
    const seats = createSeats()
    const duplicate = { id: 'shared-library-graveyard', name: 'Other Card' }
    const selected = { id: 'shared-library-graveyard', name: 'Selected Card' }
    seats[0].mainDeck.push(duplicate)
    seats[0].deckCount = seats[0].mainDeck.length
    seats[1].mainDeck.push(selected)
    seats[1].deckCount = seats[1].mainDeck.length

    expect(moveCardToGraveyard(seats, {
      id: selected.id,
      sourceZone: 'library',
      sourceSeatId: 2,
      targetSeatId: 1,
    })).toEqual({ ok: true })
    expect(seats[0].mainDeck).toContain(duplicate)
    expect(seats[0].graveyardCards).toContain(selected)
    expect(seats[0].deckCount).toBe(seats[0].mainDeck.length)
    expect(seats[0].graveyardCount).toBe(seats[0].graveyardCards.length)
    expect(seats[1].mainDeck).toHaveLength(0)
    expect(seats[1].deckCount).toBe(0)
  })

  it('moves a battlefield card into the requested graveyard', () => {
    const seats = createSeats()

    expect(moveCardToGraveyard(seats, { id: 'board-card', targetSeatId: 2 })).toEqual({ ok: true })
    expect(seats[0].battlefieldCards).toEqual([])
    expect(seats[1].graveyardCount).toBe(1)
    expect(seats[1].graveyardCards[0]).toMatchObject({ id: 'board-card', name: 'Elf' })
  })

  it('moves a hand card into the requested graveyard and updates the hand count', () => {
    const seats = createSeats()

    expect(moveCardToGraveyard(seats, { id: 'hand-card', targetSeatId: 2 })).toEqual({ ok: true })
    expect(seats[0].handCards).toEqual([])
    expect(seats[0].handCount).toBe(0)
    expect(seats[1].graveyardCount).toBe(1)
    expect(seats[1].graveyardCards[0]).toMatchObject({ id: 'hand-card', name: 'Forest' })
  })

  it('uses the requested hand source when a card ID also appears in the library', () => {
    const seats = createSeats()
    seats[0].mainDeck.push({ id: 'duplicate-id', name: 'Library card' })
    seats[0].handCards.push({ id: 'duplicate-id', name: 'Hand card' })
    seats[0].deckCount = seats[0].mainDeck.length
    seats[0].handCount = seats[0].handCards.length

    expect(moveCardToGraveyard(seats, {
      id: 'duplicate-id', targetSeatId: 2, sourceZone: 'hand',
    })).toEqual({ ok: true })
    expect(seats[0].mainDeck).toContainEqual({ id: 'duplicate-id', name: 'Library card' })
    expect(seats[0].handCards).not.toContainEqual(expect.objectContaining({ id: 'duplicate-id' }))
    expect(seats[1].graveyardCards).toContainEqual({ id: 'duplicate-id', name: 'Hand card' })
  })

  it('does not fall back to another zone when the requested source is missing', () => {
    const seats = createSeats()
    seats[0].mainDeck.push({ id: 'library-only', name: 'Library card' })
    seats[0].deckCount = seats[0].mainDeck.length

    expect(moveCardToGraveyard(seats, {
      id: 'library-only', targetSeatId: 2, sourceZone: 'hand',
    })).toEqual({ ok: false, error: 'That card is no longer available to move.' })
    expect(seats[0].mainDeck).toContainEqual({ id: 'library-only', name: 'Library card' })
    expect(seats[1].graveyardCards).toHaveLength(0)
  })
})

describe('exileAllGraveyard', () => {
  it('moves known cards and preserves legacy unknown-card counts', () => {
    const seats = createSeats()
    seats[0].graveyardCount = 3

    expect(exileAllGraveyard(seats, 1)).toEqual({ ok: true })
    expect(seats[0].graveyardCount).toBe(0)
    expect(seats[0].graveyardCards).toEqual([])
    expect(seats[0].exileCount).toBe(4)
    expect(seats[0].exileCards).toMatchObject([
      { id: 'exile-card', name: 'Plains' },
      { id: 'graveyard-card', name: 'Wastes' },
    ])
  })

  it('rejects an empty or invalid graveyard without mutation', () => {
    const seats = createSeats()

    expect(exileAllGraveyard(seats, 99).ok).toBe(false)
    expect(exileAllGraveyard(seats, 2).ok).toBe(false)
    expect(seats[1].exileCards).toEqual([])
    expect(seats[1].graveyardCards).toEqual([])
  })
})

describe('moveCardToLibrary', () => {
  it('puts a battlefield card on top of the seated player library', () => {
    const seats = createSeats()
    seats[0].battlefieldCards[0].tags = ['Creature']
    seats[0].battlefieldCards[0].cmc = 2
    seats[0].battlefieldCards[0].isToken = true
    seats[0].battlefieldCards[0].tokens = [{
      id: 'treefolk-token',
      name: 'Treefolk',
      type_line: 'Token Creature — Treefolk',
      scryfall_uri: 'https://scryfall.com/card/tecl/3/treefolk',
      power: '3',
      toughness: '4',
      colors: ['G'],
      oracle_text: 'Reach',
    }]

    expect(moveCardToLibrary(seats, { id: 'board-card', targetSeatId: 1, position: 'top' })).toEqual({ ok: true })
    expect(seats[0].battlefieldCards).toEqual([])
    expect(seats[0].mainDeck.at(-1)).toMatchObject({ name: 'Elf', imageUrl: 'https://cards.scryfall.io/elf.jpg', cmc: 2, tags: ['Creature'] })
    expect(seats[0].mainDeck.at(-1).tokens).toEqual([{
      id: 'treefolk-token',
      name: 'Treefolk',
      type_line: 'Token Creature — Treefolk',
      scryfall_uri: 'https://scryfall.com/card/tecl/3/treefolk',
      power: '3',
      toughness: '4',
      colors: ['G'],
      oracle_text: 'Reach',
    }])
    expect(seats[0].mainDeck.at(-1).isToken).toBe(true)
    expect(seats[0].mainDeck.at(-1).id).toBe('board-card')
  })

  it('puts a hand card on top of the library', () => {
    const seats = createSeats()

    expect(moveCardToLibrary(seats, { id: 'hand-card', targetSeatId: 1 })).toEqual({ ok: true })
    expect(seats[0].handCards).toEqual([])
    expect(seats[0].handCount).toBe(0)
    expect(seats[0].mainDeck.map((card) => card.name)).toEqual(['Island', 'Forest', 'Mountain', 'Forest'])
    expect(seats[0].mainDeck.at(-1).name).toBe('Forest')
  })

  it('puts a graveyard card on the bottom of the library', () => {
    const seats = createSeats()

    expect(moveCardToLibrary(seats, { id: 'graveyard-card', targetSeatId: 1, position: 'bottom' })).toEqual({ ok: true })
    expect(seats[0].graveyardCards).toEqual([])
    expect(seats[0].graveyardCount).toBe(0)
    expect(seats[0].mainDeck[0].name).toBe('Wastes')
    expect(drawCard(seats[0], 'bottom')).toEqual({ ok: true })
    expect(seats[0].handCards.at(-1).name).toBe('Wastes')
  })

  it('moves an explicitly sourced graveyard card to a library despite a duplicate ID', () => {
    const seats = createSeats()
    const duplicate = { id: 'shared-graveyard-library', name: 'Other Card' }
    const selected = { id: 'shared-graveyard-library', name: 'Selected Card' }
    seats[0].graveyardCards.push(duplicate)
    seats[0].graveyardCount = seats[0].graveyardCards.length
    seats[1].graveyardCards.push(selected)
    seats[1].graveyardCount = seats[1].graveyardCards.length

    expect(moveCardToLibrary(seats, {
      id: selected.id,
      sourceZone: 'graveyard',
      sourceSeatId: 2,
      targetSeatId: 1,
      position: 'bottom',
    })).toEqual({ ok: true })
    expect(seats[0].graveyardCards).toContain(duplicate)
    expect(seats[0].mainDeck[0]).toBe(selected)
    expect(seats[0].deckCount).toBe(seats[0].mainDeck.length)
    expect(seats[0].graveyardCount).toBe(seats[0].graveyardCards.length)
    expect(seats[1].graveyardCards).toHaveLength(0)
    expect(seats[1].graveyardCount).toBe(0)
  })

  it('moves an explicitly sourced hand card to a library despite a duplicate ID', () => {
    const seats = createSeats()
    const duplicate = { id: 'shared-hand-library', name: 'Other Card' }
    const selected = { id: 'shared-hand-library', name: 'Selected Card' }
    seats[0].handCards.push(duplicate)
    seats[0].handCount = seats[0].handCards.length
    seats[1].handCards.push(selected)
    seats[1].handCount = seats[1].handCards.length

    expect(moveCardToLibrary(seats, {
      id: selected.id,
      sourceZone: 'hand',
      sourceSeatId: 2,
      targetSeatId: 1,
      position: 'top',
    })).toEqual({ ok: true })
    expect(seats[0].handCards).toContain(duplicate)
    expect(seats[0].mainDeck.at(-1)).toBe(selected)
    expect(seats[0].handCount).toBe(seats[0].handCards.length)
    expect(seats[0].deckCount).toBe(seats[0].mainDeck.length)
    expect(seats[1].handCards).toHaveLength(0)
    expect(seats[1].handCount).toBe(0)
  })

  it('moves an explicitly sourced exile card to the library without losing its identity', () => {
    const seats = createSeats()
    const duplicate = { id: 'shared-exile', name: 'Owned Card', ownerSeatId: 1 }
    const selected = { ...duplicate, name: 'Selected Card' }
    seats[0].exileCards.push(duplicate)
    seats[0].exileCount = seats[0].exileCards.length
    seats[1].exileCards.push(selected)
    seats[1].exileCount = seats[1].exileCards.length

    expect(moveCardToLibrary(seats, {
      id: selected.id,
      sourceZone: 'exile',
      sourceSeatId: 2,
      targetSeatId: 1,
      position: 'top',
    })).toEqual({ ok: true })
    expect(seats[0].exileCards).toContain(duplicate)
    expect(seats[0].exileCount).toBe(seats[0].exileCards.length)
    expect(seats[1].exileCards).toHaveLength(0)
    expect(seats[1].exileCount).toBe(seats[1].exileCards.length)
    expect(seats[0].mainDeck.at(-1)).toBe(selected)
    expect(seats[0].deckCount).toBe(seats[0].mainDeck.length)
  })

  it('draws a battlefield card from the bottom of the seated player library', () => {
    const seats = createSeats()
    seats[1].battlefieldCards.push({
      id: 'brago',
      name: 'Brago, King Eternal',
      type_line: 'Legendary Creature — Spirit',
      imageUrl: 'https://cards.scryfall.io/brago.jpg',
    })

    expect(moveCardToLibrary(seats, { id: 'brago', targetSeatId: 1, position: 'bottom' })).toEqual({ ok: true })
    expect(seats[1].battlefieldCards.some((card) => card.id === 'brago')).toBe(false)
    expect(drawCard(seats[0], 'bottom')).toEqual({ ok: true })
    expect(seats[0].handCards.at(-1).name).toBe('Brago, King Eternal')
  })

  it('reorders a card already in the library without duplicating it', () => {
    const seats = createSeats()
    seats[0].mainDeck = [
      { id: 'library-top', name: 'Island' },
      { id: 'library-bottom', name: 'Forest' },
    ]

    expect(moveCardToLibrary(seats, { id: 'library-top', targetSeatId: 1, position: 'bottom' })).toEqual({ ok: true })
    expect(seats[0].mainDeck.map((card) => card.name)).toEqual(['Island', 'Forest'])
    expect(seats[0].mainDeck).toHaveLength(2)
  })

  it('moves a supplemental card to the selected end of the library', () => {
    const seats = createSeats()
    seats[0].attractionPile = [{ id: 'attraction-card', name: 'Attraction', type_line: 'Artifact — Attraction' }]

    expect(moveCardToLibrary(seats, { id: 'attraction-card', targetSeatId: 1, position: 'top' })).toEqual({ ok: true })
    expect(seats[0].attractionPile).toEqual([])
    expect(seats[0].mainDeck.at(-1).name).toBe('Attraction')
  })

  it('rejects an invalid library position without moving the card', () => {
    const seats = createSeats()

    expect(moveCardToLibrary(seats, { id: 'hand-card', targetSeatId: 1, position: 'middle' }).ok).toBe(false)
    expect(seats[0].handCards).toHaveLength(1)
    expect(seats[0].mainDeck).toHaveLength(3)
  })

  it('rejects cards that are no longer in a source zone', () => {
    const seats = createSeats()

    expect(moveCardToLibrary(seats, { id: 'missing-card', targetSeatId: 1 }).ok).toBe(false)
    expect(seats[0].battlefieldCards).toHaveLength(1)
    expect(seats[0].mainDeck).toHaveLength(3)
  })

  it('moves the top card to a battlefield facedown', () => {
    const seats = createSeats()

    expect(moveTopCardToBattlefield(seats, { sourceSeatId: 1, targetSeatId: 2, x: 25, y: 75 })).toEqual({ ok: true })
    expect(seats[0].mainDeck.map((card) => card.name)).toEqual(['Island', 'Forest'])
    expect(seats[1].battlefieldCards[0]).toMatchObject({ name: 'Mountain', isFlipped: true, x: 25, y: 75 })
    expect(seats[1].battlefieldCards[0].id).toEqual(expect.any(String))
  })
})

describe('artwork counters', () => {
  it('toggles the artwork display and adjusts its independent count', () => {
    const seats = createSeats()
    const card = seats[0].battlefieldCards[0]

    expect(toggleCardNumberCounter(seats, card.id)).toEqual({ ok: true })
    expect(card.showNumberCounter).toBe(true)
    expect(card.numberCounter).toBe(0)
    expect(adjustCardNumberCounter(seats, { cardId: card.id, delta: 1 })).toEqual({ ok: true })
    expect(adjustCardNumberCounter(seats, { cardId: card.id, delta: 1 })).toEqual({ ok: true })
    expect(adjustCardNumberCounter(seats, { cardId: card.id, delta: -1 })).toEqual({ ok: true })
    expect(card.numberCounter).toBe(1)
    expect(card.plusOneCounters).toBeUndefined()
    expect(toggleCardNumberCounter(seats, card.id)).toEqual({ ok: true })
    expect(card.showNumberCounter).toBe(false)
    expect(card.numberCounter).toBe(1)
  })

  it('rejects invalid changes and hidden counter adjustments', () => {
    const seats = createSeats()
    const card = seats[0].battlefieldCards[0]

    expect(toggleCardNumberCounter(seats, '').ok).toBe(false)
    expect(adjustCardNumberCounter(seats, { cardId: card.id, delta: 1 }).ok).toBe(false)
    expect(toggleCardNumberCounter(seats, card.id)).toEqual({ ok: true })
    expect(adjustCardNumberCounter(seats, { cardId: card.id, delta: 2 }).ok).toBe(false)
    expect(adjustCardNumberCounter(seats, { cardId: card.id, delta: -1 })).toEqual({ ok: true })
    expect(card.numberCounter).toBe(-1)
  })

  it('starts a Planeswalker counter at printed loyalty and never decrements below zero', () => {
    const seats = createSeats()
    const card = seats[0].battlefieldCards[0]
    card.type_line = 'Legendary Planeswalker — Jace'
    card.loyalty = '4'

    expect(adjustCardNumberCounter(seats, { cardId: card.id, delta: 1 })).toEqual({ ok: true })
    expect(card.numberCounter).toBe(5)
    expect(adjustCardNumberCounter(seats, { cardId: card.id, delta: -1 })).toEqual({ ok: true })
    expect(card.numberCounter).toBe(4)
    for (let index = 0; index < 5; index += 1) {
      expect(adjustCardNumberCounter(seats, { cardId: card.id, delta: -1 })).toEqual({ ok: true })
    }
    expect(card.numberCounter).toBe(0)

    expect(toggleCardNumberCounter(seats, card.id)).toEqual({ ok: true })
    expect(card.showNumberCounter).toBe(false)
    expect(card.numberCounter).toBe(0)
  })
})

describe('supplemental counter markers', () => {
  it('places a local counter marker card on the battlefield', () => {
    const seats = createSeats()

    expect(copyCardToBattlefield(seats, {
      card: {
        name: 'Poison Counter',
        type_line: 'Card',
        scryfall_uri: 'https://scryfall.com/card/tone/14/poison-counter',
        imageUrl: 'https://cards.scryfall.io/normal/front/4/0/40255bfa-0004-45f1-a31b-17d385f09a95.jpg',
        tokens: [],
      },
      targetSeatId: 1,
      x: 50,
      y: 50,
    })).toEqual({ ok: true })
    expect(seats[0].battlefieldCards.at(-1)).toMatchObject({
      name: 'Poison Counter',
      imageUrl: 'https://cards.scryfall.io/normal/front/4/0/40255bfa-0004-45f1-a31b-17d385f09a95.jpg',
      x: 50,
      y: 50,
    })
  })

  it('rejects an unregistered local counter image', () => {
    const seats = createSeats()

    expect(copyCardToBattlefield(seats, {
      card: { name: 'Unknown Counter', type_line: 'Counter', scryfall_uri: '', imageUrl: '/unknown.svg', tokens: [] },
      targetSeatId: 1,
      x: 50,
      y: 50,
    }).ok).toBe(false)
  })
})