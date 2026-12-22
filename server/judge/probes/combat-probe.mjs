// Dry-run combat (attack & block) legality prober for the Rules Judge Bot.
// Enforces strict face-down permanent identity redaction across Private and Public scopes.

import { canBlockAttacker } from '../../combat-rules/legality.mjs'
import { declareAttacker, declareBlocker } from '../../combat-rules.mjs'
import { attackDeclarationRestrictionError, blockDeclarationRestrictionError } from '../../engine/combat-restrictions.mjs'
import { deriveCardCharacteristics } from '../../rules-characteristics.mjs'
import {
  hasCardKeyword,
  hasSummoningSickness,
  isCardCreature,
} from '../../rules-state/serialized-action-helpers.mjs'
import { canViewerSeeBattlefieldCardIdentity } from '../visibility.mjs'

function redactCardNameFromReason(reason, card, canSee) {
  if (canSee || typeof reason !== 'string' || !reason) return reason
  let sanitized = reason
  for (const secret of [card?.name, card?.printedName]) {
    if (typeof secret === 'string' && secret.trim().length > 0 && secret !== 'Face-down card' && secret !== 'Face-down creature') {
      sanitized = sanitized.replaceAll(secret, 'Face-down creature')
    }
  }
  return sanitized
}

export function probeCombat(
  clonedSeats,
  clonedTurnState,
  actorSeatId,
  card,
  defenderSeatId,
  targetCardId,
  {
    viewerSeatId = null,
    cloneState,
    inferCrHintFromError,
    playerNameOf,
  },
) {
  const blockers = []
  const legalActions = []

  const derived = deriveCardCharacteristics(card, clonedTurnState.continuousEffects ?? [], clonedSeats, clonedTurnState)
  if (!isCardCreature(card, derived)) {
    return { blockers, legalActions }
  }

  const opponents = clonedSeats.filter((s) => s.id !== actorSeatId && !s.isEliminated)
  const targetDefender = defenderSeatId
    ? opponents.find((s) => s.id === defenderSeatId)
    : opponents[0]

  const actorSeat = clonedSeats.find((s) => s.id === actorSeatId) ?? null
  const canSeeCard = canViewerSeeBattlefieldCardIdentity(clonedSeats, clonedTurnState, viewerSeatId, actorSeat, card)
  const cardDisplayName = canSeeCard ? card.name : 'Face-down creature'

  if (targetDefender && actorSeat && (clonedTurnState.activeSeatId === actorSeatId || clonedTurnState.step === 'declareAttackers')) {
    const isSick = hasSummoningSickness(card, clonedTurnState, derived)
    if (hasCardKeyword(card, 'Defender', derived)) {
      blockers.push({
        code: 'attack_defender',
        action: 'attack',
        reason: `${cardDisplayName} has defender and cannot attack.`,
        crHint: '702.3b',
      })
    } else if (isSick) {
      blockers.push({
        code: 'summoning_sickness',
        action: 'attack',
        reason: `${cardDisplayName} has summoning sickness (it has not been continuously controlled since the start of your most recent turn) and does not have haste.`,
        crHint: '302.6',
      })
    }
    const restrictionErr = attackDeclarationRestrictionError(
      clonedSeats,
      clonedTurnState,
      actorSeatId,
      { seat: actorSeat, card },
      targetDefender,
      null,
      derived,
      [],
    )
    if (restrictionErr) {
      const safeErr = redactCardNameFromReason(restrictionErr, card, canSeeCard)
      blockers.push({
        code: 'attack_restriction',
        action: 'attack',
        reason: safeErr,
        crHint: inferCrHintFromError(safeErr) ?? '508.1d',
      })
    } else if (clonedTurnState.step === 'declareAttackers') {
      const testSeats = cloneState(clonedSeats)
      const testTurn = cloneState(clonedTurnState)
      const res = declareAttacker(testSeats, testTurn, actorSeatId, card.id, targetDefender.id)
      if (res?.ok) {
        legalActions.push({ action: 'attack', label: `Attack ${playerNameOf(clonedSeats, targetDefender.id)}` })
      } else if (res?.error) {
        const safeErr = redactCardNameFromReason(res.error, card, canSeeCard)
        blockers.push({
          code: 'attack_rejected',
          action: 'attack',
          reason: safeErr,
          crHint: inferCrHintFromError(safeErr) ?? '508.1',
        })
      }
    }
  }

  // Blocking check (if combat has attackers and actor is defending)
  const attackers = Array.isArray(clonedTurnState.attackers) && clonedTurnState.attackers.length > 0
    ? clonedTurnState.attackers
    : (clonedTurnState.combat?.attackers ?? [])
  if (attackers.length > 0 && clonedTurnState.activeSeatId !== actorSeatId) {
    const defenderSeat = clonedSeats.find((s) => s.id === actorSeatId)
    const relevantAttackers = targetCardId
      ? attackers.filter((a) => (a.cardId ?? a.attackerCardId) === targetCardId)
      : attackers.filter((a) => a.defenderSeatId === actorSeatId)
    for (const atkEntry of relevantAttackers) {
      const atkId = atkEntry.cardId ?? atkEntry.attackerCardId
      const atkSeat = clonedSeats.find((s) => s.id === clonedTurnState.activeSeatId)
      const attackerCard = (atkSeat?.battlefieldCards ?? []).find((c) => c.id === atkId)
      if (!attackerCard || !defenderSeat) continue

      const canSeeAttacker = canViewerSeeBattlefieldCardIdentity(
        clonedSeats,
        clonedTurnState,
        viewerSeatId,
        atkSeat,
        attackerCard,
      )
      const attackerDisplayName = canSeeAttacker ? attackerCard.name : 'Face-down creature'

      const atkDerived = deriveCardCharacteristics(attackerCard, clonedTurnState.continuousEffects ?? [], clonedSeats, clonedTurnState)
      const canBlock = canBlockAttacker(clonedSeats, clonedTurnState, card, attackerCard, defenderSeat)
      if (canBlock) {
        legalActions.push({ action: 'block', label: `Block ${attackerDisplayName}` })
      } else {
        const blockErr = blockDeclarationRestrictionError(
          clonedSeats,
          clonedTurnState,
          actorSeatId,
          { seat: defenderSeat, card },
          { seat: atkSeat, card: attackerCard },
          derived,
          atkDerived,
          [],
          { legalityOnly: true },
        )
        let reason = blockErr
        if (!reason && clonedTurnState.step === 'declareBlockers') {
          const testSeats = cloneState(clonedSeats)
          const testTurn = cloneState(clonedTurnState)
          const res = declareBlocker(testSeats, testTurn, actorSeatId, card.id, attackerCard.id, { probe: true })
          reason = res?.ok ? null : res?.error
        }
        if (reason) {
          reason = redactCardNameFromReason(reason, attackerCard, canSeeAttacker)
          reason = redactCardNameFromReason(reason, card, canSeeCard)
        } else {
          const atkKws = (atkDerived.keywords ?? []).map((k) => String(k).toLowerCase())
          const blkKws = (derived.keywords ?? []).map((k) => String(k).toLowerCase())
          if ((card.rotation ?? 0) !== 0) {
            reason = `${cardDisplayName} is tapped and cannot block.`
          } else if (atkKws.includes('flying') && !blkKws.includes('flying') && !blkKws.includes('reach')) {
            reason = `${attackerDisplayName} has flying; ${cardDisplayName} has neither flying nor reach.`
          } else {
            reason = `${cardDisplayName} cannot legally block ${attackerDisplayName} due to evasion, protection, or a blocking restriction.`
          }
        }
        blockers.push({
          code: 'block_illegal',
          action: 'block',
          reason,
          details: {
            attackerCardId: attackerCard.id,
            attackerName: attackerDisplayName,
            ...(canSeeAttacker ? {} : { faceDown: true }),
          },
          crHint: inferCrHintFromError(reason) ?? '509.1b',
        })
      }
    }
  }

  return { blockers, legalActions }
}
