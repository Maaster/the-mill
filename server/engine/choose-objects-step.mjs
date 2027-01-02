// `chooseObjects` decision step execution and constraint/budget validation.

import { chooseObjectOptions, noteLibrarySearched } from './decisions.mjs'
import { currentManaValue } from './object-characteristics.mjs'
import { deriveCardCharacteristics, findBattlefieldCard } from '../rules-characteristics.mjs'
import { evaluateQuantity } from './quantities.mjs'
import { resolvePlayer } from './refs.mjs'
import { randomInt } from './random.mjs'

const optionMv = (option) => (Number.isFinite(option.manaValue) ? Math.max(0, option.manaValue) : 0)
const optionPower = (option) => (Number.isFinite(option.power) ? Math.max(0, option.power) : 0)

function hasChooseConstraints({ distinctSeats, sameSeat, differentManaValues, powerLimit, mvLimit }) {
  return distinctSeats === true
    || sameSeat === true
    || differentManaValues === true
    || powerLimit !== undefined
    || mvLimit !== undefined
}

function satisfiesChooseConstraints(subset, { distinctSeats, sameSeat, differentManaValues, powerLimit, mvLimit }) {
  if (distinctSeats === true) {
    const seats = subset.map((o) => o.seatId)
    if (new Set(seats).size !== seats.length) return false
  }
  if (sameSeat === true) {
    const seats = subset.map((o) => o.seatId)
    if (new Set(seats).size > 1) return false
  }
  if (differentManaValues === true) {
    const mvs = subset.map(optionMv)
    if (new Set(mvs).size !== mvs.length) return false
  }
  if (mvLimit !== undefined) {
    const totalMv = subset.reduce((sum, o) => sum + optionMv(o), 0)
    if (totalMv > mvLimit) return false
  }
  if (powerLimit !== undefined) {
    const totalPower = subset.reduce((sum, o) => sum + optionPower(o), 0)
    if (totalPower > powerLimit) return false
  }
  return true
}

function maxAchievableForGroup(group, cap, { distinctSeats, differentManaValues, powerLimit, mvLimit }) {
  if (cap <= 0 || group.length === 0) return 0
  const sorted = [...group].sort((a, b) => {
    const costA = (mvLimit !== undefined ? optionMv(a) : 0) + (powerLimit !== undefined ? optionPower(a) : 0)
    const costB = (mvLimit !== undefined ? optionMv(b) : 0) + (powerLimit !== undefined ? optionPower(b) : 0)
    return costA - costB
  })

  // Fast greedy lower bound (exact for single-budget and single-uniqueness constraints).
  const usedSeats = new Set()
  const usedMvs = new Set()
  let remPower = powerLimit
  let remMv = mvLimit
  let greedyCount = 0
  for (const opt of sorted) {
    if (greedyCount >= cap) break
    const mv = optionMv(opt)
    const pwr = optionPower(opt)
    if (distinctSeats === true && usedSeats.has(opt.seatId)) continue
    if (differentManaValues === true && usedMvs.has(mv)) continue
    if (remMv !== undefined && mv > remMv) continue
    if (remPower !== undefined && pwr > remPower) continue
    if (distinctSeats === true) usedSeats.add(opt.seatId)
    if (differentManaValues === true) usedMvs.add(mv)
    if (remMv !== undefined) remMv -= mv
    if (remPower !== undefined) remPower -= pwr
    greedyCount += 1
  }
  const multiConstraint = (Number(distinctSeats === true) + Number(differentManaValues === true) >= 2)
    || (powerLimit !== undefined && mvLimit !== undefined)
  if (greedyCount >= cap || !multiConstraint) return greedyCount

  // Bounded branch-and-bound refinement when multiple orthogonal constraints interact.
  let best = greedyCount
  let visits = 0
  const MAX_VISITS = 2000
  const btSeats = new Set()
  const btMvs = new Set()

  function search(idx, count, pLeft, mLeft) {
    if (count > best) best = count
    if (best >= cap || idx >= sorted.length || count + (sorted.length - idx) <= best || ++visits > MAX_VISITS) return
    const opt = sorted[idx]
    const mv = optionMv(opt)
    const pwr = optionPower(opt)
    const canTake = (distinctSeats !== true || !btSeats.has(opt.seatId))
      && (differentManaValues !== true || !btMvs.has(mv))
      && (mLeft === undefined || mv <= mLeft)
      && (pLeft === undefined || pwr <= pLeft)
    if (canTake) {
      if (distinctSeats === true) btSeats.add(opt.seatId)
      if (differentManaValues === true) btMvs.add(mv)
      search(idx + 1, count + 1, pLeft === undefined ? undefined : pLeft - pwr, mLeft === undefined ? undefined : mLeft - mv)
      if (distinctSeats === true) btSeats.delete(opt.seatId)
      if (differentManaValues === true) btMvs.delete(mv)
    }
    if (best < cap && visits <= MAX_VISITS) {
      search(idx + 1, count, pLeft, mLeft)
    }
  }

  search(0, 0, powerLimit, mvLimit)
  return best
}

function computeAchievableMax(options, maxWanted, constraints) {
  const cap = Math.min(maxWanted, options.length)
  if (cap <= 0 || !hasChooseConstraints(constraints)) return cap
  if (constraints.sameSeat === true) {
    const bySeat = new Map()
    for (const opt of options) {
      const list = bySeat.get(opt.seatId) ?? []
      list.push(opt)
      bySeat.set(opt.seatId, list)
    }
    let best = 0
    for (const group of bySeat.values()) {
      best = Math.max(best, maxAchievableForGroup(group, cap, constraints))
      if (best >= cap) return cap
    }
    return best
  }
  return maxAchievableForGroup(options, cap, constraints)
}

export function executeChooseObjectsStep(run, step, frame, continuation, { takeAnswer, wait }) {
  const chooser = resolvePlayer(run, step.chooser)
  const options = chooser ? chooseObjectOptions(run, step.from) : []
  const powerLimit = step.maxTotalPower === undefined ? undefined
    : Math.max(0, Math.min(999, evaluateQuantity(run, step.maxTotalPower) || 0))
  const mvLimit = step.maxTotalManaValue !== undefined
    ? Math.max(0, Math.min(999, evaluateQuantity(run, step.maxTotalManaValue) || 0))
    : step.listedMaxTotalManaValue !== undefined
      ? Math.max(0, Math.min(999, step.listedMaxTotalManaValue))
      : undefined

  if (mvLimit !== undefined || step.differentManaValues === true) {
    for (const option of options) {
      if (Number.isFinite(option.manaValue)) {
        option.manaValue = Math.max(0, Math.min(999, option.manaValue))
        continue
      }
      const entry = findBattlefieldCard(run.seats, option.id)
      const cardObj = entry?.card ?? run.seats.flatMap((seat) => [
        ...(seat.graveyardCards ?? []), ...(seat.handCards ?? []), ...(seat.exileCards ?? []), ...(seat.mainDeck ?? []),
      ]).find((item) => item.id === option.id)
      const mv = currentManaValue(cardObj)
      option.manaValue = Number.isFinite(mv) ? Math.max(0, Math.min(999, mv)) : 0
    }
  }
  if (powerLimit !== undefined) {
    for (const option of options) {
      if (Number.isFinite(option.power) && step.from?.listed) {
        option.power = Math.max(-999, Math.min(999, option.power))
        continue
      }
      const entry = findBattlefieldCard(run.seats, option.id)
      let power = 0
      if (entry) {
        power = Number(deriveCardCharacteristics(entry.card, run.turnState.continuousEffects ?? [], run.seats, run.turnState).power)
      } else {
        const offCard = run.seats.flatMap((seat) => [
          ...(seat.graveyardCards ?? []), ...(seat.handCards ?? []), ...(seat.exileCards ?? []), ...(seat.mainDeck ?? []),
        ]).find((item) => item.id === option.id)
        const rawPower = offCard?.power ?? offCard?.card_faces?.[0]?.power
        power = Number(rawPower)
      }
      option.power = Number.isFinite(power) ? Math.max(-999, Math.min(999, power)) : 0
    }
  }

  const answer = takeAnswer(continuation, 'chooseObjects')
  const legalIds = new Set(options.map((option) => option.id))
  const previous = step.append && Array.isArray(continuation.bindings[step.bind]) ? continuation.bindings[step.bind] : []
  if (!answer && step.all === true) {
    continuation.bindings[step.bind] = [...previous, ...options.map((option) => ({ cardId: option.id, seatId: option.seatId }))]
    frame.pc += 1
    return null
  }

  const counted = step.count === undefined ? null
    : Math.max(0, Math.min(100, evaluateQuantity(run, step.count) || 0))
  const stepMin = counted ?? step.min ?? 0
  const stepMax = counted ?? (step.upTo !== undefined
    ? Math.max(0, Math.min(100, evaluateQuantity(run, step.upTo) || 0)) : step.max ?? 1)

  const constraints = {
    distinctSeats: step.distinctSeats === true,
    sameSeat: step.sameSeat === true,
    differentManaValues: step.differentManaValues === true,
    powerLimit,
    mvLimit,
  }
  const effectiveMax = Math.min(stepMax, options.length)
  const achievableMax = computeAchievableMax(options, effectiveMax, constraints)
  const effectiveMin = Math.min(stepMin, achievableMax)

  if (!answer && step.random === true) {
    const pool = [...options]
    const picked = []
    const countToPick = Math.min(stepMax, options.length)
    while (picked.length < countToPick && pool.length > 0) {
      picked.push(pool.splice(randomInt(pool.length), 1)[0])
    }
    continuation.bindings[step.bind] = [...previous, ...picked.map((option) => ({ cardId: option.id, seatId: option.seatId }))]
    frame.pc += 1
    return null
  }

  if (!answer) {
    const canAutoBindAll = stepMin === effectiveMax
      && effectiveMax === options.length
      && stepMin > 0
      && (!hasChooseConstraints(constraints) || satisfiesChooseConstraints(options, constraints))
    if (!chooser || achievableMax === 0 || canAutoBindAll) {
      noteLibrarySearched(run, step.from?.cards, chooser)
      const autoChosen = achievableMax > 0 && canAutoBindAll ? options : []
      continuation.bindings[step.bind] = [
        ...previous,
        ...autoChosen.map((option) => {
          const entry = { cardId: option.id, seatId: option.seatId }
          if (Number.isSafeInteger(chooser?.id)) {
            Object.defineProperty(entry, 'chooserSeatId', { value: chooser.id, enumerable: false, configurable: true })
          }
          return entry
        }),
      ]
      frame.pc += 1
      return null
    }
    frame.offeredCardIds = options.map((option) => option.id)
    return wait(continuation, {
      type: 'chooseObjects',
      chooserSeatId: chooser.id,
      prompt: step.number === undefined ? step.prompt
        : step.prompt.split('{n}').join(String(evaluateQuantity(run, step.number))),
      min: effectiveMin,
      max: effectiveMax,
      options,
      ...(step.distinctSeats ? { distinctSeats: true } : {}),
      ...(step.sameSeat ? { sameSeat: true } : {}),
      ...(powerLimit !== undefined ? { maxTotalPower: powerLimit } : {}),
      ...(mvLimit !== undefined ? { maxTotalManaValue: mvLimit } : {}),
      ...(step.differentManaValues === true ? { differentManaValues: true } : {}),
    }, run)
  }

  const offeredCardIds = Array.isArray(frame.offeredCardIds) ? new Set(frame.offeredCardIds) : null
  const optionById = new Map(options.map((option) => [option.id, option]))
  const rawCardIds = Array.isArray(answer.cardIds) ? answer.cardIds : []
  if (new Set(rawCardIds).size !== rawCardIds.length) {
    return { status: 'error', error: 'Duplicate objects cannot be chosen.' }
  }
  let droppedStaleCount = 0
  const chosenOptions = []
  for (const id of rawCardIds) {
    if (!legalIds.has(id)) {
      if (offeredCardIds?.has(id)) {
        droppedStaleCount += 1
        continue
      }
      return { status: 'error', error: 'Invalid object selected.' }
    }
    const option = optionById.get(id)
    if (!option) {
      if (offeredCardIds?.has(id)) {
        droppedStaleCount += 1
        continue
      }
      return { status: 'error', error: 'Invalid object selected.' }
    }
    chosenOptions.push(option)
  }
  if (mvLimit !== undefined) {
    const totalMv = chosenOptions.reduce((sum, option) => sum + optionMv(option), 0)
    if (totalMv > mvLimit) {
      return { status: 'error', error: `Choose objects with a total mana value of ${mvLimit} or less.` }
    }
  }
  if (powerLimit !== undefined) {
    const totalPower = chosenOptions.reduce((sum, option) => sum + optionPower(option), 0)
    if (totalPower > powerLimit) {
      return { status: 'error', error: `Choose objects with a total power of ${powerLimit} or less.` }
    }
  }
  if (step.distinctSeats === true) {
    const seatIds = chosenOptions.map((option) => option.seatId)
    if (new Set(seatIds).size !== seatIds.length) {
      return { status: 'error', error: 'Choose no more than one object per player.' }
    }
  }
  if (step.sameSeat === true) {
    const seatIds = chosenOptions.map((option) => option.seatId)
    if (new Set(seatIds).size > 1) {
      return { status: 'error', error: "Choose objects from one player's cards." }
    }
  }
  if (step.differentManaValues === true) {
    const mvs = chosenOptions.map(optionMv)
    if (new Set(mvs).size !== mvs.length) {
      return { status: 'error', error: 'Choose cards with different mana values.' }
    }
  }
  if (chosenOptions.length + droppedStaleCount < effectiveMin) {
    return { status: 'error', error: `Choose at least ${effectiveMin} of the listed objects.` }
  }
  if (chosenOptions.length > effectiveMax) {
    return { status: 'error', error: `Choose at most ${effectiveMax} of the listed objects.` }
  }
  noteLibrarySearched(run, step.from?.cards, chooser)
  delete frame.offeredCardIds
  continuation.bindings[step.bind] = [
    ...previous,
    ...chosenOptions.map((option) => {
      const entry = { cardId: option.id, seatId: option.seatId }
      if (Number.isSafeInteger(chooser?.id)) {
        Object.defineProperty(entry, 'chooserSeatId', { value: chooser.id, enumerable: false, configurable: true })
      }
      return entry
    }),
  ]
  frame.pc += 1
  return null
}
