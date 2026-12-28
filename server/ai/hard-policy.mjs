// Bounded zero-cheat determinized beam-search & 1-ply stack/combat lookahead policy ('hard', #31).
// Operates strictly on a seat's redacted `table-state` + `turn-state`:
// 1. Fast-path bypasses (< 1 ms) for 0/1-candidate & trivial non-branching windows
// 2. Root state determinization via `determinizeStateForSeat` (zero hidden-info leakage)
// 3. Multi-action main-phase beam search (depth 2..3, width 3..4) discovering turn synergies
// 4. 1-ply stack-drain & combat-damage counterfactual lookahead (sac-in-response, protection, tricks)
// 5. Strict wall-clock `timeBudgetMs` enforcement (default 160 ms)

import { performance } from 'node:perf_hooks'
import { getCardLandRulesDefinitions } from '../card-rules.mjs'
import { createRng } from './rng.mjs'
import { getCandidateActions } from './candidate-actions.mjs'
import { MANDATORY_DECISION_KINDS } from './heuristics-policy.mjs'
import {
  hasKeyword, isCreature, isMainPhase, isSummoningSick, isUntapped, resolveEffectiveActingSeatId,
} from './ai-card-helpers.mjs'
import { analyzeCardSemantics } from './card-semantics.mjs'
import { planAttackPackage } from './combat-solver.mjs'
import { getOpponentTargetedCardIdsOnStack } from './spell-casting-planner.mjs'
import { chooseActionMedium, rankMediumCandidates } from './medium-policy.mjs'
import { determinizeStateForSeat } from './determinizer.mjs'
import {
  applySimulatedAction, cloneSimulationState, projectSimulationViewForSeat, rolloutUntilStable,
} from './simulator.mjs'
import { evaluateBoardStateV2 } from './board-evaluator.mjs'

export const HARD_DEFAULT_TIME_BUDGET_MS = 160

const TRIVIAL_MANDATORY_KINDS = new Set([
  'mulligan', 'keep-hand', 'advance-combat-step',
  'resolve-combat-damage', 'order-combat-blockers', 'unassign-blocker',
])

const COLOR_TO_BASIC_LAND = [
  ['W', 'Plains', 'white'],
  ['U', 'Island', 'blue'],
  ['B', 'Swamp', 'black'],
  ['R', 'Mountain', 'red'],
  ['G', 'Forest', 'green'],
]

const SORCERY_SPEED_WASTE_REASONS = new Set([
  'hold-instant-removal-for-reactive-window',
  'hold-flexible-burn-for-creatures-or-low-life',
  'hold-instant-draw-with-reactive-mana',
  'reserve-mana-for-instant-interaction',
  'hold-tap-engine-for-opponent-endstep',
])

function seedOwnVisibleBasicsAtLibraryBottom(simSeat) {
  const deck = simSeat?.mainDeck
  if (!Array.isArray(deck) || deck.length < 8) return
  const visibleColors = new Set()
  const inspect = (card) => {
    if (!card || card.isSimulatedUnknown) return
    for (const c of card.color_identity ?? card.colors ?? []) visibleColors.add(String(c).toUpperCase())
    for (const m of String(card.mana_cost ?? '').matchAll(/\{([WUBRG])\}/gi)) visibleColors.add(m[1].toUpperCase())
  }
  inspect(simSeat.commanderCard)
  inspect(simSeat.partnerCommanderCard)
  for (const c of simSeat.handCards ?? []) inspect(c)
  for (const c of simSeat.battlefieldCards ?? []) inspect(c)

  const matchingBasics = COLOR_TO_BASIC_LAND.filter(([sym]) => visibleColors.size === 0 || visibleColors.has(sym))
  const pool = matchingBasics.length > 0 ? matchingBasics : COLOR_TO_BASIC_LAND
  const maxSeeds = Math.min(4, deck.length - 5)
  for (let i = 0; i < maxSeeds; i += 1) {
    if (!deck[i]?.isSimulatedUnknown) continue
    const [sym, landName, manaColor] = pool[i % pool.length]
    const card = {
      id: `sim-basic-s${simSeat.id}-${i}`,
      ownerSeatId: simSeat.id,
      name: landName,
      type_line: `Basic Land — ${landName}`,
      oracle_text: `({T}: Add {${sym}}.)`,
      mana_cost: '',
      cmc: 0,
      colors: [],
      color_identity: [sym],
      keywords: [],
      basicLandManaColor: manaColor,
      isSimulatedBasicSeed: true,
    }
    const defs = getCardLandRulesDefinitions(card)
    if (Array.isArray(defs) && defs.some(Boolean)) {
      card.landRulesDefinitions = defs
      card.landRulesDefinition = defs[0] ?? null
    }
    deck[i] = card
  }
}

function clamp(val, lo, hi) {
  return val < lo ? lo : val > hi ? hi : val
}

function computePriorBonus(mediumScore) {
  return clamp(Number(mediumScore) || 0, -25, 45) * 0.065
}

function isSeatMainPhaseEmptyStack(simSeats, simTurnState, effectiveSeatId) {
  return Boolean(
    !simTurnState?.gameOver
    && simTurnState?.activeSeatId === effectiveSeatId
    && simTurnState?.prioritySeatId === effectiveSeatId
    && isMainPhase(simTurnState?.step)
    && (simTurnState?.stack?.length ?? 0) === 0
    && !simTurnState?.pendingKeywordChoice
    && !simTurnState?.pendingProcedure
    && !simTurnState?.pendingWardPayment
    && !Number.isSafeInteger(simTurnState?.pendingInspectionSeatId),
  )
}

function hasRemainingFollowUpPotential(simSeats, simTurnState, effectiveSeatId) {
  const seat = simSeats.find((s) => s?.id === effectiveSeatId)
  if (!seat) return false
  const allowedLands = 1 + Number(simTurnState?.additionalLandPlaysThisTurn ?? 0)
  const usedLands = Number(simTurnState?.landPlaysThisTurn ?? 0)
  if (usedLands < allowedLands && (seat.handCards ?? []).some((c) => c && !c.isSimulatedUnknown && /\bLand\b/i.test(c.type_line ?? ''))) {
    return true
  }
  const floating = Object.values(seat.manaCounters ?? {}).reduce((s, v) => s + Math.max(0, Number(v) || 0), 0)
  if (floating > 0) return true
  const hasUntappedPermanent = (seat.battlefieldCards ?? []).some((c) => !c.isFlipped && isUntapped(c))
  if (hasUntappedPermanent) return true
  return (seat.handCards ?? []).some((c) => c && !c.isSimulatedUnknown && Number(c.cmc ?? 1) === 0 && !/\bLand\b/i.test(c.type_line ?? ''))
}

function countBeneficialRolloutSignals(events, action, effectiveSeatId) {
  let bonus = 0
  if (action?.kind === 'activate-land-ability' && /\bscry\b|\bsurveil\b/i.test(action.label ?? '')) {
    bonus += 1.05
  }
  for (const ev of events ?? []) {
    if (!ev || ev.seatId !== effectiveSeatId) continue
    if (ev.type === 'scry' || ev.type === 'surveil' || ev.type === 'player-scried' || ev.type === 'player-surveilled') {
      bonus += 0.9
    }
  }
  return Math.min(1.6, bonus)
}

function computeProjectedCombatScore(simSeats, simTurnState, effectiveSeatId) {
  try {
    const mySeat = simSeats.find((s) => s?.id === effectiveSeatId)
    if (!mySeat) return 0
    const hasPotentialAttacker = (mySeat.battlefieldCards ?? []).some(
      (c) => isCreature(c) && isUntapped(c) && !hasKeyword(c, 'Defender') && !isSummoningSick(c, simTurnState),
    )
    if (!hasPotentialAttacker) return 0
    const pkg = planAttackPackage(simSeats, simTurnState, effectiveSeatId)
    if (!pkg || pkg.attacks.length === 0) return 0
    const killBonus = (pkg.killsOpponentIds?.length ?? 0) * 180
    return clamp((pkg.expectedScore ?? 0) * 0.24, 0, 38) + killBonus
  } catch {
    return 0
  }
}

function actionReferencesCardIds(action, targetIds) {
  if (!action || !targetIds || targetIds.size === 0) return false
  if (targetIds.has(action.cardId)) return true
  const p = action.payload
  if (!p || typeof p !== 'object') return false
  if (targetIds.has(p.cardId) || targetIds.has(p.targetCardId) || targetIds.has(p.sacrificeCreatureCardId)) {
    return true
  }
  for (const id of p.additionalPermanentCostCardIds ?? []) if (targetIds.has(id)) return true
  for (const id of p.targetCardIds ?? []) if (targetIds.has(id)) return true
  for (const pay of p.costPayments ?? p.costs?.payments ?? []) {
    for (const id of pay?.cardIds ?? []) if (targetIds.has(id)) return true
  }
  return false
}

function selectRootBeamCandidates(mediumRanked, turnState, effectiveSeatId, maxK = 7) {
  if (mediumRanked.length <= maxK) return mediumRanked
  const selected = []
  const seen = new Set()
  const addEntry = (entry) => {
    if (!entry || seen.has(entry)) return
    seen.add(entry)
    selected.push(entry)
  }

  // Always include pass-priority so Hard explicitly compares acting vs holding mana / passing
  const passEntry = mediumRanked.find((e) => e.action.kind === 'pass-priority')
  if (passEntry) addEntry(passEntry)

  // Include top land plays (up to 2 so untapped vs tapland sequencing is tested by depth-2!)
  let landsAdded = 0
  for (const e of mediumRanked) {
    if (e.action.kind === 'play-land' && landsAdded < 2) {
      addEntry(e)
      landsAdded += 1
    }
  }

  // Include any legal board-wipe candidate so simulator can discover indestructible / death-trigger asymmetry
  for (const e of mediumRanked) {
    if (e.action.kind === 'cast-spell' && (e.action.semantics?.isBoardWipe || /\b(?:destroy|exile) all\b/i.test(e.action.label ?? ''))) {
      addEntry(e)
      break
    }
  }

  // On stack or combat windows, always include responses rescuing doomed / combat creatures
  const doomedIds = getOpponentTargetedCardIdsOnStack(turnState, effectiveSeatId)
  if (turnState?.step === 'declareBlockers') {
    for (const b of turnState.blockers ?? []) if (typeof b?.cardId === 'string') doomedIds.add(b.cardId)
    for (const a of turnState.attackers ?? []) if (typeof a?.cardId === 'string') doomedIds.add(a.cardId)
  }
  if (doomedIds.size > 0) {
    for (const e of mediumRanked) {
      if (selected.length >= maxK) break
      if (actionReferencesCardIds(e.action, doomedIds) || e.action.semantics?.isCounterspell || e.action.semantics?.isProtection) {
        addEntry(e)
      }
    }
  }

  for (const e of mediumRanked) {
    if (selected.length >= maxK) break
    addEntry(e)
  }
  return selected
}

function makeMediumSubDecisionFn(rng) {
  return (projSeats, projTurnState, chooserSeatId, subCandidates) =>
    chooseActionMedium(projSeats, projTurnState, chooserSeatId, subCandidates, {
      rng,
      expandCandidates: false,
      allowMultiBlock: true,
    })
}

function executeAndDrainStep(
  baseSeats,
  baseTurnState,
  actingSeatId,
  action,
  { rng, decideSubAction, strictDeadlineMs = null, maxDrainSteps = 18 },
) {
  const cloned = cloneSimulationState(baseSeats, baseTurnState)
  const stepRes = applySimulatedAction(cloned.seats, cloned.turnState, actingSeatId, action, { rng })
  if (!stepRes.ok) return { ok: false, error: stepRes.error }

  const events = [...stepRes.events]
  const needsDrain = (cloned.turnState.stack?.length ?? 0) > 0
    || stepRes.waitingForChoice === true
    || Boolean(cloned.turnState.pendingKeywordChoice || cloned.turnState.pendingProcedure || cloned.turnState.pendingWardPayment)
    || Number.isSafeInteger(cloned.turnState.pendingInspectionSeatId)

  if (needsDrain && !cloned.turnState.gameOver) {
    if (strictDeadlineMs !== null && performance.now() >= strictDeadlineMs) {
      return { ok: false, error: 'Search deadline expired before stack drain.' }
    }
    const roll = rolloutUntilStable(cloned.seats, cloned.turnState, actingSeatId, {
      drainStack: true,
      maxSteps: maxDrainSteps,
      decideSubAction,
      ...(strictDeadlineMs !== null ? { deadlineMs: strictDeadlineMs } : {}),
      rng,
    })
    events.push(...roll.events)
    if (!roll.ok || roll.reason === 'deadline') {
      return { ok: false, error: roll.error ?? 'Search deadline expired mid-stack.' }
    }
  }

  return { ok: true, seats: cloned.seats, turnState: cloned.turnState, events }
}

function rolloutThroughCombatDamage(simSeats, simTurnState, perspectiveSeatId, { rng, decideSubAction, deadlineMs }) {
  let steps = 0
  const events = []
  while (steps < 14 && !simTurnState.gameOver && performance.now() < deadlineMs) {
    const step = simTurnState.step
    if (
      (step === 'endOfCombat' || step === 'postcombatMain' || step === 'endStep')
      && (simTurnState.stack?.length ?? 0) === 0
      && !simTurnState.pendingKeywordChoice
    ) {
      break
    }
    const roll = rolloutUntilStable(simSeats, simTurnState, perspectiveSeatId, {
      stopAtPhaseChange: true,
      advancePastCurrentWindow: true,
      maxSteps: 6,
      decideSubAction,
      deadlineMs,
      rng,
    })
    events.push(...roll.events)
    steps += Math.max(1, roll.steps)
    if (!roll.ok) break
  }
  return events
}

export function rankHardCandidates(seats, turnState, seatId, rawCandidates = null, options = {}) {
  const startMs = performance.now()
  const rawBudget = Number(options.timeBudgetMs ?? HARD_DEFAULT_TIME_BUDGET_MS)
  const timeBudgetMs = Number.isFinite(rawBudget) && rawBudget > 0 ? rawBudget : HARD_DEFAULT_TIME_BUDGET_MS
  const effectiveDeadlineMs = startMs + (timeBudgetMs > 20 ? timeBudgetMs - 10 : timeBudgetMs)

  const effectiveSeatId = resolveEffectiveActingSeatId(seats, turnState, seatId)
  if (effectiveSeatId === null) return []
  const seat = (seats ?? []).find((s) => s?.id === effectiveSeatId)
  if (!seat) return []

  const rng = options.rng ?? createRng(options.seed ?? 1)
  const candidates = Array.isArray(rawCandidates)
    ? rawCandidates
    : getCandidateActions(seats, turnState, seatId, {
        ...options,
        rng,
        expandCandidates: options.expandCandidates ?? true,
        allowMultiBlock: options.allowMultiBlock ?? true,
      })
  if (candidates.length === 0) return []

  // Fast-path 1: single non-mandatory candidate (e.g. sole pass-priority)
  if (candidates.length === 1 && !MANDATORY_DECISION_KINDS.has(candidates[0].kind)) {
    return [{ action: candidates[0], score: 0, mediumScore: 0, reason: 'sole-candidate-fastpath' }]
  }

  const mediumRanked = rankMediumCandidates(seats, turnState, seatId, candidates, { ...options, rng })
  if (mediumRanked.length === 0) return []
  if (mediumRanked.length === 1 || (timeBudgetMs <= 15 && performance.now() >= effectiveDeadlineMs)) {
    return mediumRanked
  }

  // Fast-path 2: pregame mulligans & trivial non-branching combat/procedure steps
  const topKind = mediumRanked[0].action.kind
  if (turnState?.mulliganWindowOpen === true || TRIVIAL_MANDATORY_KINDS.has(topKind)) {
    return mediumRanked
  }

  // Fast-path 3: combat declaration steps (`combat-solver.mjs` branch-and-bound handles packages;
  // only simulate if an undeclared attacker has a high-value attack trigger that static math skipped)
  if (candidates.some((a) => a.kind === 'declare-blocker')) {
    return mediumRanked
  }
  if (candidates.some((a) => a.kind === 'declare-attacker')) {
    if (topKind !== 'pass-priority') return mediumRanked
    const hasSkippedAttackTrigger = candidates.some((c) => {
      if (c.kind !== 'declare-attacker' || c.isForcedAttacker) return false
      const perm = (seat.battlefieldCards ?? []).find((bf) => bf.id === c.cardId)
      return Boolean(perm && /\bwhenever .* attacks\b/i.test(perm.oracle_text ?? ''))
    })
    if (!hasSkippedAttackTrigger) return mediumRanked
  }

  const stack = Array.isArray(turnState?.stack) ? turnState.stack : []
  const isMyMainEmpty = turnState?.activeSeatId === effectiveSeatId
    && isMainPhase(turnState?.step)
    && stack.length === 0
  const isPostDeclCombatWindow = stack.length === 0
    && (turnState?.step === 'declareAttackers' || turnState?.step === 'declareBlockers')
    && !candidates.some((c) => c.kind === 'declare-attacker' || c.kind === 'declare-blocker')
    && (turnState?.attackers?.length ?? 0) > 0

  // Fast-path 4: our own spell/trigger is alone on stack and Medium wants to let it resolve
  if (stack.length > 0) {
    const hasOppStackObj = stack.some((o) => o && o.controllerSeatId !== effectiveSeatId)
    if (!hasOppStackObj && topKind === 'pass-priority' && mediumRanked.every((e) => e.action.kind === 'pass-priority' || e.score <= 10)) {
      return mediumRanked
    }
  } else if (!isMyMainEmpty && !isPostDeclCombatWindow && !MANDATORY_DECISION_KINDS.has(topKind)) {
    // Empty-stack non-main / non-combat window (e.g. upkeep, endOfCombat, or holding interaction with no worthwhile play)
    const bestNonPass = mediumRanked.find((e) => e.action.kind !== 'pass-priority')
    if (!bestNonPass || bestNonPass.score <= -10) {
      return mediumRanked
    }
  } else if (isMyMainEmpty) {
    // Empty main phase where only negative-EV combat/protection tricks + pass-priority exist
    const hasViableMainPlay = mediumRanked.some((e) =>
      e.action.kind !== 'pass-priority'
      && (e.score > -24 || e.action.semantics?.isBoardWipe))
    if (!hasViableMainPlay) return mediumRanked
  }

  // Build strict zero-cheat determinized state from ONLY the redacted inputs
  const detSeed = rng.int(1, 2_000_000_000)
  const simRng = createRng(detSeed ^ 0x9e3779b9)
  const detRoot = determinizeStateForSeat(seats, turnState, seatId, { seed: detSeed })
  const myDetSeat = detRoot.seats.find((s) => s?.id === effectiveSeatId)
  if (myDetSeat) seedOwnVisibleBasicsAtLibraryBottom(myDetSeat)
  const decideSubAction = makeMediumSubDecisionFn(simRng)

  const searchOriginMs = timeBudgetMs > 15 ? performance.now() : startMs
  const searchDeadlineMs = searchOriginMs + (timeBudgetMs > 20 ? timeBudgetMs - 12 : timeBudgetMs)
  const strictDeadlineMs = timeBudgetMs <= 15 ? searchDeadlineMs : null

  const rootBoardScore = evaluateBoardStateV2(detRoot.seats, detRoot.turnState, effectiveSeatId)
  const isPreMain = isMyMainEmpty && turnState?.step === 'precombatMain'
  const rootCombatEV = isPreMain ? computeProjectedCombatScore(detRoot.seats, detRoot.turnState, effectiveSeatId) : 0
  const hasPrecombatAttackers = isPreMain && rootCombatEV > 0.5

  const maxRootK = isMyMainEmpty ? (options.maxRootCandidates ?? 7) : 6
  const beamCandidates = selectRootBeamCandidates(mediumRanked, turnState, effectiveSeatId, maxRootK)

  // Regime A: Stack Response OR Post-Declaration Combat Priority OR Multi-Option Mandatory Choice (1-Ply Counterfactual)
  if (!isMyMainEmpty) {
    const evaluated = []
    for (const entry of beamCandidates) {
      if (strictDeadlineMs !== null && performance.now() >= strictDeadlineMs) break
      if (evaluated.length >= 3 && performance.now() >= searchDeadlineMs) break
      const cloned = cloneSimulationState(detRoot.seats, detRoot.turnState)
      let events = []

      if (entry.action.kind === 'pass-priority' && stack.length > 0) {
        const roll = rolloutUntilStable(cloned.seats, cloned.turnState, effectiveSeatId, {
          drainStack: true,
          maxSteps: 20,
          decideSubAction,
          ...(strictDeadlineMs !== null ? { deadlineMs: strictDeadlineMs } : {}),
          rng: simRng,
        })
        if (!roll.ok || roll.reason === 'deadline') continue
        events = roll.events
      } else {
        const stepped = executeAndDrainStep(detRoot.seats, detRoot.turnState, effectiveSeatId, entry.action, {
          rng: simRng,
          decideSubAction,
          strictDeadlineMs,
          maxDrainSteps: 20,
        })
        if (!stepped.ok) continue
        cloned.seats = stepped.seats
        cloned.turnState = stepped.turnState
        events = stepped.events
      }

      if (isPostDeclCombatWindow && !cloned.turnState.gameOver && performance.now() < searchDeadlineMs + 30) {
        const combatEvents = rolloutThroughCombatDamage(cloned.seats, cloned.turnState, effectiveSeatId, {
          rng: simRng,
          decideSubAction,
          deadlineMs: strictDeadlineMs ?? (performance.now() + 50),
        })
        events.push(...combatEvents)
      }

      const postScore = evaluateBoardStateV2(cloned.seats, cloned.turnState, effectiveSeatId)
      const simDelta = postScore - rootBoardScore + countBeneficialRolloutSignals(events, entry.action, effectiveSeatId)
      const totalScore = Number((simDelta + computePriorBonus(entry.score)).toFixed(3))
      evaluated.push({ action: entry.action, score: totalScore, simDelta, mediumScore: entry.score, reason: `hard-1ply:${entry.reason}` })
    }

    if (evaluated.length === 0) return mediumRanked
    evaluated.sort((a, b) => b.score - a.score || b.mediumScore - a.mediumScore)
    return evaluated
  }

  // Regime B: Main-Phase Multi-Action Beam Search (Depth 1..3, Width 3)
  const scoreMainLeaf = (leafSeats, leafTurnState, rootEntry, events, depthBonus = 0) => {
    const boardDelta = evaluateBoardStateV2(leafSeats, leafTurnState, effectiveSeatId) - rootBoardScore
    let combatDelta = 0
    let precombatHoldPenalty = 0
    if (isPreMain && !leafTurnState.gameOver) {
      const leafCombat = computeProjectedCombatScore(leafSeats, leafTurnState, effectiveSeatId)
      combatDelta = leafCombat - rootCombatEV
      if (
        hasPrecombatAttackers
        && rootEntry.action.kind !== 'play-land'
        && rootEntry.action.kind !== 'pass-priority'
        && combatDelta <= 0.25
        && rootEntry.reason === 'hold-for-postcombat-main'
      ) {
        precombatHoldPenalty = -3.4
      }
    }
    let timingPenalty = 0
    if (SORCERY_SPEED_WASTE_REASONS.has(rootEntry.reason) && combatDelta <= 2.5) {
      timingPenalty = -2.2
    }
    const eventBonus = countBeneficialRolloutSignals(events, rootEntry.action, effectiveSeatId)
    return boardDelta + combatDelta + precombatHoldPenalty + timingPenalty + eventBonus + depthBonus + computePriorBonus(rootEntry.score)
  }

  const resultsByIdx = new Map()
  const depth1Frontier = []

  for (let idx = 0; idx < beamCandidates.length; idx += 1) {
    if (strictDeadlineMs !== null && performance.now() >= strictDeadlineMs) break
    const entry = beamCandidates[idx]
    if (entry.action.kind === 'pass-priority') {
      const passScore = Number(computePriorBonus(entry.score).toFixed(3))
      resultsByIdx.set(idx, { action: entry.action, score: passScore, mediumScore: entry.score, depth: 1, reason: 'hard-beam:pass-priority' })
      continue
    }

    const stepped = executeAndDrainStep(detRoot.seats, detRoot.turnState, effectiveSeatId, entry.action, {
      rng: simRng,
      decideSubAction,
      strictDeadlineMs,
      maxDrainSteps: 20,
    })
    if (!stepped.ok) continue

    const leafScore = Number(scoreMainLeaf(stepped.seats, stepped.turnState, entry, stepped.events, 0).toFixed(3))
    resultsByIdx.set(idx, { action: entry.action, score: leafScore, mediumScore: entry.score, depth: 1, reason: `hard-beam-d1:${entry.reason}` })

    if (
      isSeatMainPhaseEmptyStack(stepped.seats, stepped.turnState, effectiveSeatId)
      && hasRemainingFollowUpPotential(stepped.seats, stepped.turnState, effectiveSeatId)
    ) {
      depth1Frontier.push({
        rootIdx: idx,
        rootEntry: entry,
        seats: stepped.seats,
        turnState: stepped.turnState,
        events: stepped.events,
        score: leafScore,
      })
    }
  }

  if (resultsByIdx.size === 0) return mediumRanked

  // Depth 2 & Depth 3 expansion along top beam nodes (always keeping top land drop in frontier!)
  const beamWidthD2 = options.beamWidth ?? 3
  depth1Frontier.sort((a, b) => b.score - a.score)
  let frontier = depth1Frontier.slice(0, beamWidthD2)
  const bestLandNode = depth1Frontier.find((n) => n.rootEntry.action.kind === 'play-land')
  if (bestLandNode && !frontier.includes(bestLandNode)) {
    frontier = [...frontier.slice(0, Math.max(1, beamWidthD2 - 1)), bestLandNode]
  }

  for (let depth = 2; depth <= 3 && frontier.length > 0; depth += 1) {
    if (depth === 3 && performance.now() >= searchDeadlineMs - 20) break
    if (strictDeadlineMs !== null && performance.now() >= strictDeadlineMs) break
    const nextFrontier = []
    const branchCap = 2

    for (let fIdx = 0; fIdx < frontier.length; fIdx += 1) {
      if ((strictDeadlineMs !== null || depth === 3 || fIdx >= 2) && performance.now() >= searchDeadlineMs) break
      const node = frontier[fIdx]
      const projected = projectSimulationViewForSeat(node.seats, node.turnState, effectiveSeatId)
      const followRanked = rankMediumCandidates(projected.seats, projected.turnState, effectiveSeatId, null, {
        rng: simRng,
        expandCandidates: false,
        allowMultiBlock: false,
      })
      const followUps = followRanked
        .filter((f) => f.action.kind !== 'pass-priority' && (f.score > (depth === 2 ? -18 : 0) || analyzeCardSemantics({ oracle_text: f.action.label }).isBoardWipe))
        .slice(0, branchCap)

      for (let uIdx = 0; uIdx < followUps.length; uIdx += 1) {
        if ((strictDeadlineMs !== null || depth === 3 || uIdx >= 1) && performance.now() >= searchDeadlineMs) break
        const follow = followUps[uIdx]
        const stepped = executeAndDrainStep(node.seats, node.turnState, effectiveSeatId, follow.action, {
          rng: simRng,
          decideSubAction,
          strictDeadlineMs,
          maxDrainSteps: 16,
        })
        if (!stepped.ok) continue

        const combinedEvents = [...node.events, ...stepped.events]
        const chainScore = Number(scoreMainLeaf(
          stepped.seats,
          stepped.turnState,
          node.rootEntry,
          combinedEvents,
          (depth - 1) * 0.12,
        ).toFixed(3))

        const prevBest = resultsByIdx.get(node.rootIdx)
        if (!prevBest || chainScore > prevBest.score) {
          resultsByIdx.set(node.rootIdx, {
            action: node.rootEntry.action,
            score: chainScore,
            mediumScore: node.rootEntry.score,
            depth,
            reason: `hard-beam-d${depth}:${node.rootEntry.reason}->${follow.reason}`,
          })
        }

        if (
          depth === 2
          && isSeatMainPhaseEmptyStack(stepped.seats, stepped.turnState, effectiveSeatId)
          && hasRemainingFollowUpPotential(stepped.seats, stepped.turnState, effectiveSeatId)
        ) {
          nextFrontier.push({
            rootIdx: node.rootIdx,
            rootEntry: node.rootEntry,
            seats: stepped.seats,
            turnState: stepped.turnState,
            events: combinedEvents,
            score: chainScore,
          })
        }
      }
    }

    frontier = nextFrontier.sort((a, b) => b.score - a.score).slice(0, 2)
  }

  return [...resultsByIdx.values()].sort((a, b) => b.score - a.score || b.mediumScore - a.mediumScore)
}

export function chooseActionHard(seats, turnState, seatId, candidates = null, options = {}) {
  return rankHardCandidates(seats, turnState, seatId, candidates, options)[0]?.action ?? null
}
