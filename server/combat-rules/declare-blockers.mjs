import { randomInt } from '../engine/random.mjs'
import {
  isCamouflageActiveThisTurn,
  markCamouflageDefenderSubmitted,
} from '../engine/domains/zone-statics-and-locks.mjs'
import { getWhipgrassClericTax } from '../engine/domains/zone-and-target-rules.mjs'
import { recordBlockedPairThisTurn } from '../engine/domains/choices-and-players.mjs'
import {
  hasLostAllAbilities,
  isCreature,
  maximumBlockCount,
  withDerivationCache,
} from '../rules-characteristics.mjs'
import {
  blockDeclarationRestrictionError,
  blockerFinalizationError,
  currentBlockRequirements,
  extraBlockTaxAmount,
} from '../engine/combat-restrictions.mjs'
import { enchantedAttackerBlockTax } from '../engine/player-and-venture-rules.mjs'
import { matchesObject } from '../engine/filters.mjs'
import { getOkkBlockError } from '../engine/domains/combat-and-damage-shields.mjs'
import { getFilteredBlockPayment } from '../engine/domains/combat-statics.mjs'
import {
  blockerChooserOverrideSeatId,
  canPayLifeWithReplacement,
  computeBlockLifeTaxForNewAssignment,
  payLifeWithReplacement,
  recordAttackerBlockerThisCombat,
} from '../engine/domains/combat-runtime.mjs'
import { cardHasRule } from '../card-rules.mjs'
import { canBlockAttacker, getBlockerLegalityError } from './legality.mjs'
import {
  ALL_ABLE_MUST_BLOCK,
  CANT_BLOCK_ALONE,
  MUST_BE_BLOCKED_BY_TWO,
  MUST_BE_BLOCKED_IF_ABLE,
  allAbleMustBlockError,
  aloneRestrictionError,
  creatureCombatPayment,
} from './restrictions-and-costs.mjs'
import { markSeatLostLifeThisTurn } from '../rules-engine.mjs'
import { getManaPayment, spendManaPayment } from '../rules-mana.mjs'
import {
  findBattlefieldCard,
  getAttackers,
  getBlockers,
  getCharacteristics,
  getMenaceAttackerIds,
  hasKeyword,
  isCreatureWithEffects,
  updateBlockerCorrectionState,
} from './shared.mjs'

export function blockingRequirementError(seats, turnState) {
  const aloneBlock = aloneRestrictionError('block', getBlockers(turnState).map((entry) => entry.cardId), (cardId, keyword) => {
    const found = findBattlefieldCard(seats, cardId)
    return Boolean(found) && hasKeyword(found.card, keyword, seats, turnState)
  })
  if (aloneBlock) {
    const found = findBattlefieldCard(seats, aloneBlock.cardId)
    return { ok: false, error: `${found?.card.name ?? 'That creature'} ${aloneBlock.error}`, blockerCorrectionSeatId: found?.seat.id }
  }
  const declaredBlockers = getBlockers(turnState)
    .map((b) => {
      const f = findBattlefieldCard(seats, b.cardId)
      return f ? { ...f, chars: getCharacteristics(f.card, seats, turnState) } : null
    })
    .filter(Boolean)
  const okkBlockErr = getOkkBlockError(seats, turnState, declaredBlockers, cardHasRule, hasLostAllAbilities, getCharacteristics)
  if (okkBlockErr) {
    return { ok: false, error: okkBlockErr, blockerCorrectionSeatId: declaredBlockers[0]?.seat.id }
  }
  for (const attack of getAttackers(turnState)) {
    const attacker = findBattlefieldCard(seats, attack.cardId)
    const defendingSeat = seats.find((seat) => seat.id === attack.defenderSeatId)
    const attackerChars = attacker ? getCharacteristics(attacker.card, seats, turnState) : null
    const mustBeBlockedByTwo = Boolean(attacker && (hasKeyword(attacker.card, MUST_BE_BLOCKED_BY_TWO, seats, turnState)
      || attackerChars?.mustBeBlockedByTwoByExternalEffect === true))
    const mustBeBlocked = Boolean(attacker
      && (attacker.card.mustBeBlockedThisTurnTurnNumber === turnState.turnNumber
        || attackerChars?.mustBeBlockedWhileAttacking === true
        || attackerChars?.mustBeBlockedIfAbleByExternalEffect === true
        || hasKeyword(attacker.card, MUST_BE_BLOCKED_IF_ABLE, seats, turnState)
        || mustBeBlockedByTwo))
    const requiredBlockers = mustBeBlockedByTwo ? 2 : mustBeBlocked ? 1 : 0
    const currentBlockerIds = new Set(getBlockers(turnState)
      .filter((blocker) => blocker.attackerId === attack.cardId)
      .map((blocker) => blocker.cardId))
    if (!attacker || !defendingSeat || requiredBlockers === 0 || currentBlockerIds.size >= requiredBlockers) {
      continue
    }
    const canBeBlocked = (defendingSeat.battlefieldCards ?? []).some((blocker) => {
      if (currentBlockerIds.has(blocker.id)) return false
      const assignments = getBlockers(turnState).filter((assignment) => assignment.cardId === blocker.id)
      const maximumBlocks = maximumBlockCount(getCharacteristics(blocker, seats, turnState))
      if (wouldBlockAlone(seats, turnState, blocker.id)) return false
      if (assignments.length < maximumBlocks) {
        return couldDeclareBlock(seats, turnState, defendingSeat.id, blocker.id, attack.cardId)
      }
      return assignments.some((assignment) => !blockObeysRequirement(seats, turnState, blocker, assignment.attackerId))
        && couldDeclareBlock(seats, turnState, defendingSeat.id, blocker.id, attack.cardId, { setAsideOwnBlocks: true })
    })
    if (canBeBlocked) {
      return {
        ok: false,
        error: mustBeBlockedByTwo
          ? `${attacker.card.name} must be blocked by two or more creatures if able.`
          : `${attacker.card.name} must be blocked this turn if able.`,
        blockerCorrectionSeatId: defendingSeat.id,
      }
    }
  }
  const lureError = allAbleMustBlockError(seats, getAttackers(turnState), getBlockers(turnState), {
    findCard: (cardId) => findBattlefieldCard(seats, cardId),
    lure: (card) => hasKeyword(card, ALL_ABLE_MUST_BLOCK, seats, turnState),
    canBlock: (seatId, blockerId, attackerId) => !wouldBlockAlone(seats, turnState, blockerId)
      && couldDeclareBlock(seats, turnState, seatId, blockerId, attackerId, { setAsideOwnBlocks: true }),
    maximumBlocks: (card) => maximumBlockCount(getCharacteristics(card, seats, turnState)),
    alsoSatisfies: (blocker, attackerId) => {
      if (currentBlockRequirements(seats, turnState).some((requirement) =>
        requirement.blockerCardId === blocker.id && requirement.attackerCardId === attackerId)) return true
      const attacked = findBattlefieldCard(seats, attackerId)
      const blockerCount = getBlockers(turnState).filter((entry) => entry.attackerId === attackerId).length
      return Boolean(attacked) && (
        (hasKeyword(attacked.card, MUST_BE_BLOCKED_BY_TWO, seats, turnState) && blockerCount <= 2)
        || ((attacked.card.mustBeBlockedThisTurnTurnNumber === turnState.turnNumber
          || hasKeyword(attacked.card, MUST_BE_BLOCKED_IF_ABLE, seats, turnState)) && blockerCount === 1))
    },
  })
  if (lureError) {
    return {
      ok: false,
      error: `${lureError.blocker.name} must block ${lureError.attacker?.card.name ?? 'that attacker'} if able.`,
      blockerCorrectionSeatId: lureError.seatId,
    }
  }
  const a9BlockFinalError = blockerFinalizationError(seats, turnState, {
    findCard: (cardId) => findBattlefieldCard(seats, cardId),
    canBlock: (seatId, blockerId, attackerId) => !wouldBlockAlone(seats, turnState, blockerId)
      && couldDeclareBlock(seats, turnState, seatId, blockerId, attackerId, { setAsideOwnBlocks: true }),
    alsoSatisfies: (blocker, attackerId) => blockObeysRequirement(seats, turnState, blocker, attackerId),
  })
  if (a9BlockFinalError) return a9BlockFinalError
  return null
}

export function wouldBlockAlone(seats, turnState, blockerId) {
  const blocker = findBattlefieldCard(seats, blockerId)
  if (!blocker) return false
  if (hasKeyword(blocker.card, CANT_BLOCK_ALONE, seats, turnState)
    && !getBlockers(turnState).some((entry) => entry.cardId !== blockerId)) return true
  const needed = Math.max(0, ...(getCharacteristics(blocker.card, seats, turnState).combatRestrictions ?? [])
    .filter((restriction) => restriction.kind === 'blockRequiresOtherBlockers').map((restriction) => restriction.min))
  if (needed === 0) return false
  const others = (blocker.seat.battlefieldCards ?? []).filter((card) => card.id !== blockerId
    && (getBlockers(turnState).some((entry) => entry.cardId === card.id)
      || isCreatureWithEffects(card, seats, turnState) && getAttackers(turnState).some((attack) =>
        couldDeclareBlock(seats, turnState, blocker.seat.id, card.id, attack.cardId))))
  return others.length < needed
}

function blockObeysRequirement(seats, turnState, blocker, attackerId) {
  const attacker = findBattlefieldCard(seats, attackerId)
  if (!attacker) return false
  return attacker.card.mustBeBlockedThisTurnTurnNumber === turnState.turnNumber
    || getCharacteristics(attacker.card, seats, turnState).mustBeBlockedWhileAttacking === true
    || hasKeyword(attacker.card, MUST_BE_BLOCKED_IF_ABLE, seats, turnState)
    || hasKeyword(attacker.card, ALL_ABLE_MUST_BLOCK, seats, turnState)
    || currentBlockRequirements(seats, turnState).some((requirement) =>
      requirement.blockerCardId === blocker.id && requirement.attackerCardId === attackerId)
}

export function couldDeclareBlock(seats, turnState, seatId, blockerId, attackerId, { setAsideOwnBlocks = false } = {}) {
  const probe = {
    ...turnState,
    rulesEnabled: true,
    step: 'declareBlockers',
    provokeBlockRequirements: [],
    blockerCorrectionRequired: false,
    blockersFinalized: false,
    blockers: getBlockers(turnState)
      .filter((entry) => !setAsideOwnBlocks || entry.cardId !== blockerId)
      .map((entry) => ({ ...entry })),
    attackers: getAttackers(turnState).map((entry) => ({
      ...entry,
      ...(Array.isArray(entry.blockerOrder) ? { blockerOrder: [...entry.blockerOrder] } : {}),
    })),
    menaceAttackerIds: Array.isArray(turnState.menaceAttackerIds) ? [...turnState.menaceAttackerIds] : undefined,
  }
  const actorSeatId = blockerChooserOverrideSeatId(seats, probe) ?? seatId
  return declareBlocker(seats, probe, actorSeatId, blockerId, attackerId, { probe: true }).ok === true
}

export function assignCamouflagePiles(seats, turnState, defendingSeatId, piles) {
  if (!turnState?.rulesEnabled || turnState.step !== 'declareBlockers') {
    return { ok: false, error: 'Camouflage pile assignment happens during the declare blockers step.' }
  }
  if (turnState.blockersFinalized === true) {
    return { ok: false, error: 'Blockers have already been finalized for this step.' }
  }
  if (!isCamouflageActiveThisTurn(turnState)) {
    return { ok: false, error: 'Camouflage is not active for this declare blockers step.' }
  }
  if (Array.isArray(turnState.camouflageSubmittedDefenderSeatIds)
    && turnState.camouflageSubmittedDefenderSeatIds.includes(defendingSeatId)) {
    return { ok: false, error: 'You have already assigned Camouflage blocker piles for this combat.' }
  }
  const defendingSeat = seats.find((s) => s.id === defendingSeatId && !s.isEliminated)
  if (!defendingSeat) return { ok: false, error: 'Defending player not found.' }
  const seatAttackers = getAttackers(turnState).filter((a) => a.defenderSeatId === defendingSeatId)
  if (seatAttackers.length === 0) {
    return { ok: false, error: 'No creatures are attacking you.' }
  }
  if (!Array.isArray(piles) || piles.length !== seatAttackers.length) {
    return { ok: false, error: `Divide creatures into exactly ${seatAttackers.length} pile(s).` }
  }
  const usage = new Map()
  for (const pile of piles) {
    if (!Array.isArray(pile)) return { ok: false, error: 'Each pile must be an array of creature card IDs.' }
    const seenInPile = new Set()
    for (const blockerId of pile) {
      if (seenInPile.has(blockerId)) return { ok: false, error: 'A creature cannot be placed in the same pile twice.' }
      seenInPile.add(blockerId)
      const found = findBattlefieldCard(seats, blockerId)
      if (!found || found.seat.id !== defendingSeatId) {
        return { ok: false, error: 'Only creatures you control may be placed in Camouflage piles.' }
      }
      const ch = getCharacteristics(found.card, seats, turnState)
      if (!isCreature(found.card, ch)) return { ok: false, error: 'Only creatures may be placed in Camouflage piles.' }
      const maxPiles = ch.canBlockAnyNumber === true ? 999 : 1 + (Number.isSafeInteger(ch.additionalBlockCount) ? ch.additionalBlockCount : 0)
      const count = (usage.get(blockerId) ?? 0) + 1
      if (count > maxPiles) {
        return { ok: false, error: `${found.card.name} cannot be put into more than ${maxPiles} pile(s).` }
      }
      usage.set(blockerId, count)
    }
  }
  const shuffled = [...seatAttackers]
  for (let i = shuffled.length - 1; i > 0; i -= 1) {
    const j = randomInt(i + 1)
    ;[shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]]
  }
  const assigned = []
  turnState.blockers = Array.isArray(turnState.blockers) ? turnState.blockers : []
  for (let i = 0; i < piles.length; i += 1) {
    const attack = shuffled[i]
    const attackerEntry = findBattlefieldCard(seats, attack.cardId)
    if (!attackerEntry) continue
    for (const blockerId of piles[i]) {
      const blockerEntry = findBattlefieldCard(seats, blockerId)
      if (!blockerEntry) continue
      if (canBlockAttacker(seats, turnState, blockerEntry.card, attackerEntry.card, defendingSeat)) {
        const entry = { cardId: blockerId, attackerId: attack.cardId, seatId: defendingSeatId }
        turnState.blockers.push(entry)
        assigned.push(entry)
      }
    }
  }
  markCamouflageDefenderSubmitted(turnState, defendingSeatId)
  return { ok: true, assigned, order: shuffled.map((a) => a.cardId) }
}

export function declareBlocker(seats, turnState, actorSeatId, blockerId, attackerId, { probe = false, tapCreatureCardId } = {}) {
  const check = withDerivationCache(seats, turnState, () =>
    validateDeclareBlockerReadOnly(seats, turnState, actorSeatId, blockerId, attackerId, { probe, tapCreatureCardId }))
  if (!check.ok) return check
  const { blocker, attack, blockers, blockPayment, blockLifeTax, blockTapHelper } = check
  if (blockPayment) spendManaPayment(blocker.seat, blockPayment)
  const blockLifeEvents = []
  if (blockLifeTax > 0) {
    payLifeWithReplacement(seats, turnState, blocker.seat, blockLifeTax, blockLifeEvents, markSeatLostLifeThisTurn)
  }
  if (blockTapHelper) {
    blockTapHelper.card.rotation = 90
  }
  if (!Array.isArray(turnState.menaceAttackerIds)) {
    turnState.menaceAttackerIds = getMenaceAttackerIds(seats, turnState)
  }
  turnState.blockers = blockers
  blockers.push({ cardId: blockerId, attackerId })
  recordBlockedPairThisTurn(turnState, blockerId, attackerId)
  recordAttackerBlockerThisCombat(turnState, attackerId, blockerId)
  attack.blockerOrder ??= []
  attack.blockerOrder.push(blockerId)
  if (turnState.blockerCorrectionRequired) updateBlockerCorrectionState(seats, turnState)
  return { ok: true, ...(blockLifeEvents.length > 0 ? { events: blockLifeEvents } : {}) }
}

function validateDeclareBlockerReadOnly(seats, turnState, actorSeatId, blockerId, attackerId, { probe = false, tapCreatureCardId } = {}) {
  if (!turnState.rulesEnabled || turnState.step !== 'declareBlockers') {
    return { ok: false, error: 'Blockers can only be declared during the declare blockers step.' }
  }
  if (turnState.blockersFinalized) return { ok: false, error: 'Blockers have already been finalized for this step.' }
  if (!probe && isCamouflageActiveThisTurn(turnState)) {
    return { ok: false, error: 'Camouflage replaces declaring blockers this turn with random pile assignment.' }
  }
  const blocker = findBattlefieldCard(seats, blockerId)
  const attacker = findBattlefieldCard(seats, attackerId)
  const attack = getAttackers(turnState).find((entry) => entry.cardId === attackerId)
  const blockerChooserOverride = blockerChooserOverrideSeatId(seats, turnState)
  const defendingSeatIdForBlock = blockerChooserOverride === actorSeatId ? blocker?.seat.id : actorSeatId
  if (!blocker || blocker.seat.id !== defendingSeatIdForBlock || blocker.seat.isEliminated || !isCreatureWithEffects(blocker.card, seats, turnState)) {
    return { ok: false, error: 'Choose a creature on your battlefield to block.' }
  }
  if (!attacker || !attack || attack.defenderSeatId !== defendingSeatIdForBlock || blocker.seat.isEliminated) {
    return { ok: false, error: 'That attacker is not attacking you.' }
  }
  const defendingSeat = seats.find((seat) => seat.id === defendingSeatIdForBlock)

  const requiredAttackerIds = currentBlockRequirements(seats, turnState)
    .filter((requirement) => requirement.blockerCardId === blockerId)
    .map((requirement) => requirement.attackerCardId)
  if (requiredAttackerIds.length && !requiredAttackerIds.includes(attackerId)
    && !getBlockers(turnState).some((entry) => entry.cardId === blockerId && requiredAttackerIds.includes(entry.attackerId))
    && requiredAttackerIds.some((requiredId) => couldDeclareBlock(seats, turnState, defendingSeatIdForBlock, blockerId, requiredId))) {
    return { ok: false, error: 'This creature must block the attacker that provoked it if able.' }
  }

  const legalityError = getBlockerLegalityError(seats, turnState, blocker, attacker, defendingSeat)
  if (legalityError) return { ok: false, error: legalityError }

  let blockTapHelper = null
  if (cardHasRule(blocker.card, 'combatCostTapUntappedCreature', seats, turnState) === true
    && !hasLostAllAbilities(blocker.card, seats, turnState)) {
    if (probe) return { ok: false, error: 'Blocking with this creature has a cost.' }
    const declaredBlockers = new Set([...getBlockers(turnState).map((b) => b.cardId), blockerId])
    const helperFound = typeof tapCreatureCardId === 'string' && !declaredBlockers.has(tapCreatureCardId)
      ? findBattlefieldCard(seats, tapCreatureCardId) : null
    if (!helperFound || helperFound.seat.id !== blocker.seat.id || (helperFound.card.rotation ?? 0) !== 0
      || !isCreatureWithEffects(helperFound.card, seats, turnState)) {
      return { ok: false, error: 'Tap an untapped creature you control not declared as a blocker to block with this creature.' }
    }
    blockTapHelper = helperFound
  }

  const blockerCharacteristics = getCharacteristics(blocker.card, seats, turnState)
  const attackerCharacteristics = getCharacteristics(attacker.card, seats, turnState)
  const blockers = getBlockers(turnState)
  const a9BlockError = blockDeclarationRestrictionError(
    seats, turnState, defendingSeatIdForBlock, blocker, attacker, blockerCharacteristics, attackerCharacteristics, blockers,
  )
  if (a9BlockError) return { ok: false, error: a9BlockError }
  const blockerAssignments = blockers.filter((entry) => entry.cardId === blockerId)
  const maximumBlocks = maximumBlockCount(blockerCharacteristics)
  if (attackerCharacteristics.cantBeBlockedByMoreThanOne === true
    && blockers.some((entry) => entry.attackerId === attackerId)) {
    return { ok: false, error: 'That attacker cannot be blocked by more than one creature.' }
  }
  if (blockerAssignments.some((entry) => entry.attackerId === attackerId)
    || blockerAssignments.length >= maximumBlocks) {
    return { ok: false, error: 'That creature cannot be assigned to block another attacker.' }
  }

  const whipgrassBlockTax = blockerAssignments.length === 0
    ? getWhipgrassClericTax(seats, turnState, blocker.card, (c) => getCharacteristics(c, seats, turnState))
    : 0
  const blockCost = (blockerAssignments.length === 0
    ? creatureCombatPayment(seats, turnState, blockerCharacteristics, 'block') + extraBlockTaxAmount(seats, turnState, defendingSeatIdForBlock) : 0)
    + getFilteredBlockPayment(seats, turnState, blockerCharacteristics, attacker.card, attacker.seat, matchesObject)
    + enchantedAttackerBlockTax(seats, turnState, attackerId)
    + whipgrassBlockTax
  const blockPayment = blockCost > 0 ? getManaPayment(blocker.seat, { generic: blockCost }, null, false, false, seats) : null
  if (blockCost > 0 && probe) return { ok: false, error: 'Blocking with this creature has a cost.' }
  if (blockCost > 0 && !blockPayment) {
    return { ok: false, error: `Pay {${blockCost}} from your mana pool before blocking with this creature.` }
  }
  const blockLifeTax = computeBlockLifeTaxForNewAssignment(seats, turnState, blocker, attacker, blockerCharacteristics, blockers)
  if (blockLifeTax > 0 && probe) return { ok: false, error: 'Blocking with this creature has a cost.' }
  if (blockLifeTax > 0 && !canPayLifeWithReplacement(seats, turnState, blocker.seat, blockLifeTax)) {
    return { ok: false, error: `You cannot pay ${blockLifeTax} life to block with that creature.` }
  }
  return { ok: true, blocker, attack, blockers, blockPayment, blockLifeTax, blockTapHelper }
}

export function unassignBlocker(seats, turnState, actorSeatId, blockerId) {
  if (!turnState.rulesEnabled || turnState.step !== 'declareBlockers' || !turnState.blockerCorrectionRequired) {
    return { ok: false, error: 'A blocker can only be unassigned while correcting an illegal menace block.' }
  }
  const blockerIndex = getBlockers(turnState).findIndex((blocker) => blocker.cardId === blockerId)
  if (blockerIndex < 0) return { ok: false, error: 'That creature is not assigned as a blocker.' }
  const blocker = findBattlefieldCard(seats, blockerId)
  const attack = getAttackers(turnState).find((item) => item.cardId === getBlockers(turnState)[blockerIndex].attackerId)
  const blockerChooserOverride = blockerChooserOverrideSeatId(seats, turnState)
  const defendingSeatIdForBlock = blockerChooserOverride === actorSeatId ? blocker?.seat.id : actorSeatId
  if (!blocker || blocker.seat.id !== defendingSeatIdForBlock || !attack || attack.defenderSeatId !== defendingSeatIdForBlock) {
    return { ok: false, error: 'Only the defending player can unassign that blocker.' }
  }

  getBlockers(turnState).splice(blockerIndex, 1)
  if (Array.isArray(attack.blockerOrder)) {
    attack.blockerOrder = attack.blockerOrder.filter((cardId) => cardId !== blockerId)
  }
  updateBlockerCorrectionState(seats, turnState)
  return { ok: true }
}

export function orderCombatBlockers(seats, turnState, actorSeatId, attackerId, blockerIds) {
  if (!turnState.rulesEnabled || turnState.step !== 'declareBlockers' || actorSeatId !== turnState.activeSeatId) {
    return { ok: false, error: 'Only the active player can order blockers during the declare blockers step.' }
  }
  if (seats.find((seat) => seat.id === actorSeatId)?.isEliminated) {
    return { ok: false, error: 'Eliminated players cannot order blockers.' }
  }
  const attack = getAttackers(turnState).find((entry) => entry.cardId === attackerId)
  if (!attack) return { ok: false, error: 'That creature is not attacking.' }
  const assignedIds = getBlockers(turnState)
    .filter((entry) => entry.attackerId === attackerId)
    .map((entry) => entry.cardId)
  if (!Array.isArray(blockerIds)
    || blockerIds.length !== assignedIds.length
    || new Set(blockerIds).size !== assignedIds.length
    || blockerIds.some((id) => !assignedIds.includes(id))) {
    return { ok: false, error: 'Choose every blocker exactly once to set damage order.' }
  }
  attack.blockerOrder = [...blockerIds]
  return { ok: true }
}
