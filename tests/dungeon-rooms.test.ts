import { describe, expect, it } from 'vitest'
import { getDungeonRooms, isDungeonCard } from '../shared/dungeon-rooms.ts'

describe('Dungeon rooms', () => {
  it('recognizes Dungeon card types without matching a Dungeon subtype', () => {
    expect(isDungeonCard('Dungeon')).toBe(true)
    expect(isDungeonCard('Dungeon — Undercity // Card')).toBe(true)
    expect(isDungeonCard('Legendary Planeswalker — Dungeon Master')).toBe(false)
  })

  it('places branching room choices on the same traversal row', () => {
    const rooms = getDungeonRooms([
      'Cave Entrance — Scry 1. (Leads to: Goblin Lair, Mine Tunnels)',
      'Goblin Lair — Create a token. (Leads to: Storeroom, Dark Pool)',
      'Mine Tunnels — Create a Treasure. (Leads to: Dark Pool, Fungi Cavern)',
      'Storeroom — Put a counter on target creature. (Leads to: Temple)',
      'Dark Pool — Each opponent loses 1 life. (Leads to: Temple)',
      'Fungi Cavern — Create a token. (Leads to: Temple)',
      'Temple — Draw a card.',
    ].join('\n'))

    expect(rooms.map(({ name, depth }) => [name, depth])).toEqual([
      ['Cave Entrance', 0],
      ['Goblin Lair', 1],
      ['Mine Tunnels', 1],
      ['Storeroom', 2],
      ['Dark Pool', 2],
      ['Fungi Cavern', 2],
      ['Temple', 3],
    ])
    expect(rooms[0].text).toBe('Scry 1.')
    expect(rooms[0].leadsTo).toEqual(['Goblin Lair', 'Mine Tunnels'])
  })

  it('keeps linear Dungeon rooms in top-to-bottom order', () => {
    expect(getDungeonRooms('First Room — Draw a card.\nSecond Room — Scry 1.').map(({ name, depth }) => [name, depth]))
      .toEqual([['First Room', 0], ['Second Room', 1]])
  })
})