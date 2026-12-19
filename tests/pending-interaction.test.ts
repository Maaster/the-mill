import { describe, expect, it } from 'vitest'
import {
  getBlockingPendingInteractionError,
  getPendingInteraction,
  getPendingInteractionSeatId,
  getPendingInteractions,
  hasPendingInteraction,
  redactPendingInteractionsForViewer,
} from '../server/rules-state/pending-interaction.mjs'

describe('unified pending-interaction helper', () => {
  it('inspects, gates, and extracts seatId across all pending interaction channels', () => {
    const emptyState = { pendingKeywordChoice: null, pendingWardPayment: null }
    const emptySeats = [{ id: 1 }, { id: 2 }]

    expect(hasPendingInteraction(emptyState, emptySeats)).toBe(false)
    expect(getPendingInteraction(emptyState, emptySeats)).toBeNull()
    expect(getPendingInteractionSeatId(emptyState, emptySeats)).toBeNull()
    expect(getBlockingPendingInteractionError(emptyState, emptySeats, 'passing priority')).toBeNull()

    // EffectDecision / pendingKeywordChoice (standard)
    const keywordState = {
      pendingKeywordChoice: {
        kind: 'effect-decision',
        chooserSeatId: 2,
        sourceCardName: 'Fact or Fiction',
        decision: { type: 'yesNo', chooserSeatId: 2, prompt: 'Keep?' },
      },
    }
    expect(hasPendingInteraction(keywordState, emptySeats)).toBe(true)
    expect(getPendingInteraction(keywordState, emptySeats)?.kind).toBe('keywordChoice')
    expect(getPendingInteractionSeatId(keywordState, emptySeats)).toBe(2)
    expect(getBlockingPendingInteractionError(keywordState, emptySeats, 'passing priority'))
      .toBe('Resolve the pending keyword choice before passing priority.')

    // Rhystic Cave migrated onto pendingKeywordChoice
    const rhysticState = {
      pendingKeywordChoice: {
        kind: 'effect-decision',
        chooserSeatId: 1,
        procedureId: 'rhystic-cave-payment',
        sourceCardName: 'Rhystic Cave',
        rhysticCavePayment: { payerSeatId: 1, amount: 1 },
        decision: { type: 'payCost', chooserSeatId: 1, prompt: 'Pay {1}?' },
      },
    }
    expect(getPendingInteraction(rhysticState, emptySeats)?.kind).toBe('rhysticCavePayment')
    expect(getPendingInteractionSeatId(rhysticState, emptySeats)).toBe(1)
    expect(getBlockingPendingInteractionError(rhysticState, emptySeats, 'resolving the stack'))
      .toContain('Rhystic Cave')

    // Ward payment
    const wardState = { pendingWardPayment: { targetStackObjectId: 's1', payerSeatId: 2, amount: 2 } }
    expect(getPendingInteraction(wardState, emptySeats)?.kind).toBe('wardPayment')
    expect(getPendingInteractionSeatId(wardState, emptySeats)).toBe(2)

    // Seat-level side channels: Discover, Cascade, Madness, Landcycling, Inspection
    const seatDiscover = [{ id: 1, pendingDiscover: { card: { id: 'c1', name: 'Bolt' } } }, { id: 2 }]
    expect(getPendingInteraction(emptyState, seatDiscover)?.kind).toBe('discover')
    expect(getPendingInteractionSeatId(emptyState, seatDiscover)).toBe(1)

    const seatCascade = [{ id: 1 }, { id: 2, pendingCascade: { card: { id: 'c2' }, keywordCascade: true } }]
    expect(getPendingInteraction(emptyState, seatCascade, { onlyKeywordCascade: true })?.kind).toBe('cascade')
    expect(getPendingInteractionSeatId(emptyState, seatCascade)).toBe(2)

    const seatMadness = [{ id: 1, pendingMadness: { card: { id: 'c3' } } }]
    expect(getPendingInteraction(emptyState, seatMadness)?.kind).toBe('madness')

    const seatLandcycling = [{ id: 2, pendingLandcycling: { landType: 'Plains', candidateCardIds: [] } }]
    expect(getPendingInteraction(emptyState, seatLandcycling)?.kind).toBe('landcycling')

    const seatInspection = [{ id: 1, pendingInspection: 'scry' }]
    expect(getPendingInteraction(emptyState, seatInspection)?.kind).toBe('inspection')
    expect(getPendingInteraction(emptyState, seatInspection, { onlyRulesInspection: true })).toBeNull()
    expect(getPendingInteraction({ pendingInspectionSeatId: 1 }, seatInspection, { onlyRulesInspection: true })?.kind)
      .toBe('inspection')

    // excludeSeatId filter (used by AI hasOtherSeatPendingChoice)
    expect(hasPendingInteraction(wardState, emptySeats, { excludeSeatId: 2 })).toBe(false)
    expect(hasPendingInteraction(wardState, emptySeats, { excludeSeatId: 1 })).toBe(true)
    expect(getPendingInteractions(wardState, seatDiscover)).toHaveLength(2)
  })

  it('redacts private pending interaction fields from public turnState', () => {
    const raw = {
      turnNumber: 3,
      pendingKeywordChoice: { kind: 'effect-decision', chooserSeatId: 1 },
      pendingProcedure: { id: 'p1', kind: 'cleanupDiscard' },
      pregameWindow: { phase: 'leyline', pendingStep: { seatId: 2 } },
      pendingWardPayment: { targetStackObjectId: 's1', payerSeatId: 2, amount: 2 },
    }
    const redacted = redactPendingInteractionsForViewer(raw, 2)
    expect(redacted.pendingKeywordChoice).toBeUndefined()
    expect(redacted.pendingProcedure).toBeUndefined()
    expect(redacted.pregameWindow).toBeUndefined()
    expect(redacted.pregameStatus).toEqual({ active: true, phase: 'leyline', awaitingSeatId: 2 })
    expect(redacted.pendingWardPayment).toEqual(raw.pendingWardPayment)
  })
})
