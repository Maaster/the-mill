// Stage 2 of queueTriggeredAbilities: delayed/special trigger collectors,
// delayed event matching, disabled-trigger statics, and additional-trigger
// ("triggers an additional time") statics.
// Tier 1/2 module — imports only ./shared.mjs and ./templates.mjs within server/rules-triggers/.

import { LOOK_BACK_EVENT_TYPES, eventPermanentEntry, returnsSourceToHand, withObjectExits } from './shared.mjs'
import { resolveEventBindings } from './templates.mjs'
import { LEFT_BATTLEFIELD_EVENTS } from '../engine/delayed.mjs'
import { buildMadnessTriggeredAbility } from '../engine/domains/casting-and-spells.mjs'
import { eventObjectAsItLeft } from '../engine/trigger-events.mjs'
import { combatDamagePlayerTriggerBonus } from '../engine/domains/combat-runtime.mjs'
import { getSanctumOfAllExtraTriggers } from '../engine/domains/choices-and-players.mjs'
import {
  destroyPermanentProgram,
  exilePermanentProgram,
  returnPermanentProgram,
  sacrificeProgram,
} from '../engine/common-programs.mjs'
import { collectDelayedTriggers, collectProgramTriggers, delayedTriggerHolds } from '../engine/index.mjs'
import { matchesObject } from '../engine/filters.mjs'
import { evaluateCondition } from '../engine/quantities.mjs'
import { activeRuleList } from '../engine/card-definition.mjs'
import {
  deriveCardCharacteristics,
  effectSourceEntry,
  findBattlefieldCard,
  hasLostAllAbilities,
  isCreature,
} from '../rules-characteristics.mjs'
import { cardHasRule, getCardEquipAbility } from '../card-rules.mjs'
import { matchesDamageConditions, matchesLeavingCard, matchesSpellCard } from '../rules-state.mjs'
import { isValidRuleInstruction } from '../rules-instructions.mjs'
import { delayedExileReturn } from '../engine/exile-and-escape-helpers.mjs'
import { getExileGen } from '../engine/zone-generation.mjs'

const CAST_EVENTS = new Set(['spell-cast'])

const ATTACK_EVENTS = new Set([
  'creature-attacks',
  'creature-attacks-alone',
  'attackers-declared',
  'attackers-declared-one-target',
])

// DW1: whether an event is what a delayed trigger waits for ("whenever a creature you control dies this turn").
function delayedEventMatches(seats, turnState, trigger, event) {
  const { where, combat, toPlayer, toSeat, toSeatId, toYouOrYourPlaneswalker, to, toCardId, source, sourceCardId } = trigger.when
  const owner = { controllerSeatId: trigger.controllerSeatId, sourceCardId: trigger.sourceCardId }
  if (combat === true && event.combatDamage !== true) return false
  if (toPlayer === true && (!Number.isSafeInteger(event.targetSeatId) || typeof event.targetCardId === 'string')) return false
  if (toSeat === 'you' && (event.targetSeatId !== trigger.controllerSeatId || typeof event.targetCardId === 'string')) return false
  if (toSeat === 'opponents' && (!Number.isSafeInteger(event.targetSeatId) || event.targetSeatId === trigger.controllerSeatId || typeof event.targetCardId === 'string')) return false
  if (toSeatId !== undefined && (event.targetSeatId !== toSeatId || typeof event.targetCardId === 'string')) return false
  if (toYouOrYourPlaneswalker === true) {
    const attackedYou = event.targetSeatId === trigger.controllerSeatId && typeof event.targetCardId !== 'string'
    const attackedPw = typeof event.targetCardId === 'string' && (() => {
      const target = findBattlefieldCard(seats, event.targetCardId)
      return target?.seat?.id === trigger.controllerSeatId
        && /\bPlaneswalker\b/i.test(deriveCardCharacteristics(target.card, turnState.continuousEffects ?? [], seats, turnState).typeLine ?? '')
    })()
    if (!attackedYou && !attackedPw) return false
  }
  if (toCardId !== undefined && event.targetCardId !== toCardId) return false
  if (sourceCardId !== undefined && event.sourceCardId !== sourceCardId) return false
  // RV43: so is the card the trigger waits for. A leave event is about the object as it last existed on the battlefield.
  if (Number.isSafeInteger(trigger.when.cardExits) && event.cardId === trigger.when.cardId) {
    const object = LEFT_BATTLEFIELD_EVENTS.includes(event.type)
      ? (turnState.lastKnownInformation ?? []).findLast((entry) => entry?.cardId === event.cardId)?.card
      : findBattlefieldCard(seats, event.cardId)?.card
    if (object && (object.battlefieldExits ?? 0) !== trigger.when.cardExits) return false
  }
  // RV42: "that creature" that left and came back is another object (400.7).
  if (Number.isSafeInteger(trigger.when.sourceExits)) {
    const live = findBattlefieldCard(seats, sourceCardId)
    if (live && (live.card.battlefieldExits ?? 0) !== trigger.when.sourceExits) return false
  }
  if (to !== undefined || source !== undefined) {
    if (to !== undefined && typeof event.targetCardId !== 'string') return false
    if (!matchesDamageConditions(seats, turnState, owner, { ...(source !== undefined ? { sourceFilter: source } : {}),
      ...(to !== undefined ? { recipient: { permanents: to } } : {}) }, event, trigger.bindings ?? {})) return false
  }
  if (typeof trigger.when.sourceSubtype === 'string') {
    const srcCard = findBattlefieldCard(seats, event.sourceCardId ?? event.cardId)?.card ?? event.stackObjectSnapshot?.cardSnapshot
    if (!srcCard) return false
    const derived = deriveCardCharacteristics(srcCard, turnState.continuousEffects ?? [], seats, turnState)
    const subtypeLine = (derived.typeLine ?? srcCard.type_line ?? '').split(/\s+[—-]\s+/, 2)[1] ?? ''
    const escaped = trigger.when.sourceSubtype.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    if (!new RegExp(`\\b${escaped}\\b`, 'i').test(subtypeLine)) return false
  }
  if (where === undefined) return true
  if (CAST_EVENTS.has(event.type)) return matchesSpellCard(seats, turnState, owner, where, event, trigger.bindings ?? {})
  const found = typeof event.cardId === 'string' ? findBattlefieldCard(seats, event.cardId) : null
  if (found && event.type !== 'creature-died') {
    return matchesObject({ seats, turnState, bindings: trigger.bindings ?? {}, subject: null, stackObject: owner }, found.card, found.seat, where)
  }
  return matchesLeavingCard(seats, turnState, owner, where, event)
}

// TF4: whether a permanent's "<permanents> entering don't cause abilities
// (of permanents your opponents control) to trigger" stops this ability
// triggering on `entrant` entering. Only the abilities of permanents an
// opponent controls, for `abilitiesOf: 'opponents'` (Elesh Norn).
export function enteringTriggerDisabled(seats, turnState, entrant, definition) {
  return seats.some((owner) => (owner.battlefieldCards ?? []).some((permanent) =>
    activeRuleList(seats, turnState, permanent, 'disabledTriggers').some((entry) => {
      if (entry?.event !== 'enters') return false
      if (entry.abilitiesOf === 'opponents') {
        const source = typeof definition.sourceCardId === 'string' ? findBattlefieldCard(seats, definition.sourceCardId) : null
        if (definition.sourceKind === 'emblem' || !source || source.seat.id === owner.id) return false
      }
      const ctx = { seats, turnState, stackObject: { controllerSeatId: owner.id, sourceCardId: permanent.id }, bindings: {} }
      return matchesObject(ctx, entrant.card, entrant.seat, entry.where ?? {})
    })))
}

export function dyingTriggerDisabled(seats, turnState, event, definition) {
  return seats.some((owner) => (owner.battlefieldCards ?? []).some((permanent) =>
    activeRuleList(seats, turnState, permanent, 'disabledTriggers').some((entry) => {
      if (entry?.event !== 'dies') return false
      if (entry.abilitiesOf === 'opponents') {
        const source = typeof definition.sourceCardId === 'string' ? findBattlefieldCard(seats, definition.sourceCardId) : null
        if (definition.sourceKind === 'emblem' || !source || source.seat.id === owner.id) return false
      }
      const lki = typeof event.cardId === 'string'
        ? (turnState.lastKnownInformation ?? []).findLast((e) => e.cardId === event.cardId)
        : null
      const card = lki?.card ?? { id: event.cardId, name: event.name ?? '', type_line: event.typeLine ?? '', keywords: event.keywords ?? [] }
      const seat = seats.find((s) => s.id === (lki?.controllerSeatId ?? event.seatId)) ?? null
      const ctx = {
        seats,
        turnState,
        stackObject: { controllerSeatId: owner.id, sourceCardId: permanent.id },
        bindings: {},
        ...(lki?.characteristics ? { characteristicsOverride: { cardId: card.id, characteristics: lki.characteristics } } : {}),
      }
      return Boolean(seat && matchesObject(ctx, card, seat, entry.where ?? {}))
    })))
}

// EB4: whether a "triggers an additional time" static of `permanent`
// (controlled by `doublerSeatId`) applies to a triggered ability (603.2d).
// The ability must be one of a permanent the static's controller controls.
// `cause`: the event is that kind of object entering, dying or attacking;
// `source`: the ability's permanent is that kind.
export function additionalTriggerApplies(seats, turnState, permanent, doublerSeatId, entry, definition, event, leftTogetherCardIds = null) {
  if (definition.sourceKind === 'emblem' || typeof definition.sourceCardId !== 'string') return false
  if (entry.another === true && definition.sourceCardId === permanent.id) return false
  const onBattlefield = findBattlefieldCard(seats, definition.sourceCardId)
  const onStackSpell = entry.includeStackSpells === true
    ? (turnState.stack ?? []).find((s) => s.kind === 'spell' && s.sourceCardId === definition.sourceCardId)
    : null
  // A permanent's leaves-the-battlefield ability looks back in time (603.10a),
  // including when the ability's source left the battlefield simultaneously with the event.
  const sourceSeatId = onBattlefield?.seat.id ?? onStackSpell?.controllerSeatId
    ?? (event.cardId === definition.sourceCardId
      ? event.seatId
      : (leftTogetherCardIds?.has(definition.sourceCardId) ? definition.controllerSeatId : undefined))
  if (sourceSeatId !== doublerSeatId || definition.controllerSeatId !== doublerSeatId) return false
  const ctx = { seats, turnState, stackObject: { controllerSeatId: doublerSeatId, sourceCardId: permanent.id }, bindings: {} }
  // W1D: "as long as you have an enduring story, ...": a condition of the static's own permanent.
  if (entry.condition !== undefined && evaluateCondition({ ...ctx, events: [], subject: null }, entry.condition) !== true) return false
  const anyZoneCard = (cardId) => seats.flatMap((seat) => [...(seat.battlefieldCards ?? []), ...(seat.graveyardCards ?? []),
    ...(seat.exileCards ?? [])]).find((card) => card.id === cardId)
  const matches = (cardId, seatId, where) => {
    // A token that died has ceased to exist: its last-known type line.
    const card = anyZoneCard(cardId) ?? (typeof event.typeLine === 'string'
      ? { id: cardId, name: event.name ?? 'Token', type_line: event.typeLine, keywords: event.keywords ?? [], isToken: true }
      : null)
    const seat = seats.find((item) => item.id === seatId)
    return Boolean(card && seat && matchesObject(ctx, card, seat, where))
  }
  if (entry.source) {
    const card = onBattlefield?.card ?? onStackSpell?.cardSnapshot ?? anyZoneCard(definition.sourceCardId)
    const seat = seats.find((item) => item.id === sourceSeatId)
    return Boolean(card && seat && matchesObject(ctx, card, seat, entry.source))
  }
  const { event: kind, where } = entry.cause ?? {}
  if (kind === 'draws') return event.type === 'card-drawn'
  if (kind === 'gainsLife') return event.type === 'life-changed' && Number.isSafeInteger(event.delta) && event.delta > 0 && event.seatId === doublerSeatId
  if (kind === 'damaged') {
    if (event.type !== 'damage-dealt' || typeof event.targetCardId !== 'string') return false
    const damaged = findBattlefieldCard(seats, event.targetCardId)
    return Boolean(damaged && matchesObject(ctx, damaged.card, damaged.seat, where ?? {}))
  }
  if (kind === 'entersOrLeaves') {
    if (event.type === 'permanent-entered') {
      const entered = eventPermanentEntry(seats, turnState, event)
      const entryCtx = entered?.characteristics ? { ...ctx, characteristicsOverride: { cardId: entered.card.id, characteristics: entered.characteristics } } : ctx
      return Boolean(entered && matchesObject(entryCtx, entered.card, entered.seat, where ?? {}))
    }
    if (LEFT_BATTLEFIELD_EVENTS.includes(event.type) || event.type === 'aura-put-into-graveyard') {
      const left = eventObjectAsItLeft(seats, turnState, event)
      if (left) {
        const leftCtx = left.characteristics ? { ...ctx, characteristicsOverride: { cardId: left.card.id, characteristics: left.characteristics } } : ctx
        return matchesObject(leftCtx, left.card, left.seat, where ?? {})
      }
      return matches(event.cardId, event.seatId, where ?? {})
    }
    return false
  }
  if (kind === 'enters') {
    const entered = event.type === 'permanent-entered' ? eventPermanentEntry(seats, turnState, event) : null
    const entryCtx = entered?.characteristics ? { ...ctx, characteristicsOverride: { cardId: entered.card.id, characteristics: entered.characteristics } } : ctx
    return Boolean(entered && matchesObject(entryCtx, entered.card, entered.seat, where))
  }
  if (kind === 'dies') return event.type === 'creature-died' && matches(event.cardId, event.seatId, where)
  if (kind === 'castOrCopyInstantOrSorcery') {
    if (event.type !== 'spell-cast' && event.type !== 'spell-copied') return false
    if (event.seatId !== doublerSeatId) return false
    const tl = String(event.spellType ?? event.stackObjectSnapshot?.cardSnapshot?.type_line ?? '').split('—', 1)[0]
    return /\b(?:Instant|Sorcery)\b/i.test(tl)
  }
  if (kind === 'attacks' && ATTACK_EVENTS.has(event.type)) {
    const attackers = Array.isArray(event.attackerCardIds) ? event.attackerCardIds : [event.cardId]
    return attackers.some((cardId) => {
      const attacker = findBattlefieldCard(seats, cardId)
      return Boolean(attacker && matchesObject(ctx, attacker.card, attacker.seat, where))
    })
  }
  return false
}

export function collectDelayedAndSpecialTriggers(
  seats,
  turnState,
  events,
  abilityDefinitions,
  programDefinitions,
  orderIndex,
) {
  const pending = [
    ...collectDelayedTriggers(turnState, events, orderIndex, (bindings, event) => resolveEventBindings(bindings, withObjectExits(seats, event)),
      (trigger) => delayedTriggerHolds(seats, turnState, trigger),
      (trigger, event) => delayedEventMatches(seats, turnState, trigger, event)).map((item) => {
        const live = typeof item.sourceCardId === 'string' ? findBattlefieldCard(seats, item.sourceCardId)?.card : null
        if (live && item.cardSnapshot && Number.isSafeInteger(live.timesTransformed)) {
          item.cardSnapshot.timesTransformed = live.timesTransformed
        }
        return item
      }),
    ...collectProgramTriggers(seats, turnState, events, programDefinitions, orderIndex),
  ]
  for (const event of events) {
    if (event.type !== 'end-step-begins') continue
    for (const seat of seats) {
      for (const card of seat.battlefieldCards ?? []) {
        if (!Number.isSafeInteger(card.exileAtNextEndStepTurnNumber)
          || card.exileAtNextEndStepTurnNumber > turnState.turnNumber) continue
        delete card.exileAtNextEndStepTurnNumber
        pending.push({ kind: 'triggeredAbility', controllerSeatId: seat.id,
          sourceCardId: card.id, cardSnapshot: card, label: `${card.name} delayed exile`,
          instructions: [exilePermanentProgram(card.id)],
          apnapIndex: orderIndex.get(seat.id) ?? 0 })
      }
    }
  }
  const linkedExileReturns = turnState.linkedExileReturnsByTokenId ?? {}
  const goldenArgosyDelayedReturns = new Set()
  const memoryJarDelayedReturns = new Set()
  for (const event of events) {
    if (event.type !== 'end-step-begins') continue
    for (const exileSeat of seats) {
      for (const card of exileSeat.exileCards ?? []) {
        if (card.goldenArgosyReturnAtNextEndStep !== true
          || !Number.isSafeInteger(card.goldenArgosyReturnControllerSeatId)
          || typeof card.goldenArgosySourceCardId !== 'string'
          || goldenArgosyDelayedReturns.has(card.goldenArgosySourceCardId)) continue
        const controllerSeatId = card.goldenArgosyReturnControllerSeatId
        if (!orderIndex.has(controllerSeatId)) continue
        goldenArgosyDelayedReturns.add(card.goldenArgosySourceCardId)
        pending.push({
          kind: 'triggeredAbility',
          controllerSeatId,
          sourceCardId: card.goldenArgosySourceCardId,
          cardSnapshot: { id: card.goldenArgosySourceCardId, name: card.goldenArgosySourceName ?? 'Golden Argosy' },
          label: `${card.goldenArgosySourceName ?? 'Golden Argosy'} delayed return trigger`,
          instructions: [{ type: 'effectProgram', program: [{ op: 'mark', mark: 'crewedCreaturesReturnedTapped' }] }],
          apnapIndex: orderIndex.get(controllerSeatId),
        })
      }
    }
  }
  for (const event of events) {
    if (event.type !== 'end-step-begins') continue
    for (const exileSeat of seats) {
      for (const card of exileSeat.exileCards ?? []) {
        const sourceCardId = card.memoryJarSourceCardId
        const controllerSeatId = card.memoryJarControllerSeatId
        if (card.memoryJarReturnAtNextEndStep !== true
          || typeof sourceCardId !== 'string'
          || !Number.isSafeInteger(controllerSeatId)
          || memoryJarDelayedReturns.has(sourceCardId)
          || !orderIndex.has(controllerSeatId)) continue
        memoryJarDelayedReturns.add(sourceCardId)
        pending.push({
          kind: 'triggeredAbility', controllerSeatId, sourceCardId,
          cardSnapshot: { id: sourceCardId, name: card.memoryJarSourceName ?? 'Memory Jar' },
          label: `${card.memoryJarSourceName ?? 'Memory Jar'} delayed return`,
          instructions: [{ type: 'effectProgram', program: [{ op: 'mark', mark: 'memoryJarResolved',
            data: { sourceCardId } }] }],
          apnapIndex: orderIndex.get(controllerSeatId),
        })
      }
    }
  }
  for (const event of events) {
    if (!['creature-died', 'creature-exiled', 'permanent-exiled', 'permanent-destroyed',
      'permanent-sacrificed', 'permanent-returned', 'permanent-returned-to-hand', 'permanent-left-battlefield',
      'land-returned-to-owner-hand'].includes(event.type)
      || typeof event.cardId !== 'string') continue
    const sourceCardId = linkedExileReturns[event.cardId]
    if (typeof sourceCardId !== 'string') continue
    delete linkedExileReturns[event.cardId]
    const exileOwner = seats.find((seat) =>
      (seat.exileCards ?? []).some((card) => card.id === sourceCardId))
    const sourceCard = exileOwner?.exileCards.find((card) => card.id === sourceCardId)
    if (!exileOwner || !sourceCard || !orderIndex.has(exileOwner.id)) continue
    const hasLinkedRemaining = seats.flatMap((seat) => seat.exileCards ?? [])
      .some((card) => card.exiledWithCardId === sourceCardId)
    const excludesSelf = /\bexcept (?:this card|Mechtitan Core)\b/i.test(sourceCard.oracle_text ?? '')
    pending.push({
      kind: 'triggeredAbility',
      controllerSeatId: exileOwner.id,
      sourceCardId,
      cardSnapshot: sourceCard,
      label: `${sourceCard.name} linked return trigger`,
      instructions: hasLinkedRemaining
        ? [{ type: 'effectProgram', program: [{ op: 'returnLinkedExile', source: 'source', under: 'owner', tapped: true }] }]
        : excludesSelf
          ? [{ type: 'effectProgram', program: [] }]
          : [{ type: 'effectProgram', program: [{ op: 'returnExiledToBattlefield', card: sourceCardId }] }],
      apnapIndex: orderIndex.get(exileOwner.id),
    })
  }
  turnState.linkedExileReturnsByTokenId = linkedExileReturns

  for (const event of events) {
    if (event.type !== 'end-step-begins' || typeof event.cardId !== 'string') continue
    const target = findBattlefieldCard(seats, event.cardId)
    if (!target || target.card.returnToOwnerAtNextEndStep !== true) continue
    const controllerSeatId = target.card.returnToOwnerAtNextEndStepControllerSeatId
      ?? target.seat.id
    const sourceCardId = target.card.returnToOwnerAtNextEndStepSourceCardId
    delete target.card.returnToOwnerAtNextEndStep
    delete target.card.returnToOwnerAtNextEndStepControllerSeatId
    delete target.card.returnToOwnerAtNextEndStepSourceCardId
    if (!orderIndex.has(controllerSeatId)) continue
    const alreadyQueuedReturn = pending.some((ability) =>
      ability.sourceCardId === target.card.id
      && ability.instructions?.some(returnsSourceToHand))
    const alreadyDefinedReturn = (abilityDefinitions ?? []).some((ability) =>
      ability.sourceCardId === target.card.id
      && ability.event.type === 'end-step-begins'
      && ability.effect?.some(returnsSourceToHand))
    if (alreadyQueuedReturn || alreadyDefinedReturn) continue
    pending.push({
      kind: 'triggeredAbility',
      controllerSeatId,
      sourceCardId: typeof sourceCardId === 'string' ? sourceCardId : null,
      label: `${target.card.name ?? 'Permanent'} delayed return`,
      instructions: [returnPermanentProgram(target.card.id)],
      apnapIndex: orderIndex.get(controllerSeatId),
    })
  }
  for (const event of events) {
    if (event.type !== 'end-step-begins' || typeof event.cardId !== 'string') continue
    const owner = seats.find((seat) =>
      (seat.graveyardCards ?? []).some((card) =>
        card.id === event.cardId && card.returnToBattlefieldAtNextEndStep === true))
    const card = owner?.graveyardCards.find((candidate) =>
      candidate.id === event.cardId
      && candidate.returnToBattlefieldAtNextEndStep === true)
    if (!card) continue
    const controllerSeatId = card.returnToBattlefieldAtNextEndStepControllerSeatId
    delete card.returnToBattlefieldAtNextEndStep
    delete card.returnToBattlefieldAtNextEndStepControllerSeatId
    const sourceCardId = card.returnToBattlefieldAtNextEndStepSourceCardId
    delete card.returnToBattlefieldAtNextEndStepSourceCardId
    if (!orderIndex.has(controllerSeatId)) continue
    pending.push({
      kind: 'triggeredAbility',
      controllerSeatId,
      sourceCardId: typeof sourceCardId === 'string' ? sourceCardId : null,
      label: `${card.name ?? 'Creature'} delayed return`,
      instructions: [{ type: 'effectProgram',
        program: [{ op: 'returnPermanentFromGraveyard', card: card.id, underOwner: true }] }],
      apnapIndex: orderIndex.get(controllerSeatId),
    })
  }
  for (const event of events) {
    if (event.type !== 'end-step-begins' || typeof event.cardId !== 'string') continue
    const exileSeat = seats.find((seat) =>
      (seat.exileCards ?? []).some((card) => card.id === event.cardId
        && card.returnFromExileAtNextEndStep === true))
    const card = exileSeat?.exileCards.find((candidate) =>
      candidate.id === event.cardId && candidate.returnFromExileAtNextEndStep === true)
    if (!card) continue
    const controllerSeatId = card.returnFromExileControllerSeatId
    const returnTapped = card.returnFromExileTapped === true
    const returnCounters = Number.isSafeInteger(card.returnFromExilePlusOneCounters) ? card.returnFromExilePlusOneCounters : 0
    const expectedExileGen = card.returnFromExileGen
    const currentExileGen = getExileGen(card)
    delete card.returnFromExileAtNextEndStep
    delete card.returnFromExileControllerSeatId
    delete card.returnFromExileTapped
    delete card.returnFromExilePlusOneCounters
    delete card.returnFromExileGen
    if (Number.isSafeInteger(expectedExileGen) && currentExileGen !== expectedExileGen) continue
    if (!orderIndex.has(controllerSeatId)) continue
    const delayedReturn = delayedExileReturn(pending, card, {
      kind: 'triggeredAbility', controllerSeatId, sourceCardId: null,
      cardSnapshot: structuredClone(card), label: `${card.name ?? 'Creature'} delayed return`,
      apnapIndex: orderIndex.get(controllerSeatId),
    }, { op: 'returnExiledToBattlefield', card: card.id,
      ...(Number.isSafeInteger(currentExileGen) ? { expectedExileGen: currentExileGen } : {}),
      ...(controllerSeatId !== (card.ownerSeatId ?? exileSeat.id) ? { under: 'controller' } : {}),
      ...(returnTapped ? { tapped: true } : {}), ...(returnCounters > 0 ? { plusOneCounters: returnCounters } : {}) })
    if (delayedReturn) pending.push(delayedReturn)
  }

  for (const event of events) {
    if (event.type === 'spell-cast'
      && typeof event.stackObjectId === 'string') {
      const permissions = turnState.nextInstantSorcerySpellCopyPermissions ?? []
      // A12: an `anySpell` permission copies the next spell of any kind.
      const instantOrSorcery = /\b(?:Instant|Sorcery)\b/i.test(event.spellType ?? '')
      const matchingPermissions = permissions.filter((permission) =>
        permission.controllerSeatId === event.seatId
        && (instantOrSorcery || permission.anySpell === true)
        && permission.grantedAtTurnNumber === turnState.turnNumber)
      if (matchingPermissions.length > 0) {
        turnState.nextInstantSorcerySpellCopyPermissions = permissions.filter((permission) =>
          !matchingPermissions.includes(permission))
        for (const permission of matchingPermissions) {
          if (!orderIndex.has(permission.controllerSeatId)) continue
          // AF1: `copies` copies from the one trigger ("copy that spell twice").
          const copies = Number.isSafeInteger(permission.copies) && permission.copies >= 2 && permission.copies <= 20 ? permission.copies : 1
          // RV43S: the trigger has no target: the copy is made also when the spell has left the stack (707.10, 608.2h).
          const instructions = [{ type: 'effectProgram', stackObjectId: event.stackObjectId,
            ...(event.stackObjectSnapshot ? { sourceStackObjectSnapshot: structuredClone(event.stackObjectSnapshot) } : {}),
            program: Array.from({ length: copies }, () => ({ op: 'copyStackObject', stackObjectId: { slot: 'stackObjectId' },
              ...(event.stackObjectSnapshot ? { source: { slot: 'sourceStackObjectSnapshot' } } : {}),
              mayChooseNewTargets: true, countWithTwinningStaff: true })) }]
          if (!instructions.every(isValidRuleInstruction)) continue
          pending.push({
            kind: 'triggeredAbility',
            controllerSeatId: permission.controllerSeatId,
            sourceCardId: permission.sourceCardId,
            cardSnapshot: permission.sourceCardSnapshot,
            label: `${permission.sourceCardSnapshot?.name ?? 'Ether'} delayed spell copy`,
            instructions,
            apnapIndex: orderIndex.get(permission.controllerSeatId),
          })
        }
      }
    }
    if (event.type === 'card-discarded' && event.madnessExiled === true && typeof event.cardId === 'string') {
      const ownerSeatId = Number.isSafeInteger(event.madnessOwnerSeatId) ? event.madnessOwnerSeatId : event.seatId
      const ownerSeat = seats.find((s) => s.id === ownerSeatId && !s.isEliminated)
      if (ownerSeat) {
        const cardSnap = event.madnessCardSnapshot ?? { id: event.cardId, name: event.cardName ?? 'Card', ownerSeatId }
        pending.push({
          ...buildMadnessTriggeredAbility(ownerSeatId, cardSnap, event.madnessExileToken),
          apnapIndex: orderIndex.get(ownerSeatId) ?? 0,
        })
      }
    }
    if (event.type === 'initiative-taken' || event.type === 'initiative-upkeep-begins') {
      if (!Number.isSafeInteger(event.seatId) || !orderIndex.has(event.seatId)) continue
      pending.push({
        kind: 'triggeredAbility',
        controllerSeatId: event.seatId,
        label: 'The Initiative',
        instructions: [{ type: 'effectProgram', program: [{ do: 'venture', undercity: true }] }],
        apnapIndex: orderIndex.get(event.seatId),
      })
    } else if (event.type === 'dalkovan-token-end-step-sacrifice') {
      const instructions = [sacrificeProgram({ targetCardId: event.cardId })]
      if (!instructions.every(isValidRuleInstruction)
        || !orderIndex.has(event.seatId)) continue
      const token = findBattlefieldCard(seats, event.cardId)?.card
      if (!token) continue
      pending.push({
        kind: 'triggeredAbility',
        controllerSeatId: event.seatId,
        sourceCardId: token.id,
        cardSnapshot: token,
        label: 'Dalkovan Encampment delayed sacrifice',
        instructions,
        apnapIndex: orderIndex.get(event.seatId),
      })
    } else if (event.type === 'permanent-next-end-step-sacrifice') {
      const target = findBattlefieldCard(seats, event.cardId)?.card
      const controllerSeatId = event.controllerSeatId
      const instructions = [sacrificeProgram({ targetCardId: event.cardId, ownOnly: true })]
      if (!target || !Number.isSafeInteger(controllerSeatId)
        || !orderIndex.has(controllerSeatId)
        || !instructions.every(isValidRuleInstruction)) continue
      pending.push({
        kind: 'triggeredAbility',
        controllerSeatId,
        sourceCardId: typeof event.sourceCardId === 'string' ? event.sourceCardId : null,
        cardSnapshot: target,
        label: `${target.name ?? 'Permanent'} delayed sacrifice`,
        instructions,
        apnapIndex: orderIndex.get(controllerSeatId),
      })
    } else if (event.type === 'permanent-next-end-step-destroy') {
      const target = findBattlefieldCard(seats, event.cardId)?.card
      const controllerSeatId = event.controllerSeatId
      const instructions = [destroyPermanentProgram(event.cardId, { targetFilter: 'permanent',
        cantBeRegenerated: event.cantBeRegenerated === true })]
      if (!target || !Number.isSafeInteger(controllerSeatId)
        || !orderIndex.has(controllerSeatId)
        || !instructions.every(isValidRuleInstruction)) continue
      pending.push({
        kind: 'triggeredAbility',
        controllerSeatId,
        sourceCardId: typeof event.sourceCardId === 'string' ? event.sourceCardId : null,
        cardSnapshot: target,
        label: `${target.name ?? 'Permanent'} delayed destruction`,
        instructions,
        apnapIndex: orderIndex.get(controllerSeatId),
      })
    }
  }
  return pending
}

export function computeTriggerDoublerKeys(
  seats,
  turnState,
  definition,
  event,
  leftTogetherCardIds,
  leftTogetherEntries,
) {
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
  return [...triggerDoublers.map((permanent) => `${permanent.id}:rule`),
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
}
