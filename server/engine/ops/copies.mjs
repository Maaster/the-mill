// Copies: spells and abilities on the stack, and token copies of permanents.

import { findBattlefieldCard } from '../../rules-characteristics.mjs'
import { getCardRuleDefinition, getCardSpell } from '../../card-rules.mjs'
import { inferTargetsFromInstructions, isLegalTarget } from '../../rules-targeting.mjs'
import {
  copyCreatureTokenForRules,
  copyPermanentTokenForRules,
  createArtifactTokenCopyForRules,
  createCardCopyTokenForRules,
  createGraveyardCreatureCopyTokenForRules,
} from '../../rules-permanents.mjs'
import { getRuntimeArray } from '../../rules-state.mjs'
import { replaceTokenCreation } from '../../rules-state/rules-tokens.mjs'
import { randomUUID } from 'node:crypto'
import { controlsTwinningStaff, copySpellForRules, copyStackObjectForRules } from '../../rules-stack/rules-stack-copies.mjs'
import { moveCardToExile } from '../../table/card-movement.mjs'
import { applyTokenCopyExceptions as applyCopyExceptions } from '../copy-exceptions.mjs'
import { randomInt } from '../random.mjs'
import { attachedHostId, BINDING_NAME, OBJECT_SET, PLAYER_REF, resolveObjects, resolvePlayer } from '../refs.mjs'
import { arrayOf, boolean, integer, json, literal, object, optional, string, union } from '../schema.mjs'
import { defineOp } from './define.mjs'
import { COMBAT_STEPS } from './tokens.mjs'
import { QUANTITY, evaluateQuantity } from '../quantities.mjs'
import { activatedAbility, triggeredAbility } from '../ability-builders.mjs'
import { linkExiledCard } from '../exile-and-escape-helpers.mjs'

// Copy the stack object described by `source` (a stack object snapshot)
// under the controller's control.
export const copyStackObject = defineOp({
  op: 'copyStackObject',
  // `source`: a stack object snapshot; or `stackObjectId`: the stack object
  // to copy now, which must be one you control of the `require`d kind. With
  // both (and no `require`), the stack object if it is still there, else the
  // snapshot (TK2).
  // `countWithTwinningStaff`: two copies while you control Twinning Staff.
  fields: {
    source: optional(json({ maxLength: 200000 })),
    stackObjectId: optional(string({ maxLength: 64 })),
    require: optional(literal('ability', 'triggeredAbility', 'instantOrSorcery', 'permanentSpell', 'creatureSpell')),
    countWithTwinningStaff: optional(boolean()),
    // V2: a number, or a quantity read as the copy is made ("copy it for each other instant and sorcery spell you've cast before it this turn"; none for 0).
    count: optional(QUANTITY),
    mayChooseNewTargets: optional(boolean()),
    // A6E: "except the copy isn't legendary" (Double Major, Storm of Saruman, Iron Man, Bleeding Edge).
    nonlegendary: optional(literal(true)),
    // V9A: the stack object may be controlled by anyone ("copy target instant or sorcery spell an opponent controls"); the copy is still yours.
    anyController: optional(literal(true)),
    // EK7: `self`: the resolving spell itself ("that player may copy this
    // spell"), copied by `for` (that player controls the copy; nobody, no copy).
    self: optional(literal(true)),
    for: optional(PLAYER_REF),
    // B17: copy exceptions on a spell copy (707.9b; the token it becomes has them): "except the copy is a 1/1 Spirit in
    // addition to its other types" (`addTypes`, `addSubtypes`, `basePower`, `baseToughness`).
    addTypes: optional(arrayOf(string({ maxLength: 32 }), { max: 4 })),
    addSubtypes: optional(arrayOf(string({ maxLength: 32 }), { max: 8 })),
    basePower: optional(integer({ min: 0, max: 99 })),
    baseToughness: optional(integer({ min: 0, max: 99 })),
    // B17: "the copy targets that token": the copy's card target is the first object of this binding instead (a spell
    // with a single target; 707.10c: the copy's target is set by the effect, not chosen).
    retargetTo: optional(BINDING_NAME),
    // A12: the target stack object from a binding (`forEach` over several target spells: "copy any number of target spells").
    stackObjectFrom: optional(BINDING_NAME),
    // A12: a permanent spell's copy gains haste and "At the beginning of the end step, sacrifice this permanent".
    grantHaste: optional(literal(true)),
    sacrificeAtEndStep: optional(literal(true)),
  },
  execute(ctx, step) {
    // A copy of the resolving spell starts its own program anew: without the
    // resolution's state (its instructions' effectContinuation).
    let source = step.self ? { ...structuredClone(ctx.stackObject), instructions: (ctx.stackObject.instructions ?? [])
      .map(({ effectContinuation: _state, ...instruction }) => structuredClone(instruction)) } : step.source
    const copier = step.for === undefined ? null : resolvePlayer(ctx, step.for)
    if (step.for !== undefined && !copier) return undefined
    if (step.stackObjectFrom !== undefined) {
      const entry = [ctx.bindings?.[step.stackObjectFrom]].flat()[0]
      const id = typeof entry === 'string' ? entry : entry?.stackObjectId ?? entry?.cardId ?? entry?.value
      if (typeof id !== 'string') return undefined
      step = { ...step, stackObjectId: id }
    }
    if (step.stackObjectId !== undefined) {
      const found = (ctx.turnState.stack ?? []).find((item) => item.id === step.stackObjectId)
      const mine = step.anyController === true ? Boolean(found) : found?.controllerSeatId === ctx.stackObject.controllerSeatId
      if (step.require === 'ability' && !(found && mine && ['activatedAbility', 'triggeredAbility'].includes(found.kind))) {
        return 'The target is no longer an activated or triggered ability you control.'
      }
      if (step.require === 'triggeredAbility' && !(found && mine && found.kind === 'triggeredAbility')) {
        return 'The target is no longer a triggered ability you control.'
      }
      if (step.require === 'instantOrSorcery' && !(found && mine && found.kind === 'spell'
        && /\b(?:Instant|Sorcery)\b/i.test(found.cardSnapshot?.type_line ?? ''))) {
        return 'The target is no longer an instant or sorcery spell you control.'
      }
      if (step.require === 'permanentSpell' && !(found && mine && found.kind === 'spell' && found.permanentType)) {
        return 'The target is no longer a permanent spell you control.'
      }
      if (step.require === 'creatureSpell' && !(found && mine && found.kind === 'spell'
        && /\bCreature\b/i.test((found.cardSnapshot?.type_line ?? '').split(/\s+[—-]\s+/, 1)[0]))) {
        return 'The target is no longer a creature spell you control.'
      }
      // TK2 / RV42S (CR 707.10, 608.2h): if the spell or ability has left the
      // stack, use its snapshot or last known information.
      source = found ? structuredClone(found)
        : step.require === undefined
          ? (step.source ?? (ctx.turnState.lastKnownInformation ?? []).findLast((entry) => entry.cardId === step.stackObjectId)?.stackObject)
          : undefined
    }
    if (!source || typeof source !== 'object') return undefined
    const wanted = step.count === undefined ? undefined : Math.max(0, Math.min(100, evaluateQuantity(ctx, step.count)))
    if (wanted === 0) return undefined
    const count = step.countWithTwinningStaff && controlsTwinningStaff(ctx.seats, ctx.stackObject.controllerSeatId) ? 2 : wanted
    const stackBefore = new Set((ctx.turnState.stack ?? []).map((item) => item.id))
    const error = copyStackObjectForRules(ctx.seats, ctx.turnState,
      copier ? { ...ctx.stackObject, controllerSeatId: copier.id } : ctx.stackObject, {
      sourceStackObjectSnapshot: source,
      ...(count !== undefined ? { copyCount: count } : {}),
      ...(step.mayChooseNewTargets ? { mayChooseNewTargets: true } : {}),
      ...(step.nonlegendary === true ? { nonlegendary: true } : {}),
      ...(step.grantHaste === true ? { grantHaste: true } : {}),
      ...(step.sacrificeAtEndStep === true ? { sacrificeAtEndStep: true } : {}),
    }, ctx.events)
    const retargetId = step.retargetTo === undefined ? undefined : [ctx.bindings?.[step.retargetTo]].flat()[0]?.cardId
    if (!error && typeof retargetId === 'string') {
      const retargetExits = findBattlefieldCard(ctx.seats, retargetId)?.card.battlefieldExits ?? 0
      for (const copy of (ctx.turnState.stack ?? []).filter((item) => !stackBefore.has(item.id))) {
        const cardTargets = (copy.targets ?? []).filter((target) => typeof target.cardId === 'string')
        if (cardTargets.length === 0) continue
        // RV42S (CR 707.10c): only change the copy's targets if the new object is a legal target.
        const allLegal = cardTargets.every((target) => {
          const candidate = { ...target, cardId: retargetId, targetBattlefieldExits: retargetExits }
          return isLegalTarget(ctx.seats, ctx.turnState, candidate, copy.controllerSeatId, copy.cardSnapshot)
        })
        if (!allLegal) continue
        const oldIds = new Set(cardTargets.map((target) => target.cardId))
        const swap = (value) => typeof value === 'string' && oldIds.has(value) ? retargetId
          : Array.isArray(value) ? value.map(swap)
          : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, swap(entry)])) : value
        copy.targets = swap(copy.targets ?? []).map((target) =>
          target.cardId === retargetId ? { ...target, targetBattlefieldExits: retargetExits } : target)
        copy.instructions = swap(copy.instructions ?? [])
      }
    }
    if (!error && (step.addTypes || step.addSubtypes || step.basePower !== undefined || step.baseToughness !== undefined)) {
      for (const copy of (ctx.turnState.stack ?? []).filter((item) => !stackBefore.has(item.id) && item.kind === 'spell' && item.cardSnapshot)) {
        applyCopyExceptions(copy.cardSnapshot, { addTypes: step.addTypes, addSubtypes: step.addSubtypes, basePower: step.basePower, baseToughness: step.baseToughness })
        if (step.addTypes?.includes('Creature')) copy.permanentType = 'creature'
      }
    }
    return error ? step.error ?? error : undefined
  },
  describe: () => 'copy a spell or ability',
})

const KEYWORDS = arrayOf(string({ maxLength: 64 }), { max: 16 })
const COLOR_LETTERS = arrayOf(literal('W', 'U', 'B', 'R', 'G'), { max: 5 })

// RV43: "if one or more tokens would be created under your control, twice that many are created instead" counts token copies too
// (614.1a). Only the number changes here: a replacement that makes other tokens instead leaves a copy as it is.
function replacedCopyCount(ctx, cardId, seatId, amount) {
  if (amount <= 0) return amount
  const copied = findBattlefieldCard(ctx.seats, cardId)?.card
    ?? (ctx.turnState.lastKnownInformation ?? []).findLast((entry) => entry.cardId === cardId)?.card
  return replaceTokenCreation(ctx.seats, ctx.turnState, ctx.stackObject, { seatId, amount, typeLine: copied?.type_line }, ctx.events)
}

// Create a token copy of a permanent (`of: 'permanent'`, with
// `targetFilter` and `makeLegendary`) or of a creature (`of: 'creature'`,
// with the creature-copy riders). `fromSource` copies the ability's own
// source instead of `card` ("a copy of this creature"). EF1: `of: 'any'` is
// the creature copy of a permanent of any type ("a copy of target artifact",
// "of target land"), with the same riders; and, on the creature or any copy,
// `count` copies ("create five tokens that are copies of"), `tapped` ("a
// tapped token"), the copy's exceptions (applyCopyExceptions), and `bind`:
// the tokens created, for the steps after it.
// A14: the source permanent (this object of it, 400.7) the token was created with.
function linkTokenToSource(ctx, token) {
  const sourceId = ctx.stackObject?.sourceCardId
  if (typeof sourceId !== 'string') return
  const snapshot = ctx.stackObject.cardSnapshot?.id === sourceId ? ctx.stackObject.cardSnapshot : null
  const live = ctx.seats.flatMap((seat) => seat.battlefieldCards ?? []).find((card) => card.id === sourceId)
  token.createdWithSource = { cardId: sourceId, exits: (snapshot ?? live)?.battlefieldExits ?? 0 }
}

export const createTokenCopy = defineOp({
  op: 'createTokenCopy',
  fields: {
    of: literal('permanent', 'creature', 'any'),
    card: optional(string({ maxLength: 64 })),
    fromSource: optional(boolean()),
    // A5D: copy the creature sacrificed to pay the ability's cost (using its last known information).
    fromSacrificed: optional(literal(true)),
    // B19: copy the card exiled from a graveyard to pay the ability's cost ("create two tokens that are copies of the exiled card").
    fromExiledForCost: optional(literal(true)),
    // TK3: the first object of a set (a chosen token, for populate).
    objects: optional(OBJECT_SET),
    targetFilter: optional(literal('artifactOrEnchantment', 'token', 'artifactToken')),
    makeLegendary: optional(boolean()),
    targetController: optional(literal('controller', 'any')),
    // A1-3: the token copy is created under this player's control ("each
    // opponent creates a token that's a copy of it"); the copied permanent
    // may be anybody's.
    for: optional(PLAYER_REF),
    // A1-3: "the tokens are goaded for the rest of the game" (by the ability's controller).
    goadedForGame: optional(literal(true)),
    plusOneCounters: optional(union(integer({ min: 0, max: 100 }), QUANTITY)),
    sacrificeSource: optional(boolean()),
    makeNonlegendary: optional(boolean()),
    addKeywords: optional(KEYWORDS),
    removeKeywords: optional(KEYWORDS),
    temporaryKeywords: optional(KEYWORDS),
    exileAtNextEndStep: optional(boolean()),
    sacrificeAtNextEndStep: optional(boolean()),
    // RV43S: the sacrifice is an ability the token has ("except it has ... 'At the beginning of the end step, sacrifice this
    // token'"): its controller sacrifices it, and not while it has lost its abilities (613.1f).
    sacrificeAsAbility: optional(literal(true)),
    count: optional(QUANTITY),
    tapped: optional(literal(true)),
    addTypes: optional(arrayOf(string({ maxLength: 32 }), { max: 8 })),
    setSubtypes: optional(arrayOf(string({ maxLength: 32 }), { max: 8 })),
    addSubtypes: optional(arrayOf(string({ maxLength: 32 }), { max: 8 })),
    // V5S: "except its name is Mishra's Warform".
    named: optional(string({ maxLength: 80 })),
    // B22: or a quantity ("its power is half that creature's power, rounded up"), read as the copies are made.
    basePower: optional(union(integer({ min: 0, max: 99 }), QUANTITY)),
    baseToughness: optional(union(integer({ min: 0, max: 99 }), QUANTITY)),
    setColors: optional(COLOR_LETTERS),
    addColors: optional(COLOR_LETTERS),
    bind: optional(BINDING_NAME),
    // EF2: the bound object as it last existed on the battlefield when it has
    // left ("create a token that's a copy of that creature" after it died;
    // 608.2h).
    lastKnown: optional(literal(true)),
    // B9D: "attacking that opponent" (Mardu Siegebreaker).
    attacking: optional(object({ defender: PLAYER_REF })),
    // B22: "except it has '<triggered ability>'" (imported triggered abilities; 707.9b, part of the token's copiable values).
    addTriggers: optional(arrayOf(json({ maxLength: 8000 }), { min: 1, max: 4 })),
    // B22: "it's a Food artifact ... and it loses all other card types" (card types replaced, supertypes kept, the subtypes that no
    // longer fit go, 205.3d; `addSubtypes` adds after) and "it has '{2}, {T}, Sacrifice this token: ...'" (imported activated abilities).
    setCardTypes: optional(arrayOf(literal('Artifact', 'Creature', 'Enchantment', 'Land'), { min: 1, max: 3 })),
    addActivated: optional(arrayOf(json({ maxLength: 8000 }), { min: 1, max: 3 })),
    // A14: "tokens created with this enchantment": the tokens remember the source permanent (filters `createdWithSource`).
    linkToSource: optional(literal(true)),
    // P6.2A: override starting loyalty counters on a planeswalker token copy (Jace, Mirror Mage).
    startingLoyalty: optional(integer({ min: 0, max: 99 })),
  },
  execute(ctx, step) {
    const bound = step.objects?.binding !== undefined ? ctx.bindings[step.objects.binding] : undefined
    const boundId = (Array.isArray(bound) ? bound[0] : bound)?.cardId
    const sacrificedId = step.fromSacrificed === true
      ? (ctx.stackObject?.paidCosts ?? []).find((entry) => entry?.kind === 'sacrifice' && entry.cards?.length)?.cards[0]?.id
      : undefined
    const exiledForCostId = step.fromExiledForCost === true
      ? (ctx.stackObject?.paidCosts ?? []).find((entry) => entry?.kind === 'exileFromGraveyard' && entry.cards?.length)?.cards[0]?.id
      : undefined
    // RV44S: the permanent the source is or was attached to, as it last existed (608.2h).
    const leftHostId = step.objects?.attachedToSource === true ? attachedHostId(ctx, { last: true }) : undefined
    const cardId = step.fromSource === true ? ctx.stackObject.sourceCardId
      : step.fromSacrificed === true ? sacrificedId
      : step.fromExiledForCost === true ? exiledForCostId
      : step.objects ? resolveObjects(ctx, step.objects)[0]?.card.id ?? (typeof boundId === 'string' ? boundId
        // A3A: a card ref that has left the battlefield ("exile it, then a copy of it"): its last known information.
        : step.lastKnown && typeof step.objects.card === 'string' ? step.objects.card : leftHostId)
        : step.card
    if (step.bind !== undefined) ctx.bindings[step.bind] = []
    // Nothing to copy (the chosen object is gone): nothing happens.
    if ((step.objects || step.fromSacrificed === true || step.fromExiledForCost === true) && cardId === undefined) return undefined
    if (typeof cardId !== 'string') return step.fromSource === true ? undefined : 'createTokenCopy needs card or fromSource.'
    if (step.of === 'permanent') {
      const copies = replacedCopyCount(ctx, cardId, ctx.stackObject.controllerSeatId, 1)
      for (let index = 0; index < copies; index += 1) {
        const error = copyPermanentTokenForRules(ctx.seats, ctx.turnState, ctx.stackObject, {
          targetCardId: cardId,
          targetFilter: step.targetFilter,
          makeLegendary: step.makeLegendary !== false,
        }, ctx.events)
        if (typeof error === 'string') return step.error ?? error
      }
      return undefined
    }
    const wanted = step.count === undefined ? 1 : Math.max(0, Math.min(100, evaluateQuantity(ctx, step.count)))
    const created = []
    const creator = step.for === undefined ? null : resolvePlayer(ctx, step.for)
    if (step.for !== undefined && !creator) return undefined
    const count = replacedCopyCount(ctx, cardId, creator?.id ?? ctx.stackObject.controllerSeatId, wanted)
    const stackObject = creator ? { ...ctx.stackObject, controllerSeatId: creator.id } : ctx.stackObject
    for (let index = 0; index < count; index += 1) {
      const token = copyCreatureTokenForRules(ctx.seats, ctx.turnState, stackObject, {
        targetCardId: cardId,
        ...(step.of === 'any' ? { anyPermanent: true } : {}),
        ...(step.lastKnown || leftHostId !== undefined || step.fromSacrificed === true || step.fromExiledForCost === true ? { lastKnown: true } : {}),
        additionalPlusOneCounters: typeof step.plusOneCounters === 'object' && step.plusOneCounters !== null
          ? Math.max(0, Math.min(100, evaluateQuantity(ctx, step.plusOneCounters)))
          : (step.plusOneCounters ?? 0),
        ...(creator ? { targetController: 'any' } : step.targetController ? { targetController: step.targetController } : {}),
        ...(step.sacrificeSource && index === 0 ? { sacrificeSource: true } : {}),
        ...(step.makeNonlegendary ? { makeNonlegendary: true } : {}),
        ...(step.addKeywords ? { addKeywords: step.addKeywords } : {}),
        ...(step.temporaryKeywords ? { temporaryKeywords: step.temporaryKeywords } : {}),
        ...(step.exileAtNextEndStep ? { exileAtNextEndStep: true } : {}),
        ...(step.sacrificeAtNextEndStep ? { sacrificeAtNextEndStep: true } : {}),
      }, ctx.events)
      if (!token || typeof token !== 'object') break
      if (step.sacrificeAsAbility === true) {
        token.sacrificeAtNextEndStepAsAbility = true
        delete token.sacrificeAtNextEndStepControllerSeatId
        delete token.sacrificeAtNextEndStepSourceCardId
      }
      applyCopyExceptions(token, { ...step,
        ...(step.basePower !== null && typeof step.basePower === 'object' ? { basePower: Math.max(0, Math.min(999, evaluateQuantity(ctx, step.basePower))) } : {}),
        ...(step.baseToughness !== null && typeof step.baseToughness === 'object' ? { baseToughness: Math.max(0, Math.min(999, evaluateQuantity(ctx, step.baseToughness))) } : {}) })
      if (Array.isArray(step.addActivated)) {
        const added = step.addActivated.filter((ability) => ability?.kind === 'activated').flatMap((ability) => activatedAbility(ability))
        token.copiedActivatedAbilities = [...(token.copiedActivatedAbilities ?? []), ...added]
      }
      // B22: the added triggered abilities, kept with the exceptions an earlier copy had (as an entering copy's, marks/shared.mjs).
      if (Array.isArray(step.addTriggers)) {
        const added = step.addTriggers.filter((ability) => ability?.kind === 'triggered').flatMap((ability) => triggeredAbility(ability))
        token.copiedTriggeredAbilities = [...(token.copiedTriggeredAbilities ?? []).filter((trigger) => trigger.granted !== true), ...structuredClone(added)]
      }
      if (Number.isSafeInteger(step.startingLoyalty)) {
        token.loyalty = String(step.startingLoyalty)
        token.numberCounter = step.startingLoyalty
        token.showNumberCounter = true
      }
      if (step.goadedForGame) {
        getRuntimeArray(ctx.turnState, 'continuousEffects').push({ id: randomUUID(), targetCardId: token.id, layer: 'ability',
          operation: { type: 'goad' }, duration: 'permanent', controllerSeatId: ctx.stackObject.controllerSeatId,
          timestamp: ctx.turnState.nextEffectTimestamp ?? 1 })
        ctx.turnState.nextEffectTimestamp = (ctx.turnState.nextEffectTimestamp ?? 1) + 1
      }
      if (step.attacking?.defender && ctx.turnState.activeSeatId === stackObject.controllerSeatId
        && COMBAT_STEPS.has(ctx.turnState.step)) {
        const defender = resolvePlayer(ctx, step.attacking.defender)
        if (defender && defender.id !== stackObject.controllerSeatId && !defender.isEliminated) {
          const attackers = getRuntimeArray(ctx.turnState, 'attackers')
          if (!attackers.some((entry) => entry.cardId === token.id)) {
            attackers.push({ cardId: token.id, defenderSeatId: defender.id })
          }
        }
      }
      if (step.linkToSource === true) linkTokenToSource(ctx, token)
      created.push({ cardId: token.id, seatId: token.ownerSeatId })
    }
    if (step.bind !== undefined) ctx.bindings[step.bind] = created
    return undefined
  },
  describe: () => 'create a token copy',
})

// Create a token copy of an artifact for `for` (default: the controller):
// the source permanent (`fromSource`) or a stored snapshot.
export const copyArtifactAsToken = defineOp({
  op: 'copyArtifactAsToken',
  // `imprinted`: the artifact card imprinted on the source while it is still
  // exiled with it.
  fields: {
    for: optional(PLAYER_REF),
    fromSource: optional(literal(true)),
    imprinted: optional(literal(true)),
    snapshot: optional(json({ maxLength: 100000 })),
  },
  execute(ctx, step) {
    const controller = resolvePlayer(ctx, step.for ?? 'you')
    const sourcePermanent = findBattlefieldCard(ctx.seats, ctx.stackObject.sourceCardId)?.card
    if (step.imprinted) {
      const artifact = ctx.seats.flatMap((seat) => seat.exileCards ?? [])
        .find((card) => card.id === sourcePermanent?.imprintedCardId && card.exiledWithCardId === sourcePermanent.id)
      if (!artifact || !/\bArtifact\b/i.test((artifact.type_line ?? '').split('//', 1)[0])) return undefined
      createArtifactTokenCopyForRules(ctx.seats, ctx.turnState, controller, artifact, ctx.events)
      return undefined
    }
    const source = step.fromSource
      ? sourcePermanent
      : step.snapshot
    createArtifactTokenCopyForRules(ctx.seats, ctx.turnState, controller, source, ctx.events)
    return undefined
  },
  describe: () => 'create a token copy of an artifact',
})

// Copy the spell with the given stack id `count` times under its controller,
// or under `for` (that player copies it; nothing happens when that player
// is gone or was not chosen).
export const copySpell = defineOp({
  op: 'copySpell',
  // EK5: `chooseNewTargets`: "you may choose new targets for the copy"
  // (conspire, casualty): each copy's controller keeps or changes each target.
  fields: { stackObjectId: string({ maxLength: 64 }), count: integer({ min: 1, max: 100 }), for: optional(PLAYER_REF),
    chooseNewTargets: optional(literal(true)), nonlegendary: optional(literal(true)), startingLoyalty: optional(integer({ min: 0, max: 999 })) },
  execute(ctx, step) {
    const copier = step.for === undefined ? null : resolvePlayer(ctx, step.for)
    if (step.for !== undefined && !copier) return undefined
    const error = copySpellForRules(ctx.seats, ctx.turnState, ctx.stackObject,
      { sourceStackObjectId: step.stackObjectId, count: step.count,
        ...(copier ? { controllerSeatId: copier.id } : {}),
        ...(step.chooseNewTargets ? { chooseNewTargets: true } : {}),
        ...(step.nonlegendary ? { nonlegendary: true } : {}),
        ...(Number.isSafeInteger(step.startingLoyalty) ? { startingLoyalty: step.startingLoyalty } : {}) }, ctx.events)
    return error ? step.error ?? error : undefined
  },
  describe: () => 'copy a spell',
})

// Copy a spell card linked to this artifact, as Isochron Scepter and Panoptic
// Mirror do. Targets are chosen anew when the copied spell has targets.
export const copyLinkedSpell = defineOp({
  op: 'copyLinkedSpell',
  // `card`, or `imprinted`: the card imprinted on the source (Isochron
  // Scepter, Panoptic Mirror).
  // `cardFrom`: a binding holding the chosen card ({ cardId }).
  fields: { card: optional(string({ maxLength: 64 })), cardFrom: optional(BINDING_NAME),
    imprinted: optional(literal(true)), chooseNewTargets: optional(boolean()) },
  execute(ctx, step) {
    const source = findBattlefieldCard(ctx.seats, ctx.stackObject.sourceCardId)?.card
    const bound = step.cardFrom === undefined ? null : ctx.bindings[step.cardFrom]
    const cardId = step.imprinted ? source?.imprintedCardId
      : step.cardFrom !== undefined ? (Array.isArray(bound) ? bound[0] : bound)?.cardId : step.card
    const card = ctx.seats.flatMap((seat) => seat.exileCards ?? [])
      .find((item) => typeof cardId === 'string' && item.id === cardId && item.exiledWithCardId === source?.id)
    if (!source || !card) return undefined
    const instructions = structuredClone(getCardSpell(card)?.effect ?? [])
    const targets = inferTargetsFromInstructions(instructions)
    const copy = {
      id: randomUUID(), kind: 'spell', sourceCardId: card.id,
      ownerSeatId: ctx.stackObject.controllerSeatId,
      controllerSeatId: ctx.stackObject.controllerSeatId,
      cardSnapshot: structuredClone(card), instructions, targets,
      spellCopy: true, castWithoutPayingManaCost: true,
      ...(step.chooseNewTargets !== false && targets.length > 0
        ? { copyTargetSelectionPending: true, copyTargetIndex: 0 } : {}),
    }
    ctx.turnState.stack ??= []
    ctx.turnState.stack.push(copy)
    ctx.events.push({ type: 'spell-copy-created', sourceCardId: source.id,
      cardName: card.name, controllerSeatId: ctx.stackObject.controllerSeatId })
    return undefined
  },
  describe: () => 'copy a linked spell',
})

// Create a spell copy from a card already exiled by the resolving effect.
export const copySpellCard = defineOp({
  op: 'copySpellCard',
  // `card`, or `cardFrom`: a binding holding { cardId } (a loop entry).
  fields: {
    card: optional(string({ maxLength: 64 })),
    cardFrom: optional(BINDING_NAME),
    castWithoutPayingManaCost: optional(boolean()),
    manaCost: optional(json({ maxLength: 1000 })),
  },
  execute(ctx, step) {
    const bound = step.cardFrom === undefined ? null : ctx.bindings[step.cardFrom]
    const cardId = step.cardFrom !== undefined ? (Array.isArray(bound) ? bound[0] : bound)?.cardId : step.card
    const card = ctx.seats.flatMap((seat) => seat.exileCards ?? [])
      .find((item) => item.id === cardId && item.exiledWithCardId === ctx.stackObject.sourceCardId)
    if (!card) return undefined
    const instructions = structuredClone(getCardSpell(card)?.effect ?? [])
    const copy = {
      id: randomUUID(), kind: 'spell', sourceCardId: card.id,
      ownerSeatId: ctx.stackObject.controllerSeatId,
      controllerSeatId: ctx.stackObject.controllerSeatId,
      cardSnapshot: structuredClone(card), instructions,
      targets: inferTargetsFromInstructions(instructions), spellCopy: true,
      castWithoutPayingManaCost: step.castWithoutPayingManaCost === true,
      ...(step.manaCost ? { manaCost: step.manaCost } : {}),
    }
    ctx.turnState.stack ??= []
    ctx.turnState.stack.push(copy)
    ctx.events.push({ type: 'spell-copy-created', sourceCardId: ctx.stackObject.sourceCardId,
      cardName: card.name, controllerSeatId: ctx.stackObject.controllerSeatId })
    return undefined
  },
  describe: () => 'copy an exiled spell card',
})

// Exile a random nonland card from a player's graveyard and create a free copy
// of it under the resolving ability controller's control.
export const copyRandomNonlandFromGraveyard = defineOp({
  op: 'copyRandomNonlandFromGraveyard',
  fields: { player: PLAYER_REF },
  execute(ctx, step) {
    const player = resolvePlayer(ctx, step.player)
    const candidates = player?.graveyardCards?.filter((card) =>
      !/\bLand\b/i.test((card.type_line ?? '').split(/\s+[—-]/, 1)[0])) ?? []
    if (candidates.length === 0) return undefined
    const card = candidates[randomInt(candidates.length)]
    card.ownerSeatId ??= player.id
    linkExiledCard(card, ctx.stackObject)
    const moved = moveCardToExile(ctx.seats, { id: card.id, sourceZone: 'graveyard',
      sourceSeatId: player.id, targetSeatId: card.ownerSeatId })
    if (!moved.ok) return moved.error
    const instructions = structuredClone(getCardSpell(card)?.effect ?? [])
    ctx.turnState.stack ??= []
    ctx.turnState.stack.push({ id: randomUUID(), kind: 'spell', sourceCardId: card.id,
      ownerSeatId: ctx.stackObject.controllerSeatId, controllerSeatId: ctx.stackObject.controllerSeatId,
      cardSnapshot: structuredClone(card), instructions,
      targets: inferTargetsFromInstructions(instructions), spellCopy: true,
      castWithoutPayingManaCost: true })
    ctx.events.push({ type: 'card-exiled', seatId: player.id, cardId: card.id,
      sourceCardId: ctx.stackObject.sourceCardId })
    ctx.events.push({ type: 'spell-copy-created', sourceCardId: ctx.stackObject.sourceCardId,
      cardName: card.name, controllerSeatId: ctx.stackObject.controllerSeatId })
    return undefined
  },
  describe: () => 'copy a random nonland graveyard card',
})

export const copyActivatedAbilitiesFromExiledCard = defineOp({
  op: 'copyActivatedAbilitiesFromExiledCard',
  fields: { card: string({ maxLength: 64 }) },
  execute(ctx, step) {
    const source = findBattlefieldCard(ctx.seats, ctx.stackObject.sourceCardId)?.card
    const card = ctx.seats.flatMap((seat) => seat.exileCards ?? [])
      .find((item) => item.id === step.card)
    if (!source || !card) return undefined
    source.copiedActivatedAbilities = structuredClone(
      getCardRuleDefinition(card)?.activatedAbilities ?? [],
    )
    return undefined
  },
  describe: () => 'copy activated abilities from an exiled card',
})

// Exile a creature card from a graveyard and create a token copy of it
// (`spec`: manaValue, power, toughness, colors, addColor, addSubtype,
// replaceSubtypes, addArtifact, temporaryKeywords).
export const createGraveyardCopyToken = defineOp({
  op: 'createGraveyardCopyToken',
  // `card`, or `cardFrom` (a bound card); `manaValue`: the mana value the
  // card must have (a quantity; by default its own).
  fields: { card: optional(string({ maxLength: 64 })), cardFrom: optional(BINDING_NAME), manaValue: optional(QUANTITY),
    spec: json({ maxLength: 4000 }) },
  execute(ctx, step) {
    const bound = step.cardFrom === undefined ? undefined : ctx.bindings?.[step.cardFrom]
    const cardId = step.card ?? (Array.isArray(bound) ? bound[0] : bound)?.cardId
    if (typeof cardId !== 'string') return undefined
    const graveyardCard = ctx.seats.flatMap((seat) => seat.graveyardCards ?? []).find((card) => card.id === cardId)
    const manaValue = step.manaValue !== undefined ? evaluateQuantity(ctx, step.manaValue)
      : step.spec?.manaValue ?? graveyardCard?.cmc
    const error = createGraveyardCreatureCopyTokenForRules(ctx.seats, ctx.turnState, ctx.stackObject,
      { ...step.spec, manaValue, targetCardId: cardId }, ctx.events)
    return error ? step.error ?? error : undefined
  },
  describe: () => 'create a token copy of a graveyard creature',
})

const COPY_EXCEPTIONS = object({
  power: optional(integer({ min: 0, max: 99 })),
  toughness: optional(integer({ min: 0, max: 99 })),
  colors: optional(arrayOf(literal('W', 'U', 'B', 'R', 'G'), { max: 5 })),
  addTypes: optional(arrayOf(string({ maxLength: 20 }), { max: 4 })),
  removeSupertypes: optional(arrayOf(literal('Legendary', 'Basic', 'Snow', 'World'), { max: 4 })),
  addSubtypes: optional(arrayOf(string({ maxLength: 40 }), { max: 4 })),
  addKeywords: optional(KEYWORDS),
  removeKeywords: optional(KEYWORDS),
  addKeywordValues: optional(object({ Toxic: optional(integer({ min: 1, max: 99 })) })),
  oracleText: optional(string({ maxLength: 500 })),
  // B22: card types that replace the copied ones (supertypes stay), subtypes that replace the copied ones, and added activated
  // abilities (imported ones: "it has '{2}, {T}, Sacrifice this token: You gain 3 life.'").
  setCardTypes: optional(arrayOf(literal('Artifact', 'Creature', 'Enchantment', 'Land'), { min: 1, max: 3 })),
  setSubtypes: optional(arrayOf(string({ maxLength: 40 }), { min: 1, max: 4 })),
  addActivated: optional(arrayOf(json({ maxLength: 8000 }), { min: 1, max: 3 })),
  // RV44: added static abilities, as compiled continuous effects of the token ("it has 'This token gets +1/+1 for each Construct you control'").
  addStaticEffects: optional(arrayOf(json({ maxLength: 4000 }), { min: 1, max: 3 })),
})

// Create a token that's a copy of a card (rule 707.2): the source permanent
// (`source`), or the card imprinted on the source (`imprinted`), optionally
// only while it is still exiled with the source (`linkedOnly`). `exceptions` are the copy's exceptions;
// `temporaryKeywords` last until end of turn; `exileAtNextEndStep` exiles
// the token at the beginning of the next end step.
// EF2: `of: 'bound'` copies the first card of the binding `cardFrom` while it
// is in exile ("exile target creature card from your graveyard ... create a
// token that's a copy of that card").
export const createCardCopyToken = defineOp({
  op: 'createCardCopyToken',
  fields: {
    of: literal('source', 'imprinted', 'bound'),
    cardFrom: optional(BINDING_NAME),
    // B30: `of: 'bound'` copies a card still in a graveyard instead ("a copy of target creature card in your graveyard"; it stays there).
    boundZone: optional(literal('exile', 'graveyard')),
    linkedOnly: optional(boolean()),
    requireCreature: optional(boolean()),
    exceptions: optional(COPY_EXCEPTIONS),
    temporaryKeywords: optional(KEYWORDS),
    exileAtNextEndStep: optional(boolean()),
    // A14: bind the tokens created ([{ cardId, seatId }]; "that token": enterAttacking, a delayed "exile that token").
    bind: optional(BINDING_NAME),
  },
  execute(ctx, step) {
    const { seats, turnState, stackObject } = ctx
    if (step.bind !== undefined) ctx.bindings[step.bind] = []
    const source = findBattlefieldCard(seats, stackObject.sourceCardId)?.card
    const bound = step.of === 'bound' && step.cardFrom !== undefined ? ctx.bindings[step.cardFrom] : undefined
    const boundId = (Array.isArray(bound) ? bound[0] : bound)?.cardId
    const card = step.of === 'source' ? source
      : step.of === 'bound' ? (typeof boundId === 'string'
        ? seats.flatMap((seat) => (step.boundZone === 'graveyard' ? seat.graveyardCards : seat.exileCards) ?? []).find((item) => item.id === boundId) : undefined)
      : seats.flatMap((seat) => seat.exileCards ?? []).find((item) => item.id === source?.imprintedCardId
        && (!step.linkedOnly || item.exiledWithCardId === source.id))
    const controller = seats.find((seat) => seat.id === stackObject.controllerSeatId && !seat.isEliminated)
    if ((!source && step.of !== 'bound') || !card || !controller) return undefined
    if (step.requireCreature && !/\bCreature\b/i.test(card.type_line ?? '')) return undefined
    // B22 (RV43): a token doubler applies to the token copy too (614.1a).
    const copies = replacedCopyCount(ctx, card.id, controller.id, 1)
    for (let index = 0; index < copies; index += 1) {
      const token = createCardCopyTokenForRules(seats, turnState, controller, card, step.exceptions ?? {}, ctx.events)
      if (step.exceptions?.addKeywordValues || step.exceptions?.removeKeywords) {
        applyCopyExceptions(token, step.exceptions)
      }
      // B22: the added activated abilities (707.9b), on top of the copied card's own.
      if (Array.isArray(step.exceptions?.addActivated)) {
        const added = step.exceptions.addActivated.filter((ability) => ability?.kind === 'activated').flatMap((ability) => activatedAbility(ability))
        token.copiedActivatedAbilities = [...(token.copiedActivatedAbilities ?? []), ...added]
      }
      if (step.exceptions?.addStaticEffects) token.copiedStaticEffects = [...(token.copiedStaticEffects ?? []), ...structuredClone(step.exceptions.addStaticEffects)]
      for (const keyword of step.temporaryKeywords ?? []) {
        getRuntimeArray(turnState, 'continuousEffects').push({ id: randomUUID(), targetCardId: token.id,
          duration: 'untilEndOfTurn', layer: 'ability', operation: { type: 'addKeyword', keyword },
          timestamp: turnState.nextEffectTimestamp ?? 1 })
        turnState.nextEffectTimestamp = (turnState.nextEffectTimestamp ?? 1) + 1
      }
      if (step.exileAtNextEndStep) {
        token.exileAtNextEndStepTurnNumber = turnState.turnNumber + (turnState.step === 'endStep' ? 1 : 0)
      }
      if (step.bind !== undefined && token?.id) ctx.bindings[step.bind] = [...ctx.bindings[step.bind], { cardId: token.id, seatId: controller.id }]
    }
    return undefined
  },
  describe: () => 'create a token copy of a card',
})

// MBC (Miss Highwater): create a token copy of each matching permanent snapshot a losing player controlled.
export const createLostPlayerCopies = defineOp({
  op: 'createLostPlayerCopies',
  fields: {
    anyTypes: arrayOf(string({ maxLength: 32 }), { min: 1, max: 8 }),
  },
  execute(ctx, step) {
    const entries = ctx.stackObject?.eventLostPermanents
    if (!Array.isArray(entries) || entries.length === 0) return undefined
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller) return undefined
    for (const entry of entries) {
      const card = entry?.card
      if (!card) continue
      const typeLine = String(entry.characteristics?.typeLine ?? card.type_line ?? '')
      if (!step.anyTypes.some((t) => new RegExp(`\\b${t}\\b`, 'i').test(typeLine))) continue
      const copies = replacedCopyCount(ctx, card.id, controller.id, 1)
      for (let i = 0; i < copies; i += 1) {
        createCardCopyTokenForRules(ctx.seats, ctx.turnState, controller, card, {}, ctx.events)
      }
    }
    return undefined
  },
  describe: () => 'create token copies of permanents a losing player controlled',
})

function setCopyColors(card, colors) {
  const withoutDevoid = (object) => (Array.isArray(object.keywords)
    ? { keywords: object.keywords.filter((keyword) => String(keyword).toLowerCase() !== 'devoid') } : {})
  Object.assign(card, { colors: [...colors] }, withoutDevoid(card))
  if (Array.isArray(card.card_faces)) card.card_faces = card.card_faces.map((face) => ({ ...face, colors: [...colors], ...withoutDevoid(face) }))
  delete card.printedSpellColors
  delete card.printedCardColors
}

export const copySpellWithColors = defineOp({
  op: 'copySpellWithColors',
  fields: { stackObjectId: string({ maxLength: 64 }), count: integer({ min: 1, max: 100 }), for: optional(PLAYER_REF),
    chooseNewTargets: optional(literal(true)), colors: arrayOf(literal('W', 'U', 'B', 'R', 'G'), { min: 0, max: 5 }) },
  execute(ctx, step) {
    const copier = step.for === undefined ? null : resolvePlayer(ctx, step.for)
    if (step.for !== undefined && !copier) return undefined
    const stack = getRuntimeArray(ctx.turnState, 'stack')
    const before = new Set(stack.map((item) => item.id))
    const eventsBefore = ctx.events.length
    const error = copySpellForRules(ctx.seats, ctx.turnState, ctx.stackObject,
      { sourceStackObjectId: step.stackObjectId, count: step.count,
        ...(copier ? { controllerSeatId: copier.id } : {}),
        ...(step.chooseNewTargets ? { chooseNewTargets: true } : {}) }, ctx.events)
    if (error) return step.error ?? error
    const copies = new Set()
    for (const item of stack) {
      if (before.has(item.id) || item.kind !== 'spell' || item.spellCopy !== true || !item.cardSnapshot) continue
      setCopyColors(item.cardSnapshot, step.colors)
      copies.add(item.id)
    }
    for (const event of ctx.events.slice(eventsBefore)) {
      if (event.type === 'spell-copied' && copies.has(event.stackObjectId)) event.spellColors = [...step.colors]
    }
    return undefined
  },
  describe: (step) => `copy a spell as [${step.colors.join(', ')}]`,
})
