// Calibrated Easy ('easy') AI policy (#26).
// Casual, forgiving play style with zero self-sabotage:
// - Never targets own permanents/self with hostile spells or counters own spells
// - Always satisfies mandatory decisions, forced/goaded attacks, and blocker repairs
// - Taps out proactively in precombatMain (does not hold up instant-speed interaction mana)
// - Uses a simple 1-vs-1 P/T combat heuristic without multi-block or crack-back lookahead
// - Applies softmax temperature sampling across positive-scoring actions for natural variety

import { createRng } from './rng.mjs'
import { estimateTotalAvailableMana } from './mana-solver.mjs'
import {
  getEffectivePower,
  getEffectiveToughness,
  hasKeyword,
  isArtifact,
  isCreature,
  isEnchantment,
  isHarmfulSpell,
  isHostilePrompt,
  isLand,
  isPlaneswalker,
  resolveEffectiveActingSeatId,
} from './ai-card-helpers.mjs'
import {
  MANDATORY_DECISION_KINDS,
  canBlockerBlockAttacker,
  evaluateHandCardValue,
  evaluatePermanentThreat,
} from './heuristics-policy.mjs'

export const EASY_DEFAULT_TEMPERATURE = 7

export function softmaxPick(scoredEntries, rng, temperature = EASY_DEFAULT_TEMPERATURE) {
  if (!Array.isArray(scoredEntries) || scoredEntries.length === 0) return null
  if (scoredEntries.length === 1) return scoredEntries[0].action
  const temp = Math.max(0.5, Number(temperature) || EASY_DEFAULT_TEMPERATURE)
  let maxScore = -Infinity
  for (const entry of scoredEntries) {
    if (entry.score > maxScore) maxScore = entry.score
  }
  const picked = rng.weightedPick(scoredEntries, (entry) => Math.exp((entry.score - maxScore) / temp))
  return picked?.action ?? scoredEntries[0].action
}

function collectPayloadTargets(payload) {
  const cardIds = []
  const seatIds = []
  const stackObjectIds = []
  if (!payload || typeof payload !== 'object') {
    return { cardIds, seatIds, stackObjectIds }
  }
  if (typeof payload.targetCardId === 'string') cardIds.push(payload.targetCardId)
  if (Array.isArray(payload.targetCardIds)) {
    for (const id of payload.targetCardIds) {
      if (typeof id === 'string') cardIds.push(id)
    }
  }
  if (Number.isSafeInteger(payload.targetSeatId)) seatIds.push(payload.targetSeatId)
  if (Array.isArray(payload.targetSeatIds)) {
    for (const id of payload.targetSeatIds) {
      if (Number.isSafeInteger(id)) seatIds.push(id)
    }
  }
  if (typeof payload.stackObjectId === 'string') stackObjectIds.push(payload.stackObjectId)
  if (Array.isArray(payload.targets)) {
    for (const t of payload.targets) {
      if (!t || typeof t !== 'object') continue
      if (typeof t.cardId === 'string') cardIds.push(t.cardId)
      if (Number.isSafeInteger(t.seatId)) seatIds.push(t.seatId)
      if (Number.isSafeInteger(t.targetSeatId)) seatIds.push(t.targetSeatId)
      if (typeof t.stackObjectId === 'string') stackObjectIds.push(t.stackObjectId)
    }
  }
  if (Array.isArray(payload.targetGroups)) {
    for (const g of payload.targetGroups) {
      if (!g || typeof g !== 'object') continue
      if (Array.isArray(g.cardIds)) {
        for (const id of g.cardIds) if (typeof id === 'string') cardIds.push(id)
      }
      if (Array.isArray(g.seatIds)) {
        for (const id of g.seatIds) if (Number.isSafeInteger(id)) seatIds.push(id)
      }
      if (Array.isArray(g.stackObjectIds)) {
        for (const id of g.stackObjectIds) if (typeof id === 'string') stackObjectIds.push(id)
      }
    }
  }
  return { cardIds, seatIds, stackObjectIds }
}

function findOwnedSpellCard(seat, cardId) {
  if (!seat || !cardId) return null
  const allOwn = [
    ...(seat.handCards ?? []),
    seat.commanderCard,
    seat.partnerCommanderCard,
    seat.companionCard,
    seat.libraryTopCard,
    ...(seat.graveyardCards ?? []),
    ...(seat.exileCards ?? []),
    ...(seat.sideboardCards ?? []),
  ].filter(Boolean)
  return allOwn.find((c) => c.id === cardId) ?? null
}

function scoreEasyLandPlayAction(action, seats, turnState, seat) {
  const card = (seat.handCards ?? []).find((c) => c.id === action.cardId)
  if (!card) return 60
  const text = String(card.oracle_text ?? '')
  const entersTapped = /\benters(?: the battlefield)? tapped\b/i.test(text) && !card.landEntryChoice
  const availableNow = estimateTotalAvailableMana(seats, seat, turnState)
  const hasCurveSpell = (seat.handCards ?? []).some((h) =>
    h.rulesSpell && !isLand(h) && Number(h.cmc ?? 99) === availableNow + 1)

  if (entersTapped) return 56
  return hasCurveSpell ? 70 : 64
}

function scoreEasyAttackAction(action, seats, seat) {
  const attacker = (seat.battlefieldCards ?? []).find((c) => c.id === action.cardId)
  const defender = seats.find((s) => s.id === action.payload?.defenderSeatId)
  if (!attacker || !defender) return -100

  const aPow = getEffectivePower(attacker)
  const aTou = getEffectiveToughness(attacker)
  if (aPow <= 0 && !action.isForcedAttacker) return -10

  // Respect goad legality in multiplayer (CR 701.38b)
  const goaders = Array.isArray(attacker.goadedBySeatIds) ? attacker.goadedBySeatIds : []
  const hasNonGoaderOpponent = goaders.length > 0
    && seats.some((s) => s.occupied !== false && !s.isEliminated && s.id !== seat.id && !goaders.includes(s.id))
  const goaderPenalty = hasNonGoaderOpponent && goaders.includes(defender.id) ? -500 : 0

  // Simple 1-vs-1 P/T check against untapped legal blockers (no multi-block or crack-back lookahead)
  const oppBlockers = (defender.battlefieldCards ?? []).filter((b) => canBlockerBlockAttacker(attacker, b))
  if (oppBlockers.length === 0) {
    return 24 + aPow * 2.5 + goaderPenalty
  }

  let bestSingleBlockerToughness = 0
  let maxSingleBlockerPower = 0
  let anyDeathtouchBlocker = false
  for (const blocker of oppBlockers) {
    const bTou = getEffectiveToughness(blocker)
    const bPow = getEffectivePower(blocker)
    if (bTou > bestSingleBlockerToughness) bestSingleBlockerToughness = bTou
    if (bPow > maxSingleBlockerPower) maxSingleBlockerPower = bPow
    if (hasKeyword(blocker, 'Deathtouch') && bPow > 0) anyDeathtouchBlocker = true
  }

  const survives1v1 = hasKeyword(attacker, 'Indestructible')
    || (!anyDeathtouchBlocker && maxSingleBlockerPower < aTou)
  const tradesOrBeatsBestSingle = aPow >= bestSingleBlockerToughness || hasKeyword(attacker, 'Deathtouch')

  if (survives1v1) {
    return 20 + aPow * 2.2 + goaderPenalty
  }
  if (tradesOrBeatsBestSingle) {
    return 12 + aPow * 1.8 + goaderPenalty
  }
  return -15 + goaderPenalty
}

function scoreEasyBlockAction(action, seats, turnState, seat) {
  const blocker = (seat.battlefieldCards ?? []).find((c) => c.id === action.cardId)
  const activeSeat = seats.find((s) => s.id === turnState.activeSeatId)
  const attacker = (activeSeat?.battlefieldCards ?? []).find((c) => c.id === action.payload?.attackerId)
  if (!blocker || !attacker) return -100

  // Greedy 1v1 only: don't pile multiple blockers onto the same attacker
  const alreadyBlocked = (turnState.blockers ?? []).some((b) => b.attackerId === attacker.id)
  if (alreadyBlocked) return -20

  const aPow = getEffectivePower(attacker)
  const aTou = getEffectiveToughness(attacker)
  const bPow = getEffectivePower(blocker)
  const bTou = getEffectiveToughness(blocker)

  const killsAttacker = !hasKeyword(attacker, 'Indestructible')
    && bPow > 0
    && (bPow >= aTou || hasKeyword(blocker, 'Deathtouch'))
  const blockerDies = !hasKeyword(blocker, 'Indestructible')
    && aPow > 0
    && (aPow >= bTou || hasKeyword(attacker, 'Deathtouch'))

  const blockedIds = new Set((turnState.blockers ?? []).map((b) => b.attackerId))
  const incomingUnblocked = (turnState.attackers ?? [])
    .filter((a) => a.defenderSeatId === seat.id && !blockedIds.has(a.cardId))
    .reduce((sum, a) => {
      const c = (activeSeat?.battlefieldCards ?? []).find((x) => x.id === a.cardId)
      return sum + (c ? getEffectivePower(c) : 0)
    }, 0)

  const lifeTotal = seat.lifeTotal ?? 40
  const isImmediateLethal = incomingUnblocked >= lifeTotal && aPow > 0

  // Clear winning block (attacker dies, blocker survives)
  if (killsAttacker && !blockerDies) {
    return 36 + aPow * 2
  }
  // Clear 1v1 trade (both die, attacker is worth trading for)
  if (killsAttacker && blockerDies && aPow + aTou >= bPow + bTou - 2) {
    return 18 + aPow * 1.5
  }
  // Immediate lethal self-preservation
  if (isImmediateLethal) {
    return 24 + aPow * 2 - bPow * 0.5
  }
  return -20
}

function scoreEasySpellCastAction(action, seats, turnState, seat) {
  const card = findOwnedSpellCard(seat, action.cardId)
  const stack = turnState.stack ?? []
  const text = `${card?.oracle_text ?? ''} ${(card?.card_faces ?? []).map((f) => f.oracle_text ?? '').join(' ')}`
  const { cardIds, seatIds, stackObjectIds } = collectPayloadTargets(action.payload)

  const isCounterMagic = /\bcounter target\b/i.test(text)
  const hostile = isHarmfulSpell(card) || isCounterMagic
  const isBuff = !hostile && /\b(gets \+|gains? |indestructible|hexproof|lifelink|\+1\/\+1 counter|aura|equip)\b/i.test(text)

  // Zero self-sabotage: never counter or negatively target our own stack objects
  if (stackObjectIds.length > 0) {
    for (const sid of stackObjectIds) {
      const targetObj = stack.find((o) => o.id === sid)
      if (!targetObj) return -100
      if (targetObj.controllerSeatId === seat.id && (hostile || isCounterMagic)) {
        return -100
      }
    }
    if (isCounterMagic) return 34
  }

  // Zero self-sabotage: never target own permanents/self with hostile removal/burn, or buff opponent creatures
  if (cardIds.length > 0) {
    const myPermanentIds = new Set((seat.battlefieldCards ?? []).map((c) => c.id))
    const targetsOwnPermanent = cardIds.some((id) => myPermanentIds.has(id))
    if (hostile && targetsOwnPermanent) return -100
    if (isBuff && !targetsOwnPermanent) return -50
  }
  if (seatIds.length > 0 && hostile && seatIds.includes(seat.id)) {
    return -100
  }

  if (!card) return 14

  // Easy taps out proactively in precombatMain: NO penalty for spending mana on instants/sorceries/creatures!
  const cmc = Math.max(0, Number(card.cmc ?? 0))
  let score = 18 + Math.min(10, cmc * 2.0)

  if (isCreature(card)) {
    score += 7 + getEffectivePower(card) * 0.6
  } else if (isPlaneswalker(card)) {
    score += 9
  } else if (isArtifact(card) || isEnchantment(card)) {
    score += 6
  }
  if (action.sourceZone === 'commander') {
    score += 8
  }
  if (/\badd \{|\badd one mana|\bsearch your library for a (?:basic )?land\b/i.test(text)) {
    score += 7
  }
  if (/\bdraw (?:two|three|\d+) cards|\bdraw a card\b/i.test(text)) {
    score += 5
  }

  return score
}

function refineDecisionActionEasy(seats, turnState, seat, action, rng, failedActionKeys = null) {
  const pending = seat?.pendingRulesChoice
  const decision = pending?.decision
  const landCount = (seat.battlefieldCards ?? []).filter((c) => isLand(c)).length

  if (action.kind === 'resolve-inspection' && seat.pendingInspection) {
    const mode = seat.pendingInspection.mode
    if (mode === 'scry' || mode === 'surveil') {
      const cards = seat.pendingInspection.cards ?? []
      const placements = cards.map((c) => {
        if (c.isLand) {
          if (landCount < 4) return 'top'
          return mode === 'scry' ? 'bottom' : 'graveyard'
        }
        return 'top'
      })
      const choiceOrder = Array.from({ length: cards.length }, (_, i) => i)
      const refinedKey = `inspection:${mode}:${placements.join(',')}`
      if (!failedActionKeys?.has(refinedKey)) {
        return { ...action, actionKey: refinedKey, payload: { placements, choiceOrder } }
      }
    }
  }

  if (!decision) return action
  const prompt = decision.prompt ?? ''

  // Zero self-sabotage on object choices (removal vs sacrifice/discard)
  if (decision.type === 'chooseObjects' && Array.isArray(decision.options) && decision.options.length > 0) {
    const isSelfLoss = /\b(discard|sacrifice|exile .* from your hand|put .* on the bottom)\b/i.test(prompt)
    const isHostile = (isHostilePrompt(prompt) || /\b(destroy|exile|damage|return .* to .* hand|tap|counter)\b/i.test(prompt))
      && !isSelfLoss

    if (isSelfLoss || isHostile) {
      const scored = decision.options.map((opt) => {
        const ownerSeat = seats.find((s) => s.id === opt.seatId)
        const card = ownerSeat?.battlefieldCards?.find((c) => c.id === opt.id)
          ?? ownerSeat?.handCards?.find((c) => c.id === opt.id)
          ?? ownerSeat?.graveyardCards?.find((c) => c.id === opt.id)
        const inHand = ownerSeat?.handCards?.some((h) => h.id === opt.id) === true
        const threat = card
          ? (inHand ? evaluateHandCardValue(card, landCount) : evaluatePermanentThreat(card, ownerSeat))
          : Number(opt.manaValue ?? opt.power ?? 1)
        const isMine = opt.seatId === seat.id
        const priority = isSelfLoss
          ? -threat + (isMine ? 0 : 100)
          : (isMine ? -80 - threat : threat)
        return { opt, priority }
      })
      scored.sort((a, b) => b.priority - a.priority)

      const min = Math.max(0, Number(decision.min ?? 0))
      const max = Math.min(scored.length, Number(decision.max ?? scored.length))
      const targetCount = isSelfLoss ? min : (min > 0 ? min : (scored[0].priority > 0 ? 1 : 0))
      if (!decision.distinctSeats && !decision.sameSeat && decision.maxTotalPower === undefined
        && decision.maxTotalManaValue === undefined && decision.exactOrZero === undefined
        && !decision.differentNames && !decision.differentManaValues && targetCount <= max) {
        const values = scored.slice(0, targetCount).map((e) => e.opt.id)
        const payload = values.length === 0 && min === 0 ? { value: 'decline' } : { values }
        const suffix = payload.value ?? values.join(',')
        const basePrefix = typeof action.actionKey === 'string' && action.actionKey.includes('::')
          ? action.actionKey.split('::')[0]
          : `decision:chooseObjects:${prompt.slice(0, 50)}`
        const refinedKey = `${basePrefix}::${suffix}`
        if (!failedActionKeys?.has(refinedKey)) {
          return { ...action, actionKey: refinedKey, payload }
        }
      }
    }
  }

  // Zero self-sabotage on player choices with hostile prompts
  if (decision.type === 'choosePlayer' && Array.isArray(decision.options) && decision.options.length > 0 && isHostilePrompt(prompt)) {
    const oppOptions = decision.options.filter((opt) => opt.seatId !== seat.id)
    if (oppOptions.length > 0) {
      const pickedOpp = rng.pick(oppOptions)
      const basePrefix = typeof action.actionKey === 'string' && action.actionKey.includes('::')
        ? action.actionKey.split('::')[0]
        : `decision:choosePlayer:${prompt.slice(0, 50)}`
      const refinedKey = `${basePrefix}::${pickedOpp.seatId}`
      if (!failedActionKeys?.has(refinedKey)) {
        return { ...action, actionKey: refinedKey, payload: { value: pickedOpp.seatId } }
      }
    }
  }

  // Zero self-sabotage on damage distribution
  if (decision.type === 'distribute' && Array.isArray(decision.options) && decision.options.length > 0) {
    const total = Math.max(0, Number(decision.total ?? 0))
    const minEach = Math.max(0, Number(decision.minEach ?? 0))
    if (minEach === 0 && total > 0) {
      const oppTargets = []
      for (const opt of decision.options) {
        const val = String(opt.value)
        if (val.startsWith('card:')) {
          const cid = val.slice(5)
          const owner = seats.find((s) => (s.battlefieldCards ?? []).some((c) => c.id === cid))
          if (owner && owner.id !== seat.id) {
            oppTargets.push(val)
          }
        } else if (val.startsWith('seat:')) {
          const sid = Number(val.slice(5))
          if (sid !== seat.id) oppTargets.push(val)
        }
      }
      if (oppTargets.length > 0) {
        const sink = rng.pick(oppTargets)
        const dist = { [sink]: total }
        const basePrefix = typeof action.actionKey === 'string' && action.actionKey.includes('::')
          ? action.actionKey.split('::')[0]
          : `decision:distribute:${prompt.slice(0, 50)}`
        const refinedKey = `${basePrefix}::${sink}=${total}`
        if (!failedActionKeys?.has(refinedKey)) {
          return { ...action, actionKey: refinedKey, payload: { distribution: dist } }
        }
      }
    }
  }

  void turnState
  return action
}

export function chooseActionEasy(seats, turnState, seatId, candidates, options = {}) {
  if (!Array.isArray(candidates) || candidates.length === 0) return null
  const effectiveSeatId = resolveEffectiveActingSeatId(seats, turnState, seatId)
  if (effectiveSeatId === null) return null
  const seat = seats.find((s) => s.id === effectiveSeatId)
  if (!seat) return candidates[0]
  const rng = options.rng ?? createRng(options.seed ?? 1)
  const temperature = options.temperature ?? EASY_DEFAULT_TEMPERATURE

  // Tier 1: Mandatory / pending-choice resolution (always cleanly satisfied, zero self-sabotage)
  const mandatory = candidates.filter((a) => MANDATORY_DECISION_KINDS.has(a.kind))
  if (mandatory.length > 0) {
    const picked = mandatory.length === 1
      ? mandatory[0]
      : rng.weightedPick(mandatory, (a) => a.weight ?? 1)
    return refineDecisionActionEasy(seats, turnState, seat, picked, rng, options.failedActionKeys ?? null)
  }

  // Tier 2: Land plays (softmax across playable lands)
  const landPlays = candidates.filter((a) => a.kind === 'play-land')
  if (landPlays.length > 0) {
    const scored = landPlays
      .map((a) => ({ action: a, score: scoreEasyLandPlayAction(a, seats, turnState, seat) }))
      .sort((a, b) => b.score - a.score)
    return softmaxPick(scored, rng, temperature)
  }

  // Tier 3: Combat declarations (forced attackers first, then simple 1v1 P/T + softmax)
  const attacks = candidates.filter((a) => a.kind === 'declare-attacker')
  if (attacks.length > 0) {
    const forcedAttacks = attacks.filter((a) => a.isForcedAttacker === true)
    if (forcedAttacks.length > 0) {
      const targetCardId = forcedAttacks[0].cardId
      const forCreature = targetCardId
        ? forcedAttacks.filter((a) => a.cardId === targetCardId)
        : forcedAttacks
      const scoredForced = forCreature
        .map((a) => ({ action: a, score: scoreEasyAttackAction(a, seats, seat) }))
        .sort((a, b) => b.score - a.score)
      return scoredForced[0].action
    }

    const scored = attacks
      .map((a) => ({ action: a, score: scoreEasyAttackAction(a, seats, seat) }))
      .filter((entry) => entry.score > 0)
      .sort((a, b) => b.score - a.score)
    if (scored.length > 0) return softmaxPick(scored, rng, temperature)
    return candidates.find((a) => a.kind === 'pass-priority') ?? candidates[0]
  }

  const blocks = candidates.filter((a) => a.kind === 'declare-blocker')
  if (blocks.length > 0) {
    const scored = blocks
      .map((a) => ({ action: a, score: scoreEasyBlockAction(a, seats, turnState, seat) }))
      .filter((entry) => entry.score > 0)
      .sort((a, b) => b.score - a.score)
    if (scored.length > 0) return softmaxPick(scored, rng, temperature)
    return candidates.find((a) => a.kind === 'pass-priority') ?? candidates[0]
  }

  // Tier 4: Proactive spells & abilities (taps out in precombatMain, softmax across positive plays)
  const proactive = candidates.filter((a) =>
    a.kind === 'cast-spell'
    || a.kind === 'activate-land-ability'
    || a.kind === 'activate-keyword-ability'
    || a.kind === 'cycle-card'
    || a.kind === 'roll-planar-die')

  if (proactive.length > 0) {
    const scored = proactive
      .map((a) => ({
        action: a,
        score: a.kind === 'cast-spell'
          ? scoreEasySpellCastAction(a, seats, turnState, seat)
          : (a.weight ?? 15),
      }))
      .filter((entry) => entry.score > 0)
      .sort((a, b) => b.score - a.score)
    if (scored.length > 0) {
      return softmaxPick(scored, rng, temperature)
    }
  }

  // Tier 5: Pass priority
  return candidates.find((a) => a.kind === 'pass-priority') ?? candidates[0]
}
