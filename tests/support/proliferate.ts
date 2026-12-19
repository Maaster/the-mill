import { resolvePendingKeywordChoice } from '../../server/rules-engine.mjs'

// Answer an engine Proliferate: choose the permanents, then say yes to each
// listed player and no to the others. Returns false if an answer is refused.
export function answerProliferate(seats: any[], state: any, chooserSeatId: number, cardIds: string[],
  seatIds: number[]): boolean {
  if (!resolvePendingKeywordChoice(seats, state, chooserSeatId, { values: cardIds }).ok) return false
  while (state.pendingKeywordChoice?.decision?.type === 'yesNo') {
    const seatId = Number(/Seat (\d+)/.exec(state.pendingKeywordChoice.decision.prompt)?.[1])
    const value = seatIds.includes(seatId) ? 'yes' : 'no'
    if (!resolvePendingKeywordChoice(seats, state, chooserSeatId, { value }).ok) return false
  }
  return true
}
