import { spellOrPermanentTarget } from '../engine/modal-and-spell-targets.mjs'
import { isFaceDownPermanent } from '../engine/object-characteristics.mjs'
import { noteTargetExits, chooseTargetGroups, fillTargetGroupSlots, legacyTargetGroups, targetGroupDeclarations } from '../engine/target-groups.mjs'

import { nextSpellTargetGroup, offerDeclaredTargets, singleTargetGroup } from '../engine/target-group-choice.mjs'

import { countedTargetLimit, resolveDivideAmount } from '../engine/quantities.mjs'
import { randomInt } from '../engine/random.mjs'
import { startProcedure } from '../engine/index.mjs'
import { normalizeActivated } from '../engine/card-definition.mjs'
import { flagbearerTargetingError } from '../engine/domains/combat-runtime.mjs'
import { findBattlefieldCard } from '../rules-characteristics.mjs'
import { getCardActivatedAbilities, getBattlefieldTriggeredAbilities } from '../card-rules.mjs'
import { dividedShares, isLegalTarget, sourceWithAnnouncedX } from '../rules-targeting.mjs'
import { targetsHaveDistinctControllers, targetsShareController, withChosenControllers } from './declared-targets.mjs'
import { queueTriggeredAbilities } from '../rules-triggers/queue.mjs'

// A rule-sequence ability without legacy target fields whose effect program
// declares exactly one target (effect-engine abilities): the declaration.
export function declaredAbilityTarget(ability) {
  if (ability?.kind !== 'ruleSequence' || ability.target.kind !== undefined || ability.target.filter !== undefined
    || ability.target.artifact !== undefined || ability.target.opponentChooses || ability.target.opponentChoosesCreature
    || ability.target.opponentChoosesRedirect || ability.target.multiple
    // A graveyard target is chosen through the graveyard-target activation.
    || ability.target.graveyardFilter !== undefined) return null
  const declared = (ability.effect ?? []).filter((instruction) => instruction?.type === 'effectProgram')
    .flatMap((instruction) => instruction.targets ?? [])
  return declared.length === 1 ? declared[0] : null
}

// Activate an ability whose target is declared by its effect program: the
// chosen object must be legal for the declaration before costs are paid;
// the activation then runs without the legacy target fields, and the
// declared target is put on the new stack object and fills the program's
// target slots.
const UNFILLED_TARGET_SLOTS = new Set(['targetCard', 'targetSeat', 'targetStackObject', 'targetStackObjectId'])
export function activateWithDeclaredTarget(seats, turnState, request, ability, declared, card, activateFn) {
  if (Number.isSafeInteger(declared.maxTargets)) {
    return activateWithCountedTargets(seats, turnState, request, declared, card, activateFn)
  }
  const { cardId: declaredCard, seatId: declaredSeat, stackObjectId: declaredStack, opponentChooses, randomTarget, ...requirements } = declared
  let { targetCardId, targetSeatId, targetStackObjectId } = request
  // P6.5E (Goblin Test Pilot): activated ability targeting any target chosen at random.
  if (randomTarget === true && targetCardId === undefined && targetSeatId === undefined && targetStackObjectId === undefined) {
    const candidates = []
    if (declaredCard === 'targetCard') {
      for (const s of seats ?? []) {
        for (const perm of s.battlefieldCards ?? []) {
          if (perm.isPhasedOut === true) continue
          if (isLegalTarget(seats, turnState, { ...requirements, cardId: perm.id }, request.actorSeatId, sourceWithAnnouncedX(card, request.xValue))) {
            candidates.push({ cardId: perm.id })
          }
        }
      }
    }
    if (declaredSeat === 'targetSeat') {
      for (const s of seats ?? []) {
        if (s.isEliminated) continue
        if (isLegalTarget(seats, turnState, { ...requirements, seatId: s.id }, request.actorSeatId, sourceWithAnnouncedX(card, request.xValue))) {
          candidates.push({ seatId: s.id })
        }
      }
    }
    if (candidates.length === 0) return { ok: false, error: 'There are no legal targets for this ability.' }
    const pick = candidates[randomInt(candidates.length)]
    targetCardId = pick.cardId
    targetSeatId = pick.seatId
    request = { ...request, randomTargetSelected: true }
  }
  // RV45/T2: a spell-or-permanent target or exile target, offered as the client asks (engine/target-group-choice.mjs).
  if ((spellOrPermanentTarget(declared) || declared.zone === 'exile') && targetCardId === undefined && targetSeatId === undefined && targetStackObjectId === undefined
    && (request.askTargetGroups === true || request.targetGroups !== undefined)) {
    const asked = singleTargetGroup(seats, turnState, declared, request.targetGroups ?? [],
      (target) => isLegalTarget(seats, turnState, target, request.actorSeatId, sourceWithAnnouncedX(card, request.xValue)), { object: 'ability' })
    if (!asked.target) return { ok: false, error: asked.error ?? 'Choose the target of this ability.', ...(asked.choice ? { targetGroupChoice: asked.choice } : {}) }
    targetCardId = asked.target.cardId
    targetStackObjectId = asked.target.stackObjectId
    request = { ...request, targetGroups: undefined, askTargetGroups: undefined }
  }
  const chosen = [typeof targetStackObjectId === 'string', typeof targetCardId === 'string',
    Number.isSafeInteger(targetSeatId)].filter(Boolean).length
  if (opponentChooses === true && chosen === 0 && declaredCard === 'targetCard') {
    const legalOpponentSeatIds = seats
      .filter((s) => s.id !== request.actorSeatId && !s.isEliminated && (s.battlefieldCards ?? []).some((perm) =>
        isLegalTarget(seats, turnState, { ...requirements, cardId: perm.id }, request.actorSeatId, sourceWithAnnouncedX(card, request.xValue))))
      .map((s) => s.id)
    if (legalOpponentSeatIds.length === 0) {
      return { ok: false, error: 'No opponent controls a legal target for this ability.' }
    }
    const stackSize = (turnState.stack ?? []).length
    const response = activateFn(seats, turnState, { ...request, targetCardId: undefined,
      targetSeatId: undefined, targetStackObjectId: undefined, declaredTargetChosen: true, declaredTargetCardIds: [] })
    if (!response.ok) return response
    const stackObject = (turnState.stack ?? []).slice(stackSize).find((item) => item.kind === 'activatedAbility'
      && item.sourceCardId === card.id && item.activatedAbilityIndex === request.abilityIndex)
    if (!stackObject) return response
    const instructionIndex = (stackObject.instructions ?? []).findIndex((inst) => inst?.type === 'effectProgram' && (inst.targets ?? []).length > 0)
    if (instructionIndex >= 0) stackObject.instructions[instructionIndex].targetCardId = 'opponentChoiceCard'
    const program = legalOpponentSeatIds.length === 1
      ? [
        {
          do: 'chooseTarget',
          chooser: { seat: legalOpponentSeatIds[0] },
          addTarget: true,
          bind: 'opponentChoice',
          prompt: `${card.name.slice(0, 200)}: choose a target permanent you control.`,
          target: { ...requirements, requireControllerSeatId: legalOpponentSeatIds[0] },
        },
        { op: 'mark', mark: 'instructionCardChosen', cardFrom: 'opponentChoice', data: { instructionIndex: Math.max(0, instructionIndex), slot: 'targetCardId' } },
      ]
      : [
        { do: 'choosePlayer', chooser: 'you', from: 'opponents', bind: 'oppChooser', prompt: `${card.name.slice(0, 200)}: choose an opponent to choose a target.` },
        {
          do: 'chooseTarget',
          chooser: { binding: 'oppChooser' },
          addTarget: true,
          bind: 'opponentChoice',
          prompt: `${card.name.slice(0, 200)}: choose a target permanent you control.`,
          target: { ...requirements },
        },
        { op: 'mark', mark: 'instructionCardChosen', cardFrom: 'opponentChoice', data: { instructionIndex: Math.max(0, instructionIndex), slot: 'targetCardId' } },
      ]
    startProcedure(seats, turnState, {
      kind: 'activationTarget',
      controllerSeatId: request.actorSeatId,
      stackObjectId: stackObject.id,
      sourceCardId: card.id,
      label: card.name,
      program,
    }, [])
    return response
  }
  const effectiveReqs = { ...requirements }
  if (effectiveReqs.requireManaValueEqualToX === true && Number.isSafeInteger(request.xValue)) {
    effectiveReqs.requireManaValue = request.xValue
    delete effectiveReqs.requireManaValueEqualToX
  }
  if (effectiveReqs.requireManaValueAtMostX === true && Number.isSafeInteger(request.xValue)) {
    effectiveReqs.requireManaValueAtMost = request.xValue
    delete effectiveReqs.requireManaValueAtMostX
  }
  if (effectiveReqs.requireManaValueEqualToXPlusOne === true && Number.isSafeInteger(request.xValue)) {
    effectiveReqs.requireManaValue = request.xValue + 1
    delete effectiveReqs.requireManaValueEqualToXPlusOne
  }
  const target = chosen !== 1 ? null
    : typeof targetStackObjectId === 'string' && declaredStack === 'targetStackObjectId'
      ? { ...effectiveReqs, stackObjectId: targetStackObjectId }
      : typeof targetCardId === 'string' && declaredCard === 'targetCard' ? { ...effectiveReqs, cardId: targetCardId }
        : Number.isSafeInteger(targetSeatId) && declaredSeat === 'targetSeat' ? { ...effectiveReqs, seatId: targetSeatId }
          : null
  if (!target) return { ok: false, error: 'Choose one target of the kind this ability requires.' }
  if (!isLegalTarget(seats, turnState, target, request.actorSeatId, sourceWithAnnouncedX(card, request.xValue))) {
    return { ok: false, error: 'That is not a legal target for this ability.' }
  }
  if (declaredCard === 'targetCard') {
    const flagErr = flagbearerTargetingError(
      seats, turnState, request.actorSeatId,
      typeof target.cardId === 'string' ? [target.cardId] : [],
      (fbId) => isLegalTarget(seats, turnState, { ...requirements, cardId: fbId }, request.actorSeatId, sourceWithAnnouncedX(card, request.xValue)),
    )
    if (flagErr) return { ok: false, error: flagErr }
  }
  const stackSize = (turnState.stack ?? []).length
  const response = activateFn(seats, turnState, { ...request, targetCardId: undefined,
    targetSeatId: undefined, targetStackObjectId: undefined, declaredTargetChosen: true,
    declaredTargetCardIds: target.cardId ? [target.cardId] : [] })
  if (!response.ok) return response
  const stackObject = (turnState.stack ?? []).slice(stackSize).find((item) => item.kind === 'activatedAbility'
    && item.sourceCardId === card.id && item.activatedAbilityIndex === request.abilityIndex)
  if (!stackObject) return response
  stackObject.targets = [...(stackObject.targets ?? []), target]
  reportDeclaredTargets(seats, turnState, stackObject, [target], request.actorSeatId, response)
  const slots = { targetCard: ['targetCardId', target.cardId], targetSeat: ['targetSeatId', target.seatId],
    targetStackObjectId: ['targetStackObjectId', target.stackObjectId] }
  for (const instruction of stackObject.instructions ?? []) {
    if (instruction?.type !== 'effectProgram' || !(instruction.targets ?? []).length) continue
    for (const placeholder of [declaredCard, declaredSeat, declaredStack]) {
      const [field, value] = slots[placeholder] ?? []
      if (field && value !== undefined) instruction[field] = value
      // The kind of target not chosen ("any target" chosen as a player) keeps
      // no placeholder, as on a spell.
      else if (field && UNFILLED_TARGET_SLOTS.has(instruction[field])) delete instruction[field]
    }
  }
  return response
}

// B5: an activated ability whose effect programs declare two to four targets
// (engine/target-groups.mjs): chosen as `request.targetGroups`, or from the
// single target fields (`targetCardId` / `targetSeatId`, `secondTargetCardId`,
// `targetStackObjectId`, `targetCardIds`), checked before costs are paid.
// Whether the client asks the server for this ability's targets one group at a time (an ability as its card definition lists it).
export function abilityHasTargetGroups(ability) {
  const normalized = normalizeActivated(ability)
  const declared = declaredAbilityTarget(normalized)
  return declaredAbilityTargetGroups(normalized) !== null
    || spellOrPermanentTarget(declared)
    || ['exile', 'battlefieldOrExile', 'graveyardOrExile', 'battlefieldOrGraveyard'].includes(declared?.zone)
    || (Number.isSafeInteger(declared?.maxTargets) && declared.xTargets !== undefined)
}
export function declaredAbilityTargetGroups(ability) {
  if (ability?.kind !== 'ruleSequence' || ability.target.kind !== undefined || ability.target.filter !== undefined
    || ability.target.multiple || ability.target.graveyardFilter !== undefined) return null
  const declared = (ability.effect ?? []).filter((instruction) => instruction?.type === 'effectProgram')
    .flatMap((instruction) => instruction.targets ?? [])
  return targetGroupDeclarations(declared, { anyTargets: true })
}
export function activateWithTargetGroups(seats, turnState, request, declarations, card, activateFn) {
  const nextGroup = request.askTargetGroups !== true ? null : nextSpellTargetGroup(seats, turnState, declarations, request.targetGroups ?? [],
    (target) => isLegalTarget(seats, turnState, target, request.actorSeatId, sourceWithAnnouncedX(card, request.xValue)), { xValue: request.xValue, object: 'ability' })
  if (nextGroup) return { ok: false, error: nextGroup.error ?? 'Choose the targets of this ability.', ...(nextGroup.choice ? { targetGroupChoice: nextGroup.choice } : {}) }
  const chosen = Array.isArray(request.targetGroups) ? request.targetGroups
    : legacyTargetGroups(declarations, request)
  const result = chooseTargetGroups(seats, declarations, chosen,
    (target) => isLegalTarget(seats, turnState, target, request.actorSeatId, sourceWithAnnouncedX(card, request.xValue)), { xValue: request.xValue })
  if (result.error) return { ok: false, error: result.error }
  const stackSize = (turnState.stack ?? []).length
  const response = activateFn(seats, turnState, { ...request, targetCardId: undefined, targetSeatId: undefined,
    secondTargetCardId: undefined, targetStackObjectId: undefined, targetCardIds: undefined, targetGroups: undefined, declaredTargetChosen: true,
    chosenGroupTargetCardIds: result.groups.flatMap((group) => group.targets.map((t) => t.cardId).filter((id) => typeof id === 'string')) })
  if (!response.ok) return response
  const stackObject = (turnState.stack ?? []).slice(stackSize).find((item) => item.kind === 'activatedAbility'
    && item.sourceCardId === card.id && item.activatedAbilityIndex === request.abilityIndex)
  if (!stackObject) return response
  const targets = result.groups.flatMap((group) => group.targets)
  stackObject.targets = [...(stackObject.targets ?? []), ...targets]
  reportDeclaredTargets(seats, turnState, stackObject, targets, request.actorSeatId, response)
  stackObject.instructions = (stackObject.instructions ?? []).map((instruction) => fillTargetGroupSlots(instruction, result.groups, { all: true }))
  return response
}

// TM1: the declared targets of an activated ability (chosen after the
// activation itself) report `ability-targeted` as the ability is put on the
// stack: permanents and players, as the activation reports its own.
function reportDeclaredTargets(seats, turnState, stackObject, targets, actorSeatId, response) {
  noteTargetExits(seats, stackObject)
  const events = targets.flatMap((target) => typeof target.cardId === 'string' && findBattlefieldCard(seats, target.cardId)
    ? [{ type: 'ability-targeted', cardId: stackObject.sourceCardId, seatId: actorSeatId, targetCardId: target.cardId,
      stackObjectId: stackObject.id }]
    : Number.isSafeInteger(target.seatId)
      ? [{ type: 'ability-targeted', cardId: stackObject.sourceCardId, seatId: actorSeatId, targetSeatId: target.seatId,
        stackObjectId: stackObject.id }]
      : typeof target.stackObjectId === 'string'
        ? (() => {
          const targetedSpell = (turnState.stack ?? []).find((item) => item.id === target.stackObjectId && item.kind === 'spell')
          if (!targetedSpell) return []
          return [{
            type: 'ability-targeted',
            cardId: stackObject.sourceCardId,
            seatId: actorSeatId,
            targetStackObjectId: targetedSpell.id,
            targetSpellControllerSeatId: targetedSpell.controllerSeatId,
            targetSpellIsCreature: /\bCreature\b/i.test((targetedSpell.cardSnapshot?.type_line ?? '').split('//', 1)[0]),
            stackObjectId: stackObject.id,
          }]
        })()
        : [])
  if (!events.length) return
  const queued = queueTriggeredAbilities(seats, turnState, events, getBattlefieldTriggeredAbilities(seats, events, turnState))
  if (queued > 0) response.queuedTriggerCount = (response.queuedTriggerCount ?? 0) + queued
}

// "Up to two target creatures": the chosen cards come as `targetCardIds` (and,
// for "any target", the players as `selectedTargetSeatIdsInput`), and the
// targeted effect happens once for each of them. A divided amount gives each
// target its share (`targetDivisions`, in the same order: cards, then players).
function activateWithCountedTargets(seats, turnState, request, declared, card, activateFn) {
  const { cardId: _slot, seatId: declaredSeat, minTargets, maxTargets: _printedMax, divideAmount, onePerController, sameController,
    maxTargetsCount: _count, xTargets, exactTargetsCount, ...requirements } = declared
  // UX1: "up to X target ...": X counted as the ability is activated.
  const previewPaidCosts = Array.isArray(request.costPayments) && request.costPayments.length > 0
    ? (() => {
      const ab = getCardActivatedAbilities(card, seats, turnState)?.[request.abilityIndex ?? 0]
      const parts = ab?.cost?.parts ?? ab?.costParts ?? []
      return parts.map((part, idx) => {
        const kind = part && typeof part === 'object' ? Object.keys(part)[0] : null
        const ids = Array.isArray(request.costPayments[idx]?.cardIds) ? request.costPayments[idx].cardIds : []
        const cards = ids.map((id) => findBattlefieldCard(seats, id)?.card).filter(Boolean).map((c) => ({
          id: c.id, name: c.name, power: c.power, toughness: c.toughness,
          manaValue: isFaceDownPermanent(c) ? 0 : (Number.isFinite(c.cmc) ? c.cmc : 0),
        }))
        return kind ? { kind, cards } : null
      }).filter(Boolean)
    })()
    : []
  const abilityTargetContext = { kind: 'activatedAbility', controllerSeatId: request.actorSeatId,
    sourceCardId: card?.id, ...(card ? { cardSnapshot: card } : {}), ...(Number.isSafeInteger(request.xValue) ? { xValue: request.xValue } : {}),
    ...(previewPaidCosts.length > 0 ? { paidCosts: previewPaidCosts } : {}) }
  const resolvedDivideAmount = divideAmount !== undefined
    ? resolveDivideAmount(seats, turnState, abilityTargetContext, {}, declared) : undefined
  // A8N: "X target creatures" / "up to X target creatures" on activated abilities (CR 602.2b).
  const announcedX = Number.isSafeInteger(request.xValue) && request.xValue >= 0 ? request.xValue : 0
  const baseMinTargets = xTargets === 'exactly' ? announcedX : minTargets
  const effectiveMinTargets = resolvedDivideAmount === 0 ? 0
    : resolvedDivideAmount !== undefined && declared.divideAmongUpTo !== true ? Math.max(1, baseMinTargets ?? 1) : baseMinTargets
  const maxTargets = Math.min(
    xTargets ? Math.min(declared.maxTargets ?? 0, announcedX) : countedTargetLimit(seats, turnState, abilityTargetContext, {}, declared),
    resolvedDivideAmount !== undefined ? resolvedDivideAmount : Number.POSITIVE_INFINITY,
  )
  if (xTargets === 'exactly' && announcedX < (minTargets ?? 0)) {
    return { ok: false, error: `X must be at least ${minTargets} for this ability.` }
  }
  if (xTargets === 'exactly' && announcedX > (declared.maxTargets ?? 0)) {
    return { ok: false, error: `X can be at most ${declared.maxTargets} for this ability.` }
  }
  let { targetCardIds, targetCardId, targetSeatId, targetStackObjectId, selectedTargetSeatIdsInput, targetDivisions } = request
  // T2: counted X targets on activated abilities are offered after X is announced (engine/target-group-choice.mjs).
  if (xTargets !== undefined && targetCardIds === undefined && targetCardId === undefined && targetSeatId === undefined
    && targetStackObjectId === undefined && (request.askTargetGroups === true || request.targetGroups !== undefined)) {
    const offered = offerDeclaredTargets(seats, turnState, [declared], request.targetGroups ?? [],
      (target) => isLegalTarget(seats, turnState, target, request.actorSeatId, sourceWithAnnouncedX(card, request.xValue)),
      { xValue: request.xValue, divideAmount: resolvedDivideAmount, object: 'ability' })
    if (!offered.targets) {
      return { ok: false, error: offered.error ?? 'Choose the targets of this ability.',
        ...(offered.choice ? { targetGroupChoice: offered.choice } : {}) }
    }
    targetCardIds = offered.targets.targetCardIds
    selectedTargetSeatIdsInput = offered.targets.targetSeatIds
    targetDivisions = offered.targets.divisions
    request = { ...request, targetGroups: undefined, askTargetGroups: undefined }
  }
  const cardIds = targetCardIds ?? []
  const seatIds = declaredSeat === 'targetSeat' ? selectedTargetSeatIdsInput ?? [] : []
  if (targetCardId !== undefined || targetSeatId !== undefined || targetStackObjectId !== undefined
    || !Array.isArray(cardIds) || new Set(cardIds).size !== cardIds.length
    || !cardIds.every((id) => typeof id === 'string' && id.length > 0 && id.length <= 64)
    || !Array.isArray(seatIds) || new Set(seatIds).size !== seatIds.length || !seatIds.every(Number.isSafeInteger)
    || declaredSeat !== 'targetSeat' && selectedTargetSeatIdsInput !== undefined) {
    return { ok: false, error: 'Choose different objects as this ability\'s targets.' }
  }
  const chosen = [...cardIds.map((id) => ({ cardId: id })), ...seatIds.map((id) => ({ seatId: id }))]
  if (exactTargetsCount === true && declared.maxTargetsCount !== undefined && chosen.length !== maxTargets) {
    return { ok: false, error: `This ability needs ${maxTargets} targets.` }
  }
  if (chosen.length < effectiveMinTargets || chosen.length > maxTargets) {
    return { ok: false, error: `This ability needs ${effectiveMinTargets === maxTargets ? effectiveMinTargets
      : `${effectiveMinTargets} to ${maxTargets}`} targets.` }
  }
  if (!chosen.every((target) => isLegalTarget(seats, turnState, { ...requirements, ...target }, request.actorSeatId,
    sourceWithAnnouncedX(card, request.xValue)))) {
    return { ok: false, error: 'That is not a legal target for this ability.' }
  }
  if (onePerController === true && (seatIds.length > 0 || !targetsHaveDistinctControllers(seats, cardIds))) {
    return { ok: false, error: 'Choose no more than one target per player.' }
  }
  // "Up to three target cards from a single graveyard" (ZP2).
  if (sameController === true && (seatIds.length > 0 || !targetsShareController(seats, cardIds))) {
    return { ok: false, error: "Choose targets from a single player's cards." }
  }
  const shares = resolvedDivideAmount !== undefined
    ? (resolvedDivideAmount === 0
      ? (chosen.length === 0 && (targetDivisions === undefined || (Array.isArray(targetDivisions) && targetDivisions.length === 0)) ? [] : null)
      : dividedShares(resolvedDivideAmount, chosen.length, targetDivisions))
    : targetDivisions === undefined ? [] : null
  if (shares === null) return { ok: false, error: `Divide ${resolvedDivideAmount ?? 'nothing'} among the targets, at least 1 each.` }
  const stackSize = (turnState.stack ?? []).length
  const response = activateFn(seats, turnState, { ...request, targetCardIds: undefined,
    selectedTargetSeatIdsInput: undefined, targetDivisions: undefined, declaredTargetChosen: true })
  if (!response.ok) return response
  const stackObject = (turnState.stack ?? []).slice(stackSize).find((item) => item.kind === 'activatedAbility'
    && item.sourceCardId === card.id && item.activatedAbilityIndex === request.abilityIndex)
  if (!stackObject) return response
  stackObject.targets = withChosenControllers(seats, declared, chosen.map((target) => ({ ...requirements, ...target })))
  reportDeclaredTargets(seats, turnState, stackObject, chosen, request.actorSeatId, response)
  stackObject.instructions = (stackObject.instructions ?? []).flatMap((instruction) =>
    instruction?.type === 'effectProgram' && instruction.targets?.some((target) => target.maxTargets !== undefined)
      ? instruction.targetCardIds === 'targetCards'
        ? [{ ...withoutTargetSlots(instruction), targetCardIds: cardIds,
          targets: cardIds.length === 0 ? [] : instruction.targets.map(({ minTargets: _min, maxTargets: _max, divideAmount: _amount, onePerController: _onePer, sameController: _same, ...target }) => target) }]
        : chosen.map((target, index) => ({ ...withoutTargetSlots(instruction),
          ...(target.cardId !== undefined ? { targetCardId: target.cardId } : { targetSeatId: target.seatId }),
          ...(shares.length ? { dividedAmount: shares[index] } : {}),
          targets: instruction.targets.map(({ minTargets: _min, maxTargets: _max, divideAmount: _amount, onePerController: _onePer, sameController: _same, ...target }) => target) }))
      : [instruction])
  return response
}

// An instruction without its card and player target slots: one target of a
// counted choice fills one of them, and the other stays out (as on a spell).
export function withoutTargetSlots(instruction) {
  const { targetCardId: _card, targetSeatId: _seat, ...rest } = instruction
  return rest
}
