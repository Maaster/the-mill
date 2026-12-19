// B31 (round 47): "Copy target instant or sorcery spell, except that the copy is red" (Fork): `copySpell` whose copies get the
// listed colors as a copy exception (707.9b: part of the copy's copiable values, so a copy of that copy has them too; not a
// color-changing effect, so no printed colors are kept to restore).
import { adjustPermanentCounter, getCounterAmount, getPlayerCounterTypes } from '../../rules-state/rules-counters.mjs'
import { getManaPayment, spendManaPayment } from '../../rules-mana.mjs'
import { copySpellForRules } from '../../rules-stack/rules-stack-copies.mjs'
import { getRuntimeArray } from '../../rules-state.mjs'
import { QUANTITY, evaluateQuantity } from '../quantities.mjs'
import { BINDING_NAME, PLAYER_REF, resolvePlayer } from '../refs.mjs'
import { arrayOf, integer, json, literal, optional, string } from '../schema.mjs'
import { defineOp } from './define.mjs'

// RV47: the copy has these colors as its copiable colors, whichever face it has, and no Devoid: an ability that defines the colors the
// copy effect sets isn't copied (707.9d).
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

// B31: "Remove up to N counters from target ... opponent" (Price of Betrayal): the ability's controller removes a player's counters
// one at a time, choosing the kind of each among the kinds that player has, and may stop at any time (Heartless Act's loop, for a
// player's counters).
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

// B31: "you may pay {X}{R}" in a resolving ability (Flameblast Dragon): a payment of the printed mana plus a bound number of generic
// mana, asked of the payer (who may decline; a payment that can't be made is declined). `bind` holds { value: 1 } when it was
// paid, { value: 0 } otherwise, for a following "If you do".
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
