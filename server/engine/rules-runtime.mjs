import { sanitizeManaSpent } from '../rules-mana/mana-restrictions.mjs'
import { sanitizePlayerEffects } from '../rules-state/player-effects.mjs'
import { sanitizeDelayedTriggers, sanitizePendingProcedure, validateProgram } from './index.mjs'
import { createRulesRuntimeState, validContinuousEffect, validReplacementEffect } from '../rules-state.mjs'
import {
  MAX_STACK_DEPTH,
  STACK_CONTINUATION_FIELDS,
  validPendingKeywordChoice,
  validStackObject,
} from '../rules-stack.mjs'

function sanitizeStoredPregameWindow(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  if (!Number.isSafeInteger(value.startingSeatId)
    || !Array.isArray(value.seatOrder) || value.seatOrder.length === 0 || value.seatOrder.length > 10
    || !value.seatOrder.every(Number.isSafeInteger)
    || !['commander', 'openingHand'].includes(value.phase)
    || !Number.isSafeInteger(value.seatIndex) || value.seatIndex < 0 || value.seatIndex > value.seatOrder.length) {
    return null
  }
  const stringIds = (list) => Array.isArray(list)
    ? [...new Set(list.filter((id) => typeof id === 'string' && id.length > 0 && id.length <= 64))].slice(0, 100)
    : []
  const rawStep = value.pendingStep
  const pendingStep = rawStep && typeof rawStep === 'object' && !Array.isArray(rawStep)
    && ['commanderColor', 'openingHandAction', 'gemstoneExile', 'entryChoice'].includes(rawStep.kind)
    && Number.isSafeInteger(rawStep.seatId)
    ? {
      kind: rawStep.kind,
      seatId: rawStep.seatId,
      ...(typeof rawStep.cardId === 'string' && rawStep.cardId.length <= 64 ? { cardId: rawStep.cardId } : {}),
      ...(typeof rawStep.singleCardId === 'string' && rawStep.singleCardId.length <= 64 ? { singleCardId: rawStep.singleCardId } : {}),
      ...(['commanderCard', 'partnerCommanderCard'].includes(rawStep.slot) ? { slot: rawStep.slot } : {}),
    }
    : null
  return {
    startingSeatId: value.startingSeatId,
    seatOrder: [...value.seatOrder],
    phase: value.phase,
    seatIndex: value.seatIndex,
    actedCardIds: stringIds(value.actedCardIds),
    revealedCardIds: stringIds(value.revealedCardIds),
    pendingStep,
  }
}

export function sanitizeRulesRuntimeState(state) {
  const runtime = createRulesRuntimeState()
  if (!state || typeof state !== 'object') return runtime
  runtime.mulliganWindowOpen = state.mulliganWindowOpen === true
  const pregameWindow = sanitizeStoredPregameWindow(state.pregameWindow)
  if (pregameWindow) runtime.pregameWindow = pregameWindow
  if (typeof state.pendingWardPayment?.targetStackObjectId === 'string'
    && state.pendingWardPayment.targetStackObjectId.length <= 64
    && Number.isSafeInteger(state.pendingWardPayment.payerSeatId)
    && Number.isSafeInteger(state.pendingWardPayment.amount)
    && state.pendingWardPayment.amount > 0
    && state.pendingWardPayment.amount <= 999) {
    runtime.pendingWardPayment = {
      targetStackObjectId: state.pendingWardPayment.targetStackObjectId,
      payerSeatId: state.pendingWardPayment.payerSeatId,
      amount: state.pendingWardPayment.amount,
    }
  }
  if (validPendingKeywordChoice(state.pendingKeywordChoice)) {
    runtime.pendingKeywordChoice = structuredClone(state.pendingKeywordChoice)
  }
  runtime.stack = Array.isArray(state.stack)
    ? state.stack.filter((item) => validStackObject(item)
      && typeof item.id === 'string'
      && item.id.length <= 64
      && Number.isSafeInteger(item.controllerSeatId))
      .slice(-MAX_STACK_DEPTH)
      .map((item) => ({
        id: item.id,
        kind: item.kind,
        ...(typeof item.sourceZone === 'string' ? { sourceZone: item.sourceZone } : {}),
        controllerSeatId: item.controllerSeatId,
        sourceCardId: typeof item.sourceCardId === 'string' ? item.sourceCardId.slice(0, 64) : null,
        label: typeof item.label === 'string' ? item.label.slice(0, 120) : item.kind,
        ...(typeof item.targetKind === 'string' ? { targetKind: item.targetKind } : {}),
        ...(item.multipleTargets === true ? { multipleTargets: true } : {}),
        targets: Array.isArray(item.targets) ? item.targets.slice(0, 32) : [],
        instructions: structuredClone(item.instructions),
        ...(Array.isArray(item.copyInstructionTemplates)
          ? { copyInstructionTemplates: structuredClone(item.copyInstructionTemplates) }
          : {}),
        ownerSeatId: Number.isSafeInteger(item.ownerSeatId) ? item.ownerSeatId : item.controllerSeatId,
        cardSnapshot: item.cardSnapshot && typeof item.cardSnapshot.id === 'string'
          ? structuredClone(item.cardSnapshot)
          : null,
        ...(item.permanentType === 'creature' || item.permanentType === 'artifact'
          || item.permanentType === 'enchantment' || item.permanentType === 'planeswalker' || item.permanentType === 'battle' || item.permanentType === 'land'
          ? { permanentType: item.permanentType }
          : {}),
        ...(typeof item.grantedByEquipmentCardId === 'string'
          ? { grantedByEquipmentCardId: item.grantedByEquipmentCardId }
          : {}),
        ...(Number.isSafeInteger(item.roomDoorIndex)
          ? { roomDoorIndex: item.roomDoorIndex }
          : {}),
        ...(item.exileOnResolve === true ? { exileOnResolve: true } : {}),
        ...(item.exileIfLeavesStack === true ? { exileIfLeavesStack: true } : {}),
        ...(item.exileIfWouldEnterGraveyard === true
          ? { exileIfWouldEnterGraveyard: true }
          : {}),
        ...(item.libraryBottomIfWouldEnterGraveyard === true ? { libraryBottomIfWouldEnterGraveyard: true } : {}),
        ...(item.exileAsResolves && typeof item.exileAsResolves === 'object' ? { exileAsResolves: structuredClone(item.exileAsResolves) } : {}),
        ...(item.bottomOfLibraryOnResolve === true
          ? { bottomOfLibraryOnResolve: true }
          : {}),
        ...(item.augmentFromHand === true ? { augmentFromHand: true } : {}),
        ...(item.buybackPaid === true ? { buybackPaid: true } : {}),
        ...(item.blitzPaid === true ? { blitzPaid: true } : {}),
        ...(item.dashPaid === true ? { dashPaid: true } : {}),
        ...(item.castWithHaste === true ? { castWithHaste: true } : {}),
        ...(item.sacrificeAtNextCleanup === true ? { sacrificeAtNextCleanup: true } : {}),
        ...(Number.isSafeInteger(item.diesExileAndGainLife) && item.diesExileAndGainLife > 0
          ? { diesExileAndGainLife: item.diesExileAndGainLife } : {}),
        ...(Array.isArray(item.selfCastEntryCounters) && item.selfCastEntryCounters.length > 0
          ? { selfCastEntryCounters: structuredClone(item.selfCastEntryCounters) } : {}),
        ...(Array.isArray(item.selfCastAddedSubtypes) && item.selfCastAddedSubtypes.length > 0
          ? { selfCastAddedSubtypes: [...item.selfCastAddedSubtypes] } : {}),
        ...(item.morphCast === true ? { morphCast: true } : {}),
        ...(item.disguiseCast === true ? { disguiseCast: true } : {}),
        ...(item.spellCopy === true ? { spellCopy: true } : {}),
        ...(item.epicCopy === true ? { epicCopy: true } : {}),
        ...(item.reboundOnResolve === true ? { reboundOnResolve: true } : {}),
        ...(item.warpPaid === true ? { warpPaid: true } : {}),
        ...(item.impendingPaid === true
          ? { impendingPaid: true, impendingAmount: item.impendingAmount }
          : {}),
        ...(Number.isSafeInteger(item.compleatedLifeSymbolsPaid)
          ? { compleatedLifeSymbolsPaid: item.compleatedLifeSymbolsPaid }
          : {}),
        ...(sanitizeManaSpent(item.castManaSpent) ? { castManaSpent: sanitizeManaSpent(item.castManaSpent) } : {}),
        ...(Number.isSafeInteger(item.sunburstColors)
          ? { sunburstColors: Math.max(0, Math.min(5, item.sunburstColors)) }
          : {}),
        ...(Array.isArray(item.convokeTappedCardIds)
          ? { convokeTappedCardIds: [...item.convokeTappedCardIds] }
          : {}),
        ...(typeof item.costExiledSpellId === 'string'
          ? { costExiledSpellId: item.costExiledSpellId }
          : {}),
        ...(typeof item.targetCardId === 'string' ? { targetCardId: item.targetCardId } : {}),
        ...(typeof item.secondTargetCardId === 'string'
          ? { secondTargetCardId: item.secondTargetCardId }
          : {}),
        ...(typeof item.chosenCardName === 'string'
          ? { chosenCardName: item.chosenCardName }
          : {}),
        ...(item.costSpellSnapshot ? { costSpellSnapshot: structuredClone(item.costSpellSnapshot) } : {}),
        ...(Number.isSafeInteger(item.xValue) ? { xValue: item.xValue } : {}),
        ...(item.manaAbility === true ? { manaAbility: true } : {}),
        ...(item.tappedForMana === true ? { tappedForMana: true } : {}),
        ...Object.fromEntries(STACK_CONTINUATION_FIELDS
          .filter((field) => item[field] !== undefined)
          .map((field) => [field, structuredClone(item[field])])),
        ...(Array.isArray(item.pendingResolutionEvents)
          ? { pendingResolutionEvents: structuredClone(item.pendingResolutionEvents) }
          : {}),
        ...(Number.isSafeInteger(item.entryPlusOneCounters)
          ? { entryPlusOneCounters: Math.max(0, Math.min(999, item.entryPlusOneCounters)) }
          : {}),
        ...(item.landManaGrantedHaste === true ? { landManaGrantedHaste: true } : {}),
        // A12: a spell copy's token is sacrificed at the beginning of the end step (rules-instructions.mjs).
        ...(item.copySacrificeAtEndStep === true ? { copySacrificeAtEndStep: true } : {}),
        ...(item.landManaGrantedHasteUntilEndOfTurn === true
          ? { landManaGrantedHasteUntilEndOfTurn: true }
          : {}),
      }))
    : []
  runtime.epicLockedSeatIds = Array.isArray(state.epicLockedSeatIds)
    ? [...new Set(state.epicLockedSeatIds.filter(Number.isSafeInteger))].slice(0, 10)
    : []
  runtime.epicSpells = Array.isArray(state.epicSpells)
    ? state.epicSpells.filter((item) => Number.isSafeInteger(item?.seatId)
      && validStackObject(item.spellObject)
      && item.spellObject.kind === 'spell')
      .slice(-10)
      .map((item) => ({ seatId: item.seatId, spellObject: structuredClone(item.spellObject) }))
    : []
  runtime.paradigmSpells = Array.isArray(state.paradigmSpells)
    ? state.paradigmSpells.filter((item) => Number.isSafeInteger(item?.seatId)
      && validStackObject(item.spellObject)
      && item.spellObject.kind === 'spell')
      .slice(-10)
      .map((item) => ({ seatId: item.seatId, spellObject: structuredClone(item.spellObject) }))
    : []
  runtime.extraTurnSeatIds = Array.isArray(state.extraTurnSeatIds)
    ? state.extraTurnSeatIds.filter(Number.isSafeInteger).slice(0, 10)
    : []
  if (Array.isArray(state.extraTurnIds) && state.extraTurnIds.length) {
    runtime.extraTurnIds = state.extraTurnIds.slice(0, 10).map((id) => typeof id === 'string' ? id.slice(0, 64) : null)
  }
  if (typeof state.currentExtraTurnId === 'string') runtime.currentExtraTurnId = state.currentExtraTurnId.slice(0, 64)
  runtime.skippedTurnSeatIds = Array.isArray(state.skippedTurnSeatIds)
    ? state.skippedTurnSeatIds.filter(Number.isSafeInteger).slice(0, 20)
    : []
  runtime.pendingPlayerControlEffects = Array.isArray(state.pendingPlayerControlEffects)
    ? state.pendingPlayerControlEffects.filter((effect) =>
      Number.isSafeInteger(effect?.controllerSeatId)
      && Number.isSafeInteger(effect?.targetSeatId)
      && Number.isSafeInteger(effect?.afterTurnNumber)
      && effect.afterTurnNumber >= 0)
      .slice(-100)
      .map((effect) => ({
        controllerSeatId: effect.controllerSeatId,
        targetSeatId: effect.targetSeatId,
        afterTurnNumber: effect.afterTurnNumber,
        ...(effect.phase ? { phase: effect.phase } : {}),
        ...(effect.extraTurnAfter === true ? { extraTurnAfter: true } : {}),
      }))
    : []
  runtime.controlledPlayerTurn = Number.isSafeInteger(state.controlledPlayerTurn?.controllerSeatId)
    && Number.isSafeInteger(state.controlledPlayerTurn?.targetSeatId)
    ? {
      controllerSeatId: state.controlledPlayerTurn.controllerSeatId,
      targetSeatId: state.controlledPlayerTurn.targetSeatId,
      ...(state.controlledPlayerTurn.extraTurnAfter === true ? { extraTurnAfter: true } : {}),
    }
    : null
  runtime.turnOrderReversed = state.turnOrderReversed === true
  runtime.graveyardTrackingTurnNumber = Number.isSafeInteger(state.graveyardTrackingTurnNumber)
    ? state.graveyardTrackingTurnNumber
    : null
  runtime.cardsPutIntoGraveyardFromBattlefieldThisTurn =
    Array.isArray(state.cardsPutIntoGraveyardFromBattlefieldThisTurn)
      ? [...new Set(state.cardsPutIntoGraveyardFromBattlefieldThisTurn.filter((cardId) =>
        typeof cardId === 'string' && cardId.length > 0 && cardId.length <= 64))].slice(-1000)
      : []
  runtime.delayedTriggers = sanitizeDelayedTriggers(state.delayedTriggers, validateProgram)
  runtime.playerEffects = sanitizePlayerEffects(state.playerEffects)
  runtime.linkedExileReturnsByTokenId = state.linkedExileReturnsByTokenId
    && typeof state.linkedExileReturnsByTokenId === 'object'
    && !Array.isArray(state.linkedExileReturnsByTokenId)
    ? Object.fromEntries(Object.entries(state.linkedExileReturnsByTokenId)
      .filter(([tokenCardId, sourceCardId]) =>
        typeof tokenCardId === 'string' && tokenCardId.length > 0 && tokenCardId.length <= 64
        && typeof sourceCardId === 'string' && sourceCardId.length > 0 && sourceCardId.length <= 64)
      .slice(-100))
    : {}
  if (Number.isSafeInteger(state.monarchSeatId)) {
    runtime.monarchSeatId = state.monarchSeatId
  }
  runtime.initiativeSeatId = Number.isSafeInteger(state.initiativeSeatId)
    ? state.initiativeSeatId
    : null
  runtime.completedDungeonSeatIds = Array.isArray(state.completedDungeonSeatIds)
    ? [...new Set(state.completedDungeonSeatIds.filter(Number.isSafeInteger))].slice(0, 10)
    : []
  runtime.ringLevelsBySeatId = Object.fromEntries(
    Object.entries(state.ringLevelsBySeatId ?? {})
      .filter(([seatId, level]) => Number.isSafeInteger(Number(seatId))
        && Number.isSafeInteger(level) && level >= 1 && level <= 4)
      .slice(0, 10),
  )
  runtime.ringBearerCardIdsBySeatId = Object.fromEntries(
    Object.entries(state.ringBearerCardIdsBySeatId ?? {})
      .filter(([seatId, cardId]) => Number.isSafeInteger(Number(seatId))
        && typeof cardId === 'string' && cardId.length <= 64)
      .slice(0, 10),
  )
  runtime.legendaryCreatureCombatDamageSeatIdsThisTurn =
    Array.isArray(state.legendaryCreatureCombatDamageSeatIdsThisTurn)
      ? state.legendaryCreatureCombatDamageSeatIdsThisTurn
        .filter((entry) => Number.isSafeInteger(entry?.seatId)
          && Number.isSafeInteger(entry?.turnNumber) && entry.turnNumber >= 0)
        .slice(-100)
        .map((entry) => ({ seatId: entry.seatId, turnNumber: entry.turnNumber }))
      : []
  runtime.nextSpellConvokePermissions = Array.isArray(state.nextSpellConvokePermissions)
    ? state.nextSpellConvokePermissions.filter((permission) =>
      Number.isSafeInteger(permission?.controllerSeatId)
      && typeof permission.sourceCardId === 'string'
      && permission.sourceCardId.length <= 64
      && Number.isSafeInteger(permission.grantedAtTurnNumber)
      && permission.grantedAtTurnNumber >= 0)
      .slice(-100)
      .map((permission) => ({
        controllerSeatId: permission.controllerSeatId,
        sourceCardId: permission.sourceCardId,
        grantedAtTurnNumber: permission.grantedAtTurnNumber,
      }))
    : []
  runtime.nextInstantSorcerySpellCopyPermissions =
    Array.isArray(state.nextInstantSorcerySpellCopyPermissions)
      ? state.nextInstantSorcerySpellCopyPermissions.filter((permission) =>
        Number.isSafeInteger(permission?.controllerSeatId)
        && typeof permission.sourceCardId === 'string'
        && permission.sourceCardId.length <= 64
        && Number.isSafeInteger(permission.grantedAtTurnNumber)
        && permission.grantedAtTurnNumber >= 0
        && typeof permission.sourceCardSnapshot?.name === 'string'
        && typeof permission.sourceCardSnapshot?.type_line === 'string')
        .slice(-100)
        .map((permission) => ({
          controllerSeatId: permission.controllerSeatId,
          sourceCardId: permission.sourceCardId,
          sourceCardSnapshot: {
            id: permission.sourceCardId,
            name: permission.sourceCardSnapshot.name.slice(0, 120),
            type_line: permission.sourceCardSnapshot.type_line.slice(0, 160),
          },
          grantedAtTurnNumber: permission.grantedAtTurnNumber,
          // A12: "copy the next spell you cast this turn" (any spell, not only an instant or sorcery).
          ...(permission.anySpell === true ? { anySpell: true } : {}),
          ...(Number.isSafeInteger(permission.copies) && permission.copies >= 2 && permission.copies <= 20 ? { copies: permission.copies } : {}),
        }))
      : []
  if (runtime.pendingWardPayment
    && !runtime.stack.some((item) => item.id === runtime.pendingWardPayment.targetStackObjectId
      && ['spell', 'activatedAbility', 'triggeredAbility'].includes(item.kind))) {
    delete runtime.pendingWardPayment
  }
  const pendingProcedure = sanitizePendingProcedure(state.pendingProcedure)
  const outerChoice = pendingProcedure?.manaAbilityResume?.savedOuter?.pendingKeywordChoice
  const validOuterStackChoice = !outerChoice?.stackObjectId
    || runtime.stack.some((item) => item.id === outerChoice.stackObjectId)
  const validProcedureChoice = runtime.pendingKeywordChoice?.procedureId === pendingProcedure?.id
    || pendingProcedure?.halted === true
  if (pendingProcedure && validProcedureChoice && validOuterStackChoice) {
    runtime.pendingProcedure = pendingProcedure
  } else {
    delete runtime.pendingProcedure
  }
  const procedureChoice = typeof runtime.pendingKeywordChoice?.procedureId === 'string'
  if (runtime.pendingKeywordChoice
    && (procedureChoice ? !runtime.pendingProcedure
      : !runtime.stack.some((item) => item.id === runtime.pendingKeywordChoice.stackObjectId))) {
    runtime.pendingKeywordChoice = null
  }
  runtime.continuousEffects = Array.isArray(state.continuousEffects)
    ? state.continuousEffects.filter((effect) => typeof effect?.id === 'string'
      && validContinuousEffect(effect))
      .slice(-MAX_STACK_DEPTH)
    : []
  runtime.replacementEffects = Array.isArray(state.replacementEffects)
    ? state.replacementEffects.filter((effect) => typeof effect?.id === 'string'
      && validReplacementEffect(effect))
      .slice(-MAX_STACK_DEPTH)
    : []
  runtime.nextEffectTimestamp = Number.isSafeInteger(state.nextEffectTimestamp) && state.nextEffectTimestamp > 0
    ? state.nextEffectTimestamp
    : 1
  if (state.camouflageActiveThisTurn === true) {
    runtime.camouflageActiveThisTurn = true
    runtime.camouflageSubmittedDefenderSeatIds = Array.isArray(state.camouflageSubmittedDefenderSeatIds)
      ? [...new Set(state.camouflageSubmittedDefenderSeatIds.filter(Number.isSafeInteger))].slice(0, 10)
      : []
  }
  return runtime
}
