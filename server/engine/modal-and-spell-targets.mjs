// B25: targeting and modal-trigger primitives.
import { randomInt } from './random.mjs'
import { restoreSpellCardColors } from '../faces/spell-faces.mjs'
import { publicCardName, publicStackObjectName } from './filters.mjs'

// A targeted trigger names the trigger-target kind that trigger queuing asks
// for; the declared requirements narrow the candidates.
export function triggerTargetKind(target) {
  if (target.orSpell) return 'spellOrPermanent'
  if (target.stackObjectId) return 'stackObject'
  if (target.cardId && target.seatId) return 'anyDamageTarget'
  if (target.seatId) return 'player'
  if (target.zone === 'graveyard') return target.requireCreature ? 'graveyardCreature' : 'graveyardCard'
  if (target.requireLand) return 'land'
  if (target.requirePermanent) return 'permanent'
  return 'creature'
}

const SEAT_SLOTS = [['targetSeat', 'targetSeatId'], ['secondTargetSeat', 'secondTargetSeatId'], ['thirdTargetSeat', 'thirdTargetSeatId']]

function combinations(count, min, max) {
  const sets = []
  for (let mask = 1; mask < 1 << count; mask += 1) {
    const set = Array.from({ length: count }, (_, index) => index).filter((index) => mask & (1 << index))
    if (set.length >= Math.max(1, min) && set.length <= max) sets.push(set)
  }
  return sets.sort((left, right) => left.length - right.length || left.join().localeCompare(right.join()))
}

function renamedSeat(instructions, position) {
  if (position === 0) return structuredClone(instructions)
  const [placeholder, field] = SEAT_SLOTS[position]
  const text = JSON.stringify(instructions).replace(/"targetSeatId"(?!\s*:)/g, `"${field}"`).replaceAll('"targetSeat"', `"${placeholder}"`)
  const renamed = JSON.parse(text)
  for (const instruction of renamed) {
    if (instruction && Object.hasOwn(instruction, 'targetSeatId')) {
      instruction[field] = instruction.targetSeatId
      delete instruction.targetSeatId
    }
    for (const target of instruction?.targets ?? []) if (target.seatId === placeholder) target.requireDifferentTarget = true
  }
  return renamed
}

export function multipleModeCount(modeCount) {
  return Boolean(modeCount) && (modeCount.max > 1 || (modeCount.moreIf?.max ?? 0) > 1)
}

export function triggerModeCombinations(modeCount, modes) {
  const sets = combinations(modes.length, modeCount.min, modeCount.moreIf ? modeCount.moreIf.max : modeCount.max)
  return [...sets.map((set) => ({
    label: set.map((index) => modes[index].label).join(' + ').slice(0, 300),
    ...(modeCount.maxFromEventX === true ? { maxModesFromEventX: set.length } : {}),
    ...(modeCount.moreIf && set.length > modeCount.max ? { condition: structuredClone(modeCount.moreIf.condition) } : {}),
    ...(modeCount.moreIf?.min !== undefined && set.length < modeCount.moreIf.min ? { condition: { not: structuredClone(modeCount.moreIf.condition) } } : {}),
    ...(set.length === 1 && modes[set[0]].targetKind ? { targetKind: modes[set[0]].targetKind } : {}),
    ...(set.length > 1 && set.filter((index) => modes[index].targetKind).length === 1
      ? { targetKind: modes[set.find((index) => modes[index].targetKind)].targetKind } : {}),
    instructions: set.flatMap((index, position) => {
      if (set.length === 1 && JSON.stringify(modes[index].instructions).includes('"secondTargetCard"')) {
        return JSON.parse(JSON.stringify(modes[index].instructions).replaceAll('"secondTargetCardId"', '"targetCardId"')
          .replaceAll('"secondTargetCard"', '"targetCard"'))
      }
      const instructions = modeCount.differentPlayers ? renamedSeat(modes[index].instructions, position)
        : set.length > 1 ? structuredClone(modes[index].instructions) : modes[index].instructions
      if (set.length > 1 && (modeCount.differentPlayers
        || set.filter((other) => modes[other].targetKind).length > 1)) {
        for (const instruction of instructions) for (const target of instruction?.targets ?? []) target.targetGroup = true
      }
      return instructions
    }),
  })), ...(modeCount.min === 0 || modeCount.optional === true ? [{ label: 'Choose no mode', instructions: [] }] : [])]
}
//
// Spell-or-permanent targets (115.1, 115.4): one target slot that takes either a
// spell on the stack or a permanent ("target spell or permanent", "target spell
// or creature", "target spell or nonland permanent an opponent controls"). The
// declaration names both slots, `cardId: 'targetCard'` and `stackObjectId:
// 'targetStackObjectId'`; its plain requirements describe the permanent, and
// `orSpell` the spell (stack requirements, `{}` for any spell). The caster
// chooses one object, as `targets.targetCardId` or `targets.stackObjectId`; the
// program's steps on the other slot do nothing (the slot is unfilled). On
// resolution the chosen object is checked again against its own side (608.2b):
// a spell that has resolved into a permanent is a new object (400.7).

// Whether a declared target is a spell-or-permanent target.
export function spellOrPermanentTarget(target) {
  return Boolean(target) && typeof target === 'object' && target.orSpell !== undefined
    && target.orSpell !== null && typeof target.orSpell === 'object' && !Array.isArray(target.orSpell)
}

// The concrete requirement to check for the chosen object: the spell side for a
// chosen stack object, the permanent side for a chosen card.
export function spellOrPermanentSide(target) {
  const { orSpell, ...rest } = target
  if (typeof target.stackObjectId === 'string' && typeof target.cardId !== 'string') {
    return { ...orSpell, zone: 'stack', stackObjectId: target.stackObjectId }
  }
  const { stackObjectId, ...card } = rest
  if (card.zone === 'stack') delete card.zone
  return card
}

// The check of a declaration's `orSpell`: an error or null. `validRequirement(key, value)` is the target validator's.
export function spellOrPermanentError(target, validRequirement) {
  if (target.orSpell === undefined) return null
  const optionalOne = target.minTargets === 0 && target.maxTargets === 1
  if (!spellOrPermanentTarget(target) || target.cardId !== 'targetCard' || target.stackObjectId !== 'targetStackObjectId'
    || target.seatId !== undefined || target.zone !== undefined
    || (!optionalOne && (target.maxTargets !== undefined || target.minTargets !== undefined))) {
    return 'a spell-or-permanent target takes targetCard and targetStackObjectId and one object'
  }
  for (const [key, value] of Object.entries(target.orSpell)) {
    if (['cardId', 'seatId', 'stackObjectId', 'zone', 'orSpell', 'minTargets', 'maxTargets'].includes(key) || !validRequirement(key, value)) {
      return `invalid spell requirement ${key}`
    }
  }
  return null
}

// 400.7a: a color a resolving permanent spell was given on the stack stays with the permanent it becomes.
export function carriedSpellColorEffect(stackObject, card, turnState) {
  const cardId = card?.id
  if (stackObject?.kind !== 'spell' || !Array.isArray(stackObject.colorOverride) || typeof cardId !== 'string') return null
  restoreSpellCardColors(card)
  const timestamp = turnState.nextEffectTimestamp ?? 1
  turnState.nextEffectTimestamp = timestamp + 1
  return { id: `spell-color:${cardId}:${timestamp}`, targetCardId: cardId, duration: stackObject.colorOverrideDuration ?? 'permanent', layer: 'color',
    operation: { type: 'setColors', colors: [...stackObject.colorOverride] }, timestamp }
}

// A triggered or activated ability on the stack whose one declared target is a spell-or-permanent target: the instruction's
// index and the declaration, or null.
export function spellOrPermanentDeclaration(stackObject) {
  const instructions = Array.isArray(stackObject?.instructions) ? stackObject.instructions : []
  for (const [index, instruction] of instructions.entries()) {
    if (instruction?.type !== 'effectProgram') continue
    const declared = (instruction.targets ?? []).find(spellOrPermanentTarget)
    if (declared && instruction.targetCardId === 'targetCard' && instruction.targetStackObjectId === 'targetStackObject') return { index, declared }
  }
  return null
}

// The target request of such a trigger as it goes on the stack (603.3d: none legal, it is removed): the permanents that are
// legal for the permanent side and the other objects on the stack legal for the spell side.
export function spellOrPermanentTriggerRequest(seats, turnState, stackObject, isLegal) {
  const found = spellOrPermanentDeclaration(stackObject)
  if (!found) return null
  const { cardId: _card, stackObjectId: _stack, ...requirements } = found.declared
  const cards = seats.flatMap((seat) => (seat.battlefieldCards ?? []).filter((card) => isLegal({ ...requirements, cardId: card.id }))
    .map((card) => ({ id: card.id, name: publicCardName(card), seatId: seat.id })))
  const spells = (turnState.stack ?? []).filter((item) => item.id !== stackObject.id && isLegal({ ...requirements, stackObjectId: item.id }))
    .map((item) => ({ id: item.id, name: publicStackObjectName(item), seatId: item.controllerSeatId }))
  const optional = found.declared.minTargets === 0
  if (cards.length + spells.length === 0) {
    if (!optional) return { remove: true }
    stackObject.instructions = stackObject.instructions.map((item, index) => {
      if (index !== found.index || !item) return item
      const copy = { ...item }
      delete copy.targetCardId
      delete copy.targetStackObjectId
      return copy
    })
    stackObject.targets = []
    return null
  }
  return {
    request: {
      instructionIndex: found.index,
      targetKind: 'spellOrPermanent',
      ...(optional ? { optionalSelection: true } : {}),
      candidateCards: cards.slice(0, 200),
      candidateStackObjects: spells.slice(0, 200),
    },
  }
}

// The chosen target of such a request: the concrete target with the instructions' slots filled, or an error.
export function applySpellOrPermanentTriggerTarget(seats, turnState, stackObject, request, value, isLegal) {
  const found = spellOrPermanentDeclaration(stackObject)
  if (!found) return { error: 'The target choice is no longer available.' }
  const { cardId: _card, stackObjectId: _stack, ...requirements } = found.declared
  const spell = request.candidateStackObjects?.some((candidate) => candidate.id === value) === true
  const permanent = !spell && request.candidateCards?.some((candidate) => candidate.id === value) === true
  const target = spell && value !== stackObject.id ? { ...requirements, stackObjectId: value } : permanent ? { ...requirements, cardId: value } : null
  if (!target || !isLegal(target)) return { error: 'Choose a legal target for this ability.' }
  stackObject.instructions = stackObject.instructions.map((item, index) => index !== found.index ? item : {
    ...item, targetCardId: permanent ? value : undefined, targetStackObjectId: spell ? value : undefined })
  for (const item of stackObject.instructions) {
    if (item && item.targetCardId === undefined) delete item.targetCardId
    if (item && item.targetStackObjectId === undefined) delete item.targetStackObjectId
  }
  stackObject.targets = [target]
  return { target }
}

// "Choose one at random" on a modal trigger (`modesAtRandom: true`, 700.2): the mode is chosen at random as the trigger is
// put on the stack. `{ unless: <condition> }`: "If <condition>, you choose one instead" (checked then too).
export function modesAtRandomError(ability, checkCondition) {
  const value = ability.modesAtRandom
  if (value === undefined) return null
  if (!['triggered', 'chapter'].includes(ability.kind) || !Array.isArray(ability.modes) || ability.modeCount !== undefined || ability.modesNotChosen !== undefined) {
    return 'expected a "choose one" trigger with modes'
  }
  if (value === true) return null
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length !== 1 || value.unless === undefined) {
    return 'expected true or { unless }'
  }
  return checkCondition(value.unless)
}

// The trigger's modes as it is put on the stack: one at random (node:crypto, as coin flips), unless the condition holds.
export function modesChosenAtRandom(modes, modesAtRandom, holds, pick = randomInt) {
  if (!modesAtRandom || !Array.isArray(modes) || modes.length === 0) return modes
  if (modesAtRandom !== true && holds(modesAtRandom.unless)) return modes
  return [modes[pick(modes.length)]]
}

// "When you do, choose one —" (603.12, 603.3c): a reflexive trigger's modes (authored as a trigger's: { label, targets?, effect }),
// stored with the delayed trigger as the choices it offers: one per mode, or each allowed set for a mode count above one.
export function reflexiveTriggerModes(modes, modeCount) {
  const listed = modes.map((mode) => ({ label: String(mode.label ?? 'Mode').slice(0, 200), instructions: structuredClone(mode.effect ?? []),
    ...(Array.isArray(mode.targets) && mode.targets.length === 1 ? { targetKind: triggerTargetKind(mode.targets[0]) } : {}) }))
  if (modeCount && multipleModeCount(modeCount)) return triggerModeCombinations(modeCount, listed)
  return modeCount?.min === 0 ? [...listed, { label: 'Choose no mode', instructions: [] }] : listed
}

// The modes of a fired reflexive trigger: each mode's programs get the bindings of the step that created it ("the exiled card").
export function delayedTriggerModes(trigger) {
  return trigger.modes.map((mode) => ({ ...mode, instructions: (mode.instructions ?? []).map((instruction) => instruction?.type === 'effectProgram'
    ? { ...instruction, bindings: { ...structuredClone(trigger.bindings ?? {}), ...(instruction.bindings ?? {}) } } : instruction) }))
}
