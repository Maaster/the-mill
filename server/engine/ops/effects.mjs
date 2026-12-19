import { lowerGrantedManaInstructions } from '../mana-ability-helpers.mjs'
import { randomUUID } from 'node:crypto'
import { deriveCardCharacteristics, findBattlefieldCard } from '../../rules-characteristics.mjs'
import { getCounterAmount } from '../../rules-state/rules-counters.mjs'
import { getRuntimeArray } from '../../rules-state.mjs'
import { activatedAbility, triggeredAbility } from '../ability-builders.mjs'
import { QUANTITY, evaluateQuantity } from '../quantities.mjs'
import { BINDING_NAME, OBJECT_SET, PLAYER_REF, liveSourceEntry, resolveObjects, resolvePlayers } from '../refs.mjs'
import { arrayOf, boolean, integer, json, literal, object, optional, string, union } from '../schema.mjs'
import { copiableCharacteristics } from '../copy-exceptions.mjs'
import { defineOp } from './define.mjs'
import { lastAttachmentsOfSource } from '../source-object.mjs'

// Continuous effects (power/toughness, keywords, types, colors, abilities)
// with a duration.

const KEYWORD = string({ maxLength: 64, pattern: /^[A-Za-z][A-Za-z' -]{0,63}$/ })
const COLOR = literal('W', 'U', 'B', 'R', 'G')
// MY3: whileSourceTapped, "for as long as <this> remains tapped" (it ends when
// the source untaps or leaves the battlefield).
const DURATION = literal('untilEndOfTurn', 'untilEndOfCombat', 'untilControllerNextTurn', 'permanent',
  'whileSourceOnBattlefield', 'whileSourceTapped', 'whileYouControlSource', 'whileTargetHasCounter',
  // B19: "until this card is cast from exile" (server/engine/mana-abilities.mjs).
  'untilSourceCastFromExile',
  // A14: "until the end of your next upkeep" (ends as its controller's upkeep of a later turn ends; combat-rules.mjs).
  'untilEndOfYourNextUpkeep', 'untilYourNextUpkeep')

// The durations that end as the source leaves the battlefield: they are about this object only (611.2b, 400.7).
const SOURCE_DURATIONS = ['whileSourceOnBattlefield', 'whileSourceTapped', 'whileYouControlSource', 'whileSourceAttachedToTarget']
export function sourceObjectFields(ctx, { duration, sourceCardId }) {
  const entry = SOURCE_DURATIONS.includes(duration) && sourceCardId === ctx.stackObject.sourceCardId ? liveSourceEntry(ctx) : null
  return entry ? { sourceExits: entry.card.battlefieldExits ?? 0 } : {}
}

function pushEffect(ctx, effect) {
  getRuntimeArray(ctx.turnState, 'continuousEffects').push({
    ...effect,
    ...sourceObjectFields(ctx, effect),
    id: randomUUID(),
    timestamp: ctx.turnState.nextEffectTimestamp ?? 1,
  })
  ctx.turnState.nextEffectTimestamp = (ctx.turnState.nextEffectTimestamp ?? 1) + 1
}

function integerOrUndefined(ctx, quantity) {
  return quantity === undefined ? undefined : evaluateQuantity(ctx, quantity)
}

const CREATURE_TYPE_VALUE = /^[A-Z][A-Za-z' -]{0,39}$/

function validAmounts(...values) {
  return values.every((value) => value === undefined || Number.isSafeInteger(value))
}

// Structured form: change the characteristics of each object in the set.
// Amounts are evaluated once, on resolution, and the affected objects are
// fixed then (rule 611.2c). Each change becomes one continuous effect in the
// stored shape.
function modifyObjects(ctx, step) {
  const changes = []
  const power = integerOrUndefined(ctx, step.power)
  const toughness = integerOrUndefined(ctx, step.toughness)
  if (!validAmounts(power, toughness)) return 'The power/toughness change is invalid.'
  if (power !== undefined || toughness !== undefined) {
    changes.push({ layer: 'powerToughnessModify', operation: { type: 'modifyPowerToughness',
      ...(power !== undefined ? { power } : {}), ...(toughness !== undefined ? { toughness } : {}) } })
  }
  const basePower = integerOrUndefined(ctx, step.basePower)
  const baseToughness = integerOrUndefined(ctx, step.baseToughness)
  if (!validAmounts(basePower, baseToughness)) return 'The base power/toughness is invalid.'
  if (basePower !== undefined || baseToughness !== undefined) {
    changes.push({ layer: 'powerToughnessSet', operation: { type: 'setPowerToughness',
      ...(basePower !== undefined ? { power: basePower } : {}),
      ...(baseToughness !== undefined ? { toughness: baseToughness } : {}) } })
  }
  if (typeof step.setName === 'string' && step.setName.length > 0) {
    changes.push({ layer: 'text', operation: { type: 'setName', name: step.setName } })
  }
  if (step.replaceCardTypes === true && step.addCardTypes?.length) {
    changes.push({ layer: 'type', operation: { type: 'replaceCardTypes', cardTypes: [...step.addCardTypes],
      subtypes: [...(step.addSubtypes ?? [])], keepFittingSubtypes: true } })
  }
  for (const cardType of step.replaceCardTypes === true ? [] : step.addCardTypes ?? []) {
    changes.push({ layer: 'type', operation: { type: 'addCardType', cardType } })
  }
  // B29: "isn't an artifact" (layer 4).
  if (step.removeCardTypes?.length) changes.push({ layer: 'type', operation: { type: 'removeCardTypes', cardTypes: [...step.removeCardTypes] } })
  if (step.allCreatureTypes === true) changes.push({ layer: 'type', operation: { type: 'addAllCreatureTypes' } })
  if (step.loseCreatureTypes === true) changes.push({ layer: 'type', operation: { type: 'removeCreatureTypes' } })
  // AN5: "becomes a Vampire in addition to its other types" (layer 4).
  for (const subtype of step.replaceCardTypes === true ? [] : step.addSubtypes ?? []) {
    changes.push({ layer: 'type', operation: { type: 'addSubtype', subtype } })
  }
  // A6G: "isn't a Human" (layer 4).
  if (step.removeSubtypes?.length) {
    changes.push({ layer: 'type', operation: { type: 'removeSubtypes', subtypes: [...step.removeSubtypes] } })
  }
  // CR5: "becomes the creature type of your choice": it loses its other
  // creature types and has the creature type a chooseName step bound
  // (205.1b; layer 4). Nothing happens without a chosen type.
  if (step.creatureTypeFrom !== undefined) {
    const named = ctx.bindings?.[step.creatureTypeFrom]?.value
    // As the type line writes it ("elf" is chosen as "Elf").
    const chosen = typeof named === 'string'
      ? named.trim().replace(/\s+/g, ' ').replace(/(^|[ -])([a-z])/g, (_, gap, letter) => `${gap}${letter.toUpperCase()}`) : null
    if (!chosen || !CREATURE_TYPE_VALUE.test(chosen)) return undefined
    changes.push({ layer: 'type', operation: { type: 'removeCreatureTypes' } })
    changes.push({ layer: 'type', operation: { type: 'addSubtype', subtype: chosen } })
  }
  for (const supertype of step.addSupertypes ?? []) {
    changes.push({ layer: 'type', operation: { type: 'addSupertype', supertype } })
  }
  for (const supertype of step.removeSupertypes ?? []) {
    changes.push({ layer: 'type', operation: { type: 'removeSupertype', supertype } })
  }
  if (typeof step.setBasicLandSubtype === 'string') {
    changes.push({ layer: 'type', operation: { type: 'setBasicLandSubtype', subtype: step.setBasicLandSubtype } })
  }
  if (step.setBasicLandSubtypes?.length) {
    changes.push({ layer: 'type', operation: { type: 'setBasicLandSubtypes', subtypes: [...step.setBasicLandSubtypes] } })
  }
  if (step.loseAllLandTypes === true) changes.push({ layer: 'type', operation: { type: 'loseAllLandTypes' } })
  if (step.allLandTypes === true) changes.push({ layer: 'type', operation: { type: 'addAllLandTypes' } })
  if (step.assignsDamageByToughness === true) changes.push({ layer: 'ability', operation: { type: 'assignCombatDamageByToughness' } })
  // O19: "creatures with toughness greater than their power assign combat damage equal to their toughness" (the combat damage step checks each).
  if (step.assignsDamageByToughness === 'ifToughnessGreaterThanPower') {
    changes.push({ layer: 'ability', operation: { type: 'assignCombatDamageByToughness', ifToughnessGreaterThanPower: true } })
  }
  // P1: "assign its combat damage as though it weren't blocked" until end of turn (layer 6).
  if (step.assignsDamageAsUnblocked === true) {
    changes.push({ layer: 'ability', operation: { type: 'assignCombatDamageAsUnblocked' } })
  }
  if (step.additionalTriggers === true) {
    changes.push({ layer: 'ability', operation: { type: 'additionalTriggers' } })
  }
  if (step.removeKeywordPrefix !== undefined) {
    changes.push({ layer: 'ability', operation: { type: 'removeKeywordPrefix', keywordPrefix: step.removeKeywordPrefix } })
  }
  if (step.loseAllAbilities === true) changes.push({ layer: 'ability', operation: { type: 'removeAllAbilities' } })
  if (step.grantAbilities?.length) {
    changes.push({ layer: 'ability', operation: {
      type: 'grantAbilities',
      // B19: a granted mana ability's `addMana` lowered as definitions lower it (engine/mana-abilities.mjs).
      activatedAbilities: step.grantAbilities.filter((granted) => granted.kind === 'activated').map((granted) => lowerGrantedManaInstructions(activatedAbility(granted))),
      triggeredAbilities: step.grantAbilities.filter((granted) => granted.kind === 'triggered').flatMap(triggeredAbility),
    } })
  }
  if (step.addProtection?.length || step.protectionFromPlayer !== undefined || step.protectionColorFrom !== undefined) {
    const protections = [...(step.addProtection ?? []).map((spec) => structuredClone(spec))]
    if (step.protectionFromPlayer !== undefined) {
      const [player] = resolvePlayers(ctx, step.protectionFromPlayer)
      if (player) protections.push({ kind: 'player', seatId: player.id })
    }
    if (step.protectionColorFrom !== undefined) {
      const bound = ctx.bindings?.[step.protectionColorFrom]
      const val = Array.isArray(bound) ? bound[0]?.value : bound?.value
      if (typeof val === 'string' && val.length > 0) protections.push(val.toLocaleLowerCase('en'))
    }
    if (protections.length > 0) {
      changes.push({ layer: 'ability', controllerSeatId: ctx.stackObject.controllerSeatId,
        operation: { type: 'addProtection', protections } })
    }
  }
  if (step.addHexproofFrom?.length || step.hexproofColorFrom !== undefined) {
    const qualities = [...(step.addHexproofFrom ?? [])]
    if (step.hexproofColorFrom !== undefined) {
      const bound = ctx.bindings?.[step.hexproofColorFrom]
      const val = Array.isArray(bound) ? bound[0]?.value : bound?.value
      if (typeof val === 'string' && val.length > 0) qualities.push(val.toLocaleLowerCase('en'))
    }
    if (qualities.length > 0) {
      changes.push({ layer: 'ability', operation: { type: 'addHexproofFrom', qualities } })
    }
  }
  if (step.removeProtection === true) {
    changes.push({ layer: 'ability', operation: { type: 'removeAllProtection' } })
  }
  if (step.cantBeActivated === true) changes.push({ layer: 'ability', operation: { type: 'prohibitActivation' } })
  if (step.addKeywords?.length) {
    changes.push({ layer: 'ability', operation: { type: 'addKeywords', keywords: [...step.addKeywords],
      ...(step.keywordsAsAbilities === true ? { asAbility: true } : {}) } })
  }
  // A6G: granted numeric keyword values (e.g. Toxic 1 on Aspirant's Ascent).
  if (step.keywordValues && typeof step.keywordValues === 'object' && !Array.isArray(step.keywordValues)) {
    for (const [keyword, value] of Object.entries(step.keywordValues)) {
      if (typeof keyword === 'string' && keyword.length > 0 && Number.isSafeInteger(value) && value >= 1 && value <= 99) {
        changes.push({ layer: 'ability', operation: { type: 'addKeyword', keyword, value } })
      }
    }
  }
  for (const keyword of step.removeKeywords ?? []) {
    changes.push({ layer: 'ability', operation: { type: 'removeKeyword', keyword } })
  }
  if (step.setColors) {
    changes.push({ layer: 'color', operation: { type: 'setColors', colors: [...step.setColors] } })
  }
  // CX1: "becomes <color> in addition to its other colors" (layer 5), after a
  // setColors of the same resolution ("the color or colors of your choice").
  if (step.addColors?.length) {
    changes.push({ layer: 'color', operation: { type: 'addColors', colors: [...step.addColors] } })
  }
  if (step.blockerRestrictions) {
    changes.push({ layer: 'ability', operation: { type: 'restrictBlockers', ...structuredClone(step.blockerRestrictions) } })
  }
  if (step.logGroup === true) {
    const memberCardIds = resolveObjects(ctx, step.objects).map((e) => e.card.id)
    if (memberCardIds.length > 0) {
      changes.push({ layer: 'ability', operation: { type: 'logGroup', groupId: randomUUID(), memberCardIds } })
    }
  }
  // CB2 / P6.4E: "can block an additional creature [or N additional creatures] this turn".
  if (step.canBlockAdditional === true || (Number.isSafeInteger(step.canBlockAdditional) && step.canBlockAdditional >= 1)) {
    const count = step.canBlockAdditional === true ? 1 : step.canBlockAdditional
    changes.push({ layer: 'ability', operation: { type: 'allowAdditionalBlock', ...(count > 1 ? { count } : {}) } })
  }
  // RV31: "can't be the target of spells or abilities your opponents control" ("your" is
  // the controller of this effect, not of the object: Vines of Vastwood on an opponent's creature).
  if (step.cantBeTargetedByOpponents === true) {
    changes.push({ layer: 'ability', controllerSeatId: ctx.stackObject.controllerSeatId,
      operation: { type: 'restrictTargeting', opponentsOnly: true } })
  }
  if (step.cantBeTargetedBy && typeof step.cantBeTargetedBy === 'object') {
    const by = step.cantBeTargetedBy
    changes.push({ layer: 'ability', controllerSeatId: ctx.stackObject.controllerSeatId,
      operation: {
        type: 'restrictTargeting',
        ...(by.opponents === true ? { opponentsOnly: true } : {}),
        ...(by.only ? { only: by.only } : {}),
        ...(by.sources ? { sourceFilter: structuredClone(by.sources) } : {}),
      } })
  }
  // ET8: "can block any number of creatures this turn".
  if (step.canBlockAnyNumber === true) {
    changes.push({ layer: 'ability', operation: { type: 'allowAnyNumberOfBlocks' } })
  }
  // PT1: "switch its power and toughness" (layer 7d, after every other
  // power/toughness change: 613.4d).
  if (step.switchPowerToughness === true) {
    changes.push({ layer: 'powerToughnessSwitch', operation: { type: 'switchPowerToughness' } })
  }
  if (step.copyOf !== undefined) {
    const original = findBattlefieldCard(ctx.seats, step.copyOf)?.card
      ?? ctx.seats.flatMap((seat) => [...(seat.exileCards ?? []), ...(seat.graveyardCards ?? []),
        ...(seat.handCards ?? [])]).find((card) => card.id === step.copyOf)
    if (!original) return undefined
    const copied = copiableCharacteristics(ctx.seats, ctx.turnState, original)
    changes.push({ layer: 'copy', controllerSeatId: ctx.stackObject.controllerSeatId,
      operation: { type: 'copyCharacteristics', typeLine: copied.typeLine, power: copied.power ?? 0,
        toughness: copied.toughness ?? 0, colors: copied.colors ?? [], keywords: copied.keywords ?? [] } })
  }
  const duration = step.duration ?? 'untilEndOfTurn'
  // RV42S (611.2b, 400.7): "for as long as <this> remains on the battlefield"
  // does nothing if the source already left (or flickered into a new object).
  if (duration === 'whileSourceOnBattlefield' && !liveSourceEntry(ctx)) return undefined
  // MY3: "for as long as <this> remains tapped" does nothing if the source is
  // already untapped or gone (611.2b).
  if (duration === 'whileSourceTapped' && liveSourceEntry(ctx)?.card.rotation !== 90) return undefined
  // O21E: "for as long as you control <this>": nothing happens if you don't control it already.
  if (duration === 'whileYouControlSource'
    && liveSourceEntry(ctx)?.seat.id !== ctx.stackObject.controllerSeatId) return undefined
  if (duration === 'whileTargetHasCounter' && typeof step.counterType !== 'string') return step.error ?? 'A counter duration needs the counter type.'
  for (const { card } of resolveObjects(ctx, step.objects)) {
    if (duration === 'whileTargetHasCounter' && getCounterAmount(card, step.counterType) <= 0) continue
    if (typeof step.unlessAlreadyGrantedLabel === 'string' && (ctx.turnState.continuousEffects ?? []).some((eff) =>
      eff?.targetCardId === card.id && eff?.operation?.type === 'grantAbilities'
      && eff.operation.grantLabel === step.unlessAlreadyGrantedLabel)) continue
    for (const change of changes) {
      const taggedChange = typeof step.unlessAlreadyGrantedLabel === 'string' && change.operation?.type === 'grantAbilities'
        ? { ...change, operation: { ...change.operation, grantLabel: step.unlessAlreadyGrantedLabel } }
        : change
      pushEffect(ctx, {
        targetCardId: card.id,
        ...(taggedChange.operation?.type === 'additionalTriggers' ? { targetExits: card.battlefieldExits ?? 0 } : {}),
        ...(typeof ctx.stackObject.sourceCardId === 'string'
          ? { sourceCardId: ctx.stackObject.sourceCardId } : {}),
        duration,
        ...(duration === 'whileTargetHasCounter' ? { counterType: step.counterType } : {}),
        ...(duration === 'whileYouControlSource' ? { sourceControllerSeatId: ctx.stackObject.controllerSeatId } : {}),
        ...(duration === 'untilControllerNextTurn' || duration === 'untilEndOfYourNextUpkeep' || duration === 'untilYourNextUpkeep'
          ? { expiresForSeatId: ctx.stackObject.controllerSeatId, grantedAtTurnNumber: ctx.turnState.turnNumber }
          : {}),
        // RV45: created during that player's upkeep: this step isn't "your next upkeep".
        ...(duration === 'untilEndOfYourNextUpkeep' && ctx.turnState.step === 'upkeep'
          && ctx.turnState.activeSeatId === ctx.stackObject.controllerSeatId ? { createdInUpkeepOfTurn: ctx.turnState.turnNumber } : {}),
        ...(duration === 'untilYourNextUpkeep'
          ? { createdAtTurnNumber: ctx.turnState.turnNumber, createdDuringUpkeep: ctx.turnState.step === 'upkeep' && ctx.turnState.activeSeatId === ctx.stackObject.controllerSeatId }
          : {}),
        ...(step.expiresOnAnyRollOne === true ? { expiresOnAnyRollOne: true } : {}),
        ...taggedChange,
      })
    }
  }
  return undefined
}

// Add one continuous effect in the stored shape, resolving the
// 'sourceCard'/'attachedToSource' targets and the 'controller' placeholders.
// Moved unchanged from the legacy `addContinuousEffect` executor. Returns an
// error message, or undefined.
const LOCKED_OPERATIONS = new Set(['modifyPowerToughness', 'setBasePowerToughness', 'addKeyword', 'removeKeyword'])
export function addStoredEffect(ctx, effectSource, allowTargetNotOnBattlefield = false) {
  const { seats, turnState, stackObject } = ctx
  let source = effectSource
  if (source?.targetCardId === 'sourceCard') {
    source = { ...source, targetCardId: stackObject.sourceCardId }
  }
  if (source?.targetCardId === 'attachedToSource') {
    const attachedId = findBattlefieldCard(seats, stackObject.sourceCardId)?.card.attachedToCardId
    if (!attachedId) return undefined
    source = { ...source, targetCardId: attachedId }
  }
  if (source.targetCardId && !findBattlefieldCard(seats, source.targetCardId)) {
    const validEntryTarget = allowTargetNotOnBattlefield
      && stackObject.kind === 'spell'
      && source.targetCardId === stackObject.sourceCardId
      && ['artifact', 'creature', 'enchantment', 'planeswalker', 'battle'].includes(stackObject.permanentType)
    if (!validEntryTarget) return undefined
  }
  const effects = getRuntimeArray(turnState, 'continuousEffects')
  const effect = structuredClone(source)
  if (effect.affected && typeof effect.affected.subtypeFrom === 'string') {
    const chosen = ctx.bindings?.[effect.affected.subtypeFrom]
    const subtype = (Array.isArray(chosen) ? chosen[0] : chosen)?.value
    delete effect.affected.subtypeFrom
    effect.affected.subtype = typeof subtype === 'string' && subtype.length > 0 ? subtype : '__none__'
  }
  if (effect.sourceCardId === 'sourceCard') {
    effect.sourceCardId = stackObject.sourceCardId
  }
  if (effect.controllerSeatId === 'controller') {
    if (!Number.isSafeInteger(stackObject.controllerSeatId)) {
      return 'The spell controller cannot be determined for this continuous effect.'
    }
    effect.controllerSeatId = stackObject.controllerSeatId
  }
  if (effect.expiresForSeatId === 'targetController') {
    const target = findBattlefieldCard(seats, effect.targetCardId)
    if (!target) return undefined
    effect.expiresForSeatId = target.seat.id
  }
  if ((effect.duration === 'untilControllerNextTurn' || effect.duration === 'untilYourNextUpkeep')
    && effect.expiresForSeatId === undefined) {
    if (!Number.isSafeInteger(stackObject.controllerSeatId)) {
      return 'The spell controller cannot be determined for this continuous effect.'
    }
    effect.expiresForSeatId = stackObject.controllerSeatId
    if (effect.duration === 'untilYourNextUpkeep') {
      effect.createdAtTurnNumber = turnState.turnNumber
      effect.createdDuringUpkeep = turnState.step === 'upkeep' && turnState.activeSeatId === stackObject.controllerSeatId
    }
  }
  if (effect.duration === 'untilControllerNextTurn'
    && effect.grantedAtTurnNumber === undefined) {
    effect.grantedAtTurnNumber = turnState.turnNumber
  }
  if (SOURCE_DURATIONS.includes(effect.duration) && effect.sourceCardId === stackObject.sourceCardId
    && findBattlefieldCard(seats, effect.sourceCardId) && !liveSourceEntry(ctx)) return undefined
  Object.assign(effect, sourceObjectFields(ctx, effect))
  // RV43 (611.2c): the objects a resolving effect changes are the ones it applies to now: a creature that enters later isn't one.
  if (effect.targetCardId === undefined && typeof effect.targetSelector === 'string' && effect.lockedObjects === undefined
    && LOCKED_OPERATIONS.has(effect.operation?.type)) {
    const probe = { ...effect, id: 'probe', timestamp: turnState.nextEffectTimestamp ?? 1, operation: { type: 'probeApplies' } }
    effect.lockedObjects = seats.flatMap((seat) => seat.battlefieldCards ?? []).filter((card) =>
      deriveCardCharacteristics(card, [...effects, probe], seats, turnState).probeApplied === true)
      .map((card) => ({ cardId: card.id, exits: card.battlefieldExits ?? 0 }))
  }
  effects.push({
    ...effect,
    id: source.id ?? randomUUID(),
    timestamp: turnState.nextEffectTimestamp ?? 1,
  })
  turnState.nextEffectTimestamp = (turnState.nextEffectTimestamp ?? 1) + 1
  return undefined
}

// Structured form: `objects`, `duration`, and the changes (`power`,
// `toughness`, `basePower`, `baseToughness`, `addKeywords`,
// `removeKeywords`, `setColors`).
//
// Legacy form: `effect` is one continuous effect in the stored shape
// (`layer`, `operation`, `duration`, `targetCardId` or `targetSelector`),
// where `targetCardId` may be 'sourceCard' or 'attachedToSource'. Moved
// unchanged from the legacy `addContinuousEffect` executor.
export const modify = defineOp({
  op: 'modify',
  fields: {
    effect: optional(json({ maxLength: 20000 })),
    // A permanent spell's own effect may be created before it is on the
    // battlefield (legacy form).
    allowTargetNotOnBattlefield: optional(boolean()),
    objects: optional(OBJECT_SET),
    duration: optional(DURATION),
    expiresOnAnyRollOne: optional(literal(true)),
    // RV36: for 'whileTargetHasCounter': "for as long as it has a counter of that type on it" (611.2a: lasts even after the source left).
    counterType: optional(string({ maxLength: 40 })),
    power: optional(QUANTITY),
    toughness: optional(QUANTITY),
    basePower: optional(QUANTITY),
    baseToughness: optional(QUANTITY),
    addKeywords: optional(arrayOf(KEYWORD, { min: 1, max: 16 })),
    // RV45S: 'gains "This creature can't be blocked"': an ability, lost with the others (lasting-evasion.mjs).
    keywordsAsAbilities: optional(literal(true)),
    // A6G: numeric keyword values for granted keywords (e.g. { Toxic: 1 }).
    keywordValues: optional(json({ maxLength: 500 })),
    // Card types added in addition to the object's other types.
    addCardTypes: optional(arrayOf(literal('Artifact', 'Creature', 'Enchantment', 'Land'), { min: 1, max: 4 })),
    // "becomes a 4/4 Angel artifact creature" (no "in addition to its other
    // types"): addCardTypes and addSubtypes replace its card types and
    // subtypes; supertypes stay (205.1a-b, layer 4).
    replaceCardTypes: optional(literal(true)),
    // B29: "isn't an artifact": card types removed (layer 4), with the subtypes that no longer fit (205.3d).
    removeCardTypes: optional(arrayOf(literal('Artifact', 'Creature', 'Enchantment', 'Land'), { min: 1, max: 4 })),
    cantBeActivated: optional(literal(true)),
    removeKeywords: optional(arrayOf(KEYWORD, { min: 1, max: 16 })),
    // Subtypes added in addition to the object's other subtypes (AN5).
    addSubtypes: optional(arrayOf(string({ maxLength: 40, pattern: /^[A-Z][A-Za-z'-]{0,39}$/ }), { min: 1, max: 4 })),
    // A6G: subtypes removed from the object ("isn't a Human", layer 4).
    removeSubtypes: optional(arrayOf(string({ maxLength: 40, pattern: /^[A-Z][A-Za-z'-]{0,39}$/ }), { min: 1, max: 4 })),
    // CR5: its creature types become the one bound to this name (a chooseName
    // of a creature type, { value }).
    creatureTypeFrom: optional(BINDING_NAME),
    setColors: optional(arrayOf(COLOR, { max: 5 })),
    addColors: optional(arrayOf(COLOR, { min: 1, max: 5 })),
    // Become a copy of this card (on the battlefield or in another zone),
    // from its current characteristics (layer 1).
    copyOf: optional(string({ maxLength: 64 })),
    // "Can't be blocked by <creatures>" (the restrictBlockers operation).
    blockerRestrictions: optional(json({ maxLength: 4000 })),
    // PT1: "switch its power and toughness".
    switchPowerToughness: optional(literal(true)),
    // CB2 / P6.4E: "can block an additional creature [or N additional creatures] this turn" (allowAdditionalBlock).
    canBlockAdditional: optional(union(literal(true), integer({ min: 1, max: 99 }))),
    // ET8: "can block any number of creatures this turn" (allowAnyNumberOfBlocks).
    canBlockAnyNumber: optional(literal(true)),
    // RV31: "can't be the target of spells or abilities your opponents control" (restrictTargeting,
    // opponents of this effect's controller).
    cantBeTargetedByOpponents: optional(literal(true)),
    cantBeTargetedBy: optional(json({ maxLength: 4000 })),
    // L9: "gain all creature types" and "lose all abilities" over a set of objects (layers 4 and 6).
    allCreatureTypes: optional(literal(true)),
    loseAllAbilities: optional(literal(true)),
    // L9: "lose all creature types" (layer 4).
    loseCreatureTypes: optional(literal(true)),
    // S3B: "assigns combat damage equal to its toughness rather than its power" until end of turn (layer 6).
    assignsDamageByToughness: optional(literal(true, 'ifToughnessGreaterThanPower')),
    // P1: "assign its combat damage as though it weren't blocked" until end of turn (layer 6).
    assignsDamageAsUnblocked: optional(literal(true)),
    // "If a triggered ability of that permanent triggers, that ability triggers an additional time."
    additionalTriggers: optional(literal(true)),
    // B12: supertypes, land type overrides, granted abilities, protection & hexproof-from.
    addSupertypes: optional(arrayOf(literal('Snow', 'Legendary'), { min: 1, max: 2 })),
    removeSupertypes: optional(arrayOf(literal('Snow', 'Legendary'), { min: 1, max: 2 })),
    setBasicLandSubtype: optional(literal('Plains', 'Island', 'Swamp', 'Mountain', 'Forest')),
    setBasicLandSubtypes: optional(arrayOf(literal('Plains', 'Island', 'Swamp', 'Mountain', 'Forest'), { min: 1, max: 5 })),
    // P6.3C: Layer 3 renaming ("named Vitu-Ghazi", "named Mileva, the Stalwart").
    setName: optional(string({ maxLength: 100 })),
    loseAllLandTypes: optional(literal(true)),
    allLandTypes: optional(literal(true)),
    grantAbilities: optional(json({ maxLength: 10000 })),
    unlessAlreadyGrantedLabel: optional(string({ maxLength: 200 })),
    removeKeywordPrefix: optional(string({ maxLength: 64 })),
    addProtection: optional(json({ maxLength: 4000 })),
    protectionFromPlayer: optional(PLAYER_REF),
    protectionColorFrom: optional(BINDING_NAME),
    addHexproofFrom: optional(arrayOf(string({ maxLength: 64 }), { min: 1, max: 8 })),
    hexproofColorFrom: optional(BINDING_NAME),
    removeProtection: optional(literal(true)),
    // #407 (Log Flume): creatures in a log together can't be blocked unless they're all blocked.
    logGroup: optional(literal(true)),
  },
  execute(ctx, step) {
    if (step.effect === undefined) {
      return step.objects ? modifyObjects(ctx, step) : 'The characteristic change has no targets.'
    }
    return addStoredEffect(ctx, step.effect, step.allowTargetNotOnBattlefield === true)
  },
  describe: () => 'modify characteristics',
})

// Add one replacement effect in the stored shape ('controller' and
// 'sourceCard' placeholders resolved). Moved from the legacy
// `addReplacementEffect` executor.
export const addReplacement = defineOp({
  op: 'addReplacement',
  // `damageSourceFrom`: a binding holding the chosen damage source (a
  // chooseOption value or a { cardId } entry).
  fields: { effect: json({ maxLength: 20000 }), damageSourceFrom: optional(BINDING_NAME),
    // B15: set `targetSeatId` from a bound player or the resolving object's target seat (Urabrask, Plagiarize).
    targetSeatFrom: optional(BINDING_NAME), targetSeatSlot: optional(literal('targetSeatId')),
    // RV42: the ability's target, chosen as it was activated, bound in the replacement's program as `chosenPermanent` and
    // `chosenPlayer` (Words of War).
    programTargets: optional(object({ cardId: optional(string({ maxLength: 64 })), seatId: optional(integer()) })) },
  execute(ctx, step) {
    const effect = structuredClone(step.effect)
    if (step.damageSourceFrom !== undefined) {
      const bound = ctx.bindings[step.damageSourceFrom]
      const entry = Array.isArray(bound) ? bound[0] : bound
      const cardId = entry?.cardId ?? entry?.value
      if (typeof cardId !== 'string') return undefined
      effect.damageSourceCardId = cardId
    }
    if (step.targetSeatFrom !== undefined) {
      const bound = ctx.bindings[step.targetSeatFrom]
      const entry = Array.isArray(bound) ? bound[0] : bound
      const seatId = entry?.seatId
      if (!Number.isSafeInteger(seatId)) return undefined
      effect.targetSeatId = seatId
    }
    if (step.targetSeatSlot === 'targetSeatId') {
      const seatId = ctx.stackObject?.targetSeatId ?? (ctx.stackObject?.targets ?? []).find((t) => Number.isSafeInteger(t?.seatId))?.seatId
      if (!Number.isSafeInteger(seatId)) return undefined
      effect.targetSeatId = seatId
    }
    if (effect.targetSeatId === 'controller') effect.targetSeatId = ctx.stackObject.controllerSeatId
    if (effect.sourceCardId === 'sourceCard') effect.sourceCardId = ctx.stackObject.sourceCardId
    if (effect.damageSourceCardId === 'sourceCard') effect.damageSourceCardId = ctx.stackObject.sourceCardId
    if (effect.controllerSeatId === 'controller') effect.controllerSeatId = ctx.stackObject.controllerSeatId
    // A redirection to "you".
    if (effect.operation?.seatId === 'controller') effect.operation.seatId = ctx.stackObject.controllerSeatId
    // CS2: a redirection to "this creature".
    if (effect.operation?.cardId === 'sourceCard') effect.operation.cardId = ctx.stackObject.sourceCardId
    if (step.programTargets !== undefined && effect.operation?.type === 'insteadProgram') {
      const { cardId: targetCardId, seatId: targetSeatId } = step.programTargets
      const target = typeof targetCardId === 'string' ? findBattlefieldCard(ctx.seats, targetCardId) : null
      effect.operation.bindings = {
        chosenPermanent: target ? [{ cardId: target.card.id, seatId: target.seat.id, exits: target.card.battlefieldExits ?? 0 }] : [],
        chosenPlayer: Number.isSafeInteger(targetSeatId) ? [{ seatId: targetSeatId }] : [],
      }
    }
    getRuntimeArray(ctx.turnState, 'replacementEffects').push({
      ...effect,
      id: effect.id ?? randomUUID(),
      timestamp: ctx.turnState.nextEffectTimestamp ?? 1,
    })
    ctx.turnState.nextEffectTimestamp = (ctx.turnState.nextEffectTimestamp ?? 1) + 1
    return undefined
  },
  describe: () => 'add a replacement effect',
})

// GT2: each permanent gains these triggered abilities (imported triggered
// abilities, "this creature" being that permanent) until end of turn or for
// as long as it remains on the battlefield.
export const grantTriggers = defineOp({
  op: 'grantTriggers',
  fields: { objects: OBJECT_SET, triggers: json({ maxLength: 20000 }), duration: literal('untilEndOfTurn', 'permanent') },
  execute(ctx, step) {
    if (!Array.isArray(step.triggers)) return step.error ?? 'The granted triggers are invalid.'
    const compiled = step.triggers.flatMap((ability) => {
      try { return ability?.kind === 'triggered' ? triggeredAbility(ability) : [] } catch { return [] }
    })
    for (const { card } of resolveObjects(ctx, step.objects)) {
      const exitsAtGrant = Number.isSafeInteger(card.battlefieldExits) ? card.battlefieldExits : 0
      card.copiedTriggeredAbilities = [...(card.copiedTriggeredAbilities ?? []), ...compiled.map((trigger) => ({
        ...structuredClone(trigger), granted: true, exitsAtGrant, grantedAtTimestamp: ctx.turnState.nextEffectTimestamp ?? 1,
        ...(step.duration === 'untilEndOfTurn' ? { untilTurnNumber: ctx.turnState.turnNumber } : {}) }))]
    }
    return undefined
  },
  describe: () => 'grant triggered abilities',
})

// AG1: each permanent gains these activated abilities (imported ones, "this
// creature" being that permanent) until end of turn; with `zone: 'exile'` and
// `cardsFrom`, grants the abilities to bound exiled cards while they remain exiled.
export const grantActivated = defineOp({
  op: 'grantActivated',
  fields: {
    objects: optional(OBJECT_SET),
    zone: optional(literal('exile')),
    cardsFrom: optional(BINDING_NAME),
    abilities: json({ maxLength: 20000 }),
  },
  execute(ctx, step) {
    if (!Array.isArray(step.abilities)) return step.error ?? 'The granted abilities are invalid.'
    const compiled = step.abilities.flatMap((ability) => {
      try { return ability?.kind === 'activated' ? activatedAbility(ability) : [] } catch { return [] }
    })
    if (step.zone === 'exile') {
      const raw = step.cardsFrom !== undefined ? ctx.bindings?.[step.cardsFrom] : null
      const entries = Array.isArray(raw) ? raw : raw ? [raw] : []
      for (const entry of entries) {
        const id = typeof entry === 'string' ? entry : entry?.cardId ?? entry?.id
        if (typeof id !== 'string') continue
        for (const seat of ctx.seats) {
          const exiled = (seat.exileCards ?? []).find((c) => c.id === id)
          if (!exiled) continue
          exiled.grantedExileActivatedAbilities = [
            ...(Array.isArray(exiled.grantedExileActivatedAbilities) ? exiled.grantedExileActivatedAbilities : []),
            ...compiled.map((ability) => structuredClone(ability)),
          ]
          break
        }
      }
      return undefined
    }
    if (!step.objects) return undefined
    for (const { card } of resolveObjects(ctx, step.objects)) {
      const exitsAtGrant = Number.isSafeInteger(card.battlefieldExits) ? card.battlefieldExits : 0
      card.temporaryActivatedAbilities = [...(card.temporaryActivatedAbilities ?? []), ...compiled.map((ability) => ({
        grantedAtTurnNumber: ctx.turnState.turnNumber, exitsAtGrant, ability: structuredClone(ability) }))]
    }
    return undefined
  },
  describe: () => 'grant activated abilities',
})

export const protectPlayerFromEverything = defineOp({
  op: 'protectPlayerFromEverything',
  fields: { player: PLAYER_REF },
  execute(ctx, step) {
    for (const seat of resolvePlayers(ctx, step.player)) {
      seat.protectionFromEverything = {
        sourceCardId: ctx.stackObject.sourceCardId,
        activeFromTurnNumber: ctx.turnState.turnNumber,
      }
    }
    return undefined
  },
  describe: () => 'grant a player protection from everything',
})


// --- Merged from bind-entries.mjs ---
// RV45S: add what a loop is at to a list ("each opponent chooses ...; then the rest are countered"), for a later `forEach` over it.
export const collectEntry = defineOp({
  op: 'collectEntry',
  fields: { entry: BINDING_NAME, bind: BINDING_NAME },
  execute(ctx, step) {
    const entries = [ctx.bindings[step.entry]].flat().filter((entry) => entry && typeof entry === 'object')
    ctx.bindings[step.bind] = [...[ctx.bindings[step.bind] ?? []].flat(), ...structuredClone(entries)].slice(0, 100)
    return undefined
  },
  describe: () => 'remember it for later',
})


// --- Merged from bind-permanents.mjs ---
// B21 (BP1): remember a set of permanents as [{ cardId, seatId, exits }] for later steps — a delayed
// "sacrifice them at the beginning of the next end step" included. With the exit count, the binding
// names those objects only: one that left the battlefield and came back is a new object (400.7).
export const bindPermanents = defineOp({
  op: 'bindPermanents',
  // RV44: `lastKnownSource`: the ability's source when it has left, with the player who controlled it last (608.2h: "this Aura's
  // controller"); steps that act on the permanent still find nothing.
  // RV45S: `lastKnownAttachments`: when the source has left, what was attached to it then, also what left the battlefield since.
  fields: { objects: OBJECT_SET, bind: BINDING_NAME, lastKnownSource: optional(literal(true)), lastKnownAttachments: optional(literal(true)) },
  execute(ctx, step) {
    ctx.bindings[step.bind] = resolveObjects(ctx, step.objects).slice(0, 100)
      .map(({ card, seat }) => ({ cardId: card.id, seatId: seat.id, exits: card.battlefieldExits ?? 0 }))
    if (step.lastKnownAttachments === true && !liveSourceEntry(ctx)) ctx.bindings[step.bind] = lastAttachmentsOfSource(ctx).slice(0, 100)
    if (step.lastKnownSource === true && ctx.bindings[step.bind].length === 0) {
      const known = (ctx.turnState.lastKnownInformation ?? []).findLast((entry) => entry.cardId === ctx.stackObject.sourceCardId)
      if (Number.isSafeInteger(known?.controllerSeatId)) {
        ctx.bindings[step.bind] = [{ cardId: known.cardId, seatId: known.controllerSeatId, exits: known.card?.battlefieldExits ?? 0 }]
      }
    }
    return undefined
  },
  describe: () => 'remember permanents',
})


// --- Merged from replacement-order.mjs ---
// Resolve the choices for distinct simultaneous events one at a time. The
// caller reruns the rules event only after all selected orders are available.
// `context`: what the caller needs to rerun it (bound as `replacementContext`).
export const orderReplacementEvents = defineOp({
  op: 'orderReplacementEvents',
  decides: true,
  fields: { choices: json(), context: optional(json({ maxLength: 4000 })) },
  execute(ctx, step, resume = {}) {
    const choices = Array.isArray(step.choices) ? step.choices : []
    const state = resume.state ?? { index: 0, replacementOrders: {} }
    const orders = { ...state.replacementOrders }
    if (resume.state && (resume.answer?.cardIds || resume.answer?.value !== undefined)) {
      const current = choices[state.index]
      if (current) {
        orders[String(current.eventIndex)] = current.decision?.type === 'yesNo' && current.optionalEffectId
          ? (resume.answer?.value === 'yes' ? [current.optionalEffectId] : [`__decline__:${current.optionalEffectId}`])
          : resume.answer.cardIds
      }
      state.index += 1
    }
    if (state.index >= choices.length) {
      ctx.bindings.replacementOrders = orders
      if (step.context !== undefined) ctx.bindings.replacementContext = structuredClone(step.context)
      return undefined
    }
    const current = choices[state.index]
    if (current.decision?.type === 'yesNo') {
      return {
        decision: current.decision,
        state: { index: state.index, replacementOrders: orders },
      }
    }
    return {
      decision: { type: 'orderObjects', chooserSeatId: current.chooserSeatId,
        prompt: 'Choose the order to apply these replacement effects.', options: current.options },
      state: { index: state.index, replacementOrders: orders },
    }
  },
  describe: () => 'order replacement events',
})


// --- Merged from zone-replacements.mjs ---
// B18: "It gains 'If this permanent would leave the battlefield, exile it instead of putting it anywhere else'" /
// "If it (that creature) would leave the battlefield, exile it instead of putting it anywhere else": each permanent
// named by `objects` is marked (server/engine/zone-replacements.mjs); the mark lasts while it stays on the battlefield.

export const markLeaveBattlefieldExile = defineOp({
  op: 'markLeaveBattlefieldExile',
  fields: { objects: OBJECT_SET, asAbility: optional(boolean()) },
  execute(ctx, step) {
    for (const { card } of resolveObjects(ctx, step.objects)) {
      if (step.asAbility === true) card.leaveBattlefieldExileAsAbility = true
      else card.leaveBattlefieldExile = true
    }
    return undefined
  },
  describe: () => 'exile it if it would leave the battlefield',
})
