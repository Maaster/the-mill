// A11 (round 42): additive pieces for the Round 41 leftovers and the attack/block cluster.
//
// - `becomeBlocked` (op): "Target unblocked attacking creature becomes blocked" (Trap Runner). The attacker stays
//   blocked with no creature blocking it (509.1h, the CW2 `remainsBlocked` flag): it assigns no combat damage unless it
//   has trample (702.19e). "Becomes blocked" abilities trigger (the `creature-becomes-blocked` event, blockerCount 0).
// - `addEntryCounters` (op): in a permanent spell's `entryProgram` ("As this creature enters, ... If you do, this creature
//   enters with a +1/+1 counter on it" / "... for each card revealed this way"): the resolving creature spell enters with
//   that many more +1/+1 counters (the same entry counters as riot or tribute; counter replacements apply as it enters).

import { findBattlefieldCard } from '../rules-characteristics.mjs'
import { BINDING_NAME, OBJECT_SET, resolveObjects } from './refs.mjs'
import { QUANTITY, evaluateQuantity } from './quantities.mjs'
import { optional, string } from './schema.mjs'
import { defineOp } from './ops/define.mjs'

export const becomeBlocked = defineOp({
  op: 'becomeBlocked',
  fields: { objects: OBJECT_SET },
  execute(ctx, step) {
    for (const { card } of resolveObjects(ctx, step.objects)) {
      const attack = (ctx.turnState.attackers ?? []).find((entry) => entry.cardId === card.id)
      if (!attack || attack.remainsBlocked === true
        || (ctx.turnState.blockers ?? []).some((blocker) => blocker.attackerId === card.id)) continue
      attack.remainsBlocked = true
      const attacker = findBattlefieldCard(ctx.seats, card.id)
      ctx.events.push({
        type: 'creature-becomes-blocked',
        cardId: card.id,
        seatId: attacker?.seat.id,
        defenderSeatId: attack.defenderSeatId,
        ...(attack.defenderCardId ? { targetCardId: attack.defenderCardId } : { targetSeatId: attack.defenderSeatId }),
        blockerCount: 0,
        blockerCardIds: [],
        combatCreatureCardIds: [],
      })
    }
    return undefined
  },
  describe: () => 'become blocked',
})

export const addEntryCounters = defineOp({
  op: 'addEntryCounters',
  fields: { amount: QUANTITY, counterType: optional(string({ maxLength: 40 })) },
  execute(ctx, step) {
    const spell = ctx.stackObject
    if (spell?.kind !== 'spell') return step.error ?? 'Only a resolving permanent spell enters with counters.'
    const amount = Math.max(0, Math.min(999, evaluateQuantity(ctx, step.amount)))
    if (step.counterType && step.counterType !== '+1/+1') {
      if (amount > 0) {
        spell.selfCastEntryCounters = [...(spell.selfCastEntryCounters ?? []), { counterType: step.counterType, amount }]
      }
      return undefined
    }
    spell.entryPlusOneCounters = Math.min(999, (Number.isSafeInteger(spell.entryPlusOneCounters) ? spell.entryPlusOneCounters : 0) + amount)
    return undefined
  },
  describe: (step) => `enter with ${step.counterType ?? '+1/+1'} counters`,
})

// A11R: "Note a creature type that hasn't been noted for this Saga": the chosen value (a binding of { value }) is noted on the
// ability's source permanent, for this object only (a permanent that left and came back is a new object, 400.7); the
// chooseName step's `excludeNotedOnSource` offers only types not noted yet.
export function notedOnSource(card) {
  const noted = card?.notedValues
  return noted && noted.exits === (card.battlefieldExits ?? 0) && Array.isArray(noted.values) ? noted.values : []
}

export const noteOnSource = defineOp({
  op: 'noteOnSource',
  fields: { valueFrom: BINDING_NAME },
  execute(ctx, step) {
    const value = ctx.bindings?.[step.valueFrom]?.value
    const card = findBattlefieldCard(ctx.seats, ctx.stackObject.sourceCardId)?.card
    if (!card || typeof value !== 'string' || !value) return undefined
    card.notedValues = { exits: card.battlefieldExits ?? 0, values: [...notedOnSource(card), value].slice(-50) }
    return undefined
  },
  describe: () => 'note a value on the source',
})

// A11F: who removed the counters of a `counter-removed` event ("When you remove the last ... counter"), kept off the
// event itself (events are snapshotted) and keyed by the event object.
const COUNTER_REMOVERS = new WeakMap()
export function noteCounterRemover(event, seatId) {
  if (event && typeof event === 'object' && Number.isSafeInteger(seatId)) COUNTER_REMOVERS.set(event, seatId)
}
export function counterRemoverSeatId(event) {
  return event && typeof event === 'object' ? COUNTER_REMOVERS.get(event) : undefined
}
