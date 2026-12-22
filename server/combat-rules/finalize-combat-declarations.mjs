import {
  getLandRulesDefinition,
  maximumBlockCount,
  withDerivationCache,
} from '../rules-characteristics.mjs'
import { currentBlockRequirements, attackerFinalizationError, canProbeAttackAnyOpponent } from '../engine/combat-restrictions.mjs'
import {
  BLOCKS_EACH_COMBAT_IF_ABLE,
  CANT_ATTACK_ALONE,
  CAN_ONLY_ATTACK_ALONE,
  creatureCombatPayment,
  defenderAllowsAttack,
  someDefenderAllowsAttack,
} from './restrictions-and-costs.mjs'
import { hasPlayerEffect } from '../rules-state/player-effects.mjs'
import { getBrutalHordechiefCombatEffect } from '../engine/domains/combat-statics.mjs'
import {
  activeExtraCombatSpec,
  isOracleEnVecMustAttack,
} from '../engine/domains/combat-runtime.mjs'
import {
  cardHasRule,
  getCardEquipAbility,
} from '../card-rules.mjs'
import { landHasRule } from '../engine/card-definition.mjs'
import { deriveCardCharacteristics } from '../rules-engine.mjs'
import { restoreControlLinkedPermanents } from '../rules-state.mjs'
import { getCounterAmount } from '../rules-state/rules-counters.mjs'
import {
  findBattlefieldCard,
  findUnderblockedMenace,
  findUnderblockedSubtypeRequirement,
  getAttackers,
  getBlockers,
  getCharacteristics,
  getGoadingSeatIds,
  getPower,
  hasKeyword,
  isCreatureWithEffects,
  magneticWebAttackerIds,
} from './shared.mjs'
import { mayChooseNotToUntap } from './untap-and-cleanup.mjs'
import { attackAloneError, declareAttacker, directedAttackError } from './declare-attackers.mjs'
import { blockingRequirementError, couldDeclareBlock, wouldBlockAlone } from './declare-blockers.mjs'

export function finalizeUntapStep(seats, turnState, keepTappedCardIds) {
  const pendingIds = new Set(turnState.optionalUntapCardIds ?? [])
  if (!Array.isArray(keepTappedCardIds)
    || keepTappedCardIds.some((cardId) => typeof cardId !== 'string'
      || !pendingIds.has(cardId))) {
    return { ok: false, error: 'Choose only eligible permanents to keep tapped during this untap step.' }
  }
  const activeSeat = seats.find((seat) => seat.id === turnState.activeSeatId)
  const keptTapped = new Set(keepTappedCardIds)
  const newlyUntapped = (turnState.optionalUntapCardIds ?? []).flatMap((id) => {
    const card = activeSeat?.battlefieldCards?.find((permanent) => permanent.id === id)
    return card && !keptTapped.has(id) && card.rotation === 0 ? [card] : []
  })
  for (const restriction of turnState.untapRestrictions ?? []) {
    if (restriction.type === 'creature'
      && (Number.isSafeInteger(restriction.powerAtMost)
        || Number.isSafeInteger(restriction.powerAtLeast))) {
      const affected = newlyUntapped.filter((card) => {
        const characteristics = deriveCardCharacteristics(
          card,
          turnState.continuousEffects ?? [],
          seats,
          turnState,
        )
        return /\bCreature\b/i.test(characteristics.typeLine.split(/\s+[—-]/, 1)[0])
          && Number.isSafeInteger(characteristics.power)
          && (restriction.powerAtMost === undefined
            || characteristics.power <= restriction.powerAtMost)
          && (restriction.powerAtLeast === undefined
            || characteristics.power >= restriction.powerAtLeast)
      })
      if (affected.length > 0) {
        return {
          ok: false,
          error: restriction.powerAtMost !== undefined
            ? `Creatures with power ${restriction.powerAtMost} or less don't untap during their controllers' untap steps.`
            : `Creatures with power ${restriction.powerAtLeast} or greater don't untap during their controllers' untap steps.`,
        }
      }
      continue
    }
    if (restriction.type === 'artifact' && Number.isSafeInteger(restriction.maximum)) {
      const affected = newlyUntapped.filter((card) =>
        /\bArtifact\b/i.test(deriveCardCharacteristics(
          card,
          turnState.continuousEffects ?? [],
          seats,
          turnState,
        ).typeLine.split(/\s+[—-]/, 1)[0]))
      if (affected.length > restriction.maximum) {
        return { ok: false, error: `You may untap no more than ${restriction.maximum} artifact${restriction.maximum === 1 ? '' : 's'} this step.` }
      }
      continue
    }
    if (restriction.type === 'nonbasicLand'
      && Number.isSafeInteger(restriction.maximum)) {
      const affected = newlyUntapped.filter((card) => {
        const typeLine = deriveCardCharacteristics(
          card,
          turnState.continuousEffects ?? [],
          seats,
          turnState,
        ).typeLine.split(/\s+[—-]/, 1)[0]
        return /\bLand\b/i.test(typeLine) && !/\bBasic\b/i.test(typeLine)
      })
      if (affected.length > restriction.maximum) {
        return {
          ok: false,
          error: `You may untap no more than ${restriction.maximum} nonbasic land${restriction.maximum === 1 ? '' : 's'} this step.`,
        }
      }
      continue
    }
    if (Number.isSafeInteger(restriction.maximum)) {
      const affected = newlyUntapped.filter((card) => {
        if (restriction.type !== 'land' && restriction.type !== 'creature') return true
        const typeLine = deriveCardCharacteristics(
          card,
          turnState.continuousEffects ?? [],
          seats,
          turnState,
        ).typeLine.split(/\s+[—-]/, 1)[0]
        return restriction.type === 'land'
          ? /\bLand\b/i.test(typeLine)
          : /\bCreature\b/i.test(typeLine)
      })
      if (affected.length > restriction.maximum) {
        return { ok: false, error: `You may untap no more than ${restriction.maximum} ${restriction.type === 'land' ? 'land' : 'permanent'}${restriction.maximum === 1 ? '' : 's'} this step.` }
      }
    }
    if (restriction.chosenType === true && newlyUntapped.length > 0) {
      const hasOneSharedType = ['Artifact', 'Creature', 'Land'].some((type) =>
        newlyUntapped.every((card) => deriveCardCharacteristics(
          card,
          turnState.continuousEffects ?? [],
          seats,
          turnState,
        ).typeLine.split(/\s+[—-]/, 1)[0]
          .split(/\s+/).includes(type)))
      if (!hasOneSharedType) {
        return { ok: false, error: 'Storage Matrix allows untapping permanents of only one chosen type this step.' }
      }
    }
  }
  for (const cardId of new Set(keepTappedCardIds)) {
    const card = activeSeat?.battlefieldCards?.find((permanent) => permanent.id === cardId)
    if (!card || !mayChooseNotToUntap(card) && (turnState.untapRestrictions ?? []).length === 0) {
      return { ok: false, error: 'A selected permanent is no longer eligible to remain tapped.' }
    }
    card.rotation = 90
  }
  turnState.pendingUntapEvents = (turnState.pendingUntapEvents ?? [])
    .filter((event) => !keptTapped.has(event.cardId))
  for (const cardId of pendingIds) {
    restoreControlLinkedPermanents(seats, cardId, false, { turnState, events: turnState.pendingUntapEvents })
  }
  return null
}

export function validateDeclareAttackersStep(seats, turnState) {
  return withDerivationCache(seats, turnState, () => validateDeclareAttackersStepUncached(seats, turnState))
}

function validateDeclareAttackersStepUncached(seats, turnState) {
  const activeSeat = seats.find((seat) => seat.id === turnState.activeSeatId)
  const attackerIds = new Set(getAttackers(turnState).map((attack) => attack.cardId))
  // CW2: "can't attack alone" / "can only attack alone" (506.5).
  const alone = attackAloneError(seats, turnState)
  if (alone) return alone
  const directed = directedAttackError(seats, turnState)
  if (directed) return directed
  const a9AttackerFinal = attackerFinalizationError(seats, turnState, declareAttacker)
  if (a9AttackerFinal) return a9AttackerFinal
  const magneticWebAttackRequirementActive = magneticWebAttackerIds(seats, turnState).length > 0
  for (const card of activeSeat?.battlefieldCards ?? []) {
    const goaders = getGoadingSeatIds(card, seats, turnState)
    const requiredByEquipment = (activeSeat?.battlefieldCards ?? []).some((permanent) =>
      permanent.attachedToCardId === card.id
      && getCardEquipAbility(permanent)?.attached.attacksEachCombat === true)
    const requiredByEffect = card.mustAttackThisTurnTurnNumber === turnState.turnNumber
      || card.mustAttackTurnNumber === turnState.turnNumber
      || card.mustAttackCombat === true
      || (activeSeat && hasPlayerEffect(turnState, 'creaturesMustAttackThisTurn', activeSeat.id))
      || (activeExtraCombatSpec(turnState)?.mustAttackCardIds ?? []).includes(card.id)
      || (activeSeat && isOracleEnVecMustAttack(turnState, activeSeat.id, card))
    const requiredByStaticAbility = getCharacteristics(card, seats, turnState).mustAttack === true
    const requiredByMagneticWeb = magneticWebAttackRequirementActive
      && getCounterAmount(card, 'magnet') > 0
    if ((goaders.length === 0 && !requiredByEquipment && !requiredByEffect && !requiredByStaticAbility
      && !requiredByMagneticWeb) || attackerIds.has(card.id)
      || !isCreatureWithEffects(card, seats, turnState)
      || (card.rotation ?? 0) !== 0
      || hasKeyword(card, 'Defender', seats, turnState)
      // CW2: attacking would break its "alone" restriction (506.5).
      || attackerIds.size === 0 && hasKeyword(card, CANT_ATTACK_ALONE, seats, turnState)
      || attackerIds.size > 0 && hasKeyword(card, CAN_ONLY_ATTACK_ALONE, seats, turnState)
      // SC6: no defending player it could attack.
      || !someDefenderAllowsAttack(seats, turnState, getCharacteristics(card, seats, turnState), turnState.activeSeatId)
      // MY4: a cost to attack is never required to be paid (508.1d).
      || creatureCombatPayment(seats, turnState, getCharacteristics(card, seats, turnState), 'attack') > 0
      || getPower(card, seats, turnState) === null
      || card.enteredTurnNumber === turnState.turnNumber
        && !hasKeyword(card, 'Haste', seats, turnState)
      || (activeSeat?.battlefieldCards ?? []).some((permanent) =>
        landHasRule(getLandRulesDefinition(permanent), 'prohibitsControllerCreaturesAttacking'))
      || seats.some((seat) => (seat.battlefieldCards ?? []).some((permanent) =>
        landHasRule(getLandRulesDefinition(permanent), 'preventsAttackIfAttackedLastTurn')))
        && card.hallsMistAttackedLastTurn === true
        && card.hallsMistAttackedControllerSeatId === activeSeat?.id) continue
    const eligibleDefenders = seats.filter((seat) =>
      seat.id !== activeSeat?.id && seat.resumeToken && !seat.isEliminated)
    // RV42: "if able" (508.1d): no requirement when no attack it could be declared for is legal (an Aura that stops it,
    // "creatures can't attack this turn", "no more than N creatures can attack you").
    if (eligibleDefenders.length > 0
      && canProbeAttackAnyOpponent(seats, turnState, activeSeat.id, card.id, declareAttacker)) {
      const isThisTurnOnly = (card.mustAttackTurnNumber === turnState.turnNumber
        || card.mustAttackThisTurnTurnNumber === turnState.turnNumber)
        && goaders.length === 0
        && !requiredByEquipment
        && !requiredByStaticAbility
        && !requiredByMagneticWeb
        && card.mustAttackCombat !== true
        && !(activeSeat && hasPlayerEffect(turnState, 'creaturesMustAttackThisTurn', activeSeat.id))
        && !(activeExtraCombatSpec(turnState)?.mustAttackCardIds ?? []).includes(card.id)
        && !(activeSeat && isOracleEnVecMustAttack(turnState, activeSeat.id, card))
      return { ok: false, error: `${card.name} must attack ${isThisTurnOnly ? 'this turn' : 'this combat'} if able.` }
    }
  }
  // Encore (702.141a): a token that "attacks that opponent this turn if able"
  // attacks that player, not another player or a permanent, while it can (508.1d).
  for (const attack of getAttackers(turnState)) {
    const card = (activeSeat?.battlefieldCards ?? []).find((permanent) => permanent.id === attack.cardId)
    if (!card || card.mustAttackThisTurnTurnNumber !== turnState.turnNumber || !Number.isSafeInteger(card.mustAttackSeatId)) continue
    const required = seats.find((seat) => seat.id === card.mustAttackSeatId && seat.resumeToken && !seat.isEliminated)
    if (!required || (attack.defenderSeatId === required.id && !attack.defenderCardId)) continue
    if (getGoadingSeatIds(card, seats, turnState).length > 0) continue
    if (!defenderAllowsAttack(seats, turnState, getCharacteristics(card, seats, turnState), required.id)) continue
    return { ok: false, error: `${card.name} must attack ${required.name ?? 'that opponent'} this turn if able.` }
  }
  return null
}

export function validateDeclareBlockersStep(seats, turnState) {
  return withDerivationCache(seats, turnState, () => validateDeclareBlockersStepUncached(seats, turnState))
}

function validateDeclareBlockersStepUncached(seats, turnState) {
  // CW1, CW2: the "alone", "must be blocked" and Lure checks (also run
  // before blockers are finalized with triggers; passPriority).
  const requirementError = blockingRequirementError(seats, turnState)
  if (requirementError) return requirementError
  for (const attackerCardId of magneticWebAttackerIds(seats, turnState)) {
    const attack = getAttackers(turnState).find((entry) => entry.cardId === attackerCardId)
    const attacker = findBattlefieldCard(seats, attackerCardId)
    const defendingSeat = attack
      ? seats.find((seat) => seat.id === attack.defenderSeatId)
      : null
    if (!attack || !attacker || !defendingSeat) continue
    for (const blocker of defendingSeat.battlefieldCards ?? []) {
      if (getCounterAmount(blocker, 'magnet') <= 0) continue
      const assignments = getBlockers(turnState)
        .filter((entry) => entry.cardId === blocker.id)
      const maximumBlocks = maximumBlockCount(getCharacteristics(blocker, seats, turnState))
      if (assignments.length >= maximumBlocks
        || assignments.some((entry) => entry.attackerId === attackerCardId)
        || wouldBlockAlone(seats, turnState, blocker.id)
        || !couldDeclareBlock(seats, turnState, defendingSeat.id, blocker.id, attacker.card.id)) continue
      return {
        ok: false,
        error: `${blocker.name} must block ${attacker.card.name} if able.`,
        blockerCorrectionSeatId: defendingSeat.id,
      }
    }
  }
  for (const attack of getAttackers(turnState)) {
    const attacker = findBattlefieldCard(seats, attack.cardId)
    const defendingSeat = seats.find((seat) => seat.id === attack.defenderSeatId)
    if (!attacker || !defendingSeat) continue
    const mask = (attacker.seat.battlefieldCards ?? []).find((equipment) =>
      equipment.attachedToCardId === attacker.card.id
        && cardHasRule(equipment, 'mustBeBlockedByAllCreaturesAble') === true)
    if (!mask) continue
    for (const blocker of defendingSeat.battlefieldCards ?? []) {
      const assignedCount = getBlockers(turnState).filter((entry) => entry.cardId === blocker.id).length
      const maximumBlocks = maximumBlockCount(getCharacteristics(blocker, seats, turnState))
      if (assignedCount >= maximumBlocks
        || wouldBlockAlone(seats, turnState, blocker.id)
        || !couldDeclareBlock(seats, turnState, defendingSeat.id, blocker.id, attacker.card.id)) continue
      if (!getBlockers(turnState).some((entry) =>
        entry.cardId === blocker.id && entry.attackerId === attacker.card.id)) {
        return { ok: false, error: `${blocker.name} must block ${attacker.card.name} if able.`, blockerCorrectionSeatId: defendingSeat.id }
      }
    }
  }
  // "Target creature blocks this turn if able" (509.1c): a creature under
  // the requirement that is not blocking must not be able to block any attacker.
  // KE2: and "<creature> blocks each combat if able" (a granted keyword or static).
  for (const seat of seats.filter((candidate) => !candidate.isEliminated)) {
    for (const blocker of seat.battlefieldCards ?? []) {
      const brutalEffect = getBrutalHordechiefCombatEffect(turnState)
      if (blocker.mustBlockTurnNumber !== turnState.turnNumber
        && blocker.mustBlockCombat !== true
        && !(brutalEffect && seat.id !== brutalEffect.controllerSeatId && isCreatureWithEffects(blocker, seats, turnState))
        && !(turnState.mustBlockAllCreaturesTurnNumber === turnState.turnNumber && isCreatureWithEffects(blocker, seats, turnState))
        && !(isCreatureWithEffects(blocker, seats, turnState) && hasKeyword(blocker, BLOCKS_EACH_COMBAT_IF_ABLE, seats, turnState))
        || getBlockers(turnState).some((entry) => entry.cardId === blocker.id)) continue
      const ableTo = !wouldBlockAlone(seats, turnState, blocker.id) && getAttackers(turnState).some((attack) => {
        const attacker = findBattlefieldCard(seats, attack.cardId)
        return attacker && attack.defenderSeatId === seat.id
          && couldDeclareBlock(seats, turnState, seat.id, blocker.id, attacker.card.id)
      })
      if (ableTo) {
        return { ok: false, error: `${blocker.name} must block this turn if able.`, blockerCorrectionSeatId: seat.id }
      }
    }
  }
  for (const requirement of currentBlockRequirements(seats, turnState)) {
    if (getBlockers(turnState).some((blocker) =>
      blocker.cardId === requirement.blockerCardId
      && blocker.attackerId === requirement.attackerCardId)) continue
    if (getBlockers(turnState).some((blocker) =>
      blocker.cardId === requirement.blockerCardId)) continue
    const blocker = findBattlefieldCard(seats, requirement.blockerCardId)
    const attacker = findBattlefieldCard(seats, requirement.attackerCardId)
    // Only while the attacker attacks the blocker's controller, and only
    // when nothing forbids the block (restrictions win, 509.1c).
    if (blocker && attacker && blocker.seat.id === requirement.defendingSeatId
      && !wouldBlockAlone(seats, turnState, blocker.card.id)
      && couldDeclareBlock(seats, turnState, blocker.seat.id, blocker.card.id, attacker.card.id)) {
      return { ok: false, error: `${blocker.card.name} must block ${attacker.card.name} if able.`, blockerCorrectionSeatId: blocker.seat.id }
    }
  }
  const underblockedAttack = findUnderblockedMenace(seats, turnState)
  if (underblockedAttack) {
    return {
      ok: false,
      error: underblockedAttack.requiredBlockers > 2
        ? `That attacker must be blocked by ${underblockedAttack.requiredBlockers} or more creatures.`
        : 'A creature with menace must be blocked by two or more creatures.',
      blockerCorrectionSeatId: underblockedAttack.defenderSeatId,
    }
  }
  const underblockedSubtypeAttack = findUnderblockedSubtypeRequirement(seats, turnState)
  if (underblockedSubtypeAttack) {
    return {
      ok: false,
      error: 'A creature must be blocked by a creature with the required subtype if able.',
      blockerCorrectionSeatId: underblockedSubtypeAttack.defenderSeatId,
    }
  }
  return null
}
