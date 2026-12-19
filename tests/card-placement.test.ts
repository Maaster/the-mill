import { describe, expect, it } from 'vitest'
import { BATTLEFIELD_CARD_HEIGHT, BATTLEFIELD_CARD_WIDTH, getBattlefieldPosition, getDragAnchor } from '../src/domain/card-placement.ts'

describe('getBattlefieldPosition', () => {
  const bounds = { left: 100, top: 200, width: 400, height: 500 }

  it('keeps the grabbed point under the pointer with continuous placement', () => {
    const sourceBounds = { left: 20, top: 30, width: 88, height: 124 }
    const anchor = getDragAnchor(sourceBounds, 42, 61)
    const dropPoint = { x: 300, y: 450 }
    const position = getBattlefieldPosition(bounds, dropPoint.x, dropPoint.y, anchor)
    const renderedLeft = (position.x / 100) * bounds.width - BATTLEFIELD_CARD_WIDTH / 2
    const renderedTop = (position.y / 100) * bounds.height - BATTLEFIELD_CARD_HEIGHT / 2

    expect(position.x).toBeCloseTo(56)
    expect(position.y).toBeCloseTo(56.7)
    expect(renderedLeft + anchor.x * BATTLEFIELD_CARD_WIDTH).toBeCloseTo(dropPoint.x - bounds.left)
    expect(renderedTop + anchor.y * BATTLEFIELD_CARD_HEIGHT).toBeCloseTo(dropPoint.y - bounds.top)
  })

  it('allows the card center to reach the battlefield edges', () => {
    expect(getBattlefieldPosition(bounds, 100, 200, { x: 0.5, y: 0.5 })).toEqual({ x: 0, y: 0 })
  })
})