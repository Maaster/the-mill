// Driver-agnostic responder for all 12 EffectDecision types and non-generic
// server pending choices (ward, rhystic, mulligan, discover, cascade, madness,
// landcycling, library inspection, blocker ordering, target groups, attack tax).

import { createRng } from './rng.mjs'
import {
  estimateTotalAvailableMana,
  isLifePaymentProhibited,
  solveManaForCost,
} from './mana-solver.mjs'
import { isHostilePrompt } from './ai-card-helpers.mjs'
import {
  applyTargetGroupToPayload,
  pickTargetGroupAnswer,
  planSpellCast,
} from './spell-casting-planner.mjs'
import { getPendingInteraction } from '../rules-state/pending-interaction.mjs'
import { getCardSpellSummary } from '../card-rules.mjs'

export { applyTargetGroupToPayload, pickTargetGroupAnswer }

const FALLBACK_CREATURE_TYPES = [
  'Human', 'Wizard', 'Horror', 'Sphinx', 'Angel', 'Soldier', 'Elf', 'Goblin', 'Zombie', 'Dragon', 'Beast',
]

function getDecisionKeyBase(pendingRulesChoice) {
  const decision = pendingRulesChoice?.decision
  const owner = pendingRulesChoice?.id
    ?? decision?.id
    ?? pendingRulesChoice?.procedureId
    ?? (pendingRulesChoice?.stackObjectId !== undefined
      ? `${pendingRulesChoice.stackObjectId}:${pendingRulesChoice.instructionIndex ?? 0}`
      : '')
  const type = decision?.type ?? pendingRulesChoice?.kind ?? 'choice'
  const prompt = String(decision?.prompt ?? '').slice(0, 64)
  return `decision:${owner}:${type}:${prompt}`
}

function getPayCostDecisionId(pendingRulesChoice, seatId) {
  const decision = pendingRulesChoice?.decision
  if (decision?.id) return String(decision.id)
  if (pendingRulesChoice?.id) return String(pendingRulesChoice.id)
  if (pendingRulesChoice?.procedureId) return `proc:${pendingRulesChoice.procedureId}`
  if (pendingRulesChoice?.stackObjectId !== undefined) {
    return `stack:${pendingRulesChoice.stackObjectId}:${pendingRulesChoice.instructionIndex ?? 0}`
  }
  return `payCost:${decision?.chooserSeatId ?? seatId}:${decision?.prompt ?? ''}`
}

function isPayCostWaySafeForSeat(seats, turnState, seat, wayValue) {
  if (typeof wayValue !== 'string' || !wayValue.includes('life2')) return true
  const life2Count = wayValue.split('+').filter((part) => part === 'life2').length
  if (life2Count === 0) return true
  const lifeCost = life2Count * 2
  if (isLifePaymentProhibited(seats, turnState, seat)) return false
  return Number(seat?.lifeTotal ?? 20) >= lifeCost + 1
}

function filterUntriedActions(actions, failedKeys) {
  if (!failedKeys || typeof failedKeys.has !== 'function') return actions
  return actions.filter((action) => !action.actionKey || !failedKeys.has(action.actionKey))
}

function pickChooseObjectsSubset(decision, rng, preferOpponentSeatId = null) {
  const options = Array.isArray(decision.options) ? decision.options : []
  const min = Math.max(0, Number(decision.min ?? 0))
  const max = Math.min(options.length, Number(decision.max ?? options.length))
  const exactOrZero = typeof decision.exactOrZero === 'number' ? decision.exactOrZero : null

  const validTargetCounts = []
  if (exactOrZero !== null) {
    if (exactOrZero <= options.length && exactOrZero <= max) validTargetCounts.push(exactOrZero)
    if (min === 0) validTargetCounts.push(0)
  } else {
    const desired = min > 0 ? min : (options.length > 0 && max > 0 ? 1 : 0)
    for (let k = desired; k <= max; k += 1) validTargetCounts.push(k)
    for (let k = desired - 1; k >= min; k -= 1) validTargetCounts.push(k)
  }

  const ordered = rng.shuffle(options)
  if (preferOpponentSeatId !== null) {
    ordered.sort((a, b) => {
      const aMatch = a.seatId === preferOpponentSeatId ? 0 : 1
      const bMatch = b.seatId === preferOpponentSeatId ? 0 : 1
      return aMatch - bMatch
    })
  }

  function tryFindSubset(targetCount) {
    if (targetCount === 0) return []
    if (targetCount > ordered.length) return null

    const chosen = []
    const usedSeats = new Set()
    const usedNames = new Set()
    const usedMvs = new Set()
    let nodes = 0
    const MAX_NODES = 1500

    function dfs(startIdx, totalPower, totalMv, lockedSeatId) {
      if (chosen.length === targetCount) return true
      if (nodes > MAX_NODES) return false
      const needed = targetCount - chosen.length
      if (ordered.length - startIdx < needed) return false

      for (let i = startIdx; i < ordered.length; i += 1) {
        nodes += 1
        if (nodes > MAX_NODES) return false
        const opt = ordered[i]
        const power = Number(opt.power ?? 0)
        const mv = Number(opt.manaValue ?? 0)
        const nameKey = String(opt.cardName ?? opt.name ?? '').toLowerCase()

        if (decision.distinctSeats && usedSeats.has(opt.seatId)) continue
        if (decision.sameSeat && lockedSeatId !== null && opt.seatId !== lockedSeatId) continue
        if (typeof decision.maxTotalPower === 'number' && totalPower + power > decision.maxTotalPower) continue
        if (typeof decision.maxTotalManaValue === 'number' && totalMv + mv > decision.maxTotalManaValue) continue
        if (decision.differentNames && usedNames.has(nameKey)) continue
        if (decision.differentManaValues && usedMvs.has(mv)) continue

        chosen.push(opt.id)
        if (decision.distinctSeats) usedSeats.add(opt.seatId)
        if (decision.differentNames) usedNames.add(nameKey)
        if (decision.differentManaValues) usedMvs.add(mv)

        if (dfs(i + 1, totalPower + power, totalMv + mv, lockedSeatId ?? opt.seatId)) return true

        chosen.pop()
        if (decision.distinctSeats) usedSeats.delete(opt.seatId)
        if (decision.differentNames) usedNames.delete(nameKey)
        if (decision.differentManaValues) usedMvs.delete(mv)
      }
      return false
    }

    return dfs(0, 0, 0, null) ? chosen : null
  }

  for (const targetCount of validTargetCounts) {
    const found = tryFindSubset(targetCount)
    if (found !== null) return found
  }

  return ordered.slice(0, min).map((opt) => opt.id)
}

function pickChooseNameValue(decision, rng) {
  const excludedTypes = new Set(
    (decision.excludeCreatureTypes ?? []).map((t) => String(t).toLowerCase()),
  )
  if (Array.isArray(decision.suggestions) && decision.suggestions.length > 0) {
    const validSuggestions = decision.suggestions.filter((s) => {
      if (typeof s !== 'string' || !s.trim()) return false
      if (decision.nameKind === 'creatureType' && excludedTypes.has(s.toLowerCase())) return false
      return true
    })
    if (validSuggestions.length > 0) return rng.pick(validSuggestions)
  }

  if (decision.nameKind === 'creatureType') {
    const candidate = FALLBACK_CREATURE_TYPES.find((t) => !excludedTypes.has(t.toLowerCase()))
    return candidate ?? 'Human'
  }
  if (decision.nameKind === 'planeswalkerType') return 'Jace'
  if (decision.nameKind === 'landName') return 'Island'

  switch (decision.cardNameFilter) {
    case 'creature':
    case 'nonartifactNonland':
      return 'Llanowar Elves'
    case 'artifact':
    case 'noncreatureNonland':
      return 'Sol Ring'
    case 'nonBasicLand':
    case 'nonbasicLandCard':
      return 'Command Tower'
    default:
      return decision.excludeLandNames ? 'Sol Ring' : 'Island'
  }
}

function pickDistribution(decision, rng) {
  const options = Array.isArray(decision.options) ? decision.options : []
  const total = Math.max(0, Number(decision.total ?? 0))
  const minEach = Math.max(0, Number(decision.minEach ?? 0))
  const upTo = decision.upTo === true
  const distribution = {}

  if (options.length === 0) return distribution

  if (minEach > 0) {
    const maxTargets = Math.min(options.length, Math.floor(total / minEach))
    const selected = rng.shuffle(options).slice(0, Math.max(1, maxTargets))
    let remaining = total
    for (const opt of selected) {
      const share = Math.min(minEach, remaining)
      if (share > 0) {
        distribution[opt.value] = share
        remaining -= share
      }
    }
    if (remaining > 0 && selected.length > 0) {
      distribution[selected[0].value] = (distribution[selected[0].value] ?? 0) + remaining
    }
    return distribution
  }

  if (upTo && total === 0) return distribution

  const chosen = rng.pick(options)
  distribution[chosen.value] = total
  return distribution
}

function buildChooseOptionAction(decision, keyBase, rng, failedKeys) {
  const rawOptions = Array.isArray(decision.options) ? decision.options : []
  if (rawOptions.length === 0) return null
  const validOptions = rawOptions.filter(
    (opt) => opt !== null && opt !== undefined && (typeof opt.value === 'string' || typeof opt.value === 'number'),
  )
  if (validOptions.length === 0) return null
  const untried = validOptions.filter((opt) => !failedKeys?.has(`${keyBase}::${String(opt.value)}`))
  if (untried.length === 0) return null
  const picked = rng.pick(untried)
  const val = String(picked.value)
  const prompt = decision.prompt ?? ''
  return {
    kind: 'resolve-keyword-choice',
    event: 'resolve-keyword-choice',
    payload: { value: val },
    actionKey: `${keyBase}::${val}`,
    label: `Choose option "${picked.label ?? val}": ${prompt.slice(0, 50)}`,
    weight: 10,
  }
}

function buildCastOfferActions(seats, turnState, seat, decision, keyBase, rng = createRng(1), context = {}) {
  const actions = []
  const failedKeys = context.failedActionKeys ?? new Set()
  const options = Array.isArray(decision.options) ? decision.options : []
  const maxMana = estimateTotalAvailableMana(seats, seat, turnState)

  for (const opt of options) {
    const actionKey = `castOffer:${opt.id}`
    if (failedKeys.has(actionKey)) continue
    const spellCard = opt.spellCard
    const computedSummary = spellCard ? getCardSpellSummary(spellCard, seats, turnState, seat.id) : null
    const summary = computedSummary
      ? (spellCard?.rulesSpell?.variableManaCost === true ? { ...computedSummary, variableManaCost: true } : computedSummary)
      : (spellCard?.rulesSpell ?? null)

    const planned = planSpellCast({
      seats,
      turnState,
      seat,
      card: spellCard,
      summary,
      manaCostInput: opt.manaCost ?? spellCard?.mana_cost ?? '',
      sourceCardId: opt.id,
      free: opt.free === true,
      flags: {
        allowAnyColor: opt.anyColorMana === true,
        allowAnyType: opt.anyTypeMana === true,
      },
      requireTiming: false,
      manaCostX: Boolean(opt.manaCostX),
      allowZeroXOverride: opt.allowZeroX,
      maxMana,
      rng,
    })
    if (!planned) continue

    const payload = {
      cardId: opt.id,
      sourceZone: decision.sourceZone ?? 'effect',
      ...planned.initialTargets,
      ...planned.castOptions,
    }

    actions.push({
      kind: 'cast-offer',
      event: 'cast-rule-spell',
      payload,
      manaPlan: planned.manaPlan,
      actionKey,
      cardId: opt.id,
      cardName: opt.name ?? spellCard?.name ?? 'Offered spell',
      sourceZone: decision.sourceZone ?? 'effect',
      label: `Cast offered ${opt.name ?? spellCard?.name ?? opt.id}`,
      weight: opt.free === true ? 10 : 6,
    })
  }

  const declineKey = `${keyBase}::decline`
  const canDecline = !decision.mustCast || decision.canDeclineMustCast === true || actions.length === 0
  if (canDecline && !failedKeys.has('castOffer:decline') && !failedKeys.has(declineKey)) {
    actions.push({
      kind: 'resolve-keyword-choice',
      event: 'resolve-keyword-choice',
      payload: { value: 'decline' },
      actionKey: 'castOffer:decline',
      label: `Decline castOffer (${decision.prompt ?? 'cast offer'})`,
      weight: actions.length > 0 ? 1 : 10,
    })
  }

  return actions
}

function buildPayCostActions(seats, turnState, seat, pendingRulesChoice, decision, keyBase, context = {}) {
  const failedKeys = context.failedActionKeys ?? new Set()
  const prompt = decision.prompt ?? ''
  const declineKey = `${keyBase}::decline`

  const makeDecline = (label) => filterUntriedActions([{
    kind: 'resolve-keyword-choice',
    event: 'resolve-keyword-choice',
    payload: { value: 'decline' },
    actionKey: declineKey,
    isPayCostDecline: true,
    label,
    weight: 10,
  }], failedKeys)

  if (pendingRulesChoice.rhysticCavePayment) {
    return makeDecline('Decline Rhystic Cave payment')
  }

  const decisionId = getPayCostDecisionId(pendingRulesChoice, seat.id)
  const priorAttempts = context.payCostAttempts instanceof Map
    ? (context.payCostAttempts.get(decisionId) ?? 0)
    : 0
  const alreadyFailedDecision = priorAttempts >= 1
    || context.failedPayCostIds?.has?.(decisionId) === true
    || failedKeys.has(`payCost:${decisionId}`)

  if (alreadyFailedDecision) {
    return makeDecline(`Decline payCost after prior attempt: ${prompt.slice(0, 50)}`)
  }

  const costSpec = decision.mana ?? decision.cost ?? null
  const hasHybrid = Array.isArray(costSpec?.hybrid) && costSpec.hybrid.length > 0

  // 1. If the decision is already marked payable from current floating mana / life
  if (decision.canPay) {
    let immediateWay = null
    if (Array.isArray(decision.ways) && decision.ways.length > 0) {
      const safeWay = decision.ways.find(
        (w) => isPayCostWaySafeForSeat(seats, turnState, seat, w.value)
          && !failedKeys.has(`${keyBase}::${w.value}`),
      )
      immediateWay = safeWay?.value ?? null
    } else if (hasHybrid) {
      const solvedPoolOnly = solveManaForCost(seats, seat, costSpec, { turnState })
      if (solvedPoolOnly.canPay && solvedPoolOnly.selections.length === 0) {
        const wayCandidate = solvedPoolOnly.chosenWay ?? 'pay'
        if (!failedKeys.has(`${keyBase}::${wayCandidate}`)) {
          immediateWay = wayCandidate
        }
      }
    } else if (!failedKeys.has(`${keyBase}::pay`)) {
      immediateWay = 'pay'
    }

    if (immediateWay) {
      return [{
        kind: 'resolve-keyword-choice',
        event: 'resolve-keyword-choice',
        payload: { value: immediateWay },
        actionKey: `${keyBase}::${immediateWay}`,
        payCostDecisionId: decisionId,
        label: `Pay cost (${immediateWay}): ${prompt.slice(0, 50)}`,
        weight: 10,
      }]
    }
  }

  // 2. Tap mana sources (CR 605.3a) or resolve hybrid/Phyrexian/{2/C} payment way via mana solver
  if (costSpec) {
    const solved = solveManaForCost(seats, seat, costSpec, { turnState })
    const canFulfill = solved.canPay && (solved.selections.length > 0 || (solved.lifeCost ?? 0) > 0)
    if (canFulfill) {
      const payValue = hasHybrid
        ? (solved.chosenWay ?? 'pay')
        : (Array.isArray(decision.ways) && decision.ways.length > 0 ? decision.ways[0].value : 'pay')
      const payActionKey = `${keyBase}::${payValue}`
      if (!failedKeys.has(payActionKey)) {
        return [{
          kind: 'resolve-keyword-choice',
          event: 'resolve-keyword-choice',
          payload: { value: payValue },
          ...(solved.selections.length > 0 ? { manaPlan: solved.selections } : {}),
          actionKey: payActionKey,
          payCostDecisionId: decisionId,
          label: `Tap mana and pay cost (${payValue}): ${prompt.slice(0, 50)}`,
          weight: 8,
        }]
      }
    }
  }

  return makeDecline(`Decline payCost: ${prompt.slice(0, 50)}`)
}

export function getEffectDecisionActions(seats, turnState, seat, pendingRulesChoice, rng = createRng(1), context = {}) {
  if (!pendingRulesChoice) return []
  const failedKeys = context.failedActionKeys ?? new Set()
  const keyBase = getDecisionKeyBase(pendingRulesChoice)

  if (pendingRulesChoice.kind !== 'effect-decision' || !pendingRulesChoice.decision) {
    return filterUntriedActions([{
      kind: 'resolve-keyword-choice',
      event: 'resolve-keyword-choice',
      payload: { value: 'decline' },
      actionKey: `${keyBase}::decline`,
      label: `Fallback decline for ${pendingRulesChoice.kind}`,
      weight: 1,
    }], failedKeys)
  }

  const decision = pendingRulesChoice.decision
  const prompt = decision.prompt ?? ''
  const opponents = seats.filter((s) => s.occupied && !s.isEliminated && s.id !== seat.id)
  const firstOpponentId = opponents[0]?.id ?? null

  switch (decision.type) {
    case 'yesNo': {
      const risky = /\b(sacrifice|discard|pay \d+ life|exile all)\b/i.test(prompt)
      const primary = risky ? 'no' : 'yes'
      const secondary = primary === 'yes' ? 'no' : 'yes'
      const value = !failedKeys.has(`${keyBase}::${primary}`)
        ? primary
        : (!failedKeys.has(`${keyBase}::${secondary}`) ? secondary : null)
      if (!value) return []
      return [{
        kind: 'resolve-keyword-choice',
        event: 'resolve-keyword-choice',
        payload: { value },
        actionKey: `${keyBase}::${value}`,
        label: `Answer yesNo (${value}): ${prompt.slice(0, 60)}`,
        weight: 10,
      }]
    }

    case 'chooseObjects': {
      const preferSeat = isHostilePrompt(prompt) ? firstOpponentId : seat.id
      const values = pickChooseObjectsSubset(decision, rng, preferSeat)
      const payload = values.length === 0 && (decision.min ?? 0) === 0
        ? { value: 'decline' }
        : { values }
      const suffix = payload.value ?? values.join(',')
      return filterUntriedActions([{
        kind: 'resolve-keyword-choice',
        event: 'resolve-keyword-choice',
        payload,
        actionKey: `${keyBase}::${suffix}`,
        label: `Choose ${values.length} object(s): ${prompt.slice(0, 60)}`,
        weight: 10,
      }], failedKeys)
    }

    case 'chooseMode': {
      const options = Array.isArray(decision.options) ? decision.options : []
      if (options.length === 0) return []
      const min = Math.max(0, Number(decision.min ?? 1))
      const max = Math.min(options.length, Number(decision.max ?? Math.max(1, min)))
      const count = Math.max(min, Math.min(max, min > 0 ? min : 1))
      const picked = rng.shuffle(options).slice(0, count).map((opt) => String(opt.value))
      return filterUntriedActions([{
        kind: 'resolve-keyword-choice',
        event: 'resolve-keyword-choice',
        payload: { values: picked },
        actionKey: `${keyBase}::${picked.join(',')}`,
        label: `Choose mode(s) [${picked.join(',')}]: ${prompt.slice(0, 50)}`,
        weight: 10,
      }], failedKeys)
    }

    case 'choosePlayer': {
      const options = Array.isArray(decision.options) ? decision.options : []
      if (options.length === 0) {
        if (!decision.optional) return []
        return filterUntriedActions([{
          kind: 'resolve-keyword-choice',
          event: 'resolve-keyword-choice',
          payload: { value: 'none' },
          actionKey: `${keyBase}::none`,
          label: 'Choose no player',
          weight: 10,
        }], failedKeys)
      }
      const untried = options.filter((o) => !failedKeys.has(`${keyBase}::${String(o.seatId)}`))
      if (untried.length === 0) return []
      const hostile = isHostilePrompt(prompt)
      const preferred = hostile
        ? untried.filter((o) => o.seatId !== seat.id)
        : untried.filter((o) => o.seatId === seat.id)
      const picked = rng.pick(preferred.length > 0 ? preferred : untried)
      const val = String(picked.seatId)
      return [{
        kind: 'resolve-keyword-choice',
        event: 'resolve-keyword-choice',
        payload: { value: val },
        actionKey: `${keyBase}::${val}`,
        label: `Choose player seat ${picked.seatId}: ${prompt.slice(0, 50)}`,
        weight: 10,
      }]
    }

    case 'chooseOption': {
      const action = buildChooseOptionAction(decision, keyBase, rng, failedKeys)
      return action ? [action] : []
    }

    case 'chooseNumber': {
      const min = Number(decision.min ?? 0)
      const max = Number(decision.max ?? min)
      if (!Number.isFinite(min) || !Number.isFinite(max) || max < min) return []
      const upper = Math.min(max, min + 3)
      const value = String(rng.int(min, upper))
      return filterUntriedActions([{
        kind: 'resolve-keyword-choice',
        event: 'resolve-keyword-choice',
        payload: { value },
        actionKey: `${keyBase}::${value}`,
        label: `Choose number ${value} [${min}..${max}]: ${prompt.slice(0, 50)}`,
        weight: 10,
      }], failedKeys)
    }

    case 'orderObjects': {
      const options = Array.isArray(decision.options) ? decision.options : []
      if (options.length === 0) return []
      const values = rng.shuffle(options).map((o) => o.id)
      return filterUntriedActions([{
        kind: 'resolve-keyword-choice',
        event: 'resolve-keyword-choice',
        payload: { values },
        actionKey: `${keyBase}::${values.join(',')}`,
        label: `Order ${values.length} object(s): ${prompt.slice(0, 50)}`,
        weight: 10,
      }], failedKeys)
    }

    case 'distribute': {
      const options = Array.isArray(decision.options) ? decision.options : []
      if (options.length === 0) return []
      const distribution = pickDistribution(decision, rng)
      const suffix = Object.entries(distribution)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([k, v]) => `${k}=${v}`)
        .join(',')
      return filterUntriedActions([{
        kind: 'resolve-keyword-choice',
        event: 'resolve-keyword-choice',
        payload: { distribution },
        actionKey: `${keyBase}::${suffix}`,
        label: `Distribute ${decision.total}: ${prompt.slice(0, 50)}`,
        weight: 10,
      }], failedKeys)
    }

    case 'look': {
      return filterUntriedActions([{
        kind: 'resolve-keyword-choice',
        event: 'resolve-keyword-choice',
        payload: { value: 'done' },
        actionKey: `${keyBase}::done`,
        label: `Acknowledge look (${decision.cards?.length ?? 0} cards)`,
        weight: 10,
      }], failedKeys)
    }

    case 'chooseName': {
      const value = pickChooseNameValue(decision, rng)
      return filterUntriedActions([{
        kind: 'resolve-keyword-choice',
        event: 'resolve-keyword-choice',
        payload: { value },
        actionKey: `${keyBase}::${value}`,
        label: `Choose name "${value}" (${decision.nameKind})`,
        weight: 10,
      }], failedKeys)
    }

    case 'castOffer': {
      return buildCastOfferActions(seats, turnState, seat, decision, keyBase, rng, context)
    }

    case 'payCost': {
      return buildPayCostActions(seats, turnState, seat, pendingRulesChoice, decision, keyBase, context)
    }

    default:
      return filterUntriedActions([{
        kind: 'resolve-keyword-choice',
        event: 'resolve-keyword-choice',
        payload: { value: 'decline' },
        actionKey: `${keyBase}::decline`,
        label: `Fallback decline for unknown decision type ${decision.type}`,
        weight: 1,
      }], failedKeys)
  }
}

export function buildInspectionResolution(pendingInspection) {
  const mode = pendingInspection.mode
  const cards = Array.isArray(pendingInspection.cards) ? pendingInspection.cards : []
  const count = cards.length
  const choiceOrder = Array.from({ length: count }, (_, i) => i)
  if (mode === 'fertileThicket') {
    const basicIdx = cards.findIndex((c) => c.isBasicLand)
    return { placements: cards.map((_, i) => (i === basicIdx ? 'top' : 'bottom')), choiceOrder }
  }
  if (mode === 'planarAtlas') {
    const landIdx = cards.findIndex((c) => c.isLand)
    return { placements: cards.map((_, i) => (i === landIdx ? 'top' : 'bottom')), choiceOrder }
  }
  if (mode === 'aladdinsLamp') {
    return { placements: cards.map((_, i) => (i === 0 ? 'top' : 'bottom')), choiceOrder }
  }
  if (mode === 'chooseToHand') {
    return { placements: cards.map((_, i) => (i === 0 ? 'hand' : 'bottom')), choiceOrder }
  }
  return { placements: Array(count).fill('top'), choiceOrder }
}

export function getPendingChoiceActions(seats, turnState, seat, rng = createRng(1), context = {}) {
  if (!seat || !turnState) return []
  const failedKeys = context.failedActionKeys ?? new Set()

  // 1. Opening hand mulligan window
  if (turnState.mulliganWindowOpen === true) {
    if (seat.openingHandLockedIn === true) return []
    const hand = seat.handCards ?? []
    const mulligansTaken = context.mulligansTaken ?? 0
    // Before start-game deals opening hands, wait instead of locking in 0 cards.
    if (hand.length === 0 && turnState.gameStarted !== true && mulligansTaken === 0) return []
    const landCount = hand.filter((c) => /\bLand\b/i.test(c.type_line ?? '')).length
    const shouldKeep = mulligansTaken >= 2 || (landCount >= 2 && landCount <= 5) || hand.length === 0
    const action = shouldKeep
      ? {
          kind: 'keep-hand',
          event: 'lock-in-opening-hand',
          payload: undefined,
          actionKey: `mulligan:keep:${mulligansTaken}`,
          label: `Keep opening hand (${landCount} lands)`,
          weight: 10,
        }
      : {
          kind: 'mulligan',
          event: 'mulligan',
          payload: undefined,
          actionKey: `mulligan:take:${mulligansTaken}`,
          label: `Mulligan hand (${landCount} lands)`,
          weight: 10,
        }
    return filterUntriedActions([action], failedKeys)
  }

  // 2+. Unified pending interaction dispatch for this seat
  const pending = getPendingInteraction(turnState, [seat], {
    seatId: seat.id,
    includeSeatPendingRulesChoice: true,
  })
  if (!pending) return []

  switch (pending.kind) {
    case 'keywordChoice':
    case 'rhysticCavePayment':
      return getEffectDecisionActions(seats, turnState, seat, pending.payload, rng, context)

    case 'wardPayment': {
      const amount = pending.payload?.amount ?? 0
      const payKey = `ward:pay:${amount}`
      const declineKey = `ward:decline:${amount}`
      const solved = solveManaForCost(seats, seat, { generic: amount }, { turnState })
      if (solved.canPay && !failedKeys.has(payKey)) {
        return [{
          kind: 'resolve-ward-payment',
          event: 'resolve-ward-payment',
          payload: true,
          manaPlan: solved.selections,
          actionKey: payKey,
          label: `Pay ward {${amount}}`,
          weight: 10,
        }]
      }
      return filterUntriedActions([{
        kind: 'resolve-ward-payment',
        event: 'resolve-ward-payment',
        payload: false,
        actionKey: declineKey,
        label: `Decline ward {${amount}}`,
        weight: 10,
      }], failedKeys)
    }

    case 'discover': {
      const card = pending.payload?.card
      if (!card) return []
      const actionKey = `discover:${card.id}`
      const handKey = `discover:hand:${card.id}`
      const actions = []
      if (!failedKeys.has(actionKey) && card.rulesSpell) {
        actions.push({
          kind: 'cast-discover',
          event: 'cast-rule-spell',
          payload: { cardId: card.id, sourceZone: 'discover', askTargetGroups: true },
          actionKey,
          cardId: card.id,
          cardName: card.name,
          sourceZone: 'discover',
          label: `Cast discovered ${card.name}`,
          weight: 8,
        })
      }
      if (!failedKeys.has(handKey)) {
        actions.push({
          kind: 'resolve-discover',
          event: 'resolve-discover',
          payload: 'hand',
          actionKey: handKey,
          label: `Put discovered ${card.name} into hand`,
          weight: actions.length > 0 ? 2 : 10,
        })
      }
      return actions
    }

    case 'cascade': {
      const card = pending.payload?.card
      if (!card && !pending.payload?.avernaOnly) return []
      const actions = []
      if (card?.id) {
        const actionKey = `cascade:${card.id}`
        if (!failedKeys.has(actionKey) && pending.payload.keywordCascade && card.rulesSpell) {
          actions.push({
            kind: 'cast-cascade',
            event: 'cast-rule-spell',
            payload: { cardId: card.id, sourceZone: 'cascade', askTargetGroups: true },
            actionKey,
            cardId: card.id,
            cardName: card.name,
            sourceZone: 'cascade',
            label: `Cast cascaded ${card.name}`,
            weight: 8,
          })
        }
      }
      const bottomKey = `cascade:bottom:${card?.id ?? 'averna'}`
      if (!failedKeys.has(bottomKey)) {
        actions.push({
          kind: 'resolve-cascade',
          event: 'resolve-cascade',
          payload: 'bottom',
          actionKey: bottomKey,
          label: `Put cascaded ${card?.name ?? 'cards'} on bottom`,
          weight: actions.length > 0 ? 2 : 10,
        })
      }
      return actions
    }

    case 'madness': {
      const card = pending.payload?.card
      if (!card) return []
      return filterUntriedActions([{
        kind: 'resolve-madness',
        event: 'resolve-madness',
        payload: 'graveyard',
        actionKey: `madness:graveyard:${card.id}`,
        label: `Put madness ${card.name} into graveyard`,
        weight: 10,
      }], failedKeys)
    }

    case 'landcycling': {
      const cards = Array.isArray(pending.payload?.cards) ? pending.payload.cards : []
      const untried = cards.filter((c) => !failedKeys.has(`landcycling:${c.id}`))
      if (untried.length > 0) {
        const picked = rng.pick(untried)
        return [{
          kind: 'resolve-landcycling',
          event: 'resolve-landcycling',
          payload: { cardId: picked.id, declineSearch: false },
          actionKey: `landcycling:${picked.id}`,
          label: `Choose ${picked.name} for ${pending.payload.keyword ?? 'search'}`,
          weight: 10,
        }]
      }
      return filterUntriedActions([{
        kind: 'resolve-landcycling',
        event: 'resolve-landcycling',
        payload: { cardId: null, declineSearch: Boolean(pending.payload?.optionalSearch) },
        actionKey: 'landcycling:decline',
        label: `Fail to find / decline ${pending.payload?.keyword ?? 'search'}`,
        weight: 10,
      }], failedKeys)
    }

    case 'inspection': {
      if (!seat.pendingInspection) return []
      const resolution = buildInspectionResolution(seat.pendingInspection)
      const mode = seat.pendingInspection.mode ?? 'inspect'
      return filterUntriedActions([{
        kind: 'resolve-inspection',
        event: 'resolve-inspection',
        payload: resolution,
        actionKey: `inspection:${mode}:${resolution.placements.join(',')}`,
        label: `Resolve ${mode} inspection (${seat.pendingInspection.cards?.length ?? 0} cards)`,
        weight: 10,
      }], failedKeys)
    }

    default:
      return []
  }
}

export function pickAttackSacrificeAnswer(attackSacrificeChoice, rng = createRng(1)) {
  const options = Array.isArray(attackSacrificeChoice?.options) ? attackSacrificeChoice.options : []
  return options.length === 0 ? null : rng.pick(options).id
}
