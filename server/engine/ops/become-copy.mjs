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
import {
  applyAttachmentProfile,
  becomeCopyUntilEndOfTurnForRules,
  clearAttachedEquipmentModifiers,
  createEquipmentSourceCopyTokenForRules,
  createKeywordCopyToken as createKeywordCopyTokenForRules,
  getEquipmentAttachmentProfile,
} from '../../rules-permanents.mjs'
import { replaceTokenCreation } from '../../rules-state/rules-tokens.mjs'
import { activatedAbility, triggeredAbility } from '../ability-builders.mjs'
import { faceDownCopyValues, faceDownPermanent, upFaceValues } from '../copy-exceptions.mjs'
import { BINDING_NAME, OBJECT_SET, resolveObjects, seatedLiveSeats } from '../refs.mjs'
import { arrayOf, boolean, integer, json, literal, optional, string } from '../schema.mjs'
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

function run(helper, ctx, step, instruction) {
  const error = helper(ctx.seats, ctx.turnState, ctx.stackObject, instruction, ctx.events)
  return error ? step.error ?? error : undefined
}

// Create a token copy of the Equipment that granted this ability.
export const copyGrantingEquipment = defineOp({
  op: 'copyGrantingEquipment',
  fields: {},
  execute: (ctx, step) => run(createEquipmentSourceCopyTokenForRules, ctx, step, {}),
  describe: () => 'copy the Equipment',
})

// The source becomes a copy of a permanent until end of turn.
export const becomeCopyUntilEndOfTurn = defineOp({
  op: 'becomeCopyUntilEndOfTurn',
  fields: { card: string({ maxLength: 64 }), retainActivatedAbilityId: optional(literal('mizzium-transreliquat-copy')) },
  execute: (ctx, step) => run(becomeCopyUntilEndOfTurnForRules, ctx, step, { targetCardId: step.card,
    ...(step.retainActivatedAbilityId ? { retainActivatedAbilityId: step.retainActivatedAbilityId } : {}) }),
  describe: () => 'become a copy until end of turn',
})

const CREATURE_CARD = /\b(?:Creature)\b/i
// V3: Squad also copies a noncreature permanent card (Endless Foot Assault): `anyPermanent`.
const PERMANENT_CARD = /\b(?:Creature|Enchantment|Artifact)\b/i
const LEGENDARY = /\bLegendary\b\s*/i

export const createKeywordCopyToken = defineOp({
  op: 'createKeywordCopyToken',
  fields: {
    count: optional(integer({ min: 1, max: 20 })),
    anyPermanent: optional(boolean()),
    power: optional(string({ maxLength: 8 })),
    toughness: optional(string({ maxLength: 8 })),
    addSubtype: optional(string({ maxLength: 40 })),
    colors: optional(arrayOf(literal('W', 'U', 'B', 'R', 'G'), { max: 5 })),
    // Encore: one token per opponent that attacks that opponent this turn if
    // able, with haste, sacrificed at the next end step.
    encore: optional(boolean()),
    // Myriad: one token per other opponent than the defending player,
    // attacking that opponent, nonlegendary.
    myriadDefendingSeatId: optional(integer({ min: 0, max: 64 })),
    // Myriad, one opponent at a time ("you may create a token that's a copy of this creature that's tapped and attacking that player or a
    // planeswalker they control"): the binding holding the opponent ({ seatId }) and, optionally, the binding holding the chosen
    // planeswalker of theirs ([{ cardId }]). The token keeps Legendary (it is an exact copy).
    myriadOpponent: optional(string({ maxLength: 40, pattern: /^[A-Za-z][A-Za-z0-9_]{0,39}$/ })),
    myriadWalker: optional(string({ maxLength: 40, pattern: /^[A-Za-z][A-Za-z0-9_]{0,39}$/ })),
  },
  execute(ctx, step) {
    const { seats, turnState, stackObject, events } = ctx
    const seat = seats.find((item) => item.id === stackObject.controllerSeatId && !item.isEliminated)
    const source = stackObject.cardSnapshot
    if (!seat || !source || !(step.anyPermanent === true ? PERMANENT_CARD : CREATURE_CARD).test(source.type_line ?? '')) {
      return step.error ?? 'This ability requires a creature-card copy.'
    }
    // R45: "if one or more tokens would be created" (Doubling Season, Peregrin Took) applies to these copies as to any token: how many are
    // made instead of `amount`. Tokens made for several opponents at once are one creation.
    const frontTypes = source.type_line.split('//', 1)[0].trim()
    const replacedCount = (amount) => replaceTokenCreation(seats, turnState, stackObject, { seatId: seat.id, amount,
      typeLine: `Token ${frontTypes}${step.addSubtype && !frontTypes.includes(step.addSubtype) ? `${frontTypes.includes('—') ? '' : ' —'} ${step.addSubtype}` : ''}` }, events)
    // The tokens for each of `opponents`, the added ones shared out in the same order.
    const eachOpponent = (opponents) => Array.from({ length: replacedCount(opponents.length) }, (_, index) => opponents[index % opponents.length])
    const liveSeated = seatedLiveSeats(ctx)
    if (step.myriadOpponent !== undefined) {
      const opponentSeatId = [ctx.bindings[step.myriadOpponent]].flat()[0]?.seatId
      const opponent = liveSeated.find((item) => item.id === opponentSeatId)
      if (!opponent || opponent.id === seat.id) return undefined
      const walkerId = step.myriadWalker === undefined ? undefined : [ctx.bindings[step.myriadWalker]].flat()[0]?.cardId
      const walker = typeof walkerId === 'string'
        ? (opponent.battlefieldCards ?? []).find((card) => card.id === walkerId && /\bPlaneswalker\b/i.test(card.type_line ?? ''))
        : undefined
      turnState.attackers ??= []
      for (let made = replacedCount(1); made > 0; made -= 1) {
        const result = createKeywordCopyTokenForRules(seats, seat, source, turnState, events)
        if (!result.ok) return result.error
        result.token.rotation = 90
        result.token.myriadTokenTurnNumber = turnState.turnNumber
        turnState.attackers.push({ cardId: result.token.id, defenderSeatId: opponent.id, ...(walker ? { defenderCardId: walker.id } : {}) })
      }
      return undefined
    }
    if (step.myriadDefendingSeatId !== undefined) {
      const defendingSeat = seats.find((item) => item.id === step.myriadDefendingSeatId)
      if (!defendingSeat || defendingSeat.id === seat.id) return step.error ?? 'Myriad requires a defending opponent.'
      turnState.attackers ??= []
      for (const opponent of eachOpponent(liveSeated.filter((item) => item.id !== seat.id && item.id !== defendingSeat.id))) {
        const result = createKeywordCopyTokenForRules(seats, seat, source, turnState, events)
        if (!result.ok) return result.error
        result.token.type_line = result.token.type_line.replace(LEGENDARY, '')
        result.token.rotation = 90
        result.token.myriadTokenTurnNumber = turnState.turnNumber
        turnState.attackers.push({ cardId: result.token.id, defenderSeatId: opponent.id })
      }
      return undefined
    }
    if (step.encore) {
      // 702.141a: each token "attacks that opponent this turn if able": it is
      // created untapped and not attacking, with an attack requirement naming
      // that opponent (combat-rules checks it when attackers are declared).
      for (const opponent of eachOpponent(liveSeated.filter((item) => item.id !== seat.id))) {
        const result = createKeywordCopyTokenForRules(seats, seat, source, turnState, events, { encore: true })
        if (!result.ok) return result.error
        result.token.mustAttackThisTurnTurnNumber = turnState.turnNumber
        result.token.mustAttackSeatId = opponent.id
      }
      return undefined
    }
    const overrides = {
      ...(step.power !== undefined ? { power: step.power } : {}),
      ...(step.toughness !== undefined ? { toughness: step.toughness } : {}),
      ...(step.addSubtype !== undefined ? { addSubtype: step.addSubtype } : {}),
      ...(step.colors !== undefined ? { colors: step.colors } : {}),
    }
    for (let made = replacedCount(step.count ?? 1); made > 0; made -= 1) {
      const result = createKeywordCopyTokenForRules(seats, seat, source, turnState, events, overrides)
      if (!result.ok) return result.error
    }
    return undefined
  },
  describe: () => 'create a token copy of this card',
})
