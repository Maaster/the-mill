// New targets for an object on the stack: a copy's (707.10c, rules-resolution.mjs) and another spell's or ability's
// (115.7, engine/ops/change-targets.mjs). Both offer the same candidates and replace a target the same way:
// - the slot that names the target, also a third to fifth slot or a counted list, and only that target's when two targets
//   are the same object;
// - "any target" may become a player or a permanent, "target spell or permanent" a spell or a permanent;
// - a target tied to the changed one ("target creature that player controls") is tied to the new one. The change is offered
//   only when each target tied to it still has a legal choice;
// - the new target is the object it is now (400.7).

import { findBattlefieldCard } from '../rules-characteristics.mjs'
import { getCardSpellDefinition } from '../card-rules.mjs'
import { isLegalTarget, sourceWithAnnouncedX, targetIdentity } from '../rules-targeting.mjs'
import { spellOrPermanentTarget } from './modal-and-spell-targets.mjs'
import { publicCardName, publicStackObjectName } from './filters.mjs'
import { noteTargetExits } from './target-groups.mjs'

const SLOTS = {
  card: { single: ['targetCardId', 'secondTargetCardId', 'thirdTargetCardId', 'fourthTargetCardId', 'fifthTargetCardId'],
    list: ['targetCardIds', 'secondTargetCardIds', 'thirdTargetCardIds'] },
  seat: { single: ['targetSeatId', 'secondTargetSeatId', 'thirdTargetSeatId'], list: ['targetSeatIds'] },
  stack: { single: ['targetStackObjectId', 'stackObjectId'], list: ['targetStackObjectIds'] },
}
const ID_FIELD = { card: 'cardId', seat: 'seatId', stack: 'stackObjectId' }

export function targetKindOf(target) {
  return typeof target?.cardId === 'string' ? 'card' : target?.seatId !== undefined ? 'seat'
    : typeof target?.stackObjectId === 'string' ? 'stack' : null
}
function requirementsOf(target) {
  const { cardId: _card, seatId: _seat, stackObjectId: _stack, targetBattlefieldExits: _exits, ...requirements } = target
  return requirements
}

// A target that may be either a permanent or a player: "any target", "target player or planeswalker" (one declared target
// naming both slots), and the legacy "creature or player" spells. Counted lists keep their kind.
function permanentOrPlayer(object, target) {
  if (target.zone !== undefined) return false
  if (target.requireAnyDamageTarget === true) return true
  const declaresBoth = (object.instructions ?? []).some((instruction) => instruction?.type === 'effectProgram'
    && !Array.isArray(instruction.targetCardIds) && !Array.isArray(instruction.targetSeatIds)
    && (instruction.targets ?? []).some((declared) => declared.cardId === 'targetCard' && declared.seatId === 'targetSeat')
    && (typeof target.cardId === 'string' ? instruction.targetCardId === target.cardId : instruction.targetSeatId === target.seatId))
  if (declaresBoth) return true
  return object.kind === 'spell' && Boolean(object.cardSnapshot)
    && getCardSpellDefinition(object.cardSnapshot)?.targetKind === 'creatureOrPlayer'
}

// The kinds of object a target may become.
function kindsFor(object, target) {
  const kind = targetKindOf(target)
  if (kind !== 'seat' && spellOrPermanentTarget(target)) return ['card', 'stack']
  return (kind === 'card' || kind === 'seat') && permanentOrPlayer(object, target) ? ['card', 'seat'] : [kind]
}

function legal(seats, turnState, object, target) {
  return isLegalTarget(seats, turnState, target, object.controllerSeatId, sourceWithAnnouncedX(object.cardSnapshot, object.xValue))
}

function replaceId(value, from, to) {
  if (Array.isArray(value)) return value.map((entry) => replaceId(entry, from, to))
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, replaceId(entry, from, to)]))
  return value === from ? to : value
}

// The targets with `next` at `index`, the others tied to the new one: { targets, tied } (the indexes of the tied targets).
function withNewTarget(seats, targets, index, next) {
  const old = targets[index]
  const tied = []
  const controllerSeatId = typeof next.cardId === 'string' ? findBattlefieldCard(seats, next.cardId)?.seat.id : undefined
  const changed = targets.map((other, otherIndex) => {
    if (otherIndex === index) return next
    let result = other
    if (typeof old.cardId === 'string') {
      for (const key of ['requireControllerOfCardId', 'requireOtherControllerOfCardId']) {
        if (other[key] !== old.cardId) continue
        const { [key]: _old, relatedControllerSeatId: _seat, ...rest } = result
        result = typeof next.cardId === 'string' ? { ...rest, [key]: next.cardId, relatedControllerSeatId: controllerSeatId }
          : { ...rest, requireControllerSeatId: next.seatId, relatedSeatTarget: true }
      }
      if (Array.isArray(other.requireDifferentControllerFrom) && other.requireDifferentControllerFrom.includes(old.cardId) && typeof next.cardId === 'string') {
        result = { ...result, requireDifferentControllerFrom: replaceId(other.requireDifferentControllerFrom, old.cardId, next.cardId) }
      }
      if (other.where && typeof next.cardId === 'string' && JSON.stringify(other.where).includes(JSON.stringify(old.cardId))) {
        result = { ...result, where: replaceId(other.where, old.cardId, next.cardId) }
      }
    } else if (Number.isSafeInteger(old.seatId) && other.relatedSeatTarget === true) {
      if (other.requireControllerSeatId === old.seatId) {
        const { requireControllerSeatId: _seat, relatedSeatTarget: _related, ...rest } = other
        result = Number.isSafeInteger(next.seatId) ? { ...other, requireControllerSeatId: next.seatId }
          : { ...rest, requireControllerOfCardId: next.cardId, relatedControllerSeatId: controllerSeatId }
      }
      if (other.requireGraveyardOwnerSeatId === old.seatId && Number.isSafeInteger(next.seatId)) result = { ...result, requireGraveyardOwnerSeatId: next.seatId }
    }
    if (result !== other) tied.push(otherIndex)
    return result
  })
  return { targets: changed, tied }
}

function objectsOfKind(seats, turnState, object, target, kind) {
  if (kind === 'stack') {
    // A spell or ability can't target itself (115.5).
    return (turnState.stack ?? []).filter((item) => item.id !== object.id && typeof item.id === 'string' && item.id.length <= 64)
      .map((item) => ({ id: item.id, label: publicStackObjectName(item) }))
  }
  if (kind === 'seat') return seats.filter((seat) => seat.resumeToken && !seat.isEliminated)
    .map((seat) => ({ id: seat.id, label: seat.playerName?.trim() || seat.name?.trim() || `Player ${seat.id}` }))
  const zones = target.zone === 'graveyard' ? ['graveyardCards'] : target.zone === 'exile' ? ['exileCards'] : ['battlefieldCards']
  return seats.filter((seat) => !seat.isEliminated).flatMap((seat) => zones.flatMap((zone) => seat[zone] ?? []))
    .filter((card) => typeof card.id === 'string' && card.id.length <= 64).map((card) => ({ id: card.id, label: publicCardName(card) }))
}

const signature = (target) => JSON.stringify(requirementsOf(target))
// Targets chosen for one "target" word, or for "another target", are different objects (115.3).
const mustDiffer = (target, other) => signature(target) === signature(other) || target.requireDistinctTarget === true || other.requireDistinctTarget === true

// The other legal choices for target `index`: [{ kind, id, label, target }]. `distinct`: no object that is another of its targets.
export function newTargetCandidates(seats, turnState, object, index, { distinct = false } = {}) {
  const targets = object.targets ?? []
  const target = targets[index]
  if (!target || targetKindOf(target) === null) return []
  const requirements = requirementsOf(target)
  // A requirement about a target asked later waits for that one.
  const later = targets.slice(index + 1)
  const waits = ['requireControllerOfCardId', 'requireOtherControllerOfCardId'].filter((key) => target[key] !== undefined && later.some((other) => other.cardId === target[key]))
  const taken = new Set(targets.filter((other, otherIndex) => otherIndex !== index && (distinct || mustDiffer(target, other))).map(targetIdentity).filter(Boolean))
  const own = targetIdentity(target)
  const leavesChoices = (next) => {
    const { targets: changed, tied } = withNewTarget(seats, targets, index, next)
    return tied.every((otherIndex) => {
      const other = changed[otherIndex]
      if (otherIndex < index) return legal(seats, turnState, object, other)
      const needed = tied.filter((entry) => entry > index && signature(changed[entry]) === signature(other)).length
      return kindsFor(object, other).flatMap((kind) => objectsOfKind(seats, turnState, object, other, kind).map(({ id }) => ({ ...requirementsOf(other), [ID_FIELD[kind]]: id })))
        .filter((candidate) => !(mustDiffer(other, next) && targetIdentity(candidate) === targetIdentity(next)) && legal(seats, turnState, object, candidate)).length >= needed
    })
  }
  return kindsFor(object, target).flatMap((kind) => objectsOfKind(seats, turnState, object, target, kind).flatMap(({ id, label }) => {
    const next = { ...requirements, [ID_FIELD[kind]]: id }
    const identity = targetIdentity(next)
    if (identity === own || taken.has(identity)) return []
    const checked = waits.length === 0 ? next : Object.fromEntries(Object.entries(next).filter(([key]) => !waits.includes(key)))
    return legal(seats, turnState, object, checked) && leavesChoices(next) ? [{ kind, id, label, target: next }] : []
  }))
}

// The same for a copy's choice: each with the value the player answers, the id alone for the target's own kind of object and
// '<kind>:<id>' for another one.
export function copyTargetOptions(seats, turnState, copy, index) {
  const own = targetKindOf(copy.targets?.[index])
  return newTargetCandidates(seats, turnState, copy, index).map((option) => ({ ...option, value: option.kind === own ? String(option.id) : `${option.kind}:${option.id}` }))
}

// Whether the object's targets are asked one after the other: what one may become depends on the others.
export function targetsDependOnEachOther(targets) {
  return targets.some((target, index) => target.requireControllerOfCardId !== undefined || target.requireOtherControllerOfCardId !== undefined
    || target.relatedSeatTarget === true || targets.some((other, otherIndex) => otherIndex > index && mustDiffer(target, other)))
}

// Where the instructions name `value` in a slot of `kind`: [{ holder, field, rank, instruction }].
function slotPlaces(instructions, kind, value) {
  const places = []
  const { single, list } = SLOTS[kind]
  const visit = (node, instruction) => {
    if (Array.isArray(node)) { for (const entry of node) visit(entry, instruction); return }
    if (!node || typeof node !== 'object') return
    for (const [key, nested] of Object.entries(node)) {
      const slot = single.indexOf(key)
      const listed = list.indexOf(key)
      // (A declared stack target still unfilled is named by its placeholder.)
      if (slot >= 0 && (nested === value || value === 'targetStackObjectId' && nested === 'targetStackObject')) places.push({ holder: node, field: key, rank: slot * 2, instruction })
      else if (listed >= 0 && Array.isArray(nested)) {
        if (nested.includes(value)) places.push({ holder: node, field: key, rank: listed * 2 + 1, instruction })
      } else visit(nested, instruction)
    }
  }
  for (const [index, instruction] of (instructions ?? []).entries()) visit(instruction, index)
  return places
}

// Replace target `index` of the object with `next`, also in its instructions. Returns the indexes of the targets tied to it.
export function replaceTarget(seats, object, index, next) {
  const old = object.targets[index]
  const from = targetKindOf(old)
  const to = targetKindOf(next)
  const oldId = old[ID_FIELD[from]]
  const newId = next[ID_FIELD[to]]
  let places = slotPlaces(object.instructions, from, oldId)
  // Two targets that are the same object: this one's slot only.
  const same = object.targets.flatMap((target, otherIndex) => targetIdentity(target) === targetIdentity(old) ? [otherIndex] : [])
  if (same.length > 1) {
    const order = same.indexOf(index)
    const ranks = [...new Set(places.map((place) => place.rank))].sort((a, b) => a - b)
    const holders = [...new Set(places.map((place) => place.instruction))]
    if (ranks.length >= same.length) places = places.filter((place) => place.rank === ranks[order])
    else if (holders.length >= same.length) places = places.filter((place) => place.instruction === holders[order])
  }
  for (const { holder, field, rank } of places) {
    if (from === to) holder[field] = Array.isArray(holder[field]) ? holder[field].map((entry) => entry === oldId ? newId : entry) : newId
    else if (rank % 2 === 0) {
      // The other kind of object fills the slot pair's other field.
      delete holder[field]
      holder[SLOTS[to].single[rank / 2]] = newId
      if (from === 'seat' && rank === 0) holder.targetSeatId = 'targetSeat'
    }
  }
  const { targets, tied } = withNewTarget(seats, object.targets, index, next)
  object.targets = targets
  if (object.targetExitCounts && from === 'card' && !targets.some((target) => target.cardId === oldId)) {
    const { [oldId]: _left, ...counts } = object.targetExitCounts
    object.targetExitCounts = counts
  }
  noteTargetExits(seats, object)
  return tied
}
