// Copying spells and abilities on the stack. Shared by the legacy executors
// and the effect engine.

import { randomUUID } from 'node:crypto'
import { cardHasRule } from '../card-rules/surfaces.mjs'
import { getRuntimeArray } from '../rules-state.mjs'
import { restoreSpellCardColors } from '../faces/spell-faces.mjs'

// Replace every `field: oldValue` in a copy's instructions with newValue
// (the copy's new target).
export function replaceStackTargetReference(value, field, oldValue, newValue) {
  if (Array.isArray(value)) {
    for (const item of value) replaceStackTargetReference(item, field, oldValue, newValue)
    return
  }
  if (!value || typeof value !== 'object') return
  for (const [key, nested] of Object.entries(value)) {
    if (key === field && nested === oldValue) value[key] = newValue
    else replaceStackTargetReference(nested, field, oldValue, newValue)
  }
}

// Twinning Staff: copying a spell makes one more copy.
export function controlsTwinningStaff(seats, seatId, turnState = null) {
  return seats.some((seat) => seat.id === seatId
    && (seat.battlefieldCards ?? []).some((card) =>
      cardHasRule(card, 'copiesSpellsAnAdditionalTime', seats, turnState) === true))
}

function stripLegendarySupertype(cardSnapshot) {
  if (!cardSnapshot || typeof cardSnapshot !== 'object') return
  const strip = (typeLine) => typeof typeLine === 'string'
    ? typeLine.replace(/\bLegendary\s+/gi, '').replace(/\s+\bLegendary\b/gi, '').replace(/\s{2,}/g, ' ').trim()
    : typeLine
  if (typeof cardSnapshot.type_line === 'string') cardSnapshot.type_line = strip(cardSnapshot.type_line)
  if (Array.isArray(cardSnapshot.card_faces)) {
    for (const face of cardSnapshot.card_faces) {
      if (face && typeof face.type_line === 'string') face.type_line = strip(face.type_line)
    }
  }
}

// Put copies of the stack object described by
// `instruction.sourceStackObjectSnapshot` on the stack under the
// controller's control (`copyCount`, default one, two with Twinning Staff
// for spells; `mayChooseNewTargets`). Moved unchanged from the legacy
// `copyStackObject` executor.
export function grantCantBeCountered(spell) {
  if (!spell?.cardSnapshot || spell.cardSnapshot.cantBeCountered === true) return
  Object.assign(spell.cardSnapshot, { cantBeCountered: true, cantBeCounteredByEffect: true })
}
function withoutGrantedCantBeCountered(cardSnapshot) {
  if (cardSnapshot?.cantBeCounteredByEffect !== true) return
  delete cardSnapshot.cantBeCountered
  delete cardSnapshot.cantBeCounteredByEffect
}
export function copyStackObjectForRules(seats, turnState, stackObject, instruction, events) {
  let source = instruction.sourceStackObjectSnapshot
  // RV43S: the snapshot of an activated ability was taken before its targets were put on it: the ability as it is now on the
  // stack, or as it last was there (707.10, 608.2h).
  if (source?.kind === 'activatedAbility' && typeof source.id === 'string') {
    source = (turnState.stack ?? []).find((item) => item.id === source.id)
      ?? (turnState.lastKnownInformation ?? []).findLast((entry) => entry.cardId === source.id)?.stackObject ?? source
  }
  // A12 / P6.5B: "This spell/ability can't be copied": an effect that would copy it makes no copy.
  if (source?.cantBeCopied === true || (source?.kind === 'spell' && source.cardSnapshot?.cantBeCopied === true)) return
  const stack = getRuntimeArray(turnState, 'stack')
  // The costs paid for the spell are copied (707.10): its gift is promised to the same opponent again, its awaken counters are put again.
  const copiedInstructions = source.copyInstructionTemplates ?? source.instructions ?? []
  const cardSnapshot = source.cardSnapshot ? restoreSpellCardColors(structuredClone(source.cardSnapshot)) : undefined
  if (cardSnapshot) {
    // RV43S: "can't be countered" an effect gave the original isn't copied (707.2).
    withoutGrantedCantBeCountered(cardSnapshot)
    if (source.permanentType) {
      cardSnapshot.id = randomUUID()
      cardSnapshot.ownerSeatId = stackObject.controllerSeatId
      cardSnapshot.isToken = true
    }
    if (instruction.nonlegendary === true) stripLegendarySupertype(cardSnapshot)
    if (Number.isSafeInteger(instruction.startingLoyalty)) cardSnapshot.loyalty = String(instruction.startingLoyalty)
  }
  const copyCount = instruction.copyCount
    ?? (source.kind === 'spell' && controlsTwinningStaff(seats, stackObject.controllerSeatId) ? 2 : 1)
  for (let index = 0; index < copyCount; index += 1) {
    const copyCardSnapshot = cardSnapshot ? structuredClone(cardSnapshot) : undefined
    if (copyCardSnapshot && source.permanentType) {
      copyCardSnapshot.id = randomUUID()
      copyCardSnapshot.ownerSeatId = stackObject.controllerSeatId
      copyCardSnapshot.isToken = true
    }
    const copy = {
      id: randomUUID(),
      kind: source.kind,
      controllerSeatId: stackObject.controllerSeatId,
      sourceCardId: source.sourceCardId,
      ownerSeatId: source.permanentType
        ? stackObject.controllerSeatId
        : source.ownerSeatId,
      label: `${source.label ?? 'Stack object'} copy`,
      targets: structuredClone(source.targets ?? []),
      instructions: structuredClone(copiedInstructions),
      ...(copyCardSnapshot ? { cardSnapshot: copyCardSnapshot } : {}),
      ...(source.permanentType ? { permanentType: source.permanentType } : {}),
      ...(source.kind === 'spell' ? { spellCopy: true } : { abilityCopy: true }),
      ...paidCostFields(source),
      ...(source.kind !== 'spell' && source.xValue !== undefined ? { xValue: source.xValue } : {}),
      // A12: "the copy gains haste and 'At the beginning of the end step, sacrifice this token'" (a permanent spell's copy).
      ...(source.permanentType && instruction.grantHaste === true ? { landManaGrantedHaste: true } : {}),
      ...(source.permanentType && instruction.sacrificeAtEndStep === true ? { copySacrificeAtEndStep: true } : {}),
      ...(instruction.mayChooseNewTargets === true && hasDeclaredTargets(source)
        ? { copyTargetSelectionPending: true, copyTargetIndex: 0 }
        : {}),
    }
    stack.push(copy)
    if (copy.kind === 'spell') {
      events.push({
        type: 'spell-copied',
        seatId: copy.controllerSeatId,
        sourceCardId: copy.sourceCardId,
        stackObjectId: copy.id,
        targetCardIds: (copy.targets ?? [])
          .flatMap((target) => typeof target.cardId === 'string' ? [target.cardId] : []),
        spellType: copy.cardSnapshot?.type_line ?? '',
        spellColors: copy.cardSnapshot?.colors ?? [],
      })
    }
  }
}

// RV43: a copy reads the objects that paid the original's costs (707.10: "the copy uses the same values" for the choices and
// payments made as it was put on the stack; Fling's sacrificed creature, Nahiri's Wrath's discarded cards).
function paidCostFields(source) {
  return {
    // (Its targets are the objects the original targeted: 400.7, engine/target-exits.mjs.)
    ...(source.targetExitCounts ? { targetExitCounts: { ...source.targetExitCounts } } : {}),
    ...(Array.isArray(source.paidCosts) ? { paidCosts: structuredClone(source.paidCosts) } : {}),
    ...(Number.isSafeInteger(source.paidCostObjectCount) ? { paidCostObjectCount: source.paidCostObjectCount } : {}),
    ...(Array.isArray(source.paidOptionalCosts) ? { paidOptionalCosts: [...source.paidOptionalCosts] } : {}),
  }
}

// Whether a copy may have new targets: its instructions declare them, or (RV42) it is an Aura spell with its one target (303.4a).
function hasDeclaredTargets(source) {
  return source.instructions?.length > 0 || Boolean(source.permanentType) && source.targets?.length > 0
}

// Copy a spell on the stack (`sourceStackObjectId`) `count` times under its
// controller; Twinning Staff adds one copy whose targets are chosen anew.
// Moved unchanged from rules-instructions.mjs.
export function copySpellForRules(seats, turnState, stackObject, instruction, events) {
  // ED4: a spell that left the stack (countered in response to its Replicate or
  // Storm trigger) is copied as it last existed on the stack (707.10).
  const source = turnState.stack?.find((item) => item.id === instruction.sourceStackObjectId)
    ?? (turnState.lastKnownInformation ?? []).find((entry) => entry.cardId === instruction.sourceStackObjectId
      && entry.stackObject)?.stackObject
  if (!source || source.kind !== 'spell' || source.cardSnapshot?.cantBeCopied === true) return
  const stack = getRuntimeArray(turnState, 'stack')
  const copiedInstructions = source.copyInstructionTemplates ?? source.instructions ?? []
  // Another player can copy it (Demonstrate's opponent): the copy is theirs.
  const copierSeatId = Number.isSafeInteger(instruction.controllerSeatId)
    ? instruction.controllerSeatId : stackObject.controllerSeatId
  const controllerSeatId = Number.isSafeInteger(instruction.controllerSeatId)
    ? instruction.controllerSeatId : source.controllerSeatId
  const copyCount = instruction.count
    + (controlsTwinningStaff(seats, copierSeatId) ? 1 : 0)
  for (let index = 0; index < copyCount; index += 1) {
    const cardSnapshot = source.cardSnapshot ? restoreSpellCardColors(structuredClone(source.cardSnapshot)) : source.cardSnapshot
    if (cardSnapshot) {
      withoutGrantedCantBeCountered(cardSnapshot)
      if (source.permanentType) {
        cardSnapshot.id = randomUUID()
        cardSnapshot.ownerSeatId = controllerSeatId
        cardSnapshot.isToken = true
      }
      if (instruction.nonlegendary === true) stripLegendarySupertype(cardSnapshot)
    if (Number.isSafeInteger(instruction.startingLoyalty)) cardSnapshot.loyalty = String(instruction.startingLoyalty)
    }
    const copiedSpell = {
      id: randomUUID(),
      kind: 'spell',
      controllerSeatId,
      sourceCardId: source.sourceCardId,
      ownerSeatId: source.ownerSeatId,
      label: `${source.label} copy`,
      targets: structuredClone(source.targets ?? []),
      instructions: structuredClone(copiedInstructions),
      cardSnapshot,
      spellCopy: true,
      ...paidCostFields(source),
      ...(source.permanentType ? { permanentType: source.permanentType } : {}),
      ...((index >= instruction.count || instruction.chooseNewTargets === true) && hasDeclaredTargets(source)
        ? { copyTargetSelectionPending: true, copyTargetIndex: 0 } : {}),
    }
    // KT2: instruction templates (Demonstrate's copies, resolved for their own
    // controller) still name the declared target by its placeholder: the copy
    // takes the spell's target, which it may then change (702.144a).
    if (Array.isArray(source.copyInstructionTemplates)) {
      const cardTarget = copiedSpell.targets.find((target) => typeof target.cardId === 'string')
      const seatTarget = copiedSpell.targets.find((target) => Number.isSafeInteger(target.seatId))
      if (cardTarget) replaceStackTargetReference(copiedSpell.instructions, 'targetCardId', 'targetCard', cardTarget.cardId)
      if (seatTarget) replaceStackTargetReference(copiedSpell.instructions, 'targetSeatId', 'targetSeat', seatTarget.seatId)
    }
    stack.push(copiedSpell)
    events.push({
      type: 'spell-copied',
      seatId: copiedSpell.controllerSeatId,
      sourceCardId: copiedSpell.sourceCardId,
      stackObjectId: copiedSpell.id,
      targetCardIds: (copiedSpell.targets ?? [])
        .flatMap((target) => typeof target.cardId === 'string' ? [target.cardId] : []),
      spellType: copiedSpell.cardSnapshot?.type_line ?? '',
      spellColors: copiedSpell.cardSnapshot?.colors ?? [],
    })
  }
}
