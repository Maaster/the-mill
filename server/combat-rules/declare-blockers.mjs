import { randomInt } from '../engine/random.mjs'
import {
  getImmortalObligationSeatId,
  isBlockedByStandOrFall,
  isCamouflageActiveThisTurn,
  markCamouflageDefenderSubmitted,
} from '../engine/domains/zone-statics-and-locks.mjs'
import {
  cantBeBlockedUnlessAttackingOwnerError,
  getWhipgrassClericTax,
} from '../engine/domains/zone-and-target-rules.mjs'
import {
  defenderControlsThreeSharingCreatureType,
  recordBlockedPairThisTurn,
} from '../engine/domains/choices-and-players.mjs'
import {
  getCreatureTypes,
  hasCreatureSubtype,
  hasEveryCreatureType,
  hasLostAllAbilities,
  isCreature,
  isProtectedFromCard,
  maximumBlockCount,
  withDerivationCache,
} from '../rules-characteristics.mjs'
import { getSectorBlockingError, isBlockedByCantBlockParity } from '../engine/domains/tokens-and-counters.mjs'
import { currentBlockRequirements, blockDeclarationRestrictionError, blockerFinalizationError, extraBlockTaxAmount } from '../engine/combat-restrictions.mjs'
import { enchantedAttackerBlockTax } from '../engine/player-and-venture-rules.mjs'
import { blocksAsThough } from './legality.mjs'
import { matchesObject } from '../engine/filters.mjs'
import {
  blockerConditionAllowsBlock,
  defenderPreventsBlocking,
  moreThanOpponent,
} from './defender-conditions.mjs'
import { creatureCombatPayment } from './payments.mjs'
import { canBlockUnderRagingRiver, getOkkBlockError } from '../engine/domains/combat-and-damage-shields.mjs'
import { getFilteredBlockPayment, isBlockedByArcticFoxesRule } from '../engine/domains/combat-statics.mjs'
import {
  blockerChooserOverrideSeatId,
  canPayLifeWithReplacement,
  computeBlockLifeTaxForNewAssignment,
  payLifeWithReplacement,
  recordAttackerBlockerThisCombat,
} from '../engine/domains/combat-runtime.mjs'
import { cardHasRule } from '../card-rules.mjs'
import { canBlockAttacker, landwalkQualities } from './legality.mjs'
import {
  ALL_ABLE_MUST_BLOCK,
  CANT_BLOCK_ALONE,
  MUST_BE_BLOCKED_BY_TWO,
  MUST_BE_BLOCKED_IF_ABLE,
  allAbleMustBlockError,
  aloneRestrictionError,
} from './block-requirements.mjs'
import { deriveCardCharacteristics, markSeatLostLifeThisTurn } from '../rules-engine.mjs'
import { getManaPayment, spendManaPayment } from '../rules-mana.mjs'
import {
  findBattlefieldCard,
  getAttackers,
  getBlockers,
  getCharacteristics,
  getMenaceAttackerIds,
  getPower,
  hasKeyword,
  hasLandQuality,
  isCreatureWithEffects,
  updateBlockerCorrectionState,
} from './shared.mjs'

// CW1, CW2: blocking restrictions and requirements checked when blockers are
// finished: "can't block alone" (506.5), "must be blocked if able" and "all
// creatures able to block it do so" (509.1c). An error result, or null.
export function blockingRequirementError(seats, turnState) {
  // CW2: "can't block alone" (506.5).
  const aloneBlock = aloneRestrictionError('block', getBlockers(turnState).map((entry) => entry.cardId), (cardId, keyword) => {
    const found = findBattlefieldCard(seats, cardId)
    return Boolean(found) && hasKeyword(found.card, keyword, seats, turnState)
  })
  if (aloneBlock) {
    const found = findBattlefieldCard(seats, aloneBlock.cardId)
    return { ok: false, error: `${found?.card.name ?? 'That creature'} ${aloneBlock.error}`, blockerCorrectionSeatId: found?.seat.id }
  }
  // P6.5F (Okk): "can't block unless a creature with greater power also blocks."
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
        // CW1: "must be blocked [this turn] if able" as a granted keyword or static.
        || hasKeyword(attacker.card, MUST_BE_BLOCKED_IF_ABLE, seats, turnState)
        || mustBeBlockedByTwo))
    const requiredBlockers = mustBeBlockedByTwo ? 2 : mustBeBlocked ? 1 : 0
    const currentBlockerIds = new Set(getBlockers(turnState)
      .filter((blocker) => blocker.attackerId === attack.cardId)
      .map((blocker) => blocker.cardId))
    if (!attacker || requiredBlockers === 0 || currentBlockerIds.size >= requiredBlockers) {
      continue
    }
    const canBeBlocked = (defendingSeat?.battlefieldCards ?? []).some((blocker) => {
      if (currentBlockerIds.has(blocker.id)) return false
      const assignments = getBlockers(turnState).filter((assignment) => assignment.cardId === blocker.id)
      const maximumBlocks = maximumBlockCount(getCharacteristics(blocker, seats, turnState))
      if (wouldBlockAlone(seats, turnState, blocker.id)) return false
      if (assignments.length < maximumBlocks) {
        return canBlockAttacker(seats, turnState, blocker, attacker.card, defendingSeat)
      }
      // CW1: a creature blocking an attacker no requirement names could
      // block this one instead (509.1c: the most requirements obeyed).
      return assignments.some((assignment) => !blockObeysRequirement(seats, turnState, blocker, assignment.attackerId))
        && couldDeclareBlock(seats, turnState, defendingSeat.id, blocker.id, attack.cardId, { setAsideOwnBlocks: true })
    })
    if (canBeBlocked) {
      return { ok: false, error: mustBeBlockedByTwo
        ? `${attacker.card.name} must be blocked by two or more creatures if able.`
        : `${attacker.card.name} must be blocked this turn if able.`, blockerCorrectionSeatId: defendingSeat?.id }
    }
  }
  // CW1: "all creatures able to block <creature> do so" (Lure) as a granted
  // keyword or static: each creature able to block such an attacker blocks
  // one (as many as it may block), unless its block obeys another
  // requirement instead (509.1c).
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

// CW2: a creature that can't block alone isn't able to block while no other
// creature blocks (506.5).
export function wouldBlockAlone(seats, turnState, blockerId) {
  const blocker = findBattlefieldCard(seats, blockerId)
  if (!blocker) return false
  if (hasKeyword(blocker.card, CANT_BLOCK_ALONE, seats, turnState)
    && !getBlockers(turnState).some((entry) => entry.cardId !== blockerId)) return true
  // RV43S: "can't block unless at least N other creatures block", with too few others that block or could (509.1c).
  const needed = Math.max(0, ...(getCharacteristics(blocker.card, seats, turnState).combatRestrictions ?? [])
    .filter((restriction) => restriction.kind === 'blockRequiresOtherBlockers').map((restriction) => restriction.min))
  if (needed === 0) return false
  const others = (blocker.seat.battlefieldCards ?? []).filter((card) => card.id !== blockerId
    && (getBlockers(turnState).some((entry) => entry.cardId === card.id)
      || isCreatureWithEffects(card, seats, turnState) && getAttackers(turnState).some((attack) =>
        couldDeclareBlock(seats, turnState, blocker.seat.id, card.id, attack.cardId))))
  return others.length < needed
}

// CW1: whether a block obeys a blocking requirement: the attacker must be
// blocked if able, all creatures able to block it must, or it provoked the
// blocker.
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

// Whether the blocker could be declared blocking the attacker now, block
// requirements aside: a probe of declareBlocker on a copy of the combat state.
export function couldDeclareBlock(seats, turnState, seatId, blockerId, attackerId, { setAsideOwnBlocks = false } = {}) {
  const probe = {
    ...turnState,
    provokeBlockRequirements: [],
    blockerCorrectionRequired: false,
    blockersFinalized: false,
    // CW1: "able to block" asks whether it could block that attacker, its
    // own other blocks set aside.
    blockers: getBlockers(turnState)
      .filter((entry) => !setAsideOwnBlocks || entry.cardId !== blockerId)
      .map((entry) => ({ ...entry })),
    attackers: getAttackers(turnState).map((entry) => ({ ...entry,
      ...(Array.isArray(entry.blockerOrder) ? { blockerOrder: [...entry.blockerOrder] } : {}) })),
    menaceAttackerIds: Array.isArray(turnState.menaceAttackerIds) ? [...turnState.menaceAttackerIds] : undefined,
  }
  return declareBlocker(seats, probe, seatId, blockerId, attackerId, { probe: true }).ok === true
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
  // Validate each blocker appears at most (1 + additionalBlocks) times and belongs to defendingSeat.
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
  // Assign each pile to a different attacking creature at random (Fisher-Yates via node:crypto randomInt).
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
  if (attacker.card.cantBeBlockedBySeatIdsUntilTurn?.turnNumber === turnState.turnNumber
    && attacker.card.cantBeBlockedBySeatIdsUntilTurn.seatIds.includes(actorSeatId)) {
    return { ok: false, error: 'That attacker cannot be blocked by creatures you control this turn.' }
  }
  const attackerCharsForP64c = deriveCardCharacteristics(attacker.card, turnState.continuousEffects ?? [], seats, turnState)
  const ownerBlockErr = cantBeBlockedUnlessAttackingOwnerError(
    attacker,
    seats.find((s) => s.id === attack.defenderSeatId),
    attackerCharsForP64c,
  )
  if (ownerBlockErr) return { ok: false, error: ownerBlockErr }
  const sectorErr = getSectorBlockingError(attacker.card, blocker.card, turnState)
  if (sectorErr) return { ok: false, error: sectorErr }
  if (isBlockedByCantBlockParity(blocker.card, turnState)) {
    return { ok: false, error: 'Creatures with that mana value parity cannot block this turn.' }
  }
  if (isBlockedByStandOrFall(turnState, defendingSeatIdForBlock, blocker.card.id)) {
    return { ok: false, error: 'Stand or Fall prevents that creature from blocking this turn.' }
  }
  const blockerObligorSeatId = getImmortalObligationSeatId(blocker.card)
  if (Number.isSafeInteger(blockerObligorSeatId) && attacker.seat.id === blockerObligorSeatId) {
    return { ok: false, error: 'Immortal Obligation prevents that creature from blocking creatures you control.' }
  }
  if (Number.isSafeInteger(attackerCharsForP64c.cantBeBlockedIfPowerAtMost)
    && Number.isSafeInteger(attackerCharsForP64c.power)
    && attackerCharsForP64c.power <= attackerCharsForP64c.cantBeBlockedIfPowerAtMost) {
    return { ok: false, error: `${attacker.card.name} can't be blocked while its power is ${attackerCharsForP64c.cantBeBlockedIfPowerAtMost} or less.` }
  }
  // P6.4D (Arctic Foxes): defender-conditioned blocker filter.
  if (isBlockedByArcticFoxesRule(seats, turnState, attackerCharsForP64c, blocker.card, blocker.seat,
    seats.find((s) => s.id === attack.defenderSeatId), matchesObject)) {
    return { ok: false, error: `${blocker.card.name} cannot block ${attacker.card.name}.` }
  }
  // P6.5D (Graxiplon): can't be blocked unless defending player controls 3+ creatures sharing a creature type.
  if (cardHasRule(attacker.card, 'graxiplonEvasion', seats, turnState) === true
    && !hasLostAllAbilities(attacker.card, seats, turnState)
    && !defenderControlsThreeSharingCreatureType(seats, turnState, attack.defenderSeatId, deriveCardCharacteristics, getCreatureTypes, hasEveryCreatureType)) {
    return { ok: false, error: `${attacker.card.name} can't be blocked unless defending player controls three or more creatures that share a creature type.` }
  }
  // P6.5F (Raging River): only flying creatures or creatures in the chosen pile can block.
  const blockerCharsForP65f = deriveCardCharacteristics(blocker.card, turnState.continuousEffects ?? [], seats, turnState)
  if (!canBlockUnderRagingRiver(turnState, blocker.card, blockerCharsForP65f, attacker.card, attack.defenderSeatId)) {
    return { ok: false, error: `${blocker.card.name} cannot block ${attacker.card.name} (Raging River).` }
  }
  if (blocker.card.cantBlockTurnNumber === turnState.turnNumber
    || blocker.card.cantAttackBlockUntilNextTurn) {
    return { ok: false, error: 'This creature cannot block this turn.' }
  }
  if ((blocker.card.cantAttackBlockWhileSourceTappedCardIds ?? []).some((sourceCardId) =>
    findBattlefieldCard(seats, sourceCardId)?.card.rotation === 90)) {
    return { ok: false, error: 'This creature cannot block while the restricting source remains tapped.' }
  }
  // A creature that must block a given attacker (provoke, "blocks <this
  // creature> this turn if able") can't block another one while it could
  // block that one (509.1c); a creature it is required to block but can't
  // doesn't restrict it.
  const requiredAttackerIds = currentBlockRequirements(seats, turnState)
    .filter((requirement) => requirement.blockerCardId === blockerId)
    .map((requirement) => requirement.attackerCardId)
  if (requiredAttackerIds.length && !requiredAttackerIds.includes(attackerId)
    && !getBlockers(turnState).some((entry) => entry.cardId === blockerId && requiredAttackerIds.includes(entry.attackerId))
    && requiredAttackerIds.some((requiredId) => couldDeclareBlock(seats, turnState, actorSeatId, blockerId, requiredId))) {
    return { ok: false, error: 'This creature must block the attacker that provoked it if able.' }
  }
  // O20H: "Tapped creatures you control can block as though they were untapped" (a keyword the static ability grants).
  if ((blocker.card.rotation ?? 0) !== 0 && !hasKeyword(blocker.card, 'Can block while tapped', seats, turnState)) return { ok: false, error: 'A tapped creature cannot block.' }
  if (hasKeyword(blocker.card, "Can't block", seats, turnState)
    || deriveCardCharacteristics(blocker.card, turnState?.continuousEffects ?? [], seats, turnState).cantBlockByExternalEffect === true) {
    return { ok: false, error: 'This creature cannot block this turn.' }
  }
  if (hasKeyword(blocker.card, 'Decayed', seats, turnState)) {
    return { ok: false, error: 'A creature with Decayed cannot block.' }
  }
  if (hasKeyword(attacker.card, "Can't be blocked", seats, turnState)) {
    return { ok: false, error: 'That attacker cannot be blocked this turn.' }
  }
  if (hasKeyword(blocker.card, 'Unleash', seats, turnState)
    && Number.isSafeInteger(blocker.card.plusOneCounters)
    && blocker.card.plusOneCounters > 0) {
    return { ok: false, error: 'A creature with Unleash and a +1/+1 counter cannot block.' }
  }
  if (getPower(blocker.card, seats, turnState) === null) return { ok: false, error: 'This combat prototype requires creatures to have numeric power.' }
  let blockTapHelper = null
  if (!probe && cardHasRule(blocker.card, 'combatCostTapUntappedCreature', seats, turnState) === true
    && !hasLostAllAbilities(blocker.card, seats, turnState)) {
    const declaredBlockers = new Set([...getBlockers(turnState).map((b) => b.cardId), blockerId])
    const helperFound = typeof tapCreatureCardId === 'string' && !declaredBlockers.has(tapCreatureCardId)
      ? findBattlefieldCard(seats, tapCreatureCardId) : null
    if (!helperFound || helperFound.seat.id !== blocker.seat.id || (helperFound.card.rotation ?? 0) !== 0
      || !isCreatureWithEffects(helperFound.card, seats, turnState)) {
      return { ok: false, error: 'Tap an untapped creature you control not declared as a blocker to block with this creature.' }
    }
    blockTapHelper = helperFound
  }
  if (hasKeyword(attacker.card, 'Flying', seats, turnState)
    && !hasKeyword(blocker.card, 'Flying', seats, turnState)
    && !hasKeyword(blocker.card, 'Reach', seats, turnState)
    && !blocksAsThough(getCharacteristics(blocker.card, seats, turnState), getCharacteristics(attacker.card, seats, turnState), 'Reach')) {
    return { ok: false, error: 'A creature without flying or reach cannot block a creature with flying.' }
  }
  if (isProtectedFromCard(
    getCharacteristics(attacker.card, seats, turnState),
    blocker.card,
    getCharacteristics(blocker.card, seats, turnState),
    { seats, turnState, sourceSeatId: blocker.seat?.id, targetSeatId: attacker.seat?.id },
  )) {
    return { ok: false, error: 'A creature with protection from the blocker cannot be blocked by it.' }
  }
  const blockerCharacteristics = getCharacteristics(blocker.card, seats, turnState)
  const attackerCharacteristics = getCharacteristics(attacker.card, seats, turnState)
  // T4A: "can't block unless you control more creatures than attacking player".
  if (!moreThanOpponent(seats, turnState, blockerCharacteristics.blockRequiresMoreThanAttacker, attacker.seat.id)) {
    return { ok: false, error: 'This creature cannot block unless its controller controls more of the required permanents than the attacking player.' }
  }
  if (Number.isSafeInteger(attackerCharacteristics.cantBeBlockedByPowerAtMost)
    && getPower(blocker.card, seats, turnState)
      <= attackerCharacteristics.cantBeBlockedByPowerAtMost) {
    return {
      ok: false,
      error: `That attacker cannot be blocked by creatures with power ${attackerCharacteristics.cantBeBlockedByPowerAtMost} or less.`,
    }
  }
  if (Number.isSafeInteger(attackerCharacteristics.cantBeBlockedByPowerAtLeast)
    && getPower(blocker.card, seats, turnState)
      >= attackerCharacteristics.cantBeBlockedByPowerAtLeast) {
    return {
      ok: false,
      error: `That attacker cannot be blocked by creatures with power ${attackerCharacteristics.cantBeBlockedByPowerAtLeast} or greater.`,
    }
  }
  // P6.4F (Rikku, Resourceful Guardian): can't be blocked by creatures your opponents control UEOT.
  if (Array.isArray(attacker.card.cantBeBlockedByOpponentsOfSeats)
    && attacker.card.cantBeBlockedByOpponentsOfSeats.some((entry) =>
      entry.turnNumber === turnState.turnNumber
      && (entry.exits === undefined || entry.exits === (attacker.card.battlefieldExits ?? 0))
      && blocker.seat.id !== entry.seatId)) {
    return {
      ok: false,
      error: "That attacker cannot be blocked by creatures that player's opponents control this turn.",
    }
  }
  if (typeof attackerCharacteristics.cantBeBlockedExceptBySubtype === 'string'
    && !hasCreatureSubtype(
      blocker.card,
      attackerCharacteristics.cantBeBlockedExceptBySubtype,
      blockerCharacteristics,
    )) {
    return {
      ok: false,
      error: `That attacker can only be blocked by creatures with the ${attackerCharacteristics.cantBeBlockedExceptBySubtype} subtype.`,
    }
  }
  if (Array.isArray(attackerCharacteristics.cantBeBlockedBySubtypes)
    && attackerCharacteristics.cantBeBlockedBySubtypes.some((subtype) =>
      hasCreatureSubtype(blocker.card, subtype, blockerCharacteristics))) {
    return { ok: false, error: 'That attacker cannot be blocked by a creature with the restricted subtype.' }
  }
  if (attackerCharacteristics.cantBeBlockedByFlying === true
    && hasKeyword(blocker.card, 'Flying', seats, turnState)) {
    return { ok: false, error: 'That attacker cannot be blocked by creatures with flying.' }
  }
  // "Can't be blocked this turn except by Walls" / "by Walls" (combatRequirement
  // blockOnlySubtype / blockNotSubtype): also when a blocker is declared.
  const blockingRestriction = attacker.card.blockingRestrictionUntilTurn
  if (blockingRestriction?.turnNumber === turnState.turnNumber && typeof blockingRestriction.subtype === 'string') {
    const hasSubtype = hasCreatureSubtype(blocker.card, blockingRestriction.subtype, blockerCharacteristics)
      || ((blockerCharacteristics.typeLine.split(/\s+[—-]\s+/, 2)[1] ?? '').split(/\s+/)
        .some((subtype) => subtype.toLocaleLowerCase('en') === blockingRestriction.subtype.toLocaleLowerCase('en')))
    if (blockingRestriction.restriction === 'onlySubtype' && !hasSubtype) {
      return { ok: false, error: `That attacker can only be blocked by ${blockingRestriction.subtype} creatures this turn.` }
    }
    if (blockingRestriction.restriction === 'notSubtype' && hasSubtype) {
      return { ok: false, error: `That attacker cannot be blocked by ${blockingRestriction.subtype} creatures this turn.` }
    }
  }
  // "This creature can block only creatures with flying" / "can't block
  // <creatures>" (CB1): an object filter on the attacker, from the blocker's side.
  if ((blockerCharacteristics.cantBlockAttackerFilters ?? []).some((filter) => matchesObject({ seats, turnState,
    bindings: {}, subject: null, stackObject: { controllerSeatId: blocker.seat.id, sourceCardId: blocker.card.id } },
  attacker.card, attacker.seat, filter))) {
    return { ok: false, error: 'That creature cannot block that attacker.' }
  }
  // RW2: "creatures with power less than ... can't block creatures you control".
  if ((blockerCharacteristics.cantBlockControllersOf ?? []).includes(attacker.seat.id)) {
    return { ok: false, error: 'That creature cannot block that attacker.' }
  }
  // "Can't be blocked by <creatures>" as an object filter on the blocker.
  if ((attackerCharacteristics.cantBeBlockedByFilters ?? []).some((filter) => matchesObject({ seats, turnState,
    bindings: {}, subject: null, stackObject: { controllerSeatId: attacker.seat.id, sourceCardId: attacker.card.id } },
  blocker.card, blocker.seat, filter))) {
    return { ok: false, error: 'That attacker cannot be blocked by that creature.' }
  }
  const isArtifactCreature = /\bArtifact\b/i.test(blockerCharacteristics.typeLine)
  if (hasKeyword(attacker.card, 'Fear', seats, turnState)
    && !isArtifactCreature
    && !blockerCharacteristics.colors.some((color) => color.toLocaleLowerCase('en') === 'b')) {
    return { ok: false, error: 'A creature with fear can only be blocked by artifact creatures or black creatures.' }
  }
  if (hasKeyword(attacker.card, 'Intimidate', seats, turnState)
    && !isArtifactCreature
    && !attackerCharacteristics.colors.some((color) =>
      blockerCharacteristics.colors.some((blockerColor) =>
        blockerColor.toLocaleLowerCase('en') === color.toLocaleLowerCase('en')))) {
    return { ok: false, error: 'A creature with intimidate can only be blocked by artifact creatures or creatures that share a color with it.' }
  }
  const defendingSeat = seats.find((seat) => seat.id === actorSeatId)
  // SN6: "can't be blocked as long as defending player controls an artifact".
  if ((attackerCharacteristics.unblockableWhileDefenderControls ?? []).some((filter) =>
    (defendingSeat?.battlefieldCards ?? []).some((card) => matchesObject({ seats, turnState, bindings: {}, subject: null,
      stackObject: { controllerSeatId: attacker.seat.id, sourceCardId: attacker.card.id } }, card, defendingSeat, filter)))) {
    return { ok: false, error: 'That attacker cannot be blocked while the defending player controls that permanent.' }
  }
  // A4B: "can't be blocked as long as defending player <condition>".
  if (defenderPreventsBlocking(seats, turnState, attackerCharacteristics, defendingSeat)) {
    return { ok: false, error: 'That attacker cannot be blocked while that defending-player condition is met.' }
  }
  // A5B: "can't block unless <condition>" (Vantress Gargoyle).
  if (!blockerConditionAllowsBlock(seats, turnState, blockerCharacteristics, blocker.seat.id)) {
    return { ok: false, error: 'This creature cannot block because its blocking condition is not met.' }
  }
  // A12: with landwalk of any land type (combat-legality.mjs landwalkQualities).
  const landwalkKinds = landwalkQualities(attackerCharacteristics)
  const hasSpecificLandwalk = landwalkKinds.some(([keyword]) =>
    keyword !== 'landwalk' && hasKeyword(attacker.card, keyword, seats, turnState))
  // SX4: landwalk a static ignores for blocking, or a blocker that ignores it.
  const ignoredLandwalk = new Set(attackerCharacteristics.landwalkIgnoredForBlocking ?? [])
  const landwalk = blockerCharacteristics.blocksIgnoringLandwalk !== true && landwalkKinds.find(([keyword, quality]) =>
    hasKeyword(attacker.card, keyword, seats, turnState)
      && !ignoredLandwalk.has(keyword)
      && (keyword !== 'landwalk' || !hasSpecificLandwalk)
      && defendingSeat?.battlefieldCards.some((card) => hasLandQuality(card, quality, seats, turnState)))
  if (landwalk) {
    const [keyword] = landwalk
    return {
      ok: false,
      error: `A creature with ${keyword} cannot be blocked while the defending player controls a matching land.`,
    }
  }
  if (hasKeyword(attacker.card, 'Shadow', seats, turnState)
    !== hasKeyword(blocker.card, 'Shadow', seats, turnState)
    && !(hasKeyword(attacker.card, 'Shadow', seats, turnState) && blocksAsThough(blockerCharacteristics, attackerCharacteristics, 'Shadow'))) {
    return { ok: false, error: 'A creature with shadow can only be blocked by another creature with shadow.' }
  }
  if (hasKeyword(attacker.card, 'Horsemanship', seats, turnState)
    !== hasKeyword(blocker.card, 'Horsemanship', seats, turnState)) {
    return { ok: false, error: 'A creature with horsemanship can only be blocked by another creature with horsemanship.' }
  }
  if (hasKeyword(attacker.card, 'Skulk', seats, turnState)
    && getPower(blocker.card, seats, turnState) > getPower(attacker.card, seats, turnState)) {
    return { ok: false, error: 'A creature with greater power cannot block a creature with skulk.' }
  }

  const blockers = getBlockers(turnState)
  const a9BlockError = blockDeclarationRestrictionError(
    seats, turnState, actorSeatId, blocker, attacker, blockerCharacteristics, attackerCharacteristics, blockers,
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

  // MY4: "can't block unless its controller pays {N}" (509.1d): paid once, as
  // the creature is first declared as a blocker.
  const whipgrassBlockTax = blockerAssignments.length === 0
    ? getWhipgrassClericTax(seats, turnState, blocker.card, (c) => getCharacteristics(c, seats, turnState))
    : 0
  const blockCost = (blockerAssignments.length === 0
    ? creatureCombatPayment(seats, turnState, blockerCharacteristics, 'block') + extraBlockTaxAmount(seats, turnState, actorSeatId) : 0)
    + getFilteredBlockPayment(seats, turnState, blockerCharacteristics, attacker.card, attacker.seat, matchesObject)
    // A13: a tax for each creature blocking an enchanted attacker (Awesome Presence).
    + enchantedAttackerBlockTax(seats, turnState, attackerId)
    + whipgrassBlockTax
  const blockPayment = blockCost > 0 ? getManaPayment(blocker.seat, { generic: blockCost }, null, false, false, seats) : null
  // A cost to block is never required to be paid (509.1c): a probe for
  // "able to block" counts the creature as unable.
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
  if (!blocker || blocker.seat.id !== actorSeatId || !attack || attack.defenderSeatId !== actorSeatId) {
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
