export const BATTLEFIELD_CARD_WIDTH = 96
export const BATTLEFIELD_CARD_HEIGHT = 134

interface DragAnchor {
  x: number
  y: number
}

export function getDragAnchor(
  bounds: Pick<DOMRect, 'left' | 'top' | 'width' | 'height'>,
  clientX: number,
  clientY: number,
): DragAnchor {
  if (bounds.width <= 0 || bounds.height <= 0
    || clientX < bounds.left || clientX > bounds.left + bounds.width
    || clientY < bounds.top || clientY > bounds.top + bounds.height) {
    return { x: 0.5, y: 0.5 }
  }

  return {
    x: (clientX - bounds.left) / bounds.width,
    y: (clientY - bounds.top) / bounds.height,
  }
}

export function getBattlefieldPosition(
  bounds: Pick<DOMRect, 'left' | 'top' | 'width' | 'height'>,
  clientX: number,
  clientY: number,
  anchor: DragAnchor,
): { x: number; y: number } {
  const x = ((clientX - bounds.left + (0.5 - anchor.x) * BATTLEFIELD_CARD_WIDTH) / bounds.width) * 100
  const y = ((clientY - bounds.top + (0.5 - anchor.y) * BATTLEFIELD_CARD_HEIGHT) / bounds.height) * 100

  return {
    x: Math.max(0, Math.min(100, x)),
    y: Math.max(0, Math.min(100, y)),
  }
}
