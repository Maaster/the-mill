// B11: Equip & Crew statics, granted equip/crew, instant-speed equip, and first-equip-free helpers.
// Owned exclusively by B11; wired via localized hooks in rules-casting.mjs and rules-characteristics.mjs.

import { matchesObject } from './filters.mjs'
import { evaluateCondition } from './quantities.mjs'
import { hasLostAllAbilities } from '../rules-characteristics.mjs'

const FIRST_EQUIP_SYMBOL = Symbol.for('mtg.b11.firstEquipCount')

// RV46R (613.1f): a permanent that lost all abilities gives no equip or crew ability, and no permission or reduction for equipping.
const permanentsWithAbilities = (seat, seats, turnState) =>
  (seat.battlefieldCards ?? []).filter((permanent) => !hasLostAllAbilities(permanent, seats, turnState))

function makeOwnerContext(seats, turnState, ownerSeatId, sourceCardId) {
  return {
    seats,
    turnState,
    events: [],
    bindings: {},
    subject: null,
    stackObject: { controllerSeatId: ownerSeatId, sourceCardId },
  }
}

export function isPermanentCantCrew(characteristics) {
  return characteristics?.cantCrew === true
}

export function isPermanentCantBeEquipped(characteristics) {
  return characteristics?.cantBeEquipped === true
}

export function getPermanentTapPowerForAbility(card, characteristics, abilityName, getCardRuleDefinition) {
  if (!card || !characteristics || !Number.isSafeInteger(characteristics.power)) return null
  const valueChanges = (characteristics.tapPowerValues ?? []).filter((change) =>
    Array.isArray(change?.abilities) && change.abilities.includes(abilityName))
  const baseValue = valueChanges.some((change) => change.toughness === true) && Number.isSafeInteger(characteristics.toughness)
    ? characteristics.toughness
    : characteristics.power
  const multiplier = valueChanges.reduce(
    (product, change) => product * (Number.isSafeInteger(change.multiplier) ? change.multiplier : 1),
    1,
  )
  const countedValue = baseValue * multiplier
  const bonus = valueChanges.reduce((sum, change) => sum + (change.bonus ?? 0), 0)
    + (abilityName === 'crew' && Number.isSafeInteger(card.crewPowerBonus)
      ? card.crewPowerBonus
      : abilityName === 'saddle' && typeof getCardRuleDefinition === 'function'
        ? (getCardRuleDefinition(card)?.saddlePowerBonus ?? 0)
        : 0)
  return countedValue + bonus
}

// Returns granted equip ability descriptors `{ manaCost, targetSubtype?, granted: true }` for `card`.
export function getGrantedEquipCosts(seats, turnState, actorSeatId, card, getCardRuleDefinition) {
  const seat = seats.find((candidate) => candidate.id === actorSeatId)
  if (!seat) return []
  const granted = []
  for (const permanent of permanentsWithAbilities(seat, seats, turnState)) {
    for (const entry of getCardRuleDefinition(permanent)?.grantEquips ?? []) {
      const ctx = makeOwnerContext(seats, turnState, actorSeatId, permanent.id)
      if (entry.condition !== undefined && evaluateCondition(ctx, entry.condition) !== true) continue
      if (entry.filter !== undefined && !matchesObject(ctx, card, seat, entry.filter)) continue
      granted.push({
        manaCost: structuredClone(entry.mana),
        ...(entry.subtype ? { targetSubtype: entry.subtype } : {}),
        granted: true,
      })
    }
  }
  return granted
}

// Returns granted crew numbers `[1, 2, ...]` for `card` (e.g. Astor crew 1, Kotori crew 2).
export function getGrantedCrewValues(seats, turnState, actorSeatId, card, getCardRuleDefinition) {
  const seat = seats.find((candidate) => candidate.id === actorSeatId)
  if (!seat) return []
  const values = []
  const exits = Number.isSafeInteger(card?.battlefieldExits) ? card.battlefieldExits : 0
  for (const temp of card?.temporaryCrewGrants ?? []) {
    if (temp && Number.isSafeInteger(temp.amount) && temp.amount >= 1
      && (temp.exitsAtGrant === undefined || temp.exitsAtGrant === exits)
      && (temp.untilTurnNumber === undefined || temp.untilTurnNumber >= (turnState?.turnNumber ?? 0))) {
      values.push(temp.amount)
    }
  }
  for (const permanent of permanentsWithAbilities(seat, seats, turnState)) {
    for (const entry of getCardRuleDefinition(permanent)?.grantCrews ?? []) {
      const ctx = makeOwnerContext(seats, turnState, actorSeatId, permanent.id)
      if (entry.condition !== undefined && evaluateCondition(ctx, entry.condition) !== true) continue
      if (entry.filter !== undefined && !matchesObject(ctx, card, seat, entry.filter)) continue
      if (Number.isSafeInteger(entry.amount) && entry.amount >= 1) values.push(entry.amount)
    }
  }
  return values
}

// MBC: granted saddle numbers `[1, 2, ...]` for `card` (e.g. Jandor, Fortuned Traveler saddle 2).
export function getGrantedSaddleValues(seats, turnState, actorSeatId, card, getCardRuleDefinition) {
  const seat = seats.find((candidate) => candidate.id === actorSeatId)
  if (!seat) return []
  const values = []
  for (const permanent of permanentsWithAbilities(seat, seats, turnState)) {
    for (const entry of getCardRuleDefinition(permanent)?.grantSaddles ?? []) {
      const ctx = makeOwnerContext(seats, turnState, actorSeatId, permanent.id)
      if (entry.condition !== undefined && evaluateCondition(ctx, entry.condition) !== true) continue
      if (entry.filter !== undefined && !matchesObject(ctx, card, seat, entry.filter)) continue
      if (Number.isSafeInteger(entry.amount) && entry.amount >= 1) values.push(entry.amount)
    }
  }
  return values
}

// Whether `actorSeatId` may activate equip abilities as though they had flash (Forge Anew).
export function hasEquipAsInstant(seats, turnState, actorSeatId, getCardRuleDefinition) {
  const seat = seats.find((candidate) => candidate.id === actorSeatId)
  if (!seat) return false
  for (const permanent of permanentsWithAbilities(seat, seats, turnState)) {
    for (const entry of getCardRuleDefinition(permanent)?.equipAsInstants ?? []) {
      if (entry.duringYourTurn === true && turnState.activeSeatId !== actorSeatId) continue
      const ctx = makeOwnerContext(seats, turnState, actorSeatId, permanent.id)
      if (entry.condition !== undefined && evaluateCondition(ctx, entry.condition) !== true) continue
      return true
    }
  }
  return false
}

export function getEquipsActivatedThisTurn(turnState, actorSeatId) {
  const tracker = turnState[FIRST_EQUIP_SYMBOL]
  if (!tracker || tracker.turnNumber !== turnState.turnNumber) return 0
  return tracker.counts.get(actorSeatId) ?? 0
}

export function recordEquipActivatedThisTurn(turnState, actorSeatId) {
  let tracker = turnState[FIRST_EQUIP_SYMBOL]
  if (!tracker || tracker.turnNumber !== turnState.turnNumber) {
    tracker = { turnNumber: turnState.turnNumber, counts: new Map() }
    Object.defineProperty(turnState, FIRST_EQUIP_SYMBOL, {
      value: tracker,
      writable: true,
      configurable: true,
      enumerable: true,
    })
  }
  tracker.counts.set(actorSeatId, (tracker.counts.get(actorSeatId) ?? 0) + 1)
}

// Whether `actorSeatId` may pay {0} for their first equip activation this turn (Forge Anew, Bruenor, Kíli).
export function canUseFirstEquipFree(seats, turnState, actorSeatId, getCardRuleDefinition) {
  if (getEquipsActivatedThisTurn(turnState, actorSeatId) > 0) return false
  const seat = seats.find((candidate) => candidate.id === actorSeatId)
  if (!seat) return false
  for (const permanent of permanentsWithAbilities(seat, seats, turnState)) {
    for (const entry of getCardRuleDefinition(permanent)?.firstEquipFrees ?? []) {
      if (entry.duringYourTurn === true && turnState.activeSeatId !== actorSeatId) continue
      const ctx = makeOwnerContext(seats, turnState, actorSeatId, permanent.id)
      if (entry.condition !== undefined && evaluateCondition(ctx, entry.condition) !== true) continue
      return true
    }
  }
  return false
}

// Equip cost reductions from permanents attached to `equipTarget` with `targetsAttached: true` (Strong Back).
export function getAttachedEquipCostReduction(seats, turnState, seat, equipTarget, getCardRuleDefinition) {
  if (!seat || !equipTarget) return 0
  let total = 0
  for (const permanent of permanentsWithAbilities(seat, seats, turnState)) {
    if (permanent.attachedToCardId !== equipTarget.id) continue
    for (const reduction of getCardRuleDefinition(permanent)?.equipCostReductions ?? []) {
      if (reduction.targetsAttached !== true) continue
      const ctx = makeOwnerContext(seats, turnState, seat.id, permanent.id)
      if (reduction.condition !== undefined && evaluateCondition(ctx, reduction.condition) !== true) continue
      if (Number.isSafeInteger(reduction.generic) && reduction.generic > 0) total += reduction.generic
    }
  }
  return total
}
