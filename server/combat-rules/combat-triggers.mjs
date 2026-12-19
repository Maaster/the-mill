import { recordAttackedPlayerOrPlaneswalkerThisTurn } from '../engine/domains/multiface-and-rooms.mjs'
import { recordP65fAttackersDeclared } from '../engine/domains/combat-and-damage-shields.mjs'
import { recordForcedAttackersThisCombat } from '../engine/domains/combat-statics.mjs'
import { getKeywordValue } from '../rules-engine.mjs'
import {
  findBattlefieldCard,
  getAttackers,
  getBlockers,
  getBlockersForAttack,
  getCharacteristics,
  getGoadingSeatIds,
  getPower,
  hasKeyword,
} from './shared.mjs'

export function getCombatTriggerEvents(seats, turnState) {
  const events = []
  const attacks = getAttackers(turnState)
    .map((attack) => ({ attack, ...findBattlefieldCard(seats, attack.cardId) }))
    .filter(({ seat, card }) => seat && card)
  const attackingCardIds = attacks.map(({ card }) => card.id)

  if (turnState.step === 'declareAttackers') {
    // "Whenever you attack": the attacking player declared attackers. The
    // defender is the first attacked player.
    for (const seatId of new Set(attacks.map(({ seat }) => seat.id))) {
      const first = attacks.find(({ seat }) => seat.id === seatId)
      events.push({ type: 'attackers-declared', seatId,
        // AD1: "whenever you attack with one or more <creatures>".
        attackerCardIds: attacks.filter(({ seat }) => seat.id === seatId).map(({ card }) => card.id),
        // A4E: what each attacker declared by this player is attacking ("attacks you and/or one or more planeswalkers you control").
        attackedTargets: attacks.filter(({ seat }) => seat.id === seatId).map(({ attack }) => ({
          defenderSeatId: attack.defenderSeatId,
          ...(attack.defenderCardId ? { defenderCardId: attack.defenderCardId } : {}),
        })),
        ...(Number.isSafeInteger(first.attack.defenderSeatId) ? { defenderSeatId: first.attack.defenderSeatId } : {}) })
      // A4F: track distinct opponents attacked by each player this turn (Fast Forward).
      if (Object.isExtensible(turnState)) {
        const bySeat = turnState.attackedOpponentsThisTurn?.turnNumber === turnState.turnNumber
          ? turnState.attackedOpponentsThisTurn.bySeat : {}
        const attackedOppIds = attacks.filter(({ seat, attack }) => seat.id === seatId
          && Number.isSafeInteger(attack.defenderSeatId) && attack.defenderSeatId !== seatId
          && !attack.defenderCardId)
          .map(({ attack }) => attack.defenderSeatId)
        bySeat[seatId] = [...new Set([...(bySeat[seatId] ?? []), ...attackedOppIds])]
        turnState.attackedOpponentsThisTurn = { turnNumber: turnState.turnNumber, bySeat }
        recordAttackedPlayerOrPlaneswalkerThisTurn(turnState, seatId, attacks, seats)
      }
    }
    // TR1: "whenever you attack a player [or planeswalker]": one event for each
    // player, planeswalker or battle a player's creatures attack.
    const attackedTargets = new Map()
    for (const { attack, seat, card } of attacks) {
      const key = `${seat.id}:${attack.defenderCardId ? `card:${attack.defenderCardId}` : `seat:${attack.defenderSeatId}`}`
      if (!attackedTargets.has(key)) {
        attackedTargets.set(key, { type: 'attackers-declared-one-target', seatId: seat.id, attackerCardIds: [],
          ...(Number.isSafeInteger(attack.defenderSeatId) ? { defenderSeatId: attack.defenderSeatId } : {}),
          ...(attack.defenderCardId ? { targetCardId: attack.defenderCardId } : { targetSeatId: attack.defenderSeatId }) })
      }
      attackedTargets.get(key).attackerCardIds.push(card.id)
    }
    events.push(...attackedTargets.values())
    // P6.4D (Firkraag): record which attackers had to attack this combat.
    const forcedEntries = attacks
      .filter(({ card }) => {
        const ch = getCharacteristics(card, seats, turnState)
        return getGoadingSeatIds(card, seats, turnState).length > 0
          || card.mustAttackTurnNumber === turnState.turnNumber
          || ch.mustAttack === true
          || hasKeyword(card, 'Attacks each combat if able', seats, turnState)
      })
      .map(({ card }) => ({ cardId: card.id, exits: card.battlefieldExits ?? 0 }))
    recordForcedAttackersThisCombat(turnState, forcedEntries)
    // P6.5F: record attackers declared this turn per seat & card (Angelic Arbiter, Total War).
    for (const seatId of new Set(attacks.map(({ seat }) => seat.id))) {
      recordP65fAttackersDeclared(turnState, seatId, attacks.filter(({ seat }) => seat.id === seatId).map(({ card }) => card))
    }
    if (attacks.length === 1) {
      const { attack, seat, card } = attacks[0]
      // RW1: the defending player ("target creature defending player controls").
      events.push({ type: 'creature-attacks-alone', cardId: card.id, seatId: seat.id,
        ...(Number.isSafeInteger(attack.defenderSeatId) ? { defenderSeatId: attack.defenderSeatId } : {}),
        ...(attack.defenderCardId ? { defenderCardId: attack.defenderCardId } : {}) })
    }
    for (const [attackIndex, { attack, seat, card }] of attacks.entries()) {
      if (!hasKeyword(card, 'Vigilance', seats, turnState)) {
        events.push({
          type: 'permanent-became-tapped',
          cardId: card.id,
          seatId: seat.id,
          // TT6: tapped as it is declared as an attacker (Verity Circle's "if it isn't").
          declaredAsAttacker: true,
        })
      }
      events.push({
        type: 'creature-attacks',
        cardId: card.id,
        seatId: seat.id,
        attackIndex,
        attackCount: attacks.length,
        defenderSeatId: attack.defenderSeatId,
        ...(attack.defenderCardId
          ? { targetCardId: attack.defenderCardId }
          : { targetSeatId: attack.defenderSeatId }),
      })
      // EX2: exerted as it was declared (its "when you do" triggers, and
      // "whenever you exert a creature").
      if (attack.exerted === true) events.push({ type: 'creature-exerted', cardId: card.id, seatId: seat.id })
      if (typeof attack.enlistedCardId === 'string') {
        events.push({ type: 'creature-enlisted', cardId: card.id, sourceCardId: card.id, seatId: seat.id, enlistedCardId: attack.enlistedCardId })
      }
      if (hasKeyword(card, 'Annihilator', seats, turnState)) {
        events.push({
          type: 'annihilator-triggered',
          cardId: card.id,
          seatId: seat.id,
          targetSeatId: attack.defenderSeatId,
        })
      }
      if (hasKeyword(card, 'Battle cry', seats, turnState)) {
        events.push({
          type: 'creature-attacked',
          cardId: card.id,
          seatId: seat.id,
          attackingCardIds,
        })
      }
      const opponentCount = new Set(attacks
        .filter((other) => other.seat.id === seat.id && other.attack.defenderSeatId !== seat.id)
        .map((other) => other.attack.defenderSeatId)).size
      // Each instance triggers separately (702.121b): see getBattlefieldTriggeredAbilities.
      if (hasKeyword(card, 'Melee', seats, turnState)) {
        events.push({
          type: 'melee-triggered',
          cardId: card.id,
          seatId: seat.id,
          opponentCount,
        })
      }
      if (hasKeyword(card, 'Mobilize', seats, turnState)) {
        const amount = getKeywordValue(card, 'Mobilize', seats, turnState)
        if (amount !== null && amount > 0) {
          events.push({
            type: 'mobilize-triggered',
            cardId: card.id,
            seatId: seat.id,
            targetSeatId: attack.defenderSeatId,
          })
        }
      }
      if (hasKeyword(card, 'Firebending', seats, turnState)
        && getKeywordValue(card, 'Firebending') > 0) {
        events.push({
          type: 'firebending-triggered',
          cardId: card.id,
          seatId: seat.id,
        })
      }
      if (hasKeyword(card, 'Myriad', seats, turnState)) {
        events.push({
          type: 'myriad-triggered',
          cardId: card.id,
          seatId: seat.id,
          defendingSeatId: attack.defenderSeatId,
        })
      }
      if (hasKeyword(card, 'Dethrone', seats, turnState)) {
        const defender = seats.find((item) => item.id === attack.defenderSeatId)
        const opponents = seats.filter((item) =>
          item.resumeToken && !item.isEliminated && item.id !== seat.id)
        if (defender && opponents.length > 0 && opponents.every((item) => defender.lifeTotal >= item.lifeTotal)) {
          events.push({ type: 'dethrone-triggered', cardId: card.id, seatId: seat.id })
        }
      }
      if (hasKeyword(card, 'Training', seats, turnState)
        && attacks.some((other) => other.seat.id === seat.id
          && other.card.id !== card.id
          && getPower(other.card, seats, turnState) > getPower(card, seats, turnState))) {
        events.push({ type: 'training-triggered', cardId: card.id, seatId: seat.id })
      }
    }
  } else if (turnState.step === 'declareBlockers') {
    const blockedAttackerIds = new Set()
    const blockingCreatureIdsByBlocker = new Map()
    const blockingCreatureIdsByAttacker = new Map()
    for (const blockerAssignment of getBlockers(turnState)) {
      const blocker = findBattlefieldCard(seats, blockerAssignment.cardId)
      const blockedAttacker = findBattlefieldCard(seats, blockerAssignment.attackerId)
      if (blocker && blockedAttacker) {
        const combatCreatureCardIds =
          blockingCreatureIdsByBlocker.get(blocker.card.id) ?? new Set()
        combatCreatureCardIds.add(blockedAttacker.card.id)
        blockingCreatureIdsByBlocker.set(blocker.card.id, combatCreatureCardIds)
        const attackerBlockerIds = blockingCreatureIdsByAttacker.get(blockedAttacker.card.id) ?? new Set()
        attackerBlockerIds.add(blocker.card.id)
        blockingCreatureIdsByAttacker.set(blockedAttacker.card.id, attackerBlockerIds)
        events.push({
          type: 'creature-blocks-or-becomes-blocked',
          cardId: blocker.card.id,
          otherCardId: blockedAttacker.card.id,
          attackerCardId: blockedAttacker.card.id,
          seatId: blocker.seat.id,
        })
        events.push({
          type: 'creature-blocks-creature',
          cardId: blocker.card.id,
          targetCardId: blockedAttacker.card.id,
          seatId: blocker.seat.id,
        })
        events.push({
          type: 'creature-blocks-or-becomes-blocked',
          cardId: blockedAttacker.card.id,
          otherCardId: blocker.card.id,
          attackerCardId: blockedAttacker.card.id,
          seatId: blockedAttacker.seat.id,
        })
      }
    }
    for (const [cardId, combatCreatureCardIds] of blockingCreatureIdsByBlocker) {
      const blocker = findBattlefieldCard(seats, cardId)
      if (!blocker) continue
      events.push({
        type: 'creature-blocks',
        cardId,
        seatId: blocker.seat.id,
        combatCreatureCardIds: [...combatCreatureCardIds],
      })
    }
    if (blockingCreatureIdsByBlocker.size > 0) {
      events.push({
        type: 'creatures-blocked-batch',
        blockerCardIds: [...blockingCreatureIdsByBlocker.keys()],
        blockedCardIds: [...blockingCreatureIdsByAttacker.keys()],
      })
    }
    for (const attack of getAttackers(turnState)) {
      const blockerAssignments = getBlockersForAttack(turnState, attack)
      if (blockerAssignments.length === 0) continue
      blockedAttackerIds.add(attack.cardId)
      const attacker = findBattlefieldCard(seats, attack.cardId)
      if (!attacker) continue
      const blockerCount = blockerAssignments.length
      for (const blockerAssignment of blockerAssignments) {
        const blocker = findBattlefieldCard(seats, blockerAssignment.cardId)
        if (blocker) {
          const bChars = getCharacteristics(blocker.card, seats, turnState)
          events.push({
            type: 'creature-blocks-attacker',
            cardId: attacker.card.id,
            blockerCardId: blocker.card.id,
            seatId: blocker.seat.id,
            blockerColors: [...(bChars.colors ?? blocker.card.colors ?? [])],
          })
        }
        if (blocker && hasKeyword(attacker.card, 'Flanking', seats, turnState)
          && !hasKeyword(blocker.card, 'Flanking', seats, turnState)) {
          events.push({
            type: 'attacker-blocked',
            cardId: attacker.card.id,
            targetCardId: blocker.card.id,
            seatId: attacker.seat.id,
          })
        }
      }
      const event = {
        type: 'creature-becomes-blocked',
        cardId: attacker.card.id,
        seatId: attacker.seat.id,
        defenderSeatId: attack.defenderSeatId,
        ...(attack.defenderCardId
          ? { targetCardId: attack.defenderCardId }
          : { targetSeatId: attack.defenderSeatId }),
        blockerCount,
        blockerCardIds: [...(blockingCreatureIdsByAttacker.get(attacker.card.id) ?? [])],
        combatCreatureCardIds: blockerAssignments
          .map((assignment) => assignment.cardId),
      }
      events.push(event)
    }
    for (const attack of getAttackers(turnState)) {
      if (blockedAttackerIds.has(attack.cardId)) continue
      const attacker = findBattlefieldCard(seats, attack.cardId)
      if (!attacker) continue
      events.push({
        type: 'attacker-unblocked',
        cardId: attacker.card.id,
        seatId: attacker.seat.id,
        defenderSeatId: attack.defenderSeatId,
        ...(attack.defenderCardId
          ? { targetCardId: attack.defenderCardId }
          : { targetSeatId: attack.defenderSeatId }),
      })
    }
  }
  return events
}
