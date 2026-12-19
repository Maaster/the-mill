// Canonical noncombat damage from a rules effect: source characteristics,
// replacement and prevention effects, protection, lifelink, and the damage
// events. Moved unchanged from the legacy `dealDamage` executor; the damage
// amount is now supplied by the caller.

import {
  deriveCardCharacteristics,
  findBattlefieldCard,
  hasCreatureSubtype,
  hasKeyword,
  isCreature,
  isProtectedFromCard,
} from '../rules-characteristics.mjs'
import { damageCantBePrevented } from './player-effects.mjs'
import { cardHasRule, getPlayerStatics } from '../card-rules.mjs'
import { matchesStructuredProtection } from '../engine/protection-helpers.mjs'
import { matchesObject } from '../engine/filters.mjs'
import { recordDamageEvent } from '../engine/damage-history.mjs'
import { isCreatureDamageUnpreventableThisTurn } from '../engine/domains/zone-and-target-rules.mjs'
import { hasChromaticArmorDamagePrevention } from '../engine/domains/trigger-and-counter-statics.mjs'
import {
  consumeShadowbaneShield,
  isProtectedPlayerFromSourceSeat,
  isSanwellDamagePrevented,
  recordFallenDamagedRecipient,
} from '../engine/domains/choices-and-players.mjs'
import { hasCamelDesertDamagePrevention, hasSoulfireInstantSorceryLifelink } from '../engine/domains/zone-statics-and-locks.mjs'
import {
  applySoulEchoDamageReplacement,
  getBitterFeudMultiplier,
  hasRedInstantSorceryLifelink,
  isDamagePreventedBySilhouette,
  isGhostlyFlameColorlessDamageSource,
  isWallOfShadowsBlockingDamagePrevented,
} from '../engine/domains/combat-and-damage-shields.mjs'
import { hasLostAllAbilities } from '../rules-characteristics.mjs'
import { getCounterAmount } from './rules-counters.mjs'
import {
  applyReplacementEffects,
  applyRulesDamageToTarget,
  changeLifeTotalForRules,
  recordSourceDamageThisTurn,
  turnIllusionaryMaskFaceUp,
} from '../rules-state.mjs'
import { engineSchemas } from './effect-schemas.mjs'

function startLifeGainReplacementOrderViaEngine(seats, turnState, pending, label, events) {
  if (!engineSchemas.startProcedure) return { status: 'error', error: 'The effect engine is not loaded.' }
  const seatId = pending.event?.targetSeatId ?? pending.event?.seatId
  const amount = Math.max(0, pending.event?.amount ?? 0)
  return engineSchemas.startProcedure(seats, turnState, {
    kind: 'lifeGainReplacement',
    controllerSeatId: seatId,
    ...(typeof pending.sourceCardId === 'string' ? { sourceCardId: pending.sourceCardId } : {}),
    label,
    program: [{ op: 'gainLife', players: { seat: seatId }, amount, replacementOrder: pending }],
  }, events)
}

// spec: { sourceCardId?, sourceCardSnapshot?, sourceControllerSeatId? (with a
//   snapshot: the controller it last had), targetCardId?, targetSeatId?,
//   targetControllerSeatId?, tapTargetIfColorlessIfDamaged? }
// resolveAmount({ sourceCard, sourcePermanent, sourceCharacteristics }) is
// called after the source is known and returns the damage amount.
// Returns an error message, or undefined.
export function dealDamageForRules(seats, turnState, stackObject, spec, events, resolveAmount, options = {}) {
  const sourceCardId = spec.sourceCardId ?? stackObject.sourceCardId
  const sourcePermanent = sourceCardId
    ? findBattlefieldCard(seats, sourceCardId)
    : null
  const sourceCard = sourcePermanent?.card
    ?? spec.sourceCardSnapshot
    ?? (spec.sourceCardId === undefined
      || spec.sourceCardId === stackObject.sourceCardId
      ? stackObject.cardSnapshot : null)
  if (sourcePermanent) {
    turnIllusionaryMaskFaceUp(sourcePermanent.card, sourcePermanent.seat.id, events)
  }
  const sourceCardCharacteristics = sourceCard
    ? deriveCardCharacteristics(sourceCard, turnState.continuousEffects ?? [], seats, turnState)
    : null
  const targetSeatId = spec.targetSeatId
  const damageAmount = resolveAmount({
    sourceCard,
    sourcePermanent,
    sourceCharacteristics: sourceCardCharacteristics,
  })
  const sourceStackObject = sourceCardId
    ? turnState.stack?.find((item) => item.sourceCardId === sourceCardId)
    : null
  const targetPermanentForFlag = spec.cantBePreventedOrRedirectedIfCreature === true && typeof spec.targetCardId === 'string'
    ? findBattlefieldCard(seats, spec.targetCardId) : null
  const targetIsCreatureForFlag = Boolean(targetPermanentForFlag && isCreature(
    targetPermanentForFlag.card,
    deriveCardCharacteristics(targetPermanentForFlag.card, turnState.continuousEffects ?? [], seats, turnState),
  ))
  const targetWhippoorwill = Boolean(spec.targetCardId && (() => {
    const found = findBattlefieldCard(seats, spec.targetCardId)
    return found && isCreatureDamageUnpreventableThisTurn(turnState, found.card.id, found.card.battlefieldExits ?? 0)
  })())
  const event = {
    type: 'damage',
    sourceCardId,
    sourceControllerSeatId: sourcePermanent?.seat.id ?? spec.sourceControllerSeatId
      ?? sourceStackObject?.controllerSeatId ?? stackObject.controllerSeatId,
    targetCardId: spec.targetCardId,
    targetSeatId,
    amount: damageAmount,
    sourceCardTypeLine: sourceCardCharacteristics?.typeLine ?? sourceCard?.type_line ?? '',
    // For replacement conditions on the source's color (RE1).
    sourceColors: sourceCardCharacteristics?.colors ?? sourceCard?.colors ?? [],
    sourceIsCreature: Boolean(sourceCard && isCreature(
      sourceCard, sourceCardCharacteristics,
    )),
    // DX3 / P6.4E (Whippoorwill): "the damage can't be prevented [or redirected]" (615.12).
    ...(spec.cantBePrevented === true || targetIsCreatureForFlag || targetWhippoorwill ? { cantBePrevented: true } : {}),
    ...(targetIsCreatureForFlag || targetWhippoorwill ? { cantBeRedirected: true } : {}),
  }
  const bitterMult = getBitterFeudMultiplier(seats, turnState, event, cardHasRule, hasLostAllAbilities)
  if (bitterMult > 1 && event.amount > 0) event.amount = Math.min(100000, event.amount * bitterMult)
  const replaced = applyReplacementEffects(seats, turnState, event, options)
  if (replaced.pendingReplacementOrder) {
    return { pendingReplacementOrder: replaced.pendingReplacementOrder }
  }
  if (replaced.sideEffectEvents?.length) events.push(...replaced.sideEffectEvents)
  // DR1: a part of the damage redirected elsewhere ("the next 1 damage ... is
  // dealt to <recipient> instead") is dealt by the same source as damage of its own.
  for (const split of replaced.splitEvents ?? []) {
    const { targetControllerSeatId: _controller, tapTargetIfColorlessIfDamaged: _tap, ...rest } = spec
    const error = dealDamageForRules(seats, turnState, stackObject,
      { ...rest, sourceCardId, targetCardId: split.event.targetCardId, targetSeatId: split.event.targetSeatId },
      events, () => split.event.amount,
      { ...options, allowDecision: false, replacementOrder: undefined, excludeEffectIds: split.excludeEffectIds })
    if (typeof error === 'string') return error
  }
  let amount = replaced.event.amount ?? 0
  if (amount <= 0) return undefined
  const targetCard = replaced.event.targetCardId
    ? findBattlefieldCard(seats, replaced.event.targetCardId)
    : null
  if (targetCard) {
    turnIllusionaryMaskFaceUp(targetCard.card, targetCard.seat.id, events)
  }
  if (targetCard && Number.isSafeInteger(spec.targetControllerSeatId)
    && targetCard.seat.id !== spec.targetControllerSeatId) return undefined
  const targetCharacteristics = targetCard
    ? deriveCardCharacteristics(targetCard.card, turnState.continuousEffects ?? [], seats, turnState)
    : null
  const priorDamageMarked = targetCard && isCreature(targetCard.card, targetCharacteristics)
    ? Math.max(0, Number.isSafeInteger(targetCard.card.damageMarked)
      ? targetCard.card.damageMarked
      : 0)
    : 0
  const isTargetPlaneswalker = Boolean(targetCard && /\bPlaneswalker\b/i.test(targetCharacteristics?.typeLine ?? targetCard.card.type_line ?? ''))
  const priorPlaneswalkerLoyalty = isTargetPlaneswalker ? Math.max(0, getCounterAmount(targetCard.card, 'loyalty')) : 0
  const excessCreatureDamage = targetCard && isCreature(targetCard.card, targetCharacteristics)
    && Number.isSafeInteger(targetCharacteristics.toughness)
    ? Math.max(0, amount - Math.max(0, targetCharacteristics.toughness - priorDamageMarked))
    : 0
  const excessPlaneswalkerDamage = isTargetPlaneswalker
    ? Math.max(0, amount - priorPlaneswalkerLoyalty)
    : 0
  if (targetCard) {
    replaced.event.targetCreaturePower = isCreature(targetCard.card, targetCharacteristics)
      && Number.isSafeInteger(targetCharacteristics.power)
      ? targetCharacteristics.power
      : undefined
    replaced.event.attachedEquipmentCardIds = seats.flatMap((owner) =>
      (owner.battlefieldCards ?? [])
        .filter((attachment) => attachment.attachedToCardId === targetCard.card.id
          && /\bEquipment\b/i.test(attachment.type_line ?? ''))
        .map((attachment) => attachment.id))
  }
  // RV43 (608.2h, 702.15b): the source of an ability that has left the battlefield has the characteristics it last had there.
  const departed = !sourcePermanent && stackObject?.kind !== 'spell' && sourceCard === stackObject?.cardSnapshot && sourceCardId
    ? (turnState.lastKnownInformation ?? []).findLast((entry) => entry.cardId === sourceCardId && entry.characteristics
      && (entry.card?.battlefieldExits ?? 0) === (sourceCard?.battlefieldExits ?? 0)) : undefined
  const sourceCharacteristics = departed ? structuredClone(departed.characteristics) : sourceCard
    ? deriveCardCharacteristics(sourceCard, turnState.continuousEffects ?? [], seats, turnState)
    : null
  // A4G: keywords granted by player statics to spells the player controls (e.g. Pestilent Spirit's deathtouch).
  if (sourceCharacteristics && sourceCard && !sourcePermanent && Number.isSafeInteger(event.sourceControllerSeatId)) {
    const spellSeat = seats.find((seat) => seat.id === event.sourceControllerSeatId)
    const granted = spellSeat ? getPlayerStatics(seats, turnState, event.sourceControllerSeatId).grantedSpellKeywords : []
    for (const entry of granted) {
      if (!matchesObject({ seats, turnState, bindings: {}, subject: null,
        stackObject: { controllerSeatId: entry.controllerSeatId, sourceCardId: entry.sourceCardId },
        characteristicsOverride: { cardId: sourceCard.id, characteristics: sourceCharacteristics } },
      sourceCard, spellSeat, entry.spells)) continue
      for (const keyword of entry.keywords) {
        if (!sourceCharacteristics.keywords.some((existing) => existing.toLocaleLowerCase('en') === keyword.toLocaleLowerCase('en'))) {
          sourceCharacteristics.keywords = [...sourceCharacteristics.keywords, keyword]
        }
      }
    }
  }
  // B29: keywords the spell itself gained on the stack ("that spell gains deathtouch and lifelink"; ops/b29-ops.mjs).
  if (sourceCharacteristics && !sourcePermanent && stackObject?.kind === 'spell' && Array.isArray(stackObject.gainedKeywords)) {
    for (const keyword of stackObject.gainedKeywords) {
      if (!sourceCharacteristics.keywords.includes(keyword)) sourceCharacteristics.keywords = [...sourceCharacteristics.keywords, keyword]
    }
  }
  // P6.5E (Soulfire Grand Master): Instant and sorcery spells you control have lifelink.
  if (sourceCharacteristics && !sourcePermanent
    && (stackObject?.kind === 'spell' || /\b(?:Instant|Sorcery)\b/i.test(sourceCard?.type_line ?? ''))
    && /\b(?:Instant|Sorcery)\b/i.test(sourceCharacteristics.typeLine ?? sourceCard?.type_line ?? '')
    && Number.isSafeInteger(event.sourceControllerSeatId)
    && hasSoulfireInstantSorceryLifelink(seats, turnState, event.sourceControllerSeatId, cardHasRule, hasLostAllAbilities)) {
    if (!sourceCharacteristics.keywords.some((k) => k.toLocaleLowerCase('en') === 'lifelink')) {
      sourceCharacteristics.keywords = [...sourceCharacteristics.keywords, 'Lifelink']
    }
  }
  // P6.5F (Firesong and Sunspeaker): Red instant and sorcery spells you control have lifelink.
  if (sourceCharacteristics && sourceCard && !sourcePermanent
    && hasRedInstantSorceryLifelink(seats, turnState, event.sourceControllerSeatId, sourceCard, sourceCharacteristics, cardHasRule, hasLostAllAbilities)
    && !sourceCharacteristics.keywords.some((k) => k.toLocaleLowerCase('en') === 'lifelink')) {
    sourceCharacteristics.keywords = [...sourceCharacteristics.keywords, 'Lifelink']
  }
  // Protection prevents the damage, unless damage can't be prevented (DP1).
  const unpreventable = spec.cantBePrevented === true
    || targetWhippoorwill
    || damageCantBePrevented(turnState, { sourceCardId: sourceCard?.id, combatDamage: spec.combatDamage === true })
  const dmgSourceCharsForProtection = sourceCharacteristics && sourceCard
    && isGhostlyFlameColorlessDamageSource(seats, turnState, sourceCard, sourceCharacteristics, cardHasRule, hasLostAllAbilities)
    ? { ...sourceCharacteristics, colors: [] }
    : sourceCharacteristics
  if (targetCharacteristics && sourceCard && !unpreventable
    && isProtectedFromCard(targetCharacteristics, sourceCard, dmgSourceCharsForProtection, {
      seats, turnState, sourceSeatId: event.sourceControllerSeatId,
      sourceKind: sourcePermanent ? 'permanent' : stackObject?.kind === 'spell' ? 'spell' : 'ability',
    })) return undefined
  // P6.5F (Silhouette): prevent damage from spells/abilities targeting that creature this turn.
  if (targetCard && !unpreventable && isDamagePreventedBySilhouette(seats, turnState, replaced.event, stackObject)) {
    return undefined
  }
  // P6.5F (Wall of Shadows): prevent damage from creatures it's blocking.
  if (targetCard && !unpreventable && isWallOfShadowsBlockingDamagePrevented(seats, turnState, replaced.event, cardHasRule, hasLostAllAbilities)) {
    return undefined
  }
  // P6.4A (Bronze Horse): prevent all damage from spells targeting self while controller controls another creature.
  if (targetCard && !unpreventable && stackObject?.kind === 'spell'
    && cardHasRule(targetCard.card, 'preventDamageFromSpellsTargetingSelfIfOtherCreature', seats, turnState) === true) {
    const targetedSelf = stackObject.targetCardId === targetCard.card.id
      || (Array.isArray(stackObject.targets) && stackObject.targets.some((t) => t?.cardId === targetCard.card.id))
      || (Array.isArray(stackObject.instructions) && stackObject.instructions.some((inst) =>
        inst?.targetCardId === targetCard.card.id
        || inst?.secondTargetCardId === targetCard.card.id
        || (Array.isArray(inst?.targetCardIds) && inst.targetCardIds.includes(targetCard.card.id))))
    const controlsAnotherCreature = (targetCard.seat.battlefieldCards ?? []).some((p) => {
      if (p.id === targetCard.card.id) return false
      const c = deriveCardCharacteristics(p, turnState.continuousEffects ?? [], seats, turnState)
      return isCreature(p, c)
    })
    if (targetedSelf && controlsAnotherCreature) return undefined
  }
  // P6.5A (Chromatic Armor): prevent all damage to enchanted creature by sources of the last chosen color.
  if (targetCard && sourceCard && !unpreventable
    && hasChromaticArmorDamagePrevention(seats, turnState, targetCard.card, sourceCard, sourceCharacteristics, {
      cardHasRule,
      hasLostAllAbilities,
    })) {
    return undefined
  }
  // P6.5D (Sanwell, Avenger Ace): prevent all damage to Sanwell while an artifact creature you control is attacking.
  if (targetCard && !unpreventable
    && isSanwellDamagePrevented(targetCard.card, targetCard.seat, seats, turnState, cardHasRule, hasLostAllAbilities, deriveCardCharacteristics)) {
    return undefined
  }
  // P6.5E (Camel): as long as Camel is attacking, prevent all damage Deserts would deal to Camel and creatures banded with it.
  if (targetCard && sourceCard && !unpreventable
    && hasCamelDesertDamagePrevention(seats, turnState, targetCard.card, sourceCard, sourceCharacteristics, {
      cardHasRule,
      hasLostAllAbilities,
    })) {
    return undefined
  }
  const targetSeat = Number.isSafeInteger(replaced.event.targetSeatId)
    ? seats.find((seat) => seat.id === replaced.event.targetSeatId)
    : null
  // P6.5D (Shadowbane): prevent next damage from chosen source to you/your creatures; gain life if black source.
  if (!unpreventable && amount > 0 && sourceCard) {
    const sbHit = consumeShadowbaneShield(turnState, {
      damageSourceCardId: sourceCard.id,
      damageSourceExits: sourcePermanent ? (sourcePermanent.card.battlefieldExits ?? 0) : null,
      damageSourceColors: sourceCharacteristics?.colors ?? sourceCard.colors ?? [],
      targetSeatId: targetSeat?.id ?? null,
      targetPermanentControllerSeatId: targetCard?.seat?.id ?? null,
      targetIsCreature: Boolean(targetCard && isCreature(targetCard.card, targetCharacteristics)),
    })
    if (sbHit) {
      if (sbHit.gainLife) {
        const allowGainDecision = options.allowDecision === true && !turnState.pendingKeywordChoice
        const gained = changeLifeTotalForRules(seats, turnState, sbHit.controllerSeatId, amount, null, {},
          allowGainDecision ? { allowDecision: true } : {})
        if (gained?.pendingReplacementOrder) {
          const started = startLifeGainReplacementOrderViaEngine(seats, turnState, gained.pendingReplacementOrder, 'Shadowbane', events)
          if (started?.status === 'error') {
            const fallback = changeLifeTotalForRules(seats, turnState, sbHit.controllerSeatId, amount)
            if (Number.isSafeInteger(fallback)) events.push({ type: 'life-changed', seatId: sbHit.controllerSeatId, delta: fallback })
          }
        } else if (Number.isSafeInteger(gained)) {
          events.push({ type: 'life-changed', seatId: sbHit.controllerSeatId, delta: gained })
        }
      }
      return undefined
    }
  }
  // P6.5D (Absolute Virtue): player has protection from each of their opponents (prevents damage from opponent sources).
  if (targetSeat && !unpreventable
    && isProtectedPlayerFromSourceSeat(targetSeat.id, event.sourceControllerSeatId, seats, turnState, cardHasRule, hasLostAllAbilities)) {
    return undefined
  }
  if (targetSeat?.protectionFromEverything && !unpreventable
    && turnState.turnNumber >= targetSeat.protectionFromEverything.activeFromTurnNumber) return undefined
  if (targetSeat && sourceCard && !unpreventable) {
    const targetPlayerStatics = getPlayerStatics(seats, turnState, targetSeat.id)
    if ((targetPlayerStatics.protections ?? []).some((entry) =>
      matchesStructuredProtection(entry, sourceCard, dmgSourceCharsForProtection, {
        seats, turnState, sourceSeatId: event.sourceControllerSeatId, targetSeatId: targetSeat.id,
      }, { isCreature, hasCreatureSubtype, matchesObject }))) return undefined
  }
  // P6.5F (Soul Echo): replace damage to player by removing echo counters from Soul Echo.
  if (targetSeat && amount > 0) {
    const soulPrevented = applySoulEchoDamageReplacement(seats, turnState, { targetSeatId: targetSeat.id, amount }, events)
    if (soulPrevented > 0) {
      amount = Math.max(0, amount - soulPrevented)
      if (amount <= 0) return undefined
    }
  }
  const damageResult = applyRulesDamageToTarget(seats, turnState, {
    amount,
    sourceCard,
    sourceCharacteristics,
    targetCard,
    targetSeat,
    targetCharacteristics,
    events,
  })
  if (damageResult?.error) return damageResult.error
  if (!damageResult) return undefined
  // P6.5D (The Fallen): track opponents and planeswalkers dealt damage by a battlefield permanent this game.
  if (amount > 0 && sourcePermanent?.card) {
    recordFallenDamagedRecipient(turnState, sourcePermanent.card, targetSeat?.id ?? null, targetCard?.card ?? null, targetCharacteristics?.typeLine ?? null)
  }
  const source = sourcePermanent
  // TX4: a source that left the battlefield, as it last existed, gains its
  // last controller life (702.15b).
  const lifelinkSeatId = source?.seat.id
    ?? (departed ? departed.controllerSeatId ?? stackObject.controllerSeatId : spec.sourceCardSnapshot ? spec.sourceControllerSeatId
      : (stackObject?.kind === 'spell' || /\b(?:Instant|Sorcery)\b/i.test(sourceCard?.type_line ?? ''))
        && !sourcePermanent && Number.isSafeInteger(event.sourceControllerSeatId) ? event.sourceControllerSeatId : undefined)
  if (sourceCharacteristics && hasKeyword(sourceCharacteristics, 'Lifelink') && Number.isSafeInteger(lifelinkSeatId)) {
    const isSpellSrc = !sourcePermanent && (stackObject?.kind === 'spell'
      || /\b(?:Instant|Sorcery)\b/i.test(sourceCharacteristics?.typeLine ?? sourceCard?.type_line ?? ''))
    const p65fLifeSource = {
      controllerSeatId: event.sourceControllerSeatId,
      stackKind: isSpellSrc ? 'spell' : 'ability',
      cardSnapshot: sourceCard,
      fromLifelink: true,
    }
    const allowGainDecision = options.allowDecision === true && !turnState.pendingKeywordChoice
    const lifeGain = changeLifeTotalForRules(seats, turnState, lifelinkSeatId, amount, null, {}, {
      p65fLifeSource,
      ...(allowGainDecision ? { allowDecision: true } : {}),
    })
    if (lifeGain?.pendingReplacementOrder) {
      const started = startLifeGainReplacementOrderViaEngine(seats, turnState, lifeGain.pendingReplacementOrder, 'Lifelink', events)
      if (started?.status === 'error') {
        const fallback = changeLifeTotalForRules(seats, turnState, lifelinkSeatId, amount, null, {}, { p65fLifeSource })
        if (fallback === null) return 'The life gain amount exceeds the supported limit.'
        const lifeEvt = { type: 'life-changed', seatId: lifelinkSeatId, delta: fallback }
        if (fallback > 0 && isSpellSrc && (sourceCharacteristics?.colors ?? sourceCard?.colors ?? []).includes('W')) {
          Object.defineProperty(lifeEvt, 'p65fWhiteInstantOrSorcery', { value: true, enumerable: false, configurable: true })
        }
        events.push(lifeEvt)
      }
    } else {
      if (lifeGain === null) return 'The life gain amount exceeds the supported limit.'
      const lifeEvt = { type: 'life-changed', seatId: lifelinkSeatId, delta: lifeGain }
      if (lifeGain > 0 && isSpellSrc && (sourceCharacteristics?.colors ?? sourceCard?.colors ?? []).includes('W')) {
        Object.defineProperty(lifeEvt, 'p65fWhiteInstantOrSorcery', { value: true, enumerable: false, configurable: true })
      }
      events.push(lifeEvt)
    }
  }
  // The source's colors are for replacement conditions only, not the event.
  const { sourceColors: _sourceColors, ...dealtEvent } = replaced.event
  const excessDamage = damageResult.targetIsCreature
    ? (sourceCharacteristics && hasKeyword(sourceCharacteristics, 'Deathtouch') && amount > 1
      ? Math.max(excessCreatureDamage, amount - 1) : excessCreatureDamage)
    : excessPlaneswalkerDamage
  recordSourceDamageThisTurn(turnState, dealtEvent.sourceCardId, targetCard ? undefined : dealtEvent.targetSeatId, amount)
  const sourceIsSpell = !sourcePermanent && (sourceStackObject?.kind === 'spell'
    || /\b(?:Instant|Sorcery)\b/i.test(sourceCharacteristics?.typeLine ?? sourceCard?.type_line ?? ''))
  recordDamageEvent(turnState, {
    sourceCardId: dealtEvent.sourceCardId,
    ...(sourcePermanent || sourceCard ? { sourceExits: sourcePermanent ? (sourcePermanent.card.battlefieldExits ?? 0) : (sourceCard.battlefieldExits ?? 0) } : {}),
    sourceName: sourceCard?.name ?? '',
    sourceControllerSeatId: dealtEvent.sourceControllerSeatId,
    sourceTypeLine: sourceCharacteristics?.typeLine ?? sourceCard?.type_line ?? '',
    sourceColors: sourceCharacteristics?.colors ?? sourceCard?.colors ?? [],
    sourceIsCreature: dealtEvent.sourceIsCreature === true,
    sourceIsSpell,
    targetCardId: targetCard?.card.id,
    ...(targetCard ? { targetExits: targetCard.card.battlefieldExits ?? 0 } : {}),
    targetSeatId: targetCard ? undefined : dealtEvent.targetSeatId,
    targetControllerSeatId: targetCard?.seat.id,
    amount,
    combatDamage: false,
    excessDamage,
    targetIsCreatureOrPlaneswalker: Boolean(damageResult.targetIsCreature || isTargetPlaneswalker),
  })
  // `type` after the spread: the replaced event is still typed 'damage' (R3).
  const damageEvent = {
    ...dealtEvent,
    type: 'damage-dealt',
    amount,
    targetIsCreature: damageResult.targetIsCreature,
    ...(damageResult.targetIsCreature || isTargetPlaneswalker
      ? {
        targetControllerSeatId: targetCard.seat.id,
        excessDamage,
      }
      : {}),
  }
  if (sourceIsSpell) {
    if (stackObject?.kind === 'spell' && amount > 0 && damageResult.targetIsCreature === true
      && /\b(?:Instant|Sorcery)\b/i.test(stackObject.cardSnapshot?.type_line ?? '')
      && Array.isArray(stackObject.targets) && stackObject.targets.length === 1
      && stackObject.targets[0]?.cardId === targetCard?.card.id) {
      Object.defineProperty(damageEvent, 'imodaneSingleCreatureDamage', { value: true, enumerable: false, configurable: true })
    }
    if (turnState && Object.isExtensible(turnState) && stackObject?.kind === 'spell' && amount > 0 && /\bSorcery\b/i.test(stackObject.cardSnapshot?.type_line ?? '')) {
      const sym = Symbol.for('p63aSorceryDamageHistory')
      const cur = turnState[sym]?.turnNumber === turnState.turnNumber ? turnState[sym] : (turnState[sym] = { turnNumber: turnState.turnNumber, counts: {} })
      const prev = cur.counts[stackObject.id] ?? { id: stackObject.id, name: stackObject.cardSnapshot?.name ?? 'Sorcery', controllerSeatId: stackObject.controllerSeatId, damage: 0 }
      prev.damage += amount
      cur.counts[stackObject.id] = prev
    }
    Object.defineProperty(damageEvent, 'sourceIsSpell', { value: true, enumerable: false, configurable: true })
    // P6.3D: Imodane, the Pyrohammer — instant/sorcery spell targeting only a single creature dealt damage to that creature.
    if (stackObject?.kind === 'spell' && amount > 0 && targetCard && damageResult.targetIsCreature
      && /\b(?:Instant|Sorcery)\b/i.test(stackObject.cardSnapshot?.type_line ?? '')
      && stackObject.singleTargetedCreatureCardId === targetCard.card.id) {
      Object.defineProperty(damageEvent, 'imodaneSingleCreatureDamage', { value: true, enumerable: false, configurable: true })
    }
  }
  events.push(damageEvent)
  if (spec.tapTargetIfColorlessIfDamaged === true && targetCard
    && amount > 0 && isCreature(targetCard.card, targetCharacteristics)
    && targetCharacteristics.colors.length === 0) targetCard.card.rotation = 90
  return undefined
}
