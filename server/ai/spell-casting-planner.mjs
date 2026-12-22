// Unified spell-casting target selection & payload planner shared by normal spell
// enumeration (`candidate-actions.mjs`) and offered-spell casting (`decision-responder.mjs`).
// Supports pairedTargetRequirements, targetWhere filters, all target kinds
// ('any', 'artifact', 'enchantment', 'planeswalker', 'creature', 'creatureOrPlayer',
// 'land', 'nonlandPermanent', 'permanent', 'player', 'spell', 'graveyardCard'),
// Room doors, split halves, modal spells, mandatory additional costs, and {X} costs.

import { createRng } from './rng.mjs'
import {
  estimateTotalAvailableMana,
  parseManaCostString,
  solveManaForCost,
} from './mana-solver.mjs'
import {
  getCardPower,
  hasKeyword,
  isArtifact,
  isCreature,
  isEnchantment,
  isHarmfulSpell,
  isLand,
  isPlaneswalker,
  isUntapped,
} from './ai-card-helpers.mjs'
import { evaluatePermanentThreat } from './heuristics-policy.mjs'
import { getRoomDoorFaces } from '../faces/room-rules.mjs'
import { matchesObject } from '../engine/filters.mjs'

export function matchesPermanentFilter(card, filter) {
  switch (filter) {
    case 'artifact': return isArtifact(card)
    case 'artifactOrCreature': return isArtifact(card) || isCreature(card)
    case 'enchantment': return isEnchantment(card)
    case 'artifactOrEnchantment': return isArtifact(card) || isEnchantment(card)
    case 'land': return isLand(card)
    case 'creatureOrPlaneswalker': return isCreature(card) || isPlaneswalker(card)
    case 'artifactOrLand': return isArtifact(card) || isLand(card)
    case 'creatureOrEnchantment': return isCreature(card) || isEnchantment(card)
    default: return true
  }
}

export function matchesCreatureFilter(card, summary, turnState) {
  const filter = summary?.targetCreatureFilter
  if (!filter) return true
  switch (filter) {
    case 'tapped': return !isUntapped(card)
    case 'nonblack': return !(card.colors ?? []).includes('B')
    case 'attacking': return (turnState.attackers ?? []).some((a) => a.cardId === card.id)
    case 'powerAtLeast': return getCardPower(card) >= (summary.targetCreaturePower ?? 0)
    case 'powerAtMost': return getCardPower(card) <= (summary.targetCreaturePower ?? 99)
    default: return true
  }
}

function matchesPairedRequirementCard(card, cardSeat, casterSeat, req, filterCtx) {
  if (req.requireController === true && cardSeat.id !== casterSeat.id) return false
  if ((req.requireOpponentControlled === true || req.requireOpponent === true) && cardSeat.id === casterSeat.id) return false
  if (req.graveyard !== true) {
    if (cardSeat.id !== casterSeat.id && (hasKeyword(card, 'Hexproof') || hasKeyword(card, 'Shroud'))) return false
    if (cardSeat.id === casterSeat.id && hasKeyword(card, 'Shroud')) return false
  }
  if (req.requireCreature === true && !isCreature(card)) return false
  if (req.requireArtifact === true && !isArtifact(card)) return false
  if (req.requireEnchantment === true && !isEnchantment(card)) return false
  if (req.requireLand === true && !isLand(card)) return false
  if (req.requirePlaneswalker === true && !isPlaneswalker(card)) return false
  if ((req.requireNonland === true || req.requireNonlandPermanent === true) && isLand(card)) return false
  if (req.requireAnyDamageTarget === true && !isCreature(card) && !isPlaneswalker(card)) return false
  if (req.where && !matchesObject(filterCtx, card, cardSeat, req.where)) return false
  return true
}

function pickPairedTargetsForSpell(seats, turnState, seat, pairedRequirements, harmful, rng, filterCtx) {
  const activeSeats = seats.filter((s) => s.occupied !== false && !s.isEliminated)
  const picked = []
  const usedIds = new Set()

  for (const req of pairedRequirements) {
    if (req.onlyIfKicked === true) {
      picked.push(undefined)
      continue
    }
    const candidates = []
    if (req.stackSpell === true) {
      for (const obj of turnState.stack ?? []) {
        if (obj.kind !== 'spell') continue
        const key = `stack:${obj.id}`
        if (usedIds.has(key)) continue
        candidates.push({ key, stackObjectId: obj.id, prefer: obj.controllerSeatId !== seat.id ? 0 : 1, threat: 0 })
      }
    } else {
      if (req.playersOnly !== true) {
        for (const s of activeSeats) {
          const zoneCards = req.graveyard === true ? (s.graveyardCards ?? []) : (s.battlefieldCards ?? [])
          for (const c of zoneCards) {
            if (usedIds.has(c.id)) continue
            if (!matchesPairedRequirementCard(c, s, seat, req, filterCtx)) continue
            const prefer = req.requireController === true
              ? 0
              : req.requireOpponentControlled === true || req.requireOpponent === true
                ? 0
                : harmful
                  ? (s.id !== seat.id ? 0 : 1)
                  : (s.id === seat.id ? 0 : 1)
            candidates.push({ key: c.id, id: c.id, prefer, threat: evaluatePermanentThreat(c, s) })
          }
        }
      }
      if (req.allowPlayers === true || req.playersOnly === true) {
        for (const s of activeSeats) {
          if (req.requireOpponent === true && s.id === seat.id) continue
          if (req.requireController === true && s.id !== seat.id) continue
          const key = `seat:${s.id}`
          if (usedIds.has(key)) continue
          const prefer = harmful ? (s.id !== seat.id ? 0 : 1) : (s.id === seat.id ? 0 : 1)
          candidates.push({ key, seatId: s.id, prefer, threat: -1 })
        }
      }
    }

    if (candidates.length === 0) {
      if (req.optional === true) {
        picked.push(undefined)
        continue
      }
      return null
    }
    const shuffled = rng.shuffle(candidates)
    shuffled.sort((a, b) => (a.prefer !== b.prefer ? a.prefer - b.prefer : b.threat - a.threat))
    const chosen = shuffled[0]
    usedIds.add(chosen.key)
    picked.push(chosen)
  }

  const [firstPicked, secondPicked, thirdPicked] = picked
  return {
    ...(!firstPicked ? {} : firstPicked.stackObjectId !== undefined ? { stackObjectId: firstPicked.stackObjectId }
      : firstPicked.seatId === undefined ? { targetCardId: firstPicked.id }
        : { targetSeatId: firstPicked.seatId }),
    ...(!secondPicked ? {} : secondPicked.seatId === undefined ? { secondTargetCardId: secondPicked.id }
      : { secondTargetSeatId: secondPicked.seatId }),
    ...(!thirdPicked ? {} : thirdPicked.seatId === undefined ? { thirdTargetCardId: thirdPicked.id }
      : { thirdTargetSeatId: thirdPicked.seatId }),
  }
}

export function pickInitialTargetsForSpell(seats, turnState, seat, card, summary, rng = createRng(1)) {
  if (!summary || summary.targetGroups) return {}
  const filterCtx = {
    seats,
    turnState,
    bindings: {},
    subject: null,
    stackObject: { controllerSeatId: seat.id, sourceCardId: card?.id },
  }
  const harmful = isHarmfulSpell(card)
  if (Array.isArray(summary.pairedTargetRequirements) && summary.pairedTargetRequirements.length > 0) {
    return pickPairedTargetsForSpell(seats, turnState, seat, summary.pairedTargetRequirements, harmful, rng, filterCtx)
  }

  const kind = summary.targetKind ?? summary.target?.kind
  if (!kind) return {}

  const activeSeats = seats.filter((s) => s.occupied !== false && !s.isEliminated)
  const opponents = activeSeats.filter((s) => s.id !== seat.id)
  const controllerFilter = summary.targetController

  const eligibleSeats = controllerFilter === 'controller'
    ? [seat]
    : controllerFilter === 'opponent'
      ? opponents
      : activeSeats

  const preferredSeatOrder = (list) => {
    const shuffled = rng.shuffle(list)
    if (controllerFilter) return shuffled
    return shuffled.sort((a, b) => {
      const aPrefer = harmful ? (a.id !== seat.id ? 0 : 1) : (a.id === seat.id ? 0 : 1)
      const bPrefer = harmful ? (b.id !== seat.id ? 0 : 1) : (b.id === seat.id ? 0 : 1)
      return aPrefer - bPrefer
    })
  }

  if (kind === 'spell') {
    const stack = turnState.stack ?? []
    const allowedKinds = summary.targetStackKinds ?? ['spell']
    const candidates = stack.filter((obj) => allowedKinds.includes(obj.kind))
    const oppStack = candidates.filter((obj) => obj.controllerSeatId !== seat.id)
    const pool = oppStack.length > 0 ? oppStack : candidates
    if (pool.length === 0) return null
    return { stackObjectId: pool[pool.length - 1].id }
  }

  if (kind === 'player') {
    const ordered = preferredSeatOrder(eligibleSeats)
    if (ordered.length === 0) return null
    if (summary.targetCount) {
      const min = Math.max(0, summary.targetCount.min ?? 1)
      if (min === 0 && ordered.length === 0) return { targetSeatIds: [] }
      return { targetSeatIds: ordered.slice(0, Math.max(1, min)).map((s) => s.id) }
    }
    return { targetSeatId: ordered[0].id }
  }

  if (kind === 'graveyardCard') {
    const gyCards = eligibleSeats.flatMap((s) => (s.graveyardCards ?? [])
      .filter((c) => !summary.targetWhere || matchesObject(filterCtx, c, s, summary.targetWhere))
      .map((c) => ({ card: c, seatId: s.id })))
    if (gyCards.length === 0) {
      if (summary.targetCount?.min === 0) return { targetCardIds: [] }
      return null
    }
    const picked = rng.pick(gyCards)
    if (summary.targetCount) return { targetCardIds: [picked.card.id] }
    return { targetCardId: picked.card.id }
  }

  const bfCards = []
  for (const s of eligibleSeats) {
    for (const c of s.battlefieldCards ?? []) {
      if (c.isFlipped && kind !== 'creature' && kind !== 'permanent' && kind !== 'nonlandPermanent' && kind !== 'creatureOrPlayer' && kind !== 'any') {
        continue
      }
      if (s.id !== seat.id && (hasKeyword(c, 'Hexproof') || hasKeyword(c, 'Shroud'))) continue
      if (s.id === seat.id && hasKeyword(c, 'Shroud')) continue

      if (kind === 'creature' || kind === 'creatureOrPlayer' || kind === 'any') {
        if (!isCreature(c) && !(kind === 'any' && isPlaneswalker(c))) continue
        if (isCreature(c) && !matchesCreatureFilter(c, summary, turnState)) continue
      } else if (kind === 'land') {
        if (!isLand(c)) continue
      } else if (kind === 'artifact') {
        if (!isArtifact(c)) continue
      } else if (kind === 'enchantment') {
        if (!isEnchantment(c)) continue
      } else if (kind === 'planeswalker') {
        if (!isPlaneswalker(c)) continue
      } else if (kind === 'nonlandPermanent') {
        if (isLand(c)) continue
        if (summary.targetPermanentFilter && !matchesPermanentFilter(c, summary.targetPermanentFilter)) continue
      } else if (kind === 'permanent') {
        if (summary.targetPermanentFilter && !matchesPermanentFilter(c, summary.targetPermanentFilter)) continue
      } else {
        continue
      }
      if (summary.targetWhere && !matchesObject(filterCtx, c, s, summary.targetWhere)) continue
      bfCards.push({ card: c, seatId: s.id })
    }
  }

  bfCards.sort((a, b) => {
    const aPrefer = harmful ? (a.seatId !== seat.id ? 0 : 1) : (a.seatId === seat.id ? 0 : 1)
    const bPrefer = harmful ? (b.seatId !== seat.id ? 0 : 1) : (b.seatId === seat.id ? 0 : 1)
    if (aPrefer !== bPrefer) return aPrefer - bPrefer
    const aSeat = seats.find((s) => s.id === a.seatId)
    const bSeat = seats.find((s) => s.id === b.seatId)
    return evaluatePermanentThreat(b.card, bSeat) - evaluatePermanentThreat(a.card, aSeat)
  })

  if (kind === 'creatureOrPlayer' || kind === 'any') {
    if (bfCards.length > 0 && (!harmful || rng.next() < 0.65)) {
      if (summary.targetCount) {
        const min = Math.max(0, summary.targetCount.min ?? 1)
        const count = Math.min(bfCards.length, Math.max(1, min))
        return { targetCardIds: bfCards.slice(0, count).map((e) => e.card.id) }
      }
      return { targetCardId: bfCards[0].card.id }
    }
    const orderedSeats = preferredSeatOrder(eligibleSeats)
    if (orderedSeats.length > 0) {
      if (summary.targetCount) return { targetSeatIds: [orderedSeats[0].id] }
      return { targetSeatId: orderedSeats[0].id }
    }
    if (bfCards.length > 0) return { targetCardId: bfCards[0].card.id }
    return null
  }

  if (summary.targetCount) {
    const min = Math.max(0, summary.targetCount.min ?? 1)
    if (bfCards.length < min) return null
    const count = min > 0 ? min : Math.min(bfCards.length, 1)
    const ids = bfCards.slice(0, count).map((e) => e.card.id)
    const result = { targetCardIds: ids }
    if (typeof summary.targetDivideAmount === 'number' && ids.length > 0) {
      result.divisions = [summary.targetDivideAmount]
    }
    return result
  }

  if (bfCards.length === 0) return null
  return { targetCardId: bfCards[0].card.id }
}

function matchesSimpleCostFilter(card, filter) {
  if (!filter || typeof filter !== 'object') return true
  if (Array.isArray(filter.anyOf) && filter.anyOf.length > 0) {
    return filter.anyOf.some((sub) => matchesSimpleCostFilter(card, sub))
  }
  const typeLine = card?.type_line ?? ''
  if (Array.isArray(filter.types) && filter.types.length > 0) {
    if (!filter.types.some((t) => new RegExp(`\\b${t}\\b`, 'i').test(typeLine))) return false
  }
  if (Array.isArray(filter.not?.types) && filter.not.types.length > 0) {
    if (filter.not.types.some((t) => new RegExp(`\\b${t}\\b`, 'i').test(typeLine))) return false
  }
  if (filter.subtype && !new RegExp(`\\b${filter.subtype}\\b`, 'i').test(typeLine)) return false
  if (filter.creatureType && !new RegExp(`\\b${filter.creatureType}\\b`, 'i').test(typeLine)) return false
  if (filter.hasColor && !(card?.colors ?? []).includes(filter.hasColor)) return false
  if (filter.colorless === true && (card?.colors ?? []).length > 0) return false
  return true
}

export function buildAdditionalCostPayments(seat, sourceCardId, additionalCosts) {
  if (!Array.isArray(additionalCosts) || additionalCosts.length === 0) return null
  const payments = []
  const usedIds = new Set(sourceCardId ? [sourceCardId] : [])
  for (const part of additionalCosts) {
    if (!part || typeof part !== 'object') {
      payments.push({})
      continue
    }
    const zone = part.zone
    const count = Number.isSafeInteger(part.count) ? part.count : 0
    if (zone && count > 0) {
      const pool = zone === 'battlefield'
        ? (seat.battlefieldCards ?? [])
        : zone === 'hand'
          ? (seat.handCards ?? [])
          : zone === 'graveyard'
            ? (seat.graveyardCards ?? [])
            : []
      const eligible = pool.filter((c) => {
        if (!c || usedIds.has(c.id)) return false
        if (part.kind === 'tapUntapped' && !isUntapped(c)) return false
        if (part.kind === 'untapTapped' && isUntapped(c)) return false
        return matchesSimpleCostFilter(c, part.filter)
      })
      if (eligible.length < count) return null
      const pickedIds = eligible.slice(0, count).map((c) => c.id)
      for (const id of pickedIds) usedIds.add(id)
      payments.push({ cardIds: pickedIds })
    } else if (zone && part.anyNumber === true) {
      payments.push({ cardIds: [] })
    } else {
      payments.push({})
    }
  }
  return payments
}

function hasTargetDeclaration(summary) {
  return Boolean(
    summary?.targetKind
    || summary?.target?.kind
    || (Array.isArray(summary?.pairedTargetRequirements) && summary.pairedTargetRequirements.length > 0),
  )
}

export function planSpellCast({
  seats,
  turnState,
  seat,
  card,
  summary: initialSummary,
  manaCostInput: initialManaCostInput,
  sourceCardId = card?.id,
  extraGeneric = 0,
  free = false,
  flags = {},
  requireTiming = false,
  canSorcery = false,
  stackEmpty = true,
  manaCostX = false,
  allowZeroXOverride = undefined,
  extraPayload = null,
  maxMana = null,
  rng = createRng(1),
}) {
  let summary = initialSummary
  let manaCostInput = initialManaCostInput ?? card?.mana_cost ?? ''
  const castOptions = { ...(extraPayload ?? {}), askTargetGroups: true }
  const availableMana = typeof maxMana === 'number' ? maxMana : estimateTotalAvailableMana(seats, seat, turnState)

  // 1. Room cards (`roomDoorIndex`)
  const roomFaces = (card ? getRoomDoorFaces(card) : null)
    ?? (Array.isArray(summary?.roomFaces) && summary.roomFaces.length > 0 ? summary.roomFaces : null)
  if (roomFaces) {
    let chosenDoor = -1
    for (let i = 0; i < roomFaces.length; i += 1) {
      const doorSummary = Array.isArray(summary?.roomFaces) && summary.roomFaces[i]
        ? summary.roomFaces[i]
        : summary
      if (requireTiming && !(doorSummary?.speed === 'instant' || doorSummary?.flash || canSorcery)) continue
      const doorCost = free ? '' : (card?.card_faces?.[i]?.mana_cost ?? roomFaces[i]?.mana_cost ?? manaCostInput)
      if (!free && !solveManaForCost(seats, seat, doorCost, { flags, extraGeneric, turnState }).canPay) continue
      chosenDoor = i
      summary = doorSummary
      manaCostInput = doorCost
      break
    }
    if (chosenDoor < 0) return null
    castOptions.roomDoorIndex = chosenDoor
  } else if (Array.isArray(summary?.splitFaces) && summary.splitFaces.length > 0) {
    // 2. Split cards (`splitFaceIndex`)
    let chosenIdx = -1
    for (let i = 0; i < summary.splitFaces.length; i += 1) {
      const half = summary.splitFaces[i]
      if (requireTiming && !(half?.speed === 'instant' || half?.flash || canSorcery)) continue
      const halfCost = free ? '' : (card?.card_faces?.[i]?.mana_cost ?? manaCostInput)
      if (!free && !solveManaForCost(seats, seat, halfCost, { flags, extraGeneric, turnState }).canPay) continue
      if (hasTargetDeclaration(half) && !half.targetGroups
        && pickInitialTargetsForSpell(seats, turnState, seat, card, half, rng) === null) {
        continue
      }
      chosenIdx = i
      summary = half
      manaCostInput = halfCost
      break
    }
    if (chosenIdx < 0) return null
    castOptions.splitFaceIndex = chosenIdx
  }

  if (requireTiming) {
    const timingOk = summary?.speed === 'instant' || summary?.flash || canSorcery
    if (!timingOk) return null
    if ((summary?.targetKind ?? summary?.target?.kind) === 'spell' && stackEmpty) return null
    if (summary?.speed === 'instant' && !canSorcery && stackEmpty
      && !['declareAttackers', 'declareBlockers', 'endStep'].includes(turnState.step ?? '')) {
      return null
    }
  }

  // 3. Modal spells (`modeIndexes`, `modeTargets`)
  if (Array.isArray(summary?.modes) && summary.modes.length > 0) {
    const minModes = Math.max(1, summary.modeCount?.min ?? 1)
    if (summary.modes.length < minModes) return null
    const pickedIndexes = []
    const modeTargets = {}
    for (let idx = 0; idx < summary.modes.length && pickedIndexes.length < minModes; idx += 1) {
      const mode = summary.modes[idx]
      if (hasTargetDeclaration(mode) && !mode.targetGroups) {
        const mt = pickInitialTargetsForSpell(seats, turnState, seat, card, mode, rng)
        if (mt === null) continue
        modeTargets[idx] = mt
      }
      pickedIndexes.push(idx)
    }
    if (pickedIndexes.length < minModes) return null
    castOptions.modeIndexes = pickedIndexes
    if (Object.keys(modeTargets).length > 0) castOptions.modeTargets = modeTargets
  }

  // 4. Mandatory additional costs (`costs: { payments }`)
  if (Array.isArray(summary?.additionalCosts) && summary.additionalCosts.length > 0) {
    const payments = buildAdditionalCostPayments(seat, sourceCardId, summary.additionalCosts)
    if (payments === null) return null
    castOptions.costs = { payments }
  }

  // 5. Variable {X} mana costs (`xValue`)
  let xValue = 0
  const parsedCheck = typeof manaCostInput === 'string'
    ? parseManaCostString(manaCostInput, { extraGeneric })
    : null
  if (manaCostX) {
    const allowZero = Boolean(allowZeroXOverride)
    if (free) {
      xValue = allowZero ? 0 : 1
    } else {
      const xCount = Math.max(1, parsedCheck?.xCount ?? 1)
      let bestX = 0
      for (let tryX = Math.min(4, Math.max(1, Math.floor(availableMana / xCount))); tryX >= 1; tryX -= 1) {
        if (solveManaForCost(seats, seat, manaCostInput, { flags, extraGeneric, xValue: tryX, turnState }).canPay) {
          bestX = tryX
          break
        }
      }
      if (bestX === 0 && !allowZero) return null
      xValue = bestX
    }
    castOptions.xValue = xValue
  } else if (!free && (parsedCheck?.hasX || summary?.variableManaCost)) {
    const allowZero = allowZeroXOverride !== undefined ? Boolean(allowZeroXOverride) : Boolean(summary?.allowZeroX)
    const xCount = Math.max(1, parsedCheck?.xCount ?? 1)
    let bestX = 0
    for (let tryX = Math.min(4, Math.max(1, Math.floor(availableMana / xCount))); tryX >= 1; tryX -= 1) {
      if (solveManaForCost(seats, seat, manaCostInput, { flags, extraGeneric, xValue: tryX, turnState }).canPay) {
        bestX = tryX
        break
      }
    }
    if (bestX === 0 && !allowZero) return null
    xValue = bestX
    castOptions.xValue = xValue
  }

  // 6. Solve mana plan
  let manaPlan = []
  if (!free) {
    const solved = solveManaForCost(seats, seat, manaCostInput, { flags, extraGeneric, xValue, turnState })
    if (!solved.canPay) return null
    manaPlan = solved.selections
  }

  // 7. Initial targets for non-modal spells
  let initialTargets = {}
  if (summary && !(Array.isArray(summary.modes) && summary.modes.length > 0)) {
    const picked = pickInitialTargetsForSpell(seats, turnState, seat, card, summary, rng)
    if (picked === null) return null
    initialTargets = picked
  }

  return {
    summary,
    castOptions,
    initialTargets,
    manaPlan,
    xValue,
  }
}

export function pickTargetGroupAnswer(targetGroupChoice, seats, seatId, rng = createRng(1)) {
  void seats
  void seatId
  const candidates = Array.isArray(targetGroupChoice?.candidates) ? targetGroupChoice.candidates : []
  const min = Math.max(0, Number(targetGroupChoice?.min ?? 1))
  const max = Math.min(candidates.length, Number(targetGroupChoice?.max ?? Math.max(1, min)))
  const count = max === 0 ? 0 : Math.max(min, Math.min(max, min > 0 ? min : (candidates.length > 0 ? 1 : 0)))
  const listKey = targetGroupChoice?.listKey

  const chosen = rng.shuffle(candidates).slice(0, count)
  if (listKey === undefined) {
    return chosen.length > 0 ? chosen[0].value : null
  }

  const sorted = [...chosen].sort(
    (left, right) => Number(left.value?.seatId !== undefined) - Number(right.value?.seatId !== undefined),
  )
  const listed = (key) => sorted.flatMap((entry) => (entry.value?.[key] !== undefined ? [entry.value[key]] : []))
  const singleKey = listKey === 'cardIds' ? 'cardId' : listKey === 'seatIds' ? 'seatId' : 'stackObjectId'
  const seatIds = listed('seatId')
  const value = {
    [listKey]: listed(singleKey),
    ...(listKey === 'cardIds' && seatIds.length > 0 ? { seatIds } : {}),
  }

  if (typeof targetGroupChoice.divideAmount === 'number' && sorted.length >= 2) {
    const base = Math.floor(targetGroupChoice.divideAmount / sorted.length)
    const remainder = targetGroupChoice.divideAmount - base * sorted.length
    value.divisions = sorted.map((_, idx) => base + (idx === 0 ? remainder : 0))
  }
  return value
}

export function applyTargetGroupToPayload(payload, targetGroupChoice, groupValue) {
  if (targetGroupChoice?.modeIndex === undefined) {
    return {
      ...payload,
      targetGroups: [...(payload.targetGroups ?? []), groupValue],
    }
  }
  const modeTargets = { ...(payload.modeTargets ?? {}) }
  const existing = modeTargets[targetGroupChoice.modeIndex]?.targetGroups ?? []
  modeTargets[targetGroupChoice.modeIndex] = {
    ...(modeTargets[targetGroupChoice.modeIndex] ?? {}),
    targetGroups: [...existing, groupValue],
  }
  return { ...payload, modeTargets }
}
