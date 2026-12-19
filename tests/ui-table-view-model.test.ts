import { describe, expect, it } from 'vitest'
import { players } from '../src/app-shell.ts'
import type { SeatSnapshot, TurnState } from '../src/models.ts'
import { getClientStartGameReadiness, getCommanderAvatarInfo, resolveVisibleSeats } from '../src/ui/table-view-model.ts'

function makeSeat(overrides: Partial<SeatSnapshot> & { id: number }): SeatSnapshot {
  return {
    occupied: false,
    playerName: null,
    isMine: false,
    isEliminated: false,
    deckCount: 90,
    handCount: 7,
    handCards: [],
    graveyardCount: 0,
    graveyardCards: [],
    exileCount: 0,
    exileCards: [],
    sideboard: [],
    sideboardCount: 0,
    sideboardCards: [],
    battlefieldCards: [],
    fetchableBasicLands: [],
    pendingDiscover: null,
    pendingCascade: null,
    pendingMadness: null,
    pendingLandcycling: null,
    pendingRulesChoice: null,
    attractionPile: [],
    contraptionPile: [],
    commanderCard: null,
    companionCard: null,
    commanderCount: 0,
    partnerCount: 0,
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    commanderDamage: {},
    lifeTotal: 40,
    poisonCounters: 0,
    energyCounters: 0,
    hasCityBlessing: false,
    speed: 0,
    ...overrides,
  }
}

const baseTurn: TurnState = {
  turnNumber: 2,
  activeSeatId: 1,
  prioritySeatId: 1,
  rulesEnabled: true,
  step: 'precombatMain',
  stack: [],
}

describe('table-view-model (#354 2-Player View)', () => {
  it('places your seat at the bottom and defaults top to the active or first occupied opponent', () => {
    const seats = [
      makeSeat({ id: 1, occupied: true, isMine: true, playerName: 'Alice' }),
      makeSeat({ id: 2, occupied: true, playerName: 'Bob' }),
      makeSeat({ id: 3, occupied: true, playerName: 'Carol' }),
      makeSeat({ id: 4, occupied: false }),
    ]

    const resolved = resolveVisibleSeats(seats, players, { ...baseTurn, activeSeatId: 3 }, null)
    expect(resolved.isSpectator).toBe(false)
    expect(resolved.bottomSeatId).toBe(1)
    expect(resolved.topSeatId).toBe(3)
    expect(resolved.switcherSeats.map((s) => s.seatId)).toEqual([1, 2, 3, 4])
    expect(resolved.switcherSeats[0].isBottomSeat).toBe(true)
    expect(resolved.switcherSeats.find((s) => s.seatId === 3)?.isSelectedOpponent).toBe(true)
  })

  it('respects an explicitly selected opponent from the switcher', () => {
    const seats = [
      makeSeat({ id: 1, occupied: true, isMine: true, playerName: 'Alice' }),
      makeSeat({ id: 2, occupied: true, playerName: 'Bob' }),
      makeSeat({ id: 3, occupied: true, playerName: 'Carol' }),
      makeSeat({ id: 4, occupied: true, playerName: 'Dave' }),
    ]

    const resolved = resolveVisibleSeats(seats, players, { ...baseTurn, activeSeatId: 3 }, 4)
    expect(resolved.bottomSeatId).toBe(1)
    expect(resolved.topSeatId).toBe(4)
    expect(resolved.switcherSeats.find((s) => s.seatId === 4)?.isSelectedOpponent).toBe(true)
    expect(resolved.switcherSeats.find((s) => s.seatId === 3)?.isSelectedOpponent).toBe(false)
  })

  it('handles spectator mode cleanly when no seat is owned', () => {
    const seats = [
      makeSeat({ id: 1, occupied: false }),
      makeSeat({ id: 2, occupied: true, playerName: 'Bob' }),
      makeSeat({ id: 3, occupied: true, playerName: 'Carol' }),
      makeSeat({ id: 4, occupied: false }),
    ]

    const resolved = resolveVisibleSeats(seats, players, { ...baseTurn, activeSeatId: 2 }, null)
    expect(resolved.isSpectator).toBe(true)
    expect(resolved.bottomSeatId).toBe(2)
    expect(resolved.topSeatId).toBe(3)
  })

  it('uses commander art for the avatar and falls back to initials when no commander is set', () => {
    const withCommander = makeSeat({
      id: 2,
      occupied: true,
      playerName: 'Bob',
      commanderCard: {
        id: 'cmd-1',
        name: 'The Mimeoplasm',
        type_line: 'Legendary Creature — Ooze',
        scryfall_uri: 'https://scryfall.com/card/mimeoplasm',
        imageUrl: 'https://cards.scryfall.io/grid/mimeoplasm.webp',
      },
    })
    const avatar1 = getCommanderAvatarInfo(withCommander, 'Bob')
    expect(avatar1.imageUrl).toBe('https://cards.scryfall.io/grid/mimeoplasm.webp')
    expect(avatar1.commanderName).toBe('The Mimeoplasm')

    const withoutCommander = makeSeat({ id: 1, occupied: true, playerName: 'Ada Lovelace' })
    const avatar2 = getCommanderAvatarInfo(withoutCommander, 'Ada Lovelace')
    expect(avatar2.imageUrl).toBeNull()
    expect(avatar2.initials).toBe('AL')
  })

  it('validates Start Game readiness (commander, 99/98 library size, empty play area)', () => {
    const cmd = { id: 'c1', name: 'Atraxa', type_line: 'Legendary Creature', scryfall_uri: 'https://scryfall.com/card/atraxa', imageUrl: 'https://cards.scryfall.io/grid/a.webp' }
    const pregameTurn: TurnState = { turnNumber: 0, activeSeatId: 1, rulesEnabled: false, gameStarted: false }

    const readySeat = makeSeat({ id: 1, occupied: true, isMine: true, playerName: 'Alice', deckCount: 99, handCount: 0, commanderCard: cmd })
    expect(getClientStartGameReadiness([readySeat], pregameTurn, players)).toEqual({ canStart: true, reason: null })

    // Missing commander -> blocked.
    const noCmd = makeSeat({ ...readySeat, commanderCard: null })
    expect(getClientStartGameReadiness([noCmd], pregameTurn, players).canStart).toBe(false)

    // Wrong library size -> blocked.
    const shortDeck = makeSeat({ ...readySeat, deckCount: 98 })
    expect(getClientStartGameReadiness([shortDeck], pregameTurn, players).canStart).toBe(false)

    // Partner commander with 98 cards -> allowed.
    const partnerDeck = makeSeat({ ...readySeat, deckCount: 98, partnerCommanderCard: { ...cmd, id: 'c2', name: 'Partner' } })
    expect(getClientStartGameReadiness([partnerDeck], pregameTurn, players)).toEqual({ canStart: true, reason: null })

    // Card in play area -> blocked.
    const cardOnBoard = makeSeat({
      ...readySeat,
      battlefieldCards: [{ id: 'b1', name: 'Sol Ring', type_line: 'Artifact', scryfall_uri: 'https://scryfall.com/card/sol-ring', imageUrl: cmd.imageUrl, x: 50, y: 50 }],
    })
    expect(getClientStartGameReadiness([cardOnBoard], pregameTurn, players).canStart).toBe(false)
  })
})
