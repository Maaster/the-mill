import type { Player, SeatSnapshot } from '../models.ts'

export function formatSeatDisplayName(
  seat: Pick<SeatSnapshot, 'id' | 'playerName'>,
  players: readonly Pick<Player, 'color'>[],
  fallbackStyle: 'player' | 'seat' = 'player',
): string {
  if (seat.playerName && seat.playerName !== `Player ${seat.id}`) return seat.playerName
  const seatColor = players[seat.id - 1]?.color
  if (seatColor) return `${seatColor[0].toUpperCase()}${seatColor.slice(1)}`
  if (fallbackStyle === 'seat') return `Seat ${seat.id}`
  return typeof seat.id === 'number' && Number.isFinite(seat.id) ? `Player ${seat.id}` : 'opponent'
}
