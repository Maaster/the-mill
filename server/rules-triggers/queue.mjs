// Triggered-ability queueing coordinator and stable re-export facade.
// Coordinates Stage 1 (history), Stage 2 (delayed/special), Stage 3 (core checks
// + per-event-family matchers), Stage 4 (doublers/batching/instantiation), and
// Stage 5 (APNAP stack placement & target choice kickoff).

import { randomUUID } from 'node:crypto'
import { modesChosenAtRandom } from '../engine/modal-and-spell-targets.mjs'
import {
  hasAbilityTriggeredOnceForObject,
  isTriggerTurnLimitReached,
  markAbilityTriggeredOnceForObject,
  recordTriggerTurnUse,
} from '../engine/domains/turn-event-tracking.mjs'
import { combatDamagePlayerTriggerBonus } from '../engine/domains/combat-runtime.mjs'
import { getSanctumOfAllExtraTriggers } from '../engine/domains/choices-and-players.mjs'
import { createBatchDoublers } from '../engine/draw-replacements.mjs'
import { hostLeftAfterDamage, isOwnNoncreatureDeath } from '../engine/trigger-events.mjs'
import { withDealtDamageBatch } from '../engine/dealt-damage-batches.mjs'
import { countersPutByKind, countersPutTotal } from '../engine/counter-putting.mjs'
import { noEffectProgram } from '../engine/common-programs.mjs'
import { isProgramTrigger, registerProcedureHelpers, startProcedure } from '../engine/index.mjs'
import {
  applyTriggerDivisionChoice,
  applyTriggerModeChoice,
  applyTriggerTargetChoice,
  applyTriggerTargetsChoice,
} from './targets.mjs'
import { normalizeTrigger, activeRuleList } from '../engine/card-definition.mjs'
import { graveyardObjectField } from '../engine/object-characteristics.mjs'
import {
  deriveCardCharacteristics,
  effectSourceEntry,
  evaluateSourceCondition,
  findBattlefieldCard,
  hasLostAllAbilities,
  isCreature,
} from '../rules-characteristics.mjs'
import { getRuntimeArray, matchesEnteringCard } from '../rules-state.mjs'
import { cardHasRule, getCardEquipAbility, oncePerTurnKey } from '../card-rules.mjs'
import { isValidRuleInstruction } from '../rules-instructions.mjs'
import { isCreateTokensInstruction, isGainLifeInstruction } from '../../shared/program-inspect.ts'
import { targetsWithEventX } from '../engine/player-and-venture-rules.mjs'
import { getCounterAmount } from '../rules-state/rules-counters.mjs'
import { settleLinkedExile } from '../engine/exile-and-escape-helpers.mjs'

import {
  LOOK_BACK_EVENT_TYPES,
  TRIGGER_TARGET_KINDS,
  batchDamageTotal,
  clockwiseSeats,
  eventPermanentEntry,
  objectExits,
  recipientBatchSum,
  sourceHostFields,
  stateTriggerLabel,
  triggerEventType,
  withLeavingObject,
} from './shared.mjs'
import { initInlineEntryChoiceBuilder } from './entry-choices.mjs'
import { resolveEventBindings, resolveInstructionTemplate } from './templates.mjs'
import { applyTriggerTargetGroup, startNextTriggeredTargetChoice } from './choices.mjs'
import { preprocessAndTrackEvents } from './history.mjs'
import {
  additionalTriggerApplies,
  collectDelayedAndSpecialTriggers,
  dyingTriggerDisabled,
  enteringTriggerDisabled,
} from './delayed.mjs'
import { matchDamagePredicates } from './match-damage.mjs'
import { matchCombatPredicates } from './match-combat.mjs'
import { matchSpellPredicates } from './match-spell.mjs'
import { matchZonePredicates } from './match-zone.mjs'
import { matchTurnPredicates } from './match-turn.mjs'

export {
  TRIGGER_TARGET_KINDS,
  beginKeywordChoice,
  clockwiseSeats,
  costEventsAlreadyQueued,
} from './shared.mjs'
export { entryProgramSteps } from './entry-choices.mjs'
export { resolveInstructionTemplate } from './templates.mjs'
export {
  getChoiceCreatureCandidates,
  pendingChoice,
  startNextTriggeredTargetChoice,
} from './choices.mjs'

registerProcedureHelpers({
  applyTriggerDivisionChoice,
  applyTriggerModeChoice,
  applyTriggerTargetChoice,
  applyTriggerTargetsChoice,
  applyTriggerTargetGroup,
})
initInlineEntryChoiceBuilder()

export function queueTriggeredAbilities(seats, turnState, rawEvents, definitions = []) {
  // Stage 1: event preprocessing, spell-copy expansion, entry choices, and turn-history tracking.
  const {
    events,
    drawNumberThisTurnByEvent,
    attackNumberThisTurnByEvent,
    firstDrawStepDrawEvents,
    firstThisTurnEvents,
    firstAnyCounterEvents,
    historyEntriesBefore,
  } = preprocessAndTrackEvents(seats, turnState, rawEvents)

  const allDefinitions = typeof definitions === 'function'
    ? definitions(seats, events, turnState)
    : definitions
  // Effect-engine triggers ({ when, program }) are matched by the engine.
  const abilityDefinitions = (allDefinitions ?? []).filter((definition) => !isProgramTrigger(definition))
    .map((definition) => normalizeTrigger(definition)).filter((definition) => definition?.event)
  const programDefinitions = (allDefinitions ?? []).filter(isProgramTrigger)
  const activeSeatId = turnState.activeSeatId
  const clockwiseOrder = clockwiseSeats(seats, activeSeatId, turnState.turnOrderReversed === true)
  // CR 603.3b (APNAP): Active Player puts triggers on the stack first (bottom,
  // lowest index), then non-active players in turn order (top, highest index),
  // so non-active players' triggers resolve first (LIFO).
  const orderIndex = new Map(clockwiseOrder.map((seat, index) => [seat.id, index]))

  // Stage 2: delayed and special trigger collectors.
  const pending = collectDelayedAndSpecialTriggers(
    seats,
    turnState,
    events,
    abilityDefinitions,
    programDefinitions,
    orderIndex,
  )
  const groupedEventTriggers = new Set()

  // "Whenever one or more ...": such a trigger triggers once per batch of events (T2).
  const triggeredOncePerBatch = new Set()
  // L6A: the events of each batch and the triggers queued for it, to bind "those creatures" / "that many" once the batch is complete.
  const batchEventsByKey = new Map()
  const batchDoublers = createBatchDoublers()
  const batchQueued = []
  // The permanents that left the battlefield in this batch (LB1 / CR 603.10a).
  const leftTogetherCardIds = new Set(events.filter((event) => LOOK_BACK_EVENT_TYPES.has(event.type)
    || event.leftBattlefield === true)
    .map((event) => event.cardId).filter((cardId) => typeof cardId === 'string'))
  const leftTogetherEntries = []
  const seenLeftIds = new Set()
  for (const ev of events) {
    if (!LOOK_BACK_EVENT_TYPES.has(ev.type) && ev.leftBattlefield !== true) continue
    if (typeof ev.cardId !== 'string' || seenLeftIds.has(ev.cardId)) continue
    if (findBattlefieldCard(seats, ev.cardId)) continue
    const known = (turnState?.lastKnownInformation ?? []).findLast((entry) => entry?.cardId === ev.cardId && entry.card)
    const seat = known ? seats.find((item) => item.id === (known.controllerSeatId ?? ev.seatId)) : null
    if (known && seat) {
      seenLeftIds.add(ev.cardId)
      leftTogetherEntries.push({ card: known.card, seat, characteristics: known.characteristics })
    }
  }
  // EK2: state triggers (603.8) are checked with each batch of triggers; one
  // whose ability is still on the stack doesn't trigger again.
  // RV42: not while a permanent is still entering (its as-enters choice is open).
  if (turnState.pendingProcedure?.kind !== 'entryChoice'
    && abilityDefinitions.some((definition) => definition.event.type === 'state-check')) events.push({ type: 'state-check' })
  // PRE47: "whenever this is dealt damage" triggers once for all the damage dealt to it at the same time.
  const batchedDefinitions = abilityDefinitions.map(withDealtDamageBatch)

  // Stage 3: core checks + per-event-family predicate matchers.
  for (const event of events) {
    for (const listed of batchedDefinitions) {
      // RV44 (603.10a): "whenever an opponent gains control of a permanent from you" looks back: the permanent with the ability, gained
      // itself, triggers for the player who controlled it.
      const definition = ['permanent-control-changed', 'temporary-control-changed'].includes(event.type) && listed.sourceCardId === event.cardId
        && !['sourceCard', event.cardId].includes(listed.event.cardId) && triggerEventType(listed) === event.type && Number.isSafeInteger(event.previousSeatId)
        ? { ...listed, controllerSeatId: event.previousSeatId } : listed
      if (event.sourceTriggeredAbilityEvent === true
        && definition.sourceCardId !== event.cardId) continue
      if (triggerEventType(definition) !== event.type && !isOwnNoncreatureDeath(definition, event)) continue
      if (event.type === 'state-check' && (turnState.stack ?? []).some((item) => item.kind === 'triggeredAbility'
        && item.sourceCardId === (definition.sourceCardId ?? null) && item.label === stateTriggerLabel(definition))) continue
      if (event.type === 'permanent-entered') {
        if (event.enteredFaceDown === true && definition.sourceCardId === event.cardId) continue
        const entrant = eventPermanentEntry(seats, turnState, event)
        const entrantCharacteristics = entrant
          ? entrant.characteristics ?? deriveCardCharacteristics(
            entrant.card,
            turnState.continuousEffects ?? [],
            seats,
            turnState,
          )
          : null
        if (entrant && isCreature(entrant.card, entrantCharacteristics)
          && seats.some((owner) => (owner.battlefieldCards ?? []).some((permanent) =>
            cardHasRule(permanent, 'preventsCreatureEnterTriggers', seats, turnState) === true))) continue
        // TF4: an imported "<permanents> entering don't cause abilities to trigger" (603.2g).
        if (entrant && enteringTriggerDisabled(seats, turnState, entrant, definition)) continue
      }
      if (event.type === 'creature-died' && dyingTriggerDisabled(seats, turnState, event, definition)) continue
      // RV38 (CR 708.8 / 603.10a): a permanent that left the battlefield face down had no printed abilities when it died/left.
      if (event.cardId === definition.sourceCardId
        && (LOOK_BACK_EVENT_TYPES.has(event.type) || event.leftBattlefield === true)
        && event.cardSnapshot
        && (event.cardSnapshot.isMorphedFaceDown === true
          || event.cardSnapshot.isDisguisedFaceDown === true
          || event.cardSnapshot.isCloakedFaceDown === true
          || event.cardSnapshot.isManifestedFaceDown === true
          || event.cardSnapshot.isIllusionaryMaskFaceDown === true)) continue
      if (definition.sourceCardId
        && !findBattlefieldCard(seats, definition.sourceCardId)
        && definition.sourceZone !== 'graveyard'
        && definition.sourceZone !== 'exile'
        && !(definition.zones ?? []).includes('graveyard')
        && !(definition.zones ?? []).includes('exile')
        // SU1: a suspended card's own abilities in exile.
        && definition.sourceZone !== 'suspend'
        && definition.sourceZone !== 'grinning-totem'
        // B28: a commander's ability that works from the command zone.
        && definition.sourceZone !== 'command'
        && event.cardId !== definition.sourceCardId
        && event.sourceCardId !== definition.sourceCardId
        // CR 603.2 / 704.3: a creature dealt lethal damage was on the battlefield when damaged before SBAs moved it.
        && !(event.type === 'damage-dealt' && event.targetCardId === definition.sourceCardId)
        // RV44: so was a permanent whose ability watches damage dealt to or by others, when it left after that damage.
        && !(event.type === 'damage-dealt' && events.indexOf(event) < events.findIndex((other) =>
          other.cardId === definition.sourceCardId && (other.type === 'creature-died' || other.leftBattlefield === true)))
        && event.type !== 'beginning-of-combat'
        // Leave-the-battlefield triggers look back (603.10a, LB1): a source that
        // left with these events still sees the others leaving at the same time.
        && !((LOOK_BACK_EVENT_TYPES.has(event.type) || event.leftBattlefield === true)
          && leftTogetherCardIds.has(definition.sourceCardId))) continue
      if (definition.event.cardId === 'attachedCreature'
        || definition.event.sourceCardId === 'attachedCreature'
        || definition.event.sourceCardId === 'attachedLand'
        || definition.event.targetCardId === 'attachedCreature'
        || definition.event.otherThanAttachedCreature === true) {
        const attachmentSource = definition.sourceCardId
          ? findBattlefieldCard(seats, definition.sourceCardId)?.card
          : null
        const attachedCardId = attachmentSource?.attachedToCardId
          ?? (event.type === 'damage-dealt' ? hostLeftAfterDamage(events, definition.sourceCardId, event)?.cardId : undefined)
          ?? (['creature-died', 'permanent-destroyed', 'permanent-sacrificed',
            'creature-exiled', 'permanent-exiled', 'damage-dealt',
            'permanent-became-untapped'].includes(event.type)
            && Array.isArray(event.attachedEquipmentCardIds)
            && event.attachedEquipmentCardIds.includes(definition.sourceCardId)
            ? event.type === 'damage-dealt'
              ? event.targetCardId
              : event.cardId
            : undefined)
        if (attachedCardId === undefined) continue
        if (definition.event.otherThanAttachedCreature === true
          && event.cardId === attachedCardId) continue
        if (definition.event.sourceCardId === 'attachedLand'
          && event.sourceCardId !== attachedCardId) continue
        if (definition.event.cardId === 'attachedCreature' && event.cardId !== attachedCardId) continue
        if (definition.event.sourceCardId === 'attachedCreature'
          && event.sourceCardId !== attachedCardId) continue
        if (definition.event.targetCardId === 'attachedCreature'
          && event.targetCardId !== attachedCardId) continue
      } else if (definition.event.cardId === 'sourceCard'
        ? event.cardId !== definition.sourceCardId
        : definition.event.cardId && definition.event.cardId !== event.cardId) continue
      if (definition.event.sourceCardId
        && definition.event.sourceCardId !== 'attachedCreature'
        && definition.event.sourceCardId !== 'attachedLand'
        && definition.event.sourceCardId !== event.sourceCardId) continue
      if (definition.event.eventSourceCardId === 'sourceCard'
        && event.sourceCardId !== definition.sourceCardId) continue
      if (definition.event.targetCardId
        && definition.event.targetCardId !== 'attachedCreature'
        && definition.event.targetCardId !== event.targetCardId) continue
      if (definition.event.targetIsSource === true && event.targetCardId !== definition.sourceCardId) continue
      if (definition.event.otherThanSource === true && event.cardId === definition.sourceCardId) continue
      if (definition.event.excludeSourceCard === true && event.cardId === definition.sourceCardId) continue
      if (definition.event.seatId && definition.event.seatId !== event.seatId) continue
      if (definition.event.eventSeat === 'opponent' && event.seatId === definition.controllerSeatId) continue
      if (definition.event.eventTargetSeat === 'controller' && event.targetSeatId !== definition.controllerSeatId) continue
      if (definition.event.eventTargetSeat === 'opponent'
        && (!Number.isSafeInteger(event.targetSeatId) || event.targetSeatId === definition.controllerSeatId)) continue
      if (Number.isSafeInteger(definition.event.exactTargetSeatId) && event.targetSeatId !== definition.event.exactTargetSeatId) continue
      if (definition.event.eventController === 'opponent' && event.seatId === definition.controllerSeatId) continue
      if (definition.event.eventController === 'controller' && event.seatId !== definition.controllerSeatId) continue
      // A4E: "Whenever the chosen player casts a spell" (Sewer Nemesis).
      if (definition.event.eventController === 'chosenPlayer') {
        const chosenSeatId = findBattlefieldCard(seats, definition.sourceCardId)?.card?.chosenOpponentSeatId
        if (!Number.isSafeInteger(chosenSeatId) || event.seatId !== chosenSeatId) continue
      }
      if (definition.event.eventSourceController === 'opponent'
        && (event.sourceControllerSeatId
          ?? findBattlefieldCard(seats, event.sourceCardId)?.seat.id)
          === definition.controllerSeatId) continue
      if (definition.event.ownerSeatId && definition.event.ownerSeatId !== event.ownerSeatId) continue
      if (definition.event.eventOwner === 'controller'
        && (event.ownerSeatId ?? event.seatId) !== definition.controllerSeatId) continue
      // TT2: "this is put into your graveyard": its owner controlled it as it left.
      if (definition.event.eventOwnedByController === true
        && (event.ownerSeatId ?? event.seatId) !== event.seatId) continue
      // TT2: "put into an opponent's graveyard": an opponent owns it.
      if (definition.event.eventOwner === 'opponent'
        && (event.ownerSeatId ?? event.seatId) === definition.controllerSeatId) continue
      if (definition.requires.controllerTurn === true && turnState.activeSeatId !== definition.controllerSeatId) continue
      if (definition.requires.eventSeatActiveTurn === true && turnState.activeSeatId !== event.seatId) continue
      // B14: yourTurn filter.
      if (definition.event.yourTurn === true && turnState.activeSeatId !== definition.controllerSeatId) continue
      // TF5: "whenever a player casts a spell, if it's not their turn".
      if (definition.event.eventNotActivePlayer === true && event.seatId === turnState.activeSeatId) continue
      if (definition.event.eventActivePlayer === true && event.seatId !== turnState.activeSeatId) continue
      // RW3: a condition over the event.
      if (definition.event.eventCondition && !evaluateSourceCondition(definition.event.eventCondition.condition, seats, turnState,
        definition.controllerSeatId, definition.sourceCardId,
        resolveEventBindings(definition.event.eventCondition.bindings, event))) continue
      // Stickers (#383): filter `sticker-placed` triggers by sticker kind or creature recipient.
      if (definition.event.stickerKind && event.stickerKind !== definition.event.stickerKind) continue
      if (definition.event.stickerOnCreature === true) {
        const bf = typeof event.cardId === 'string' ? findBattlefieldCard(seats, event.cardId) : null
        const isCreat = bf
          ? isCreature(bf.card, deriveCardCharacteristics(bf.card, turnState.continuousEffects ?? [], seats, turnState))
          : false
        if (!isCreat) continue
      }
      // Attractions (#385): filter `dice-rolled` by exact die result or Attraction-visit roll.
      if (Number.isSafeInteger(definition.event.dieResult)) {
        const results = Array.isArray(event.results) ? event.results : (Number.isSafeInteger(event.result) ? [event.result] : [])
        if (!results.includes(definition.event.dieResult)) continue
      }
      if (definition.event.attractionVisitRoll === true && event.forAttractionVisit !== true) continue

      const matchCtx = {
        seats,
        turnState,
        events,
        event,
        definition,
        activeSeatId,
        historyEntriesBefore,
        drawNumberThisTurnByEvent,
        attackNumberThisTurnByEvent,
        firstDrawStepDrawEvents,
        firstThisTurnEvents,
        firstAnyCounterEvents,
        leftTogetherCardIds,
        state: {
          matchingChosenColorCount: 0,
          qualifyingDiceResults: null,
        },
      }
      if (!matchDamagePredicates(matchCtx)) continue
      if (!matchCombatPredicates(matchCtx)) continue
      if (!matchSpellPredicates(matchCtx)) continue
      if (!matchZonePredicates(matchCtx)) continue
      if (!matchTurnPredicates(matchCtx)) continue
      const { matchingChosenColorCount, qualifyingDiceResults } = matchCtx.state

      // Stage 4: grouping, once-per-turn, instruction resolution, doublers, batching, and instantiation.
      const controllerSeatId = definition.controllerSeatId ?? event.seatId ?? activeSeatId
      if (!orderIndex.has(controllerSeatId) || !Array.isArray(definition.effect)) continue
      if (definition.groupSimultaneousEventsByAttacker === true) {
        const key = `${definition.sourceCardId}:${event.type}:${event.seatId}:${event.targetSeatId}`
        if (groupedEventTriggers.has(key)) continue
        groupedEventTriggers.add(key)
      }
      if (definition.groupSimultaneousEventsForController === true) {
        if (event.type === 'permanent-became-untapped'
          && event.duringUntapStep === true) {
          event.xValue = events.filter((item) =>
            item.type === event.type && item.seatId === event.seatId
            && item.duringUntapStep === true).length
        }
        const key = `${definition.sourceCardId}:${event.type}:${event.seatId}`
        if (groupedEventTriggers.has(key)) continue
        groupedEventTriggers.add(key)
      }
      if (definition.groupSimultaneousCreatureDeaths === true && event.type === 'creature-died') {
        const key = `${definition.sourceCardId}:simultaneous-creature-deaths`
        if (groupedEventTriggers.has(key)) continue
        groupedEventTriggers.add(key)
      }
      const sourceCard = definition.sourceCardId
        ? findBattlefieldCard(seats, definition.sourceCardId)?.card
        : null
      if (definition.requires.creatureSource === true
        && (!sourceCard || !isCreature(sourceCard, deriveCardCharacteristics(
          sourceCard,
          turnState.continuousEffects ?? [],
          seats,
          turnState,
        )))) continue
      // B22: a "one or more" trigger that triggers only once each turn still knows the rest of the batch it triggered for (its other
      // events join that batch below; a later batch doesn't trigger it).
      const oncePerTurnSpent = isTriggerTurnLimitReached(sourceCard, definition, turnState.turnNumber, oncePerTurnKey(definition))
      if (oncePerTurnSpent && definition.event.oncePerBatch !== true) continue
      if (definition.onlyOncePerObject === true && sourceCard
        && hasAbilityTriggeredOnceForObject(turnState, sourceCard.id, sourceCard.battlefieldExits ?? 0, oncePerTurnKey(definition))) continue
      const needsEventTypeLine = definition.effect.some((instruction) =>
        instruction.sharedCreatureTypeLine === 'eventTypeLine')
      const eventCard = needsEventTypeLine && typeof event.cardId === 'string'
        ? eventPermanentEntry(seats, turnState, event)
        : null
      const eventTypeLine = eventCard
        ? (eventCard.characteristics ?? deriveCardCharacteristics(
          eventCard.card,
          turnState.continuousEffects ?? [],
          seats,
          turnState,
        )).typeLine
        : event.typeLine
      const sourcePermanent = findBattlefieldCard(seats, definition.sourceCardId)
      const attachedCreatureCardId = sourcePermanent?.card.attachedToCardId
        ?? sourcePermanent?.card.lastAttachedToCardId
        ?? (Array.isArray(event.attachedEquipmentCardIds)
          && event.attachedEquipmentCardIds.includes(definition.sourceCardId)
          ? event.cardId
          : undefined)
      const attachedCreature = typeof attachedCreatureCardId === 'string'
        ? findBattlefieldCard(seats, attachedCreatureCardId)
        : null
      const attachedCreaturePower = attachedCreature
        ? deriveCardCharacteristics(
          attachedCreature.card,
          turnState.continuousEffects ?? [],
          seats,
          turnState,
        ).power
        : event.targetCreaturePower
      const instructionEvent = {
        ...event,
        ...(Array.isArray(event.spellTargetPermanentIds) ? { spellTargetExits: Object.fromEntries(event.spellTargetPermanentIds
          .map((cardId) => [cardId, findBattlefieldCard(seats, cardId)?.card.battlefieldExits ?? 0])) } : {}),
        ...sourceHostFields(seats, turnState, definition.sourceCardId, event, sourcePermanent),
        objectExits: objectExits(seats, [event.cardId, event.sourceCardId, event.targetCardId, attachedCreatureCardId, ...(event.attackerCardIds ?? [])]),
        // TM2: "whenever this deals damage, you gain that much life" triggers
        // once per source in a batch; "that much" is all the damage it dealt.
        ...(definition.event.oncePerBatch === true
          && (!definition.event.damageConditions?.recipient || definition.event.dealtDamage === true || recipientBatchSum(definition)
            || Boolean(definition.event.damageConditions?.sourceFilter && definition.event.damageConditions?.recipient))
          && event.type === 'damage-dealt' ? { amount: batchDamageTotal(events, definition, event, seats, turnState) } : {}),
        // CN1 / RV37: "that many": the counters of the putting (across all
        // matching permanents in the batch when `oncePerBatch` is true).
        ...(definition.event.counterPutting ? (() => {
          const matchesCounterObject = definition.event.battlefieldCard
            ? (other) => matchesEnteringCard(seats, turnState,
              { controllerSeatId: definition.controllerSeatId, sourceCardId: definition.sourceCardId },
              definition.event.battlefieldCard, other)
            : undefined
          return {
            amount: countersPutTotal(definition, event, events, matchesCounterObject),
            countersPut: countersPutByKind(definition, event, events, matchesCounterObject),
          }
        })() : {}),
        ...(typeof sourcePermanent?.card.imprintedCardId === 'string'
          ? { sourceImprintedCardId: sourcePermanent.card.imprintedCardId }
          : {}),
        ...(needsEventTypeLine && typeof eventTypeLine === 'string'
          ? { typeLine: eventTypeLine }
          : {}),
        ...(attachedCreatureCardId
          ? { attachedCreatureCardId }
          : {}),
        ...(Number.isSafeInteger(attachedCreaturePower)
          ? { targetCreaturePower: attachedCreaturePower }
          : {}),
      }
      const instructions = definition.effect.flatMap((instruction) => {
        let resolved = resolveInstructionTemplate(
          instruction,
          controllerSeatId,
          // TQ3: a declared stack target stays a placeholder until it is chosen.
          ['stackObject', 'spellOrPermanent'].includes(definition.target.kind) ? 'targetStackObject' : event.stackObjectId,
          instructionEvent,
          TRIGGER_TARGET_KINDS.has(definition.target.kind) ? 'targetCard' : undefined,
          undefined,
          definition.sourceCardId,
        )
        if (resolved.amount?.kind === 'sourceCounterCount') {
          resolved.amount = sourcePermanent
            ? getCounterAmount(sourcePermanent.card, resolved.amount.counterType) : 0
        }
        if (resolved.sharedCreatureTypeLine === 'sourceChosenCreatureType') {
          resolved.sharedCreatureTypeLine = sourcePermanent?.card?.chosenCreatureType
            ? `Creature — ${sourcePermanent.card.chosenCreatureType}` : ''
        }
        if (isCreateTokensInstruction(resolved)) {
          const tokenDefinition = { ...(resolved.tokenDefinition ?? {}) }
          let changed = false
          if (tokenDefinition.power === 'eventTotalPower'
            || tokenDefinition.toughness === 'eventTotalPower') {
            const totalPower = Number.isSafeInteger(instructionEvent.totalPowerOfControlledDeaths)
              ? instructionEvent.totalPowerOfControlledDeaths : 0
            if (tokenDefinition.power === 'eventTotalPower') tokenDefinition.power = totalPower
            if (tokenDefinition.toughness === 'eventTotalPower') tokenDefinition.toughness = totalPower
            changed = true
          }
          if (tokenDefinition.power === 'sourceOilCounters' && sourcePermanent) {
            tokenDefinition.power = getCounterAmount(sourcePermanent.card, 'oil')
            changed = true
          }
          if (tokenDefinition.power === 'sourceOilCountersPlusOne' && sourcePermanent) {
            tokenDefinition.power = getCounterAmount(sourcePermanent.card, 'oil') + 1
            changed = true
          }
          if (tokenDefinition.plusOneCounters === 'x' && Number.isSafeInteger(event.xValue)) {
            tokenDefinition.plusOneCounters = event.xValue
            changed = true
          }
          if (resolved.count === 'eventPlusOneCounters') {
            const counters = Number.isSafeInteger(event.plusOneCounters) ? event.plusOneCounters : 0
            if (counters <= 0) resolved = noEffectProgram()
            else resolved = { ...resolved, count: counters }
          }
          if (changed) resolved = { ...resolved, tokenDefinition }
        }
        return isGainLifeInstruction(instruction)
          && instruction.amount === 'matchingChosenColors'
          ? { ...resolved, amount: matchingChosenColorCount }
          : resolved
      })
      if (!instructions.every(isValidRuleInstruction)) {
        continue
      }
      if (typeof definition.consumeSourceFlag === 'string' && sourceCard) {
        delete sourceCard[definition.consumeSourceFlag]
      }
      if (sourceCard) {
        recordTriggerTurnUse(sourceCard, definition, turnState.turnNumber, oncePerTurnKey(definition))
        if (definition.onlyOncePerObject === true) {
          markAbilityTriggeredOnceForObject(turnState, sourceCard.id, sourceCard.battlefieldExits ?? 0, oncePerTurnKey(definition))
        }
      }
      const triggerDoublers = seats.flatMap((seat) => seat.battlefieldCards ?? [])
        .filter((permanent) => {
          const equipAbility = getCardEquipAbility(permanent)
          const permanentController = findBattlefieldCard(seats, permanent.id)?.seat.id
          const enteredCard = event.type === 'permanent-entered'
            ? eventPermanentEntry(seats, turnState, event)
            : null
          const enteredCharacteristics = enteredCard
            ? enteredCard.characteristics ?? deriveCardCharacteristics(
              enteredCard.card,
              turnState.continuousEffects ?? [],
              seats,
              turnState,
            )
            : null
          // RV47: whoever controls the artifact or creature that enters (Panharmonicon).
          const doublesArtifactOrCreatureEntry = event.type === 'permanent-entered'
            && permanentController === definition.controllerSeatId
            && cardHasRule(permanent, 'doublesArtifactOrCreatureEntryTriggers', seats, turnState)
            && (/\bArtifact\b/i.test(enteredCharacteristics?.typeLine
              .split(/\s+[—-]/, 1)[0] ?? '')
              || enteredCard && isCreature(enteredCard.card, enteredCharacteristics))
          const wasAttachedToDyingCreature = event.cardId === definition.sourceCardId
            && Array.isArray(event.attachedEquipmentCardIds)
            && event.attachedEquipmentCardIds.includes(permanent.id)
          const doublesAttachedTrigger = equipAbility?.attached.doublesAttachedCreatureTriggers === true
            && (permanent.attachedToCardId === definition.sourceCardId
              || definition.grantedToAttachedCreature === true
                && findBattlefieldCard(seats, definition.sourceCardId)?.card.attachedToCardId
                  === permanent.attachedToCardId
              || wasAttachedToDyingCreature)
          const doublesCreatureDeathTrigger = event.type === 'creature-died'
            && equipAbility?.attached.doublesCreatureDeathTriggers === true
            && (typeof definition.sourceCardId === 'string'
              ? permanent.attachedToCardId === definition.sourceCardId
                || wasAttachedToDyingCreature
              : definition.sourceKind === 'emblem'
                && findBattlefieldCard(seats, permanent.attachedToCardId)?.seat.id
                  === definition.controllerSeatId)
          const doublesFaceUpTrigger = event.type === 'permanent-turned-face-up'
            && permanentController === definition.controllerSeatId
            && cardHasRule(permanent, 'doublesFaceUpTriggers', seats, turnState)
          return doublesArtifactOrCreatureEntry
            || doublesAttachedTrigger || doublesCreatureDeathTrigger || doublesFaceUpTrigger
        })
      // EB4: each imported "triggers an additional time" static that applies.
      const felixBonus = combatDamagePlayerTriggerBonus(seats, turnState, event, definition)
      // P6.4A (Dungeon Delver): each commander creature owned by the dungeon's owner adds +1 room trigger if they control Dungeon Delver.
      const dungeonDelverBonus = event.type === 'dungeon-room-entered' && Number.isSafeInteger(event.seatId)
        ? (() => {
          const ownerSeat = seats.find((s) => s.id === event.seatId)
          if (!ownerSeat) return 0
          const delverCount = (ownerSeat.battlefieldCards ?? []).filter((p) =>
            cardHasRule(p, 'dungeonDelverBackground', seats, turnState) === true).length
          if (delverCount === 0) return 0
          const ownedCommanders = (ownerSeat.battlefieldCards ?? []).filter((p) =>
            p.isCommander === true || p.id === ownerSeat.commanderCardId || p.id === ownerSeat.partnerCommanderCardId).length
          return delverCount * ownedCommanders
        })()
        : 0
      const perCardExtraCopies = Number.isSafeInteger(event.p64aExtraCopies) && event.p64aExtraCopies > 0 ? event.p64aExtraCopies : 0
      // P6.5D (Sanctum of All): another Shrine you control triggers an additional time while you control 6+ Shrines.
      const sanctumOfAllBonus = getSanctumOfAllExtraTriggers(
        findBattlefieldCard(seats, definition.sourceCardId)?.card ?? definition.sourceCardSnapshot,
        definition.controllerSeatId, seats, turnState, cardHasRule, hasLostAllAbilities, deriveCardCharacteristics,
      )
      const doublerKeys = [...triggerDoublers.map((permanent) => `${permanent.id}:rule`),
        ...Array.from({ length: felixBonus }, (_, i) => `p63b-felix:${i}`),
        ...Array.from({ length: dungeonDelverBonus }, (_, i) => `p64a-delver:${i}`),
        ...Array.from({ length: perCardExtraCopies }, (_, i) => `p64a-percard:${i}`),
        ...Array.from({ length: sanctumOfAllBonus }, (_, i) => `p65d-sanctum:${i}`),
        ...seats.flatMap((seat) => (seat.battlefieldCards ?? []).flatMap((permanent) =>
          activeRuleList(seats, turnState, permanent, 'additionalTriggers').flatMap((entry, index) =>
            additionalTriggerApplies(seats, turnState, permanent, seat.id, entry, definition, event, leftTogetherCardIds) ? [`${permanent.id}:${index}`] : []))),
        ...((LOOK_BACK_EVENT_TYPES.has(event.type) || event.leftBattlefield === true)
          ? leftTogetherEntries.flatMap(({ card: permanent, seat, characteristics }) =>
            characteristics?.abilitiesRemoved === true
              ? []
              : activeRuleList(seats, turnState, permanent, 'additionalTriggers').flatMap((entry, index) =>
                additionalTriggerApplies(seats, turnState, permanent, seat.id, entry, definition, event, leftTogetherCardIds) ? [`${permanent.id}:${index}`] : []))
          : []),
        ...(turnState.continuousEffects ?? []).flatMap((effect, index) => {
          if (effect?.operation?.type !== 'additionalTriggers' || effect.targetCardId !== definition.sourceCardId) return []
          if (effect.duration === 'whileSourceTapped' && effectSourceEntry(seats, effect)?.card.rotation !== 90) return []
          if (effect.duration === 'whileSourceOnBattlefield' && !effectSourceEntry(seats, effect)) return []
          if (effect.duration === 'whileYouControlSource' && effectSourceEntry(seats, effect)?.seat.id !== effect.sourceControllerSeatId) return []
          const liveTarget = findBattlefieldCard(seats, effect.targetCardId)?.card
          if (Number.isSafeInteger(effect.targetExits) && liveTarget && (liveTarget.battlefieldExits ?? 0) !== effect.targetExits) return []
          return [`ce-additional-triggers:${effect.id ?? index}`]
        })]
      let currentBatchKey = null
      if (definition.event.oncePerBatch === true || definition.event.oncePerBatch === 'all' || definition.event.oncePerBatch === 'sourceController'
        || definition.event.oncePerPlayerBatch === true) {
        // Once for each player or permanent dealt damage ("... deal combat damage
        // to a player"), or for each source when the trigger names no recipient
        // ("whenever an instant or sorcery spell you control deals damage").
        // TN1: any other "one or more" trigger fires once for the batch, across
        // the event types its ability listens to ("one or more creatures die").
        const damage = event.type === 'damage-dealt'
        // TF1: or for the creature this is attached to ("whenever enchanted
        // creature is dealt damage").
        // TV1: or for each player in the batch ("whenever a player discards one or more cards").
        const per = definition.event.oncePerPlayerBatch === true ? `player:${event.seatId}`
          // RW5: 'all': once for all the damage at once, whoever is dealt it ("one or more opponents are dealt").
          : !damage || definition.event.oncePerBatch === 'all' ? 'batch'
          // PRE47: once for each creature or player dealt damage.
          : definition.event.dealtDamage === true ? event.targetCardId ?? `seat:${event.targetSeatId}`
          // RV39: 'sourceController': once for each player whose sources dealt the damage ("creatures an opponent controls deal ...").
          : definition.event.oncePerBatch === 'sourceController' ? `controller:${event.sourceControllerSeatId ?? event.sourceCardId}` : definition.event.damageConditions?.recipient
          || definition.event.targetCardId === 'attachedCreature' || definition.event.damageConditions?.recipientIsSelf === true
          ? event.targetSeatId ?? event.targetCardId : event.sourceCardId
        const { type: _type, destination: _destination, ...batchEvent } = definition.event
        if (event.type === 'spell-targeted' || event.type === 'ability-targeted') {
          delete batchEvent.eventTargetSeat
          delete batchEvent.targetBattlefieldCard
        }
        const batchKey = damage
          ? `${definition.sourceCardId ?? ''}:${definition.label ?? ''}:${JSON.stringify(definition.event)}:${per}`
          : `${definition.sourceCardId ?? ''}:${definition.label ?? ''}:${JSON.stringify(batchEvent)}:${JSON.stringify(definition.effect)}:${per}`
        if (triggeredOncePerBatch.has(batchKey)) {
          batchEventsByKey.get(batchKey)?.push(event)
          batchDoublers.addTriggers(batchKey, doublerKeys, pending, batchQueued)
          continue
        }
        if (oncePerTurnSpent) continue
        triggeredOncePerBatch.add(batchKey)
        batchEventsByKey.set(batchKey, [event])
        batchDoublers.start(batchKey, doublerKeys)
        currentBatchKey = batchKey
      }
      // Each "triggers an additional time" adds one (603.2d).
      // TF6: "whenever a +1/+1 counter is put on this" triggers for each counter.
      const eachCounter = definition.event.eachCounter === true && Number.isSafeInteger(event.amount)
        ? Math.max(1, Math.min(100, event.amount)) : 1
      const eachDie = qualifyingDiceResults !== null
        ? Math.min(100, qualifyingDiceResults.length)
        : definition.event.perDie === true && Array.isArray(event.results) && event.results.length > 0
          ? Math.min(100, event.results.length) : 1
      const triggerCopies = (1 + doublerKeys.length) * eachCounter * eachDie
      for (let copyIndex = 0; copyIndex < triggerCopies; copyIndex += 1) {
        const queuedTrigger = {
          kind: 'triggeredAbility',
          controllerSeatId,
          sourceCardId: definition.sourceCardId ?? null,
          ...(TRIGGER_TARGET_KINDS.has(definition.target.kind)
            ? { targetKind: definition.target.kind }
            : {}),
          ...(definition.target.noncreature === true ? { targetNoncreature: true } : {}),
          ...(definition.target.multiple === true ? { multipleTargets: true } : {}),
          ...(definition.target.max === 'eventXValue'
            ? { maxTargets: Math.max(0, Math.min(20, event.xValue ?? 0)) }
            : Number.isSafeInteger(definition.target.max) ? { maxTargets: definition.target.max } : {}),
          ...(definition.sourceCardSnapshot ?? sourceCard
            ? { cardSnapshot: withLeavingObject(definition.sourceCardSnapshot ?? sourceCard, event) }
            : {}),
          ...(Number.isSafeInteger(event.xValue) ? { eventXValue: event.xValue } : {}),
          ...(Number.isSafeInteger(sourceCard?.spellXValue) ? { xValue: sourceCard.spellXValue }
            : Number.isSafeInteger(event.xValue) ? { xValue: event.xValue } : {}),
          ...(Array.isArray(event.convokeTappedCardIds) ? { convokeTappedCardIds: [...event.convokeTappedCardIds] } : {}),
          ...(Array.isArray(event.convokeTappedSnapshots) ? { convokeTappedSnapshots: structuredClone(event.convokeTappedSnapshots) } : {}),
          ...(Number.isSafeInteger(event.emergeSacrificedToughness) ? { emergeSacrificedToughness: event.emergeSacrificedToughness } : {}),
          ...(typeof definition.grantSourceKey === 'string' ? { grantingAuraCardId: definition.grantSourceKey.split(':', 1)[0] } : {}),
          ...(Array.isArray(event.attachedAuraCardIds) || Array.isArray(event.attachedEquipmentCardIds)
            ? { eventAttachedCardIds: [...new Set([...(event.attachedAuraCardIds ?? []), ...(event.attachedEquipmentCardIds ?? [])])] } : {}),
          ...(typeof event.triggeredStackObjectId === 'string' ? { eventTriggeredStackObjectId: event.triggeredStackObjectId } : {}),
          ...(typeof event.stackObjectId === 'string' ? { eventStackObjectId: event.stackObjectId } : {}),
          ...(Number.isSafeInteger(event.p65dCounterTotal) ? { eventCounterCount: event.p65dCounterTotal } : {}),
          ...(event.manaPaid && typeof event.manaPaid === 'object' ? { eventManaPaid: { ...event.manaPaid } } : {}),
          ...(qualifyingDiceResults && qualifyingDiceResults.length > 0
            ? { eventDieResult: qualifyingDiceResults[Math.min(copyIndex, qualifyingDiceResults.length - 1)] } : {}),
          ...(event.type === 'permanent-entered' || event.type === 'creature-attacks'
            ? { triggerEventType: event.type, triggerEventCardId: event.cardId } : {}),
          ...(event.type === 'spell-cast' && (event.cardSnapshot || typeof event.typeLine === 'string')
            ? { triggerEventCardSnapshot: event.cardSnapshot ? structuredClone(event.cardSnapshot) : { id: event.cardId, name: event.cardName, type_line: event.typeLine } } : {}),
          ...(typeof event.color === 'string' && event.color.length > 0
            ? { eventManaColor: event.color }
            : Array.isArray(event.manaColors) && typeof event.manaColors[0] === 'string'
              ? { eventManaColor: event.manaColors[0] }
              : {}),
          label: stateTriggerLabel(definition) ?? (typeof definition.label === 'string' ? definition.label : 'Triggered ability'),
          // RV45S: each additional trigger chooses its own targets (603.2d, 603.3d).
          instructions: copyIndex === 0 ? instructions : structuredClone(instructions),
          ...(Array.isArray(definition.modes) ? (() => {
            const pickedModes = modesChosenAtRandom(definition.modes, definition.modesAtRandom,
              (condition) => evaluateSourceCondition(condition, seats, turnState, controllerSeatId, definition.sourceCardId))
            return {
              ...(definition.modesAtRandom && pickedModes.length < definition.modes.length ? { modeChosenAtRandom: true } : {}),
              triggerModes: pickedModes
                .filter((mode) => {
                  if (definition.event.modalSpell === true && Number.isSafeInteger(event.chosenModeCount)) {
                    const count = mode.label === 'Choose no mode' ? 0 : mode.label.split(' + ').length
                    return count <= event.chosenModeCount
                  }
                  return true
                })
                .map((mode) => ({
                  label: mode.label,
                  // EK1: "choose one that hasn't been chosen [this turn]".
                  ...(['turn', 'game'].includes(definition.modesNotChosen)
                    ? { notChosen: { scope: definition.modesNotChosen, key: String(definition.label ?? 'modes').slice(0, 300) } } : {}),
                  ...(mode.targetKind ? { targetKind: mode.targetKind } : {}),
                  // A11K: a combination offered only while its condition holds (a conditional "choose both").
                  ...(mode.condition ? { condition: mode.condition } : {}),
                  ...(Number.isSafeInteger(mode.maxModesFromEventX) ? { maxModesFromEventX: mode.maxModesFromEventX } : {}),
                  instructions: mode.instructions.map((instruction) => resolveInstructionTemplate(instruction, controllerSeatId,
                    // V9A: a mode's declared stack target stays a placeholder until it is chosen (as for a non-modal trigger, TQ3).
                    ['stackObject', 'spellOrPermanent'].includes(mode.targetKind) ? 'targetStackObject' : event.stackObjectId, instructionEvent, mode.targetKind ? 'targetCard' : undefined, undefined,
                    definition.sourceCardId)),
                })),
            }
          })() : {}),
          apnapIndex: orderIndex.get(controllerSeatId),
          ...(event.type === 'permanent-entered' ? { causedByPermanentEntering: true } : {}),
          ...(event.type === 'sticker-placed' && typeof event.stickerKind === 'string'
            ? { eventStickerKind: event.stickerKind, eventStickerCardId: event.cardId } : {}),
        }
        pending.push(queuedTrigger)
        if (currentBatchKey !== null) batchQueued.push({ key: currentBatchKey, queuedTrigger, definition, instructionEvent })
      }
    }
  }

  // Stage 5: batch bindings post-pass, evoke cleanup, APNAP stack placement, and target choice kickoff.
  // L6A: a "one or more" trigger knows its whole batch: `eventBatchCards` (the creatures or permanents that entered, or dealt the damage)
  // and `eventBatchPlayers` (the players dealt damage), read by the program's `bindings` once every event of the batch has been seen.
  for (const { key, queuedTrigger, definition, instructionEvent } of batchQueued) {
    const members = batchEventsByKey.get(key) ?? []
    const unique = (values) => [...new Set(values)]
    const batchCardIds = unique(members.map((member) => member.cardId ?? member.sourceCardId).filter((id) => typeof id === 'string'))
    const batch = { ...instructionEvent, batchCardIds,
      objectExits: { ...instructionEvent.objectExits, ...objectExits(seats, batchCardIds) },
      batchSeatIds: unique(members.map((member) => member.targetSeatId ?? member.seatId).filter((id) => Number.isSafeInteger(id))),
      // The damage the whole batch dealt ("that damage": Broodcaller Scourge in the 27,000 step, O19's tramplers).
      batchDamage: members.reduce((total, member) => total + (member.type === 'damage-dealt' && Number.isSafeInteger(member.amount) && member.amount > 0 ? member.amount : 0), 0) }
    if (queuedTrigger.instructions.length !== definition.effect.length) continue
    queuedTrigger.instructions.forEach((instruction, index) => {
      const template = definition.effect[index]
      if (instruction?.type === 'effectProgram' && template?.bindings && instruction.bindings) {
        instruction.bindings = resolveEventBindings(template.bindings, batch)
      }
    })
  }

  const evokedCardIds = new Set(pending
    .filter((ability) => ability.instructions.some((instruction) => instruction.type === 'effectProgram'
      && instruction.program?.some((step) => step.op === 'sacrifice')))
    .map((ability) => ability.sourceCardId))
  for (const event of events) {
    if (event.type !== 'permanent-entered' || !evokedCardIds.has(event.cardId)) continue
    const entered = findBattlefieldCard(seats, event.cardId)
    if (entered?.card.evokePaid === true) delete entered.card.evokePaid
  }

  pending.sort((first, second) => first.apnapIndex - second.apnapIndex)
  const stack = getRuntimeArray(turnState, 'stack')
  const queuedAbilityEvents = []
  const etbTriggerEvents = []
  for (const ability of pending) {
    const pushedId = randomUUID()
    const pushed = {
      id: pushedId,
      kind: ability.kind,
      controllerSeatId: ability.controllerSeatId,
      sourceCardId: ability.sourceCardId,
      ...(TRIGGER_TARGET_KINDS.has(ability.targetKind)
        ? { targetKind: ability.targetKind }
        : {}),
      ...(ability.targetNoncreature === true ? { targetNoncreature: true } : {}),
      ...(ability.multipleTargets === true ? { multipleTargets: true } : {}),
      ...(Number.isSafeInteger(ability.maxTargets) ? { maxTargets: ability.maxTargets } : {}),
      ...(Number.isSafeInteger(ability.eventXValue) ? { eventXValue: ability.eventXValue } : {}),
      ...(Array.isArray(ability.convokeTappedCardIds) ? { convokeTappedCardIds: [...ability.convokeTappedCardIds] } : {}),
      ...(Array.isArray(ability.convokeTappedSnapshots) ? { convokeTappedSnapshots: structuredClone(ability.convokeTappedSnapshots) } : {}),
      ...(Number.isSafeInteger(ability.emergeSacrificedToughness) ? { emergeSacrificedToughness: ability.emergeSacrificedToughness } : {}),
      ...(typeof ability.grantingAuraCardId === 'string' ? { grantingAuraCardId: ability.grantingAuraCardId } : {}),
      ...(Array.isArray(ability.eventAttachedCardIds) ? { eventAttachedCardIds: [...ability.eventAttachedCardIds] } : {}),
      ...(typeof ability.eventManaColor === 'string' ? { eventManaColor: ability.eventManaColor } : {}),
      ...(ability.eventManaPaid && typeof ability.eventManaPaid === 'object' ? { eventManaPaid: { ...ability.eventManaPaid } } : {}),
      ...(Number.isSafeInteger(ability.eventDieResult) ? { eventDieResult: ability.eventDieResult } : {}),
      ...(typeof ability.eventTriggeredStackObjectId === 'string' ? { eventTriggeredStackObjectId: ability.eventTriggeredStackObjectId } : {}),
      ...(typeof ability.eventStackObjectId === 'string' ? { eventStackObjectId: ability.eventStackObjectId } : {}),
      ...(Number.isSafeInteger(ability.eventCounterCount) ? { eventCounterCount: ability.eventCounterCount } : {}),
      ...(typeof ability.eventStickerKind === 'string' ? { eventStickerKind: ability.eventStickerKind } : {}),
      ...(typeof ability.eventStickerCardId === 'string' ? { eventStickerCardId: ability.eventStickerCardId } : {}),
      ...(ability.triggerEventCardSnapshot ? { triggerEventCardSnapshot: structuredClone(ability.triggerEventCardSnapshot) } : {}),
      ...(ability.cardSnapshot ? { cardSnapshot: structuredClone(ability.cardSnapshot) } : {}),
      ...(Array.isArray(ability.eventLostPermanents) ? { eventLostPermanents: ability.eventLostPermanents } : {}),
      ...graveyardObjectField(seats, ability),
      label: ability.label,
      targets: [],
      // A13: the event's X in its target filters ("with mana value X", the X of a cycling cost), read as the targets are chosen.
      instructions: targetsWithEventX(ability.instructions, ability.eventXValue),
      ...(ability.triggerModes ? { triggerModes: ability.triggerModes } : {}),
    }
    stack.push(pushed)
    // P6.3D: emit triggered-ability-queued for Aboleth Spawn (opponent creature ETB trigger) & Firebender Ascension (own creature attack trigger).
    if ((ability.triggerEventType === 'permanent-entered' || ability.triggerEventType === 'creature-attacks')
      && typeof ability.sourceCardId === 'string' && ability.sourceCardId === ability.triggerEventCardId
      && !events.some((ev) => ev?.type === 'triggered-ability-queued')) {
      const srcPerm = findBattlefieldCard(seats, ability.sourceCardId)
      if (srcPerm) {
        const srcChars = deriveCardCharacteristics(srcPerm.card, turnState.continuousEffects ?? [], seats, turnState)
        if (isCreature(srcPerm.card, srcChars)) {
          queuedAbilityEvents.push({
            type: 'triggered-ability-queued',
            cause: ability.triggerEventType === 'permanent-entered' ? 'creatureEnters' : 'creatureAttacks',
            cardId: ability.sourceCardId,
            seatId: ability.controllerSeatId,
            triggeredStackObjectId: pushedId,
          })
        }
      }
    }
    if (ability.modeChosenAtRandom === true && !events.some((ev) => ev?.type === 'mode-chosen-at-random')) {
      queuedAbilityEvents.push({
        type: 'mode-chosen-at-random',
        seatId: ability.controllerSeatId,
        cardId: ability.sourceCardId,
      })
    }
    if (ability.causedByPermanentEntering === true) {
      etbTriggerEvents.push({
        type: 'etb-trigger-queued',
        stackObjectId: pushed.id,
        seatId: pushed.controllerSeatId,
        sourceCardId: pushed.sourceCardId,
      })
    }
  }
  const targetEvents = [...etbTriggerEvents]
  startNextTriggeredTargetChoice(seats, turnState, targetEvents)
  if (queuedAbilityEvents.length > 0) targetEvents.push(...queuedAbilityEvents)
  const targetTriggerCount = targetEvents.length > 0
    ? queueTriggeredAbilities(seats, turnState, targetEvents, definitions) : 0
  for (const event of events) {
    if (event.type !== 'permanent-entered') continue
    const entered = findBattlefieldCard(seats, event.cardId)?.card
    if (entered) delete entered.giftPromisedForEntry
  }
  settleLinkedExile(seats, turnState)
  // P6.3F (Land Equilibrium #59): start sacrifice-a-land procedure when an opponent's land entry triggered Land Equilibrium.
  for (const event of events) {
    if (event.type !== 'land-equilibrium-sacrifice' || !Number.isSafeInteger(event.seatId)) continue
    if (!turnState.pendingKeywordChoice) {
      startProcedure(seats, turnState, {
        kind: 'landEquilibrium',
        controllerSeatId: event.seatId,
        label: 'Land Equilibrium: sacrifice a land',
        program: [
          {
            do: 'chooseObjects',
            chooser: { seat: event.seatId },
            from: { types: ['Land'], controller: { seat: event.seatId }, canBeSacrificed: true },
            min: 1,
            max: 1,
            bind: 'eqSac',
            prompt: 'Land Equilibrium: choose a land you control to sacrifice.',
          },
          { op: 'sacrifice', objects: { binding: 'eqSac' } },
        ],
      }, targetEvents)
    }
  }
  return pending.length + targetTriggerCount
}
