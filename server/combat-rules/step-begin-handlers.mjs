import { activateScheduledNextTurnRestrictions, endUntilYourNextUpkeepEffects } from '../engine/domains/mana-rules.mjs'
import { expireFirestormPhoenixLocksOnTurnStart } from '../engine/domains/zone-and-target-rules.mjs'
import { isAttractionCard } from '../engine/attractions.mjs'
import { performRollToVisitAttractions } from '../engine/ops/attractions.mjs'
import { isContraptionCard, performCrankUpkeep } from '../engine/contraptions.mjs'
import { getLandRulesDefinition, isCreature } from '../rules-characteristics.mjs'
import { applyDayNightToPermanents } from '../faces/transform.mjs'
import { paradigmCastProgram } from '../engine/common-programs.mjs'
import { noteP65fUpkeepBegan } from '../engine/domains/combat-and-damage-shields.mjs'
import { consumeQueuedExtraCombatAttackerFilter } from '../engine/domains/combat-statics.mjs'
import { popNextExtraCombatSpec, recordCouldAttackThisTurn } from '../engine/domains/combat-runtime.mjs'
import { clearCamouflageThisTurn } from '../engine/domains/zone-statics-and-locks.mjs'
import {
  startDrawProgramReplacement,
  startDrawReplacement,
  startDrawReplacementOrder,
  startLifeGainReplacementOrder,
} from '../engine/index.mjs'
import { replacedCounterAmount } from '../rules-state/counter-replacements.mjs'
import { resolveRadCounters } from '../rules-state/rules-mill.mjs'
import {
  cardHasRule,
  getCardRuleDefinition,
  getCardSpellDefinition,
  getCardTriggers,
  getCopiedTriggers,
  grantedAbilitiesOf,
} from '../card-rules.mjs'
import { landHasRule, normalizeTrigger } from '../engine/card-definition.mjs'
import {
  deriveCardCharacteristics,
  performDrawEvent,
  performStateBasedActions,
  putObjectOnStack,
  queueTriggeredAbilities,
} from '../rules-engine.mjs'
import { changeLifeTotalForRules } from '../rules-state.mjs'
import { noteStepBegan } from '../engine/turn-step-scheduling.mjs'
import {
  CAN_ATTACK_WITH_DEFENDER,
  blockRequirementsForTurn,
  getCharacteristics,
  hasKeyword,
} from './shared.mjs'
import { untapSeat } from './untap-and-cleanup.mjs'
import { advanceTurnWithCombat } from './turn-lifecycle.mjs'

export function runDrawStepTurnBasedDraw(seats, turnState, triggerDefinitions) {
  const activeSeat = seats.find((seat) => seat.id === turnState.activeSeatId)
  const prevStepForDraw = turnState.step
  turnState.step = 'draw'
  let response
  try {
    response = performDrawEvent(seats, turnState, activeSeat.id, 1, null, false, false, { resumable: true, drawStepDraw: true })
  } finally {
    turnState.step = prevStepForDraw
  }
  if (!response.ok) {
    return { ok: false, error: `Draw step: ${response.error}` }
  }
  let drawStepResponse = response
  let drawChoicePending = false
  let drewCard = false
  let drawnCount = 0
  let queuedTriggerCount = 0
  const programEvents = []
  const started = response.pendingReplacementOrder
    ? startDrawReplacementOrder(seats, turnState, response.pendingReplacementOrder, 'Draw step')
    : response.pendingDredgeChoice
      ? startDrawReplacement(seats, turnState, response.pendingDredgeChoice, 'Dredge')
      : response.pendingDrawProgram
        ? startDrawProgramReplacement(seats, turnState, response.pendingDrawProgram, 'Draw step', programEvents)
        : null
  if (started?.status === 'error') return { ok: false, error: `Draw step: ${started.error}` }
  if (started?.status === 'done' && response.pendingDrawProgram) {
    drawStepResponse = {
      ...response,
      events: [...response.events, ...programEvents],
      drawnCount: response.drawnCount + programEvents.filter((event) => event.type === 'card-drawn' && event.seatId === activeSeat.id).length,
    }
  } else if (started) {
    drawChoicePending = true
  }
  if (!drawChoicePending) {
    drewCard = drawStepResponse.drawnCount > 0
    drawnCount = drawStepResponse.drawnCount
    const stateBasedActions = performStateBasedActions(seats, turnState)
    const turnDraw = drawStepResponse.events.find((event) => event.type === 'card-drawn' && event.seatId === activeSeat.id)
    if (turnDraw) turnDraw.drawStepDraw = true
    const events = [...drawStepResponse.events, ...stateBasedActions.events]
    queuedTriggerCount += queueTriggeredAbilities(seats, turnState, events, triggerDefinitions)
    if (stateBasedActions.eliminatedSeatIds.includes(activeSeat.id)) {
      const loss = stateBasedActions.events.find((event) => event.type === 'player-lost' && event.seatId === activeSeat.id)
      const warning = loss?.reason === 'draw'
        ? `${activeSeat.playerName ?? `Player ${activeSeat.id}`} lost for attempting to draw from an empty library.`
        : `${activeSeat.playerName ?? `Player ${activeSeat.id}`} lost the game.`
      const eliminatedSeatIds = stateBasedActions.eliminatedSeatIds
      if (stateBasedActions.gameOver) {
        return {
          ok: true,
          earlyReturn: {
            ok: true,
            turnState: {
              ...turnState,
              activeSeatId: null,
              step: null,
              attackers: [],
              blockers: [],
              damageResolved: false,
              prioritySeatId: null,
              passedPrioritySeatIds: [],
              gameOver: true,
              winnerSeatId: stateBasedActions.winnerSeatId,
              stack: [],
            },
            warning,
            drewCard,
            drawnCount,
            eliminatedSeatIds,
            queuedTriggerCount: 0,
          },
        }
      }
      const nextState = advanceTurnWithCombat(seats, turnState)
      return {
        ok: true,
        earlyReturn: { ok: true, turnState: nextState, warning, drewCard, drawnCount, eliminatedSeatIds, queuedTriggerCount },
      }
    }
  }
  return { ok: true, drawChoicePending, drewCard, drawnCount, queuedTriggerCount }
}

export function applyBeginningOfStepEffects({
  seats,
  turnState,
  nextState,
  nextStep,
  consumesAdditionalCombat,
  fastingLifeGainSeatId,
  stepEvents,
}) {
  let drawChoicePending = false
  if (nextStep === 'upkeep') {
    nextState.continuousEffects = endUntilYourNextUpkeepEffects(nextState.continuousEffects ?? [], nextState)
    noteP65fUpkeepBegan(nextState, nextState.activeSeatId)
  }
  if (nextStep === 'untap') {
    if ((turnState.combatPhaseNumber ?? 0) === 0) delete nextState.combatOccurredThisTurn
    clearCamouflageThisTurn(nextState)
    untapSeat(seats, seats.find((seat) => seat.id === nextState.activeSeatId), nextState)
  }
  if (nextStep === 'beginningOfCombat') {
    nextState.combatPhaseNumber = (turnState.combatPhaseNumber ?? 0) + 1
    nextState.attackers = []
    nextState.blockers = []
    delete nextState.attackersFinalized
    delete nextState.blockersFinalized
    delete nextState.menaceAttackerIds
    clearCamouflageThisTurn(nextState)
    nextState.provokeBlockRequirements = blockRequirementsForTurn(turnState)
  }
  if (nextStep === 'precombatMain') {
    for (const paradigm of nextState.paradigmSpells ?? []) {
      if (paradigm.seatId !== nextState.activeSeatId) continue
      const source = paradigm.spellObject
      if (!seats.some((seat) => seat.exileCards?.some((card) =>
        card.id === source.sourceCardId))) continue
      const response = putObjectOnStack(seats, nextState, paradigm.seatId, {
        kind: 'triggeredAbility',
        controllerSeatId: paradigm.seatId,
        ownerSeatId: source.ownerSeatId,
        sourceCardId: source.sourceCardId,
        cardSnapshot: source.cardSnapshot,
        label: `${source.label}'s Paradigm`,
        instructions: [paradigmCastProgram(source.sourceCardId)],
      })
      if (!response.ok) return { errorResponse: response }
    }
  }
  if (nextStep === 'beginningOfCombat') {
    const extraSpec = consumesAdditionalCombat
      ? popNextExtraCombatSpec(nextState, turnState.step === 'postcombatMain')
      : null
    if (consumesAdditionalCombat) consumeQueuedExtraCombatAttackerFilter(nextState)
    stepEvents.push({
      type: 'beginning-of-combat',
      seatId: nextState.activeSeatId,
      ...(extraSpec?.id ? { extraCombatId: extraSpec.id } : {}),
    })
  }
  if (nextStep === 'declareAttackers') {
    stepEvents.push({ type: 'declare-attackers-begins', seatId: nextState.activeSeatId })
    const activeSeat = seats.find((s) => s.id === nextState.activeSeatId && !s.isEliminated)
    const opponents = seats.filter((s) => s.id !== nextState.activeSeatId && !s.isEliminated && s.resumeToken)
    if (activeSeat && opponents.length > 0) {
      const ableIds = (activeSeat.battlefieldCards ?? [])
        .filter((c) => {
          if (c.isPhasedOut === true || (c.rotation ?? 0) !== 0) return false
          const ch = getCharacteristics(c, seats, nextState)
          if (!isCreature(c, ch) || ch.cantAttack === true || hasKeyword(c, "Can't attack", seats, nextState)) return false
          if (hasKeyword(c, 'Defender', seats, nextState) && !hasKeyword(c, CAN_ATTACK_WITH_DEFENDER, seats, nextState)) return false
          if (c.enteredTurnNumber === nextState.turnNumber && !hasKeyword(c, 'Haste', seats, nextState)) return false
          return true
        })
        .map((c) => c.id)
      if (ableIds.length > 0) recordCouldAttackThisTurn(nextState, ableIds)
    }
  }
  if (nextStep === 'upkeep' || nextStep === 'endStep') noteStepBegan(nextState, nextStep)
  if (nextStep === 'precombatMain') {
    const activeSeat = seats.find((seat) => seat.id === nextState.activeSeatId)
    for (const card of activeSeat?.battlefieldCards ?? []) {
      const derived = deriveCardCharacteristics(card, nextState.continuousEffects ?? [], seats, nextState)
      const [, subtypeLine = ''] = String(derived.typeLine ?? '').split(/\s+[—-]\s+/, 2)
      // CR 505.4, CR 703.4f, CR 715.3c: only a Saga with one or more chapter abilities receives a lore counter.
      if (!/\bSaga\b/i.test(subtypeLine)
        || derived.abilitiesRemoved === true
        || derived.rulesTextAbilitiesRemoved === true
        || derived.landsAbilitiesExceptManaRemoved === true
        || !(getCardRuleDefinition(card)?.sagaChapters?.length > 0)) continue
      const addedLore = replacedCounterAmount(seats, nextState, activeSeat, card, 'lore', 1, { notByEffect: true }).amount
      const beforeLore = Number.isSafeInteger(card.loreCounters) && card.loreCounters >= 0 ? card.loreCounters : 0
      card.loreCounters = Math.min(999, beforeLore + addedLore)
      if (card.loreCounters > beforeLore) {
        stepEvents.push({
          type: 'saga-chapter',
          cardId: card.id,
          seatId: nextState.activeSeatId,
          chapterNumber: card.loreCounters,
          ...(card.loreCounters > beforeLore + 1 ? { firstChapter: beforeLore + 1 } : {}),
        })
      }
    }
    if ((activeSeat?.battlefieldCards ?? []).some(isAttractionCard)) {
      performRollToVisitAttractions(seats, nextState, activeSeat, stepEvents)
    }
    if (fastingLifeGainSeatId !== null) {
      const fastingGain = changeLifeTotalForRules(
        seats, nextState, fastingLifeGainSeatId, 2, stepEvents, {},
        { allowDecision: !nextState.pendingKeywordChoice },
      )
      if (fastingGain?.pendingReplacementOrder) {
        const started = startLifeGainReplacementOrder(seats, nextState, fastingGain.pendingReplacementOrder, 'Fasting', stepEvents)
        if (started?.status === 'error') return { errorResponse: { ok: false, error: `Fasting: ${started.error}` } }
        if (started?.status === 'waiting') {
          drawChoicePending = true
          nextState.prioritySeatId = null
          nextState.passedPrioritySeatIds = []
        }
      }
    }
    const radRes = resolveRadCounters(
      seats, nextState, nextState.activeSeatId, stepEvents,
      { resumable: !nextState.pendingKeywordChoice },
    )
    if (radRes?.pendingReplacementOrder) {
      const started = startLifeGainReplacementOrder(seats, nextState, radRes.pendingReplacementOrder, 'Rad counter', stepEvents)
      if (started?.status === 'error') return { errorResponse: { ok: false, error: `Rad counter: ${started.error}` } }
      if (started?.status === 'waiting') {
        drawChoicePending = true
        nextState.prioritySeatId = null
        nextState.passedPrioritySeatIds = []
      }
    }
    stepEvents.push({ type: 'first-main-phase-begins', seatId: nextState.activeSeatId })
  } else if (nextStep === 'draw') {
    stepEvents.push({ type: 'draw-step-begins', seatId: nextState.activeSeatId })
  } else if (nextStep === 'postcombatMain') {
    stepEvents.push({ type: 'second-main-phase-begins', seatId: nextState.activeSeatId })
  }
  if (nextStep === 'upkeep') {
    const activeSeat = seats.find((seat) => seat.id === turnState.activeSeatId)
    if (activeSeat && nextState.initiativeSeatId === activeSeat.id) {
      stepEvents.push({ type: 'initiative-upkeep-begins', seatId: activeSeat.id })
    }
    if (activeSeat) {
      activateScheduledNextTurnRestrictions(nextState, activeSeat.id)
      expireFirestormPhoenixLocksOnTurnStart(nextState, activeSeat.id)
      stepEvents.push({ type: 'turn-upkeep-begins', seatId: activeSeat.id })
      if ((activeSeat.battlefieldCards ?? []).some(isContraptionCard)) {
        performCrankUpkeep(seats, nextState, activeSeat, stepEvents)
      }
    }
    const previousDayNight = nextState.dayNight
    const priorSpellCount = Number.isSafeInteger(nextState.previousTurnActiveSeatId)
      ? nextState.previousTurnSpellCastCountsBySeatId?.[nextState.previousTurnActiveSeatId] ?? 0 : undefined
    let transformedEvents = []
    if (nextState.dayNight === 'day' && priorSpellCount === 0) {
      nextState.dayNight = 'night'
      transformedEvents = applyDayNightToPermanents(seats, nextState.dayNight, undefined, nextState)
    } else if (nextState.dayNight === 'night' && priorSpellCount >= 2) {
      nextState.dayNight = 'day'
      transformedEvents = applyDayNightToPermanents(seats, nextState.dayNight, undefined, nextState)
    }
    if (nextState.dayNight !== previousDayNight
      && (nextState.dayNight === 'day' || nextState.dayNight === 'night')) {
      stepEvents.push({
        type: 'day-night-changed',
        previousDayNight,
        dayNight: nextState.dayNight,
      }, ...transformedEvents)
    }
    for (const card of activeSeat?.battlefieldCards ?? []) {
      const hasUpkeepAbility = ['Fading', 'Vanishing', 'Cumulative upkeep']
        .some((keyword) => hasKeyword(card, keyword, seats, nextState))
        || [...getCardTriggers(card), ...getCopiedTriggers(card, seats, nextState)]
          .some((ability) => ability.event?.type === 'upkeep-begins')
        || grantedAbilitiesOf(card, seats, nextState).some((grant) => (grant.triggeredAbilities ?? [])
          .some((trigger) => normalizeTrigger(structuredClone(trigger))?.event?.type === 'upkeep-begins'))
      const hasLandUpkeepAbility =
        normalizeTrigger(getLandRulesDefinition(card)?.triggeredAbility)?.event?.type === 'upkeep-begins'
      const hasArtifactUpkeepAbility =
        /\bArtifact\b/i.test((card.type_line ?? '').split('—', 1)[0])
        && (card.oracle_text ?? '').split(/\r?\n/).some((line) =>
          /^At the beginning of your upkeep, you may pay \{4\}\. If you do, untap (?:this artifact|Mana Vault)\.$/i
            .test(line))
      if ((hasKeyword(card, 'Echo', seats, nextState) || Boolean(getCardSpellDefinition(card)?.echoProgram)) && card.echoDue === true) {
        card.echoDue = false
        stepEvents.push({ type: 'upkeep-begins', cardId: card.id, seatId: activeSeat.id })
      } else if (hasUpkeepAbility || hasLandUpkeepAbility || hasArtifactUpkeepAbility) {
        stepEvents.push({ type: 'upkeep-begins', cardId: card.id, seatId: activeSeat.id })
      }
    }
    for (const card of [activeSeat?.commanderCard, activeSeat?.partnerCommanderCard]) {
      if (card && typeof card.id === 'string' && getCardTriggers(card).some((ability) => ability.event?.type === 'upkeep-begins'
        && ability.zones?.includes('command'))) {
        stepEvents.push({ type: 'upkeep-begins', cardId: card.id, seatId: activeSeat.id })
      }
    }
    if (activeSeat && nextState.planechaseEnabled === true && Array.isArray(nextState.activePlanes)) {
      for (const plane of nextState.activePlanes) {
        if (plane && typeof plane.id === 'string' && getCardTriggers(plane).some((ability) => ability.event?.type === 'upkeep-begins')) {
          stepEvents.push({ type: 'upkeep-begins', cardId: plane.id, seatId: activeSeat.id })
        }
      }
    }
    const tabernacleOnBattlefield = seats.some((seat) =>
      (seat.battlefieldCards ?? []).some((card) =>
        landHasRule(getLandRulesDefinition(card), 'grantsTabernacleUpkeep')))
    if (tabernacleOnBattlefield) {
      for (const card of activeSeat?.battlefieldCards ?? []) {
        const characteristics = deriveCardCharacteristics(
          card,
          nextState.continuousEffects ?? [],
          seats,
          nextState,
        )
        if (!/\bCreature\b/i.test(characteristics.typeLine)) continue
        stepEvents.push({
          type: 'tabernacle-upkeep-begins',
          cardId: card.id,
          seatId: activeSeat.id,
          name: card.name,
          typeLine: characteristics.typeLine,
        })
      }
    }
    for (const card of activeSeat?.exileCards ?? []) {
      if (card.suspendInExile !== true || card.suspendControllerSeatId !== activeSeat?.id
        || !Number.isSafeInteger(card.timeCounters) || card.timeCounters <= 0) continue
      stepEvents.push({
        type: 'suspend-upkeep-begins',
        cardId: card.id,
        seatId: activeSeat.id,
        name: card.name,
        typeLine: card.type_line,
        scryfallUri: card.scryfall_uri,
        keywords: card.keywords ?? [],
        timeCounters: card.timeCounters,
        suspendInExile: true,
        suspendControllerSeatId: card.suspendControllerSeatId,
      })
    }
    for (const card of activeSeat?.exileCards ?? []) {
      if (card.reboundDue !== true || card.reboundControllerSeatId !== activeSeat?.id) continue
      stepEvents.push({
        type: 'rebound-upkeep-begins',
        cardId: card.id,
        seatId: activeSeat.id,
        name: card.name,
        typeLine: card.type_line,
        scryfallUri: card.scryfall_uri,
        keywords: card.keywords ?? [],
        keywordValues: card.keywordValues,
        reboundDue: true,
        reboundControllerSeatId: card.reboundControllerSeatId,
      })
    }
    for (const epic of nextState.epicSpells ?? []) {
      if (epic.seatId !== activeSeat?.id) continue
      const source = epic.spellObject
      const copy = putObjectOnStack(seats, nextState, epic.seatId, {
        kind: 'spell',
        controllerSeatId: epic.seatId,
        ownerSeatId: epic.seatId,
        sourceCardId: source.sourceCardId,
        cardSnapshot: source.cardSnapshot,
        label: `${source.label} epic copy`,
        targets: source.targets,
        instructions: source.instructions,
        spellCopy: true,
        epicCopy: true,
        ...(source.instructions?.length > 0 ? { copyTargetSelectionPending: true, copyTargetIndex: 0 } : {}),
      })
      if (!copy.ok) return { errorResponse: copy }
    }
  }
  return { drawChoicePending }
}
