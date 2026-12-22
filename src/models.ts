// Shared protocol/state re-exports and frontend UI types.
import { COLORED_MANA, MANA_COLOR_LABELS, MANA_SYMBOL } from '../shared/mana-cost.ts'
import type { DeckListEntry, SavedDeckCard } from '../shared/types/cards.ts'

export type * from '../shared/types/card-abilities.ts'
export type * from '../shared/types/card-rules.ts'
export type * from '../shared/types/cards.ts'
export type * from '../shared/types/game-state.ts'
export type * from '../shared/types/protocol.ts'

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

export type ContextSearchZone = 'library' | 'attraction' | 'contraption' | 'special'

export type CardContextMenuOptions = {
  isTransformed?: boolean
  showTransform?: boolean
  showSort?: boolean
  showBattlefield?: boolean
  tokenId?: string
}

export const manaColors = COLORED_MANA.map((id) => ({
  id,
  symbol: MANA_SYMBOL[id],
  label: MANA_COLOR_LABELS[id],
})) as readonly { id: (typeof COLORED_MANA)[number]; symbol: string; label: string }[]
