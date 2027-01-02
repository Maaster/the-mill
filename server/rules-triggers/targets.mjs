// Targets chosen for a triggered (or activated) ability as it is put on the
// stack, when its instructions still hold target placeholders. The choice is
// an engine decision run as a procedure on the stack object; these helpers
// apply the answer. Moved from the legacy `triggered-target` and
// `triggered-multiple-target` choice resolvers.

import { noEffectProgram, splitPerTargetInstruction, untargetedRemainder } from '../engine/common-programs.mjs'
import { noteTargetExits } from '../engine/target-groups.mjs'
import { findBattlefieldCard } from '../rules-characteristics.mjs'
import { applySpellOrPermanentTriggerTarget } from '../engine/modal-and-spell-targets.mjs'
import { targetsAreCrime } from '../rules-targeting/target-inference.mjs'
import { getCounterAmount } from '../rules-state/rules-counters.mjs'
import { resolveInstructionTemplate } from '../rules-stack.mjs'
import { isDealDamageInstruction, isReturnGraveyardToHandInstruction } from '../../shared/program-inspect.ts'
import { dividedShares, inferTargetsFromInstructions, isLegalTarget } from '../rules-targeting.mjs'
import { optionalPairedTarget, pairedTargetDeclarations, withChosenControllers } from '../rules-stack/declared-targets.mjs'
import { dividedUpToShares } from '../engine/divided-and-entry-counters.mjs'

const PLACEHOLDER_CARDS = ['targetCard', 'secondTargetCard']

function hasTargetPlaceholder(instruction) {
  return inferTargetsFromInstructions([instruction]).some((target) =>
    PLACEHOLDER_CARDS.includes(target.cardId) || target.seatId === 'targetSeat')
}

// The target template of the instruction's card target, with the rules the
// trigger's target kind and the instruction add. Shared between candidate
// enumeration (`choices.mjs`) and target-choice application (`applyTriggerTargetChoice`)
// so every offered candidate is validated against the identical template.
export function buildTriggerCardTargetTemplate(seats, stackObject, instruction, { targetNoncreature = false } = {}) {
  const targetTemplate = inferTargetsFromInstructions([instruction])
    .find((target) => PLACEHOLDER_CARDS.includes(target.cardId))
  if (!targetTemplate) return null
  const counterAmount = instruction.targetManaValueEqualsSourceCounters
    ? getCounterAmount(findBattlefieldCard(seats, stackObject.sourceCardId)?.card,
      instruction.targetManaValueEqualsSourceCounters)
    : null
  // A declared "target permanent or player" (requirePermanent and no other requirement; Maulfist
  // Revolutionary) keeps every permanent; otherwise "any target" (a creature, planeswalker or battle).
  const declaresPermanentOrPlayer = targetTemplate.seatId === 'targetSeat'
    && targetTemplate.requirePermanent === true
    && !Object.keys(targetTemplate).some((key) => key.startsWith('require') && key !== 'requirePermanent')
  return {
    ...targetTemplate,
    ...(stackObject.targetKind === 'graveyardCard' || stackObject.targetKind === 'graveyardCreature'
      ? { zone: 'graveyard' } : {}),
    ...(stackObject.targetKind === 'permanent' ? { requirePermanent: true } : {}),
    ...(stackObject.targetKind === 'nonlandPermanent'
      ? { requirePermanent: true, requireNonlandPermanent: true } : {}),
    ...(stackObject.targetKind === 'artifactOrCreature'
      ? { requirePermanent: true, requireArtifactOrCreature: true } : {}),
    ...(stackObject.targetKind === 'creatureOrPlaneswalker'
      ? { requirePermanent: true, requireCreatureOrPlaneswalker: true } : {}),
    ...(stackObject.targetKind === 'anyDamageTarget'
      ? { requirePermanent: true, ...(declaresPermanentOrPlayer ? {} : { requireAnyDamageTarget: true }) } : {}),
    ...(stackObject.targetKind === 'playerOrPlaneswalker'
      ? { requirePlaneswalker: true } : {}),
    ...(instruction.targetFilter === 'artifact'
      || instruction.targetFilter === 'artifactCreature'
      || instruction.targetFilter === 'noncreatureArtifact'
      ? { requirePermanent: true, requireArtifact: true } : {}),
    ...(instruction.targetFilter === 'artifactCreature' ? { requireCreature: true } : {}),
    ...(instruction.targetFilter === 'noncreatureArtifact' ? { requireNoncreature: true } : {}),
    ...(instruction.targetFilter === 'artifactOrCreature'
      ? { requirePermanent: true, requireArtifactOrCreature: true } : {}),
    ...(instruction.targetFilter === 'artifactOrLand'
      ? { requirePermanent: true, requireArtifactOrLand: true } : {}),
    ...(instruction.targetFilter === 'creatureOrVehicle'
      ? { requirePermanent: true, requireCreatureOrVehicle: true } : {}),
    ...(instruction.targetFilter === 'vehicle'
      ? { requirePermanent: true, requireVehicle: true } : {}),
    ...(instruction.targetFilter === 'mountOrVehicle'
      ? { requirePermanent: true, requireMountOrVehicle: true } : {}),
    ...(instruction.targetFilter === 'nonlandPermanent'
      ? { requirePermanent: true, requireNonlandPermanent: true } : {}),
    ...(instruction.targetFilter === 'nonlandManaValueAtMostTwo'
      ? { requirePermanent: true, requireNonlandPermanent: true, requireManaValueAtMost: 2 } : {}),
    ...(instruction.targetFilter === 'nonSpacecraftCreature'
      ? { requireCreature: true, requireNotSubtype: 'Spacecraft' } : {}),
    ...(instruction.excludeSourceCard === true
      ? { excludeCardId: stackObject.sourceCardId } : {}),
    ...(targetNoncreature === true ? { requireNoncreature: true } : {}),
    ...(instruction.targetController === 'opponent' && stackObject.targetKind !== 'playerOrPlaneswalker'
      ? { requireOpponentControlled: true } : {}),
    ...(instruction.targetController === 'controller' ? { requireController: true } : {}),
    ...(Number.isSafeInteger(instruction.targetManaValueAtMost)
      ? { requireManaValueAtMost: instruction.targetManaValueAtMost } : {}),
    ...(Number.isSafeInteger(instruction.targetManaValueAtLeast)
      ? { requireManaValueAtLeast: instruction.targetManaValueAtLeast } : {}),
    ...(instruction.targetFilter === 'instantOrSorcery' ? { requireInstantOrSorcery: true } : {}),
    ...(Number.isSafeInteger(counterAmount)
      ? { requireManaValue: counterAmount, requireManaValueAtLeast: counterAmount,
        requireManaValueAtMost: counterAmount }
      : {}),
  }
}

function cardTargetTemplate(seats, stackObject, instruction, request) {
  return buildTriggerCardTargetTemplate(seats, stackObject, instruction, {
    targetNoncreature: request.targetNoncreature === true,
  })
}

// The `ability-targeted` events of a triggered ability's chosen targets
// (#338): "becomes the target of a spell or ability" sees triggered
// abilities too. Activated abilities report theirs when they are activated.
// TN3: a triggered ability put on the stack with a target that makes it a
// crime (700.13) reports `crime-committed` for its controller, once.
export { reportTargets as reportTriggerTargets }
function reportTargets(seats, turnState, stackObject, targets, events) {
  noteTargetExits(seats, stackObject)
  if (stackObject?.kind !== 'triggeredAbility' || !Array.isArray(events)) return
  if (stackObject.crimeCommitted !== true && targetsAreCrime(seats, turnState, stackObject.controllerSeatId,
    { cardIds: targets.map((target) => target.cardId), seatIds: targets.map((target) => target.seatId) })) {
    stackObject.crimeCommitted = true
    const target = targets.find((entry) => typeof entry.cardId === 'string' || Number.isSafeInteger(entry.seatId))
    events.push({ type: 'crime-committed', seatId: stackObject.controllerSeatId,
      ...(typeof target?.cardId === 'string' ? { targetCardId: target.cardId } : {}),
      ...(Number.isSafeInteger(target?.seatId) ? { targetSeatId: target.seatId } : {}) })
  }
  for (const target of targets) {
    events.push({
      type: 'ability-targeted',
      cardId: stackObject.sourceCardId,
      seatId: stackObject.controllerSeatId,
      ...(typeof target.cardId === 'string' ? { targetCardId: target.cardId } : {}),
      ...(Number.isSafeInteger(target.seatId) ? { targetSeatId: target.seatId } : {}),
      ...(stackObject.isBackupAbility === true || /\bbackup\b/i.test(String(stackObject.label ?? '')) ? { isBackupAbility: true } : {}),
      stackObjectId: stackObject.id,
    })
  }
  if (stackObject.stackObjectPutOnStackReported !== true && (stackObject.targets?.length ?? 0) === 1) {
    stackObject.stackObjectPutOnStackReported = true
    events.push({
      type: 'stack-object-put-on-stack',
      seatId: stackObject.controllerSeatId,
      stackObjectId: stackObject.id,
      singleTarget: true,
    })
  }
}

// Apply the chosen target (`value`: a card id, a seat id as a string, or
// 'decline' for an optional target) of `request` (the choice's instruction
// index, target kind, candidates, and flags). Returns an error message or
// undefined. The target's `ability-targeted` event goes to `events`.
export function applyTriggerTargetChoice(seats, turnState, stackObject, request, value, events) {
  if (request.targetKind === 'pairedTargets') return applyPairedTriggerTarget(seats, turnState, stackObject, request, value, events)
  const instruction = stackObject?.instructions?.[request.instructionIndex]
  if (!['triggeredAbility', 'activatedAbility'].includes(stackObject?.kind) || !instruction) {
    return 'The target choice is no longer available.'
  }
  if (value === 'decline' && request.optionalSelection === true) {
    // No target: the targeted parts of the ability do nothing.
    stackObject.instructions = stackObject.instructions.map((item, index) =>
      index === request.instructionIndex
        || (stackObject.multipleTargets !== true && hasTargetPlaceholder(item))
        ? item?.optionalTarget === true ? untargetedRemainder(item) : noEffectProgram() : item)
    if (stackObject.multipleTargets !== true) stackObject.targets = []
    return undefined
  }
  // B25: a spell or a permanent (engine/b25-targeting-modal.mjs).
  if (request.targetKind === 'spellOrPermanent') {
    const applied = applySpellOrPermanentTriggerTarget(seats, turnState, stackObject, request, value,
      (target) => isLegalTarget(seats, turnState, target, stackObject.controllerSeatId, stackObject.cardSnapshot))
    if (applied.error) return applied.error
    if (typeof applied.target.cardId === 'string') reportTargets(seats, turnState, stackObject, [applied.target], events)
    return undefined
  }
  // TQ3: a spell or ability on the stack.
  if (request.targetKind === 'stackObject') {
    const declared = inferTargetsFromInstructions([instruction]).find((target) =>
      target.stackObjectId === 'targetStackObject' || target.stackObjectId === 'targetStackObjectId')
    const { stackObjectId: _slot, ...requirements } = declared ?? {}
    const listed = request.candidateStackObjects?.some((candidate) => candidate.id === value) === true
    const target = listed && declared && value !== stackObject.id ? { ...requirements, stackObjectId: value } : null
    if (!target || !isLegalTarget(seats, turnState, target, stackObject.controllerSeatId, stackObject.cardSnapshot)) {
      return 'Choose a legal target for this ability.'
    }
    stackObject.instructions = stackObject.instructions.map((item) => item?.targetStackObjectId === 'targetStackObject'
      ? { ...item, targetStackObjectId: value } : item)
    stackObject.targets = [target]
    return undefined
  }
  const listedCard = request.candidateCards?.some((candidate) => candidate.id === value) === true
  const seatId = Number(value)
  const isPlayerTarget = !listedCard && request.candidateSeatIds?.includes(seatId) === true
  const cardTemplate = cardTargetTemplate(seats, stackObject, instruction, request)
  // A7: a target filter read against the trigger's event bindings and its source (as the candidates were listed).
  const template = cardTemplate?.where ? { ...cardTemplate, whereBindings: instruction.bindings ?? cardTemplate.whereBindings ?? {},
    whereSourceCardId: stackObject.sourceCardId } : cardTemplate
  const target = isPlayerTarget ? { seatId } : listedCard && template ? { ...template, cardId: value } : null
  if (!target
    || (isPlayerTarget && instruction.targetController === 'opponent' && seatId === stackObject.controllerSeatId)
    || !isLegalTarget(seats, turnState, target, stackObject.controllerSeatId, stackObject.cardSnapshot)) {
    return 'Choose a legal target for this ability.'
  }
  const chosen = isPlayerTarget
    ? { targetCardId: undefined, targetSeatId: seatId }
    : { targetCardId: value, targetSeatId: undefined }
  stackObject.instructions = stackObject.instructions.map((item, index) => {
    if (index === request.instructionIndex
      && isDealDamageInstruction(item)
      && ['playerOrPlaneswalker', 'anyDamageTarget'].includes(item.targetMode)) {
      return { ...item, targetMode: undefined, ...chosen }
    }
    // A chosen player or permanent for an "any target" / "player or planeswalker" effectProgram
    // (including ones wrapped in `when` / `may` like The Sensational She-Hulk).
    if (index === request.instructionIndex && item.type === 'effectProgram'
      && item.targetCardId === 'targetCard' && item.targetSeatId === 'targetSeat') {
      return {
        ...item,
        ...chosen,
        targets: (item.targets ?? []).map((declared) =>
          declared.cardId === 'targetCard' && declared.seatId === 'targetSeat'
            ? (isPlayerTarget ? { seatId } : { ...declared, cardId: value, seatId: undefined })
            : declared),
      }
    }
    // A chosen player for a damage clause declared with a card target (an
    // "any target" trigger): the player is the clause's target.
    if (index === request.instructionIndex && isPlayerTarget && isDealDamageInstruction(item)
      && item.type === 'effectProgram' && item.targetCardId === 'targetCard') {
      return { ...item, ...chosen, targets: (item.targets ?? []).map((declared) =>
        declared.cardId === 'targetCard' ? { seatId } : declared) }
    }
    if (index === request.instructionIndex && item.targetCardId === 'secondTargetCard') {
      return { ...item, ...chosen }
    }
    const resolved = resolveInstructionTemplate(item, stackObject.controllerSeatId, undefined, {},
      isPlayerTarget ? undefined : value, isPlayerTarget ? seatId : undefined)
    return resolved
  })
  stackObject.targets = stackObject.multipleTargets === true
    ? [...(stackObject.targets ?? []), target]
    : [target]
  reportTargets(seats, turnState, stackObject, [target], events)
  return undefined
}

// Apply the mode chosen for a modal trigger (`chosen`: the mode's index as a
// string): its instructions become the ability's, and its target is asked next.
export function applyTriggerModeChoice(stackObject, chosen, seats = null, turnState = {}) {
  const mode = stackObject?.triggerModes?.[Number(chosen[0])]
  if (chosen.length !== 1 || !mode) return 'Choose one mode for this ability.'
  if (mode.notChosen && seats) {
    recordChosenMode(findBattlefieldCard(seats, stackObject.sourceCardId)?.card, mode.notChosen, turnState, Number(chosen[0]))
  }
  stackObject.instructions = mode.instructions
  if (mode.targetKind) stackObject.targetKind = mode.targetKind
  else if (pairedTriggerDeclarations({ instructions: mode.instructions })) stackObject.targetKind = 'pairedTargets'
  else delete stackObject.targetKind
  delete stackObject.triggerModes
  // CR 603.3c & CR 700.2b: choosing "Choose no mode" (empty instructions sentinel) removes the modal triggered ability from the stack.
  if ((!Array.isArray(mode.instructions) || mode.instructions.length === 0) && Array.isArray(turnState?.stack)) {
    const idx = turnState.stack.indexOf(stackObject)
    if (idx >= 0) turnState.stack.splice(idx, 1)
    stackObject.removedNoModeChosen = true
  }
  return undefined
}

// EK1: "choose one that hasn't been chosen [this turn]" (700.2). The modes
// chosen are kept on the permanent as an object (400.7): a record made
// before the permanent last left the battlefield (`battlefieldExits`), or
// on another turn for 'turn', doesn't count. `restriction`: { scope:
// 'turn' | 'game', key } (key: the ability's label).
function currentModeRecord(card, restriction, turnState) {
  const exits = Number.isSafeInteger(card?.battlefieldExits) ? card.battlefieldExits : 0
  return (Array.isArray(card?.chosenAbilityModes) ? card.chosenAbilityModes : []).find((record) =>
    record.key === restriction.key && record.exits === exits
    && (restriction.scope === 'game' || record.turnNumber === turnState.turnNumber))
}

export function chosenModeIndexes(card, restriction, turnState = {}) {
  return new Set(card && restriction ? currentModeRecord(card, restriction, turnState)?.modes ?? [] : [])
}

function recordChosenMode(card, restriction, turnState, index) {
  if (!card || !restriction || !Number.isSafeInteger(index)) return
  const record = currentModeRecord(card, restriction, turnState)
  if (record) {
    if (!record.modes.includes(index)) record.modes.push(index)
    return
  }
  const exits = Number.isSafeInteger(card.battlefieldExits) ? card.battlefieldExits : 0
  card.chosenAbilityModes = [...(Array.isArray(card.chosenAbilityModes) ? card.chosenAbilityModes : [])
    .filter((entry) => entry.key !== restriction.key), { key: restriction.key, exits,
    ...(restriction.scope === 'turn' ? { turnNumber: turnState.turnNumber } : {}), modes: [index] }]
}

// A player among the listed candidates of an "any target" counted choice.
export const SEAT_CANDIDATE_PREFIX = 'seat:'

// Apply the chosen targets (`cardIds`) of a "up to N targets" choice.
// Returns an error message or undefined. The targets' `ability-targeted`
// events go to `events`.
export function applyTriggerTargetsChoice(seats, turnState, stackObject, request, chosenIds, events) {
  const instruction = stackObject?.instructions?.[request.instructionIndex]
  const inferredTemplate = instruction
    ? inferTargetsFromInstructions([instruction]).find((target) => target.cardId === 'targetCard' || target.seatId === 'targetSeat')
    : null
  // Players of an "any target" choice: checked and applied on their own.
  const seatIds = (Array.isArray(chosenIds) ? chosenIds : []).filter((id) => String(id).startsWith(SEAT_CANDIDATE_PREFIX))
    .map((id) => Number(String(id).slice(SEAT_CANDIDATE_PREFIX.length)))
  const cardIds = Array.isArray(chosenIds) ? chosenIds.filter((id) => !String(id).startsWith(SEAT_CANDIDATE_PREFIX)) : chosenIds
  if (seatIds.length > 0 || request.divideAmount !== undefined) {
    return applyCountedAnyTargets(seats, turnState, stackObject, request, instruction, inferredTemplate, cardIds, seatIds, events)
  }
  const { minTargets: _min, maxTargets: _max, onePerController: _onePer, sameController: _same, differentCardTypes: _diffTypes, maxTotalManaValue: _maxMv, ...countlessTemplate } = inferredTemplate ?? {}
  const targetTemplate = inferredTemplate ? countlessTemplate : null
  const template = targetTemplate && instruction.targetController === 'opponent'
    ? { ...targetTemplate, requireOpponentControlled: true }
    : targetTemplate && instruction.targetController === 'controller'
      ? { ...targetTemplate, requireController: true }
      : targetTemplate
  const listed = (cardId) => request.candidateCards?.find((candidate) => candidate.id === cardId)
  const totalManaValue = (ids) => ids.reduce((sum, cardId) => {
    const card = seats.flatMap((seat) => [...(seat.battlefieldCards ?? []), ...(seat.graveyardCards ?? []), ...(seat.exileCards ?? [])])
      .find((entry) => entry.id === cardId)
    return sum + (Number.isFinite(Number(card?.cmc)) ? Number(card.cmc) : 0)
  }, 0)
  const hasDistinctCardTypes = (ids) => {
    const cardTypes = ['Artifact', 'Battle', 'Creature', 'Enchantment', 'Instant', 'Kindred', 'Land', 'Planeswalker', 'Sorcery']
    const sets = ids.map((cardId) => {
      const card = seats.flatMap((seat) => [...(seat.battlefieldCards ?? []), ...(seat.graveyardCards ?? []), ...(seat.exileCards ?? [])])
        .find((entry) => entry.id === cardId)
      const tl = String(card?.type_line ?? '').split('//')[0]
      return cardTypes.filter((t) => new RegExp(`\\b${t}\\b`, 'i').test(tl))
    })
    // Bipartite matching: can each chosen card be assigned a distinct card type?
    const used = new Set()
    const match = (i) => {
      if (i >= sets.length) return true
      for (const t of sets[i]) {
        if (used.has(t)) continue
        used.add(t)
        if (match(i + 1)) return true
        used.delete(t)
      }
      return false
    }
    return match(0)
  }
  if (!['triggeredAbility', 'activatedAbility'].includes(stackObject?.kind)
    || stackObject.multipleTargets !== true || !instruction || !template
    || !Array.isArray(cardIds) || cardIds.length > (request.maxTargets ?? 0)
    || cardIds.length < (request.minimumTargets ?? 0)
    || new Set(cardIds).size !== cardIds.length
    || cardIds.some((cardId) => !listed(cardId) || !isLegalTarget(seats, turnState, { ...template, cardId },
      stackObject.controllerSeatId, stackObject.cardSnapshot))
    || (request.onePerController === true
      && new Set(cardIds.map((cardId) => listed(cardId).seatId)).size !== cardIds.length)
    || (request.singleGraveyard === true && new Set(cardIds.map((cardId) => listed(cardId).seatId)).size > 1)
    || (request.differentCardTypes === true && !hasDistinctCardTypes(cardIds))
    || (Number.isSafeInteger(request.maxTotalManaValue) && totalManaValue(cardIds) > request.maxTotalManaValue)) {
    return Number.isSafeInteger(request.maxTotalManaValue)
      ? `Choose legal targets with total mana value ${request.maxTotalManaValue} or less.`
      : request.onePerController === true
        ? 'Choose no more than one legal permanent per player.'
        : 'Choose up to three distinct legal graveyard cards.'
  }
  stackObject.targets = withChosenControllers(seats, { ...inferredTemplate, onePerController: request.onePerController === true },
    cardIds.map((cardId) => ({ ...template, cardId })))
  // An instruction that takes the whole list of chosen targets.
  if (instruction.targetCardIds === 'targetCards') {
    stackObject.instructions[request.instructionIndex] = { ...instruction, targetCardIds: [...cardIds] }
  } else if (request.perTarget === true || request.onePerController === true || instruction.supportXTargets === true
    || (request.targetKind === 'graveyardCard'
      && isReturnGraveyardToHandInstruction(instruction))) {
    // One instruction per chosen target.
    const targetInstruction = { ...instruction }
    for (const field of ['onePerController', 'maxTargets', 'minimumTargets', 'singleGraveyard', 'supportXTargets']) {
      delete targetInstruction[field]
    }
    if (request.perTarget === true) {
      targetInstruction.targets = targetInstruction.targets.map(({ minTargets: _least, maxTargets: _most, onePerController: _onePer, sameController: _same, ...target }) => target)
    }
    // DF2: the steps without a target happen once, also with no target.
    const split = cardIds.length > 1 ? splitPerTargetInstruction(targetInstruction) : null
    stackObject.instructions.splice(request.instructionIndex, 1, ...(cardIds.length === 0
      ? request.perTarget === true ? [untargetedRemainder(targetInstruction)] : []
      : split ? [...split.before, ...cardIds.map((cardId) => ({ ...split.each, targetCardId: cardId })), ...split.after]
        : cardIds.map((cardId) => ({ ...targetInstruction, targetCardId: cardId }))))
  }
  stackObject.multipleTargetsChosen = true
  reportTargets(seats, turnState, stackObject, cardIds.map((cardId) => ({ cardId })), events)
  return undefined
}

// Counted targets that may include players ("any target"), possibly with an
// amount divided among them: one instruction per target, in order (the cards,
// then the players). With two or more targets of a divided amount, the split
// is asked next (`pendingDivision`).
function applyCountedAnyTargets(seats, turnState, stackObject, request, instruction, inferredTemplate, cardIds, seatIds, events) {
  const { minTargets: _min, maxTargets: _max, divideAmount: _amount, cardId: _card, seatId: _seat, ...requirements } = inferredTemplate ?? {}
  const listed = (id) => request.candidateCards?.some((candidate) => candidate.id === id)
  const chosen = [...cardIds.map((cardId) => ({ cardId })), ...seatIds.map((seatId) => ({ seatId }))]
  if (!['triggeredAbility', 'activatedAbility'].includes(stackObject?.kind) || stackObject.multipleTargets !== true
    || !instruction || !inferredTemplate || request.perTarget !== true
    || chosen.length > (request.maxTargets ?? 0) || chosen.length < (request.minimumTargets ?? 0)
    || new Set(cardIds).size !== cardIds.length || new Set(seatIds).size !== seatIds.length
    || cardIds.some((cardId) => !listed(cardId)) || seatIds.some((seatId) => !listed(`${SEAT_CANDIDATE_PREFIX}${seatId}`))
    || chosen.some((target) => !isLegalTarget(seats, turnState, { ...requirements, ...target },
      stackObject.controllerSeatId, stackObject.cardSnapshot))) {
    return 'Choose distinct legal targets.'
  }
  stackObject.targets = chosen.map((target) => ({ ...requirements, ...target }))
  // Each copy fills one of the card and player slots; the other stays out.
  const { targetCardId: _cardSlot, targetSeatId: _seatSlot, ...slotless } = instruction
  const targetInstruction = { ...slotless,
    targets: instruction.targets.map(({ minTargets: _least, maxTargets: _most, divideAmount: _divided, ...target }) => target) }
  delete targetInstruction.maxTargets
  delete targetInstruction.minimumTargets
  const divided = request.divideAmount !== undefined
  // B26: "up to" an amount: the split is asked for one target too.
  const upTo = divided && inferredTemplate?.divideUpTo === true
  // RV45: no target ("among up to two"): the steps without a target still happen (DF2).
  stackObject.instructions.splice(request.instructionIndex, 1, ...(chosen.length === 0 ? [untargetedRemainder(instruction)] : []), ...chosen.map((target) => ({ ...targetInstruction,
    ...(target.cardId !== undefined ? { targetCardId: target.cardId } : { targetSeatId: target.seatId }),
    ...(divided && chosen.length === 1 && !(upTo && request.divideAmount > 1) ? { dividedAmount: request.divideAmount } : {}) })))
  if (divided && (chosen.length > 1 || upTo && chosen.length === 1 && request.divideAmount > 1)) {
    const cardName = (cardId) => seats.flatMap((seat) => seat.battlefieldCards ?? []).find((card) => card.id === cardId)?.name ?? 'Card'
    stackObject.pendingDivision = { amount: request.divideAmount, start: request.instructionIndex, ...(upTo ? { upTo: true } : {}),
      labels: chosen.map((target) => target.cardId !== undefined ? String(cardName(target.cardId)).slice(0, 60) : `Seat ${target.seatId}`) }
  }
  stackObject.multipleTargetsChosen = true
  reportTargets(seats, turnState, stackObject, chosen, events)
  return undefined
}

// Apply the chosen split of a divided amount (`value`: the shares, comma
// separated or a list, in target order).
export function applyTriggerDivisionChoice(stackObject, value) {
  const pending = stackObject?.pendingDivision
  if (!pending) return 'This ability has no amount to divide.'
  const parts = Array.isArray(value) ? value.map(Number) : String(value ?? '').split(',').map(Number)
  const shares = pending.upTo === true ? dividedUpToShares(pending.amount, pending.labels.length, parts)
    : dividedShares(pending.amount, pending.labels.length, parts)
  if (!shares) return pending.upTo === true ? `Divide up to ${pending.amount} among the targets, at least 1 each.`
    : `Divide ${pending.amount} among the targets, at least 1 each.`
  shares.forEach((share, index) => {
    const instruction = stackObject.instructions[pending.start + index]
    if (instruction) instruction.dividedAmount = share
  })
  delete stackObject.pendingDivision
  return undefined
}

// TQ4: a triggered ability with two declared targets (`pairedTargets`: the
// TT1/TS2 forms spells use), each chosen in turn as the ability is put on the
// stack: the first (`targetCard` / `targetSeat`), then the second
// (`secondTargetCard` / `secondTargetSeat`), which may be optional ("up to
// one"). A slot is open while an instruction still holds its placeholder.
const PAIRED_SLOTS = [{ card: 'targetCard', seat: 'targetSeat' }, { card: 'secondTargetCard', seat: 'secondTargetSeat' }]

function pairedTriggerDeclarations(stackObject) {
  const seen = new Set()
  const declared = (stackObject.instructions ?? []).flatMap((instruction) => instruction?.targets ?? [])
    .filter((target) => {
      const key = JSON.stringify(target)
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
  return pairedTargetDeclarations(declared)
}

function holdsSlot(instruction, slot) {
  return instruction?.targetCardId === slot.card || instruction?.secondTargetCardId === slot.card
    || instruction?.targetSeatId === slot.seat || instruction?.secondTargetSeatId === slot.seat
}

function slotRequirements(target, first = undefined) {
  const { cardId: _card, seatId: _seat, minTargets: _min, maxTargets: _max, requireDifferentTarget: _different,
    ...requirements } = target
  if (first?.cardId !== undefined && requirements.where?.sharesCardTypeWith?.slot === 'targetCardId') {
    return { ...requirements, where: { ...requirements.where, sharesCardTypeWith: first.cardId } }
  }
  return requirements
}

// The next open slot's request: { request } to ask, { remove: true } when a
// required target has no legal choice (603.3d), or null when none is open.
export function pairedTriggerTargetRequest(seats, turnState, stackObject) {
  if (stackObject?.targetKind !== 'pairedTargets') return null
  const pair = pairedTriggerDeclarations(stackObject)
  if (!pair) return null
  const index = PAIRED_SLOTS.findIndex((slot) => stackObject.instructions.some((instruction) => holdsSlot(instruction, slot)))
  if (index < 0) return null
  const declared = pair[index]
  const first = index === 1 ? stackObject.targets?.[0] : undefined
  const requirements = slotRequirements(declared, first)
  const different = (candidate) => declared.requireDifferentTarget !== true || !first
    || (candidate.cardId === undefined ? first.seatId !== candidate.seatId : first.cardId !== candidate.cardId)
  const legal = (candidate) => different(candidate)
    && isLegalTarget(seats, turnState, { ...requirements, ...candidate }, stackObject.controllerSeatId, stackObject.cardSnapshot)
  // GT1: a slot for a card in a graveyard lists the graveyards' cards.
  const candidateCards = declared.cardId === undefined ? [] : seats.filter((seat) => !seat.isEliminated)
    .flatMap((seat) => {
      const list = declared.zone === 'graveyard' ? (seat.graveyardCards ?? [])
        : declared.zone === 'exile' ? (seat.exileCards ?? [])
          : declared.zone === 'battlefieldOrExile' ? [...(seat.battlefieldCards ?? []), ...(seat.exileCards ?? [])]
            : declared.zone === 'graveyardOrExile' ? [...(seat.graveyardCards ?? []), ...(seat.exileCards ?? [])]
              : declared.zone === 'battlefieldOrGraveyard' ? [...(seat.battlefieldCards ?? []), ...(seat.graveyardCards ?? [])]
                : (seat.battlefieldCards ?? [])
      return list.map((card) => ({ id: card.id, name: card.name, seatId: seat.id }))
    })
    .filter((candidate) => legal({ cardId: candidate.id }))
  const candidateSeatIds = declared.seatId === undefined ? [] : seats
    .filter((seat) => seat.resumeToken && !seat.isEliminated && legal({ seatId: seat.id })).map((seat) => seat.id)
  const optional = index === 1 && optionalPairedTarget(declared)
  if (candidateCards.length === 0 && candidateSeatIds.length === 0) {
    if (!optional) return { remove: true }
    dropPairedSlot(stackObject, PAIRED_SLOTS[1])
    return pairedTriggerTargetRequest(seats, turnState, stackObject)
  }
  return { request: { instructionIndex: 0, targetKind: 'pairedTargets', pairedSlot: index,
    candidateCards: candidateCards.slice(0, 200), candidateSeatIds, ...(optional ? { optionalSelection: true } : {}) } }
}

// No optional second target: the parts about it do nothing.
function dropPairedSlot(stackObject, slot) {
  // DF2: the steps that don't need it still happen.
  const fields = (instruction) => ['targetCardId', 'secondTargetCardId', 'targetSeatId', 'secondTargetSeatId'].filter((field) =>
    instruction[field] === (field.endsWith('SeatId') ? slot.seat : slot.card))
  stackObject.instructions = stackObject.instructions.map((instruction) => holdsSlot(instruction, slot)
    ? untargetedRemainder(instruction, fields(instruction)) : instruction)
  finishPairedTargets(stackObject)
}

// Both slots are filled: the declarations are no longer needed (the stack
// object's targets hold the chosen ones).
function finishPairedTargets(stackObject) {
  if (PAIRED_SLOTS.some((slot) => stackObject.instructions.some((instruction) => holdsSlot(instruction, slot)))) return
  stackObject.instructions = stackObject.instructions.map((instruction) => {
    if (!instruction?.targets) return instruction
    const { targets: _declared, ...rest } = instruction
    return rest
  })
}

function applyPairedTriggerTarget(seats, turnState, stackObject, request, value, events) {
  const pair = stackObject?.kind === 'triggeredAbility' ? pairedTriggerDeclarations(stackObject) : null
  const index = request.pairedSlot
  const slot = PAIRED_SLOTS[index]
  if (!pair || !slot || !stackObject.instructions.some((instruction) => holdsSlot(instruction, slot))) {
    return 'The target choice is no longer available.'
  }
  if (value === 'decline' && request.optionalSelection === true && index === 1 && optionalPairedTarget(pair[1])) {
    dropPairedSlot(stackObject, slot)
    return undefined
  }
  const listedCard = request.candidateCards?.some((candidate) => candidate.id === value) === true
  const seatId = Number(value)
  const listedSeat = !listedCard && request.candidateSeatIds?.includes(seatId) === true
  const chosen = listedCard ? { cardId: value } : listedSeat ? { seatId } : null
  const first = index === 1 ? stackObject.targets?.[0] : undefined
  const requirements = slotRequirements(pair[index], first)
  if (!chosen || pair[index].requireDifferentTarget === true && first
    && first.cardId === chosen.cardId && first.seatId === chosen.seatId
    || !isLegalTarget(seats, turnState, { ...requirements, ...chosen }, stackObject.controllerSeatId,
      stackObject.cardSnapshot)) {
    return 'Choose a legal target for this ability.'
  }
  stackObject.instructions = stackObject.instructions.map((instruction) => {
    if (!holdsSlot(instruction, slot)) return instruction
    const filled = { ...instruction }
    // V7B / Any-target second slot: `secondTargetCardId` and `secondTargetSeatId` may both be declared
    // on the same instruction (e.g. The Brothers' War chapter 3: "X damage to any other target").
    if (filled.secondTargetCardId === slot.card || filled.secondTargetSeatId === slot.seat) {
      const allowsCard = filled.secondTargetCardId === slot.card
      const allowsSeat = filled.secondTargetSeatId === slot.seat
      delete filled.secondTargetCardId
      delete filled.secondTargetSeatId
      if (chosen.cardId !== undefined && allowsCard) filled.secondTargetCardId = chosen.cardId
      else if (chosen.seatId !== undefined && allowsSeat) filled.secondTargetSeatId = chosen.seatId
      else return noEffectProgram()
    }
    if (filled.targetCardId === slot.card || filled.targetSeatId === slot.seat) {
      const allowsCard = filled.targetCardId === slot.card
      const allowsSeat = filled.targetSeatId === slot.seat
      delete filled.targetCardId
      delete filled.targetSeatId
      if (chosen.cardId !== undefined && allowsCard) filled.targetCardId = chosen.cardId
      else if (chosen.seatId !== undefined && allowsSeat) filled.targetSeatId = chosen.seatId
      else return noEffectProgram()
    }
    return filled
  })
  stackObject.targets = [...(index === 1 ? (stackObject.targets ?? []).slice(0, 1) : []),
    { ...requirements, ...chosen }]
  reportTargets(seats, turnState, stackObject, [chosen], events)
  finishPairedTargets(stackObject)
  return undefined
}
