// CL1, BC1: "<permanent> becomes a copy of <permanent or card>" (rule 707.2,
// 707.9b), for good or with a duration: each permanent of `objects` (the
// ability's source without it) takes the copiable values of `card` (an id) or
// of the card bound to `cardFrom`: a permanent on the battlefield, else a card
// in another zone, else the permanent as it last existed (608.2h).
//
// The copiable values are the copied permanent's printed values, or the
// values it copied itself (707.3): its card fields, which a permanent copy
// overwrites (as a spell entering as a copy does, Sculpting Steel), so the
// definitions the engine finds for the card are the copied card's. Counters,
// damage, tapped state, attachments and other effects stay with the source;
// they apply on top of the copy. The source's own values come back when it
// leaves the battlefield, or the ones before when the duration ends
// (card-copy.mjs).
//
// `withThisAbility`: the copy also has the ability that made it a copy (its
// exception is part of the copiable values: a copy of the copy has it too,
// 707.9b). `name` and `exceptions` (card-copy.mjs, applyCopyExceptions):
// "except its name is ..., it's 4/4, it has flying, it isn't legendary";
// `addTriggers` and `addActivated` (imported abilities): "except it has '...'".
//
// Nothing happens when either permanent is gone, when the source would copy
// itself, or when the copied permanent's copiable values aren't its card
// fields (one with a layer-1 copy effect of another kind). Of a face-down or
// a transformed permanent, the side that is up is copied (copied-face.mjs).

import { findBattlefieldCard } from '../../rules-characteristics.mjs'
import {
  getCardActivatedAbilityDefinition,
  getCardLandRulesDefinitions,
  getCardRuleDefinition,
  getCardRuleStatics,
  getCardTriggers,
  getCopiedTriggers,
} from '../../card-rules.mjs'
import { addCopyLayer, applyCopyExceptions, COPY_ATTACHED_PROFILE_FIELDS, copyExceptionsOk, getSculptingSteelOriginalCharacteristics,
  SCULPTING_STEEL_COPY_FIELDS } from '../../card-rules/card-copy.mjs'
import { applyAttachmentProfile, clearAttachedEquipmentModifiers, getEquipmentAttachmentProfile } from '../../rules-permanents.mjs'
import { activatedAbility, triggeredAbility } from '../ability-builders.mjs'
import { faceDownCopyValues, faceDownPermanent, upFaceValues } from '../copy-exceptions.mjs'
import { BINDING_NAME, OBJECT_SET, resolveObjects } from '../refs.mjs'
import { boolean, json, literal, optional, string } from '../schema.mjs'
import { defineOp } from './define.mjs'


function copiableFromFields(seats, turnState, card) {
  if (card.isFlipped === true || Number.isSafeInteger(card.specializeFaceIndex)) return false
  return !(turnState.continuousEffects ?? []).some((effect) => effect.layer === 'copy' && effect.targetCardId === card.id)
}

// The triggered abilities with this op and `withThisAbility`: "this ability"
// (printed, or kept by an earlier copy).
const THIS_ABILITY = /"op":"becomeCopy".*"withThisAbility":true|"withThisAbility":true.*"op":"becomeCopy"/
function thisAbility(card) {
  return [...getCardTriggers(card), ...getCopiedTriggers(card)].filter((trigger) => THIS_ABILITY.test(JSON.stringify(trigger)))
}
function thisActivatedAbility(card, seats) {
  return (getCardActivatedAbilityDefinition(card, seats, { includeSuppressed: true })?.activatedAbilities ?? [])
    .filter((ability) => THIS_ABILITY.test(JSON.stringify(ability)))
}

const compiled = (abilities, kind, compile) => (abilities ?? []).flatMap((ability) => {
  try { return ability?.kind === kind ? compile(ability) : [] } catch { return [] }
})

// The object whose copiable values are taken.
function copiedObject(ctx, step) {
  const entry = step.cardFrom === undefined ? undefined : [ctx.bindings?.[step.cardFrom]].flat()[0]
  const cardId = step.sacrificedForCost === true
    ? (ctx.stackObject?.paidCosts ?? []).find((paid) => paid?.kind === 'sacrifice' && paid.cards?.length)?.cards[0].id
    // B22: the permanent exiled to pay the ability's cost ("becomes a copy of the exiled creature").
    : step.exiledForCost === true
    ? (ctx.stackObject?.paidCosts ?? []).find((paid) => paid?.kind === 'exilePermanent' && paid.cards?.length)?.cards[0].id
    : step.cardFrom === undefined ? step.card : entry?.cardId ?? entry?.value
  if (typeof cardId !== 'string') return null
  const permanent = findBattlefieldCard(ctx.seats, cardId)
  if (permanent) return permanent.card
  if (step.anyZone === 'lastKnown') {
    return (ctx.turnState.lastKnownInformation ?? []).findLast((known) => known.cardId === cardId)?.card ?? null
  }
  // A target or a choice on the battlefield that is gone has nothing to copy.
  if (step.anyZone !== 'card') return null
  return ctx.seats.flatMap((seat) => [...(seat.graveyardCards ?? []), ...(seat.exileCards ?? []), ...(seat.handCards ?? []),
    ...(seat.mainDeck ?? [])]).find((card) => card.id === cardId) ?? null
}

function becomeCopyOf(ctx, step, card, seat, original) {
  const { seats, turnState } = ctx
  const kept = step.withThisAbility === true ? thisAbility(card) : []
  const keptActivated = step.withThisAbility === true ? thisActivatedAbility(card, seats) : []
  const copiedExceptions = (original.copiedTriggeredAbilities ?? []).filter((trigger) => trigger.granted !== true)
  const rule = getCardRuleDefinition(original)
  const statics = getCardRuleStatics(original)
  const activated = getCardActivatedAbilityDefinition(original, seats, { includeSuppressed: true })?.activatedAbilities ?? []
  const land = getCardLandRulesDefinitions(original)
  // A transformed permanent's back face: its abilities are found with both faces, its values are the one face's.
  const up = upFaceValues(original)
  if (original.isTransformed === true) copiedExceptions.push(...getCardTriggers(original))
  const definitionName = original.copiedDefinitionName ?? (step.name !== undefined ? original.name : undefined)
  addCopyLayer(card, step.duration === 'untilEndOfTurn' ? { turnNumber: turnState.turnNumber }
    : step.duration === 'untilYourNextTurn' ? { seatId: ctx.stackObject.controllerSeatId }
      // A14: "for as long as that creature remains tapped" (engine/a14-additive.mjs ends it).
      : step.duration === 'whileCopiedTapped' ? { whileTappedCardId: original.id, exits: original.battlefieldExits ?? 0 }
        : step.duration === 'untilTurnedFaceDown' ? { untilTurnedFaceDown: true } : undefined, () => {
    // The source's own values, once (a copy of a copy keeps the first ones).
    if (card.sculptingSteelCopied !== true || !card.sculptingSteelOriginalCharacteristics) {
      card.sculptingSteelOriginalCharacteristics = getSculptingSteelOriginalCharacteristics(card)
      card.becameCopyOriginalTriggers = Object.hasOwn(card, 'copiedTriggeredAbilities')
        ? structuredClone(card.copiedTriggeredAbilities) : null
    }
    for (const field of SCULPTING_STEEL_COPY_FIELDS) {
      if (Object.hasOwn(up, field)) card[field] = structuredClone(up[field])
      else delete card[field]
    }
    card.copiedActivatedAbilities = [...structuredClone(activated), ...structuredClone(keptActivated),
      ...compiled(step.addActivated, 'activated', activatedAbility)]
    if (rule) card.copiedCardRuleDefinition = structuredClone(rule)
    else delete card.copiedCardRuleDefinition
    card.copiedCardRuleStatics = statics
    if (Array.isArray(land) && land.some(Boolean)) card.copiedCardLandRulesDefinitions = land
    else delete card.copiedCardLandRulesDefinitions
    if (definitionName !== undefined) card.copiedDefinitionName = definitionName
    else delete card.copiedDefinitionName
    applyCopyExceptions(card, step.exceptions)
    if (step.name !== undefined) card.name = step.name
    // Triggered abilities an effect granted the source stay with it.
    const granted = (card.copiedTriggeredAbilities ?? []).filter((trigger) => trigger.granted === true)
    const triggers = [...granted, ...copiedExceptions, ...kept, ...compiled(step.addTriggers, 'triggered', triggeredAbility)]
      .map((trigger) => structuredClone(trigger))
    if (triggers.length > 0) card.copiedTriggeredAbilities = triggers
    else delete card.copiedTriggeredAbilities
    card.sculptingSteelCopied = true
    if (typeof card.attachedToCardId === 'string') {
      const host = findBattlefieldCard(seats, card.attachedToCardId)
      if (host) {
        clearAttachedEquipmentModifiers(seats, card)
        for (const field of COPY_ATTACHED_PROFILE_FIELDS) delete card[field]
        applyAttachmentProfile(card, getEquipmentAttachmentProfile(card), host.card)
      }
    }
  })
  ctx.events.push({ type: 'permanent-copied', cardId: card.id, targetCardId: original.id, seatId: seat.id,
    cardName: card.name })
}

export const becomeCopy = defineOp({
  op: 'becomeCopy',
  fields: {
    card: optional(string({ maxLength: 64 })),
    cardFrom: optional(BINDING_NAME),
    // The permanent sacrificed to pay the ability's cost.
    sacrificedForCost: optional(boolean()),
    // B22: the permanent exiled to pay the ability's cost (with `anyZone: 'card'`: the card in exile).
    exiledForCost: optional(literal(true)),
    // The copied object is a card in any zone ('card'), or a permanent that may
    // have left the battlefield ('lastKnown', 608.2h).
    anyZone: optional(literal('card', 'lastKnown')),
    objects: optional(OBJECT_SET),
    duration: optional(literal('untilEndOfTurn', 'untilYourNextTurn', 'whileCopiedTapped', 'untilTurnedFaceDown')),
    withThisAbility: optional(boolean()),
    name: optional(string({ maxLength: 100 })),
    exceptions: optional(json({ maxLength: 2000 })),
    addTriggers: optional(json({ maxLength: 20000 })),
    addActivated: optional(json({ maxLength: 20000 })),
  },
  execute(ctx, step) {
    const { seats, turnState } = ctx
    const original = copiedObject(ctx, step)
    if (!original || !copyExceptionsOk(step.exceptions) || !copiableFromFields(seats, turnState, original)) return undefined
    const subjects = resolveObjects(ctx, step.objects ?? { source: true })
    // Every subject copies the values the object has now.
    const values = faceDownPermanent(original) ? faceDownCopyValues(original) : structuredClone(original)
    for (const { card, seat } of subjects) {
      // A subject that is face down or transformed itself keeps its own state (the copy would show under it).
      if (card.id === original.id || faceDownPermanent(card) || card.isTransformed === true || !copiableFromFields(seats, turnState, card)) continue
      becomeCopyOf(ctx, step, card, seat, values)
    }
    return undefined
  },
  describe: () => 'become a copy of a permanent',
})
