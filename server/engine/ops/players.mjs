// Permanent control transfers, player counters (poison, energy, experience, rad), life exchanges, Ring tempts, and votes.

import { cardHasRule, getPlayerStatics } from '../../card-rules.mjs'
import { deriveCardCharacteristics, isCreature } from '../../rules-characteristics.mjs'
import { hasControlEffects, noteLastingControl, noteLinkedControl } from '../../rules-state/control-effects.mjs'
import { replacedPlayerCounterAmount } from '../../rules-state/counter-replacements.mjs'
import { temptPlayerWithRing } from '../../rules-state/ring-tempts.mjs'
import { untapPermanentForRules } from '../../rules-state.mjs'
import { removePermanentFromCombat } from '../combat-restrictions.mjs'
import { ringBearerOptions } from '../player-and-venture-rules.mjs'
import { QUANTITY, evaluateQuantity } from '../quantities.mjs'
import { BINDING_NAME, OBJECT_SET, PLAYER_REF, PLAYER_SET, liveSourceEntry, resolveObjects, resolvePlayer, resolvePlayers } from '../refs.mjs'
import { boolean, literal, optional } from '../schema.mjs'
import { defineOp } from './define.mjs'

// The player gains control of each permanent (moved to their battlefield).
// A permanent they already control is unchanged. With `untap`, a moved
// permanent untaps.
export const giveControl = defineOp({
  op: 'giveControl',
  fields: {
    objects: OBJECT_SET,
    to: PLAYER_REF,
    untap: optional(boolean()),
    // Kept for the stored definitions: a `permanent-control-changed` event is always reported now.
    reportChange: optional(boolean()),
  },
  execute(ctx, step) {
    const recipient = resolvePlayer(ctx, step.to)
    if (!recipient) return undefined
    for (const { card, seat } of resolveObjects(ctx, step.objects)) {
      if (seat.id !== recipient.id
        && deriveCardCharacteristics(card, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState).cantChangeControl === true) {
        continue
      }
      noteLastingControl(card, seat.id, recipient.id)
      if (seat.id === recipient.id) continue
      seat.battlefieldCards.splice(seat.battlefieldCards.indexOf(card), 1)
      seat.battlefieldCount = seat.battlefieldCards.length
      recipient.battlefieldCards ??= []
      recipient.battlefieldCards.push(card)
      recipient.battlefieldCount = recipient.battlefieldCards.length
      // SV3: a permanent that changes control is removed from combat (506.4).
      removePermanentFromCombat(ctx.turnState, card.id)
      if (step.untap) untapPermanentForRules(card, recipient.id, ctx.events)
      // RV36 (302.6): every real control change is recorded, so the permanent is "summoning sick" for its new controller.
      ctx.events.push({ type: 'permanent-control-changed', cardId: card.id, previousSeatId: seat.id,
        seatId: recipient.id })
    }
    return undefined
  },
  describe: () => 'give control',
})

// The controller gains control of each permanent for as long as they control the
// source (optionally only while it stays tapped): nothing happens if they don't
// control it already (611.2b), and the control ends when they lose control of the
// source or it leaves. `whileSourceOnBattlefield` (an Aura: "for as long as this Aura
// remains on the battlefield") ignores who controls the source.
// With `prohibitAttackAndBlock`, the permanent can't attack or block meanwhile.
export const gainControlWhileSource = defineOp({
  op: 'gainControlWhileSource',
  fields: {
    objects: OBJECT_SET,
    requireSourceTapped: optional(boolean()),
    prohibitAttackAndBlock: optional(boolean()),
    whileSourceOnBattlefield: optional(boolean()),
    // A14: "and that creature's power remains less than or equal to this creature's power" (engine/a14-additive.mjs ends it).
    whilePowerAtMostSource: optional(literal(true)),
  },
  execute(ctx, step) {
    const source = liveSourceEntry(ctx)
    const controller = resolvePlayer(ctx, 'you')
    if (!source || !controller || step.requireSourceTapped && source.card.rotation !== 90) return undefined
    if (step.whileSourceOnBattlefield !== true && source.seat.id !== controller.id) return undefined
    for (const { card, seat } of resolveObjects(ctx, step.objects)) {
      if (seat.id !== controller.id
        && deriveCardCharacteristics(card, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState).cantChangeControl === true) {
        continue
      }
      // RV44, RV45S: control the player already has through another effect with an end goes on for as long as the source remains.
      if (seat.id === controller.id && !hasControlEffects(card)) continue
      noteLinkedControl(card, seat.id, controller.id, source.card.id, { requiresSourceTapped: step.requireSourceTapped,
        powerAtMostSource: step.whilePowerAtMostSource, anyController: step.whileSourceOnBattlefield,
        prohibitAttackAndBlock: step.prohibitAttackAndBlock })
      if (seat.id === controller.id) continue
      seat.battlefieldCards.splice(seat.battlefieldCards.indexOf(card), 1)
      seat.battlefieldCount = seat.battlefieldCards.length
      controller.battlefieldCards ??= []
      controller.battlefieldCards.push(card)
      controller.battlefieldCount = controller.battlefieldCards.length
      // SV3: a permanent that changes control is removed from combat (506.4).
      removePermanentFromCombat(ctx.turnState, card.id)
      // RV36 (302.6): a control change is recorded, so the creature can't attack or tap for its new controller this turn.
      ctx.events.push({ type: 'permanent-control-changed', cardId: card.id, previousSeatId: seat.id, seatId: controller.id })
    }
    return undefined
  },
  describe: () => 'gain control while the source remains',
})

// Two players exchange life totals (rule 701.12). A player who loses life by
// the exchange counts as having lost life this turn. Moved from the legacy
// executor.
export const exchangeLife = defineOp({
  op: 'exchangeLife',
  // Two players: `first` and `second`, or `players` (a set that must hold
  // exactly two players, such as "two target players").
  fields: { first: optional(PLAYER_REF), second: optional(PLAYER_REF), players: optional(PLAYER_SET) },
  execute(ctx, step) {
    const pair = step.players ? resolvePlayers(ctx, step.players) : []
    if (step.players && pair.length !== 2) return undefined
    const first = step.players ? pair[0] : resolvePlayer(ctx, step.first)
    const second = step.players ? pair[1] : resolvePlayer(ctx, step.second)
    if (!first || !second || first.id === second.id) return undefined
    // RV46R (701.12c): each player gains or loses the difference, both fixed before either is applied. If the one can't gain or the other
    // can't lose life (B15: or a life total can't change), nothing happens (119.7, 119.8, 701.12a); with equal totals nothing changes.
    const firstDelta = second.lifeTotal - first.lifeTotal
    if (firstDelta === 0) return undefined
    const [gaining, losing] = firstDelta > 0 ? [first, second] : [second, first]
    if (getPlayerStatics(ctx.seats, ctx.turnState, gaining.id).cantGainLife
      || getPlayerStatics(ctx.seats, ctx.turnState, losing.id).cantLoseLife) return undefined
    return {
      branch: [
        { op: firstDelta > 0 ? 'gainLife' : 'loseLife', players: { seat: first.id }, amount: Math.abs(firstDelta), failSilently: true },
        { op: firstDelta > 0 ? 'loseLife' : 'gainLife', players: { seat: second.id }, amount: Math.abs(firstDelta), failSilently: true },
      ],
    }
  },
  describe: () => 'exchange life totals',
})

// Each player gets `amount` poison counters (at most 999 in total).
export const addPoison = defineOp({
  op: 'addPoison',
  fields: { players: PLAYER_SET, amount: QUANTITY },
  execute(ctx, step) {
    const raw = Math.max(0, Math.min(999, evaluateQuantity(ctx, step.amount)))
    for (const seat of resolvePlayers(ctx, step.players)) {
      const amount = replacedPlayerCounterAmount(ctx.seats, ctx.turnState, seat, 'poison', raw, { putterSeatId: ctx.stackObject?.controllerSeatId })
      seat.poisonCounters = Math.min(999, (Number.isSafeInteger(seat.poisonCounters) ? seat.poisonCounters : 0) + amount)
      if (amount > 0) ctx.events.push({ type: 'poison-changed', seatId: seat.id, delta: amount })
    }
    return undefined
  },
  describe: () => 'poison',
})

// The source and a target permanent exchange controllers.
export const exchangeControl = defineOp({
  op: 'exchangeControl',
  // MY2: `with`: the objects are exchanged with that object ("exchange
  // control of two target creatures"), not with the source; with either gone,
  // nothing is exchanged (701.12b).
  fields: { objects: OBJECT_SET, with: optional(OBJECT_SET) },
  execute(ctx, step) {
    // B23 (400.7): the source is the object that made the ability, not a new one after it left and returned.
    const source = step.with ? resolveObjects(ctx, step.with)[0] : liveSourceEntry(ctx)
    const [target] = resolveObjects(ctx, step.objects)
    if (!source || !target || source.card.id === target.card.id) return undefined
    const sourceSeat = source.seat
    const targetSeat = target.seat
    // 701.12a: both controlled by the same player: nothing is exchanged.
    if (sourceSeat.id === targetSeat.id) return undefined
    // P6.3C: Guardian Beast — if either permanent can't change control, the exchange can't happen (CR 701.12a).
    if (deriveCardCharacteristics(source.card, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState).cantChangeControl === true
      || deriveCardCharacteristics(target.card, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState).cantChangeControl === true) {
      return undefined
    }
    noteLastingControl(source.card, sourceSeat.id, targetSeat.id)
    noteLastingControl(target.card, targetSeat.id, sourceSeat.id)
    sourceSeat.battlefieldCards.splice(sourceSeat.battlefieldCards.indexOf(source.card), 1)
    targetSeat.battlefieldCards.splice(targetSeat.battlefieldCards.indexOf(target.card), 1)
    sourceSeat.battlefieldCards.push(target.card)
    targetSeat.battlefieldCards.push(source.card)
    sourceSeat.battlefieldCount = sourceSeat.battlefieldCards.length
    targetSeat.battlefieldCount = targetSeat.battlefieldCards.length
    // SV3: permanents that change control are removed from combat (506.4).
    removePermanentFromCombat(ctx.turnState, source.card.id)
    removePermanentFromCombat(ctx.turnState, target.card.id)
    // LR4: reported like any control change, so each new controller hasn't
    // controlled it since their turn began (302.6).
    ctx.events.push({ type: 'permanent-control-changed', cardId: target.card.id, previousSeatId: targetSeat.id, seatId: sourceSeat.id },
      { type: 'permanent-control-changed', cardId: source.card.id, previousSeatId: sourceSeat.id, seatId: targetSeat.id })
    return undefined
  },
  describe: () => 'exchange control',
})

// Each player's life total becomes half their starting life total, rounded
// up (`to`), or (TA3) `amount`, evaluated for each player (`subject`): the
// player gains or loses the difference (119.5), so life-gain replacements,
// "can't gain life" and life-loss bookkeeping apply.
export const setLife = defineOp({
  op: 'setLife',
  fields: { players: PLAYER_SET, to: optional(literal('halfStarting')), amount: optional(QUANTITY) },
  execute(ctx, step) {
    if ((step.to === undefined) === (step.amount === undefined)) return 'The life total to set is missing.'
    const steps = []
    for (const seat of resolvePlayers(ctx, step.players)) {
      const amount = step.to === 'halfStarting' ? Math.ceil((seat.startingLifeTotal ?? 40) / 2) : evaluateQuantity({ ...ctx, subject: seat }, step.amount)
      if (!Number.isSafeInteger(amount) || !Number.isSafeInteger(seat.lifeTotal)) continue
      const delta = amount - seat.lifeTotal
      if (delta !== 0) {
        steps.push({ op: delta > 0 ? 'gainLife' : 'loseLife', players: { seat: seat.id }, amount: Math.abs(delta), failSilently: true })
      }
    }
    return steps.length > 0 ? { branch: steps } : undefined
  },
  describe: () => 'set life',
})

// Each player gains control of every creature they own.
export const restoreOwnerControl = defineOp({
  op: 'restoreOwnerControl',
  // TA5: or 'nontokenPermanent' ("all nontoken permanents they own"); F3: 'permanent' ("all permanents they own").
  fields: { cardTypes: literal('creature', 'nontokenPermanent', 'permanent') },
  execute(ctx, step) {
    const { seats, turnState } = ctx
    const controlled = seats.flatMap((seat) => (seat.battlefieldCards ?? []).map((card) => ({ seat, card })))
    for (const entry of controlled) {
      const chars = deriveCardCharacteristics(entry.card, turnState.continuousEffects ?? [], seats, turnState)
      if (step.cardTypes === 'nontokenPermanent' ? entry.card.isToken === true
        : step.cardTypes === 'creature' && !isCreature(entry.card, chars)) continue
      const ownerSeatId = Number.isSafeInteger(entry.card.ownerSeatId) ? entry.card.ownerSeatId : entry.seat.id
      const owner = seats.find((seat) => seat.id === ownerSeatId && !seat.isEliminated)
      if (!owner) continue
      if (owner.id !== entry.seat.id && chars.cantChangeControl === true) continue
      noteLastingControl(entry.card, entry.seat.id, owner.id)
      if (owner.id === entry.seat.id) continue
      entry.seat.battlefieldCards.splice(entry.seat.battlefieldCards.indexOf(entry.card), 1)
      entry.seat.battlefieldCount = entry.seat.battlefieldCards.length
      owner.battlefieldCards ??= []
      owner.battlefieldCards.push(entry.card)
      owner.battlefieldCount = owner.battlefieldCards.length
      // RV44: like every control change: out of combat (506.4) and reported (302.6).
      removePermanentFromCombat(turnState, entry.card.id)
      ctx.events.push({ type: 'permanent-control-changed', cardId: entry.card.id, previousSeatId: entry.seat.id, seatId: owner.id })
    }
    return undefined
  },
  describe: () => 'restore control to owners',
})


// --- Merged from energy.mjs ---
// Giving players energy counters.

const ENERGY_LIMIT = 999

// Replacement effects on getting energy: Izzet Generatorium adds one per
// copy, then Aether Refinery doubles per copy. Moved unchanged from the
// legacy `addEnergyCounters` executor.
// TODO(phase 3): replace with native replacement definitions on those cards.
export function energyGainAfterReplacement(seat, amount, seats = null, turnState = null) {
  if (!Number.isSafeInteger(amount) || amount <= 0) return amount
  const generatoriumCount = (seat.battlefieldCards ?? [])
    .filter((card) => cardHasRule(card, 'addsOneAdditionalEnergy', seats, turnState) === true).length
  const refineryCount = (seat.battlefieldCards ?? [])
    .filter((card) => cardHasRule(card, 'doublesEnergyGain', seats, turnState) === true).length
  amount = Math.min(ENERGY_LIMIT, amount + generatoriumCount)
  if (refineryCount === 0) return amount
  const multiplier = 2 ** Math.min(refineryCount, 10)
  return amount * multiplier
}

// Each player gets `amount` energy counters (evaluated per player; `subject`
// is that player), after replacements. A total above 999 fails.
export const addEnergy = defineOp({
  op: 'addEnergy',
  fields: {
    players: PLAYER_SET,
    amount: QUANTITY,
    event: optional(literal('counter-added', 'energy-counters-added')),
  },
  execute(ctx, step) {
    for (const seat of resolvePlayers(ctx, step.players)) {
      const current = Number.isSafeInteger(seat.energyCounters) ? seat.energyCounters : 0
      const rawAmount = evaluateQuantity({ ...ctx, subject: seat }, step.amount)
      const base = energyGainAfterReplacement(seat, rawAmount, ctx.seats, ctx.turnState)
      const amount = replacedPlayerCounterAmount(ctx.seats, ctx.turnState, seat, 'energy', base, { putterSeatId: ctx.stackObject?.controllerSeatId })
      if (!Number.isSafeInteger(amount) || amount < 0) {
        return step.error ?? 'The energy counter total is invalid.'
      }
      const nextTotal = Math.min(ENERGY_LIMIT, current + amount)
      const gained = nextTotal - current
      seat.energyCounters = nextTotal
      if (gained > 0) {
        ctx.events.push(step.event === 'energy-counters-added'
          ? { type: 'energy-counters-added', seatId: seat.id, amount: gained }
          : { type: 'counter-added', seatId: seat.id, counterType: 'energy', amount: gained })
      }
    }
    return undefined
  },
  describe: () => 'get energy',
})


// --- Merged from experience.mjs ---
// Giving players experience counters ("you get an experience counter").

const EXPERIENCE_LIMIT = 999999

// Each player gets `amount` experience counters (evaluated per player; `subject` is that player).
export const addExperience = defineOp({
  op: 'addExperience',
  fields: { players: PLAYER_SET, amount: QUANTITY },
  execute(ctx, step) {
    for (const seat of resolvePlayers(ctx, step.players)) {
      const current = Number.isSafeInteger(seat.experienceCounters) ? seat.experienceCounters : 0
      const base = evaluateQuantity({ ...ctx, subject: seat }, step.amount)
      const amount = replacedPlayerCounterAmount(ctx.seats, ctx.turnState, seat, 'experience', base, { putterSeatId: ctx.stackObject?.controllerSeatId })
      if (!Number.isSafeInteger(amount) || amount < 0) return step.error ?? 'The experience counter amount is invalid.'
      seat.experienceCounters = Math.min(EXPERIENCE_LIMIT, current + amount)
      if (amount > 0) ctx.events.push({ type: 'counter-added', seatId: seat.id, counterType: 'experience', amount })
    }
    return undefined
  },
  describe: () => 'get experience counters',
})


// --- Merged from rad.mjs ---
// Players get rad counters (rule 727).

// Each player gets `amount` rad counters (a quantity, evaluated per player; at most 100000 in total).
export const addRadCounters = defineOp({
  op: 'addRadCounters',
  fields: { players: PLAYER_SET, amount: QUANTITY },
  execute(ctx, step) {
    for (const seat of resolvePlayers(ctx, step.players)) {
      const base = evaluateQuantity({ ...ctx, subject: seat }, step.amount)
      const amount = replacedPlayerCounterAmount(ctx.seats, ctx.turnState, seat, 'rad', base, { putterSeatId: ctx.stackObject?.controllerSeatId })
      if (!Number.isSafeInteger(amount) || amount <= 0) continue
      seat.radCounters = Math.min(100000, (Number.isSafeInteger(seat.radCounters) ? seat.radCounters : 0) + amount)
      ctx.events.push({ type: 'counter-added', seatId: seat.id, counterType: 'rad', amount })
    }
    return undefined
  },
  describe: () => 'rad counters',
})


// --- Merged from ring.mjs ---
// RG1: the Ring tempts a player (701.54; the state and The Ring emblem are in
// server/ring-tempts.mjs). The player chooses a creature they control as their
// Ring-bearer, they get the emblem if they have none, and it gains its next
// ability. With no creature, the Ring still tempts them. Reports `ring-tempted`.
// `bearer`: the creature an earlier `chooseObjects` bound (imported cards);
// without it, or if it names no creature of theirs, this step asks (engine/ring-bearer-choice.mjs).
export const ringTempts = defineOp({
  op: 'ringTempts',
  decides: true,
  fields: { player: PLAYER_REF, bearer: optional(OBJECT_SET) },
  execute(ctx, step, resume = {}) {
    const seat = resolvePlayer(ctx, step.player)
    if (!seat) return undefined
    const bound = step.bearer === undefined || resume.answer ? undefined : resolveObjects(ctx, step.bearer)
      .find((entry) => entry.seat.id === seat.id && isCreature(entry.card,
        deriveCardCharacteristics(entry.card, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)))
    if (bound) {
      temptPlayerWithRing(ctx.turnState, seat.id, bound.card.id, ctx.events)
      return undefined
    }
    const options = ringBearerOptions(ctx, seat)
    const chosen = resume.answer ? options.find((option) => option.id === resume.answer.cardIds?.[0]) : undefined
    if (options.length > 1 && !chosen) {
      return { decision: { type: 'chooseObjects', chooserSeatId: seat.id, prompt: 'Choose your Ring-bearer.', min: 1, max: 1, options },
        state: { asked: true } }
    }
    temptPlayerWithRing(ctx.turnState, seat.id, (chosen ?? options[0])?.id ?? null, ctx.events)
    return undefined
  },
  describe: () => 'the Ring tempts you',
})


// --- Merged from votes.mjs ---
// Counting votes for objects ("each player votes for a nonland permanent ... each with the most votes or tied for most votes").

// `votes`: the bound list [{ cardId, seatId }] of the votes cast, one entry per vote (each voter's chooseObjects step appends with `append`);
// `bind` gets each object with the most votes, or tied for the most, once ([{ cardId, seatId }], in the order first voted for).
export const tallyVotes = defineOp({
  op: 'tallyVotes',
  fields: { votes: BINDING_NAME, bind: BINDING_NAME },
  execute(ctx, step) {
    const cast = Array.isArray(ctx.bindings[step.votes]) ? ctx.bindings[step.votes] : []
    const counts = new Map()
    for (const vote of cast) counts.set(vote.cardId, { entry: counts.get(vote.cardId)?.entry ?? vote, count: (counts.get(vote.cardId)?.count ?? 0) + 1 })
    const most = Math.max(0, ...[...counts.values()].map(({ count }) => count))
    ctx.bindings[step.bind] = most === 0 ? [] : [...counts.values()].filter(({ count }) => count === most).map(({ entry }) => ({ cardId: entry.cardId, seatId: entry.seatId }))
    return undefined
  },
  describe: () => 'count the votes for objects',
})

// RV46R (701.38): a vote cast with a choice step (chooseObjects, choosePlayer) rather than the `vote` step: what `player` added to the
// list `from` since the last vote is recorded in `into` as the `vote` step records its votes ({ votes: [{ seatId, choice }] }, the choice
// being the card's id or the player's), so that the mark `votesFinished` can say who voted for what. A player who chose nothing didn't vote.
export const recordVote = defineOp({
  op: 'recordVote',
  fields: { from: BINDING_NAME, player: PLAYER_REF, into: BINDING_NAME },
  execute(ctx, step) {
    const voter = resolvePlayer(ctx, step.player)
    const votes = ctx.bindings[step.into]?.votes ?? []
    const cast = [ctx.bindings[step.from]].flat().filter(Boolean).slice(votes.length)
    ctx.bindings[step.into] = { votes: [...votes, ...(voter ? cast : []).map((entry) => ({ seatId: voter.id, choice: String(entry.cardId ?? entry.seatId) }))] }
    return undefined
  },
  describe: () => 'record the vote',
})

// #408: Everythingamajig / Mirror Mirror — exchange life totals, permanents, hands, libraries, and graveyards between two players.
export const exchangeAllZonesAndLife = defineOp({
  op: 'exchangeAllZonesAndLife',
  fields: { first: PLAYER_REF, second: PLAYER_REF },
  execute(ctx, step) {
    const a = resolvePlayer(ctx, step.first)
    const b = resolvePlayer(ctx, step.second)
    if (!a || !b || a.id === b.id) return undefined
    const tmpLife = a.lifeTotal
    a.lifeTotal = b.lifeTotal
    b.lifeTotal = tmpLife
    for (const [arrKey, countKey] of [
      ['battlefieldCards', 'battlefieldCount'],
      ['handCards', 'handCount'],
      ['mainDeck', 'deckCount'],
      ['graveyardCards', 'graveyardCount'],
    ]) {
      const tmp = a[arrKey] ?? []
      a[arrKey] = b[arrKey] ?? []
      b[arrKey] = tmp
      if (countKey) {
        a[countKey] = a[arrKey].length
        b[countKey] = b[arrKey].length
      }
    }
    if ('mainDeckCount' in a || 'mainDeckCount' in b) {
      a.mainDeckCount = a.mainDeck.length
      b.mainDeckCount = b.mainDeck.length
    }
    for (const c of a.battlefieldCards ?? []) c.controllerSeatId = a.id
    for (const c of b.battlefieldCards ?? []) c.controllerSeatId = b.id
    return undefined
  },
  describe: () => 'exchange life totals, permanents, hands, libraries, and graveyards',
})
