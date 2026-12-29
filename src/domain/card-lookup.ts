import type { BattlefieldCard, HandCard, Player, RulesStackObject, SeatSnapshot } from '../models.ts'

export const players: Player[] = [
  { id: 1, seat: 'Northwest seat', color: 'coral' },
  { id: 2, seat: 'Northeast seat', color: 'cerulean' },
  { id: 3, seat: 'Southwest seat', color: 'mint' },
  { id: 4, seat: 'Southeast seat', color: 'gold' },
]

export function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

export function sanitizeCardImageUrl(
  rawUrl: string | null | undefined,
  fallback = '/card-back.webp',
): string {
  if (typeof rawUrl !== 'string') return fallback
  const url = rawUrl.trim()
  if (!url) return fallback
  if (
    url.startsWith('/')
    && !url.startsWith('//')
    && !url.includes('..')
    && (!url.startsWith('/api/') || url.startsWith('/api/card-images/'))
  ) {
    return url
  }
  if (url.startsWith('https://cards.scryfall.io/') || url.startsWith('https://backs.scryfall.io/')) return url
  if (url.startsWith('https://example.test/') || url.startsWith('https://example.invalid/')) return url
  if (url.startsWith('blob:')) return url
  return fallback
}

export function formatSeatDisplayName(
  seat: Pick<SeatSnapshot, 'id' | 'playerName'>,
  seatPlayers: readonly Pick<Player, 'color'>[] = players,
  fallbackStyle: 'player' | 'seat' = 'player',
): string {
  if (seat.playerName && seat.playerName !== `Player ${seat.id}`) return seat.playerName
  const seatColor = seatPlayers[seat.id - 1]?.color
  if (seatColor) return `${seatColor[0].toUpperCase()}${seatColor.slice(1)}`
  if (fallbackStyle === 'seat') return `Seat ${seat.id}`
  return typeof seat.id === 'number' && Number.isFinite(seat.id) ? `Player ${seat.id}` : 'opponent'
}

export function isStackObjectFaceDown(
  item: Pick<RulesStackObject, 'morphCast' | 'disguiseCast' | 'cardSnapshot'>,
): boolean {
  const snapshot = item.cardSnapshot
  return item.morphCast === true
    || item.disguiseCast === true
    || snapshot?.isMorphedFaceDown === true
    || snapshot?.isDisguisedFaceDown === true
    || snapshot?.isManifestedFaceDown === true
    || snapshot?.isCloakedFaceDown === true
    || snapshot?.isIllusionaryMaskFaceDown === true
    || snapshot?.faceDown === true
    || snapshot?.imageUrl === '/card-back.webp'
}

export type SeatCardEntry =
  | { card: BattlefieldCard; seat: SeatSnapshot; zone: 'battlefield' }
  | { card: HandCard; seat: SeatSnapshot; zone: 'hand' }
  | { card: HandCard; seat: SeatSnapshot; zone: 'graveyard' }
  | { card: HandCard; seat: SeatSnapshot; zone: 'exile' }
  | { card: BattlefieldCard; seat: SeatSnapshot; zone: 'phasedOut' }
  | { card: HandCard; seat: SeatSnapshot; zone: 'commander' }
  | { card: HandCard; seat: SeatSnapshot; zone: 'partnerCommander' }
  | { card: HandCard; seat: SeatSnapshot; zone: 'companion' }
  | { card: HandCard; seat: SeatSnapshot; zone: 'library' }
  | { card: HandCard; seat: SeatSnapshot; zone: 'sideboard' }
  | { card: HandCard; seat: SeatSnapshot; zone: 'attraction' }
  | { card: HandCard; seat: SeatSnapshot; zone: 'junkyard' }
  | { card: HandCard; seat: SeatSnapshot; zone: 'contraption' }
  | { card: HandCard; seat: SeatSnapshot; zone: 'scrapyard' }

export type SeatCardZone = SeatCardEntry['zone']

export function* iterCardsAcrossSeats(seats: readonly SeatSnapshot[]): IterableIterator<SeatCardEntry> {
  for (const seat of seats) {
    for (const card of seat.battlefieldCards) {
      yield { card, seat, zone: 'battlefield' }
    }
    for (const card of seat.handCards) {
      yield { card, seat, zone: 'hand' }
    }
    for (const card of seat.graveyardCards) {
      yield { card, seat, zone: 'graveyard' }
    }
    for (const card of seat.exileCards) {
      yield { card, seat, zone: 'exile' }
    }
    for (const card of seat.phasedOutCards ?? []) {
      yield { card, seat, zone: 'phasedOut' }
    }
    if (seat.commanderCard) {
      yield { card: seat.commanderCard, seat, zone: 'commander' }
    }
    if (seat.partnerCommanderCard) {
      yield { card: seat.partnerCommanderCard, seat, zone: 'partnerCommander' }
    }
    if (seat.companionCard) {
      yield { card: seat.companionCard, seat, zone: 'companion' }
    }
    if (seat.libraryTopCard) {
      yield { card: seat.libraryTopCard, seat, zone: 'library' }
    }
    for (const card of seat.sideboardCards ?? []) {
      yield { card, seat, zone: 'sideboard' }
    }
    for (const card of seat.attractionPile ?? []) {
      yield { card, seat, zone: 'attraction' }
    }
    for (const card of seat.junkyardCards ?? []) {
      yield { card, seat, zone: 'junkyard' }
    }
    for (const card of seat.contraptionPile ?? []) {
      yield { card, seat, zone: 'contraption' }
    }
    for (const card of seat.scrapyardCards ?? []) {
      yield { card, seat, zone: 'scrapyard' }
    }
  }
}

export function findCardAcrossSeats(
  seats: readonly SeatSnapshot[],
  cardId: string | undefined,
): SeatCardEntry | null {
  if (!cardId) return null
  for (const entry of iterCardsAcrossSeats(seats)) {
    if (entry.card.id === cardId) return entry
  }
  return null
}
