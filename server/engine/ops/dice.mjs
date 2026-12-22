// Rolling dice.

import { cardHasRule, getPlayerStatics } from '../../card-rules.mjs'
import { hasLostAllAbilities } from '../../rules-characteristics.mjs'
import { getManaPayment, spendManaPayment } from '../../rules-mana.mjs'
import { adjustPermanentCounter, getCounterAmount } from '../../rules-state/rules-counters.mjs'
import { payableLife } from '../spell-cast-helpers.mjs'
import { randomInt } from '../random.mjs'
import { QUANTITY, evaluateQuantity } from '../quantities.mjs'
import { BINDING_NAME, PLAYER_REF, resolvePlayer } from '../refs.mjs'
import { integer, lazy, literal, optional } from '../schema.mjs'
import { defineOp } from './define.mjs'
import { consumeFirstCoinFlipReplacement, hasUsedNightShiftThisTurn, markNightShiftUsedThisTurn } from '../domains/mana-rules.mjs'

// Krark's Thumb makes its controller flip two coins and ignore one.
// Edgar, King of Figaro makes the first flip each turn come up heads and win.
export function flipCoinForPlayer(seats, seatId, turnState = null) {
  if (turnState && consumeFirstCoinFlipReplacement(seats, turnState, seatId)) {
    return { flips: [true], won: true }
  }
  const hasThumb = seats.some((seat) => seat.id === seatId
    && (seat.battlefieldCards ?? []).some((card) =>
      cardHasRule(card, 'flipsTwoCoinsAndIgnoresOne', seats, turnState) === true))
  const flips = [randomInt(2) === 1]
  if (hasThumb) flips.push(randomInt(2) === 1)
  return { flips, won: hasThumb ? flips.includes(true) : flips[0] }
}

// The controller rolls one die with `sides` sides (rule 706). The result is
// reported in a `dice-rolled` event. Uses Math.random, like library
// shuffles, so seeded test runs are repeatable.
// O23F: roll `count` dice of `sides` sides. With "roll that many dice plus one and ignore the lowest roll" statics (one extra die each),
// the extra dice are rolled and the lowest results are ignored: the kept results are returned.
function rollDice(ctx, sides, count) {
  const extra = count >= 1 ? Math.min(20, getPlayerStatics(ctx.seats, ctx.turnState, ctx.stackObject.controllerSeatId).rollsExtraDice ?? 0) : 0
  const rolled = Array.from({ length: count + extra }, () => randomInt(sides) + 1)
  for (let ignored = 0; ignored < extra; ignored += 1) rolled.splice(rolled.indexOf(Math.min(...rolled)), 1)
  return rolled
}

function findDieModifiers(ctx, sides) {
  const seat = (ctx.seats ?? []).find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
  if (!seat) return { whackers: [], nightShifts: [], xenos: [], rerollers: [], hasClamReroll: false }
  const whackers = []
  const nightShifts = []
  const xenos = []
  const rerollers = []
  const hasClamReroll = sides === 6 && getPlayerStatics(ctx.seats, ctx.turnState, seat.id).clamRerollThree === true
  for (const card of seat.battlefieldCards ?? []) {
    if (hasLostAllAbilities(card, ctx.seats, ctx.turnState)) continue
    if (sides === 6 && cardHasRule(card, 'dieRollExchangeD6WithPT', ctx.seats, ctx.turnState) === true) {
      whackers.push(card)
    }
    if (cardHasRule(card, 'dieRollModifyPay1LifeOncePerTurn', ctx.seats, ctx.turnState) === true
      && !hasUsedNightShiftThisTurn(ctx.turnState, card)
      && payableLife(ctx.seats, ctx.turnState, seat) >= 1) {
      nightShifts.push(card)
    }
    if (cardHasRule(card, 'dieRollModifyRemovePlusOneCounter', ctx.seats, ctx.turnState) === true
      && getCounterAmount(card, '+1/+1') >= 1) {
      xenos.push(card)
    }
    if (cardHasRule(card, 'dieRerollPay1OncePerTurn', ctx.seats, ctx.turnState) === true
      && card.dieRerollUsedTurnNumber !== (ctx.turnState?.turnNumber ?? 0)
      && Boolean(getManaPayment(seat, { generic: 1 }, undefined, false, false, ctx.seats))) {
      rerollers.push(card)
    }
  }
  return { whackers, nightShifts, xenos, rerollers, hasClamReroll }
}

function finalizeRoll(ctx, step, results) {
  const seatId = ctx.stackObject.controllerSeatId
  const statics = getPlayerStatics(ctx.seats, ctx.turnState, seatId)
  const dieBonus = Number.isSafeInteger(statics?.dieRollBonus) ? statics.dieRollBonus : 0
  const adjustedResults = dieBonus !== 0 ? results.map((v) => v + dieBonus) : results
  // Drop Tower (#405): if any player rolls a 1, end any effect waiting on a 1.
  if (adjustedResults.includes(1) && Array.isArray(ctx.turnState?.continuousEffects)) {
    ctx.turnState.continuousEffects = ctx.turnState.continuousEffects.filter(
      (eff) => eff?.expiresOnAnyRollOne !== true,
    )
  }
  const needsStackMeta = Boolean(
    ctx.stackObject
    && adjustedResults.includes(6)
    && (ctx.seats ?? []).some((s) => (s.battlefieldCards ?? []).some((c) => /roll a 6.*copy/i.test(String(c?.oracle_text ?? '')))),
  )
  const stackMeta = needsStackMeta
    ? { stackObjectId: ctx.stackObject.id, stackObjectSnapshot: structuredClone(ctx.stackObject) }
    : {}
  if (step.count !== undefined) {
    const total = step.keep === 'highest' ? Math.max(0, ...adjustedResults) : adjustedResults.reduce((sum, value) => sum + value, 0)
    if (step.bind) ctx.bindings[step.bind] = { value: total, results: adjustedResults }
    ctx.events.push({ type: 'dice-rolled', seatId,
      sourceCardId: ctx.stackObject.sourceCardId, dieSides: step.sides, results: adjustedResults, result: total, ...stackMeta })
    return undefined
  }
  const result = adjustedResults.length > 1 ? adjustedResults.reduce((sum, v) => sum + v, 0) : adjustedResults[0]
  if (step.bind) ctx.bindings[step.bind] = { value: result }
  if (step.event === 'artifact-die-rolled') ctx.events.push({ type: step.event, sourceCardId: ctx.stackObject.sourceCardId, result })
  ctx.events.push({ type: 'dice-rolled', seatId,
    sourceCardId: ctx.stackObject.sourceCardId, dieSides: step.sides, results: adjustedResults, result, ...stackMeta,
    ...(step.modifier !== undefined ? { modifier: -evaluateQuantity(ctx, step.modifier) } : {}) })
  return undefined
}

export const rollDie = defineOp({
  op: 'rollDie',
  decides: true,
  fields: {
    sides: integer({ min: 2, max: 100 }), bind: optional(lazy(() => BINDING_NAME)),
    event: optional(literal('artifact-die-rolled')),
    // Roll this many dice (0 or more) at once; the binding is { value: total,
    // results }.
    count: optional(lazy(() => QUANTITY)),
    // A penalty reported as a negative modifier (e.g. your hand size); the
    // binding is the natural roll.
    modifier: optional(lazy(() => QUANTITY)),
    // B3: with `count`, "ignore all but the highest roll": the binding's value is the highest result (0 with no dice).
    keep: optional(literal('highest')),
  },
  execute(ctx, step, resume = {}) {
    const seat = (ctx.seats ?? []).find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    let state = resume.state
    if (!state) {
      const n = step.count !== undefined ? Math.max(0, Math.min(999, evaluateQuantity(ctx, step.count))) : 1
      // P6.4F (Bamboozling Beeble): next time target player rolls 1+ dice this turn, roll +1 and chooser ignores one.
      const ignoreChoosers = []
      if (n >= 1 && seat && Array.isArray(ctx.turnState?.playerEffects)) {
        for (let i = ctx.turnState.playerEffects.length - 1; i >= 0; i -= 1) {
          const eff = ctx.turnState.playerEffects[i]
          if (eff?.kind === 'nextDieRollExtraIgnore' && eff.seatId === seat.id) {
            ignoreChoosers.push(eff.controllerSeatId ?? seat.id)
            ctx.turnState.playerEffects.splice(i, 1)
          }
        }
        ignoreChoosers.reverse()
      }
      // #408: Krark's Other Thumb — roll two dice instead and ignore one of your choice.
      if (n >= 1 && seat && getPlayerStatics(ctx.seats, ctx.turnState, seat.id).krarksOtherThumb === true) {
        ignoreChoosers.push(seat.id)
      }
      // #408: The Big Idea — next time you roll a d6 this turn, roll 2d6 and use the total.
      let extraDoubleD6 = 0
      if (step.sides === 6 && n >= 1 && seat && (ctx.turnState?.nextDieRollDoubleSixSidedBySeatId?.[seat.id] ?? 0) > 0) {
        ctx.turnState.nextDieRollDoubleSixSidedBySeatId[seat.id] -= 1
        extraDoubleD6 = 1
      }
      const totalDice = n > 0 ? n + extraDoubleD6 + ignoreChoosers.length : 0
      const results = totalDice > 0 ? rollDice(ctx, step.sides, totalDice) : []
      if (results.length === 0) return finalizeRoll(ctx, step, results)
      if (ignoreChoosers.length > 0) {
        const nextChooser = ignoreChoosers[0]
        return {
          decision: {
            type: 'chooseOption',
            chooserSeatId: nextChooser,
            prompt: `Choose one die roll to ignore (rolled: ${results.join(', ')}).`,
            options: results.map((v, idx) => ({ value: String(idx), label: `Ignore die #${idx + 1} (${v})` })),
          },
          state: { stage: 'beebleIgnore', results, ignoreChoosers: ignoreChoosers.slice(1) },
        }
      }
      const mods = findDieModifiers(ctx, step.sides)
      const hasClam = mods.hasClamReroll && results.includes(3)
      if (mods.whackers.length === 0 && mods.nightShifts.length === 0 && mods.xenos.length === 0 && mods.rerollers.length === 0 && !hasClam) {
        return finalizeRoll(ctx, step, results)
      }
      state = { stage: 'whacker', results, whackerUsedIds: [], doneModifying: false }
    } else if (state.stage === 'beebleIgnore') {
      const dropIdx = Number(resume.answer?.value)
      const nextResults = [...state.results]
      if (Number.isSafeInteger(dropIdx) && dropIdx >= 0 && dropIdx < nextResults.length) {
        nextResults.splice(dropIdx, 1)
      } else {
        nextResults.pop()
      }
      if (state.ignoreChoosers.length > 0) {
        const nextChooser = state.ignoreChoosers[0]
        return {
          decision: {
            type: 'chooseOption',
            chooserSeatId: nextChooser,
            prompt: `Choose one die roll to ignore (rolled: ${nextResults.join(', ')}).`,
            options: nextResults.map((v, idx) => ({ value: String(idx), label: `Ignore die #${idx + 1} (${v})` })),
          },
          state: { stage: 'beebleIgnore', results: nextResults, ignoreChoosers: state.ignoreChoosers.slice(1) },
        }
      }
      const mods = findDieModifiers(ctx, step.sides)
      const hasClam = mods.hasClamReroll && nextResults.includes(3)
      if (mods.whackers.length === 0 && mods.nightShifts.length === 0 && mods.xenos.length === 0 && mods.rerollers.length === 0 && !hasClam) {
        return finalizeRoll(ctx, step, nextResults)
      }
      state = { stage: 'whacker', results: nextResults, whackerUsedIds: [], doneModifying: false }
    } else if (state.stage === 'whacker' && resume.answer?.value) {
      const val = resume.answer.value
      if (val !== 'skip') {
        const [cardId, stat, idxStr] = val.split(':')
        const idx = Number(idxStr)
        const card = (seat?.battlefieldCards ?? []).find((c) => c.id === cardId)
        if (card && Number.isSafeInteger(idx) && idx >= 0 && idx < state.results.length) {
          const oldRoll = state.results[idx]
          if (stat === 'power') {
            const oldP = Number(card.power ?? 0)
            state.results[idx] = oldP
            card.power = String(oldRoll)
          } else if (stat === 'toughness') {
            const oldT = Number(card.toughness ?? 0)
            state.results[idx] = oldT
            card.toughness = String(oldRoll)
          }
          state = { ...state, whackerUsedIds: [...state.whackerUsedIds, cardId] }
        }
      } else {
        state = { ...state, stage: 'modify' }
      }
    } else if (state.stage === 'modify' && resume.answer?.value) {
      const val = resume.answer.value
      if (val === 'done') {
        return finalizeRoll(ctx, step, state.results)
      }
      const [kind, cardId, deltaStr, idxStr] = val.split(':')
      const delta = Number(deltaStr)
      const idx = Number(idxStr)
      const card = (seat?.battlefieldCards ?? []).find((c) => c.id === cardId)
      if (kind === 'clam' && seat && step.sides === 6 && getPlayerStatics(ctx.seats, ctx.turnState, seat.id).clamRerollThree === true
        && Number.isSafeInteger(idx) && idx >= 0 && idx < state.results.length && state.results[idx] === 3) {
        state.results[idx] = randomInt(step.sides) + 1
      } else if (card && seat && kind === 'reroll' && Number.isSafeInteger(idx) && idx >= 0 && idx < state.results.length) {
        const payment = getManaPayment(seat, { generic: 1 }, undefined, false, false, ctx.seats)
        if (payment && card.dieRerollUsedTurnNumber !== (ctx.turnState?.turnNumber ?? 0)) {
          spendManaPayment(seat, payment)
          card.dieRerollUsedTurnNumber = ctx.turnState?.turnNumber ?? 0
          state.results[idx] = randomInt(step.sides) + 1
        }
      } else if (card && seat && (delta === 1 || delta === -1) && Number.isSafeInteger(idx) && idx >= 0 && idx < state.results.length) {
        if (kind === 'night' && !hasUsedNightShiftThisTurn(ctx.turnState, card) && payableLife(ctx.seats, ctx.turnState, seat) >= 1) {
          seat.lifeTotal = (seat.lifeTotal ?? 0) - 1
          ctx.events.push({ type: 'life-changed', seatId: seat.id, delta: -1, lifeTotal: seat.lifeTotal })
          markNightShiftUsedThisTurn(ctx.turnState, card)
          state.results[idx] = Math.max(1, state.results[idx] + delta)
        } else if (kind === 'xeno' && getCounterAmount(card, '+1/+1') >= 1) {
          adjustPermanentCounter(card, '+1/+1', -1)
          ctx.events.push({ type: 'counter-removed', cardId: card.id, counterType: '+1/+1', amount: 1 })
          state.results[idx] = Math.max(1, state.results[idx] + delta)
        }
      }
    }

    const mods = findDieModifiers(ctx, step.sides)
    if (state.stage === 'whacker') {
      const nextWhacker = mods.whackers.find((w) => !state.whackerUsedIds.includes(w.id))
      if (nextWhacker) {
        const options = []
        state.results.forEach((r, idx) => {
          options.push({ value: `${nextWhacker.id}:power:${idx}`, label: `Exchange roll (${r}) with ${nextWhacker.name}'s base power (${nextWhacker.power})` })
          options.push({ value: `${nextWhacker.id}:toughness:${idx}`, label: `Exchange roll (${r}) with ${nextWhacker.name}'s base toughness (${nextWhacker.toughness})` })
        })
        options.push({ value: 'skip', label: 'Keep roll as is' })
        return {
          decision: {
            type: 'chooseOption',
            chooserSeatId: ctx.stackObject.controllerSeatId,
            prompt: `${nextWhacker.name}: exchange a d6 result (${state.results.join(', ')}) with its base power or toughness?`,
            options,
          },
          state,
        }
      }
      state = { ...state, stage: 'modify' }
    }

    if (state.stage === 'modify') {
      const options = []
      for (const ns of mods.nightShifts) {
        state.results.forEach((r, idx) => {
          options.push({ value: `night:${ns.id}:1:${idx}`, label: `${ns.name}: Pay 1 life to increase roll (${r} → ${r + 1})` })
          if (r > 1) options.push({ value: `night:${ns.id}:-1:${idx}`, label: `${ns.name}: Pay 1 life to decrease roll (${r} → ${r - 1})` })
        })
      }
      for (const rr of mods.rerollers) {
        state.results.forEach((r, idx) => {
          options.push({ value: `reroll:${rr.id}:0:${idx}`, label: `${rr.name}: Pay {1} to reroll die #${idx + 1} (${r})` })
        })
      }
      for (const xeno of mods.xenos) {
        state.results.forEach((r, idx) => {
          options.push({ value: `xeno:${xeno.id}:1:${idx}`, label: `${xeno.name}: Remove +1/+1 counter to increase roll (${r} → ${r + 1})` })
          if (r > 1) options.push({ value: `xeno:${xeno.id}:-1:${idx}`, label: `${xeno.name}: Remove +1/+1 counter to decrease roll (${r} → ${r - 1})` })
        })
      }
      if (mods.hasClamReroll) {
        state.results.forEach((r, idx) => {
          if (r === 3) {
            options.push({ value: `clam:0:0:${idx}`, label: `Clam-I-Am: Reroll die #${idx + 1} (rolled 3)` })
          }
        })
      }
      if (options.length > 0) {
        options.push({ value: 'done', label: `Keep result (${state.results.join(', ')})` })
        return {
          decision: {
            type: 'chooseOption',
            chooserSeatId: ctx.stackObject.controllerSeatId,
            prompt: `Modify die roll result (${state.results.join(', ')})?`,
            options,
          },
          state,
        }
      }
    }
    return finalizeRoll(ctx, step, state.results)
  },
  describe: (step) => `roll a d${step.sides}`,
})

// The controller flips a coin (Krark's Thumb and Edgar, King of Figaro apply) and binds
// { value: 'won' } or { value: 'lost' }, reported in a `coin-flipped` event.
export const flipCoin = defineOp({
  op: 'flipCoin',
  // O17: `player` flips instead of the controller ("that player flips a coin").
  // O21D: `uncalled`: nobody calls it ("flip a coin. If it comes up heads"): the binding is { value: 'heads' } or { value: 'tails' } (the first flip: a win is heads).
  fields: { bind: lazy(() => BINDING_NAME), player: optional(lazy(() => PLAYER_REF)), uncalled: optional(literal(true)) },
  execute(ctx, step) {
    const flipper = step.player === undefined ? undefined : resolvePlayer(ctx, step.player)
    if (step.player !== undefined && !flipper) return step.error ?? 'The player who flips the coin is no longer in the game.'
    const seatId = flipper?.id ?? ctx.stackObject.controllerSeatId
    const flip = flipCoinForPlayer(ctx.seats, seatId, ctx.turnState)
    ctx.events.push({ type: 'coin-flipped', seatId, won: flip.won, flips: flip.flips })
    ctx.bindings[step.bind] = { value: step.uncalled === true ? (flip.flips[0] ? 'heads' : 'tails') : flip.won ? 'won' : 'lost' }
    return undefined
  },
  describe: () => 'flip a coin',
})

// #408: The Big Idea — next time you roll a six-sided die this turn, roll two six-sided dice instead and use the total.
export const grantNextDieDoubleD6 = defineOp({
  op: 'grantNextDieDoubleD6',
  fields: { player: optional(lazy(() => PLAYER_REF)) },
  execute(ctx, step) {
    const seat = step.player ? resolvePlayer(ctx, step.player) : resolvePlayer(ctx, 'you')
    if (!seat || !ctx.turnState) return undefined
    ctx.turnState.nextDieRollDoubleSixSidedBySeatId ??= {}
    ctx.turnState.nextDieRollDoubleSixSidedBySeatId[seat.id] = (ctx.turnState.nextDieRollDoubleSixSidedBySeatId[seat.id] ?? 0) + 1
    return undefined
  },
  describe: () => 'next time you roll a d6 this turn, roll 2d6 and use the total',
})
