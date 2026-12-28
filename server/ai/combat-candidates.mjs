// Attacker/blocker candidate enumeration, Menace/Provoke/Lure repair,
// forced/goaded attacker tagging, and combat blocker ordering.

import {
  getCardPower,
  getCardToughness,
  getEffectivePower,
  getEffectiveToughness,
  hasKeyword,
  isCreature,
  isSummoningSick,
  isUntapped,
} from './ai-card-helpers.mjs'
import {
  canCreatureBlockAttacker,
  planBlockerDamageOrder,
  simulateMultiBlockExchange,
} from './combat-solver.mjs'

function isCardForcedToAttack(card, turnState, failedKeys) {
  if (!card) return false
  return card.mustAttackTurnNumber === turnState.turnNumber
    || card.mustAttackThisTurnTurnNumber === turnState.turnNumber
    || card.mustAttackCombat === true
    || card.mustAttack === true
    || card.goaded === true
    || Boolean(card.mustAttackPlayer)
    || (Array.isArray(card.goadedBySeatIds) && card.goadedBySeatIds.length > 0)
    || /\battacks each (?:combat|turn) if able\b/i.test(card.oracle_text ?? '')
    || Boolean(turnState.attackerCorrectionRequired)
    || failedKeys.has('pass-priority:combat-decl')
}

export function getCombatActions(seats, turnState, seat, rng, failedKeys, options = {}) {
  void rng
  const actions = []

  // Combat damage resolution (active seat)
  if ((turnState.step === 'firstStrikeDamage' || turnState.step === 'combatDamage')
    && !turnState.damageResolved && turnState.activeSeatId === seat.id) {
    return [{
      kind: 'resolve-combat-damage',
      event: 'resolve-combat-damage',
      payload: undefined,
      actionKey: `combat-damage:${turnState.turnNumber ?? 0}:${turnState.step}`,
      label: `Resolve ${turnState.step}`,
      weight: 100,
    }]
  }

  // Blocker correction required (e.g. underblocked Menace or missing Provoke / Lure block)
  if (turnState.step === 'declareBlockers' && turnState.blockerCorrectionRequired
    && turnState.prioritySeatId === seat.id) {
    const myBlockerIds = new Set((seat.battlefieldCards ?? []).map((c) => c.id))
    const alreadyBlocking = new Set((turnState.blockers ?? []).map((b) => b.cardId))
    for (const req of turnState.provokeBlockRequirements ?? []) {
      if (req?.defendingSeatId === seat.id && myBlockerIds.has(req.blockerCardId) && !alreadyBlocking.has(req.blockerCardId)) {
        const actionKey = `block:${req.blockerCardId}:${req.attackerCardId}`
        if (!failedKeys.has(actionKey)) {
          return [{
            kind: 'declare-blocker',
            event: 'declare-blocker',
            payload: { cardId: req.blockerCardId, attackerId: req.attackerCardId },
            actionKey,
            cardId: req.blockerCardId,
            label: `Fulfill mandatory block ${req.blockerCardId} -> ${req.attackerCardId}`,
            weight: 200,
          }]
        }
      }
    }
    const menaceSet = new Set(turnState.menaceAttackerIds ?? [])
    const myBlockers = (turnState.blockers ?? []).filter((b) => myBlockerIds.has(b.cardId))
    const problematic = myBlockers.filter((b) => menaceSet.has(b.attackerId))
    if (problematic.length === 0) {
      const incoming = (turnState.attackers ?? []).filter((a) => a.defenderSeatId === seat.id)
      const untappedBlockers = (seat.battlefieldCards ?? []).filter(
        (c) => isCreature(c) && isUntapped(c) && !alreadyBlocking.has(c.id),
      )
      for (const atk of incoming) {
        for (const blk of untappedBlockers) {
          const actionKey = `block:${blk.id}:${atk.cardId}`
          if (!failedKeys.has(actionKey)) {
            return [{
              kind: 'declare-blocker',
              event: 'declare-blocker',
              payload: { cardId: blk.id, attackerId: atk.cardId },
              actionKey,
              cardId: blk.id,
              cardName: blk.name,
              label: `Assign required blocker ${blk.name}`,
              weight: 180,
            }]
          }
        }
      }
    }
    const toRemove = problematic.length > 0 ? problematic : myBlockers
    for (const blk of toRemove) {
      const actionKey = `unassign-blocker:${blk.cardId}`
      if (!failedKeys.has(actionKey)) {
        return [{
          kind: 'unassign-blocker',
          event: 'unassign-blocker',
          payload: { cardId: blk.cardId },
          actionKey,
          label: `Unassign illegal blocker ${blk.cardId}`,
          weight: 100,
        }]
      }
    }
  }

  // Declare attackers (active seat, not finalized)
  if (turnState.step === 'declareAttackers' && turnState.activeSeatId === seat.id
    && !turnState.attackersFinalized && turnState.prioritySeatId === seat.id) {
    const opponents = seats.filter((s) => s.occupied && !s.isEliminated && s.id !== seat.id)
    if (opponents.length > 0) {
      const alreadyAttacking = new Set((turnState.attackers ?? []).map((a) => a.cardId))
      for (const card of seat.battlefieldCards ?? []) {
        if (!isCreature(card)) continue
        if (!isUntapped(card)) continue
        if (alreadyAttacking.has(card.id)) continue
        if (hasKeyword(card, 'Defender')) continue
        if (isSummoningSick(card, turnState)) continue
        const power = getCardPower(card)
        const isForcedAttacker = isCardForcedToAttack(card, turnState, failedKeys)
        if (power <= 0 && !isForcedAttacker) continue
        const toughness = getCardToughness(card)

        const goaders = Array.isArray(card.goadedBySeatIds) ? card.goadedBySeatIds : []
        const nonGoaders = goaders.length > 0
          ? opponents.filter((opp) => !goaders.includes(opp.id) && !failedKeys.has(`attack:${card.id}:${opp.id}`))
          : []
        const candidateDefenders = nonGoaders.length > 0 ? nonGoaders : opponents

        for (const defender of candidateDefenders) {
          const actionKey = `attack:${card.id}:${defender.id}`
          if (failedKeys.has(actionKey) || failedKeys.has(`attack:${card.id}`)) continue
          actions.push({
            kind: 'declare-attacker',
            event: 'declare-attacker',
            payload: {
              cardId: card.id,
              defenderSeatId: defender.id,
            },
            actionKey,
            cardId: card.id,
            cardName: card.name,
            isForcedAttacker,
            label: `Attack seat ${defender.id} with ${card.name} (${power}/${toughness})`,
            weight: isForcedAttacker ? 240 : 40 + power * 5,
          })
        }
      }
    }
    return actions
  }

  // Declare blockers (defending seat, not finalized)
  if (turnState.step === 'declareBlockers' && !turnState.blockersFinalized
    && turnState.prioritySeatId === seat.id && turnState.activeSeatId !== seat.id) {
    const activeSeat = seats.find((s) => s.id === turnState.activeSeatId)
    const incomingAttackers = (turnState.attackers ?? [])
      .filter((a) => a.defenderSeatId === seat.id)
      .map((a) => ({
        attack: a,
        card: activeSeat?.battlefieldCards?.find((c) => c.id === a.cardId),
      }))
      .filter((entry) => Boolean(entry.card))

    if (incomingAttackers.length > 0) {
      const alreadyBlocking = new Set((turnState.blockers ?? []).map((b) => b.cardId))
      const blockerCountsByAttacker = new Map()
      for (const b of turnState.blockers ?? []) {
        blockerCountsByAttacker.set(b.attackerId, (blockerCountsByAttacker.get(b.attackerId) ?? 0) + 1)
      }

      const availableBlockers = (seat.battlefieldCards ?? []).filter((c) =>
        isCreature(c) && isUntapped(c) && !alreadyBlocking.has(c.id))
      const provokedPairs = new Set(
        (turnState.provokeBlockRequirements ?? [])
          .filter((r) => r?.defendingSeatId === seat.id)
          .map((r) => `${r.blockerCardId}:${r.attackerCardId}`),
      )

      for (const { attack, card: attacker } of incomingAttackers) {
        const attackerMenace = hasKeyword(attacker, 'Menace') || (turnState.menaceAttackerIds ?? []).includes(attack.cardId)
        const currentBlockers = blockerCountsByAttacker.get(attack.cardId) ?? 0
        const hasProvokedHere = availableBlockers.some((b) => provokedPairs.has(`${b.id}:${attack.cardId}`))
        const maxBlockers = options?.maxBlockersPerAttacker ?? 5
        if (!hasProvokedHere && currentBlockers >= maxBlockers) continue

        let eligible = availableBlockers.filter((blocker) => (
          canCreatureBlockAttacker(attacker, blocker, {
            defendingSeat: seat,
            attackingSeat: activeSeat,
            turnState,
          }) && !failedKeys.has(`block:${blocker.id}:${attack.cardId}`)
        ))
        if (attackerMenace && currentBlockers === 0 && eligible.length < 2) continue

        if (!hasProvokedHere && currentBlockers >= (attackerMenace ? 2 : 1)) {
          const assignedBlockerCards = (turnState.blockers ?? [])
            .filter((b) => b.attackerId === attack.cardId)
            .map((b) => (seat.battlefieldCards ?? []).find((c) => c.id === b.cardId))
            .filter(Boolean)
          const currentEx = simulateMultiBlockExchange(attacker, assignedBlockerCards, {
            attackingSeat: activeSeat,
            defendingSeat: seat,
          })
          const attackerTrample = hasKeyword(attacker, 'Trample')
          const attackerIndestructible = hasKeyword(attacker, 'Indestructible')

          if (options?.allowMultiBlock === true) {
            if (currentEx.attackerDies && currentEx.deadBlockerIds.length === 0 && currentEx.trampleDamage === 0) {
              continue
            }
          } else {
            const needsMoreToKill = !currentEx.attackerDies && !attackerIndestructible
            const needsTrampleAbsorb = attackerTrample && currentEx.trampleDamage > 0
            if (!needsMoreToKill && !needsTrampleAbsorb) continue

            if (needsMoreToKill && !needsTrampleAbsorb) {
              const assignedStrike = assignedBlockerCards.reduce(
                (s, c) => s + getEffectivePower(c) * (hasKeyword(c, 'Double strike') ? 2 : 1),
                0,
              )
              const eligibleStrike = eligible.reduce(
                (s, c) => s + getEffectivePower(c) * (hasKeyword(c, 'Double strike') ? 2 : 1),
                0,
              )
              const anyDt = eligible.some((c) => hasKeyword(c, 'Deathtouch'))
              if (!anyDt && assignedStrike + eligibleStrike < getEffectiveToughness(attacker)) {
                continue
              }
              eligible = eligible.filter((c) => getEffectivePower(c) > 0 || hasKeyword(c, 'Deathtouch'))
            }
          }
        }

        for (const blocker of eligible) {
          const actionKey = `block:${blocker.id}:${attack.cardId}`
          const isProvoked = provokedPairs.has(`${blocker.id}:${attack.cardId}`)
          actions.push({
            kind: 'declare-blocker',
            event: 'declare-blocker',
            payload: { cardId: blocker.id, attackerId: attack.cardId },
            actionKey,
            cardId: blocker.id,
            cardName: blocker.name,
            label: `Block ${attacker.name} with ${blocker.name}`,
            weight: isProvoked ? 220 : 30 + Math.max(0, getCardPower(attacker)) * 4,
          })
        }
      }
    }
    return actions
  }

  // Order multiple combat blockers (active seat during declareBlockers)
  if (turnState.step === 'declareBlockers' && turnState.activeSeatId === seat.id
    && turnState.prioritySeatId === seat.id) {
    const optimalOrders = planBlockerDamageOrder(seats, turnState, seat.id)
    for (const attack of turnState.attackers ?? []) {
      const assigned = (turnState.blockers ?? [])
        .filter((b) => b.attackerId === attack.cardId)
        .map((b) => b.cardId)
      if (assigned.length >= 2 && (!Array.isArray(attack.blockerOrder) || attack.blockerOrder.length !== assigned.length)) {
        const actionKey = `order-blockers:${attack.cardId}`
        if (!failedKeys.has(actionKey)) {
          const orderedIds = optimalOrders.get(attack.cardId) ?? assigned
          actions.push({
            kind: 'order-combat-blockers',
            event: 'order-combat-blockers',
            payload: { attackerId: attack.cardId, blockerIds: orderedIds },
            actionKey,
            label: `Order ${assigned.length} blockers on ${attack.cardId}`,
            weight: 90,
          })
        }
      }
    }
  }

  return actions
}
