import { describe, expect, it } from 'vitest'
import {
  ATTRACTION_LIGHTS_BY_NAME,
  LEGAL_ATTRACTIONS,
  countAttractionsVisitedThisTurn,
  ensureSeatAttractionDeck,
  getAttractionLights,
  isAttractionCard,
  wasAttractionVisitedThisTurn,
} from '../server/engine/attractions.mjs'
import { performRollToVisitAttractions } from '../server/engine/ops/attractions.mjs'
import { createContinuation, runContinuation } from '../server/engine/interpreter.mjs'
import { performStateBasedActions } from '../server/rules-state/sba.mjs'
import { serializeSeats } from '../server/table-view.mjs'
import { AUTHORED_CARD_FILE_DEFINITIONS } from '../server/card-scripts/authored/cards/index.mjs'
import { getCardRuleDefinition, getCardSpell } from '../server/card-rules.mjs'

const attractionCards = AUTHORED_CARD_FILE_DEFINITIONS.filter((c: any) =>
  LEGAL_ATTRACTIONS.some((a) => a.name === c.name) || /\bAttraction\b/.test(c.oracleText ?? ''),
)

function makeSeat(id: number, overrides: Record<string, unknown> = {}): any {
  return {
    id,
    playerName: `Player ${id}`,
    resumeToken: `token-${id}`,
    isEliminated: false,
    lifeTotal: 40,
    poisonCounters: 0,
    energyCounters: 0,
    experienceCounters: 0,
    radCounters: 0,
    ticketCounters: 0,
    stickerSheets: [] as string[],
    attractionPile: [] as any[],
    junkyardCards: [] as any[],
    contraptionPile: [] as any[],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    endOfTurnManaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    snowManaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    restrictedManaCounters: {},
    landManaProvenance: [],
    commanderDamage: {},
    mainDeck: [] as any[],
    sideboard: [] as any[],
    sideboardCards: [] as any[],
    handCards: [] as any[],
    handCount: 0,
    graveyardCards: [] as any[],
    graveyardCount: 0,
    exileCards: [] as any[],
    exileCount: 0,
    battlefieldCards: [] as any[],
    phasedOutPermanentGroups: [],
    deckCount: 0,
    ...overrides,
  }
}

describe('Attractions (#385)', () => {
  it('registers all 20 Commander-legal Attractions with valid lit-up numbers (CR 718.1)', () => {
    expect(LEGAL_ATTRACTIONS).toHaveLength(20)
    expect(ATTRACTION_LIGHTS_BY_NAME.size).toBe(20)
    for (const entry of LEGAL_ATTRACTIONS) {
      expect(entry.lights).toContain(6)
      expect(entry.lights).not.toContain(1)
      expect(entry.lights.every((n) => n >= 2 && n <= 6)).toBe(true)
    }
  })

  it('auto-seeds a 10-card unique Attraction deck and opens Attractions onto the battlefield (CR 718.2a, 701.51)', () => {
    const seat = makeSeat(1)
    const deck = ensureSeatAttractionDeck(seat)
    expect(deck).toHaveLength(10)
    expect(new Set(deck.map((c: any) => c.name)).size).toBe(10)

    const turnState: any = { turnNumber: 1, continuousEffects: [] }
    const events: any[] = []
    const cont = createContinuation([{ op: 'openAttraction', count: 2 }])
    const res = runContinuation({ seats: [seat], turnState, stackObject: { id: 's1', controllerSeatId: 1 }, events }, cont)
    expect(res.status).toBe('done')
    expect(seat.battlefieldCards).toHaveLength(2)
    expect(seat.attractionPile).toHaveLength(8)
    expect(seat.battlefieldCards.every(isAttractionCard)).toBe(true)
    expect(seat.battlefieldCards.every((c: any) => getAttractionLights(c).length >= 2)).toBe(true)
    expect(events.filter((e) => e.type === 'attraction-opened')).toHaveLength(2)
  })

  it('rolls to visit Attractions, visits matching lit-up numbers, and tracks visits this turn (CR 701.52)', () => {
    const booth = {
      id: 'attr-1',
      name: 'Information Booth',
      type_line: 'Artifact — Attraction',
      oracle_text: 'Visit — Draw a card.',
      ownerSeatId: 1,
      controllerSeatId: 1,
      attractionLights: [3, 6],
    }
    const coaster = {
      id: 'attr-2',
      name: 'Roller Coaster',
      type_line: 'Artifact — Attraction',
      oracle_text: 'Visit — Creatures you control get +2/+0 until end of turn.',
      ownerSeatId: 1,
      controllerSeatId: 1,
      attractionLights: [2, 6],
    }
    const seat = makeSeat(1, { battlefieldCards: [booth, coaster] })
    const turnState: any = { turnNumber: 2, continuousEffects: [], forcedDieRolls: [3] }
    const events: any[] = []

    const roll = performRollToVisitAttractions([seat], turnState, seat, events)
    expect(roll?.result).toBe(3)
    expect(roll?.visitedCardIds).toEqual(['attr-1'])
    expect(countAttractionsVisitedThisTurn(turnState, 1)).toBe(1)
    expect(wasAttractionVisitedThisTurn(turnState, 'attr-1')).toBe(true)
    expect(wasAttractionVisitedThisTurn(turnState, 'attr-2')).toBe(false)
    expect(events.some((e) => e.type === 'dice-rolled' && e.result === 3 && e.forAttractionVisit === true)).toBe(true)
    expect(events.some((e) => e.type === 'attraction-visited' && e.cardId === 'attr-1')).toBe(true)
    expect(seat.lastAttractionRoll).toEqual({ turnNumber: 2, result: 3, visitedCardIds: ['attr-1'] })
  })

  it('phases back in Ferris Wheel phased-out creatures when rolling 3 or less to visit Attractions', () => {
    const bear = { id: 'bear-1', name: 'Grizzly Bears', type_line: 'Creature — Bear', ownerSeatId: 2, controllerSeatId: 2 }
    const seat1 = makeSeat(1, { battlefieldCards: [{ id: 'fw-1', name: 'Ferris Wheel', type_line: 'Artifact — Attraction', ownerSeatId: 1, attractionLights: [4, 6] }] })
    const seat2 = makeSeat(2, { battlefieldCards: [bear] })
    const turnState: any = { turnNumber: 3, continuousEffects: [], forcedDieRolls: [2] }
    const events: any[] = []

    const cont = createContinuation([{ op: 'ferrisWheelPhaseOut', objects: { card: 'bear-1' } }])
    runContinuation({ seats: [seat1, seat2], turnState, stackObject: { id: 's1', controllerSeatId: 1, sourceCardId: 'fw-1' }, events }, cont)
    expect(seat2.battlefieldCards).toHaveLength(0)
    expect(seat2.phasedOutPermanentGroups).toHaveLength(1)

    performRollToVisitAttractions([seat1, seat2], turnState, seat1, events)
    expect(seat2.battlefieldCards).toHaveLength(1)
    expect(seat2.battlefieldCards[0].id).toBe('bear-1')
    expect(seat2.phasedOutPermanentGroups).toHaveLength(0)
  })

  it('moves Attractions put into graveyard, hand, or library to their owner\'s junkyard (CR 718.6)', () => {
    const attr1 = { id: 'a1', name: 'Concession Stand', type_line: 'Artifact — Attraction', ownerSeatId: 1 }
    const attr2 = { id: 'a2', name: 'Fortune Teller', type_line: 'Artifact — Attraction', ownerSeatId: 1 }
    const seat = makeSeat(1, { graveyardCards: [attr1], graveyardCount: 1, handCards: [attr2], handCount: 1 })
    performStateBasedActions([seat], { turnNumber: 1, continuousEffects: [] })
    expect(seat.graveyardCards).toHaveLength(0)
    expect(seat.handCards).toHaveLength(0)
    expect(seat.junkyardCards.map((c: any) => c.id)).toEqual(['a1', 'a2'])
  })

  it('imprints an instant or sorcery onto an Attraction with a midway counter (Myra the Magnificent)', () => {
    const attr = { id: 'attr-1', name: 'Information Booth', type_line: 'Artifact — Attraction', ownerSeatId: 1, controllerSeatId: 1 }
    const bolt = { id: 'bolt-1', name: 'Lightning Bolt', type_line: 'Instant', cmc: 1, ownerSeatId: 1 }
    const seat = makeSeat(1, { battlefieldCards: [attr], graveyardCards: [bolt], graveyardCount: 1 })
    const events: any[] = []
    const cont = createContinuation([{ op: 'myraImprintAttraction', spell: { card: 'bolt-1' }, attraction: { card: 'attr-1' } }])
    const res = runContinuation({ seats: [seat], turnState: { turnNumber: 1, continuousEffects: [] }, stackObject: { id: 's1', controllerSeatId: 1 }, events }, cont)
    expect(res.status).toBe('done')
    expect(seat.graveyardCards).toHaveLength(0)
    expect(seat.exileCards).toHaveLength(1)
    expect((attr as any).counters?.midway).toBe(1)
    expect((attr as any).myraImprintedCardName).toBe('Lightning Bolt')
  })

  it('projects attractionLights, visitedThisTurn, junkyardCards, and lastAttractionRoll in serializeSeats', () => {
    const booth = { id: 'attr-1', name: 'Information Booth', type_line: 'Artifact — Attraction', ownerSeatId: 1, attractionLights: [3, 6] }
    const junk = { id: 'junk-1', name: 'Trash Bin', type_line: 'Artifact — Attraction', ownerSeatId: 1 }
    const seat = makeSeat(1, {
      battlefieldCards: [booth],
      junkyardCards: [junk],
      lastAttractionRoll: { turnNumber: 1, result: 3, visitedCardIds: ['attr-1'] },
    })
    const turnState: any = { turnNumber: 1, rulesEnabled: true, continuousEffects: [], attractionsVisitedThisTurn: [{ turnNumber: 1, seatId: 1, cardId: 'attr-1' }] }
    const projected = serializeSeats([seat], turnState, null)[0]
    expect(projected.battlefieldCards[0].attractionLights).toEqual([3, 6])
    expect(projected.battlefieldCards[0].visitedThisTurn).toBe(true)
    expect(projected.junkyardCards).toHaveLength(1)
    expect(projected.lastAttractionRoll?.result).toBe(3)
  })

  it('loads all 44 authored Attraction cards with compiled definitions', () => {
    expect(attractionCards.length).toBeGreaterThanOrEqual(44)
    for (const card of attractionCards) {
      const probe = { name: card.name, oracle_text: card.oracleText, type_line: '', card_faces: [] }
      const spell = getCardSpell(probe)
      const rule = getCardRuleDefinition(probe)
      expect(spell || rule, `${card.name} should have a compiled definition`).toBeTruthy()
    }
  })
})
