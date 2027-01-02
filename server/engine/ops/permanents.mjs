import { applyRegenerationControl, drainRegenerationEvents } from '../regeneration-and-cost-rules.mjs'
// Tapping, untapping, destroying, and moving permanents; designations and
// Room doors.

import { noteTemporaryControl } from '../../rules-state/control-effects.mjs'
import { removePermanentFromCombat } from '../combat-restrictions.mjs'
import { randomUUID } from 'node:crypto'
import { deriveCardCharacteristics, findBattlefieldCard, hasKeyword, isCreature } from '../../rules-characteristics.mjs'
import { destroyCreatureForRules, destroyForRules } from '../../rules-state/rules-destruction.mjs'
import { getCounterAmount } from '../../rules-state/rules-counters.mjs'
import { getCardRuleDefinition, cardHasRule } from '../../card-rules.mjs'
import { opponentsProhibitDiscardOrSacrifice } from '../domains/planeswalkers-and-loyalty.mjs'
import { opponentsProhibitSacrificeOnly } from '../domains/choices-and-players.mjs'
import { phaseOutPermanent } from '../../rules-state/rules-phasing.mjs'
import { returnAurasFromPermanentForRules } from '../../rules-permanents.mjs'
import { movePermanentForRules } from '../../rules-state/rules-zone-moves.mjs'
import {
  canSacrificePermanentForRules,
  dyingCreatureReplacementInfo,
  findUmbraArmorAura,
  getRuntimeArray,
  holdCharacteristics,
  restoreControlLinkedPermanents,
  sacrificePermanentForRules,
  turnIllusionaryMaskFaceUp,
  untapPermanentForRules,
} from '../../rules-state.mjs'
import {
  collectDyingCreatureReplacements,
  dyingCreatureReplacementChoice,
} from '../../rules-state/replacements.mjs'
import {
  collectGraveyardEntryCandidates,
  graveyardMoveReplacementChoice,
  holdChosenGraveyardReplacements,
} from '../../rules-state/graveyard-moves.mjs'
import { holdDiesReplacements } from '../zone-replacements.mjs'
import { runResumableLifeBatch } from '../resumable-events.mjs'
import { BINDING_NAME, OBJECT_SET, PLAYER_REF, liveSourceEntry, resolveObjects, resolvePlayer } from '../refs.mjs'
import { boolean, integer, literal, optional, string } from '../schema.mjs'
import { QUANTITY, evaluateQuantity } from '../quantities.mjs'
import { recordPlayerBend } from '../domains/mana-rules.mjs'
import { defineOp } from './define.mjs'


// Only an untapped permanent can become tapped; tapping a permanent that is
// already turned (tapped or otherwise rotated) does nothing.
export const tap = defineOp({
  op: 'tap',
  fields: {
    objects: OBJECT_SET,
    // Legacy compatibility: one executor emitted `cardName` and no owner.
    eventStyle: optional(literal('cardName')),
    // Binds the permanents tapped this way ([{ cardId, seatId }]).
    bind: optional(BINDING_NAME),
  },
  execute(ctx, step) {
    const tapped = []
    const boundEntries = typeof step.objects?.binding === 'string'
      ? [ctx.bindings?.[step.objects.binding] ?? []].flat()
      : null
    for (const { card, seat } of resolveObjects(ctx, step.objects)) {
      if ((card.rotation ?? 0) !== 0) continue
      tapped.push({ cardId: card.id, seatId: seat.id })
      turnIllusionaryMaskFaceUp(card, seat.id, ctx.events)
      card.rotation = 90
      ctx.events.push(step.eventStyle === 'cardName'
        ? { type: 'permanent-became-tapped', cardId: card.id, seatId: seat.id,
          cardName: card.name, typeLine: card.type_line }
        : {
          type: 'permanent-became-tapped',
          cardId: card.id,
          seatId: seat.id,
          ownerSeatId: Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : seat.id,
          name: card.name,
          typeLine: card.type_line,
        })
      // A14: who tapped it ("whenever you tap an untapped creature an opponent controls"): the controller of this effect,
      // unless the permanent's own controller chose and tapped it (e.g. Tangle Wire, CR 603.2). Non-enumerable for snapshot parity.
      const boundForCard = boundEntries?.find((b) => (b?.cardId ?? b?.value) === card.id)
      const tapperSeatId = Number.isSafeInteger(boundForCard?.chooserSeatId) && boundForCard.chooserSeatId === seat.id
        ? seat.id
        : ctx.stackObject?.controllerSeatId
      if (Number.isSafeInteger(tapperSeatId)) {
        Object.defineProperty(ctx.events.at(-1), 'tapperSeatId', { value: tapperSeatId, enumerable: false, writable: true, configurable: true })
      }
    }
    if (step.bind) ctx.bindings[step.bind] = tapped
    return undefined
  },
  describe: () => 'tap',
})

// Untapping also ends "for as long as this remains tapped" control effects
// linked to the permanent.
export const untap = defineOp({
  op: 'untap',
  // Untapping a tapped permanent is always reported (UT1; abilities can
  // trigger on it). `event` is kept for stored programs and no longer needed.
  fields: { objects: OBJECT_SET, event: optional(boolean()) },
  execute(ctx, step) {
    for (const { card, seat } of resolveObjects(ctx, step.objects)) {
      const chars = deriveCardCharacteristics(card, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
      if (chars.cantBecomeUntapped === true) continue
      untapPermanentForRules(card, seat.id, ctx.events)
      restoreControlLinkedPermanents(ctx.seats, card.id, false, ctx)
    }
    return undefined
  },
  describe: () => 'untap',
})

// A permanent bound twice (two players chose the same one) leaves the battlefield once.
const eachOnce = (entries) => entries.filter((entry, index) => entries.findIndex((other) => other.card.id === entry.card.id) === index)

// Destroy permanents through the canonical destruction path. With
// `creaturesOnly`, noncreature permanents are left alone.
export const destroy = defineOp({
  op: 'destroy',
  decides: true,
  fields: {
    objects: OBJECT_SET,
    cantBeRegenerated: optional(boolean()),
    creaturesOnly: optional(boolean()),
    // RD1: bind the permanents this step destroyed ("for each creature destroyed
    // this way"): those that left the battlefield, not the regenerated or
    // indestructible ones.
    bind: optional(BINDING_NAME),
    // RV44: bind only those that went to a graveyard ("if that creature dies this way", 700.4), not exiled by a replacement.
    diedOnly: optional(literal(true)),
  },
  execute(ctx, step, resume = {}) {
    if (resume.state?.__replLife) {
      const lifeRun = runResumableLifeBatch(ctx, [], resume, { outerState: { destroyed: resume.state.destroyed ?? [] } })
      if (lifeRun.decision) return { decision: lifeRun.decision, state: lifeRun.state }
      if (step.bind) ctx.bindings[step.bind] = resume.state.destroyed ?? []
      return undefined
    }
    const chosenByCardId = resume.state?.chosenByCardId ? { ...resume.state.chosenByCardId } : {}
    if (resume.state?.askingCardId && Array.isArray(resume.answer?.cardIds) && resume.answer.cardIds.length > 0) {
      chosenByCardId[resume.state.askingCardId] = resume.answer.cardIds[0]
    }
    const targets = Array.isArray(resume.state?.targetIds)
      ? resume.state.targetIds.map((id) => findBattlefieldCard(ctx.seats, id)).filter(Boolean)
      : eachOnce(resolveObjects(ctx, step.objects))
    // CR 616.1: probe non-commuting dies / graveyard-entry replacements before destroying.
    for (const target of targets) {
      if (chosenByCardId[target.card.id] !== undefined) continue
      const ch = deriveCardCharacteristics(target.card, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
      const isCreat = isCreature(target.card, ch)
      if (step.creaturesOnly === true && !isCreat) continue
      if (hasKeyword(ch, 'Indestructible')) continue
      if (findUmbraArmorAura(ctx.seats, ctx.turnState, target.card.id)) continue
      if (getCounterAmount(target.card, 'shield') > 0) continue
      if (step.cantBeRegenerated !== true && !hasKeyword(ch, "Can't be regenerated")
        && ((Number.isSafeInteger(target.card.regenerationShields) && target.card.regenerationShields > 0)
          || target.card.regenerationShield === true)) continue
      const pending = isCreat
        ? dyingCreatureReplacementChoice(ctx.seats, ctx.turnState, target.card, target.seat)
        : graveyardMoveReplacementChoice(ctx.seats, ctx.turnState, target.card, 'battlefield', { seat: target.seat })
      if (pending) {
        return {
          decision: {
            type: 'orderObjects',
            chooserSeatId: pending.chooserSeatId,
            prompt: 'Choose the order to apply these replacement effects.',
            options: pending.options,
          },
          state: {
            targetIds: targets.map((t) => t.card.id),
            askingCardId: target.card.id,
            chosenByCardId,
          },
        }
      }
    }
    const chosenMap = new Map()
    for (const target of targets) {
      const chosenId = chosenByCardId[target.card.id]
      if (chosenId === undefined) continue
      const ch = deriveCardCharacteristics(target.card, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
      const candidates = isCreature(target.card, ch)
        ? collectDyingCreatureReplacements(ctx.seats, ctx.turnState, target.card, target.seat)
        : collectGraveyardEntryCandidates(ctx.seats, ctx.turnState, target.card, 'battlefield')
      if (candidates.length === 0) continue
      chosenMap.set(target.card.id, candidates.find((c) => c.id === chosenId) ?? candidates[0])
    }
    const options = {
      cantBeRegenerated: step.cantBeRegenerated === true,
      destroyerSeatId: ctx.stackObject?.controllerSeatId,
      bySpellOrAbility: true,
    }
    const destroyed = []
    const darknessCrystalLifeItems = []
    const releaseChosen = holdChosenGraveyardReplacements(ctx.turnState, chosenMap, ctx.seats)
    const release = holdDiesReplacements(ctx.turnState, targets,
      (card, seat) => dyingCreatureReplacementInfo(ctx.seats, ctx.turnState, card, seat))
    const releaseCharacteristics = holdCharacteristics(ctx.seats, ctx.turnState, targets.map(({ card }) => card))
    try {
      for (const target of targets) {
        // As it last existed on the battlefield (608.2h): a destroyed token
        // ceases to exist, and "you controlled" is its controller then.
        const snapshot = step.bind ? structuredClone(target.card) : null
        const ch = deriveCardCharacteristics(target.card, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
        const isCreat = isCreature(target.card, ch)
        const crystalSeatId = isCreat && target.card.isToken !== true
          ? dyingCreatureReplacementInfo(ctx.seats, ctx.turnState, target.card, target.seat)?.replacedBy?.darknessCrystalSeatId
          : undefined
        const eventsBefore = ctx.events.length
        const error = step.creaturesOnly === true
          ? destroyCreatureForRules(ctx.seats, ctx.turnState, target, options, ctx.events)
          : destroyForRules(ctx.seats, ctx.turnState, target, { ...options, controllerSeatId: ctx.stackObject.controllerSeatId }, ctx.events)
        if (error) return step.error ?? error
        const left = !findBattlefieldCard(ctx.seats, target.card.id)
        if (left && Number.isSafeInteger(crystalSeatId)
          && ctx.events.slice(eventsBefore).some((event) => event.type === 'creature-exiled' && event.cardId === target.card.id)) {
          darknessCrystalLifeItems.push({ seatId: crystalSeatId, delta: 2 })
        }
        if (step.bind && left
          && (step.diedOnly !== true || ctx.events.slice(eventsBefore).some((event) => event.type === 'creature-died' && event.cardId === target.card.id)
            // B25: a noncreature permanent "put into a graveyard this way" (a token too, 111.7, unless it was moved elsewhere instead).
            || ctx.seats.some((seat) => (seat.graveyardCards ?? []).some((card) => card.id === target.card.id))
            || target.card.isToken === true && !ctx.seats.some((seat) => [...(seat.exileCards ?? []), ...(seat.handCards ?? []), ...(seat.mainDeck ?? [])]
              .some((card) => card.id === target.card.id)) && ctx.events.slice(eventsBefore).some((event) => event.cardId === target.card.id && /destroy/.test(String(event.type))))) {
          destroyed.push({ cardId: target.card.id, seatId: target.seat.id, lastKnown: snapshot })
        }
      }
    } finally {
      releaseChosen()
      release()
      releaseCharacteristics()
    }
    // A16: the regeneration shields this destruction used ("when it regenerates this way").
    applyRegenerationControl(ctx.seats, ctx.turnState)
    drainRegenerationEvents(ctx.turnState, ctx.events)
    if (darknessCrystalLifeItems.length > 0) {
      const lifeRun = runResumableLifeBatch(ctx, darknessCrystalLifeItems, {}, { outerState: { destroyed } })
      if (lifeRun.decision) return { decision: lifeRun.decision, state: lifeRun.state }
    }
    if (step.bind) ctx.bindings[step.bind] = destroyed
    return undefined
  },
  describe: () => 'destroy',
})

// Move permanents from the battlefield to their owner's hand, library, or
// exile through the canonical zone-move path.
export const move = defineOp({
  op: 'move',
  fields: {
    objects: OBJECT_SET,
    to: literal('hand', 'library', 'exile'),
    // Report the move as a creature (creature-returned / creature-exiled).
    creature: optional(boolean()),
    // Exile until the next end step (returns then).
    untilNextEndStep: optional(boolean()),
    // FL2: how it returns at the next end step: tapped, with +1/+1 counters.
    returnTapped: optional(boolean()),
    // It returns under the control of the ability's controller, not its owner's.
    returnUnderYourControl: optional(boolean()),
    returnPlusOneCounters: optional(integer({ min: 1, max: 20 })),
    // LR5: 'secondFromTop': just beneath the top card ("second from the top").
    libraryPosition: optional(literal('top', 'bottom', 'secondFromTop', 'thirdFromTop', 'fourthFromTop')),
    // V5Y: "just beneath the top X cards of that library" (X a quantity, fixed as the step runs).
    libraryDepth: optional(QUANTITY),
    topOffsetDice: optional(literal(10)),
    shuffleAfter: optional(boolean()),
    exiledWithCardId: optional(string({ maxLength: 64 })),
    airbend: optional(boolean()),
    mystifyingMazeReturn: optional(boolean()),
    // A return to hand reports `destination: 'hand'` on its event.
    reportDestination: optional(boolean()),
    // ZP3: bind the permanents this step moved ("if it was a Soldier", "if a
    // permanent was returned this way"), each as it last existed on the
    // battlefield (608.2h), as `destroy` does.
    bind: optional(BINDING_NAME),
  },
  execute(ctx, step) {
    const moved = []
    const kind = step.to === 'hand'
      ? step.creature ? 'returnCreature' : 'returnPermanent'
      : step.to === 'library'
        ? 'putPermanentOnLibrary'
        : step.untilNextEndStep ? 'exileCreatureUntilNextEndStep'
          : step.creature ? 'exileCreature' : 'exilePermanent'
    for (const target of eachOnce(resolveObjects(ctx, step.objects))) {
      const characteristics = deriveCardCharacteristics(
        target.card, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState,
      )
      const snapshot = step.bind ? structuredClone(target.card) : null
      const options = step.libraryDepth === undefined ? step
        : { ...step, libraryDepth: Math.max(0, Math.min(1000, Number(evaluateQuantity(ctx, step.libraryDepth)) || 0)) }
      const error = movePermanentForRules(ctx.seats, ctx.turnState, ctx.stackObject, target, characteristics,
        kind, options, ctx.events)
      if (error) return step.error ?? error
      if (step.bind && !findBattlefieldCard(ctx.seats, target.card.id)) {
        moved.push({ cardId: target.card.id, seatId: target.seat.id, lastKnown: snapshot })
      }
    }
    if (step.airbend === true && ctx.stackObject?.controllerSeatId !== undefined) {
      recordPlayerBend(ctx.turnState, ctx.stackObject.controllerSeatId, 'airbend', ctx.events, ctx.seats)
    }
    if (step.bind) ctx.bindings[step.bind] = moved
    return undefined
  },
  describe: (step) => `move to ${step.to}`,
})

// Sacrifice permanents through the canonical sacrifice path.
export const sacrifice = defineOp({
  op: 'sacrifice',
  decides: true,
  fields: {
    objects: OBJECT_SET,
    // Mark the sacrifice as a land's "sacrifice it: search" cost, so the
    // land's search trigger (filterLandSearchTriggerSacrifice) fires.
    landSearchTrigger: optional(boolean()),
    // CR4: bind the permanents this step sacrificed, as they last existed on
    // the battlefield (a sacrificed token ceases to exist), with their
    // controller then: "sacrifice a creature. If you can't, ...".
    bind: optional(BINDING_NAME),
    // RV43: only permanents the ability's controller controls ("sacrifice it at the beginning of the next end step"; 701.21a: a
    // player can't sacrifice a permanent they don't control). `objects: { source: true }` ("sacrifice this") always means that.
    // `anyController`: "its controller sacrifices it" in a delayed trigger, which otherwise means yours (delayed.mjs).
    ownOnly: optional(literal(true)),
    anyController: optional(literal(true)),
  },
  execute(ctx, step, resume = {}) {
    const sacrificedEntries = []
    const ownOnly = step.ownOnly === true || step.objects?.source === true && ctx.stackObject?.kind === 'triggeredAbility'
    const chosenByCardId = resume.state?.chosenByCardId ? { ...resume.state.chosenByCardId } : {}
    if (resume.state?.askingCardId && Array.isArray(resume.answer?.cardIds) && resume.answer.cardIds.length > 0) {
      chosenByCardId[resume.state.askingCardId] = resume.answer.cardIds[0]
    }
    const leaving = Array.isArray(resume.state?.targetIds)
      ? resume.state.targetIds.map((id) => findBattlefieldCard(ctx.seats, id)).filter(Boolean)
      : eachOnce(resolveObjects(ctx, step.objects))
    const canSacrificeEntry = ({ card, seat }) => {
      if (ownOnly && seat.id !== ctx.stackObject.controllerSeatId) return false
      if (opponentsProhibitDiscardOrSacrifice(ctx.seats, ctx.turnState, seat.id, ctx.stackObject.controllerSeatId, getCardRuleDefinition)) return false
      if (opponentsProhibitSacrificeOnly(ctx.seats, ctx.turnState, seat.id, ctx.stackObject.controllerSeatId, cardHasRule)) return false
      if (ctx.stackObject?.kind === 'triggeredAbility'
        && seat.id === ctx.stackObject.controllerSeatId
        && card.isToken === true
        && /\bCreature\b/i.test(deriveCardCharacteristics(card, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState).typeLine)
        && (seat.battlefieldCards ?? []).some((p) =>
          cardHasRule(p, 'triggeredAbilitiesCantSacrificeOrExileCreatureTokens', ctx.seats, ctx.turnState) === true)) {
        return false
      }
      return canSacrificePermanentForRules(ctx.seats, card.id, ctx.turnState)
    }
    // CR 616.1: probe non-commuting dies / graveyard-entry replacements before sacrificing.
    for (const entry of leaving) {
      if (chosenByCardId[entry.card.id] !== undefined) continue
      if (!canSacrificeEntry(entry)) continue
      const ch = deriveCardCharacteristics(entry.card, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
      const pending = isCreature(entry.card, ch)
        ? dyingCreatureReplacementChoice(ctx.seats, ctx.turnState, entry.card, entry.seat)
        : graveyardMoveReplacementChoice(ctx.seats, ctx.turnState, entry.card, 'battlefield', { seat: entry.seat })
      if (pending) {
        return {
          decision: {
            type: 'orderObjects',
            chooserSeatId: pending.chooserSeatId,
            prompt: 'Choose the order to apply these replacement effects.',
            options: pending.options,
          },
          state: {
            targetIds: leaving.map((item) => item.card.id),
            askingCardId: entry.card.id,
            chosenByCardId,
          },
        }
      }
    }
    const chosenMap = new Map()
    for (const entry of leaving) {
      const chosenId = chosenByCardId[entry.card.id]
      if (chosenId === undefined) continue
      const ch = deriveCardCharacteristics(entry.card, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
      const candidates = isCreature(entry.card, ch)
        ? collectDyingCreatureReplacements(ctx.seats, ctx.turnState, entry.card, entry.seat)
        : collectGraveyardEntryCandidates(ctx.seats, ctx.turnState, entry.card, 'battlefield')
      if (candidates.length === 0) continue
      chosenMap.set(entry.card.id, candidates.find((c) => c.id === chosenId) ?? candidates[0])
    }
    const releaseChosen = holdChosenGraveyardReplacements(ctx.turnState, chosenMap, ctx.seats)
    const releaseCharacteristics = holdCharacteristics(ctx.seats, ctx.turnState, leaving.map(({ card }) => card))
    try {
      for (const { card, seat } of leaving) {
        if (ownOnly && seat.id !== ctx.stackObject.controllerSeatId) continue
        if (opponentsProhibitDiscardOrSacrifice(ctx.seats, ctx.turnState, seat.id, ctx.stackObject.controllerSeatId, getCardRuleDefinition)) continue
        if (opponentsProhibitSacrificeOnly(ctx.seats, ctx.turnState, seat.id, ctx.stackObject.controllerSeatId, cardHasRule)) continue
        // P6.3C: The Master, Multiplied — triggered abilities you control can't cause you to sacrifice creature tokens you control.
        if (ctx.stackObject?.kind === 'triggeredAbility'
          && seat.id === ctx.stackObject.controllerSeatId
          && card.isToken === true
          && /\bCreature\b/i.test(deriveCardCharacteristics(card, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState).typeLine)
          && (seat.battlefieldCards ?? []).some((p) =>
            cardHasRule(p, 'triggeredAbilitiesCantSacrificeOrExileCreatureTokens', ctx.seats, ctx.turnState) === true)) {
          continue
        }
        if (step.landSearchTrigger) card.landSearchTriggerSacrifice = true
        const snapshot = step.bind ? structuredClone(card) : null
        const sacrificed = sacrificePermanentForRules(ctx.seats, ctx.turnState, card.id)
        if (sacrificed && step.landSearchTrigger) {
          sacrificed.event.landSearchTriggerSacrifice = true
          sacrificed.event.landRulesDefinition = card.landRulesDefinition
        }
        if (sacrificed) ctx.events.push(sacrificed.event)
        if (sacrificed && step.bind) sacrificedEntries.push({ cardId: card.id, seatId: seat.id, lastKnown: snapshot })
      }
    } finally {
      releaseChosen()
      releaseCharacteristics()
    }
    if (step.bind) ctx.bindings[step.bind] = sacrificedEntries
    return undefined
  },
  describe: () => 'sacrifice',
})

// CO3: suspect (rule 701.60): the permanent becomes suspected. A suspected
// permanent has menace and "This creature can't block" for as long as it's
// suspected (701.60c): one continuous effect granting both, marked
// `designation: 'suspected'`, with its own timestamp (layer 6), which ends when
// the permanent leaves the battlefield (its effects go with it). A permanent
// already suspected stays suspected once (701.60d). `end`: "it's no longer
// suspected" removes that effect.
export const SUSPECTED_DESIGNATION = 'suspected'
export function isSuspected(turnState, cardId) {
  return (turnState?.continuousEffects ?? []).some((effect) => effect.designation === SUSPECTED_DESIGNATION
    && effect.targetCardId === cardId)
}
export const suspect = defineOp({
  op: 'suspect',
  fields: {
    objects: OBJECT_SET,
    end: optional(literal(true)),
  },
  execute(ctx, step) {
    for (const { card } of resolveObjects(ctx, step.objects)) {
      if (step.end === true) {
        ctx.turnState.continuousEffects = (ctx.turnState.continuousEffects ?? []).filter((effect) =>
          !(effect.designation === SUSPECTED_DESIGNATION && effect.targetCardId === card.id))
        continue
      }
      if (isSuspected(ctx.turnState, card.id)) continue
      const targetChars = deriveCardCharacteristics(card, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
      if (targetChars?.cantBecomeSuspected === true) continue
      getRuntimeArray(ctx.turnState, 'continuousEffects').push({
        targetCardId: card.id,
        ...(typeof ctx.stackObject.sourceCardId === 'string' ? { sourceCardId: ctx.stackObject.sourceCardId } : {}),
        duration: 'permanent',
        layer: 'ability',
        operation: { type: 'addKeywords', keywords: ['Menace', "Can't block"] },
        designation: SUSPECTED_DESIGNATION,
        id: randomUUID(),
        timestamp: ctx.turnState.nextEffectTimestamp ?? 1,
      })
      ctx.turnState.nextEffectTimestamp = (ctx.turnState.nextEffectTimestamp ?? 1) + 1
    }
    return undefined
  },
  describe: (step) => step.end ? 'is no longer suspected' : 'suspect',
})


// Phase out each permanent with everything attached to it (rule 702.26).
// The group phases back in during its controller's next untap step, or only
// while/when a given source is untapped or leaves.
export const phaseOut = defineOp({
  op: 'phaseOut',
  fields: {
    objects: OBJECT_SET,
    phaseInWhenSourceUntapped: optional(string({ maxLength: 64 })),
    phaseInWhenSourceLeaves: optional(string({ maxLength: 64 })),
    tapOnPhaseIn: optional(literal(true)),
    // P6.2A: "Until the end of your next turn, they can't phase in" (Teferi, Timeless Voyager).
    cantPhaseInUntilEndOfYourNextTurn: optional(literal(true)),
    // B3: bind the permanents that phased out (directly; not what phased out with them), for "each creature that phased out this way".
    bind: optional(BINDING_NAME),
  },
  execute(ctx, step) {
    if (step.bind) ctx.bindings[step.bind] = []
    // The phase-in sources: card ids, or 'source'.
    const sourceId = (value) => value === 'source' ? ctx.stackObject.sourceCardId : value
    const leaveSourceId = sourceId(step.phaseInWhenSourceLeaves)
    // CR 610.4: if the source already left the battlefield before the effect
    // resolves ("until this leaves the battlefield"), the permanent never phases out.
    if (typeof leaveSourceId === 'string' && !findBattlefieldCard(ctx.seats, leaveSourceId)) return undefined
    const phaseInLock = step.cantPhaseInUntilEndOfYourNextTurn === true
      ? {
        controllerSeatId: ctx.stackObject.controllerSeatId,
        createdTurnNumber: ctx.turnState.turnNumber,
        completedTurnsAtCreation: ctx.turnState.completedTurnsBySeatId?.[ctx.stackObject.controllerSeatId] ?? 0,
      }
      : null
    for (const { card } of resolveObjects(ctx, step.objects)) {
      const phased = phaseOutPermanent(ctx.seats, card.id, sourceId(step.phaseInWhenSourceUntapped), ctx.stackObject.controllerSeatId,
        leaveSourceId, step.tapOnPhaseIn === true, phaseInLock)
      ctx.events.push(...phased)
      const direct = phased.find((event) => event.cardId === card.id)
      if (step.bind && direct) ctx.bindings[step.bind].push({ cardId: card.id, seatId: direct.seatId, lastKnown: structuredClone(card) })
    }
    return undefined
  },
  describe: () => 'phase out',
})

// Destroy, sacrifice, or return to its owner's hand each permanent at the
// beginning of the next end step (`destroyIfDidNotAttack`: destroy it unless
// it attacked this turn)
// (the existing card-flag mechanism; destruction optionally without
// regeneration).
export const scheduleAtEndStep = defineOp({
  op: 'scheduleAtEndStep',
  fields: {
    objects: OBJECT_SET,
    action: literal('destroy', 'sacrifice', 'returnToHand', 'destroyIfDidNotAttack', 'exile'),
    cantBeRegenerated: optional(boolean()),
  },
  execute(ctx, step) {
    const { turnState, stackObject } = ctx
    const turnNumber = turnState.turnNumber + (turnState.step === 'endStep' ? 1 : 0)
    const source = typeof stackObject.sourceCardId === 'string' ? stackObject.sourceCardId : null
    for (const { card } of resolveObjects(ctx, step.objects)) {
      if (step.action === 'destroy') {
        card.destroyAtNextEndStepTurnNumber = turnNumber
        card.destroyAtNextEndStepControllerSeatId = stackObject.controllerSeatId
        card.destroyAtNextEndStepCantBeRegenerated = step.cantBeRegenerated === true
        if (source) card.destroyAtNextEndStepSourceCardId = source
      } else if (step.action === 'destroyIfDidNotAttack') {
        card.destroyIfDidNotAttackAtNextEndStepTurnNumber = turnNumber
        card.destroyIfDidNotAttackControllerSeatId = stackObject.controllerSeatId
        card.destroyIfDidNotAttackSourceCardId = stackObject.sourceCardId
      } else if (step.action === 'returnToHand') {
        card.returnToOwnerAtNextEndStep = true
        card.returnToOwnerAtNextEndStepControllerSeatId = stackObject.controllerSeatId
        card.returnToOwnerAtNextEndStepSourceCardId = stackObject.sourceCardId
      } else if (step.action === 'exile') {
        card.exileAtNextEndStepTurnNumber = turnNumber
      } else {
        card.sacrificeAtNextEndStepTurnNumber = turnNumber
        card.sacrificeAtNextEndStepControllerSeatId = stackObject.controllerSeatId
        if (source) card.sacrificeAtNextEndStepSourceCardId = source
      }
    }
    return undefined
  },
  describe: (step) => `${step.action} at the next end step`,
})

// The controller gains control of each permanent until end of turn (or until the end of your next turn).
export const gainControlUntilEndOfTurn = defineOp({
  op: 'gainControlUntilEndOfTurn',
  // B5: `to`: the player who gains control ("target player gains control of ..."), instead of the ability's controller.
  fields: { objects: OBJECT_SET, duration: optional(literal('untilEndOfTurn', 'untilEndOfYourNextTurn')), to: optional(PLAYER_REF) },
  execute(ctx, step) {
    const { seats, turnState, stackObject } = ctx
    const gainerSeatId = step.to !== undefined ? resolvePlayer(ctx, step.to)?.id : stackObject.controllerSeatId
    const controller = seats.find((seat) => seat.id === gainerSeatId && !seat.isEliminated)
    for (const { card, seat } of resolveObjects(ctx, step.objects)) {
      if (seat.id === gainerSeatId) continue
      // A target player no longer legal gains nothing (608.2b).
      if (!controller) return step.to !== undefined ? undefined : step.error ?? 'The player gaining control is no longer in the game.'
      if (deriveCardCharacteristics(card, turnState.continuousEffects ?? [], seats, turnState).cantChangeControl === true) continue
      noteTemporaryControl(card, seat.id, controller.id, turnState.turnNumber,
        step.duration === 'untilEndOfYourNextTurn' ? stackObject.controllerSeatId : undefined)
      seat.battlefieldCards.splice(seat.battlefieldCards.indexOf(card), 1)
      seat.battlefieldCount = seat.battlefieldCards.length
      controller.battlefieldCards ??= []
      controller.battlefieldCards.push(card)
      controller.battlefieldCount = controller.battlefieldCards.length
      // SV3: a permanent that changes control is removed from combat (506.4).
      removePermanentFromCombat(turnState, card.id)
      // B23: reported for control-change triggers ("whenever an opponent gains control of a permanent from you") as its own event type,
      // so the 302.6 bookkeeping of permanent-control-changed stays as it was for temporary control.
      ctx.events.push({ type: 'temporary-control-changed', cardId: card.id, previousSeatId: seat.id, seatId: controller.id })
    }
    return undefined
  },
  describe: () => 'gain control until end of turn',
})

// Return the Auras attached to each permanent to their owners' hands (only
// the Auras the controller controls with `controllersOnly`).
export const returnAttachedAuras = defineOp({
  op: 'returnAttachedAuras',
  fields: { card: string({ maxLength: 64 }), controllersOnly: optional(boolean()) },
  execute(ctx, step) {
    const error = returnAurasFromPermanentForRules(ctx.seats, ctx.turnState, ctx.stackObject,
      { targetCardId: step.card, ...(step.controllersOnly ? { controllerSeatId: 'controller' } : {}) }, ctx.events)
    return error ? step.error ?? error : undefined
  },
  describe: () => 'return attached Auras',
})
