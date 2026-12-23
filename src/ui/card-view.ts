// Shared card rendering primitives for consistent image sanitization, stats/keyword
// captions, and Ctrl-zoom inspect across target galleries, combat dialogs, public
// zones, stack previews, and the zone-change sidebar.

import type { SeatSnapshot, TurnState } from '../models.ts'
import { sanitizeCardImageUrl } from '../domain/card-lookup.ts'
import {
  buildCardInspectData,
  type CardInspectData,
  type InspectableCard,
} from '../domain/card-inspect-model.ts'

export type CardViewPreview = {
  attach(
    element: HTMLElement,
    imageUrl: string,
    name: string,
    getInspectData?: () => CardInspectData | null,
  ): void
  clearWithin(container: HTMLElement): void
}

export type CardImageLike = {
  imageUrl?: string | null
  backImageUrl?: string | null
  isTransformed?: boolean
  isFaceDown?: boolean
}

export type CardStatsLike = {
  power?: string | number | null
  toughness?: string | number | null
  currentPower?: string | number | null
  currentToughness?: string | number | null
  plusOneCounters?: number | null
  minusOneCounters?: number | null
  powerModifier?: number | null
  toughnessModifier?: number | null
  loyalty?: string | number | null
  defense?: string | number | null
  numberCounter?: number | null
  defenseCounters?: number | null
  keywords?: readonly string[] | null
  type_line?: string | null
}

/** Resolve the displayed image URL (respecting face-down and transformed states). */
export function resolveCardImageUrl(card: CardImageLike): string {
  if (card.isFaceDown) return '/card-back.webp'
  const raw = card.isTransformed && card.backImageUrl ? card.backImageUrl : card.imageUrl
  return raw || ''
}

/** Format a compact stats + keyword summary line (e.g. `3/3 · Flying, Vigilance`). */
export function formatCardStatsMeta(
  card: CardStatsLike,
  options: {
    ownerLabel?: string
    maxKeywords?: number
    fallback?: string
  } = {},
): string {
  const { ownerLabel, maxKeywords = 2, fallback = '' } = options
  let statsText = ''
  const isPlaneswalker = /\bPlaneswalker\b/i.test(card.type_line ?? '')
  const isBattle = /\bBattle\b/i.test(card.type_line ?? '')

  if (card.power !== undefined || card.toughness !== undefined || card.currentPower !== undefined || card.currentToughness !== undefined) {
    const baseP = Number(card.power)
    const baseT = Number(card.toughness)
    const counterDelta = (card.plusOneCounters ?? 0) - (card.minusOneCounters ?? 0)
    const displayP = card.currentPower !== undefined
      ? card.currentPower
      : (Number.isFinite(baseP) ? baseP + counterDelta + (card.powerModifier ?? 0) : card.power)
    const displayT = card.currentToughness !== undefined
      ? card.currentToughness
      : (Number.isFinite(baseT) ? baseT + counterDelta + (card.toughnessModifier ?? 0) : card.toughness)
    if (displayP !== null && displayP !== undefined || displayT !== null && displayT !== undefined) {
      statsText = `${displayP ?? '?'}/${displayT ?? '?'}`
    }
  } else if (isPlaneswalker || (card.loyalty !== undefined && card.loyalty !== null)) {
    statsText = `Loyalty ${card.numberCounter ?? card.loyalty ?? '?'}`
  } else if (isBattle || (card.defense !== undefined && card.defense !== null)) {
    statsText = `Defense ${card.defenseCounters ?? card.defense ?? '?'}`
  }

  const kwText = (card.keywords ?? []).slice(0, maxKeywords).join(', ')
  const parts = [statsText, kwText, ownerLabel].filter(Boolean)
  return parts.join(' · ') || card.type_line || fallback
}

/** Create a sanitized, non-draggable card `<img>` element. */
export function createCardImageElement(
  doc: Document,
  opts: {
    imageUrl: string
    alt: string
    loading?: 'lazy' | 'eager'
    draggable?: boolean
    className?: string
  },
): HTMLImageElement {
  const img = doc.createElement('img')
  img.src = sanitizeCardImageUrl(opts.imageUrl)
  img.alt = opts.alt
  if (opts.loading) img.loading = opts.loading
  img.draggable = opts.draggable ?? false
  if (opts.className) img.className = opts.className
  return img
}

/** Attach hover / Ctrl-zoom inspect preview consistently across all card views. */
export function attachCardViewPreview(opts: {
  element: HTMLElement
  cardPreview?: CardViewPreview
  imageUrl: string
  name: string
  getInspectData?: (() => CardInspectData | null) | null
  inspectCard?: InspectableCard | null
  seats?: SeatSnapshot[] | (() => SeatSnapshot[])
  turnState?: TurnState | (() => TurnState)
  getSeatDisplayName?: (seat: Pick<SeatSnapshot, 'id' | 'playerName'>) => string
  zoneLabel?: string
  disabled?: boolean
}): void {
  const {
    element,
    cardPreview,
    imageUrl,
    name,
    getInspectData,
    inspectCard,
    seats,
    turnState,
    getSeatDisplayName,
    zoneLabel,
    disabled = false,
  } = opts
  if (!cardPreview || !imageUrl || disabled) return

  const resolver = getInspectData !== undefined
    ? getInspectData ?? undefined
    : inspectCard && seats && turnState && getSeatDisplayName
      ? () => buildCardInspectData(
        inspectCard,
        typeof seats === 'function' ? seats() : seats,
        typeof turnState === 'function' ? turnState() : turnState,
        getSeatDisplayName,
        zoneLabel,
      )
      : undefined

  cardPreview.attach(element, imageUrl, name, resolver)
}
