import type { BattlefieldCard, HandCard, SeatSnapshot } from '../models.ts'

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
