import { describe, expect, it } from 'vitest'
import { adjustCommandCounter, adjustCommanderDamage, adjustManaCounter, advanceTurn, disconnectSeat, releaseSeat, resetSeat, resumeSeat } from '../server/table/seat-session.mjs'

function createOccupiedSeat() {
  return {
    ownerSocketId: 'old-socket',
    resumeToken: 'resume-token',
    playerName: 'Player 1',
    mainDeck: ['Forest'],
    sideboard: ['Island'],
    fetchableBasicLands: ['Island', 'Forest'],
    pendingDiscover: { manaValue: 2, card: { id: 'pending-card', name: 'Elf' }, exiledCount: 1 },
    pendingMadness: null,
    commanderCard: { id: 'commander-card', name: 'Commander' },
    companionCard: { id: 'companion-card', name: 'Companion' },
    commanderCount: 4,
    partnerCount: 2,
    manaCounters: { white: 1, blue: 2, black: 0, red: 3, green: 4, colorless: 5 },
    lifeTotal: 27,
    poisonCounters: 3,
    handCount: 1,
    handCards: ['Mountain'],
    graveyardCount: 1,
    graveyardCards: ['Elf'],
    exileCount: 1,
    exileCards: ['Wizard'],
    battlefieldCards: ['Dragon'],
    pendingInspection: 'surveil',
    pendingInspectionCount: 2,
  }
}

describe('seat reconnection', () => {
  it('releases seat ownership without deleting game contents', () => {
    const seat: any = createOccupiedSeat()

    releaseSeat(seat)

    expect(seat).toMatchObject({
      ownerSocketId: null,
      resumeToken: null,
      playerName: null,
      mainDeck: ['Forest'],
      sideboard: ['Island'],
      lifeTotal: 27,
      poisonCounters: 3,
      handCount: 2,
      handCards: ['Mountain', { id: 'pending-card', name: 'Elf' }],
      graveyardCount: 1,
      graveyardCards: ['Elf'],
      exileCount: 1,
      exileCards: ['Wizard'],
      battlefieldCards: ['Dragon'],
      pendingInspection: null,
      pendingInspectionCount: 0,
      pendingDiscover: null,
      commanderCard: { id: 'commander-card', name: 'Commander' },
      companionCard: { id: 'companion-card', name: 'Companion' },
      commanderCount: 4,
      partnerCount: 2,
      manaCounters: { white: 1, blue: 2, black: 0, red: 3, green: 4, colorless: 5 },
    })
  })

  it('clears game contents only when the seat is reset', () => {
    const seat: any = createOccupiedSeat()

    resetSeat(seat)

    expect(seat).toMatchObject({
      ownerSocketId: null,
      resumeToken: null,
      playerName: null,
      mainDeck: [],
      sideboard: [],
      fetchableBasicLands: [],
      attractionPile: [],
      contraptionPile: [],
      pendingDiscover: null,
      commanderCard: null,
      companionCard: null,
      commanderCount: 0,
      partnerCount: 0,
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
      lifeTotal: 40,
      poisonCounters: 0,
      handCount: 0,
      handCards: [],
      graveyardCount: 0,
      graveyardCards: [],
      exileCount: 0,
      exileCards: [],
      battlefieldCards: [],
      pendingInspection: null,
      pendingInspectionCount: 0,
    })
  })

  it('returns pending Cascade cards to the library when releasing a seat', () => {
    const seat: any = createOccupiedSeat()
    seat.pendingDiscover = null
    seat.pendingCascade = {
      manaValue: 4,
      card: { id: 'cascade-hit', name: 'Hit' },
      exiledCards: [{ id: 'cascade-skipped', name: 'Skipped' }],
      exiledCount: 2,
    }

    releaseSeat(seat)

    expect(seat.mainDeck.map((card) => typeof card === 'string' ? card : card.id).sort())
      .toEqual(['Forest', 'cascade-hit', 'cascade-skipped'])
    expect(seat.pendingCascade).toBeNull()
  })

  it('returns a pending Madness card to the graveyard when releasing a seat', () => {
    const seat: any = createOccupiedSeat()
    seat.pendingMadness = { card: { id: 'madness-card', name: 'Fiery Temper' } }
    seat.graveyardCards = ['Elf']

    releaseSeat(seat)

    expect(seat.pendingMadness).toBeNull()
    expect(seat.graveyardCards).toEqual(['Elf', { id: 'madness-card', name: 'Fiery Temper' }])
    expect(seat.graveyardCount).toBe(2)
  })

  it('keeps the seat and game contents reserved until explicitly resumed', () => {
    const seat: any = {
      ownerSocketId: 'old-socket',
      resumeToken: 'resume-token',
      mainDeck: ['Forest'],
      handCards: ['Island'],
      battlefieldCards: ['Elf'],
    }

    expect(disconnectSeat(seat, 'old-socket')).toBe(true)
    expect(seat.ownerSocketId).toBeNull()
    expect(seat.mainDeck).toEqual(['Forest'])
    expect(seat.handCards).toEqual(['Island'])
    expect(seat.battlefieldCards).toEqual(['Elf'])

    expect(resumeSeat([seat], 'new-socket', 'resume-token')).toEqual({ ok: true })
    expect(seat.ownerSocketId).toBe('new-socket')
  })

  it('rejects invalid tokens and seats currently owned by another socket', () => {
    const seat: any = {
      ownerSocketId: 'active-socket',
      resumeToken: 'resume-token',
    }

    expect(resumeSeat([seat], 'new-socket', 'resume-token').ok).toBe(false)
    expect(resumeSeat([seat], 'new-socket', 'wrong-token').ok).toBe(false)
  })
})

describe('command-zone counters', () => {
  it('changes by two and never decrements below zero', () => {
    const seat: any = { commanderCount: 0, partnerCount: 4 }

    expect(adjustCommandCounter(seat, 'commander', 2)).toEqual({ ok: true })
    expect(adjustCommandCounter(seat, 'partner', -2)).toEqual({ ok: true })
    expect(adjustCommandCounter(seat, 'commander', -2)).toEqual({ ok: true })
    expect(seat).toEqual({ commanderCount: 0, partnerCount: 2 })
  })

  it('rejects invalid zones and step sizes', () => {
    const seat: any = { commanderCount: 0, partnerCount: 0 }

    expect(adjustCommandCounter(seat, 'companion', 2).ok).toBe(false)
    expect(adjustCommandCounter(seat, 'commander', 1).ok).toBe(false)
    expect(seat).toEqual({ commanderCount: 0, partnerCount: 0 })
  })
})

describe('mana counters', () => {
  it('increments and decrements one point without going below zero', () => {
    const seat: any = { manaCounters: { white: 0, blue: 2, black: 0, red: 0, green: 0, colorless: 0 } }

    expect(adjustManaCounter(seat, 'white', 1)).toEqual({ ok: true })
    expect(adjustManaCounter(seat, 'blue', -1)).toEqual({ ok: true })
    expect(adjustManaCounter(seat, 'white', -1)).toEqual({ ok: true })
    expect(adjustManaCounter(seat, 'colorless', 1)).toEqual({ ok: true })
    expect(seat.manaCounters).toEqual({ white: 0, blue: 1, black: 0, red: 0, green: 0, colorless: 1 })
  })

  it('rejects invalid colors and step sizes', () => {
    const seat: any = { manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }

    expect(adjustManaCounter(seat, 'purple', 1).ok).toBe(false)
    expect(adjustManaCounter(seat, 'green', 2).ok).toBe(false)
    expect(seat.manaCounters.green).toBe(0)
  })
})

describe('commander damage counters', () => {
  it('tracks each opposing Commander and Partner independently without going below zero', () => {
    const seat: any = { id: 1, commanderDamage: {} }

    expect(adjustCommanderDamage(seat, 2, 'commander', 1)).toEqual({ ok: true })
    expect(adjustCommanderDamage(seat, 2, 'partner', 1)).toEqual({ ok: true })
    expect(adjustCommanderDamage(seat, 3, 'commander', 1)).toEqual({ ok: true })
    expect(adjustCommanderDamage(seat, 2, 'commander', -1)).toEqual({ ok: true })
    expect(adjustCommanderDamage(seat, 2, 'commander', -1)).toEqual({ ok: true })
    expect(seat.commanderDamage).toEqual({
      2: { commander: 0, partner: 1 },
      3: { commander: 1, partner: 0 },
    })
  })

  it('rejects self sources, invalid slots, and invalid step sizes', () => {
    const seat: any = { id: 1, commanderDamage: {} }

    expect(adjustCommanderDamage(seat, 1, 'commander', 1).ok).toBe(false)
    expect(adjustCommanderDamage(seat, 2, 'companion', 1).ok).toBe(false)
    expect(adjustCommanderDamage(seat, 2, 'commander', 2).ok).toBe(false)
    expect(seat.commanderDamage).toEqual({})
  })
})

describe('turn order', () => {
  it('advances through occupied seats and wraps in seat order', () => {
    const seats = [
      { id: 1, resumeToken: 'one' },
      { id: 2, resumeToken: 'two' },
      { id: 3, resumeToken: null },
      { id: 4, resumeToken: 'four' },
    ]

    expect(advanceTurn(seats, { turnNumber: 3, activeSeatId: 2 }))
      .toEqual({ turnNumber: 4, activeSeatId: 4, gameStarted: false, mulliganWindowOpen: false })
    expect(advanceTurn(seats, { turnNumber: 4, activeSeatId: 4 }))
      .toEqual({ turnNumber: 5, activeSeatId: 1, gameStarted: false, mulliganWindowOpen: false })
  })

  it('skips a departing player and returns to waiting when the last leaves', () => {
    const seats = [
      { id: 1, resumeToken: 'one' },
      { id: 2, resumeToken: 'two' },
    ]

    expect(advanceTurn(seats, { turnNumber: 4, activeSeatId: 1 }, 1))
      .toEqual({ turnNumber: 5, activeSeatId: 2, gameStarted: false, mulliganWindowOpen: false })
    expect(advanceTurn([{ id: 2, resumeToken: null }], { turnNumber: 5, activeSeatId: 2 }, 2))
      .toEqual({ turnNumber: 0, activeSeatId: null, mulliganWindowOpen: false })
  })
})