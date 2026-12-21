// Triggered-ability mode, division, target-group, and target-choice orchestration.
// Tier 1 module — imports only ./shared.mjs within server/rules-triggers/.
// Keeps askTriggerTarget and startNextTriggeredTargetChoice together (mutually recursive).

import { randomInt } from '../engine/random.mjs'
import { TRIGGER_TARGET_KINDS, beginKeywordChoice } from './shared.mjs'
import { spellOrPermanentTriggerRequest } from '../engine/modal-and-spell-targets.mjs'
import { crewedThisTurn } from '../engine/damage-history.mjs'
import { triggerSourceName } from '../engine/trigger-events.mjs'
import { applyTriggerTargetGroupChoice, nextTriggerTargetGroup, targetGroupDeclarations, targetGroupsCanBeChosen, triggerTargetGroupDeclarations } from '../engine/target-groups.mjs'

import { countedTargetLimit, resolveDivideAmount, evaluateCondition } from '../engine/quantities.mjs'
import { noEffectProgram, untargetedRemainder } from '../engine/common-programs.mjs'
import { startProcedure } from '../engine/index.mjs'
import {
  MAX_LISTED_DIVISIONS,
  chooserRelativeSeatIds,
  divisionCount,
  triggerTargetChooser,
  upToDivisionOptions,
} from '../engine/divided-and-entry-counters.mjs'
import {
  SEAT_CANDIDATE_PREFIX,
  chosenModeIndexes,
  pairedTriggerTargetRequest,
  reportTriggerTargets,
} from './targets.mjs'
import { isFaceDownObject } from '../engine/filters.mjs'
import {
  deriveCardCharacteristics,
  evaluateSourceCondition,
  findBattlefieldCard,
  isCreature,
  isTargetableCardFrom,
} from '../rules-characteristics.mjs'
import { inferTargetsFromInstructions, isLegalTarget } from '../rules-targeting.mjs'
import { getCounterAmount } from '../rules-state/rules-counters.mjs'

// "Target permanent or player": a card-or-player declaration whose only requirement is requirePermanent.
function declaresPermanentOrPlayer(target) {
  return target?.seatId === 'targetSeat' && target.requirePermanent === true
    && !Object.keys(target).some((key) => key.startsWith('require') && key !== 'requirePermanent')
}

export function getChoiceCreatureCandidates(seats, chooserSeatId, turnState, {
  seatId,
  excludeCardId,
  artifactsOnly = false,
} = {}) {
  return seats.flatMap((seat) => {
    if (seat.isEliminated || (Number.isSafeInteger(seatId) && seat.id !== seatId)) return []
    return (seat.battlefieldCards ?? []).flatMap((card) => {
      if (card.id === excludeCardId) return []
      const found = { seat, card }
      const characteristics = deriveCardCharacteristics(card, turnState.continuousEffects ?? [], seats, turnState)
      if (!isCreature(card, characteristics)
        || (artifactsOnly && !/\bArtifact\b/i.test(characteristics.typeLine))
        || (artifactsOnly && !isTargetableCardFrom(found, chooserSeatId, characteristics))) return []
      return [{ id: card.id, name: card.name, seatId: seat.id }]
    })
  })
}

export function pendingChoice(turnState, stackObject, kind, chooserSeatId, details = {}) {
  return beginKeywordChoice(turnState, {
    kind,
    chooserSeatId,
    stackObjectId: stackObject.id,
    sourceCardId: stackObject.sourceCardId,
    sourceCardName: stackObject.cardSnapshot?.name ?? stackObject.label,
    instructionIndex: details.instructionIndex ?? -1,
    ...details,
  })
}

// B5: the targets chosen for a trigger's next target group.
export function applyTriggerTargetGroup(seats, turnState, stackObject, values, events) {
  const declarations = triggerTargetGroupDeclarations(stackObject)
  if (!declarations) return 'No target group is waiting.'
  const applied = applyTriggerTargetGroupChoice(seats, turnState, stackObject, declarations, values,
    (target) => isLegalTarget(seats, turnState, target, stackObject.controllerSeatId, stackObject.cardSnapshot))
  if (applied.error) return applied.error
  if (applied.targets) reportTriggerTargets(seats, turnState, stackObject, applied.targets, events)
  return undefined
}

// Ask the controller for the trigger's target(s) as it is put on the stack:
// a procedure on the stack object. `request` holds the candidates and
// rules (the former pending-choice fields). Returns whether it waits;
// otherwise the next trigger's targets are asked.
function askTriggerTarget(seats, turnState, events, stackObject, multiple, request) {
  const name = triggerSourceName(seats, stackObject)
  // An object that is face down is listed without its name (708.5).
  const faceDown = new Set([...seats.flatMap((seat) => seat.battlefieldCards ?? []), ...(turnState.stack ?? []).map((item) => ({ id: item.id,
    isFaceDown: item.morphCast === true || item.disguiseCast === true || isFaceDownObject(item.cardSnapshot) }))].filter(isFaceDownObject).map((object) => object.id))
  const cards = (request.candidateCards ?? []).slice(0, 200).map((card) => faceDown.has(card.id) ? { ...card, name: 'Face-down card' } : card)
  const kind = request.targetKind === 'anyDamageTarget' ? 'creature, planeswalker, or player'
    : request.targetKind === 'graveyardCreature' ? 'creature card in a graveyard'
      : request.targetKind === 'graveyardCard' ? 'card in a graveyard'
        : request.targetKind === 'playerOrPlaneswalker' ? 'player or planeswalker'
          : request.targetKind === 'stackObject' ? 'spell or ability'
          : request.targetKind === 'spellOrPermanent' ? 'spell or permanent'
          : request.targetKind === 'pairedTargets' ? (request.pairedSlot === 1 ? '(second)' : '(first)')
          : request.targetKind ?? 'permanent'
  const data = { request: { ...request, candidateCards: cards.map(({ id, seatId }) => ({ id, seatId })),
    ...(request.candidateStackObjects ? { candidateStackObjects: request.candidateStackObjects.map(({ id }) => ({ id })) } : {}) } }
  // RV44: the total is checked as the player answers, so a choice over it is refused and can be made again.
  const capped = multiple && Number.isSafeInteger(request.maxTotalManaValue)
  const manaValueOf = (cardId) => {
    const cmc = Number(seats.flatMap((seat) => [...(seat.battlefieldCards ?? []), ...(seat.graveyardCards ?? []), ...(seat.exileCards ?? [])])
      .find((entry) => entry.id === cardId)?.cmc)
    return Number.isFinite(cmc) ? Math.max(0, Math.min(999, Math.trunc(cmc))) : 0
  }
  // B26: a target chosen by another player (603.3d).
  const otherChooser = triggerTargetChooser(seats, stackObject, request)
  const chooser = otherChooser?.chooser ?? 'you'
  const program = [...(otherChooser?.before ?? []), ...(multiple
    ? [
      { do: 'chooseObjects', chooser, from: { listed: cards.map((card) => ({ id: String(card.id).slice(0, 64),
        name: String(card.name ?? 'Card').slice(0, 200), seatId: card.seatId,
        ...(capped ? { manaValue: manaValueOf(card.id) } : {}) })) },
      ...(capped ? { listedMaxTotalManaValue: request.maxTotalManaValue } : {}),
      min: Math.min(request.minimumTargets ?? 0, request.maxTargets ?? 1), max: Math.max(1, request.maxTargets ?? 1),
      ...(request.onePerController ? { distinctSeats: true } : {}),
      ...(request.singleGraveyard ? { sameSeat: true } : {}),
      bind: 'triggerTargets', prompt: `Choose up to ${request.maxTargets ?? 1} targets${capped ? ` with total mana value ${request.maxTotalManaValue} or less` : ''} for ${name}.` },
      { op: 'mark', mark: 'triggerTargetsChosen', data, cardsFrom: 'triggerTargets' },
    ]
    : [
      { do: 'chooseOption', chooser, bind: 'triggerTarget', alwaysAsk: true,
        prompt: `Choose a target ${kind} for ${name}${request.optionalSelection ? ', or decline' : ''}.`,
        from: { values: [
          ...(request.candidateSeatIds ?? []).map((seatId) => ({ value: String(seatId), label: `Seat ${seatId}` })),
          ...cards.map((card) => ({ value: String(card.id).slice(0, 64),
            label: `${String(card.name ?? 'Card').slice(0, 150)} (Seat ${card.seatId})` })),
          ...(request.candidateStackObjects ?? []).map((item) => ({ value: String(item.id).slice(0, 64),
            label: `${faceDown.has(item.id) ? 'Face-down spell' : item.name} (on the stack, Seat ${item.seatId})` })),
          ...(request.optionalSelection ? [{ value: 'decline', label: 'Decline' }] : []),
        ].slice(0, 300) } },
      { op: 'mark', mark: 'triggerTargetChosen', data: { ...data, binding: 'triggerTarget' } },
    ])]
  const started = startProcedure(seats, turnState, { kind: 'triggerTarget', controllerSeatId: stackObject.controllerSeatId,
    stackObjectId: stackObject.id, label: name, program }, events)
  if (started.status === 'waiting') return true
  return startNextTriggeredTargetChoice(seats, turnState, events)
}

// Every way to divide `amount` among `count` targets, at least 1 each, in order.
function divisionOptions(amount, count) {
  if (count === 1) return [[amount]]
  const options = []
  for (let first = 1; first <= amount - (count - 1); first += 1) {
    for (const rest of divisionOptions(amount - first, count - 1)) options.push([first, ...rest])
  }
  return options
}

// Whether a mode of a modal trigger has a legal target, if it needs one.
function modeCanBeChosen(seats, turnState, stackObject, mode) {
  // B5: modes chosen together whose targets are target groups (engine/trigger-mode-combinations.mjs).
  const groupDeclared = (mode.instructions ?? []).filter((instruction) => instruction?.type === 'effectProgram')
    .flatMap((instruction) => instruction.targets ?? [])
  if (groupDeclared.some((target) => target.targetGroup === true)) {
    const declarations = groupDeclared.length === 1 && groupDeclared[0]?.targetGroup === true
      ? groupDeclared
      : targetGroupDeclarations(groupDeclared, { anyTargets: true })
    return Boolean(declarations) && targetGroupsCanBeChosen(seats, turnState, stackObject, declarations,
      (target) => isLegalTarget(seats, turnState, target, stackObject.controllerSeatId, stackObject.cardSnapshot))
  }
  // V9A: a mode that targets a spell or ability on the stack needs another object on the stack that is a legal target.
  const stackDeclared = inferTargetsFromInstructions(mode.instructions).filter((target) =>
    target.stackObjectId === 'targetStackObject' || target.stackObjectId === 'targetStackObjectId')
  for (const { stackObjectId: _slot, ...requirements } of stackDeclared) {
    if (!(turnState.stack ?? []).some((item) => item.id !== stackObject.id && isLegalTarget(seats, turnState,
      { ...requirements, stackObjectId: item.id }, stackObject.controllerSeatId, stackObject.cardSnapshot))) return false
  }
  const declared = inferTargetsFromInstructions(mode.instructions).filter((target) =>
    target.cardId === 'targetCard' || target.seatId === 'targetSeat')
  return declared.every(({ cardId, seatId, minTargets, maxTargets: _max, divideAmount: _amount, onePerController: _onePer,
    sameController: _same, ...requirements }) => {
    // EB1: "up to N target ..." in a mode: zero targets is a legal choice.
    if (minTargets === 0) return true
    const legal = (target) => isLegalTarget(seats, turnState, { ...requirements, ...target },
      stackObject.controllerSeatId, stackObject.cardSnapshot)
    const zoneCards = (seat) => {
      if (requirements.zone === 'graveyard') return seat.graveyardCards ?? []
      if (requirements.zone === 'exile') return seat.exileCards ?? []
      if (requirements.zone === 'battlefieldOrExile') return [...(seat.battlefieldCards ?? []), ...(seat.exileCards ?? [])]
      if (requirements.zone === 'battlefieldOrGraveyard') return [...(seat.battlefieldCards ?? []), ...(seat.graveyardCards ?? [])]
      if (requirements.zone === 'graveyardOrExile') return [...(seat.graveyardCards ?? []), ...(seat.exileCards ?? [])]
      return seat.battlefieldCards ?? []
    }
    // EB1: "two target ...": that many legal targets.
    if (Number.isSafeInteger(minTargets) && minTargets > 1) {
      return cardId === 'targetCard' && seatId === undefined
        && seats.flatMap(zoneCards).filter((card) => legal({ cardId: card.id })).length >= minTargets
    }
    return (cardId === 'targetCard' && seats.some((seat) => zoneCards(seat).some((card) => legal({ cardId: card.id }))))
      || (seatId === 'targetSeat' && seats.some((seat) => !seat.isEliminated && legal({ seatId: seat.id })))
  })
}

// Ask for the targets of the next triggered ability on the stack that still
// needs them. Returns whether a choice waits. Targets chosen without asking
// (a choice with only one possible answer) report their `ability-targeted`
// events to `events`; the caller queues the triggers they cause.
export function startNextTriggeredTargetChoice(seats, turnState, events = []) {
  if (turnState.pendingKeywordChoice) return false
  const stack = turnState.stack ?? []
  for (let stackIndex = stack.length - 1; stackIndex >= 0; stackIndex -= 1) {
    const stackObject = stack[stackIndex]
    // A modal trigger: its mode first (601.2b, 603.3c). A mode whose target
    // can't be chosen isn't offered.
    if (Array.isArray(stackObject.triggerModes)) {
      // EK1: and not one chosen before, when the ability says so (700.2).
      const sourceCard = findBattlefieldCard(seats, stackObject.sourceCardId)?.card
      const options = stackObject.triggerModes.flatMap((mode, index) =>
        modeCanBeChosen(seats, turnState, stackObject, mode)
          && (!mode.condition || evaluateSourceCondition(mode.condition, seats, turnState, stackObject.controllerSeatId, stackObject.sourceCardId))
          && !(Number.isSafeInteger(mode.maxModesFromEventX) && (Number.isSafeInteger(stackObject.eventXValue) ? stackObject.eventXValue : 0) < mode.maxModesFromEventX)
          && !(mode.notChosen && chosenModeIndexes(sourceCard, mode.notChosen, turnState).has(index))
          ? [{ id: String(index), name: String(mode.label).slice(0, 200), seatId: stackObject.controllerSeatId }] : [])
      if (options.length === 0) {
        delete stackObject.triggerModes
        continue
      }
      const name = triggerSourceName(seats, stackObject)
      const started = startProcedure(seats, turnState, { kind: 'triggerTarget', controllerSeatId: stackObject.controllerSeatId,
        stackObjectId: stackObject.id, label: name, program: [
          { do: 'chooseObjects', chooser: 'you', from: { listed: options }, min: 1, max: 1, bind: 'triggerMode',
            prompt: `Choose a mode for ${name}.` },
          { op: 'mark', mark: 'triggerModeChosen', data: {}, cardsFrom: 'triggerMode' },
        ] }, events)
      if (started.status === 'waiting') return true
      return startNextTriggeredTargetChoice(seats, turnState, events)
    }
    // "Divided as you choose": the split among the chosen targets (603.3d).
    if (stackObject.pendingDivision) {
      const { amount, labels, upTo } = stackObject.pendingDivision
      const name = triggerSourceName(seats, stackObject)
      // B26: "up to" an amount: every total from one each up to the amount.
      const prompt = `Divide ${upTo === true ? 'up to ' : ''}${amount} among the targets of ${name}.`
      // RV45: every split is listed while there are few; with more, the shares are entered one by one.
      const listed = divisionCount(amount, labels.length, upTo === true) <= MAX_LISTED_DIVISIONS
      const values = !listed ? [] : (upTo === true ? upToDivisionOptions(amount, labels.length, divisionOptions) : divisionOptions(amount, labels.length)).map((shares) => ({ value: shares.join(','),
        label: shares.map((share, index) => `${labels[index]}: ${share}`).join(', ').slice(0, 200) }))
      const started = startProcedure(seats, turnState, { kind: 'triggerTarget', controllerSeatId: stackObject.controllerSeatId,
        ...(listed ? {} : { initialBindings: { divisionTargets: (stackObject.targets ?? []).map((target) => target.cardId !== undefined
          ? { cardId: target.cardId } : { seatId: target.seatId }) } }),
        stackObjectId: stackObject.id, label: name, program: [
          listed ? { do: 'chooseOption', chooser: 'you', bind: 'triggerDivision', alwaysAsk: true, prompt, from: { values } }
            : { do: 'distribute', chooser: 'you', bind: 'triggerDivision', prompt, amount, among: 'divisionTargets', minEach: 1,
              ...(upTo === true ? { upTo: true } : {}) },
          { op: 'mark', mark: 'triggerDivisionChosen', data: { binding: 'triggerDivision' } },
        ] }, events)
      if (started.status === 'waiting') return true
      return startNextTriggeredTargetChoice(seats, turnState, events)
    }
    // B5: target groups (engine/target-groups.mjs), asked one group after another (603.3d).
    const groupDeclarations = triggerTargetGroupDeclarations(stackObject)
    if (groupDeclarations) {
      const next = nextTriggerTargetGroup(seats, turnState, stackObject, groupDeclarations,
        (target) => isLegalTarget(seats, turnState, target, stackObject.controllerSeatId, stackObject.cardSnapshot))
      if (next.remove) {
        stack.splice(stackIndex, 1)
        continue
      }
      if (next.done) continue
      // Nothing to choose for an optional group: it is left unchosen without asking.
      if (next.candidates.length === 0) {
        const skipped = applyTriggerTargetGroup(seats, turnState, stackObject, [], events)
        if (skipped) stack.splice(stackIndex, 1)
        return startNextTriggeredTargetChoice(seats, turnState, events)
      }
      // P6.3E (CR 115.1d): random target selection ("exile target ... chosen at random", Power Pack).
      if (groupDeclarations[next.index]?.randomTarget === true) {
        const picked = next.candidates[randomInt(next.candidates.length)]
        events.push({ type: 'random-target-selected', seatId: stackObject.controllerSeatId, cardId: stackObject.sourceCardId })
        const applied = applyTriggerTargetGroup(seats, turnState, stackObject, [picked.id], events)
        if (applied) stack.splice(stackIndex, 1)
        return startNextTriggeredTargetChoice(seats, turnState, events)
      }
      const name = triggerSourceName(seats, stackObject)
      const maxTotalPower = groupDeclarations[next.index]?.maxTotalPower
      const listed = next.candidates.slice(0, 200).map((candidate) => {
        const entry = { id: String(candidate.id).slice(0, 64), name: candidate.name, seatId: candidate.seatId }
        if (Number.isSafeInteger(maxTotalPower)) {
          const gyCard = seats.flatMap((s) => s.graveyardCards ?? []).find((c) => c.id === candidate.id)
          const p = Number(gyCard?.power)
          entry.power = Number.isFinite(p) ? p : 0
        }
        return entry
      })
      const program = next.counted
        ? [{ do: 'chooseObjects', chooser: 'you', from: { listed }, min: next.min, max: Math.max(1, next.max),
          ...(next.onePerController ? { distinctSeats: true } : {}), ...(next.sameController ? { sameSeat: true } : {}),
          ...(Number.isSafeInteger(maxTotalPower) ? { maxTotalPower } : {}),
          bind: 'triggerGroup', prompt: `Choose up to ${next.max} targets for ${name}.` },
        { op: 'mark', mark: 'triggerTargetGroupChosen', data: {}, cardsFrom: 'triggerGroup' }]
        : [{ do: 'chooseOption', chooser: 'you', bind: 'triggerGroup', alwaysAsk: true,
          prompt: `Choose a target for ${name}${next.optional ? ', or decline' : ''}.`,
          from: { values: [...listed.map((candidate) => ({ value: candidate.id, label: `${candidate.name} (Seat ${candidate.seatId})` })),
            ...(next.optional ? [{ value: 'decline', label: 'Decline' }] : [])].slice(0, 300) } },
        { op: 'mark', mark: 'triggerTargetGroupChosen', data: { binding: 'triggerGroup' } }]
      const started = startProcedure(seats, turnState, { kind: 'triggerTarget', controllerSeatId: stackObject.controllerSeatId,
        stackObjectId: stackObject.id, label: name, program }, events)
      if (started.status === 'waiting') return true
      // A choice that couldn't be made leaves the ability without its targets (603.3d).
      if ((stackObject.targetGroupChoices ?? []).length === next.index && stackObject.targetGroupsDone !== true) stack.splice(stackIndex, 1)
      return startNextTriggeredTargetChoice(seats, turnState, events)
    }
    // TQ4: two declared targets, asked one after the other.
    if (stackObject.targetKind === 'pairedTargets') {
      const paired = pairedTriggerTargetRequest(seats, turnState, stackObject)
      if (paired?.remove) {
        stack.splice(stackIndex, 1)
        continue
      }
      if (paired?.request) return askTriggerTarget(seats, turnState, events, stackObject, false, paired.request)
      continue
    }
    // B25: a spell-or-permanent target (engine/b25-targeting-modal.mjs); with none legal, the ability is removed (603.3d).
    if (stackObject.targetKind === 'spellOrPermanent') {
      const asked = spellOrPermanentTriggerRequest(seats, turnState, stackObject,
        (target) => isLegalTarget(seats, turnState, target, stackObject.controllerSeatId, stackObject.cardSnapshot))
      if (!asked) continue
      if (asked.remove) {
        stack.splice(stackIndex, 1)
        continue
      }
      return askTriggerTarget(seats, turnState, events, stackObject, false, asked.request)
    }
    // TQ3: a declared spell or ability target: the other objects on the
    // stack that meet its requirements. With none, the ability is removed
    // from the stack (603.3d).
    if (stackObject.targetKind === 'stackObject') {
      const stackInstructionIndex = stackObject.instructions.findIndex((instruction) =>
        instruction?.targetStackObjectId === 'targetStackObject')
      if (stackInstructionIndex < 0) continue
      const declared = inferTargetsFromInstructions([stackObject.instructions[stackInstructionIndex]])
        .find((target) => target.stackObjectId === 'targetStackObject' || target.stackObjectId === 'targetStackObjectId')
      const { stackObjectId: _slot, ...requirements } = declared ?? {}
      const candidates = declared ? stack.filter((item) => item.id !== stackObject.id && isLegalTarget(seats, turnState,
        { ...requirements, stackObjectId: item.id }, stackObject.controllerSeatId, stackObject.cardSnapshot)) : []
      if (candidates.length === 0) {
        stack.splice(stackIndex, 1)
        continue
      }
      return askTriggerTarget(seats, turnState, events, stackObject, false, {
        instructionIndex: stackInstructionIndex,
        targetKind: 'stackObject',
        candidateStackObjects: candidates.slice(0, 200).map((item) => ({ id: item.id,
          name: String(item.cardSnapshot?.name ?? item.label ?? 'Spell').slice(0, 150), seatId: item.controllerSeatId })),
      })
    }
    const instructionIndex = stackObject.instructions.findIndex((instruction) =>
      (TRIGGER_TARGET_KINDS.has(stackObject.targetKind)
        && inferTargetsFromInstructions([instruction]).some((target) =>
          ['targetCard', 'secondTargetCard'].includes(target.cardId)
          || target.seatId === 'targetSeat')))
    if (instructionIndex < 0) continue
    const instruction = stackObject.instructions[instructionIndex]
    // A7: a target filter read against the trigger's event bindings and its source ("a creature card with lesser toughness"
    // than the creature that died; "equal or lesser power" than this creature as it died).
    const inferredTargets = inferTargetsFromInstructions([instruction]).map((target) => target.where
      ? { ...target, whereBindings: instruction.bindings ?? target.whereBindings ?? {}, whereSourceCardId: stackObject.sourceCardId } : target)
    if (stackObject.multipleTargets === true
      && stackObject.multipleTargetsChosen === true) continue
    if (TRIGGER_TARGET_KINDS.has(stackObject.targetKind)
      && inferredTargets.some((target) =>
        ['targetCard', 'secondTargetCard'].includes(target.cardId)
        || target.seatId === 'targetSeat')) {
      const targetTemplate = inferredTargets
        .find((target) => ['targetCard', 'secondTargetCard'].includes(target.cardId))
      const declaredPlayerTarget = inferredTargets.find((target) => target.seatId === 'targetSeat')
      const playerTargetRequirements = {
        ...(declaredPlayerTarget?.requirePlayer === true ? { requirePlayer: true } : {}),
        ...(declaredPlayerTarget?.requireOpponent === true ? { requireOpponent: true } : {}),
      }
      const sourceCard = findBattlefieldCard(seats, stackObject.sourceCardId)?.card
      const targetManaValue = instruction.targetManaValueEqualsSourceCounters
        ? getCounterAmount(sourceCard, instruction.targetManaValueEqualsSourceCounters)
        : null
      const legalTargetTemplate = targetTemplate
        ? {
          ...targetTemplate,
          ...(stackObject.targetKind === 'graveyardCard'
            || stackObject.targetKind === 'graveyardCreature'
            ? { zone: 'graveyard' }
            : {}),
          ...(stackObject.targetKind === 'permanent' ? { requirePermanent: true } : {}),
          ...(instruction.targetFilter === 'artifact'
            || instruction.targetFilter === 'artifactCreature'
            || instruction.targetFilter === 'noncreatureArtifact'
            ? { requireArtifact: true }
            : {}),
          ...(instruction.targetFilter === 'artifactCreature' ? { requireCreature: true } : {}),
          ...(instruction.targetFilter === 'noncreatureArtifact'
            ? { requireNoncreature: true }
            : {}),
          ...(instruction.excludeSourceCard === true
            ? { excludeCardId: stackObject.sourceCardId }
            : {}),
          ...(stackObject.targetKind === 'creatureOrPlaneswalker'
            ? { requirePermanent: true, requireCreatureOrPlaneswalker: true }
            : {}),
          // A declared "target permanent or player" (requirePermanent and no other requirement; Maulfist
          // Revolutionary) keeps every permanent; otherwise "any target" (a creature, planeswalker or battle).
          ...(stackObject.targetKind === 'anyDamageTarget'
            ? { requirePermanent: true, ...(declaresPermanentOrPlayer(targetTemplate) ? {} : { requireAnyDamageTarget: true }) } : {}),
          ...(stackObject.targetKind === 'playerOrPlaneswalker'
            ? { requirePlaneswalker: true } : {}),
          ...(stackObject.targetNoncreature === true ? { requireNoncreature: true } : {}),
          ...(instruction.targetController === 'opponent' && stackObject.targetKind !== 'playerOrPlaneswalker'
            ? { requireOpponentControlled: true } : {}),
          ...(instruction.targetController === 'controller' ? { requireController: true } : {}),
          ...(Number.isSafeInteger(instruction.targetManaValueAtMost)
            ? { requireManaValueAtMost: instruction.targetManaValueAtMost } : {}),
          ...(Number.isSafeInteger(instruction.targetManaValueAtLeast)
            ? { requireManaValueAtLeast: instruction.targetManaValueAtLeast } : {}),
          ...(Number.isSafeInteger(targetManaValue)
            ? {
              requireManaValue: targetManaValue,
              requireManaValueAtLeast: targetManaValue,
              requireManaValueAtMost: targetManaValue,
            } : {}),
          ...(instruction.targetFilter === 'artifactOrCreature'
            ? { requireArtifactOrCreature: true }
            : {}),
          ...(instruction.targetFilter === 'artifactOrLand'
            ? { requireArtifactOrLand: true }
            : {}),
        }
        : targetTemplate
      // "Up to two target creatures": a declared target with a range.
      const countedTarget = inferredTargets.find((target) => Number.isSafeInteger(target.maxTargets))
      if (countedTarget) {
        const { cardId: _slot, seatId: seatSlot, minTargets, maxTargets: printedMax, divideAmount, onePerController, sameController,
          differentCardTypes, maxTotalManaValue, maxTargetsCount: _count, ...requirements } = countedTarget
        // UX1: "up to X target ...": X counted as the targets are chosen.
        const maxTargets = countedTargetLimit(seats, turnState, stackObject, instruction, countedTarget)
        const resolvedDivideAmount = divideAmount !== undefined
          ? resolveDivideAmount(seats, turnState, stackObject, instruction, countedTarget) : undefined
        const zoneCards = (seat) => {
          if (requirements.zone === 'graveyard') return seat.graveyardCards ?? []
          if (requirements.zone === 'exile') return seat.exileCards ?? []
          if (requirements.zone === 'battlefieldOrExile') return [...(seat.battlefieldCards ?? []), ...(seat.exileCards ?? [])]
          if (requirements.zone === 'battlefieldOrGraveyard') return [...(seat.battlefieldCards ?? []), ...(seat.graveyardCards ?? [])]
          if (requirements.zone === 'graveyardOrExile') return [...(seat.graveyardCards ?? []), ...(seat.exileCards ?? [])]
          return seat.battlefieldCards ?? []
        }
        // V10B: "up to one target player" declares no card slot: only the players are listed.
        const candidateCards = (_slot === undefined && requirements.requirePlayer === true ? [] : seats.filter((seat) => !seat.isEliminated).flatMap((seat) => zoneCards(seat)
          .map((card) => ({ id: card.id, name: card.name, seatId: seat.id }))))
          .filter((candidate) => isLegalTarget(seats, turnState, { ...requirements, cardId: candidate.id },
            stackObject.controllerSeatId, stackObject.cardSnapshot))
        // "Any target": the players are listed too, as `seat:<id>`.
        const candidatePlayers = seatSlot !== 'targetSeat' ? [] : seats.filter((seat) => !seat.isEliminated
          && isLegalTarget(seats, turnState, { ...requirements, seatId: seat.id }, stackObject.controllerSeatId, stackObject.cardSnapshot))
          .map((seat) => ({ id: `${SEAT_CANDIDATE_PREFIX}${seat.id}`, name: `Seat ${seat.id}`, seatId: seat.id }))
        const candidates = [...candidateCards, ...candidatePlayers]
        // `onePerController: 'each'` ("for each player, target land that player controls", no "up to"): a target for every player who has a legal one.
        const requiredTargets = onePerController === 'each' ? new Set(candidateCards.map((candidate) => candidate.seatId)).size : minTargets
        if (resolvedDivideAmount === 0 || candidates.length === 0 || candidates.length < requiredTargets || maxTargets === 0 && printedMax > 0) {
          // DF2: without a target the rest still happens, if none is needed.
          stackObject.instructions[instructionIndex] = (minTargets === 0 || resolvedDivideAmount === 0) ? untargetedRemainder(instruction) : noEffectProgram()
          continue
        }
        stackObject.multipleTargets = true
        return askTriggerTarget(seats, turnState, events, stackObject, true, {
          instructionIndex,
          targetKind: stackObject.targetKind,
          candidateCards: candidates,
          // Each target of a divided amount gets at least 1.
          maxTargets: Math.min(maxTargets, candidates.length, resolvedDivideAmount ?? Number.POSITIVE_INFINITY),
          minimumTargets: resolvedDivideAmount !== undefined && countedTarget.divideAmongUpTo !== true && countedTarget.divideUpTo !== true ? Math.max(1, requiredTargets) : requiredTargets,
          perTarget: true,
          ...(resolvedDivideAmount !== undefined ? { divideAmount: resolvedDivideAmount } : {}),
          ...(onePerController === true || onePerController === 'each' ? { onePerController: true } : {}),
          // ZP2: all from one graveyard (the request's same-seat check).
          ...(sameController === true ? { singleGraveyard: true } : {}),
          ...(differentCardTypes === true ? { differentCardTypes: true } : {}),
          // RV38: enforce total mana value cap on triggered counted targets (e.g., Joshua / Phoenix Chapter III).
          ...(Number.isSafeInteger(maxTotalManaValue) ? { maxTotalManaValue }
            // B26: a total counted as the targets are chosen ("total mana value X or less, where X is the result").
            : countedTarget.maxTotalManaValueCount !== undefined
              ? { maxTotalManaValue: countedTargetLimit(seats, turnState, stackObject, instruction, { maxTargets: 999, maxTargetsCount: countedTarget.maxTotalManaValueCount }) }
              : {}),
        })
      }
      if (stackObject.multipleTargets === true
        && stackObject.targetKind === 'graveyardCard'
        && targetTemplate) {
        const candidateCards = seats.filter((seat) => instruction.targetController === 'any'
          || seat.id === stackObject.controllerSeatId).flatMap((seat) =>
          (seat.graveyardCards ?? [])
            .filter((card) => card.isToken !== true)
            .map((card) => ({ id: card.id, name: card.name, seatId: seat.id })))
          .filter((candidate) => {
            const graveyardCard = seats.find((seat) => seat.id === candidate.seatId)
              ?.graveyardCards?.find((card) => card.id === candidate.id)
            const typeLine = graveyardCard?.type_line ?? ''
            return (instruction.targetFilter !== 'instantOrSorcery'
                || /\b(?:Instant|Sorcery)\b/i.test(typeLine))
              && (instruction.targetFilter !== 'sorcery' || /\bSorcery\b/i.test(typeLine))
              && (instruction.targetFilter !== 'creature' || /\bCreature\b/i.test(typeLine))
              && (instruction.targetFilter !== 'artifact' || /\bArtifact\b/i.test(typeLine))
              && (!Number.isSafeInteger(targetManaValue)
                || Number(graveyardCard?.cmc ?? graveyardCard?.mana_value ?? 0)
                  === targetManaValue)
          })
        if (candidateCards.length === 0 || candidateCards.length < (instruction.minimumTargets ?? 0)) {
          stackObject.instructions[instructionIndex] = noEffectProgram()
          stackObject.multipleTargetsChosen = true
          continue
        }
        return askTriggerTarget(seats, turnState, events, stackObject, true, {
          instructionIndex,
          targetKind: 'graveyardCard',
          candidateCards,
          maxTargets: instruction.maxTargets,
          minimumTargets: instruction.minimumTargets ?? 0,
          ...(instruction.singleGraveyard === true ? { singleGraveyard: true } : {}),
        })
      }
      if (stackObject.multipleTargets === true
        && stackObject.targetKind === 'permanent'
        && instruction.targetController === 'controller'
        && targetTemplate) {
        const candidateCards = (seats.find((seat) =>
          seat.id === stackObject.controllerSeatId)?.battlefieldCards ?? [])
          .map((card) => ({ id: card.id, name: card.name, seatId: stackObject.controllerSeatId }))
          .filter((candidate) => candidate.id !== stackObject.sourceCardId
            && isLegalTarget(seats, turnState,
              { ...legalTargetTemplate, cardId: candidate.id },
              stackObject.controllerSeatId, stackObject.cardSnapshot))
        if (candidateCards.length === 0 || candidateCards.length < (instruction.minimumTargets ?? 0)) {
          stackObject.instructions[instructionIndex] = noEffectProgram()
          stackObject.multipleTargetsChosen = true
          continue
        }
        return askTriggerTarget(seats, turnState, events, stackObject, true, {
          instructionIndex,
          targetKind: stackObject.targetKind,
          candidateCards,
          maxTargets: Math.min(instruction.maxTargets ?? 2, candidateCards.length),
          minimumTargets: instruction.minimumTargets ?? 0,
        })
      }
      if (stackObject.multipleTargets === true
        && stackObject.targetKind === 'creature'
        && (Number.isSafeInteger(stackObject.maxTargets)
          || Number.isSafeInteger(instruction.maxTargets)
          || instruction.supportXTargets === true)
        && targetTemplate) {
        const candidateCards = seats.flatMap((seat) => (seat.battlefieldCards ?? []).map((card) => ({
          id: card.id, name: card.name, seatId: seat.id,
        }))).filter((candidate) => isLegalTarget(seats, turnState,
          { ...legalTargetTemplate, cardId: candidate.id },
          stackObject.controllerSeatId, stackObject.cardSnapshot))
        if (candidateCards.length === 0 || candidateCards.length < (instruction.minimumTargets ?? 0)) {
          stackObject.instructions[instructionIndex] = noEffectProgram()
          stackObject.multipleTargetsChosen = true
          continue
        }
        return askTriggerTarget(seats, turnState, events, stackObject, true, {
          instructionIndex,
          targetKind: 'creature',
          candidateCards,
          maxTargets: Math.min(stackObject.maxTargets ?? instruction.maxTargets ?? stackObject.eventXValue
            ?? candidateCards.length, candidateCards.length),
          minimumTargets: instruction.minimumTargets ?? 0,
        })
      }
      if (stackObject.multipleTargets === true
        && instruction.onePerController === true
        && stackObject.targetKind === 'permanent'
        && targetTemplate) {
        const candidateCards = seats.filter((seat) =>
          !seat.isEliminated
          && (instruction.includeController === true || seat.id !== stackObject.controllerSeatId))
          .flatMap((seat) => (seat.battlefieldCards ?? []).map((card) => ({
            id: card.id,
            name: card.name,
            seatId: seat.id,
          })))
          .filter((candidate) => isLegalTarget(
            seats,
            turnState,
            { ...legalTargetTemplate, cardId: candidate.id },
            stackObject.controllerSeatId,
            stackObject.cardSnapshot,
          ))
        if (candidateCards.length === 0 || candidateCards.length < (instruction.minimumTargets ?? 0)) {
          stackObject.instructions[instructionIndex] = noEffectProgram()
          stackObject.multipleTargetsChosen = true
          continue
        }
        const eligibleOpponentCount = new Set(candidateCards.map((candidate) => candidate.seatId)).size
        return askTriggerTarget(seats, turnState, events, stackObject, true, {
          instructionIndex,
          targetKind: 'permanent',
          candidateCards,
          maxTargets: Math.min(instruction.maxTargets ?? 3, eligibleOpponentCount),
          minimumTargets: instruction.minimumTargets ?? 0,
          onePerController: true,
        })
      }
      if (stackObject.targetKind === 'player') {
        const candidateSeatIds = seats.filter((seat) =>
          seat.resumeToken && !seat.isEliminated
            && (instruction.targetController !== 'opponent'
              || seat.id !== stackObject.controllerSeatId))
          .filter((seat) => isLegalTarget(
            seats,
            turnState,
            { ...playerTargetRequirements, seatId: seat.id },
            stackObject.controllerSeatId,
            stackObject.cardSnapshot,
          )).map((seat) => seat.id)
          // B26: a player target judged against the player choosing it.
          .filter((seatId, _index, all) => chooserRelativeSeatIds(seats, turnState, stackObject, instruction, all, evaluateCondition).includes(seatId))
        if (candidateSeatIds.length === 0) {
          stack.splice(stackIndex, 1)
          continue
        }
        return askTriggerTarget(seats, turnState, events, stackObject, false, {
          instructionIndex,
          targetKind: 'player',
          candidateSeatIds,
        })
      }
      if (['playerOrPlaneswalker', 'anyDamageTarget', 'creatureOrPlaneswalker']
        .includes(stackObject.targetKind)) {
        const candidateSeatIds = seats.filter((seat) =>
          seat.resumeToken && !seat.isEliminated
            && (instruction.targetController !== 'opponent'
              || seat.id !== stackObject.controllerSeatId))
          .filter((seat) => isLegalTarget(
            seats,
            turnState,
            { ...playerTargetRequirements, seatId: seat.id },
            stackObject.controllerSeatId,
            stackObject.cardSnapshot,
          )).map((seat) => seat.id)
        const candidateCards = legalTargetTemplate
          ? seats.filter((seat) => !seat.isEliminated)
            .flatMap((seat) => (seat.battlefieldCards ?? []).map((card) => ({
              id: card.id,
              name: card.name,
              seatId: seat.id,
            })))
            .filter((candidate) => isLegalTarget(
              seats,
              turnState,
              { ...legalTargetTemplate, cardId: candidate.id },
              stackObject.controllerSeatId,
              stackObject.cardSnapshot,
            ))
          : []
        if (candidateSeatIds.length === 0 && candidateCards.length === 0) {
          if (instruction.optionalTarget === true) {
            stackObject.instructions[instructionIndex] = untargetedRemainder(instruction)
            continue
          }
          stack.splice(stackIndex, 1)
          continue
        }
        return askTriggerTarget(seats, turnState, events, stackObject, false, {
          instructionIndex,
          targetKind: stackObject.targetKind,
          candidateSeatIds,
          // A saved choice lists at most 200 cards.
          candidateCards: candidateCards.slice(0, 200),
          ...(instruction.optionalAction === true || instruction.optionalTarget === true
            ? { optionalSelection: true }
            : {}),
        })
      }
      const manaValueMatchCard = typeof instruction.manaValueMatchCardId === 'string'
        ? findBattlefieldCard(seats, instruction.manaValueMatchCardId)?.card
        : null
      const candidateCards = targetTemplate
        ? (['graveyardCreature', 'graveyardCard'].includes(stackObject.targetKind)
          ? seats.flatMap((seat) => {
            // A declared graveyard target says whose graveyard in its requirements.
            const matchesOwner = targetTemplate.zone === 'graveyard' ? true
              : Number.isSafeInteger(instruction.targetSeatId)
              ? seat.id === instruction.targetSeatId
              : instruction.targetController === 'opponent'
                ? seat.id !== stackObject.controllerSeatId
                : instruction.targetController === 'any' || seat.id === stackObject.controllerSeatId
            return matchesOwner
              ? (seat.graveyardCards ?? []).map((card) => ({
                id: card.id,
                name: card.name,
                seatId: seat.id,
              }))
              : []
          })
          : stackObject.targetKind === 'creature'
            ? instruction.targetController === 'opponent'
              ? seats.filter((seat) => !seat.isEliminated)
                .flatMap((seat) => (seat.battlefieldCards ?? []).map((card) => ({
                  id: card.id,
                  name: card.name,
                  seatId: seat.id,
                })))
              : getChoiceCreatureCandidates(seats, stackObject.controllerSeatId, turnState)
            : targetTemplate.zone === 'battlefieldOrExile'
              ? seats.flatMap((seat) => seat.isEliminated ? [] : [...(seat.battlefieldCards ?? []), ...(seat.exileCards ?? [])].map((card) => ({ id: card.id, name: card.name, seatId: seat.id })))
              : targetTemplate.zone === 'battlefieldOrGraveyard'
                ? seats.flatMap((seat) => seat.isEliminated ? [] : [...(seat.battlefieldCards ?? []), ...(seat.graveyardCards ?? [])].map((card) => ({ id: card.id, name: card.name, seatId: seat.id })))
                : targetTemplate.zone === 'graveyardOrExile'
                  ? seats.flatMap((seat) => seat.isEliminated ? [] : [...(seat.graveyardCards ?? []), ...(seat.exileCards ?? [])].map((card) => ({ id: card.id, name: card.name, seatId: seat.id })))
                  : targetTemplate.zone === 'exile'
                    ? seats.flatMap((seat) => seat.isEliminated ? [] : (seat.exileCards ?? []).map((card) => ({ id: card.id, name: card.name, seatId: seat.id })))
                    : seats.flatMap((seat) => seat.isEliminated
                      ? []
                      : (seat.battlefieldCards ?? []).map((card) => ({
                        id: card.id,
                        name: card.name,
                        seatId: seat.id,
                      }))))
          .filter((candidate) => (targetTemplate?.excludeSourceCard !== true
            || candidate.id !== stackObject.sourceCardId)
            && (instruction.targetController !== 'opponent'
              || candidate.seatId !== stackObject.controllerSeatId)
            && (instruction.targetController !== 'controller'
              || candidate.seatId === stackObject.controllerSeatId)
            && (instruction.targetMustBeCrewedBySource !== true
              || crewedThisTurn(findBattlefieldCard(seats, stackObject.sourceCardId)?.card, candidate.id,
                findBattlefieldCard(seats, candidate.id)?.card.battlefieldExits ?? 0))
            && (instruction.excludeAttachedCreature !== true
              || candidate.id !== findBattlefieldCard(seats, stackObject.sourceCardId)
                ?.card.attachedToCardId)
            && (instruction.distinctFromPreviouslySelectedTargets !== true
              || !(stackObject.targets ?? []).some((target) => target.cardId === candidate.id))
            && (!Number.isSafeInteger(instruction.targetControllerSeatId)
              || candidate.seatId === instruction.targetControllerSeatId)
            && (!manaValueMatchCard
              || Number.isFinite(manaValueMatchCard.cmc)
                && findBattlefieldCard(seats, candidate.id)?.card.cmc === manaValueMatchCard.cmc)
            && (instruction.targetFilter !== 'instantOrSorcery'
              || /\b(?:Instant|Sorcery)\b/i.test(seats.find((seat) => seat.id === candidate.seatId)
                ?.graveyardCards?.find((card) => card.id === candidate.id)?.type_line ?? ''))
            && (!Number.isSafeInteger(targetManaValue)
              || Number(seats.find((seat) => seat.id === candidate.seatId)
                ?.graveyardCards?.find((card) => card.id === candidate.id)
                ?.cmc ?? seats.find((seat) => seat.id === candidate.seatId)
                ?.graveyardCards?.find((card) => card.id === candidate.id)
                ?.mana_value ?? 0) === targetManaValue)
            && isLegalTarget(
              seats,
              turnState,
              { ...legalTargetTemplate, cardId: candidate.id },
              stackObject.controllerSeatId,
              stackObject.cardSnapshot,
            ))
        : []
      if (candidateCards.length === 0) {
        if (instruction.optionalAction === true || instruction.optionalTarget === true) {
          stackObject.instructions[instructionIndex] = instruction.optionalTarget === true
            ? untargetedRemainder(instruction) : noEffectProgram()
          return startNextTriggeredTargetChoice(seats, turnState, events)
        }
        stack.splice(stackIndex, 1)
        continue
      }
      return askTriggerTarget(seats, turnState, events, stackObject, false, {
        instructionIndex,
        targetKind: stackObject.targetKind,
        ...(stackObject.targetNoncreature === true ? { targetNoncreature: true } : {}),
        ...(instruction.optionalAction === true || instruction.optionalTarget === true
          ? { optionalSelection: true }
          : {}),
        // A saved choice lists at most 200 cards.
        candidateCards: candidateCards.slice(0, 200),
      })
    }
  }
  return false
}
