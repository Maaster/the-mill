import { describe, expect, it } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import { buildCastSpellStackRequest } from '../server/rules-casting/spell-stack-object.mjs'
import { moveCardToBattlefield, moveCardToHand } from '../server/table/card-movement.mjs'
import { createStandardDungeonCard, createUndercityDungeonCard, STANDARD_DUNGEONS } from '../shared/dungeon-rooms.ts'

function baseCastCtx(overrides: Record<string, unknown>) {
  return {
    actorSeatId: 2,
    choices: {},
    definition: { traits: {}, face: {}, target: {}, cost: {}, permanent: {} },
    graveyardCastZones: new Set(['graveyard']),
    castZone: 'graveyard',
    sourceZone: 'graveyard',
    spellCastOrigin: { zone: 'graveyard', seatId: 1 },
    seat: { id: 2, battlefieldCards: [] },
    seats: [],
    turnState: { turnNumber: 1, continuousEffects: [] },
    payment: {},
    teamworkTappedCards: [],
    convokeTappedCards: [],
    cardHasKeyword: () => false,
    targets: [],
    countedTargetList: [],
    modeTargetList: [],
    pairedTargetList: [],
    targetGroupList: [],
    repeatableCheck: { totalTimes: 0 },
    ...overrides,
  }
}

describe('ownerSeatId preservation', () => {
  it('uses spellCastOrigin.seatId when card.ownerSeatId is unset', () => {
    const req = buildCastSpellStackRequest(
      baseCastCtx({ card: { id: 'c1', name: 'Assemble the Entmoot', type_line: 'Enchantment' } }),
      { spellInstructionTemplates: [], spellInstructions: [] },
    )
    expect(req.ownerSeatId).toBe(1)
    expect(req.cardSnapshot.ownerSeatId).toBe(1)
  })

  it('keeps an explicit card.ownerSeatId even if spellCastOrigin.seatId differs', () => {
    const req = buildCastSpellStackRequest(
      baseCastCtx({ card: { id: 'c2', name: 'Sol Ring', type_line: 'Artifact', ownerSeatId: 3 } }),
      { spellInstructionTemplates: [], spellInstructions: [] },
    )
    expect(req.ownerSeatId).toBe(3)
    expect(req.cardSnapshot.ownerSeatId).toBe(3)
  })

  it('preserves origin seat on moveCardToBattlefield and moveCardToHand when ownerSeatId is unset', () => {
    const seats: any[] = [
      { id: 1, handCards: [], handCount: 0, graveyardCards: [{ id: 'g1', name: 'Forest', type_line: 'Basic Land — Forest' }], graveyardCount: 1, exileCards: [], exileCount: 0, battlefieldCards: [], battlefieldCount: 0, mainDeck: [], deckCount: 0 },
      { id: 2, handCards: [], handCount: 0, graveyardCards: [], graveyardCount: 0, exileCards: [], exileCount: 0, battlefieldCards: [], battlefieldCount: 0, mainDeck: [], deckCount: 0 },
    ]
    expect(moveCardToBattlefield(seats, { id: 'g1', targetSeatId: 2, x: 100, y: 100 }).ok).toBe(true)
    expect(seats[1].battlefieldCards[0].ownerSeatId).toBe(1)

    expect(moveCardToHand(seats, { id: 'g1', targetSeatId: 2 }).ok).toBe(true)
    expect(seats[1].handCards[0].ownerSeatId).toBe(1)
  })
})

describe('system dungeon artwork resolution', () => {
  it('has catalog artwork for every standard dungeon and Undercity', () => {
    const db = new DatabaseSync('data/cards.sqlite', { readOnly: true })
    try {
      const dungeons = [
        ...STANDARD_DUNGEONS.map((name) => createStandardDungeonCard(1, name)),
        createUndercityDungeonCard(1),
      ]
      for (const dungeon of dungeons) {
        expect(dungeon.isSystemDungeon).toBe(true)
        const rows = db.prepare(`
          SELECT c.type_line, c.image_url FROM cards c
          JOIN card_names cn ON cn.card_id = c.id
          WHERE cn.name_key = ?
        `).all(dungeon.name.toLocaleLowerCase('en'))
        const match = rows.find((r) =>
          typeof r.type_line === 'string'
          && r.type_line.split('//', 1)[0].trim().toLocaleLowerCase('en').startsWith('dungeon')
          && typeof r.image_url === 'string'
          && r.image_url.length > 0)
        expect(match, `Missing dungeon art for ${dungeon.name}`).toBeTruthy()
      }
    } finally {
      db.close()
    }
  })
})
