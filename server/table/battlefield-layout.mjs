// Battlefield card layout helpers:
// 1. `findBattlefieldSlot(seat, card)` picks a visible, non-overlapping (x, y)
//    percentage slot inside the play area (lands toward the bottom row, nonlands
//    in the upper/middle rows) so fetched/played cards never clip at (0, 0) or stack.
// 2. `arrangeAiBattlefield(seat)` cleanly arranges all permanents on an AI seat's
//    battlefield with zero overlap: lands neatly along the back (top of the opponent
//    play area), other permanents in the middle, and creatures along the front (bottom).

function isLandCard(card) {
  return /\bLand\b/i.test(card?.type_line ?? '')
}

function isCreatureCard(card) {
  return /\bCreature\b/i.test(card?.type_line ?? '')
}

const LAND_SLOTS = [
  // Primary bottom row (lands toward the bottom, fully inside visible bounds)
  { x: 14, y: 78 },
  { x: 24, y: 78 },
  { x: 34, y: 78 },
  { x: 44, y: 78 },
  { x: 54, y: 78 },
  { x: 64, y: 78 },
  { x: 74, y: 78 },
  { x: 84, y: 78 },
  // Secondary land row if > 8 lands
  { x: 18, y: 65 },
  { x: 28, y: 65 },
  { x: 38, y: 65 },
  { x: 48, y: 65 },
  { x: 58, y: 65 },
  { x: 68, y: 65 },
  { x: 78, y: 65 },
  { x: 88, y: 65 },
]

const NONLAND_SLOTS = [
  // Upper/middle visible area
  { x: 50, y: 32 },
  { x: 36, y: 32 },
  { x: 64, y: 32 },
  { x: 22, y: 32 },
  { x: 78, y: 32 },
  { x: 14, y: 32 },
  { x: 86, y: 32 },
  { x: 50, y: 52 },
  { x: 36, y: 52 },
  { x: 64, y: 52 },
  { x: 22, y: 52 },
  { x: 78, y: 52 },
  { x: 14, y: 52 },
  { x: 86, y: 52 },
]

export function findBattlefieldSlot(seat, card) {
  const existing = (seat?.battlefieldCards ?? []).filter((c) => c !== card && c?.id !== card?.id)
  const slots = isLandCard(card) ? LAND_SLOTS : NONLAND_SLOTS
  const free = slots.find(({ x, y }) => !existing.some((other) =>
    Number.isFinite(other.x) && Number.isFinite(other.y)
      && Math.abs(other.x - x) < 7 && Math.abs(other.y - y) < 11))
  if (free) return { x: free.x, y: free.y }

  // Graceful fallback inside safe visible bounds if every preset slot is filled
  const index = existing.length
  const base = slots[index % slots.length]
  const offset = (Math.floor(index / slots.length) % 3) * 2
  return {
    x: Math.max(12, Math.min(88, base.x + offset)),
    y: Math.max(20, Math.min(82, base.y - offset)),
  }
}

function layoutRow(cards, y, minX = 12, maxX = 88, idealStep = 11) {
  const count = cards.length
  if (count === 0) return
  if (count === 1) {
    cards[0].x = 50
    cards[0].y = y
    return
  }
  const span = maxX - minX
  const step = Math.min(idealStep, span / (count - 1))
  const totalWidth = step * (count - 1)
  const startX = 50 - totalWidth / 2
  for (let i = 0; i < count; i += 1) {
    cards[i].x = Math.round((startX + i * step) * 10) / 10
    cards[i].y = y
  }
}

function layoutMultiRow(cards, primaryY, overflowY, maxPerRow = 8) {
  if (cards.length <= maxPerRow) {
    layoutRow(cards, primaryY)
    return
  }
  const firstHalf = Math.ceil(cards.length / 2)
  layoutRow(cards.slice(0, firstHalf), primaryY)
  layoutRow(cards.slice(firstHalf), overflowY)
}

export function arrangeAiBattlefield(seat) {
  const cards = seat?.battlefieldCards
  if (!Array.isArray(cards) || cards.length === 0) return

  const byId = new Map(cards.map((c) => [c.id, c]))
  const attached = []
  const lands = []
  const creatures = []
  const others = []

  for (const card of cards) {
    if (card.attachedToCardId && byId.has(card.attachedToCardId)) {
      attached.push(card)
      continue
    }
    if (isLandCard(card)) {
      lands.push(card)
    } else if (isCreatureCard(card)) {
      creatures.push(card)
    } else {
      others.push(card)
    }
  }

  // Lands sit neatly along the back row of the opponent's play area (top of surface),
  // with non-creature permanents in the middle and creatures along the front (bottom).
  layoutMultiRow(lands, 24, 38, 8)

  if (creatures.length > 0 && others.length > 0) {
    layoutMultiRow(creatures, 78, 66, 7)
    layoutMultiRow(others, 52, 60, 7)
  } else if (creatures.length > 0) {
    layoutMultiRow(creatures, 72, 56, 7)
  } else if (others.length > 0) {
    layoutMultiRow(others, 64, 48, 7)
  }

  // Position attached Auras/Equipment slightly tucked behind their host permanent
  const attachIndexByHost = new Map()
  for (const card of attached) {
    const host = byId.get(card.attachedToCardId)
    if (!host || !Number.isFinite(host.x) || !Number.isFinite(host.y)) continue
    const idx = (attachIndexByHost.get(host.id) ?? 0) + 1
    attachIndexByHost.set(host.id, idx)
    card.x = Math.max(10, Math.min(90, host.x + idx * 2.2))
    card.y = Math.max(16, Math.min(84, host.y - idx * 3))
  }
}
