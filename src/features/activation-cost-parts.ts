// Choosing what pays an activated ability's shared cost parts ("Sacrifice a
// Goblin", "Exile two cards from your graveyard"): the candidates and the
// activation dialog step. The server checks the full filter and the payment.
import type { CastCostPart } from '../models.ts'
import type { ChooseManyStep } from '../ui/prompt-dialog.ts'
import { costRotationFits, matchesCostFilter } from './spell-cast-choices.ts'

export type CostCandidate = { id: string; name: string; type_line: string; colors?: string[]; rotation?: number; isToken?: boolean; keywords?: string[]; ownerSeatId?: number; exiledWithCardId?: string; isSuspended?: boolean }

type CostZoneSeat = {
  id: number
  isEliminated?: boolean
  battlefieldCards?: readonly CostCandidate[]
  handCards?: readonly CostCandidate[]
  graveyardCards?: readonly CostCandidate[]
  exileCards?: readonly CostCandidate[]
}

// Cards in the zone(s) a cost part draws from (shared by spell-cast and activation dialogs).
export function costPartZoneCards(
  part: CastCostPart,
  seat: CostZoneSeat | undefined,
  tableSeats: readonly CostZoneSeat[],
  sourceCardId?: string,
): CostCandidate[] {
  if (!seat) return []
  if (part.zone === 'opponentExile') {
    return tableSeats.flatMap((holder) => (holder.exileCards ?? []).filter((card) => {
      const ownerSeatId = typeof card.ownerSeatId === 'number' ? card.ownerSeatId : holder.id
      const ownerSeat = tableSeats.find((candidate) => candidate.id === ownerSeatId)
      return card.id !== sourceCardId && ownerSeatId !== seat.id && Boolean(ownerSeat && !ownerSeat.isEliminated)
    }))
  }
  if (part.zone === 'linkedExile') {
    return tableSeats.flatMap((holder) => (holder.exileCards ?? []).filter((card) =>
      sourceCardId !== undefined && card.exiledWithCardId === sourceCardId))
  }
  if (part.zone === 'graveyard' && part.anyGraveyard === true) {
    return tableSeats.filter((holder) => !holder.isEliminated)
      .flatMap((holder) => (holder.graveyardCards ?? []).filter((card) => card.id !== sourceCardId))
  }
  if (part.zone === 'battlefield' && part.includeSuspendedExile === true) {
    const suspended = tableSeats.flatMap((holder) => (holder.exileCards ?? []).filter((card) => {
      const ownerSeatId = typeof card.ownerSeatId === 'number' ? card.ownerSeatId : holder.id
      return ownerSeatId === seat.id && card.isSuspended === true
    }))
    return [...(seat.battlefieldCards ?? []), ...suspended]
  }
  if (part.zone === 'battlefieldOrHand') return [...(seat.battlefieldCards ?? []), ...(seat.handCards ?? [])]
  if (part.zone === 'battlefield') return [...(seat.battlefieldCards ?? [])]
  if (part.zone === 'hand') return [...(seat.handCards ?? [])]
  return [...(seat.graveyardCards ?? [])]
}

// The ability's costs that already take its source, as far as the activation
// prompts need them.
export type ActivationSource = {
  id: string
  zone: 'battlefield' | 'hand' | 'graveyard'
  tapCost?: boolean
  // RV45: {Q} untaps it.
  untapCost?: boolean
  // The permanent an Aura or Equipment is attached to ("Tap enchanted creature").
  attachedToCardId?: string
  leavesByOtherCost?: boolean
}

// Whether the source may pay the part: it is in the part's zone, no other cost
// takes it, and {T} or {Q} doesn't already tap or untap it.
function sourceMayPay(part: CastCostPart, source: ActivationSource): boolean {
  return part.zone === source.zone && source.leavesByOtherCost !== true
    && !(['tapUntapped', 'waterbend'].includes(part.kind) && source.tapCost === true)
    && !(part.kind === 'untapTapped' && source.untapCost === true)
}

// The cards in the part's zone that may pay it, leaving out those already
// chosen for another cost.
export function activationCostCandidates(part: CastCostPart, zoneCards: CostCandidate[], source: ActivationSource,
  taken: ReadonlySet<string> = new Set()): CostCandidate[] {
  return zoneCards.filter((card) => !taken.has(card.id)
    && (card.id !== source.id || sourceMayPay(part, source) && !anotherRequired(part.filter))
    && costRotationFits(part, card)
    && (!tokenRequired(part.filter) || card.isToken === true)
    && matchesCostFilter(card, part.filter, source.attachedToCardId !== undefined ? { attachedToCardId: source.attachedToCardId } : {}))
}

// "Another" in every alternative of the filter: the source never pays it.
function anotherRequired(filter?: Record<string, unknown>): boolean {
  if (!filter) return false
  if (Array.isArray(filter.anyOf)) return filter.anyOf.every((entry) => anotherRequired(entry as Record<string, unknown>))
  return filter.another === true
}

function tokenRequired(filter?: Record<string, unknown>): boolean {
  return filter?.token === true
}

// The activation dialog step that chooses what pays the part.
export function costPartStep(part: CastCostPart, candidates: CostCandidate[]): ChooseManyStep {
  // RV45: "any number of ..." (the server checks a total or a least number).
  if (part.anyNumber) {
    return { kind: 'many', question: `${part.label}: choose any number.`, options: candidates.map((card) => card.name), min: 0, max: candidates.length }
  }
  const count = part.count ?? 1
  return { kind: 'many', question: `${part.label}: choose ${count}.`, options: candidates.map((card) => card.name),
    min: count, max: count }
}
