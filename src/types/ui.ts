// Frontend-only UI and deck-builder types.

import type { DeckListEntry, SavedDeckCard } from '../../shared/types/cards.ts'

export type Player = {
  id: number
  seat: string
  color: string
}

export type CardCollectionIdentifier = {
  name: string
  set?: string
  collectorNumber?: string
}

export type ParsedDecklist = {
  commanders: DeckListEntry[]
  main: DeckListEntry[]
  sideboard: DeckListEntry[]
}

export type SavedDeck = {
  id: string
  name: string
  mainDeck: SavedDeckCard[]
  commanderCards: SavedDeckCard[]
  sideboard: SavedDeckCard[]
  attraction: boolean
  contraption: boolean
  updatedAt: string
  assignedPlayerNames?: string[]
}

export type SavedDeckSummary = {
  id: string
  name: string
  cardCount: number
  sideboardCount: number
  commanderName: string | null
  commanderImageUrl: string | null
  updatedAt: string
  assignedPlayerNames: string[]
}
