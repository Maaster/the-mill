import { getImmortalObligationSeatId } from '../engine/domains/zone-statics-and-locks.mjs'
import { assignsNoCombatDamageThisTurn } from '../engine/domains/mana-rules.mjs'
import { hasCreatureSubtype } from '../rules-characteristics.mjs'
import { getExtendedGoadingSeatIds } from '../engine/combat-restrictions.mjs'
import { getCardRuleDefinition } from '../card-rules.mjs'
import { canBlockAttacker } from './legality.mjs'
import { deriveCardCharacteristics, getKeywordValue } from '../rules-engine.mjs'
import { getCounterAmount } from '../rules-state/rules-counters.mjs'

// Granted until end of turn: "can attack this turn as though it didn't have defender".
export const CAN_ATTACK_WITH_DEFENDER = "Can attack as though it didn't have defender"

export const TURN_STEPS = [
  'untap',
  'upkeep',
  'draw',
  'precombatMain',
  'beginningOfCombat',
  'declareAttackers',
  'declareBlockers',
  'firstStrikeDamage',
  'combatDamage',
  'endOfCombat',
  'postcombatMain',
  'endStep',
  'cleanup',
]

export const TURN_STEP_LABELS = {
  untap: 'Untap step',
  upkeep: 'Upkeep',
  draw: 'Draw step',
  precombatMain: 'Precombat main phase',
  beginningOfCombat: 'Beginning of combat',
  declareAttackers: 'Declare attackers',
  declareBlockers: 'Declare blockers',
  firstStrikeDamage: 'First-strike damage',
  combatDamage: 'Combat damage',
  endOfCombat: 'End of combat',
  postcombatMain: 'Postcombat main phase',
  endStep: 'End step',
  cleanup: 'Cleanup',
}

const COMBAT_STEPS = new Set(['declareAttackers', 'declareBlockers', 'firstStrikeDamage', 'combatDamage', 'endOfCombat'])

export const MANA_COLORS = ['white', 'blue', 'black', 'red', 'green', 'colorless']

export function getCombatStepLabel(step) {
  return TURN_STEP_LABELS[step] ?? 'Waiting for a player'
}

export function isCombatStep(step) {
  return COMBAT_STEPS.has(step)
}

export function findBattlefieldCard(seats, cardId) {
  for (const seat of seats) {
    const card = seat.battlefieldCards.find((item) => item.id === cardId)
    if (card) return { seat, card }
  }
  return null
}

export function getCharacteristics(card, seats, turnState) {
  return deriveCardCharacteristics(card, turnState.continuousEffects ?? [], seats, turnState)
}

export function hasKeyword(card, keyword, seats, turnState) {
  return getCharacteristics(card, seats, turnState).keywords
    .some((item) => item.toLocaleLowerCase('en') === keyword.toLocaleLowerCase('en'))
}

export function getPower(card, seats, turnState) {
  return getCharacteristics(card, seats, turnState).power
}

export function getCombatDamagePower(card, seats, turnState) {
  if (assignsNoCombatDamageThisTurn(turnState, card)) return 0
  const characteristics = getCharacteristics(card, seats, turnState)
  // P6.5E (Loot, the Anomaly): if power is negative, assigns combat damage as though power were positive.
  if (characteristics.assignsCombatDamageAsPositivePower === true && characteristics.power !== null && characteristics.power < 0) {
    return Math.abs(characteristics.power)
  }
  // SX4: "assigns combat damage equal to its toughness rather than its power".
  if (characteristics.assignsCombatDamageByToughness === true && characteristics.toughness !== null) {
    return characteristics.toughness
  }
  // O2A: "each creature you control with toughness greater than its power assigns combat damage equal to its toughness".
  if (characteristics.assignsCombatDamageByToughnessIfGreater === true && characteristics.power !== null
    && characteristics.toughness !== null && characteristics.toughness > characteristics.power) {
    return characteristics.toughness
  }
  const controller = seats.find((seat) =>
    seat.battlefieldCards?.some((candidate) => candidate.id === card.id))
  const usesToughness = controller
    && characteristics.power !== null
    && characteristics.toughness !== null
    && characteristics.toughness > characteristics.power
    && controller.battlefieldCards.some((candidate) =>
      candidate.attachedToCardId === card.id
        && candidate.attachedDamageEqualsToughnessIfToughnessGreater === true)
  return usesToughness ? characteristics.toughness : characteristics.power
}

function getLandQualities(card, seats, turnState) {
  const characteristics = getCharacteristics(card, seats, turnState)
  if (!/\bLand\b/i.test(characteristics.typeLine)) return null
  const [supertypeLine, subtypeLine = ''] = characteristics.typeLine.split(/\s+[—-]\s+/, 2)
  return {
    supertypes: new Set(supertypeLine.split(/\s+/).map((supertype) => supertype.toLocaleLowerCase('en'))),
    subtypes: new Set(subtypeLine.split(/\s+/).map((subtype) => subtype.toLocaleLowerCase('en'))),
  }
}

export function hasLandQuality(card, quality, seats, turnState) {
  const landQualities = getLandQualities(card, seats, turnState)
  if (!landQualities) return false
  if (quality.any) return true
  const hasQualifier = quality.nonbasic || quality.subtype || quality.supertype
  if (!hasQualifier) return false
  if (quality.nonbasic && landQualities.supertypes.has('basic')) return false
  if (quality.subtype && !landQualities.subtypes.has(quality.subtype)) return false
  if (quality.supertype && !landQualities.supertypes.has(quality.supertype)) return false
  return true
}

export function isCreatureWithEffects(card, seats, turnState) {
  return /\bCreature\b/i.test(getCharacteristics(card, seats, turnState).typeLine)
    || (!card.type_line && card.tags?.includes('Creature') === true)
}

export function getGoadingSeatIds(card, seats, turnState) {
  const base = getExtendedGoadingSeatIds(card, seats, turnState)
  const obligor = getImmortalObligationSeatId(card)
  if (Number.isSafeInteger(obligor) && !base.includes(obligor)) return [...base, obligor]
  return base
}

export function getAttackers(turnState) {
  return Array.isArray(turnState.attackers) ? turnState.attackers : []
}

export function getBlockers(turnState) {
  return Array.isArray(turnState.blockers) ? turnState.blockers : []
}

export function getBlockersForAttack(turnState, attack) {
  const attackers = getAttackers(turnState)
  const bandIds = attack.bandId
    ? new Set(attackers
      .filter((candidate) => candidate.bandId === attack.bandId)
      .map((candidate) => candidate.cardId))
    : new Set([attack.cardId])
  return getBlockers(turnState).filter((blocker) => bandIds.has(blocker.attackerId))
}

// The fewest creatures that can block this attacker: two with menace, or more
// with "can't be blocked except by N or more creatures" (MB1).
function minimumBlockersOf(seats, turnState, card) {
  return Math.max(hasKeyword(card, 'Menace', seats, turnState) ? 2 : 1,
    getCharacteristics(card, seats, turnState).minimumBlockers ?? 1)
}

export function getMenaceAttackerIds(seats, turnState) {
  return getAttackers(turnState).flatMap((attack) => {
    const attacker = findBattlefieldCard(seats, attack.cardId)
    return attacker && minimumBlockersOf(seats, turnState, attacker.card) > 1 ? [attack.cardId] : []
  })
}

export function findUnderblockedMenace(seats, turnState) {
  const menaceAttackerIds = Array.isArray(turnState.menaceAttackerIds)
    ? turnState.menaceAttackerIds
    : getMenaceAttackerIds(seats, turnState)
  return menaceAttackerIds.flatMap((attackerId) => {
    const attack = getAttackers(turnState).find((item) => item.cardId === attackerId)
    const attacker = findBattlefieldCard(seats, attackerId)
    if (!attack || !attacker) return []
    const blockerCount = getBlockersForAttack(turnState, attack).length
    const required = minimumBlockersOf(seats, turnState, attacker.card)
    return blockerCount > 0 && blockerCount < required ? [{ ...attack, requiredBlockers: required }] : []
  })[0]
}

export function findUnderblockedSubtypeRequirement(seats, turnState) {
  for (const attack of getAttackers(turnState)) {
    const attacker = findBattlefieldCard(seats, attack.cardId)
    if (!attacker) continue
    const requiredSubtype = seats.flatMap((seat) => seat.battlefieldCards ?? [])
      .map((candidate) => candidate.attachedToCardId === attacker.card.id
        ? candidate.attachedMustBeBlockedBySubtype
        : undefined)
      .find((subtype) => typeof subtype === 'string')
    if (!requiredSubtype) continue
    const defendingSeat = seats.find((seat) => seat.id === attack.defenderSeatId)
    if (!defendingSeat) continue
    const assignedBlockers = getBlockersForAttack(turnState, attack)
      .map((assignment) => findBattlefieldCard(seats, assignment.cardId))
      .filter(Boolean)
    if (assignedBlockers.some((blocker) =>
      hasCreatureSubtype(blocker.card, requiredSubtype, getCharacteristics(blocker.card, seats, turnState)))) {
      continue
    }
    const ableBlocker = (defendingSeat.battlefieldCards ?? []).find((candidate) =>
      hasCreatureSubtype(candidate, requiredSubtype, getCharacteristics(candidate, seats, turnState))
      && canBlockAttacker(seats, turnState, candidate, attacker.card, defendingSeat))
    if (ableBlocker) return attack
  }
  return null
}

export function canDealCombatDamageThisStep(card, seats, turnState) {
  // "<creature> assigns no combat damage this turn" (EF1).
  if (hasKeyword(card, 'Assigns no combat damage', seats, turnState)) return false
  const firstStrike = hasKeyword(card, 'First strike', seats, turnState)
  const doubleStrike = hasKeyword(card, 'Double strike', seats, turnState)
  return turnState.step === 'firstStrikeDamage'
    ? firstStrike || doubleStrike
    : !firstStrike || doubleStrike
}

export function validateCombatKeywordValues(seats, turnState) {
  const requireValue = (card, keyword) => {
    if (hasKeyword(card, keyword, seats, turnState) && getKeywordValue(card, keyword, seats, turnState) === null) {
      return `${card.name} needs a structured ${keyword} value to use its rules.`
    }
    return null
  }
  if (turnState.step === 'declareAttackers') {
    for (const attack of getAttackers(turnState)) {
      const attacker = findBattlefieldCard(seats, attack.cardId)
      if (!attacker) continue
      const error = requireValue(attacker.card, 'Annihilator')
        ?? (/\bMobilize X\b/.test(attacker.card.oracle_text ?? '') ? null : requireValue(attacker.card, 'Mobilize'))
        // B3D: "Firebending X, where X is ..." has no keyword value: the card's own attack trigger adds the mana.
        ?? (/\bFirebending X, where X is\b/.test(attacker.card.oracle_text ?? '') ? null : requireValue(attacker.card, 'Firebending'))
      if (error) return error
    }
  } else if (turnState.step === 'declareBlockers') {
    for (const assignment of getBlockers(turnState)) {
      const attacker = findBattlefieldCard(seats, assignment.attackerId)
      const blocker = findBattlefieldCard(seats, assignment.cardId)
      for (const [card, keywords] of [
        [attacker?.card, ['Afflict', 'Bushido', 'Rampage']],
        [blocker?.card, ['Bushido']],
      ]) {
        if (!card) continue
        for (const keyword of keywords) {
          const error = requireValue(card, keyword)
          if (error) return error
        }
      }
    }
    for (const attack of getAttackers(turnState)) {
      if (getBlockersForAttack(turnState, attack).length > 0) continue
      const attacker = findBattlefieldCard(seats, attack.cardId)
      if (!attacker) continue
      const error = requireValue(attacker.card, 'Frenzy')
      if (error) return error
    }
  } else if (['firstStrikeDamage', 'combatDamage'].includes(turnState.step)) {
    const combatantIds = new Set([
      ...getAttackers(turnState).map((attack) => attack.cardId),
      ...getBlockers(turnState).map((blocker) => blocker.cardId),
    ])
    for (const cardId of combatantIds) {
      const found = findBattlefieldCard(seats, cardId)
      if (!found || !canDealCombatDamageThisStep(found.card, seats, turnState)) continue
      for (const keyword of ['Toxic', 'Poisonous', 'Renown']) {
        const error = requireValue(found.card, keyword)
        if (error) return error
      }
    }
  }
  return null
}

// Magnetic Web: the attacking creatures with magnet counters, while a
// Magnetic Web is on the battlefield.
export function magneticWebAttackerIds(seats, turnState) {
  if (!seats.some((seat) => (seat.battlefieldCards ?? []).some((permanent) =>
    getCardRuleDefinition(permanent)?.combatRules?.magneticWeb === true))) return []
  return getAttackers(turnState).map((attack) => attack.cardId).filter((cardId) =>
    getCounterAmount(findBattlefieldCard(seats, cardId)?.card, 'magnet') > 0)
}

export function updateBlockerCorrectionState(seats, turnState) {
  const underblockedAttack = findUnderblockedMenace(seats, turnState)
    ?? findUnderblockedSubtypeRequirement(seats, turnState)
  turnState.blockerCorrectionRequired = Boolean(underblockedAttack)
  if (underblockedAttack) turnState.prioritySeatId = underblockedAttack.defenderSeatId
}

export function hasFirstStrikeCombatant(seats, turnState) {
  const combatantIds = new Set([
    ...getAttackers(turnState).map((attack) => attack.cardId),
    ...getBlockers(turnState).map((block) => block.cardId),
  ])
  return [...combatantIds].some((cardId) => {
    const found = findBattlefieldCard(seats, cardId)
    return found && (hasKeyword(found.card, 'First strike', seats, turnState)
      || hasKeyword(found.card, 'Double strike', seats, turnState))
  })
}

// The block requirements that last the whole turn ("blocks <this creature>
// this turn if able", MK1); the others end with the combat.
export function blockRequirementsForTurn(turnState) {
  return (turnState.provokeBlockRequirements ?? [])
    .filter((requirement) => requirement.turnNumber === turnState.turnNumber)
}
