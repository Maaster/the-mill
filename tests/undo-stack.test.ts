import { describe, expect, it } from 'vitest'
import { cloneWithSymbols, createUndoStack } from '../server/table/undo-stack.mjs'

describe('cloneWithSymbols', () => {
  it('deep-clones nested objects, arrays, maps, sets, and preserves Symbol-keyed properties', () => {
    const sym = Symbol('runtimeBucket')
    const nestedSym = Symbol('nested')
    const original = {
      count: 1,
      items: ['a', { b: 2 }],
      tags: new Set(['flying']),
      scores: new Map([['p1', 10]]),
      [sym]: {
        active: true,
        [nestedSym]: [1, 2, 3],
      },
    }

    const cloned = cloneWithSymbols(original)
    expect(cloned).not.toBe(original)
    expect(cloned.items).not.toBe(original.items)
    expect(cloned.tags).not.toBe(original.tags)
    expect(cloned.scores).not.toBe(original.scores)
    expect(cloned[sym]).not.toBe(original[sym])
    expect(cloned[sym][nestedSym]).toEqual([1, 2, 3])

    // Mutating original does not affect clone.
    original.count = 99
    original.items.push('z')
    original.tags.add('trample')
    original.scores.set('p1', 99)
    original[sym].active = false
    original[sym][nestedSym].push(4)

    expect(cloned.count).toBe(1)
    expect(cloned.items).toEqual(['a', { b: 2 }])
    expect(cloned.tags.has('trample')).toBe(false)
    expect(cloned.scores.get('p1')).toBe(10)
    expect(cloned[sym].active).toBe(true)
    expect(cloned[sym][nestedSym]).toEqual([1, 2, 3])
  })

  it('handles circular references without infinite recursion', () => {
    const obj: Record<string, unknown> = { name: 'self' }
    obj.self = obj
    const cloned = cloneWithSymbols(obj) as Record<string, unknown>
    expect(cloned.name).toBe('self')
    expect(cloned.self).toBe(cloned)
  })
})

describe('createUndoStack', () => {
  function makeFixture() {
    const sym = Symbol('turnMeta')
    const seats = [
      {
        id: 1,
        ownerSocketId: 'sock-1',
        resumeToken: 'tok-1',
        playerName: 'Alice',
        playerId: 'p1',
        isAi: false,
        autoPassEnabled: false,
        lifeTotal: 40,
        handCards: [{ id: 'c1', name: 'Forest' }] as Array<{ id: string; name: string }>,
        battlefieldCards: [] as Array<{ id: string; name: string }>,
      },
      {
        id: 2,
        ownerSocketId: 'sock-2',
        resumeToken: 'tok-2',
        playerName: 'Bob',
        playerId: 'p2',
        isAi: false,
        autoPassEnabled: false,
        lifeTotal: 40,
        handCards: [{ id: 'c2', name: 'Lightning Bolt' }] as Array<{ id: string; name: string }>,
        battlefieldCards: [] as Array<{ id: string; name: string }>,
      },
    ]
    const turnState: Record<PropertyKey, unknown> = {
      turnNumber: 1,
      activeSeatId: 1,
      prioritySeatId: 1,
      rulesEnabled: true,
      gameOver: false,
      stack: [],
      [sym]: { attacked: false },
    }
    const gameLog = [{ id: 'l1', message: 'Turn 1 started.', kind: 'card', timestamp: 1, turnNumber: 1 }]
    return { seats, turnState, gameLog, sym }
  }

  it('returns empty undoState when nothing has been recorded', () => {
    const stack = createUndoStack()
    expect(stack.getState()).toEqual({ available: false, seatId: null, actionLabel: null })
    expect(stack.popForSeat(1)).toEqual({ ok: false, error: 'Nothing to undo.' })
  })

  it('captures and restores state only for the seat that took the last action', () => {
    const stack = createUndoStack()
    const { seats, turnState, gameLog, sym } = makeFixture()

    const snap = stack.capture(1, 'Play Forest', { seats, turnState, gameLog })
    expect(stack.push(snap)).toBe(true)

    // Mutate state as if Alice played Forest.
    seats[0].battlefieldCards.push(seats[0].handCards.pop()!)
    seats[0].lifeTotal = 39
    ;(turnState[sym] as { attacked: boolean }).attacked = true
    gameLog.push({ id: 'l2', message: 'Alice played Forest.', kind: 'card', timestamp: 2, turnNumber: 1 })

    expect(stack.getState()).toEqual({ available: true, seatId: 1, actionLabel: 'Play Forest' })
    expect(stack.canUndoForSeat(1)).toBe(true)
    expect(stack.canUndoForSeat(2)).toBe(false)

    // Seat 2 cannot undo seat 1's action.
    const denied = stack.popForSeat(2)
    expect(denied.ok).toBe(false)
    expect(stack.depth).toBe(1)

    // Seat 1 reconnects before undoing: live socket bindings must be preserved.
    seats[0].ownerSocketId = 'sock-1-reconnected'
    seats[0].autoPassEnabled = true

    const popped = stack.popForSeat(1)
    expect(popped.ok).toBe(true)
    if (!popped.ok) return

    stack.restoreSeatsInPlace(seats, popped.snapshot.seats)
    expect(seats[0].handCards.map((c: { name: string }) => c.name)).toEqual(['Forest'])
    expect(seats[0].battlefieldCards).toEqual([])
    expect(seats[0].lifeTotal).toBe(40)
    expect(seats[0].ownerSocketId).toBe('sock-1-reconnected')
    expect(seats[0].autoPassEnabled).toBe(true)
    expect((popped.snapshot.turnState[sym] as { attacked: boolean }).attacked).toBe(false)
    expect(popped.snapshot.gameLog).toHaveLength(1)
    expect(stack.getState().available).toBe(false)
  })

  it('refuses to capture when gameOver is true', () => {
    const stack = createUndoStack()
    const { seats, turnState, gameLog } = makeFixture()
    turnState.gameOver = true
    expect(stack.capture(1, 'Cast spell', { seats, turnState, gameLog })).toBeNull()
  })

  it('enforces maxDepth and clears cleanly', () => {
    const stack = createUndoStack({ maxDepth: 2 })
    const { seats, turnState, gameLog } = makeFixture()
    stack.push(stack.capture(1, 'Action 1', { seats, turnState, gameLog }))
    stack.push(stack.capture(1, 'Action 2', { seats, turnState, gameLog }))
    stack.push(stack.capture(2, 'Action 3', { seats, turnState, gameLog }))

    expect(stack.depth).toBe(2)
    expect(stack.getState()).toEqual({ available: true, seatId: 2, actionLabel: 'Action 3' })

    stack.clear()
    expect(stack.depth).toBe(0)
    expect(stack.getState().available).toBe(false)
  })
})
