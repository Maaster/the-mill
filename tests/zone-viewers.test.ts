import { describe, expect, it } from 'vitest'
import { createZoneViewers } from '../server/table/seat-session.mjs'

describe('zone viewer state', () => {
  it('tracks simultaneous views and removes them by zone or socket', () => {
    const viewers = createZoneViewers()

    expect(viewers.set('socket-a', 1, 1, 'library')).toBe(true)
    expect(viewers.set('socket-a', 1, 2, 'graveyard')).toBe(true)
    expect(viewers.set('socket-b', 3, 2, 'exile')).toBe(true)
    expect(viewers.list()).toEqual([
      { viewerSeatId: 1, targetSeatId: 1, zone: 'library' },
      { viewerSeatId: 1, targetSeatId: 2, zone: 'graveyard' },
      { viewerSeatId: 3, targetSeatId: 2, zone: 'exile' },
    ])

    viewers.remove('socket-a', 'library')
    expect(viewers.list()).toHaveLength(2)
    viewers.remove('socket-a')
    expect(viewers.list()).toEqual([{ viewerSeatId: 3, targetSeatId: 2, zone: 'exile' }])
    viewers.clear()
    expect(viewers.list()).toEqual([])
  })

  it('supports viewing another library and rejects invalid zones', () => {
    const viewers = createZoneViewers()

    expect(viewers.set('socket-a', 1, 2, 'library')).toBe(true)
    expect(viewers.set('socket-a', 1, 1, 'hand')).toBe(false)
    expect(viewers.list()).toEqual([{ viewerSeatId: 1, targetSeatId: 2, zone: 'library' }])
  })
})