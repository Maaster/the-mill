// Noncombat damage through the canonical damage pipeline.

import { deriveCardCharacteristics, findBattlefieldCard, isCreature } from '../../rules-characteristics.mjs'
import { getCounterAmount } from '../../rules-state/rules-counters.mjs'
import { dealDamageForRules } from '../../rules-state/rules-damage.mjs'
import { QUANTITY, evaluateQuantity } from '../quantities.mjs'
import { BINDING_NAME, OBJECT_SET, liveSourceEntry, resolveObjects } from '../refs.mjs'
import { isReplacedSource } from '../source-object.mjs'
import { boolean, integer, json, literal, object, optional, string, union } from '../schema.mjs'
import { defineOp } from './define.mjs'
import { pendingReplacementDecision, replacementOrderFromAnswer } from '../resumable-events.mjs'

const BOUND = object({ binding: BINDING_NAME })

function boundValue(ctx, value, field) {
  if (value === null || typeof value !== 'object') return value
  const entry = ctx.bindings[value.binding]
  const first = Array.isArray(entry) ? entry[0] : entry
  // A chooseOption over cards binds the card id as { value }.
  return first?.[field] ?? (field === 'cardId' ? first?.value : undefined)
}

export const dealDamage = defineOp({
  op: 'dealDamage',
  decides: true,
  fields: {
    amount: QUANTITY,
    targetCardId: optional(union(string({ maxLength: 64 }), BOUND)),
    targetSeatId: optional(union(integer(), BOUND)),
    // T2-B5: deal damage simultaneously to every matching permanent in one batch (e.g. Draconic Intervention).
    objects: optional(OBJECT_SET),
    // Defaults to the stack object's source; can be a bound card.
    sourceCardId: optional(union(string({ maxLength: 64 }), BOUND)),
    sourceControllerSeatId: optional(integer()),
    sourceCardSnapshot: optional(json()),
    // Damage to a permanent applies only while that player controls it.
    targetControllerSeatId: optional(integer()),
    tapTargetIfColorlessIfDamaged: optional(boolean()),
    // DX3: "the damage can't be prevented" (615.12), for this damage only.
    cantBePrevented: optional(literal(true)),
    // B10: "If ~ would deal damage to a creature, that damage can't be prevented or dealt instead to another permanent or player" (Lava Burst).
    cantBePreventedOrRedirectedIfCreature: optional(literal(true)),
    // TX2: the permanent this damage was dealt to, as [{ cardId, seatId,
    // amount }] (empty when a player was dealt the damage, or none was dealt):
    // "if a creature dealt damage this way would die this turn".
    bind: optional(BINDING_NAME),
    // RV3: the player this damage was dealt to, as [{ seatId, amount }]
    // (empty when a permanent was dealt the damage, or none was dealt): "if a
    // player is dealt damage this way".
    bindPlayers: optional(BINDING_NAME),
    // TC9: the excess damage dealt to the target permanent this way, as
    // { value } (120.4a): beyond lethal damage for a creature (1 from a source
    // with deathtouch, 702.2c; none left if it already has lethal damage), its
    // loyalty for a planeswalker, its defense for a battle; the greatest of
    // those for a permanent of several of those types.
    bindExcess: optional(BINDING_NAME),
    // RW5: "if excess damage was dealt to a creature this way".
    excessOfCreature: optional(literal(true)),
  },
  execute(ctx, step, resume = {}) {
    const firstEvent = (ctx.events ?? []).length
    if (step.objects !== undefined) {
      const targetIds = Array.isArray(resume.state?.remainingIds)
        ? resume.state.remainingIds
        : resolveObjects(ctx, step.objects).map(({ card }) => card.id)
      const accumulated = Array.isArray(resume.state?.damaged) ? [...resume.state.damaged] : []
      const sourceCardId = boundValue(ctx, step.sourceCardId, 'cardId')
      for (let idx = 0; idx < targetIds.length; idx += 1) {
        const id = targetIds[idx]
        const stepStart = (ctx.events ?? []).length
        const err = dealDamageForRules(ctx.seats, ctx.turnState, ctx.stackObject, {
          targetCardId: id,
          sourceCardId,
          ...(Number.isSafeInteger(step.sourceControllerSeatId) ? { sourceControllerSeatId: step.sourceControllerSeatId } : {}),
          sourceCardSnapshot: step.sourceCardSnapshot,
          targetControllerSeatId: step.targetControllerSeatId,
          tapTargetIfColorlessIfDamaged: step.tapTargetIfColorlessIfDamaged,
          ...(step.cantBePrevented === true ? { cantBePrevented: true } : {}),
          ...(step.cantBePreventedOrRedirectedIfCreature === true ? { cantBePreventedOrRedirectedIfCreature: true } : {}),
        }, ctx.events, ({ sourceCard, sourcePermanent, sourceCharacteristics }) => evaluateQuantity({
          ...ctx,
          subject: null,
          damageSource: { card: sourceCard, permanent: sourcePermanent, characteristics: sourceCharacteristics },
        }, step.amount), {
          allowDecision: true,
          replacementOrder: idx === 0 && resume.state
            ? replacementOrderFromAnswer(resume.state, resume.answer)
            : undefined,
        })
        if (err?.pendingReplacementOrder) {
          const pending = err.pendingReplacementOrder
          const decidedIds = idx === 0 && resume.state ? replacementOrderFromAnswer(resume.state, resume.answer) : undefined
          return {
            decision: pendingReplacementDecision(pending),
            state: { replacementEvent: pending.event, remainingIds: targetIds.slice(idx), damaged: accumulated,
              ...(Array.isArray(decidedIds) && decidedIds.length > 0 ? { decidedIds } : {}),
              ...(pending.optionalEffectId ? { optionalEffectId: pending.optionalEffectId } : {}) },
          }
        }
        for (const event of (ctx.events ?? []).slice(stepStart)) {
          if (event.type === 'damage-dealt' && typeof event.targetCardId === 'string'
            && Number.isSafeInteger(event.amount) && event.amount > 0) {
            accumulated.push({ cardId: event.targetCardId, seatId: event.targetControllerSeatId ?? event.targetSeatId, amount: event.amount })
          }
        }
      }
      if (step.bind !== undefined) ctx.bindings[step.bind] = accumulated
      return undefined
    }
    if (isReplacedSource(ctx, boundValue(ctx, step.targetCardId, 'cardId'))) {
      if (step.bind !== undefined) ctx.bindings[step.bind] = []
      if (step.bindPlayers !== undefined) ctx.bindings[step.bindPlayers] = []
      if (step.bindExcess !== undefined) ctx.bindings[step.bindExcess] = { value: 0 }
      return undefined
    }
    const sourceCardId = boundValue(ctx, step.sourceCardId, 'cardId')
    // TX4: a bound source (a trigger event's creature) that has left the
    // battlefield deals the damage as it last existed there (608.2h).
    const lastKnown = step.sourceCardSnapshot === undefined && step.sourceCardId?.binding !== undefined
      && typeof sourceCardId === 'string' && !findBattlefieldCard(ctx.seats, sourceCardId)
      ? (ctx.turnState.lastKnownInformation ?? []).findLast((entry) => entry.cardId === sourceCardId)
      : undefined
    const lastKnownSource = lastKnown?.card
    const spec = {
      targetCardId: boundValue(ctx, step.targetCardId, 'cardId'),
      targetSeatId: boundValue(ctx, step.targetSeatId, 'seatId'),
      sourceCardId,
      sourceCardSnapshot: step.sourceCardSnapshot ?? lastKnownSource,
      ...(Number.isSafeInteger(step.sourceControllerSeatId)
        ? { sourceControllerSeatId: step.sourceControllerSeatId }
        : lastKnownSource && Number.isSafeInteger(lastKnown.controllerSeatId)
          ? { sourceControllerSeatId: lastKnown.controllerSeatId } : {}),
      targetControllerSeatId: step.targetControllerSeatId,
      tapTargetIfColorlessIfDamaged: step.tapTargetIfColorlessIfDamaged,
      ...(step.cantBePrevented === true ? { cantBePrevented: true } : {}),
      ...(step.cantBePreventedOrRedirectedIfCreature === true ? { cantBePreventedOrRedirectedIfCreature: true } : {}),
    }
    const excessTarget = step.bindExcess !== undefined && typeof spec.targetCardId === 'string'
      ? findBattlefieldCard(ctx.seats, spec.targetCardId) : null
    const before = excessTarget ? excessThresholds(ctx, excessTarget.card) : null
    let sourceHasDeathtouch = false
    const error = dealDamageForRules(ctx.seats, ctx.turnState, ctx.stackObject, spec, ctx.events,
      ({ sourceCard, sourcePermanent, sourceCharacteristics }) => (sourceHasDeathtouch = (sourceCharacteristics?.keywords ?? [])
        .some((keyword) => String(keyword).toLocaleLowerCase('en') === 'deathtouch'), evaluateQuantity({
        ...ctx,
        subject: Number.isSafeInteger(spec.targetSeatId)
          ? ctx.seats.find((seat) => seat.id === spec.targetSeatId && !seat.isEliminated) ?? null
          : null,
        damageSource: { card: sourceCard, permanent: sourcePermanent, characteristics: sourceCharacteristics },
      }, step.amount)), { allowDecision: true,
        replacementOrder: resume.state ? replacementOrderFromAnswer(resume.state, resume.answer) : undefined })
    if (error?.pendingReplacementOrder) {
      const pending = error.pendingReplacementOrder
      const decidedIds = resume.state ? replacementOrderFromAnswer(resume.state, resume.answer) : undefined
      return { decision: pendingReplacementDecision(pending),
        state: { replacementEvent: pending.event,
          ...(Array.isArray(decidedIds) && decidedIds.length > 0 ? { decidedIds } : {}),
          ...(pending.optionalEffectId ? { optionalEffectId: pending.optionalEffectId } : {}) } }
    }
    if (step.bindExcess !== undefined && !error?.pendingReplacementOrder) {
      const dealt = (ctx.events ?? []).slice(firstEvent).filter((event) => event.type === 'damage-dealt'
        && event.targetCardId === spec.targetCardId && Number.isSafeInteger(event.amount) && event.amount > 0)
        .reduce((total, event) => total + event.amount, 0)
      const thresholds = before && (step.excessOfCreature !== true || before.creature) ? [
        ...(before.creature ? [before.lethal === 0 ? 0 : sourceHasDeathtouch ? 1 : before.lethal] : []),
        ...(before.loyalty !== null ? [before.loyalty] : []), ...(before.defense !== null ? [before.defense] : []),
      ] : []
      ctx.bindings[step.bindExcess] = { value: thresholds.length && dealt > 0 ? Math.max(0, dealt - Math.max(...thresholds)) : 0 }
    }
    if (step.bind !== undefined) {
      ctx.bindings[step.bind] = (ctx.events ?? []).slice(firstEvent)
        .filter((event) => event.type === 'damage-dealt' && typeof event.targetCardId === 'string'
          && Number.isSafeInteger(event.amount) && event.amount > 0)
        .map((event) => ({ cardId: event.targetCardId, seatId: event.targetControllerSeatId ?? event.targetSeatId,
          amount: event.amount }))
    }
    if (step.bindPlayers !== undefined) {
      ctx.bindings[step.bindPlayers] = (ctx.events ?? []).slice(firstEvent)
        .filter((event) => event.type === 'damage-dealt' && typeof event.targetCardId !== 'string'
          && Number.isSafeInteger(event.targetSeatId) && Number.isSafeInteger(event.amount) && event.amount > 0)
        .map((event) => ({ seatId: event.targetSeatId, amount: event.amount }))
    }
    return error ? step.error ?? error : undefined
  },
  describe: () => 'deal damage',
})

// Two creatures fight (rule 701.14): each deals damage equal to its power to
// the other. Nothing happens unless both are still creatures with a power.
export const fight = defineOp({
  op: 'fight',
  // `firstAttachedBySource`: the first fighter is the creature the source is
  // attached to (nothing happens when it is unattached).
  fields: {
    // O7D: the first fighter can be a bound card (`{ binding }`), as for dealDamage's source.
    first: optional(union(string({ maxLength: 64 }), BOUND)),
    firstAttachedBySource: optional(literal(true)),
    second: union(string({ maxLength: 64 }), BOUND),
  },
  execute(ctx, step) {
    const { seats, turnState } = ctx
    const eventCardId = ctx.legacyInstruction?.eventCardId ?? ctx.stackObject?.eventCardId
    const expectedEventExits = ctx.stackObject?.eventCardExits
    const checkBoundExits = (spec, found) => {
      if (!found) return true
      if (typeof spec === 'string' && spec === eventCardId && Number.isSafeInteger(expectedEventExits)) {
        return (found.card.battlefieldExits ?? 0) === expectedEventExits
      }
      if (!spec || typeof spec !== 'object' || typeof spec.binding !== 'string') return true
      const raw = ctx.bindings?.[spec.binding]
      const entry = Array.isArray(raw) ? raw[0] : raw
      return !Number.isSafeInteger(entry?.exits) || (found.card.battlefieldExits ?? 0) === entry.exits
    }
    const first = step.firstAttachedBySource
      ? liveSourceEntry(ctx)?.card.attachedToCardId : boundValue(ctx, step.first, 'cardId')
    const second = boundValue(ctx, step.second, 'cardId')
    const fighters = [[first, step.firstAttachedBySource ? null : step.first], [second, step.second]].map(([cardId, spec]) => {
      const found = findBattlefieldCard(seats, cardId)
      if (!checkBoundExits(spec, found)) return null
      const characteristics = found
        ? deriveCardCharacteristics(found.card, turnState.continuousEffects ?? [], seats, turnState) : null
      return found && isCreature(found.card, characteristics) && Number.isSafeInteger(characteristics.power)
        ? { card: found.card, power: Math.max(0, characteristics.power) } : null
    })
    if (fighters.some((fighter) => !fighter)) return undefined
    for (const fighter of fighters) fighter.card.foughtTurnNumber = turnState.turnNumber
    // B20: each creature that fights is reported ("whenever a creature you control fights", 701.14); a fight that doesn't
    // happen (a creature gone or no longer a creature, 701.14b) reports nothing.
    for (const [fighter, other] of [[fighters[0], fighters[1]], [fighters[1], fighters[0]]]) {
      ctx.events.push({ type: 'creature-fought', cardId: fighter.card.id, seatId: findBattlefieldCard(seats, fighter.card.id)?.seat.id,
        otherCardId: other.card.id, objectExits: { [fighter.card.id]: fighter.card.battlefieldExits ?? 0 } })
    }
    return {
      branch: [[fighters[0], fighters[1]], [fighters[1], fighters[0]]].map(([source, target]) => ({
        op: 'dealDamage',
        sourceCardId: source.card.id,
        ...(Number.isSafeInteger(findBattlefieldCard(seats, source.card.id)?.seat.id)
          ? { sourceControllerSeatId: findBattlefieldCard(seats, source.card.id).seat.id } : {}),
        targetCardId: target.card.id,
        amount: source.power,
      })),
    }
  },
  describe: () => 'fight',
})

// TC9: what damage to a permanent must exceed to be excess damage (120.4a).
function excessThresholds(ctx, card) {
  const characteristics = deriveCardCharacteristics(card, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
  const types = String(characteristics.typeLine ?? '').split(/\s+[—-]\s+/, 1)[0]
  const creature = /\bCreature\b/i.test(types) && characteristics.toughness !== null
  const damage = Number.isSafeInteger(card.damageMarked) ? card.damageMarked : 0
  return {
    creature,
    lethal: creature ? (card.deathtouchDamageMarked === true ? 0 : Math.max(0, characteristics.toughness - damage)) : 0,
    loyalty: /\bPlaneswalker\b/i.test(types) ? getCounterAmount(card, 'loyalty') : null,
    defense: /\bBattle\b/i.test(types) ? getCounterAmount(card, 'defense') : null,
  }
}
