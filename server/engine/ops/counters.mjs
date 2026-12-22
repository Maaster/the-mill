// Putting counters on permanents, removing them, and doubling them.

import { findBattlefieldCard } from '../../rules-characteristics.mjs'
import { randomInt } from '../random.mjs'
import {
  adjustPermanentCounter,
  getCounterAmount,
  getCounterProperty,
  getPermanentCounterTypes,
  getPlayerCounterTypes,
} from '../../rules-state/rules-counters.mjs'
import { adjustPermanentCounterForRules } from '../../rules-state.mjs'
import { replacedCounterAmount, replacedPlayerCounterAmount } from '../../rules-state/counter-replacements.mjs'
import { addTurnEntryCounterGrant, canReceiveCounters, chosenOf, counterAddedEvent, noteCounterPutters, noteCounterRemover, placeCounters, removalsOf, takeCounters } from '../counter-helpers.mjs'
import { OBJECT_FILTER } from '../filters.mjs'
import { QUANTITY, evaluateQuantity } from '../quantities.mjs'
import { BINDING_NAME, OBJECT_SET, PLAYER_REF, PLAYER_SET, resolveObjects, resolvePlayer, resolvePlayers } from '../refs.mjs'
import { arrayOf, boolean, integer, json, literal, optional, string } from '../schema.mjs'
import { defineOp } from './define.mjs'
import { notePlusOneCounterPutThisTurn } from '../domains/turn-event-tracking.mjs'
import { putTimeCountersOnExiledCard } from '../exile-and-escape-helpers.mjs'

const COUNTER_TYPE = {
  kind: 'counterType',
  check(value, path) {
    return getCounterProperty(value) === null ? `${path}: unsupported counter type` : null
  },
}

// Loyalty counters live in `numberCounter` (falling back to printed loyalty).
function addLoyalty(ctx, card, seat, counterType, amount) {
  const current = Number.isSafeInteger(card.numberCounter)
    ? card.numberCounter
    : Number.parseInt(card.loyalty ?? '0', 10)
  if (!Number.isSafeInteger(current)) return 0
  const adjusted = Math.min(999, current + amount)
  const added = adjusted - current
  if (added > 0) {
    card.numberCounter = adjusted
    card.showNumberCounter = true
    ctx.events.push({ type: 'counter-added', cardId: card.id, seatId: seat.id, counterType, amount: added })
  }
  return added
}

// Counters are capped at 999. The event's `counterType` is the given name,
// so keep the legacy spelling ('+1/+1', 'charge', 'Level', ...).
export const addCounters = defineOp({
  op: 'addCounters',
  // MY6: the order of counter-placement replacements may be asked.
  decides: true,
  fields: {
    objects: OBJECT_SET,
    // Some card abilities place counters on a card while it remains exiled.
    zone: optional(literal('exile')),
    // The kind of counter, or `counterTypeFrom`: a chooseOption binding
    // ({ value }) holding the kind, or `randomFrom` (B13: Crystalline Giant).
    counterType: optional(COUNTER_TYPE),
    counterTypeFrom: optional(BINDING_NAME),
    randomFrom: optional(arrayOf(COUNTER_TYPE, { min: 1, max: 20 })),
    excludeExisting: optional(literal(true)),
    amount: QUANTITY,
    // Mentor: also report which creature mentored the target.
    // B5: the player who puts the counters ("target player puts a +1/+1 counter on ..."), when not the ability's controller.
    by: optional(PLAYER_REF),
    mentorSourceCardId: optional(string({ maxLength: 64 })),
    // Add the counters now on the permanent (`remaining`) to the event.
    reportRemaining: optional(boolean()),
    // Some legacy card actions changed counters without publishing an event.
    reportEvent: optional(boolean()),
    // RV4: bind the permanents counters were put on as [{ cardId, seatId, amount }] (RV44: the number put, after replacements)
    // ("put three +1/+1 counters on target land you control. If you do, that
    // land becomes ...").
    bind: optional(BINDING_NAME),
  },
  execute(ctx, rawStep, resume = {}) {
    // RV4 (with MY6's resume): the binding starts empty, not again after a replacement-order choice.
    if (rawStep.bind !== undefined && !resume.state) ctx.bindings[rawStep.bind] = []
    let chosenType = rawStep.counterTypeFrom === undefined ? undefined : ctx.bindings?.[rawStep.counterTypeFrom]?.value
    if (rawStep.counterTypeFrom !== undefined && typeof chosenType !== 'string') return undefined
    if (Array.isArray(rawStep.randomFrom) && rawStep.randomFrom.length > 0 && !resume.state) {
      const candidates = resolveObjects(ctx, rawStep.objects)
      const firstCard = candidates[0]?.card
      const pool = rawStep.excludeExisting === true && firstCard
        ? rawStep.randomFrom.filter((kind) => getCounterAmount(firstCard, kind) <= 0)
        : rawStep.randomFrom
      if (pool.length === 0) return undefined
      chosenType = pool[randomInt(pool.length)]
    }
    const step = chosenType === undefined ? rawStep : { ...rawStep, counterType: chosenType }
    if (typeof step.counterType !== 'string' && !resume.state) return 'The counter kind is missing.'
    // After a replacement-order choice: the objects and amounts as first resolved.
    const targets = resume.state?.targets
      ? resume.state.targets.map(({ cardId, amount }) => {
        const found = ctx.seats.flatMap((seat) => [...(seat.battlefieldCards ?? []), ...(seat.exileCards ?? [])]
          .filter((card) => card.id === cardId).map((card) => ({ card, seat })))[0]
        return found ? { ...found, amount } : null
      }).filter(Boolean)
      : (step.zone === 'exile'
        // W1N: or the exiled cards a binding holds ("put a fetch counter on each of them").
        ? ((ids) => ctx.seats.flatMap((seat) => (seat.exileCards ?? [])
          .filter((card) => ids.includes(card.id)).map((card) => ({ card, seat }))))(
          step.objects.binding !== undefined ? [ctx.bindings?.[step.objects.binding]].flat().map((entry) => entry?.cardId) : [step.objects.card])
        : resolveObjects(ctx, step.objects)).map((entry) => ({ ...entry, amount: evaluateQuantity(ctx, step.amount) }))
    for (const [index, { card, seat, amount: placed }] of targets.entries()) {
      if (!Number.isSafeInteger(placed) || placed <= 0) continue
      // MY6: counter-placement replacements on the battlefield (Hardened Scales).
      const putterSeatId = step.by !== undefined ? resolvePlayer(ctx, step.by)?.id : ctx.stackObject?.controllerSeatId
      const fromModularTrigger = ctx.stackObject?.kind === 'triggeredAbility'
        && (ctx.stackObject?.label === 'Modular' || /'s modular$/i.test(String(ctx.stackObject?.label ?? '')))
      const replaced = step.zone === 'exile' ? { amount: placed }
        : replacedCounterAmount(ctx.seats, ctx.turnState, seat, card, step.counterType, placed, { allowDecision: true,
          putterSeatId,
          fromModularTrigger,
          replacementOrder: index === 0 && resume.state ? resume.answer?.cardIds : undefined })
      if (replaced.pendingReplacementOrder) {
        const pending = replaced.pendingReplacementOrder
        return { decision: { type: 'orderObjects', chooserSeatId: pending.chooserSeatId,
          prompt: 'Choose the order to apply these replacement effects.', options: pending.options },
        state: { targets: targets.slice(index).map((entry) => ({ cardId: entry.card.id, amount: entry.amount })) } }
      }
      const amount = replaced.amount
      if (!Number.isSafeInteger(amount) || amount <= 0) continue
      if (step.zone === 'exile') {
        card.counters ??= {}
        const nestedType = Object.keys(card.counters).find((type) =>
          type.toLocaleLowerCase('en') === step.counterType.trim().toLocaleLowerCase('en'))
        if (!nestedType) card.counters[step.counterType] = 0
      }
      const eventStart = ctx.events.length
      const added = step.counterType.trim().toLocaleLowerCase('en') === 'loyalty'
        ? addLoyalty(ctx, card, seat, step.counterType, amount)
        : adjustPermanentCounterForRules(seat, card, step.counterType, amount, ctx.events, ctx.turnState)
      if (step.by !== undefined) noteCounterPutters(ctx.events.slice(eventStart), resolvePlayer(ctx, step.by)?.id)
      if (added > 0 && step.counterType === '+1/+1' && step.zone !== 'exile' && Number.isSafeInteger(putterSeatId)) {
        notePlusOneCounterPutThisTurn(ctx.turnState, card.id, putterSeatId)
      }
      if (step.reportEvent === false) ctx.events.splice(eventStart)
      if (added > 0 && step.bind !== undefined && step.zone !== 'exile') ctx.bindings[step.bind].push({ cardId: card.id, seatId: seat.id, amount: added })
      if (added > 0 && step.reportRemaining && ctx.events.at(-1)?.type === 'counter-added') {
        ctx.events.at(-1).remaining = getCounterAmount(card, step.counterType)
      }
      if (added > 0 && step.mentorSourceCardId) {
        ctx.events.push({ type: 'creature-mentored', cardId: card.id, seatId: seat.id,
          sourceCardId: step.mentorSourceCardId })
      }
    }
    return undefined
  },
  describe: () => 'put counters',
})

// Move every counter (or every counter of one kind) from one permanent onto
// another, up to 999 of a kind on the receiver. The counters are put on, so
// counter-placement replacements apply (rule 122.5).
// B13: `eachKindNotOnTo: true` moves one counter of each kind on `from` not already on `to`;
// `anyNumber: true` (with optional `min`, `bindCount`) lets the controller move counters
// interactively from among `from` onto `to` (Slippery Bogbonder, Goldberry).
export const moveCounters = defineOp({
  op: 'moveCounters',
  decides: true,
  // TC7: `amount` moves up to that many of the kind ("move a +1/+1 counter").
  fields: {
    from: OBJECT_SET,
    to: OBJECT_SET,
    counterType: optional(COUNTER_TYPE),
    amount: optional(QUANTITY),
    eachKindNotOnTo: optional(literal(true)),
    anyNumber: optional(literal(true)),
    min: optional(integer({ min: 0, max: 20 })),
    bind: optional(BINDING_NAME),
    bindCount: optional(BINDING_NAME),
  },
  execute(ctx, step, resume = {}) {
    if (resume.state?.placing) return placeCounters(ctx, addCounters, null, null, resume)
    const [target] = resolveObjects(ctx, step.to)
    const finish = (count, movedFrom, removals) => {
      // `bind`: one entry for each counter moved (of the `anyNumber` choice).
      if (step.bind && movedFrom) ctx.bindings[step.bind] = movedFrom
      if (step.bindCount) ctx.bindings[step.bindCount] = { value: count }
      return removals.length > 0 ? placeCounters(ctx, addCounters, target.card.id, takeCounters(ctx, removals)) : undefined
    }
    // The kinds that can go from `card` onto the receiver, with how many (`picks`: already chosen to move).
    const movable = (card, picks = []) => card.id === target.card.id ? [] : (step.counterType ? [step.counterType] : getPermanentCounterTypes(card))
      .map((kind) => ({ kind, amount: Math.min(getCounterAmount(card, kind) - chosenOf(picks, card.id, kind),
        999 - getCounterAmount(target.card, kind) - chosenOf(picks, null, kind)) }))
      .filter(({ kind, amount }) => amount > 0 && canReceiveCounters(ctx, target, kind))
    if (!target) return finish(0, [], [])
    if (step.anyNumber === true) {
      const min = step.min ?? 0
      const picks = [...(resume.state?.picks ?? [])]
      const pairs = () => resolveObjects(ctx, step.from).flatMap(({ card, seat }) => movable(card, picks).map(({ kind }) => ({ card, seat, kind })))
      // RV46R (122.5): the counters chosen are moved together when the choice is done.
      const moveChosen = () => picks.length < min ? finish(0, [], [])
        : finish(picks.length, picks.map(({ cardId, seatId }) => ({ cardId, seatId })), removalsOf(picks))
      if (resume.state) {
        const value = resume.answer?.value
        if (value === 'done') {
          if (picks.length < min) return `Move at least ${min} counter${min === 1 ? '' : 's'}.`
          return moveChosen()
        }
        const picked = pairs().find(({ card, kind }) => `${card.id}\0${kind}` === value)
        if (!picked) return 'Choose a counter to move.'
        picks.push({ cardId: picked.card.id, seatId: picked.seat.id, kind: picked.kind })
      }
      const current = pairs()
      if (current.length === 0) return moveChosen()
      const options = [
        ...(picks.length >= min ? [{ value: 'done', label: 'Done moving counters' }] : []),
        ...current.map(({ card, kind }) => ({ value: `${card.id}\0${kind}`, label: `${card.name} (${kind})` })),
      ]
      return {
        decision: {
          type: 'chooseOption',
          chooserSeatId: ctx.stackObject.controllerSeatId,
          prompt: `Choose a counter to move onto ${target.card.name} (${picks.length} moved).`,
          options,
        },
        state: { picks },
      }
    }
    const [source] = resolveObjects(ctx, step.from)
    if (!source) return finish(0, undefined, [])
    const limit = step.eachKindNotOnTo === true ? 1 : step.amount === undefined ? Infinity : evaluateQuantity(ctx, step.amount)
    if (limit !== Infinity && (!Number.isSafeInteger(limit) || limit <= 0)) return finish(0, undefined, [])
    const removals = movable(source.card)
      .filter(({ kind }) => step.eachKindNotOnTo !== true || getCounterAmount(target.card, kind) === 0)
      .map(({ kind, amount }) => ({ cardId: source.card.id, kind, amount: Math.min(amount, limit) }))
    return finish(removals.reduce((total, { amount }) => total + amount, 0), undefined, removals)
  },
  describe: () => 'move counters',
})

// LT3: "When this creature dies, put its counters on target creature you
// control": every counter the permanent had as it last existed (its event
// snapshot, `eventCardSnapshot`), put on the receiver, up to 999 of a kind.
// They are put on, so counter-placement replacements apply (rule 122.5).
export const putLastKnownCounters = defineOp({
  op: 'putLastKnownCounters',
  // `snapshot` is unfilled when the event had none: nothing is put.
  // A14: `fromSource`: the ability's source as it was when the ability was activated (it was sacrificed to pay the cost).
  decides: true,
  fields: { snapshot: optional(json({ maxLength: 100000 })), fromSource: optional(literal(true)), counterType: optional(COUNTER_TYPE), to: OBJECT_SET },
  execute(ctx, step, resume = {}) {
    if (resume.state?.placing) return placeCounters(ctx, addCounters, null, null, resume)
    const [target] = resolveObjects(ctx, step.to)
    const sourceSnapshot = step.fromSource === true && ctx.stackObject?.cardSnapshot?.id === ctx.stackObject?.sourceCardId ? ctx.stackObject.cardSnapshot : null
    const snapshot = sourceSnapshot ?? (step.snapshot && typeof step.snapshot === 'object' ? step.snapshot : null)
    if (!target || !snapshot || snapshot.id === target.card.id) return undefined
    const kinds = step.counterType !== undefined
      ? [step.counterType]
      : getPermanentCounterTypes(snapshot).filter((kind) => kind !== 'loyalty')
    return placeCounters(ctx, addCounters, target.card.id, kinds
      .map((kind) => ({ kind, amount: Math.min(getCounterAmount(snapshot, kind), Math.max(0, 999 - getCounterAmount(target.card, kind))) }))
      .filter(({ amount }) => amount > 0))
  },
  describe: () => 'put the counters a permanent last had',
})

// Remove up to `amount` counters of one kind from each permanent (or, with
// `among: true`, remove `amount` counters in total from among those permanents;
// does nothing if fewer than `amount` are available).
function stampCounterRemover(execute) {
  return (ctx, step, resume) => {
    const mark = ctx.events.length
    const result = execute(ctx, step, resume)
    for (const event of ctx.events.slice(mark)) {
      if (event?.type === 'counter-removed') noteCounterRemover(event, ctx.stackObject?.controllerSeatId)
    }
    return result
  }
}

export const removeCounters = defineOp({
  op: 'removeCounters',
  decides: true,
  fields: {
    objects: optional(OBJECT_SET),
    // B13: `players` with `allKinds: true`: remove all counters from matching players too (Mutated Cultist).
    players: optional(PLAYER_SET),
    // B13: the ability's chosen target, a permanent or a player ("target permanent or opponent").
    chosenTarget: optional(literal(true)),
    // The kind, or `counterTypeFrom`: a chooseOption binding holding it.
    counterType: optional(COUNTER_TYPE),
    counterTypeFrom: optional(BINDING_NAME),
    // L8: "remove all counters from it": every counter of every kind (the kind and amount are not read).
    allKinds: optional(literal(true)),
    // B13: "remove any number / up to N counters [of any kind] from [among] <permanents>".
    anyKind: optional(literal(true)),
    anyNumber: optional(literal(true)),
    // A6D: "remove N <kind> counters from among <permanents>": removes N in total
    // across matching permanents (asking which permanent when there is a choice).
    among: optional(literal(true)),
    amount: optional(QUANTITY),
    // Add the counters left (`remaining`) to the event.
    reportRemaining: optional(boolean()),
    // LT5: bind the permanents a counter was removed from, as [{ cardId,
    // seatId }] ("remove a +1/+1 counter from it. If you do, ...").
    bind: optional(BINDING_NAME),
    // B13: bind the total number of counters removed as a number ({ boundNumber }).
    bindCount: optional(BINDING_NAME),
  },
  // A11F: every counter removed by this step records who removed it (noteCounterRemover, "when you remove the last ...").
  execute: stampCounterRemover(function removeCountersExecute(ctx, step, resume = {}) {
    if (step.anyNumber === true) {
      const fixedType = step.anyKind === true ? null
        : (resume.state?.counterType ?? step.counterType ?? ctx.bindings?.[step.counterTypeFrom]?.value)
      if (step.anyKind !== true && (typeof fixedType !== 'string' || fixedType.length === 0)) {
        if (step.bind) ctx.bindings[step.bind] = []
        if (step.bindCount) ctx.bindings[step.bindCount] = { value: 0 }
        return undefined
      }
      const limit = resume.state ? resume.state.limit
        : (step.amount === undefined ? Number.POSITIVE_INFINITY : evaluateQuantity(ctx, step.amount))
      let removedCount = resume.state ? resume.state.removedCount : 0
      const removedFrom = resume.state ? [...resume.state.removedFrom] : []
      if (limit <= 0) {
        if (step.bind) ctx.bindings[step.bind] = removedFrom
        if (step.bindCount) ctx.bindings[step.bindCount] = { value: removedCount }
        return undefined
      }
      const pairs = () => {
        const list = []
        for (const { card, seat } of resolveObjects(ctx, step.objects ?? { all: {} })) {
          const kinds = step.anyKind === true ? getPermanentCounterTypes(card) : [fixedType]
          for (const kind of kinds) {
            if (getCounterAmount(card, kind) > 0) list.push({ card, seat, kind })
          }
        }
        return list
      }
      if (resume.state) {
        const value = resume.answer?.value
        if (value === 'done') {
          if (step.bind) ctx.bindings[step.bind] = removedFrom
          if (step.bindCount) ctx.bindings[step.bindCount] = { value: removedCount }
          return undefined
        }
        const sep = typeof value === 'string' ? value.indexOf('\0') : -1
        const pickedCardId = sep > 0 ? value.slice(0, sep) : ''
        const pickedKind = sep > 0 ? value.slice(sep + 1) : ''
        const picked = pairs().find(({ card, kind }) => card.id === pickedCardId && kind === pickedKind)
        if (!picked) return 'Choose a counter to remove.'
        let removed = 0
        if (picked.kind === 'loyalty') {
          const current = Number.isSafeInteger(picked.card.numberCounter) ? picked.card.numberCounter : getCounterAmount(picked.card, 'loyalty')
          if (current > 0) {
            picked.card.numberCounter = current - 1
            ctx.events.push({ type: 'counter-removed', cardId: picked.card.id, seatId: picked.seat.id, counterType: 'loyalty', amount: 1 })
            removed = 1
          }
        } else {
          removed = Math.abs(adjustPermanentCounterForRules(picked.seat, picked.card, picked.kind, -1, ctx.events))
        }
        if (removed > 0) {
          removedCount += removed
          removedFrom.push({ cardId: picked.card.id, seatId: picked.seat.id })
          if (step.reportRemaining && ctx.events.at(-1)?.type === 'counter-removed') {
            ctx.events.at(-1).remaining = getCounterAmount(picked.card, picked.kind)
          }
        }
      }
      const current = pairs()
      if (removedCount >= limit || current.length === 0) {
        if (step.bind) ctx.bindings[step.bind] = removedFrom
        if (step.bindCount) ctx.bindings[step.bindCount] = { value: removedCount }
        return undefined
      }
      const capText = Number.isFinite(limit) ? ` (up to ${limit - removedCount} more)` : ` (${removedCount} removed)`
      return {
        decision: {
          type: 'chooseOption',
          chooserSeatId: ctx.stackObject.controllerSeatId,
          prompt: `Choose a counter to remove${capText}.`,
          options: [
            { value: 'done', label: 'Done removing counters' },
            ...current.map(({ card, kind }) => ({ value: `${card.id}\0${kind}`, label: `${card.name} (${kind})` })),
          ],
        },
        state: { limit, counterType: fixedType, removedCount, removedFrom },
      }
    }
    if (step.among === true) {
      const counterType = resume.state?.counterType ?? step.counterType ?? ctx.bindings?.[step.counterTypeFrom]?.value
      if (typeof counterType !== 'string' || counterType.length === 0) {
        if (step.bind) ctx.bindings[step.bind] = []
        if (step.bindCount) ctx.bindings[step.bindCount] = { value: 0 }
        return undefined
      }
      let remaining = resume.state ? resume.state.remaining : evaluateQuantity(ctx, step.amount)
      const removedFrom = resume.state ? [...resume.state.removedFrom] : []
      let removedTotal = resume.state ? resume.state.removedTotal : 0
      if (!Number.isSafeInteger(remaining) || remaining <= 0) {
        if (step.bind) ctx.bindings[step.bind] = removedFrom
        if (step.bindCount) ctx.bindings[step.bindCount] = { value: removedTotal }
        return undefined
      }
      const available = () => resolveObjects(ctx, step.objects).filter(({ card }) => getCounterAmount(card, counterType) > 0)
      if (!resume.state) {
        if (step.bind) ctx.bindings[step.bind] = []
        if (step.bindCount) ctx.bindings[step.bindCount] = { value: 0 }
        const total = available().reduce((sum, { card }) => sum + getCounterAmount(card, counterType), 0)
        if (total < remaining) return undefined
      } else {
        const picked = available().find(({ card }) => card.id === resume.answer?.value)
        if (!picked) return 'Choose a permanent with a counter to remove.'
        const removed = adjustPermanentCounterForRules(picked.seat, picked.card, counterType, -1, ctx.events)
        if (removed !== 0) {
          removedFrom.push({ cardId: picked.card.id, seatId: picked.seat.id })
          if (step.reportRemaining) ctx.events.at(-1).remaining = getCounterAmount(picked.card, counterType)
          remaining -= 1
          removedTotal += 1
        }
      }
      if (remaining <= 0) {
        if (step.bind) ctx.bindings[step.bind] = removedFrom
        if (step.bindCount) ctx.bindings[step.bindCount] = { value: removedTotal }
        return undefined
      }
      const current = available()
      const currentTotal = current.reduce((sum, { card }) => sum + getCounterAmount(card, counterType), 0)
      if (currentTotal < remaining) {
        if (step.bind) ctx.bindings[step.bind] = []
        if (step.bindCount) ctx.bindings[step.bindCount] = { value: 0 }
        return undefined
      }
      if (current.length === 1 || currentTotal === remaining) {
        for (const { card, seat } of current) {
          const take = Math.min(remaining, getCounterAmount(card, counterType))
          if (take <= 0) continue
          const removed = adjustPermanentCounterForRules(seat, card, counterType, -take, ctx.events)
          if (removed !== 0) {
            removedFrom.push({ cardId: card.id, seatId: seat.id })
            if (step.reportRemaining) ctx.events.at(-1).remaining = getCounterAmount(card, counterType)
            remaining -= Math.abs(removed)
            removedTotal += Math.abs(removed)
          }
        }
        if (step.bind) ctx.bindings[step.bind] = remaining <= 0 ? removedFrom : []
        if (step.bindCount) ctx.bindings[step.bindCount] = { value: remaining <= 0 ? removedTotal : 0 }
        return undefined
      }
      return {
        decision: {
          type: 'chooseOption',
          chooserSeatId: ctx.stackObject.controllerSeatId,
          prompt: `Choose a permanent to remove a ${counterType} counter from (${remaining} remaining).`,
          options: current.map(({ card }) => ({ value: card.id, label: card.name })),
        },
        state: { remaining, counterType, removedFrom, removedTotal },
      }
    }
    if (step.bind) ctx.bindings[step.bind] = []
    let removedTotal = 0
    if (step.allKinds) {
      const chosen = step.chosenTarget ? (ctx.stackObject.targets ?? [])[0] : null
      const objSet = step.objects ? resolveObjects(ctx, step.objects)
        : typeof chosen?.cardId === 'string' ? resolveObjects(ctx, { card: chosen.cardId }) : []
      const playerSet = step.players ? resolvePlayers(ctx, step.players)
        : Number.isSafeInteger(chosen?.seatId) && typeof chosen?.cardId !== 'string' ? resolvePlayers(ctx, { seat: chosen.seatId }) : []
      for (const { card, seat } of objSet) {
        for (const kind of getPermanentCounterTypes(card)) {
          const count = getCounterAmount(card, kind)
          if (count <= 0) continue
          let removed = 0
          if (kind === 'loyalty') {
            card.numberCounter = 0
            ctx.events.push({ type: 'counter-removed', cardId: card.id, seatId: seat.id, counterType: 'loyalty', amount: count })
            removed = count
          } else {
            removed = Math.abs(adjustPermanentCounterForRules(seat, card, kind, -count, ctx.events))
          }
          if (removed > 0) {
            removedTotal += removed
            if (step.bind) ctx.bindings[step.bind].push({ cardId: card.id, seatId: seat.id })
          }
        }
      }
      for (const seat of playerSet) {
        for (const counterType of getPlayerCounterTypes(seat)) {
          const amount = getCounterAmount(seat, counterType)
          if (amount <= 0) continue
          adjustPermanentCounter(seat, counterType, -amount)
          const property = getCounterProperty(counterType)
          if (property && seat[property] === undefined) seat[property] = 0
          ctx.events.push({ type: 'counter-removed', seatId: seat.id, counterType, amount })
          removedTotal += amount
        }
      }
      if (step.bindCount) ctx.bindings[step.bindCount] = { value: removedTotal }
      return undefined
    }
    const counterType = step.counterType ?? ctx.bindings?.[step.counterTypeFrom]?.value
    if (typeof counterType !== 'string' || counterType.length === 0) {
      if (step.bindCount) ctx.bindings[step.bindCount] = { value: 0 }
      return undefined
    }
    for (const { card, seat } of resolveObjects(ctx, step.objects ?? { all: {} })) {
      const amount = evaluateQuantity(ctx, step.amount)
      if (!Number.isSafeInteger(amount) || amount <= 0) continue
      const removed = Math.abs(adjustPermanentCounterForRules(seat, card, counterType, -amount, ctx.events))
      if (removed > 0) {
        removedTotal += removed
        if (step.bind) ctx.bindings[step.bind].push({ cardId: card.id, seatId: seat.id })
        if (step.reportRemaining) ctx.events.at(-1).remaining = getCounterAmount(card, counterType)
      }
    }
    if (step.bindCount) ctx.bindings[step.bindCount] = { value: removedTotal }
    return undefined
  }),
  describe: () => 'remove counters',
})

// Double the counters on each permanent: every kind, or only `counterType`.
export const doubleCounters = defineOp({
  op: 'doubleCounters',
  fields: {
    objects: optional(OBJECT_SET),
    // Players' counters (poison, energy, experience, ...) are doubled too.
    players: optional(PLAYER_SET),
    counterType: optional(string({ maxLength: 40 })),
    // S6C: "for each kind of counter on it, give it another counter of that kind": one counter of each kind it has instead of doubling.
    one: optional(literal(true)),
    // S6C: the ability's chosen target, a permanent or a player ("target permanent or player").
    chosenTarget: optional(literal(true)),
  },
  execute(ctx, step) {
    const given = (holder, counterType) => (step.one === true ? 1 : getCounterAmount(holder, counterType))
    const chosen = step.chosenTarget ? (ctx.stackObject.targets ?? [])[0] : null
    const players = step.players ? resolvePlayers(ctx, step.players)
      : Number.isSafeInteger(chosen?.seatId) && typeof chosen?.cardId !== 'string' ? resolvePlayers(ctx, { seat: chosen.seatId }) : []
    const objects = step.objects ? resolveObjects(ctx, step.objects)
      : typeof chosen?.cardId === 'string' ? resolveObjects(ctx, { card: chosen.cardId }) : []
    for (const seat of players) {
      for (const counterType of getPlayerCounterTypes(seat)
        .filter((type) => step.counterType === undefined || type === step.counterType)) {
        adjustPermanentCounter(seat, counterType, given(seat, counterType))
      }
    }
    for (const { card, seat } of objects) {
      for (const counterType of getPermanentCounterTypes(card)
        .filter((type) => step.counterType === undefined || type === step.counterType)) {
        // LT3: a planeswalker's loyalty lives in `numberCounter` (addLoyalty
        // reports its own event).
        if (counterType === 'loyalty') {
          addLoyalty(ctx, card, seat, counterType, given(card, counterType))
          continue
        }
        // MY6: doubling puts counters, so counter-placement replacements apply.
        const added = adjustPermanentCounter(card, counterType, replacedCounterAmount(ctx.seats, ctx.turnState, seat, card,
          counterType, given(card, counterType)).amount)
        if (added > 0) {
          ctx.events.push({ type: 'counter-added', cardId: card.id, seatId: seat.id, counterType, amount: added })
        }
      }
    }
    return undefined
  },
  describe: () => 'double counters',
})

// Proliferate (rule 701.27): each chosen permanent and player gets one more
// counter of each kind it already has. Reports a `proliferate-resolved`
// event. The counters are added directly, as the legacy proliferate did
// (through counter-placement replacements on permanents, MY6).
export const proliferate = defineOp({
  op: 'proliferate',
  fields: {
    objects: optional(OBJECT_SET),
    players: optional(PLAYER_SET),
    // Fixed choices (the legacy resolved form).
    cardIds: optional(arrayOf(string({ maxLength: 64 }), { max: 100 })),
    seatIds: optional(arrayOf(integer(), { max: 16 })),
    // P6.4C: Ripples of Potential — bind permanents that had a counter put on them this way.
    bindPermanents: optional(BINDING_NAME),
  },
  execute(ctx, step) {
    const cards = step.objects ? resolveObjects(ctx, step.objects).map(({ card }) => card)
      : (step.cardIds ?? []).map((cardId) => ctx.seats.flatMap((seat) => seat.battlefieldCards ?? [])
        .find((card) => card.id === cardId)).filter(Boolean)
    const seats = step.players ? resolvePlayers(ctx, step.players)
      : (step.seatIds ?? []).map((seatId) => ctx.seats.find((seat) => seat.id === seatId && !seat.isEliminated))
        .filter(Boolean)
    // MY6: a permanent's counters go through counter-placement replacements.
    const controllerOf = (card) => ctx.seats.find((seat) => (seat.battlefieldCards ?? []).some((entry) => entry.id === card.id))
    // CN1: each kind put is reported (counter-added), put by the proliferating player.
    const putter = ctx.stackObject?.controllerSeatId
    const proliferatedPerms = []
    for (const item of cards) {
      let itemGotCounter = false
      for (const counterType of getPermanentCounterTypes(item)) {
        const added = adjustPermanentCounter(item, counterType, replacedCounterAmount(ctx.seats, ctx.turnState, controllerOf(item), item,
          counterType, 1, { putterSeatId: putter }).amount)
        const holder = controllerOf(item)
        if (added > 0 && holder) {
          itemGotCounter = true
          ctx.events.push(counterAddedEvent({ cardId: item.id, seatId: holder.id, counterType, amount: added }, putter))
        }
      }
      if (itemGotCounter) {
        const holder = controllerOf(item)
        if (holder) proliferatedPerms.push({ cardId: item.id, seatId: holder.id })
      }
    }
    if (step.bindPermanents !== undefined) {
      ctx.bindings[step.bindPermanents] = proliferatedPerms
    }
    for (const item of seats) {
      for (const counterType of getPermanentCounterTypes(item)) {
        const replaced = replacedPlayerCounterAmount(ctx.seats, ctx.turnState, item, counterType, 1, { putterSeatId: putter })
        const added = replaced > 0 ? adjustPermanentCounter(item, counterType, replaced) : 0
        if (added > 0) ctx.events.push(counterAddedEvent({ seatId: item.id, counterType, amount: added }, putter))
      }
    }
    // TT5: the player who proliferated ("whenever you proliferate"), the
    // resolving spell's or ability's controller.
    ctx.events.push({ type: 'proliferate-resolved',
      ...(Number.isSafeInteger(ctx.stackObject?.controllerSeatId) ? { seatId: ctx.stackObject.controllerSeatId } : {}), cardIds: step.objects ? cards.map((card) => card.id) : step.cardIds ?? [],
      seatIds: step.players ? seats.map((seat) => seat.id) : step.seatIds ?? [] })
    return undefined
  },
  describe: () => 'proliferate',
})

// B13: Choose a kind of counter present on any permanent in `objects`, binding `{ value: kind }`
// for follow-up `addCounters` (`counterTypeFrom`) or `removeCounters` steps (Aven Courier).
export const chooseCounterKind = defineOp({
  op: 'chooseCounterKind',
  decides: true,
  fields: {
    objects: OBJECT_SET,
    bind: BINDING_NAME,
    prompt: optional(string({ maxLength: 200 })),
  },
  execute(ctx, step, resume = {}) {
    const kinds = [...new Set(resolveObjects(ctx, step.objects).flatMap(({ card }) => getPermanentCounterTypes(card)))]
    if (kinds.length === 0) {
      delete ctx.bindings[step.bind]
      return undefined
    }
    if (kinds.length === 1 && !resume.state) {
      ctx.bindings[step.bind] = { value: kinds[0] }
      return undefined
    }
    if (resume.state) {
      const picked = kinds.find((kind) => kind === resume.answer?.value)
      if (!picked) return 'Choose a kind of counter on those permanents.'
      ctx.bindings[step.bind] = { value: picked }
      return undefined
    }
    return {
      decision: {
        type: 'chooseOption',
        chooserSeatId: ctx.stackObject.controllerSeatId,
        prompt: step.prompt ?? 'Choose a kind of counter.',
        options: kinds.map((kind) => ({ value: kind, label: kind })),
      },
      state: { kinds },
    }
  },
  describe: () => 'choose a kind of counter',
})

// B13: Grant a turn-scoped entry-counter modifier ("This turn, each creature you control enters
// with an additional +1/+1 counter on it", "When you next cast a creature spell this turn, that
// creature enters with an additional +1/+1 counter on it").
export const grantEntryCounters = defineOp({
  op: 'grantEntryCounters',
  fields: {
    kind: literal('thisTurn', 'nextCreatureSpell', 'untilYourNextTurn', 'nextMatchingEntryBatch'),
    filter: optional(OBJECT_FILTER),
    subtypeFrom: optional(BINDING_NAME),
    counterType: COUNTER_TYPE,
    amount: QUANTITY,
  },
  execute(ctx, step) {
    const amount = evaluateQuantity(ctx, step.amount)
    if (!Number.isSafeInteger(amount) || amount <= 0) return undefined
    const baseFilter = step.filter ? structuredClone(step.filter) : { types: ['Creature'] }
    if (step.subtypeFrom !== undefined) {
      const chosenSubtype = ctx.bindings?.[step.subtypeFrom]?.value
      if (typeof chosenSubtype !== 'string' || chosenSubtype.length === 0) return undefined
      baseFilter.subtype = chosenSubtype
    }
    addTurnEntryCounterGrant(ctx.turnState, {
      kind: step.kind,
      controllerSeatId: ctx.stackObject.controllerSeatId,
      filter: baseFilter,
      counterType: step.counterType,
      amount,
    })
    return undefined
  },
  describe: () => 'grant entry counters',
})

// Each player loses all their counters of a kind (or 'all' kinds: Final Act).
export const removePlayerCounters = defineOp({
  op: 'removePlayerCounters',
  fields: { players: PLAYER_SET, counterType: COUNTER_TYPE },
  execute(ctx, step) {
    for (const seat of resolvePlayers(ctx, step.players)) {
      const types = step.counterType === 'all' ? getPlayerCounterTypes(seat) : [step.counterType]
      for (const counterType of types) {
        const amount = getCounterAmount(seat, counterType)
        if (amount <= 0) continue
        adjustPermanentCounter(seat, counterType, -amount)
        // Player counter totals stay as numbers (shown as 0).
        const property = getCounterProperty(counterType)
        if (property && seat[property] === undefined) seat[property] = 0
        ctx.events.push({ type: 'counter-removed', seatId: seat.id, counterType, amount })
      }
    }
    return undefined
  },
  describe: () => 'remove player counters',
})

// MBC (Miss Highwater): add arbitrary named counters to players (e.g., contract counters).
export const addPlayerCounters = defineOp({
  op: 'addPlayerCounters',
  fields: { players: PLAYER_SET, counterType: COUNTER_TYPE, amount: QUANTITY },
  execute(ctx, step) {
    const amount = Math.min(999, Math.max(0, evaluateQuantity(ctx, step.amount)))
    if (amount <= 0) return undefined
    for (const seat of resolvePlayers(ctx, step.players)) {
      const added = adjustPermanentCounter(seat, step.counterType, amount)
      if (added > 0) {
        ctx.events.push({ type: 'counter-added', seatId: seat.id, counterType: step.counterType, amount: added })
      }
    }
    return undefined
  },
  describe: () => 'add player counters',
})

// Exiled card time counters, suspend grants, and up-to player counter removal.
function exiledCard(ctx, step) {
  const bound = step.cardFrom === undefined ? undefined : [ctx.bindings?.[step.cardFrom]].flat()[0]
  const cardId = step.source === true ? ctx.stackObject.sourceCardId : step.card ?? bound?.cardId ?? bound?.value
  if (typeof cardId !== 'string') return null
  for (const seat of ctx.seats) {
    const card = (seat.exileCards ?? []).find((item) => item.id === cardId)
    if (card) return { card, seat }
  }
  return null
}

export function changeExiledCardTimeCounters(ctx, card, ownerSeatId, change, amount) {
  let changed = 0
  for (let index = 0; index < amount; index += 1) {
    const current = Number.isSafeInteger(card.timeCounters) ? card.timeCounters : 0
    if (change === 'remove' && current <= 0) break
    if (change === 'add' && current >= 999) break
    card.timeCounters = current + (change === 'add' ? 1 : -1)
    changed += 1
    ctx.events.push({ type: change === 'add' ? 'counter-added' : 'counter-removed', cardId: card.id, seatId: ownerSeatId,
      counterType: 'time', amount: 1, remaining: card.timeCounters, inExile: true,
      removedBySeatId: ctx.stackObject.controllerSeatId })
    if (change === 'remove' && card.timeCounters === 0 && card.suspendInExile === true) {
      card.suspendReadyToCast = true
      ctx.events.push({ type: 'suspend-last-counter-removed', cardId: card.id, seatId: card.suspendControllerSeatId,
        name: card.name, typeLine: card.type_line, scryfallUri: card.scryfall_uri, keywords: card.keywords ?? [],
        timeCounters: 0, suspendInExile: true, suspendControllerSeatId: card.suspendControllerSeatId })
    }
  }
  return changed
}

export const changeExiledTimeCounters = defineOp({
  op: 'changeExiledTimeCounters',
  fields: {
    source: optional(literal(true)),
    cardFrom: optional(BINDING_NAME),
    change: literal('add', 'remove'),
    amount: QUANTITY,
  },
  execute(ctx, step) {
    if ((step.source === true) === (step.cardFrom !== undefined)) return step.error ?? 'Name the card: the source or a binding.'
    const found = exiledCard(ctx, step)
    if (!found) return undefined
    const amount = evaluateQuantity(ctx, step.amount)
    if (!Number.isSafeInteger(amount) || amount <= 0) return undefined
    changeExiledCardTimeCounters(ctx, found.card, found.card.ownerSeatId ?? found.seat.id, step.change, Math.min(amount, 999))
    return undefined
  },
  describe: (step) => `${step.change} time counters on a card in exile`,
})
export const suspendExiledCard = defineOp({
  op: 'suspendExiledCard',
  fields: {
    card: optional(string({ maxLength: 64 })),
    cardFrom: optional(BINDING_NAME),
    amount: QUANTITY,
  },
  execute(ctx, step) {
    if ((step.card !== undefined) === (step.cardFrom !== undefined)) return step.error ?? 'Name the exiled card.'
    const found = exiledCard(ctx, step)
    if (!found || found.card.isToken === true) return undefined
    const amount = evaluateQuantity(ctx, step.amount)
    if (!Number.isSafeInteger(amount) || amount <= 0) return undefined
    putTimeCountersOnExiledCard(found.card, found.card.ownerSeatId ?? found.seat.id, Math.min(amount, 999), { gainsSuspend: true })
    ctx.events.push({ type: 'suspend-applied', cardId: found.card.id, seatId: found.card.ownerSeatId ?? found.seat.id,
      timeCounters: found.card.timeCounters })
    return undefined
  },
  describe: () => 'put time counters on an exiled card; it gains suspend',
})

const STOP = '__stop__'
export const removePlayerCountersUpTo = defineOp({
  op: 'removePlayerCountersUpTo',
  decides: true,
  fields: { player: PLAYER_REF, amount: QUANTITY },
  execute(ctx, step, resume = {}) {
    const state = resume.state?.playerCounterRemoval
      ?? { seatId: resolvePlayer(ctx, step.player)?.id, remaining: Math.max(0, Math.min(99, evaluateQuantity(ctx, step.amount))) }
    const seat = ctx.seats.find((entry) => entry.id === state.seatId && !entry.isEliminated)
    if (!seat) return undefined
    if (resume.state) {
      const kind = resume.answer?.value
      if (kind === STOP || typeof kind !== 'string' || getCounterAmount(seat, kind) <= 0) return undefined
      adjustPermanentCounter(seat, kind, -1)
      ctx.events.push({ type: 'counter-removed', seatId: seat.id, counterType: kind, amount: 1 })
      state.remaining -= 1
    }
    const kinds = getPlayerCounterTypes(seat).filter((kind) => typeof kind === 'string' && getCounterAmount(seat, kind) > 0).slice(0, 20)
    if (state.remaining <= 0 || kinds.length === 0) return undefined
    return { decision: { type: 'chooseOption', chooserSeatId: ctx.stackObject.controllerSeatId,
      prompt: `Remove a counter from ${seat.name ?? `Player ${seat.id}`} (${state.remaining} left), or stop.`,
      options: [...kinds.map((kind) => ({ value: kind, label: `${kind} (${getCounterAmount(seat, kind)})` })), { value: STOP, label: 'Stop removing counters' }] },
    state: { playerCounterRemoval: state } }
  },
  describe: () => 'remove up to N counters from a player',
})
