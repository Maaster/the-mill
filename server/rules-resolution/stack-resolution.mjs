// Stack resolution implementation.

import { normalizeTrigger } from '../engine/card-definition.mjs'
import { createDelayedTrigger } from '../engine/delayed.mjs'
import { isAwakenInstruction, isGiftInstruction } from '../engine/spell-cast-helpers.mjs'
import { devourCounterCount, getDevourSpec, sagaFinalChapterResolvedEvent } from '../engine/domains/combat-runtime.mjs'
import { carriedSpellColorEffect } from '../engine/modal-and-spell-targets.mjs'
import { carrySpellTextChanges } from '../engine/domains/layers-and-text.mjs'
import { shouldExileCastPermanentInstead } from '../engine/domains/zone-and-target-rules.mjs'
import { manaSpentAmount } from '../rules-mana/mana-restrictions.mjs'
import { restoreSpellCardColors, restoreSplitCardColors } from '../faces/spell-faces.mjs'
import { applyLandEntries } from '../engine/land-entries.mjs'
import { noteCounterPutters } from '../engine/counter-helpers.mjs'
import { recordStackResolutionStats } from '../engine/player-stats.mjs'
import { replacedCounterAmount } from '../rules-state/counter-replacements.mjs'
import { counterAddedEvent } from '../engine/counter-helpers.mjs'
import { checkMandatoryLoopAfterResolution } from '../engine/mandatory-loop-detector.mjs'
import { randomUUID } from 'node:crypto'
import { randomInt } from '../engine/random.mjs'
import { isCreateTokensInstruction } from '../../shared/program-inspect.ts'
import { EFFECT_DECISION_KIND } from '../engine/index.mjs'
import {
  getRuntimeArray,
  performStateBasedActions,
  markPendingEntryPrograms,
  recordEntryCopyChoice,
} from '../rules-state.mjs'
import { getBlockingPendingInteractionError } from '../rules-state/pending-interaction.mjs'
import {
  cardHasRule,
  getCardRuleDefinition,
  getCardSpell,
  applyPermanentsEnterTapped,
  refreshBattlefieldRuleEffects,
} from '../card-rules.mjs'
import { moveResolvedCreatureToBattlefield, returnAugmentCardToHand } from '../rules-permanents.mjs'
import { resolveGatherSpecimensSeat } from '../rules-permanents/etb-counters-and-choices.mjs'
import { enteringPermanentLostEntryAbilities } from '../engine/entering-characteristics.mjs'
import { getTopGraveyardCreatureForShapeshifter } from '../engine/domains/zone-and-target-rules.mjs'
import { getKeywordValue } from '../rules-characteristics.mjs'
import { moveResolvedSpellToGraveyard } from '../rules-casting/rules-spell-zones.mjs'
import { clockwiseSeats, queueTriggeredAbilities, startNextTriggeredTargetChoice } from '../rules-stack.mjs'
import { legalTargetGroupInstruction, clearIllegalTargetSlots, keepsWithLegalTargets } from '../engine/target-groups.mjs'
import {
  inferTargetsFromInstructions,
  instructionTargetIdentity,
  isLegalTarget,
  sourceWithAnnouncedX,
  targetIdentity,
  targetsPlayerList,
} from '../rules-targeting.mjs'
import { isRoomCard } from '../faces/room-rules.mjs'
import { hasLostAllAbilities } from '../rules-characteristics.mjs'
import { adjustPermanentCounter } from '../rules-state/rules-counters.mjs'
import { executeRuleInstruction } from './ward-and-stack-counters.mjs'
import { countAbilityResolution, drawingSeatIds, endTurnExile, recordCreatureSubtypeEntriesThisTurn, startCopyTargetChoices } from './keyword-cast-triggers.mjs'


export function resolveTopOfStack(seats, turnState, triggerDefinitions = [], options = {}) {
  const excludeKinds = [
    ...(options?.resumingEffectDecision === true ? ['discover', 'cascade'] : ['discover']),
    ...(options?.resolvingManaAbility === true ? ['madness'] : []),
  ]
  const pendingBlockError = getBlockingPendingInteractionError(turnState, seats, 'resolving the stack', {
    excludeKinds,
    onlyKeywordCascade: true,
    onlyRulesInspection: true,
  })
  if (pendingBlockError) return { ok: false, error: pendingBlockError }
  const stack = getRuntimeArray(turnState, 'stack')
  const stackObject = stack.at(-1)
  if (!stackObject) return { ok: false, error: 'There is nothing to resolve on the stack.' }
  if (stackObject.kind === 'activatedAbility' && stackObject.multipleTargets === true
    && stackObject.multipleTargetsChosen !== true
    && startNextTriggeredTargetChoice(seats, turnState)) {
    return { ok: true, waitingForChoice: true, turnState }
  }
  if (['creature', 'artifact', 'enchantment', 'planeswalker', 'battle', 'land'].includes(stackObject.permanentType)
    && !seats.some((seat) => seat.id === stackObject.controllerSeatId && !seat.isEliminated)) {
    return { ok: false, error: 'The permanent spell controller is no longer in the game.' }
  }
  const entryRules = stackObject.permanentType === 'creature'
    ? getCardSpell(stackObject.cardSnapshot)
    : null
  if (stackObject.copyTargetSelectionPending === true
    && startCopyTargetChoices(seats, turnState, stackObject)) {
    return { ok: true, waitingForChoice: true, turnState }
  }
  const stateAfterResolution = { ...turnState, stack: stack.slice(0, -1) }
  const targets = stackObject.multipleTargetsChosen || stackObject.targetGroupsDone === true
    ? stackObject.targets ?? []
    : stackObject.targets?.length
      ? stackObject.targets
      : inferTargetsFromInstructions(stackObject.instructions)
  const legalTargets = targets.filter((target) => {
    const expectedExits = typeof target?.cardId === 'string' && target.zone !== 'exile'
      ? stackObject.targetExitCounts?.[target.cardId]
      : undefined
    const baseChecked = Number.isSafeInteger(expectedExits)
      ? { ...target, targetBattlefieldExits: expectedExits }
      : target
    const checkedTarget = target?.playerWhereAtActivationOnly === true
      ? { ...baseChecked, playerWhere: undefined }
      : baseChecked
    return isLegalTarget(seats, stateAfterResolution, checkedTarget, stackObject.controllerSeatId,
      sourceWithAnnouncedX(stackObject.cardSnapshot, stackObject.xValue), stackObject.kind)
  })
  // Targets are checked once, when resolution begins; a resumed effect
  // decision keeps the instructions chosen then.
  const targetsAlreadyChecked = stackObject.targetsCheckedThisResolution === true
  const rawAllTargetsIllegal = !targetsAlreadyChecked && targets.length > 0 && legalTargets.length === 0
  const allowIllegalResolve = stackObject.instructions?.some((inst) => inst?.resolveEvenIfAllTargetsIllegal === true) === true
  const allTargetsIllegal = rawAllTargetsIllegal && !allowIllegalResolve
  if (rawAllTargetsIllegal && allowIllegalResolve) stackObject.targetBecameIllegal = true
  const legalTargetIdentities = new Set(legalTargets.map(targetIdentity).filter(Boolean))
  const chosenTargetIdentities = new Set(targets.map(targetIdentity).filter(Boolean))
  // CR 614.1c / 614.12: Check whether an entering permanent spell would lose all abilities on the battlefield
  // under existing continuous effects (e.g. Humility / Dress Down), suppressing self-entry replacement programs.
  const enteringPermanentLostAbilities = !targetsAlreadyChecked
    && stackObject.kind === 'spell'
    && Boolean(stackObject.permanentType)
    && stackObject.morphCast !== true
    && stackObject.disguiseCast !== true
    && (stackObject.instructions ?? []).some((inst) => inst?.asEnters === true || inst?.entersAsCopyChoice === true)
    && enteringPermanentLostEntryAbilities(stackObject.cardSnapshot, stackObject.controllerSeatId, seats, stateAfterResolution)
  const baseInstructionsToResolve = allTargetsIllegal
    ? []
    : targets.length === 0 || targetsAlreadyChecked || (rawAllTargetsIllegal && allowIllegalResolve)
      ? stackObject.instructions
      : stackObject.instructions.filter((instruction) => {
        // B5: a target-group program: kept while one of its targets is legal (608.2b).
        if (instruction?.targetGroups === true) return legalTargetGroupInstruction(instruction, legalTargetIdentities) !== null
        // Any number of target cards and/or target players (CR 608.2b): kept while at least one is legal.
        const hasCardTargetList = Array.isArray(instruction?.targetCardIds) && instruction.targetCardIds.length > 0
          && typeof instruction.targetCardId !== 'string'
        const hasPlayerTargetList = targetsPlayerList(instruction)
        if (hasCardTargetList || hasPlayerTargetList) {
          const anyLegalCard = hasCardTargetList && instruction.targetCardIds.some((cardId) =>
            legalTargetIdentities.has(`card:${cardId}`))
          const anyLegalSeat = hasPlayerTargetList && Array.isArray(instruction.targetSeatIds)
            && instruction.targetSeatIds.some((seatId) => legalTargetIdentities.has(`seat:${seatId}`))
          return anyLegalCard || anyLegalSeat
        }
        const identity = instructionTargetIdentity(instruction)
        // A program that needs all its targets (two creatures that fight).
        if (instruction.requireAllTargets === true) {
          return [instruction.targetCardId, instruction.secondTargetCardId].filter((id) => typeof id === 'string')
            .every((id) => legalTargetIdentities.has(`card:${id}`))
            // TG8: a bite to a player needs that player too.
            && (!Number.isSafeInteger(instruction.targetSeatId) || legalTargetIdentities.has(`seat:${instruction.targetSeatId}`))
        }
        // Any other program with several targets: kept while one of them is legal (engine/target-legality.mjs).
        const kept = keepsWithLegalTargets(instruction, chosenTargetIdentities, legalTargetIdentities)
        if (kept !== null) return kept
        return identity === null || legalTargetIdentities.has(identity)
      }).map((instruction) => {
        if (instruction?.targetGroups === true) {
          const next = legalTargetGroupInstruction(instruction, legalTargetIdentities)
          const origIndex = stackObject.instructions.indexOf(instruction)
          if (origIndex >= 0) stackObject.instructions[origIndex] = next
          return next
        }
        let updated = instruction
        if (targetsPlayerList(updated)) {
          const filteredSeats = updated.targetSeatIds.filter((seatId) => legalTargetIdentities.has(`seat:${seatId}`))
          if (filteredSeats.length !== updated.targetSeatIds.length) {
            updated = { ...updated, targetSeatIds: filteredSeats }
          }
        }
        if (Array.isArray(updated?.targetCardIds) && updated.targetCardIds.length > 0
          && typeof updated.targetCardId !== 'string') {
          const filteredCards = updated.targetCardIds.filter((cardId) => legalTargetIdentities.has(`card:${cardId}`))
          if (filteredCards.length !== updated.targetCardIds.length) {
            updated = { ...updated, targetCardIds: filteredCards }
          }
        }
        if (updated !== instruction) {
          const origIndex = stackObject.instructions.indexOf(instruction)
          if (origIndex >= 0) stackObject.instructions[origIndex] = updated
          return updated
        }
        return instruction
      })
  const instructionsToResolve = enteringPermanentLostAbilities
    ? baseInstructionsToResolve.filter((inst) => inst?.asEnters !== true && inst?.entersAsCopyChoice !== true)
    : baseInstructionsToResolve
  for (const seatId of drawingSeatIds(instructionsToResolve, stackObject, seats)) {
    const seat = seats.find((item) => item.id === seatId)
    if (!seat || !Array.isArray(seat.mainDeck) || !Array.isArray(seat.handCards)) {
      return { ok: false, error: 'The target player cannot draw cards right now.' }
    }
    if (seat.pendingInspection || seat.pendingDiscover || seat.pendingCascade || seat.pendingMadness) {
      return { ok: false, error: "Resolve the target player's pending library choice before resolving this spell." }
    }
  }
  stack.pop()
  countAbilityResolution(turnState, stackObject, allTargetsIllegal)
  const events = stackObject.pendingResolutionEvents ?? []
  delete stackObject.pendingResolutionEvents
  // KW1: ascend on an instant or sorcery is its first instruction (702.131a): the rest reads the blessing.
  if (stackObject.kind === 'spell' && !allTargetsIllegal
    && stackObject.cardSnapshot?.keywords?.some((keyword) =>
      typeof keyword === 'string' && keyword.toLocaleLowerCase('en') === 'ascend')) {
    const controller = seats.find((seat) =>
      seat.id === stackObject.controllerSeatId && !seat.isEliminated)
    if (controller && (controller.battlefieldCards ?? []).filter((card) => card.isPhasedOut !== true).length >= 10 && controller.hasCityBlessing !== true) {
      controller.hasCityBlessing = true
      events.push({ type: 'city-blessing-gained', seatId: controller.id })
    }
  }
  if (allTargetsIllegal) returnAugmentCardToHand(seats, stackObject)
  if (allTargetsIllegal) {
    events.push({
      type: 'all-targets-illegal',
      stackObjectId: stackObject.id,
      cardName: stackObject.cardSnapshot?.name,
    })
  }
  // CR 616.1b & CR 614.12: entry control-modifying replacements (Gather Specimens) apply before
  // copy-on-entry (Clone) and other as-enters replacement choices (Voice of All, Riot), so the new controller makes those choices.
  if (stackObject.kind === 'spell'
    && stackObject.permanentType === 'creature'
    && !(stackObject.cardSnapshot?.bestowPaid === true && !allTargetsIllegal)
    && !Number.isSafeInteger(stackObject.enterUnderSeatId)) {
    const intended = seats.find((seat) => seat.id === stackObject.controllerSeatId && !seat.isEliminated)
    const gatherSeat = resolveGatherSpecimensSeat(seats, turnState, intended, true)
    if (gatherSeat && gatherSeat.id !== stackObject.controllerSeatId) {
      stackObject.enterUnderSeatId = gatherSeat.id
    }
  }
  const originalControllerSeatId = stackObject.controllerSeatId
  if (Number.isSafeInteger(stackObject.enterUnderSeatId) && stackObject.kind === 'spell') {
    stackObject.controllerSeatId = stackObject.enterUnderSeatId
  }
  const simultaneousStepByBatchId = new Map()
  for (const [instructionIndex, instruction] of instructionsToResolve.entries()) {
    // CR 702.136a & CR 101.2 / 608.2d: under Solemnity, +1/+1 counters cannot be placed on the entering creature,
    // so Riot cannot offer the impossible counter choice and automatically grants haste.
    if (stackObject.kind === 'spell'
      && instruction?.label === 'Riot'
      && stackObject.cardSnapshot) {
      const riotCtrl = seats.find((seat) => seat.id === stackObject.controllerSeatId)
      if (riotCtrl && replacedCounterAmount(seats, turnState, riotCtrl, stackObject.cardSnapshot, '+1/+1', 1).amount <= 0) {
        stackObject.cardSnapshot.riotChoice = 'haste'
        continue
      }
    }
    // A program whose targets each count only while legal (Crooked Scales).
    if (!targetsAlreadyChecked && targets.length > 0) clearIllegalTargetSlots(instruction, chosenTargetIdentities, legalTargetIdentities)
    const eventsBeforeInstruction = events.length
    const error = executeRuleInstruction(seats, turnState, stackObject, instruction, events,
      { resumable: true })
    if (typeof instruction?.simultaneousBatchId === 'string' && events.length > eventsBeforeInstruction) {
      let sharedStep = simultaneousStepByBatchId.get(instruction.simultaneousBatchId)
      for (let idx = eventsBeforeInstruction; idx < events.length; idx += 1) {
        const evt = events[idx]
        if (evt?.type !== 'permanent-entered') continue
        if (!sharedStep) {
          sharedStep = evt.enteredInStep ?? {}
          simultaneousStepByBatchId.set(instruction.simultaneousBatchId, sharedStep)
        }
        Object.defineProperty(evt, 'enteredInStep', { value: sharedStep, enumerable: false, configurable: true })
      }
    }
    // The rest of a program halted by a legacy pending choice (engine/index.mjs).
    const resumeAfterHalt = stackObject.resumeAfterHalt
    delete stackObject.resumeAfterHalt
    if (error) {
      stackObject.controllerSeatId = originalControllerSeatId
      stack.push(stackObject)
      return { ok: false, error }
    }
    const remainingInstructions = () => [...(resumeAfterHalt ? [resumeAfterHalt] : []),
      ...instructionsToResolve.slice(instructionIndex + 1)]
    const pendingLibrarySeat = seats.find((seat) => seat.pendingLandcycling)
    if (pendingLibrarySeat) {
      stackObject.controllerSeatId = originalControllerSeatId
      stackObject.instructions = remainingInstructions()
      if (typeof instruction.createTokenName === 'string') {
        stackObject.instructions = stackObject.instructions.filter((item) =>
          !isCreateTokensInstruction(item) || item.tokenName !== instruction.createTokenName)
      }
      stackObject.pendingResolutionEvents = events
      stackObject.pendingLibrarySearchSeatId = pendingLibrarySeat.id
      stack.push(stackObject)
      return { ok: true, pendingLibrarySearch: true, events, turnState }
    }
    if (Number.isSafeInteger(turnState.pendingInspectionSeatId)) {
      stackObject.controllerSeatId = originalControllerSeatId
      stackObject.instructions = remainingInstructions()
      if (targets.length > 0) stackObject.targetsCheckedThisResolution = true
      stackObject.pendingResolutionEvents = events
      stack.push(stackObject)
      turnState.pendingInspectionStackObjectId = stackObject.id
      return {
        ok: true,
        pendingInspectionChoice: true,
        turnState,
      }
    }
    if (turnState.pendingKeywordChoice?.stackObjectId === stackObject.id
      && turnState.pendingKeywordChoice.kind === EFFECT_DECISION_KIND) {
      stackObject.controllerSeatId = originalControllerSeatId
      // Keep the waiting instruction first; it resumes its stored program.
      stackObject.instructions = instructionsToResolve.slice(instructionsToResolve.indexOf(instruction))
      if (targets.length > 0) stackObject.targetsCheckedThisResolution = true
      turnState.pendingKeywordChoice.instructionIndex = 0
      stackObject.pendingResolutionEvents = events
      stack.push(stackObject)
      return { ok: true, pendingKeywordChoice: true, turnState }
    }
    if (turnState.pendingKeywordChoice?.stackObjectId === stackObject.id) {
      stackObject.controllerSeatId = originalControllerSeatId
      stackObject.instructions = instructionsToResolve.slice(instructionIndex + 1)
      stackObject.pendingResolutionEvents = events
      stack.push(stackObject)
      return {
        ok: true,
        pendingKeywordChoice: true,
        turnState,
      }
    }
    // An effect-engine program ended the rest of this resolution.
    if (stackObject.skipRemainingInstructions === true) {
      delete stackObject.skipRemainingInstructions
      break
    }
  }
  stackObject.controllerSeatId = originalControllerSeatId
  events.unshift({ type: 'stack-object-resolved', stackObjectId: stackObject.id, kind: stackObject.kind })
  const finalChapterEvent = !allTargetsIllegal ? sagaFinalChapterResolvedEvent(seats, stackObject) : null
  if (finalChapterEvent) events.push(finalChapterEvent)
  if (stackObject.kind === 'spell') {
    const bestowPaid = stackObject.cardSnapshot?.bestowPaid === true
    if (bestowPaid && allTargetsIllegal) {
      stackObject.permanentType = 'creature'
      stackObject.targets = []
    }
    const auraSpell = stackObject.permanentType === 'enchantment'
      && getCardSpell(stackObject.cardSnapshot)?.permanent.aura === true
      && !bestowPaid
    const entersBattlefield = ['creature', 'artifact', 'enchantment', 'planeswalker', 'battle', 'land'].includes(stackObject.permanentType)
      && stackObject.cardSnapshot?.moxDiamondEntryDeclined !== true
      && stackObject.entryRedirectToGraveyard !== true
      && !(auraSpell && allTargetsIllegal)
    const exileInsteadOfEntering = entersBattlefield
      && shouldExileCastPermanentInstead(stackObject, getCardSpell, manaSpentAmount)
    if (exileInsteadOfEntering) {
      stackObject.exileOnResolve = true
      const owner = seats.find((seat) => seat.id === stackObject.ownerSeatId)
      const destination = moveResolvedSpellToGraveyard(seats, stackObject, true, false, turnState)
      events.push({
        type: 'card-exiled',
        cardId: stackObject.cardSnapshot?.id,
        cardName: stackObject.cardSnapshot?.name,
        seatId: owner?.id,
        destination: destination ?? 'exile',
        fromZone: 'entryReplacement',
      })
    } else if (entersBattlefield) {
      const roomFaces = stackObject.cardSnapshot?.card_faces
      // RV47: the Room permanent has the colors of its unlocked doors (engine/printed-colors.mjs), no longer the cast half's.
      restoreSplitCardColors(stackObject.cardSnapshot)
      if (stackObject.cardSnapshot
        && stackObject.roomDoorIndex !== undefined
        && isRoomCard(stackObject.cardSnapshot)
        && Number.isSafeInteger(stackObject.roomDoorIndex)
        && stackObject.roomDoorIndex >= 0
        && stackObject.roomDoorIndex < roomFaces.length) {
        stackObject.cardSnapshot.unlockedRoomDoors = [stackObject.roomDoorIndex]
      }
      const devouredCardIds = stackObject.cardSnapshot?.devouredCardIds ?? []
      const entryRules = getCardSpell(stackObject.cardSnapshot)
      const effectiveEntrySeatId = Number.isSafeInteger(stackObject.enterUnderSeatId)
        ? stackObject.enterUnderSeatId
        : stackObject.controllerSeatId
      const selfEntryLost = stackObject.morphCast !== true
        && stackObject.disguiseCast !== true
        && enteringPermanentLostEntryAbilities(seats, turnState, stackObject.cardSnapshot, effectiveEntrySeatId)
      if (/\bSaga\b/i.test(stackObject.cardSnapshot?.type_line ?? '')) {
        if (selfEntryLost) {
          stackObject.cardSnapshot.loreCounters = 0
          delete stackObject.cardSnapshot.readAheadChapter
        } else {
          const baseLore = Number.isSafeInteger(stackObject.cardSnapshot.readAheadChapter)
            ? stackObject.cardSnapshot.readAheadChapter
            : 1
          const sagaController = seats.find((seat) => seat.id === effectiveEntrySeatId)
          stackObject.cardSnapshot.loreCounters = sagaController && baseLore > 0
            ? replacedCounterAmount(seats, turnState, sagaController, stackObject.cardSnapshot, 'lore', baseLore).amount
            : baseLore
          delete stackObject.cardSnapshot.readAheadChapter
          if (stackObject.cardSnapshot.loreCounters > 0) stackObject.cardSnapshot.sagaChapterUnqueued = true
        }
      }
      const dralnuKickerBonus = (entryRules?.permanent?.entryFlyingAndCountersFromDiscardedKickerMv === true
        && (stackObject.kicked === true || (stackObject.paidOptionalCosts ?? []).includes('kicker'))
        && Number.isSafeInteger(stackObject.kickerDiscardedMv)
        ? Math.max(0, stackObject.kickerDiscardedMv)
        : 0)
        + (entryRules?.permanent?.kickerXDistinctColoredMana === true
          && (stackObject.kicked === true || (stackObject.paidOptionalCosts ?? []).includes('kicker'))
          ? Math.max(0, Math.min(5, stackObject.spellXValue ?? stackObject.cardSnapshot?.spellXValue ?? stackObject.xValue ?? 0))
          : 0)
        + (entryRules?.permanent?.entersCountersFromWebSlingingMv === true
          && (stackObject.webSlinging === true || (stackObject.paidOptionalCosts ?? []).includes('webSlinging'))
          ? (() => {
            const ret = (stackObject.paidCosts ?? []).find((e) => e?.kind === 'returnToHand')?.cards?.[0]
            return Math.max(0, Number(ret?.manaValue ?? ret?.cmc ?? 0) || 0)
          })()
          : 0)
      if (entryRules?.permanent?.entryFlyingAndCountersFromDiscardedKickerMv === true
        && (stackObject.kicked === true || (stackObject.paidOptionalCosts ?? []).includes('kicker'))) {
        const ts = turnState.nextEffectTimestamp ?? 1
        turnState.nextEffectTimestamp = ts + 1
        turnState.continuousEffects ??= []
        turnState.continuousEffects.push({
          id: randomUUID(),
          timestamp: ts,
          sourceCardId: stackObject.cardSnapshot.id,
          controllerSeatId: stackObject.controllerSeatId,
          duration: 'permanent',
          targetCardId: stackObject.cardSnapshot.id,
          affectedExits: { [stackObject.cardSnapshot.id]: stackObject.cardSnapshot.battlefieldExits ?? 0 },
          layer: 'ability',
          operation: { type: 'addKeyword', keyword: 'Flying' },
        })
      }
      const entryRollCounters = (() => {
        const spec = entryRules?.permanent.entryCountersFromRollX
        if (!spec || spec.counterType !== '+1/+1') return dralnuKickerBonus
        const count = Math.max(0, Math.min(99, stackObject.xValue ?? stackObject.cardSnapshot?.spellXValue ?? 0))
        let total = 0
        const results = []
        for (let i = 0; i < count; i += 1) {
          const r = randomInt(1, spec.sides + 1)
          total += r
          results.push(r)
        }
        if (count > 0) {
          events.push({ type: 'dice-rolled', seatId: stackObject.controllerSeatId, sides: spec.sides, dieSides: spec.sides, results, result: total, sourceCardId: stackObject.sourceCardId })
        }
        return total + dralnuKickerBonus
      })()
      const grantedBloodthirstBonus = Number.isSafeInteger(stackObject.grantedBloodthirstAmount) && stackObject.grantedBloodthirstAmount > 0
        && seats.some((s) => !s.isEliminated && s.id !== stackObject.controllerSeatId
          && (turnState?.damagedSeatIdsThisTurn ?? []).includes(s.id))
        ? stackObject.grantedBloodthirstAmount : 0
      const shapeshifterTopCreature = !selfEntryLost
        && cardHasRule(stackObject.cardSnapshot, 'copiesTopGraveyardCreatureText')
        ? getTopGraveyardCreatureForShapeshifter(
          { ...stackObject.cardSnapshot, ownerSeatId: stackObject.ownerSeatId },
          seats,
          effectiveEntrySeatId,
        )
        : null
      const shapeshifterEntryRules = shapeshifterTopCreature ? getCardSpell(shapeshifterTopCreature) : null
      const modularCounters = selfEntryLost
        ? 0
        : (entryRules?.permanent.modular
          ?? getKeywordValue(stackObject.cardSnapshot, 'Modular')
          ?? shapeshifterEntryRules?.permanent.modular
          ?? (shapeshifterTopCreature ? getKeywordValue(shapeshifterTopCreature, 'Modular') : null)
          ?? 0)
      stackObject.entryPlusOneCounters = Math.min(999,
        (Number.isSafeInteger(stackObject.entryPlusOneCounters) ? stackObject.entryPlusOneCounters : 0)
        + (selfEntryLost ? 0 : (
          modularCounters
          + (entryRules?.permanent.graft ?? 0)
          + devourCounterCount(getDevourSpec(stackObject.cardSnapshot), devouredCardIds.length)
          + (stackObject.cardSnapshot?.riotChoice === 'counter' ? 1 : 0)
          + (stackObject.cardSnapshot?.tributePaid === true ? entryRules?.permanent.tribute ?? 0 : 0)
          + (entryRules?.permanent.ravenous === true
            ? stackObject.cardSnapshot?.ravenousXValue ?? 0
            : 0)
          + (stackObject.permanentType === 'creature'
            ? stackObject.sunburstColors ?? 0
            : 0)
          + entryRollCounters))
        + grantedBloodthirstBonus
        + (Number.isSafeInteger(stackObject.chocoboBirdEntryCounters)
          ? stackObject.chocoboBirdEntryCounters
          : 0))
      const result = moveResolvedCreatureToBattlefield(seats, stackObject, turnState, events)
      if (turnState.pendingKeywordChoice?.stackObjectId === stackObject.id) {
        stack.push(stackObject)
        return { ok: true, waitingForChoice: true, turnState }
      }
      if (!result.ok) {
        stack.push(stackObject)
        return { ok: false, error: result.error }
      }
      if (typeof stackObject.chosenCreatureType === 'string' && stackObject.chosenCreatureType.length > 0 && result?.card) {
        result.card.chosenCreatureType = stackObject.chosenCreatureType
      }
      // DF5: a spell chose its copy as it resolved.
      if (stackObject.kind === 'spell') recordEntryCopyChoice(result.card)
      if (stackObject.illusionaryMaskCast === true) {
        result.card.isIllusionaryMaskFaceDown = true
      }
      // B25 (400.7a): a color the spell was given on the stack stays with the permanent it becomes.
      const carriedColor = carriedSpellColorEffect(stackObject, result.card, turnState)
      if (carriedColor) (turnState.continuousEffects ??= []).push(carriedColor)
      // P6.3C (400.7a / 612.1): text-changing effects on a permanent spell carry over to the permanent it becomes.
      carrySpellTextChanges(stackObject, result.card, turnState)
      if (stackObject.castWithHaste === true && stackObject.permanentType === 'creature') {
        turnState.continuousEffects ??= []
        turnState.continuousEffects.push({
          id: `suspend-haste:${result.card.id}:${turnState.turnNumber}`,
          targetCardId: result.card.id,
          layer: 'ability',
          duration: 'untilEndOfTurn',
          operation: { type: 'addKeyword', keyword: 'Haste' },
        })
      }
      if (Array.isArray(stackObject.selfCastEntryCounters)) {
        for (const entry of stackObject.selfCastEntryCounters) {
          const placed = replacedCounterAmount(
            seats, turnState, result.seat, result.card, entry.counterType, entry.amount,
            { putterSeatId: result.seat.id },
          ).amount
          if (placed > 0) {
            adjustPermanentCounter(result.card, entry.counterType, placed)
            events.push(counterAddedEvent({
              cardId: result.card.id,
              seatId: result.seat.id,
              counterType: entry.counterType,
              amount: placed,
            }, result.seat.id))
          }
        }
      }
      if (Array.isArray(stackObject.grantedEnterTriggers) && stackObject.grantedEnterTriggers.length > 0 && result.card) {
        result.card.copiedTriggeredAbilities ??= []
        for (const trig of stackObject.grantedEnterTriggers) {
          result.card.copiedTriggeredAbilities.push({
            ...normalizeTrigger(structuredClone(trig)),
            granted: true,
            exitsAtGrant: result.card.battlefieldExits ?? 0,
            untilTurnNumber: turnState.turnNumber ?? 1,
          })
        }
      }
      if (Array.isArray(stackObject.selfCastAddedSubtypes) && stackObject.selfCastAddedSubtypes.length > 0) {
        turnState.continuousEffects ??= []
        for (const subtype of stackObject.selfCastAddedSubtypes) {
          const timestamp = Number.isSafeInteger(turnState.nextEffectTimestamp) ? turnState.nextEffectTimestamp : 1
          turnState.nextEffectTimestamp = timestamp + 1
          turnState.continuousEffects.push({
            id: `self-cast-subtype:${result.card.id}:${subtype}:${timestamp}`,
            targetCardId: result.card.id,
            layer: 'type',
            duration: 'permanent',
            timestamp,
            operation: { type: 'addSubtype', subtype },
          })
        }
      }
      if (stackObject.sacrificeAtNextCleanup === true) {
        result.card.sacrificeAtNextCleanup = true
      }
      if (Number.isSafeInteger(stackObject.diesExileAndGainLife) && stackObject.diesExileAndGainLife > 0) {
        result.card.diesExileAndGainLife = stackObject.diesExileAndGainLife
      }
      if (stackObject.sneakAttack && turnState && Object.isExtensible(turnState) && typeof result.card?.id === 'string') {
        const sym = Symbol.for('p63aSneakPaidTurn')
        const cur = turnState[sym]?.turnNumber === turnState.turnNumber ? turnState[sym] : (turnState[sym] = { turnNumber: turnState.turnNumber, counts: {} })
        cur.counts[`${result.card.id}:${result.card.battlefieldExits ?? 0}`] = true
      }
      // P6.3D: triggers granted to a permanent spell on the stack carry to the permanent (Galea, Thief of Existence, CR 400.7a).
      if (Array.isArray(stackObject.p63dGrantedPermanentTriggers) && stackObject.p63dGrantedPermanentTriggers.length > 0) {
        const exitsAtGrant = Number.isSafeInteger(result.card.battlefieldExits) ? result.card.battlefieldExits : 0
        result.card.copiedTriggeredAbilities = [
          ...(result.card.copiedTriggeredAbilities ?? []),
          ...stackObject.p63dGrantedPermanentTriggers.map((trig) => ({
            ...normalizeTrigger(structuredClone(trig)),
            granted: true,
            exitsAtGrant,
            grantedAtTimestamp: turnState.nextEffectTimestamp ?? 1,
          })),
        ]
      }
      // P6.3D: Dark Intimations additional loyalty counter on entering planeswalker.
      if (Number.isSafeInteger(stackObject.additionalEntryLoyaltyCounters) && stackObject.additionalEntryLoyaltyCounters > 0
        && /\bPlaneswalker\b/i.test(result.card.type_line ?? '')) {
        const { amount: extraLoyalty } = replacedCounterAmount(seats, turnState, result.seat, result.card, 'loyalty', stackObject.additionalEntryLoyaltyCounters)
        if (extraLoyalty > 0) {
          adjustPermanentCounter(result.card, 'loyalty', extraLoyalty)
        }
      }
      // P6.3D: The Eighth Doctor — permanent played/cast from graveyard gains leave-battlefield exile replacement.
      if (stackObject.leaveBattlefieldExileAsAbility === true) {
        result.card.leaveBattlefieldExileAsAbility = true
      }
      // P6.4B: Skyway Robber escaped flag, Cycle of Life castBySeatId / wasCast, Satoru castManaSpentTotal.
      if (stackObject.escaped === true) result.card.escaped = true
      if (stackObject.kind === 'spell') {
        result.card.wasCast = true
        result.card.castBySeatId = stackObject.controllerSeatId
      }
      const castManaSpentTotal = Object.entries(stackObject.castManaSpent ?? {})
        .filter(([k]) => ['white', 'blue', 'black', 'red', 'green', 'colorless'].includes(k))
        .reduce((sum, [, n]) => sum + (Number.isSafeInteger(n) ? n : 0), 0)
      // MU1: a mutating creature spell doesn't enter: the permanent it merges with mutates (702.140c, 730.2).
      if (result.mutated === true) events.push({ type: 'creature-mutated', cardId: result.card.id, seatId: result.seat.id, cardName: result.card.name })
      else events.push({
        type: 'permanent-entered',
        cardId: result.card.id,
        seatId: result.seat.id,
        ownerSeatId: Number.isSafeInteger(result.card.ownerSeatId) ? result.card.ownerSeatId : result.seat.id,
        wasCast: stackObject.kind === 'spell',
        ...(stackObject.kind === 'spell' ? { wasCast: true, castManaSpentTotal } : {}),
        ...(stackObject.sourceZone ? { sourceZone: stackObject.sourceZone } : {}),
        // R1B: a permanent spell enters from the stack; where it was cast from (server/engine/entry-origin.mjs).
        ...(stackObject.kind === 'spell' ? { enteredFromZone: 'stack' } : {}),
        ...(stackObject.castOriginZone ? { castOriginZone: stackObject.castOriginZone,
          ...(Number.isSafeInteger(stackObject.castOriginSeatId) ? { castOriginSeatId: stackObject.castOriginSeatId } : {}) } : {}),
        cardName: result.card.name,
        scryfallUri: result.card.scryfall_uri,
        ...(result.card.rotation === 90 ? { enteredTapped: true } : {}),
        ...(Number.isSafeInteger(stackObject.cardSnapshot?.spellXValue)
          ? { xValue: stackObject.cardSnapshot.spellXValue }
          : {}),
        ...(/\bSaga\b/i.test(result.card.type_line ?? '')
          ? { chapterNumber: result.card.loreCounters }
          : {}),
        ...(Number.isSafeInteger(result.card.ravenousXValue)
          ? { ravenousXValue: result.card.ravenousXValue }
          : {}),
        ...(Number.isSafeInteger(result.card.myriadTokenTurnNumber)
          ? { myriadTokenTurnNumber: result.card.myriadTokenTurnNumber }
          : {}),
        ...(stackObject.convokeTappedCardIds
          ? { convokeTappedCardIds: stackObject.convokeTappedCardIds }
          : {}),
        ...(stackObject.convokeTappedSnapshots
          ? { convokeTappedSnapshots: stackObject.convokeTappedSnapshots }
          : {}),
        ...(Number.isSafeInteger(stackObject.emergeSacrificedToughness)
          ? { emergeSacrificedToughness: stackObject.emergeSacrificedToughness }
          : {}),
        ...(Array.isArray(stackObject.paidOptionalCosts) && stackObject.paidOptionalCosts.includes('emerge')
          ? { emerged: true }
          : {}),
      })
      if (stackObject.cardSnapshot?.unlockedRoomDoors?.length === 1
        && isRoomCard(result.card)) {
        events.push({
          type: 'room-door-unlocked',
          cardId: result.card.id,
          seatId: result.seat.id,
          doorIndex: result.card.unlockedRoomDoors[0],
        })
      }
      // CW3: Squad is a triggered ability (702.157a): "when this creature
      // enters, if its squad cost was paid, create a token that's a copy of it
      // for each time its squad cost was paid" (card-rules queues it).
      delete result.card.squadCount
      if (Number.isSafeInteger(stackObject.cardSnapshot?.squadCount)
        && stackObject.cardSnapshot.squadCount > 0) {
        result.card.squadTriggerCount = stackObject.cardSnapshot.squadCount
      }
      if (stackObject.castFromLibrary === true) {
        result.card[Symbol.for('mtg.p65e.enteredFromLibrary')] = true
      }
      if (stackObject.p65eGrantHasteAndEndStepSac === true) {
        getRuntimeArray(turnState, 'continuousEffects').push({
          id: randomUUID(),
          sourceCardId: result.card.id,
          controllerSeatId: result.seat.id,
          targetCardId: result.card.id,
          layer: 'ability',
          duration: 'permanent',
          timestamp: turnState.nextEffectTimestamp ?? 1,
          operation: { type: 'addKeyword', keyword: 'Haste' },
        })
        turnState.nextEffectTimestamp = (turnState.nextEffectTimestamp ?? 1) + 1
        const sacCardId = result.card.id
        const sacExits = result.card.battlefieldExits ?? 0
        createDelayedTrigger({ seats, turnState, stackObject: { controllerSeatId: result.seat.id, sourceCardId: sacCardId, cardSnapshot: result.card }, bindings: {} }, {
          when: { events: ['end-step-begins', 'turn-end-step-begins'] },
          label: `At the beginning of the end step, sacrifice ${result.card.name}.`,
          program: [{ op: 'p65eAnimateDeadSacrifice', cardId: sacCardId, expectedExits: String(sacExits) }],
        })
      }
      if (entryRules?.permanent.tribute && stackObject.cardSnapshot?.tributePaid !== true) {
        events.push({
          type: 'tribute-not-paid',
          cardId: result.card.id,
          seatId: result.seat.id,
          scryfallUri: result.card.scryfall_uri,
        })
      }
    } else {
      const epicSpell = stackObject.cardSnapshot?.keywords?.some((keyword) =>
        typeof keyword === 'string' && keyword.toLocaleLowerCase('en') === 'epic') === true
      if (epicSpell && !allTargetsIllegal && stackObject.epicCopy !== true) {
        turnState.epicLockedSeatIds = [...new Set([
          ...(turnState.epicLockedSeatIds ?? []),
          stackObject.controllerSeatId,
        ])]
        turnState.epicSpells ??= []
        const cardSnapshot = restoreSpellCardColors(structuredClone(stackObject.cardSnapshot))
        delete cardSnapshot.giftPromised
        delete cardSnapshot.giftTargetSeatId
        delete cardSnapshot.awakenPaid
        turnState.epicSpells.push({
          seatId: stackObject.controllerSeatId,
          spellObject: {
            id: stackObject.id,
            kind: 'spell',
            controllerSeatId: stackObject.controllerSeatId,
            ownerSeatId: stackObject.ownerSeatId,
            sourceCardId: stackObject.sourceCardId,
            cardSnapshot,
            label: stackObject.label,
            targets: structuredClone(stackObject.targets ?? []).filter((target) => !target.requireLand),
            instructions: structuredClone(stackObject.instructions ?? [])
              .filter((instruction) => !isGiftInstruction(instruction) && !isAwakenInstruction(instruction)),
          },
        })
      }
      const paradigmSpell = stackObject.cardSnapshot?.keywords?.some((keyword) =>
        typeof keyword === 'string' && keyword.toLocaleLowerCase('en') === 'paradigm') === true
        && !allTargetsIllegal
        && stackObject.spellCopy !== true
      if (paradigmSpell) {
        turnState.paradigmSpells ??= []
        const alreadyRecorded = turnState.paradigmSpells.some((item) =>
          item.seatId === stackObject.controllerSeatId
          && item.spellObject.cardSnapshot?.name === stackObject.cardSnapshot.name)
        if (!alreadyRecorded) {
          const cardSnapshot = restoreSpellCardColors(structuredClone(stackObject.cardSnapshot))
          delete cardSnapshot.giftPromised
          delete cardSnapshot.giftTargetSeatId
          delete cardSnapshot.awakenPaid
          turnState.paradigmSpells.push({
            seatId: stackObject.controllerSeatId,
            spellObject: {
              id: stackObject.id,
              kind: 'spell',
              controllerSeatId: stackObject.controllerSeatId,
              ownerSeatId: stackObject.ownerSeatId,
              sourceCardId: stackObject.sourceCardId,
              cardSnapshot,
              label: stackObject.label,
              targets: structuredClone(stackObject.targets ?? []).filter((target) => !target.requireLand),
              instructions: structuredClone((stackObject.instructions ?? [])
                .filter((instruction) =>
                  !isGiftInstruction(instruction) && !isAwakenInstruction(instruction))),
            },
          })
        }
      }
      var spellDestination = stackObject.spellCopy === true
        ? 'ceases to exist'
        // Its own instruction already moved the card (S2).
        : stackObject.resolvedSpellMovedTo
          ?? (stackObject.returnToHandOnResolve === true && !allTargetsIllegal
            && turnState.endTurnRequested !== true && turnState.endCombatRequested !== true
            && stackObject.cardSnapshot
            ? (() => {
              const owner = seats.find((s) => s.id === (stackObject.ownerSeatId ?? stackObject.controllerSeatId))
              if (owner) {
                owner.handCards ??= []
                owner.handCards.push(restoreSpellCardColors(structuredClone(stackObject.cardSnapshot)))
                owner.handCount = owner.handCards.length
                return 'hand'
              }
              return moveResolvedSpellToGraveyard(seats, endTurnExile(stackObject, turnState), true, paradigmSpell, turnState)
            })()
            : moveResolvedSpellToGraveyard(seats, endTurnExile(stackObject, turnState), true, paradigmSpell, turnState))
      // P6.3D: Haunt on an instant or sorcery triggers when the spell is put into a graveyard after resolving (CR 702.55a).
      if (spellDestination === 'graveyard' && stackObject.spellCopy !== true
        && stackObject.cardSnapshot && (getCardSpell(stackObject.cardSnapshot)?.hauntTrigger ?? getCardRuleDefinition(stackObject.cardSnapshot)?.hauntTrigger)) {
        events.push({
          type: 'haunt-spell-resolved',
          cardId: stackObject.cardSnapshot.id,
          seatId: stackObject.controllerSeatId,
        })
      }
    }
    if (stackObject.cardSnapshot) {
      events.push({
        type: 'spell-resolved',
        cardId: stackObject.cardSnapshot.id,
        seatId: stackObject.ownerSeatId,
        cardName: stackObject.morphCast || stackObject.disguiseCast
          ? 'Face-down card'
          : stackObject.cardSnapshot.name,
        destination: entersBattlefield
          ? 'battlefield'
          : spellDestination ?? (stackObject.exileOnResolve ? 'exile' : 'graveyard'),
      })
    }
  }
  if (turnState.endTurnRequested === true) {
    for (const pendingObject of [...stack]) {
      if (pendingObject.kind !== 'spell' || !pendingObject.cardSnapshot) continue
      pendingObject.exileOnResolve = true
      const owner = seats.find((seat) => seat.id === pendingObject.ownerSeatId)
      const destination = moveResolvedSpellToGraveyard(seats, pendingObject, true, false, turnState)
      events.push({ type: 'spell-exiled-from-stack', cardId: pendingObject.cardSnapshot.id,
        cardName: pendingObject.cardSnapshot.name, seatId: owner?.id,
        destination: destination ?? 'exile' })
    }
    stack.length = 0
    turnState.attackers = []
    turnState.blockers = []
    turnState.damageResolved = false
    turnState.step = 'endStep'
    turnState.endTurnCleanupPending = true
    turnState.endTurnRequested = false
  }
  // P6.5E (Mandate of Peace, CR 724.2): End the combat phase.
  if (turnState.endCombatRequested === true) {
    for (const pendingObject of [...stack]) {
      if (pendingObject.kind !== 'spell' || !pendingObject.cardSnapshot) continue
      pendingObject.exileOnResolve = true
      const owner = seats.find((seat) => seat.id === pendingObject.ownerSeatId)
      const destination = moveResolvedSpellToGraveyard(seats, pendingObject, true, false, turnState)
      events.push({ type: 'spell-exiled-from-stack', cardId: pendingObject.cardSnapshot.id,
        cardName: pendingObject.cardSnapshot.name, seatId: owner?.id,
        destination: destination ?? 'exile' })
    }
    stack.length = 0
    turnState.attackers = []
    turnState.blockers = []
    turnState.damageResolved = true
    turnState.continuousEffects = (turnState.continuousEffects ?? [])
      .filter((effect) => effect.duration !== 'untilEndOfCombat')
    turnState.step = 'postcombatMain'
    turnState.endCombatRequested = false
  }
  recordCreatureSubtypeEntriesThisTurn(seats, turnState, events)
  refreshBattlefieldRuleEffects(seats, turnState)
  // CN1: the counters put as it resolved were put by its controller (a note made earlier stays).
  noteCounterPutters(events, stackObject.controllerSeatId)
  // A8C: record `causeControllerSeatId` on zone-leave events caused by resolving this spell/ability (before SBAs).
  if (Number.isSafeInteger(stackObject.controllerSeatId)) {
    for (const event of events) {
      if (event && event.causeControllerSeatId === undefined
        && (event.type === 'permanent-destroyed' || event.type === 'permanent-sacrificed'
          || event.type === 'permanent-left-battlefield' || event.type === 'creature-died'
          || event.type === 'creature-exiled' || event.type === 'permanent-exiled'
          || event.type === 'permanent-returned-to-hand')) {
        Object.defineProperty(event, 'causeControllerSeatId', { value: stackObject.controllerSeatId, enumerable: false, configurable: true })
      }
    }
  }
  // RV44 (614.1c): how a permanent that wasn't cast enters (its counters, tapped) comes before state-based actions: a 0/0 that enters
  // with counters lives. Queueing the triggers finds the events already handled.
  const enteringEvents = events.flatMap((event) => [event, ...(Array.isArray(event.returnedPermanentEntries) ? event.returnedPermanentEntries : [])])
  const enteringCount = enteringEvents.length
  if (enteringEvents.some((event) => event.type === 'permanent-entered')) {
    applyLandEntries(seats, turnState, enteringEvents)
    applyPermanentsEnterTapped(seats, enteringEvents, turnState)
    events.push(...enteringEvents.slice(enteringCount))
    // P6.3E: strip permanent-entered events replaced by exile (Hallowed Moonlight, Primeval Spawn) before SBAs & triggers.
    for (let i = events.length - 1; i >= 0; i -= 1) {
      if (events[i]?.replacedByExile === true) events.splice(i, 1)
    }
  }
  markPendingEntryPrograms(seats, events)
  const stateBasedActions = performStateBasedActions(seats, turnState)
  events.push(...stateBasedActions.events)
  recordStackResolutionStats(seats, turnState, stackObject, events)
  const queuedTriggerCount = stateBasedActions.gameOver ? 0 : queueTriggeredAbilities(seats, turnState, events, triggerDefinitions)
  if (!stateBasedActions.gameOver && !turnState.gameOver) checkMandatoryLoopAfterResolution(seats, turnState, events)
  const activePlayers = clockwiseSeats(seats, turnState.activeSeatId, turnState.turnOrderReversed === true)
  if (stateBasedActions.gameOver || turnState.gameDrawn === true) {
    Object.assign(turnState, { gameOver: true, winnerSeatId: turnState.gameDrawn === true ? null : stateBasedActions.winnerSeatId, step: null, activeSeatId: null, prioritySeatId: null, stack: [] })
  } else if (turnState.pendingKeywordChoice || seats.some((seat) => seat.pendingLandcycling) || Number.isSafeInteger(turnState.pendingInspectionSeatId) || turnState.endTurnCleanupPending === true) {
    turnState.prioritySeatId = null
  } else if (activePlayers.length > 0) {
    // PRE45 (605.3b, 117.3c): after a mana ability the player who activated it has priority.
    const manaPlayer = stackObject.kind === 'activatedAbility' && stackObject.manaAbility === true
      ? activePlayers.find((seat) => seat.id === stackObject.controllerSeatId) : undefined
    turnState.prioritySeatId = turnState.pendingWardPayment?.payerSeatId ?? (manaPlayer ?? activePlayers[0]).id
  }

  turnState.passedPrioritySeatIds = []
  return { ok: true, stackObject, events, queuedTriggerCount, stateBasedActions, turnState }
}
