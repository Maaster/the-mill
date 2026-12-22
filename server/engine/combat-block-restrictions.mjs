// Combat block restrictions, combat exit tracking, object combat-requirement
// cleanup, and lasting evasion rules.

import { matchesObject } from './filters.mjs'
import { deriveCardCharacteristics, isCreature, maximumBlockCount } from '../rules-characteristics.mjs'
import { findPlayerEffects } from '../rules-state/player-effects.mjs'

function findBattlefield(seats, cardId) {
  for (const seat of seats ?? []) {
    const card = (seat.battlefieldCards ?? []).find((c) => c.id === cardId)
    if (card) return { seat, card }
  }
  return null
}

function derivedOf(card, seats, turnState) {
  return deriveCardCharacteristics(card, turnState?.continuousEffects ?? [], seats, turnState)
}

// Collect all active combatRestriction entries across all battlefield permanents.
export function collectGlobalCombatRestrictions(seats, turnState) {
  const out = []
  for (const seat of seats ?? []) {
    for (const card of seat.battlefieldCards ?? []) {
      const derived = derivedOf(card, seats, turnState)
      for (const entry of derived.combatRestrictions ?? []) {
        out.push({ ...entry, ownerCard: card, ownerSeat: seat })
      }
    }
  }
  return out
}

// Extra block taxes from statics (Archangel of Tithes) and playerEffects (War Cadence).
export function extraBlockTaxAmount(seats, turnState, blockerSeatId) {
  let total = 0
  for (const r of collectGlobalCombatRestrictions(seats, turnState)) {
    if (r.kind === 'blockTaxGlobal' && Number.isSafeInteger(r.generic) && r.generic > 0) {
      total += r.generic
    }
  }
  if (turnState) {
    for (const eff of findPlayerEffects(turnState, 'blockTax', blockerSeatId)) {
      if (Number.isSafeInteger(eff.amount) && eff.amount > 0) total += eff.amount
    }
  }
  return total
}

// Check A9 restrictions during declareBlocker / canBlockAttacker. Returns error string or null.
export function blockDeclarationRestrictionError(
  seats, turnState, actorSeatId, blocker, attacker, blockerCharacteristics, attackerCharacteristics, blockers, { legalityOnly = false } = {},
) {
  if (turnState && (turnState.playerEffects ?? []).some((eff) =>
    eff.kind === 'creaturesCantBeBlocked' && eff.createdTurnNumber === turnState.turnNumber)) {
    return 'Creatures cannot be blocked this turn.'
  }
  const blockerRules = blockerCharacteristics?.combatRestrictions ?? []
  if (blockerRules.some((r) => r.kind === 'cantBlockPowerAtLeastOwnToughness')) {
    if (attackerCharacteristics.power !== null && blockerCharacteristics.toughness !== null
      && attackerCharacteristics.power >= blockerCharacteristics.toughness) {
      return `${blocker.card.name} cannot block a creature with power equal to or greater than its toughness.`
    }
  }
  if (legalityOnly) return null

  const alreadyBlocking = blockers.some((b) => b.cardId === blocker.card.id)
  if (!alreadyBlocking) {
    const distinctBlockers = new Set(blockers.map((b) => b.cardId)).size
    for (const r of collectGlobalCombatRestrictions(seats, turnState)) {
      if (r.kind === 'maxBlockersGlobal' && distinctBlockers >= r.max) {
        return `No more than ${r.max} creature${r.max === 1 ? '' : 's'} can block each combat.`
      }
    }
    const distinctSeatBlockers = new Set(
      blockers.filter((b) => findBattlefield(seats, b.cardId)?.seat.id === actorSeatId).map((b) => b.cardId),
    ).size
    for (const eff of findPlayerEffects(turnState, 'maxBlockersThisCombat', actorSeatId)) {
      if (Number.isSafeInteger(eff.amount) && distinctSeatBlockers >= eff.amount) {
        return `You cannot block with more than ${eff.amount} creature${eff.amount === 1 ? '' : 's'} this combat.`
      }
    }
  }
  return null
}

// Check A9 blocker finalization rules (Talruum Piper, Marble Priest, Tromokratis, Blaze of Glory).
export function blockerFinalizationError(seats, turnState, { findCard, canBlock, alsoSatisfies }) {
  const attacks = Array.isArray(turnState.attackers) ? turnState.attackers : []
  const blocks = Array.isArray(turnState.blockers) ? turnState.blockers : []

  for (const blockerId of new Set(blocks.map((b) => b.cardId))) {
    const found = findCard(blockerId)
    if (!found) continue
    for (const r of derivedOf(found.card, seats, turnState).combatRestrictions ?? []) {
      if (r.kind !== 'blockRequiresOtherBlockers') continue
      const others = new Set(blocks.filter((b) => b.cardId !== blockerId).map((b) => b.cardId)).size
      if (others < r.min) {
        return { ok: false, error: `${found.card.name} cannot block unless at least ${r.min} other creatures block.`, blockerCorrectionSeatId: found.seat.id }
      }
    }
  }

  for (const attack of attacks) {
    const attacker = findCard(attack.cardId)
    const defendingSeat = seats.find((s) => s.id === attack.defenderSeatId && !s.isEliminated)
    if (!attacker || !defendingSeat) continue
    const attackerDerived = derivedOf(attacker.card, seats, turnState)
    const filteredLures = (attackerDerived.combatRestrictions ?? []).filter((r) => r.kind === 'allAbleMustBlockFilter')
    if (!filteredLures.length) continue
    const ctx = { seats, turnState, bindings: {}, subject: null, stackObject: { controllerSeatId: attacker.seat.id, sourceCardId: attacker.card.id } }
    for (const blocker of defendingSeat.battlefieldCards ?? []) {
      if (!filteredLures.some((r) => matchesObject(ctx, blocker, defendingSeat, r.filter))) continue
      if (!canBlock(defendingSeat.id, blocker.id, attacker.card.id)) continue
      const own = blocks.filter((b) => b.cardId === blocker.id)
      if (own.some((b) => b.attackerId === attacker.card.id)) continue
      const maxBlocks = maximumBlockCount(derivedOf(blocker, seats, turnState))
      const satisfiedOther = own.filter((b) => alsoSatisfies(blocker, b.attackerId)).length
      if (satisfiedOther < maxBlocks) {
        return {
          ok: false,
          error: `${blocker.name} must block ${attacker.card.name} if able.`,
          blockerCorrectionSeatId: defendingSeat.id,
        }
      }
    }
  }

  for (const attack of attacks) {
    const attacker = findCard(attack.cardId)
    const defendingSeat = seats.find((s) => s.id === attack.defenderSeatId && !s.isEliminated)
    if (!attacker || !defendingSeat) continue
    const attackerDerived = derivedOf(attacker.card, seats, turnState)
    if (!(attackerDerived.combatRestrictions ?? []).some((r) => r.kind === 'cantBeBlockedUnlessAllBlock')) continue
    const blockersOnThis = new Set(blocks.filter((b) => b.attackerId === attack.cardId).map((b) => b.cardId))
    if (blockersOnThis.size === 0) continue
    const defenderCreatures = (defendingSeat.battlefieldCards ?? []).filter((c) => isCreature(c, derivedOf(c, seats, turnState)))
    if (defenderCreatures.some((c) => !blockersOnThis.has(c.id))) {
      return {
        ok: false,
        error: `${attacker.card.name} cannot be blocked unless all creatures defending player controls block it.`,
        blockerCorrectionSeatId: defendingSeat.id,
      }
    }
  }

  const blockedAttackerIds = new Set(blocks.map((b) => b.attackerId))
  const attackingIds = new Set(attacks.map((a) => a.cardId))
  for (const attack of attacks) {
    if (!blockedAttackerIds.has(attack.cardId)) continue
    const attacker = findCard(attack.cardId)
    const defendingSeat = seats.find((s) => s.id === attack.defenderSeatId && !s.isEliminated)
    if (!attacker || !defendingSeat) continue
    const attackerDerived = derivedOf(attacker.card, seats, turnState)
    for (const group of attackerDerived.logGroups ?? []) {
      const attackingMembers = (group.memberCardIds ?? []).filter((id) => attackingIds.has(id))
      if (attackingMembers.length > 1 && attackingMembers.some((id) => !blockedAttackerIds.has(id))) {
        return {
          ok: false,
          error: 'Creatures in a log together cannot be blocked unless they are all blocked.',
          blockerCorrectionSeatId: defendingSeat.id,
        }
      }
    }
  }

  for (const seat of seats.filter((s) => !s.isEliminated)) {
    const incomingAttacks = attacks.filter((a) => a.defenderSeatId === seat.id)
    if (!incomingAttacks.length) continue
    for (const blocker of seat.battlefieldCards ?? []) {
      if (blocker.mustBlockAllAttackersTurnNumber !== turnState.turnNumber) continue
      const ownBlockedIds = new Set(blocks.filter((b) => b.cardId === blocker.id).map((b) => b.attackerId))
      const maxBlocks = maximumBlockCount(derivedOf(blocker, seats, turnState))
      if (ownBlockedIds.size >= maxBlocks) continue
      const missed = incomingAttacks.find((a) => !ownBlockedIds.has(a.cardId) && canBlock(seat.id, blocker.id, a.cardId))
      if (missed) {
        const attacker = findCard(missed.cardId)
        return {
          ok: false,
          error: `${blocker.name} must block ${attacker?.card.name ?? 'each attacking creature'} this turn if able.`,
          blockerCorrectionSeatId: seat.id,
        }
      }
    }
  }

  return null
}

const LEFT_BATTLEFIELD = Symbol('leftBattlefield')
const LAST_ATTACKS = Symbol('lastAttacks')

export function removePermanentFromCombat(turnState, cardId) {
  const attack = (turnState.attackers ?? []).find((attacker) => attacker.cardId === cardId)
  if (!attack && !(turnState.blockers ?? []).some((blocker) => blocker.cardId === cardId)) return
  if (attack) {
    const earlier = turnState[LAST_ATTACKS]?.turnNumber === turnState.turnNumber ? turnState[LAST_ATTACKS].byCardId : {}
    turnState[LAST_ATTACKS] = { turnNumber: turnState.turnNumber, byCardId: { ...earlier, [cardId]: { ...attack } } }
  }
  turnState.attackers = (turnState.attackers ?? []).filter((attacker) => attacker.cardId !== cardId)
  const blocked = (turnState.blockers ?? []).filter((blocker) => blocker.cardId === cardId)
    .map((blocker) => blocker.attackerId)
  turnState.blockers = (turnState.blockers ?? []).filter((blocker) => blocker.cardId !== cardId)
  for (const other of turnState.attackers ?? []) {
    if (blocked.includes(other.cardId)
      && !turnState.blockers.some((blocker) => blocker.attackerId === other.cardId)) other.remainsBlocked = true
  }
}

export function noteCombatantLeft(turnState, cardId) {
  for (const entry of [...(turnState.attackers ?? []), ...(turnState.blockers ?? [])]) {
    if (entry?.cardId === cardId) entry[LEFT_BATTLEFIELD] = true
  }
}

export function removeReturnedCombatants(seats, turnState) {
  for (const entry of [...(turnState.attackers ?? []), ...(turnState.blockers ?? [])]) {
    if (entry?.[LEFT_BATTLEFIELD] === true
      && seats.some((seat) => (seat.battlefieldCards ?? []).some((card) => card.id === entry.cardId))) removePermanentFromCombat(turnState, entry.cardId)
  }
}

export function lastAttackOf(turnState, cardId) {
  return (turnState?.attackers ?? []).find((attack) => attack?.cardId === cardId)
    ?? (turnState?.[LAST_ATTACKS]?.turnNumber === turnState?.turnNumber ? turnState?.[LAST_ATTACKS]?.byCardId[cardId] : undefined)
}

const OBJECT_REQUIREMENT_FIELDS = [
  'mustAttackTurnNumber', 'mustAttackThisTurnTurnNumber', 'mustAttackSeatId', 'mustAttackCombat', 'mustAttackNextCombat', 'mustAttackPlayer', 'mustAttackPermanent',
  'mustBlockTurnNumber', 'mustBlockCombat', 'mustBlockAllAttackersTurnNumber', 'mustBeBlockedThisTurnTurnNumber',
  'cantAttackTurnNumber', 'cantBlockTurnNumber', 'cantAttackBlockUntilNextTurn', 'cantAttackBlockWhileSourceTappedCardIds',
  'cantAttackDuringControllerNextTurn', 'cantAttackSeatWhileCounter', 'blockingRestrictionUntilTurn',
  'goadedBySeatIds', 'goadedForeverBySeatIds', 'goadedWhileControlledBy', 'goadedWhileSourceOnBattlefield',
]

export function clearCombatRequirements(card) {
  for (const field of OBJECT_REQUIREMENT_FIELDS) delete card[field]
}

const exitsOf = (card) => (Number.isSafeInteger(card?.battlefieldExits) ? card.battlefieldExits : 0)

export const blockRequirementExits = (attacker, blocker) => ({ ...(exitsOf(attacker) > 0 ? { attackerExits: exitsOf(attacker) } : {}),
  ...(exitsOf(blocker) > 0 ? { blockerExits: exitsOf(blocker) } : {}) })

export function currentBlockRequirements(seats, turnState) {
  const requirements = turnState.provokeBlockRequirements ?? []
  if (requirements.length === 0) return requirements
  const onBattlefield = (cardId) => seats.flatMap((seat) => seat.battlefieldCards ?? []).find((card) => card.id === cardId)
  const sameObject = (cardId, exits) => exitsOf(onBattlefield(cardId)) === (exits ?? 0)
  return requirements.filter((item) => sameObject(item.attackerCardId, item.attackerExits) && sameObject(item.blockerCardId, item.blockerExits))
}

const CANT_BE_BLOCKED = "can't be blocked"
const isCantBeBlocked = (keyword) => typeof keyword === 'string' && keyword.toLocaleLowerCase('en') === CANT_BE_BLOCKED

export function setsCantBeBlocked(effect) {
  if (effect?.isCardRuleEffect === true || effect?.operation?.asAbility === true) return false
  if (effect?.operation?.type === 'addKeyword') return isCantBeBlocked(effect.operation.keyword)
  return effect?.operation?.type === 'addKeywords' && (effect.operation.keywords ?? []).some(isCantBeBlocked)
}

export function keepCantBeBlocked(derived) {
  if (!derived.keywords.some(isCantBeBlocked)) derived.keywords.push("Can't be blocked")
}
