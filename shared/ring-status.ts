// RG1: The Ring emblem abilities, level clamping, and Ring status summary
// shared between client UI (src/features/ring-status.ts) and server rules (server/ring-tempts.mjs).

export const RING_EMBLEM_ABILITIES = Object.freeze([
  "Your Ring-bearer is legendary and can't be blocked by creatures with greater power.",
  'Whenever your Ring-bearer attacks, draw a card, then discard a card.',
  "Whenever your Ring-bearer becomes blocked by a creature, that creature's controller sacrifices it at end of combat.",
  'Whenever your Ring-bearer deals combat damage to a player, each opponent loses 3 life.',
] as const)

export type RingTurnStateLike = {
  ringLevelsBySeatId?: Record<number | string, number>
  ringBearerCardIdsBySeatId?: Record<number | string, string>
}

export type RingStatus = {
  level: number
  bearerName: string | null
  text: string
  label: string
}

// How many abilities this player's Ring emblem has (0: no emblem, 1-4: active emblem).
export function ringLevel(
  turnState: RingTurnStateLike | undefined | null,
  seatId: number | string,
): number {
  const level = turnState?.ringLevelsBySeatId?.[seatId]
  return typeof level === 'number' && Number.isSafeInteger(level) ? Math.max(0, Math.min(4, level)) : 0
}

export function getRingStatus(
  seat: { id: number; battlefieldCards: readonly { id: string; name: string }[] },
  turnState: RingTurnStateLike | undefined | null,
): RingStatus | null {
  const rawLevel = turnState?.ringLevelsBySeatId?.[seat.id] ?? 0
  if (!Number.isSafeInteger(rawLevel) || rawLevel < 1) return null
  const bearerId = turnState?.ringBearerCardIdsBySeatId?.[seat.id]
  const bearerName = seat.battlefieldCards.find((card) => card.id === bearerId)?.name ?? null
  const clamped = Math.min(rawLevel, 4)
  return {
    level: clamped,
    bearerName,
    text: `Ring ${clamped}/4${bearerName ? `: ${bearerName}` : ''}`,
    label: `The Ring emblem with ${clamped} of 4 abilities; Ring-bearer: ${bearerName ?? 'none'}`,
  }
}
