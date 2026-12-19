import { describe, expect, it } from 'vitest'
import { getRingStatus } from '../src/ui/table-hud'

// RG1: the client's Ring badge: the emblem's abilities and the Ring-bearer.
describe('the Ring badge', () => {
  const seat = { id: 1, battlefieldCards: [{ id: 'frodo', name: 'Frodo Baggins' }] } as any
  it('shows nothing for a player without the emblem', () => {
    expect(getRingStatus(seat, {})).toBeNull()
  })
  it('shows the number of abilities and the Ring-bearer', () => {
    expect(getRingStatus(seat, { ringLevelsBySeatId: { 1: 2 },
      ringBearerCardIdsBySeatId: { 1: 'frodo' } })).toMatchObject({ text: 'Ring 2/4: Frodo Baggins',
      label: 'The Ring emblem with 2 of 4 abilities; Ring-bearer: Frodo Baggins' })
    // A Ring-bearer no longer on the battlefield is not shown.
    expect(getRingStatus({ id: 1, battlefieldCards: [] } as any, {
      ringLevelsBySeatId: { 1: 4 }, ringBearerCardIdsBySeatId: { 1: 'frodo' } })?.text).toBe('Ring 4/4')
  })
})
