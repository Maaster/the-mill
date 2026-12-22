// Adding mana through the canonical mana-production path.

import { getManaPayment, spendManaPayment } from '../../rules-mana.mjs'
import { addManaForRules } from '../../rules-mana/rules-mana-production.mjs'
import { MANA_COST } from '../decisions.mjs'
import { QUANTITY, evaluateQuantity } from '../quantities.mjs'
import { getRuntimeArray } from '../../rules-state.mjs'
import { BINDING_NAME, PLAYER_REF, PLAYER_SET, resolvePlayer, resolvePlayers } from '../refs.mjs'
import { boolean, integer, json, literal, optional, string } from '../schema.mjs'
import { defineOp } from './define.mjs'

const COLOR = literal('white', 'blue', 'black', 'red', 'green', 'colorless')
// The values of a chooseOption color step.
const CHOSEN_COLORS = Object.freeze({ W: 'white', U: 'blue', B: 'black', R: 'red', G: 'green' })
// PRE45: an option's value is the color's letter or its name.
const chosenColor = (value) => CHOSEN_COLORS[value] ?? (Object.values(CHOSEN_COLORS).includes(value) ? value : undefined)

// A mana description's amount (a number or a legacy amount kind) as a
// quantity for the receiving player's seat; -1 when it is unknown.
function manaAmountQuantity(mana, stackObject) {
  const amount = mana.amount
  if (Number.isSafeInteger(amount)) return amount
  // MA1: a general quantity, evaluated as the ability resolves ("{G} for
  // each creature you control", "X mana of any one color, where X is its
  // power"); `you` is the ability's controller.
  if (amount && typeof amount === 'object' && Object.keys(amount).length === 1 && amount.quantity !== undefined) {
    return amount.quantity
  }
  const seat = { seat: mana.seatId }
  switch (amount?.kind) {
    case 'sourceCounterCount':
      // The named source on the battlefield, else the stack object's snapshot
      // when the source is the stack object's own source.
      if (typeof mana.sourceCardId !== 'string') return 0
      return {
        counters: amount.counterType,
        of: {
          lookup: mana.sourceCardId === stackObject.sourceCardId ? 'battlefieldOrSnapshot' : 'battlefield',
          card: mana.sourceCardId,
        },
      }
    case 'controlledSubtypeCount':
      return { count: { controller: seat, subtype: amount.subtype } }
    case 'controlledNamedCardCount':
      return { count: { controller: seat, name: amount.name, typeLineHas: 'Artifact' } }
    case 'controlledArtifactCount':
      return { count: { controller: seat, typeLineHas: 'Artifact' } }
    case 'devotion':
      return { devotion: mana.color, player: seat }
    case 'domain':
      return { domain: seat }
    case 'largestSharedCreatureTypeCount':
      return { largestCreatureTypeGroup: seat }
    default:
      return -1
  }
}

// Structured form: `player`, `color`, `amount`, and optional spend
// restriction and riders. `fromMana`: the mana description is the
// executing program instruction's `mana` (an "Add ..." ability's
// definition data: seatId, color, amount, spellRestriction and riders);
// activation and Damping Sphere read the same data. `fromInstruction`: the
// executing legacy instruction is the description.
export const addMana = defineOp({
  op: 'addMana',
  fields: {
    amount: optional(QUANTITY),
    fromInstruction: optional(literal(true)),
    fromMana: optional(literal(true)),
    player: optional(PLAYER_REF),
    color: optional(COLOR),
    // LT4: the color a chooseOption color step bound ("add one mana of any color").
    colorFrom: optional(BINDING_NAME),
    // P6.3C: the color of mana produced by the triggering land-tap event (Winter's Night).
    colorFromEvent: optional(literal(true)),
    spellRestriction: optional(string({ maxLength: 80 })),
    spendEffect: optional(json({ maxLength: 2000 })),
    persistsUntilEndOfTurn: optional(boolean()),
    // false: red mana is not firebending mana (the canonical path's default).
    firebending: optional(boolean()),
  },
  execute(ctx, step) {
    const damageBranch = (deferredDamages) => deferredDamages.length > 0
      ? {
        branch: deferredDamages.map((d) => ({
          op: 'dealDamage',
          sourceCardId: d.sourceCardId,
          sourceControllerSeatId: d.sourceControllerSeatId,
          targetSeatId: d.targetSeatId,
          amount: d.amount,
        })),
      }
      : undefined
    if (step.fromMana) {
      const mana = ctx.legacyInstruction?.mana
      if (!mana || typeof mana !== 'object' || !mana.color) return step.error ?? 'The mana description is missing.'
      // The instruction's own seat when it was filled (an event's player).
      const seatId = Number.isSafeInteger(ctx.legacyInstruction.seatId) ? ctx.legacyInstruction.seatId : mana.seatId
      const spec = { ...mana, type: 'addMana',
        seatId: seatId === undefined || seatId === 'controller' ? ctx.stackObject.controllerSeatId : seatId,
        ...(mana.sourceCardId === 'sourceCard' ? { sourceCardId: ctx.stackObject.sourceCardId } : {}) }
      const amount = manaAmountQuantity(spec, ctx.stackObject)
      const deferredDamages = []
      const error = addManaForRules(ctx.seats, ctx.turnState, ctx.stackObject, spec, ctx.events,
        (seat) => evaluateQuantity({ ...ctx, subject: seat }, amount), { deferredDamages })
      return error ? step.error ?? error : damageBranch(deferredDamages)
    }
    // KE6: "that player adds {G}{G}": a player no longer in the game gets nothing.
    if (!step.fromInstruction && step.player !== undefined && !resolvePlayer(ctx, step.player)) return undefined
    const spec = step.fromInstruction
      ? ctx.legacyInstruction
      : {
        type: 'addMana',
        seatId: resolvePlayer(ctx, step.player ?? 'you')?.id ?? -1,
        color: step.colorFromEvent === true ? ctx.stackObject?.eventManaColor
          : step.colorFrom !== undefined ? chosenColor(ctx.bindings?.[step.colorFrom]?.value) : step.color,
        ...(step.spellRestriction ? { spellRestriction: step.spellRestriction } : {}),
        ...(step.spendEffect ? { spendEffect: structuredClone(step.spendEffect) } : {}),
        ...(step.persistsUntilEndOfTurn ? { persistsUntilEndOfTurn: true } : {}),
        ...(typeof step.firebending === 'boolean' ? { firebending: step.firebending } : {}),
      }
    if (!spec || !spec.color) return step.error ?? 'The mana description is missing.'
    const deferredDamages = []
    const error = addManaForRules(ctx.seats, ctx.turnState, ctx.stackObject, spec, ctx.events,
      (seat) => evaluateQuantity({ ...ctx, subject: seat }, step.amount), { deferredDamages })
    return error ? step.error ?? error : damageBranch(deferredDamages)
  },
  describe: () => 'add mana',
})

// Spends mana from the player's mana pool without a prompt: the
// player already chose to pay. Fails when it can't be paid.
export const payMana = defineOp({
  op: 'payMana',
  fields: { player: optional(PLAYER_REF), mana: MANA_COST },
  execute(ctx, step) {
    const payer = resolvePlayer(ctx, step.player ?? 'you')
    const payment = payer ? getManaPayment(payer, step.mana, undefined, false, false, ctx.seats) : null
    if (!payment) return step.error ?? 'The mana cannot be paid.'
    spendManaPayment(payer, payment)
    return undefined
  },
  describe: () => 'pay mana',
})

const MANA_KEYS = ['white', 'blue', 'black', 'red', 'green', 'colorless']

export const emptyManaPool = defineOp({
  op: 'emptyManaPool',
  fields: {
    players: PLAYER_SET,
  },
  execute(ctx, step) {
    for (const seat of resolvePlayers(ctx, step.players)) {
      if (seat.manaCounters && typeof seat.manaCounters === 'object') {
        for (const key of MANA_KEYS) {
          if (typeof seat.manaCounters[key] === 'number') seat.manaCounters[key] = 0
        }
      }
      if (Array.isArray(seat.restrictedMana)) seat.restrictedMana = []
      if (Array.isArray(seat.conditionalMana)) seat.conditionalMana = []
      if (Array.isArray(seat.manaPool)) seat.manaPool = []
      ctx.events.push({ type: 'mana-pool-emptied', seatId: seat.id })
    }
    return undefined
  },
  describe: () => 'empty mana pool',
})

export const payManaPlusX = defineOp({
  op: 'payManaPlusX',
  decides: true,
  fields: { payer: PLAYER_REF, mana: json({ maxLength: 400 }), plusGeneric: QUANTITY, prompt: string({ maxLength: 200 }), bind: BINDING_NAME },
  execute(ctx, step, resume = {}) {
    const payer = resolvePlayer(ctx, step.payer)
    ctx.bindings[step.bind] = { value: 0 }
    if (!payer) return undefined
    const extra = Math.max(0, Math.min(99, evaluateQuantity(ctx, step.plusGeneric)))
    const mana = { ...step.mana, generic: (Number.isSafeInteger(step.mana?.generic) ? step.mana.generic : 0) + extra }
    const payment = getManaPayment(payer, mana, undefined, false, false, ctx.seats)
    if (resume.state) {
      if (resume.answer?.value === 'pay' && payment) {
        spendManaPayment(payer, payment)
        ctx.bindings[step.bind] = { value: 1 }
      }
      return undefined
    }
    return { decision: { type: 'payCost', chooserSeatId: payer.id, prompt: step.prompt, mana, canPay: Boolean(payment),
      payLabel: 'Pay', declineLabel: 'Decline' }, state: { payManaPlusX: true } }
  },
  describe: () => 'pay mana plus X',
})
