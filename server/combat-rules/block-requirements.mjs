// CW1: blocking requirements an attacker carries as a granted keyword (or a
// permanent's own static), checked when blockers are declared (509.1c).
//
// - MUST_BE_BLOCKED_IF_ABLE: "<creature> must be blocked [this turn] if able":
//   at least one creature blocks it when some untapped creature of the
//   defending player could.
// - ALL_ABLE_MUST_BLOCK: "all creatures able to block <creature> do so"
//   (Lure): every creature of the defending player that could block it does.

export const MUST_BE_BLOCKED_IF_ABLE = 'Must be blocked if able'
export const MUST_BE_BLOCKED_BY_TWO = 'Must be blocked by two or more creatures if able'
export const ALL_ABLE_MUST_BLOCK = 'All creatures able to block it do so'
// KE2: "<creature> blocks each combat if able" (509.1c): a creature of a
// defending player with it blocks some attacker when it could block one.
export const BLOCKS_EACH_COMBAT_IF_ABLE = 'Blocks each combat if able'
// CW2: "can't attack alone", "can't block alone" (506.5: the only creature
// declared as an attacker / a blocker) and "can only attack alone", checked
// when attackers and blockers are finished.
export const CANT_ATTACK_ALONE = "Can't attack alone"
export const CANT_BLOCK_ALONE = "Can't block alone"
export const CAN_ONLY_ATTACK_ALONE = 'Can only attack alone'

// The first creature that breaks an "alone" restriction, or null.
// `attackerIds` / `blockerIds`: the creatures declared.
export function aloneRestrictionError(kind, declaredIds, hasKeyword) {
  const ids = [...new Set(declaredIds)]
  if (kind === 'attack') {
    if (ids.length === 1 && hasKeyword(ids[0], CANT_ATTACK_ALONE)) return { cardId: ids[0], error: "can't attack alone." }
    const only = ids.length > 1 && ids.find((id) => hasKeyword(id, CAN_ONLY_ATTACK_ALONE))
    if (only) return { cardId: only, error: 'can only attack alone.' }
    return null
  }
  if (ids.length === 1 && hasKeyword(ids[0], CANT_BLOCK_ALONE)) return { cardId: ids[0], error: "can't block alone." }
  return null
}

// The first blocker that breaks an "all creatures able to block it do so"
// requirement, or null. `lure(attackerCard)` says whether an attacker carries
// the requirement; `canBlock(seatId, blockerId, attackerId)` whether the
// blocker could block that attacker (its own other blocks set aside);
// `maximumBlocks(card)` how many attackers it may block; `alsoSatisfies(blocker,
// attackerId)` whether a block obeys another requirement instead (provoke,
// "must be blocked if able" with no other blocker): 509.1c asks for the most
// requirements obeyed, so such a block isn't counted against it.
export function allAbleMustBlockError(seats, attacks, blocks, { findCard, lure, canBlock, maximumBlocks, alsoSatisfies }) {
  for (const seat of seats.filter((candidate) => !candidate.isEliminated)) {
    const lureAttackIds = attacks
      .filter((attack) => attack.defenderSeatId === seat.id)
      .map((attack) => attack.cardId)
      .filter((cardId) => {
        const attacker = findCard(cardId)
        return attacker && lure(attacker.card)
      })
    if (!lureAttackIds.length) continue
    for (const blocker of seat.battlefieldCards ?? []) {
      const able = lureAttackIds.filter((attackerId) => canBlock(seat.id, blocker.id, attackerId))
      if (!able.length) continue
      const own = blocks.filter((entry) => entry.cardId === blocker.id)
      const satisfied = own.filter((entry) => able.includes(entry.attackerId)
        || alsoSatisfies(blocker, entry.attackerId)).length
      if (satisfied < Math.min(maximumBlocks(blocker), able.length)) {
        const attacker = findCard(able.find((attackerId) => !own.some((entry) => entry.attackerId === attackerId)))
        return { blocker, attacker, seatId: seat.id }
      }
    }
  }
  return null
}

