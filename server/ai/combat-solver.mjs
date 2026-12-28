// Combinatorial combat solver: joint go-wide / alpha-strike attack package planning,
// multiplayer crack-back integration, blocker damage ordering, and re-exported
// multi-blocker assignment solver (#28).

import {
  hasKeyword,
  isCreature,
  isSummoningSick,
  isUntapped,
} from './ai-card-helpers.mjs'
import {
  buildCombatantProfile,
  canCreatureBlockAttacker,
  estimateCrackBackRisk,
  getCardColors,
  getExistingCommanderDamage,
  getPoisonCounters,
  isCardForcedToAttack,
  isCommanderCard,
  isFragileDorkOrEngine,
  simulateMultiBlockExchange,
} from './combat-exchange-math.mjs'
import {
  planBlockAssignments,
  selectNextBlockAction,
  solveOptimalBlocksCore,
} from './combat-block-solver.mjs'

export {
  canCreatureBlockAttacker,
  estimateCrackBackRisk,
  getCardColors,
  getExistingCommanderDamage,
  getPoisonCounters,
  isCommanderCard,
  planBlockAssignments,
  selectNextBlockAction,
  simulateMultiBlockExchange,
}

function getOpponentThreatBonus(opponentThreatScores, oppId) {
  if (!opponentThreatScores) return 0
  if (opponentThreatScores instanceof Map) return Number(opponentThreatScores.get(oppId) ?? 0)
  if (typeof opponentThreatScores === 'object') return Number(opponentThreatScores[oppId] ?? 0)
  return 0
}

function buildOpponentDefenseEnv(opp, activeSeat, attackerPool, turnState) {
  const candidateBlockers = (opp.battlefieldCards ?? []).filter((c) => isCreature(c) && isUntapped(c))
  const blockerProfiles = candidateBlockers.map((c, idx) => buildCombatantProfile(c, idx, opp, activeSeat))
  const threatByBlockerId = new Map(
    blockerProfiles.map((bp) => [bp.id, bp.isExpendableToken ? bp.threat * 0.45 : bp.threat]),
  )
  const menaceIds = new Set(turnState?.menaceAttackerIds ?? [])
  const eligByAttackerId = new Map()
  const cmdrDmgByAttackerId = new Map()

  for (const p of attackerPool) {
    cmdrDmgByAttackerId.set(p.id, p.isCommander ? getExistingCommanderDamage(opp, p.card, activeSeat) : 0)
    const eligible = []
    for (let bIdx = 0; bIdx < blockerProfiles.length; bIdx += 1) {
      if (canCreatureBlockAttacker(p.card, blockerProfiles[bIdx].card, {
        defendingSeat: opp, attackingSeat: activeSeat, turnState,
      })) {
        eligible.push(bIdx)
      }
    }
    eligible.sort((a, b) => {
      const pa = blockerProfiles[a], pb = blockerProfiles[b]
      const effA = ((pa.dt ? 8 : pa.strikePow * 1.6) + (pa.fs ? 2 : 0)) / Math.max(1, pa.lossCost)
      const effB = ((pb.dt ? 8 : pb.strikePow * 1.6) + (pb.fs ? 2 : 0)) / Math.max(1, pb.lossCost)
      return effB - effA
    })
    eligByAttackerId.set(p.id, eligible)
  }

  return {
    opp,
    activeSeat,
    blockerProfiles,
    threatByBlockerId,
    menaceIds,
    eligByAttackerId,
    cmdrDmgByAttackerId,
    subsetCache: new Map(),
    defContext: {
      defendingSeat: opp,
      attackingSeat: activeSeat,
      myLife: opp.lifeTotal ?? 40,
      myPoison: getPoisonCounters(opp),
      planeswalkerLoyaltyById: new Map(),
      preLockedBlockerIndices: [],
    },
  }
}

function evaluateAttackSubsetAgainstOpponent(attackerProfiles, env) {
  if (attackerProfiles.length === 0) {
    return {
      killsOpponent: false, damageDealt: 0, poisonDealt: 0, attackerLifeGained: 0,
      killedBlockerValue: 0, deadAttackerCost: 0, deadAttackerIds: [], score: 0,
    }
  }
  const cacheKey = attackerProfiles.map((p) => p.id).sort().join(',')
  const cached = env.subsetCache.get(cacheKey)
  if (cached) return cached

  const emptySet = new Set()
  const incomingInfos = attackerProfiles.map((p) => {
    p.existingCmdrDmg = env.cmdrDmgByAttackerId.get(p.id) ?? 0
    return {
      attackerId: p.id,
      prof: p,
      isMenace: p.menace || env.menaceIds.has(p.id),
      provokedBlockerSet: emptySet,
      eligibleBlockerIndices: env.eligByAttackerId.get(p.id) ?? [],
      lockedIndices: [],
      targetPlaneswalkerId: null,
    }
  })
  incomingInfos.sort((a, b) => (b.prof.strikePow * 1.8 + b.prof.threat) - (a.prof.strikePow * 1.8 + a.prof.threat))

  const defPlan = solveOptimalBlocksCore(incomingInfos, env.blockerProfiles, env.defContext, {
    maxNodes: 150,
    beamWidth: 8,
  })
  let killedBlockerValue = 0
  for (const bId of defPlan.deadBlockerIds) killedBlockerValue += env.threatByBlockerId.get(bId) ?? 0

  const deadSet = new Set(defPlan.deadAttackerIds)
  let deadAttackerCost = 0
  for (const p of attackerProfiles) {
    if (deadSet.has(p.id)) deadAttackerCost += p.lossCost + (p.isFragileEngine ? 8 : 0)
  }
  const killsOpponent = defPlan.isLethalTaken
  const oppLife = env.opp.lifeTotal ?? 40
  const remOppLife = oppLife - defPlan.expectedLifeLoss
  let score = 0
  if (killsOpponent) {
    score += 10000 + defPlan.expectedLifeLoss * 10 - deadAttackerCost * 0.25
  } else {
    const pressureMult = oppLife <= 15 ? 3.2 : oppLife <= 25 ? 2.2 : 1.65
    score += defPlan.expectedLifeLoss * pressureMult + defPlan.expectedPoisonDealt * 4.0
    score += killedBlockerValue * 2.75 - deadAttackerCost * 1.08
    score += defPlan.expectedAttackerLifeGained * 0.9 - defPlan.expectedDefenderLifeGained * 0.6
    if (remOppLife <= 5 && defPlan.expectedLifeLoss > 0) score += 28
    for (const p of attackerProfiles) {
      if (p.vigilance && !deadSet.has(p.id)) score += 2.0
      else if (!p.isForced) score -= 0.6
    }
  }
  const out = {
    killsOpponent,
    damageDealt: defPlan.expectedLifeLoss,
    poisonDealt: defPlan.expectedPoisonDealt,
    attackerLifeGained: defPlan.expectedAttackerLifeGained,
    killedBlockerValue,
    deadAttackerCost,
    deadAttackerIds: defPlan.deadAttackerIds,
    deadBlockerIds: defPlan.deadBlockerIds,
    score,
  }
  env.subsetCache.set(cacheKey, out)
  return out
}

export function planAttackPackage(seats, turnState, activeSeatId, options = {}) {
  const activeSeat = seats.find((s) => s.id === activeSeatId)
  const opponents = seats.filter((s) => s.occupied !== false && !s.isEliminated && s.id !== activeSeatId)
  if (!activeSeat || opponents.length === 0) {
    return { attacks: [], killsOpponentIds: [], crackBackRisk: null, expectedScore: 0 }
  }
  const failedKeys = options.failedActionKeys ?? new Set()
  const alreadyDeclaredMap = new Map()
  for (const a of turnState?.attackers ?? []) {
    if (a?.cardId && Number.isSafeInteger(a.defenderSeatId)) alreadyDeclaredMap.set(a.cardId, a.defenderSeatId)
  }
  const attackerPool = []
  for (let idx = 0; idx < (activeSeat.battlefieldCards ?? []).length; idx += 1) {
    const card = activeSeat.battlefieldCards[idx]
    if (!isCreature(card)) continue
    const isAlreadyAttacking = alreadyDeclaredMap.has(card.id)
    if (!isAlreadyAttacking) {
      if (!isUntapped(card) || hasKeyword(card, 'Defender') || isSummoningSick(card, turnState)) continue
      if (failedKeys.has(`attack:${card.id}`)) continue
    }
    const prof = buildCombatantProfile(card, idx, activeSeat, null)
    prof.isForced = isAlreadyAttacking || isCardForcedToAttack(card, turnState, failedKeys)
    if (!isAlreadyAttacking && prof.pow <= 0 && prof.toxic <= 0 && !prof.isForced) continue
    const goaders = Array.isArray(card.goadedBySeatIds) ? card.goadedBySeatIds : []
    const nonGoaders = goaders.length > 0
      ? opponents.filter((opp) => !goaders.includes(opp.id) && !failedKeys.has(`attack:${card.id}:${opp.id}`))
      : []
    const baseDefenders = nonGoaders.length > 0 ? nonGoaders : opponents
    const legalDefenders = isAlreadyAttacking
      ? opponents.filter((o) => o.id === alreadyDeclaredMap.get(card.id))
      : baseDefenders.filter((opp) => !failedKeys.has(`attack:${card.id}:${opp.id}`))
    if (legalDefenders.length === 0) continue
    prof.legalDefenderIds = new Set(legalDefenders.map((o) => o.id))
    prof.isAlreadyAttacking = isAlreadyAttacking
    prof.lockedDefenderId = alreadyDeclaredMap.get(card.id) ?? null
    prof.isFragileEngine = isFragileDorkOrEngine(prof)
    attackerPool.push(prof)
  }
  if (attackerPool.length === 0) {
    return {
      attacks: [],
      killsOpponentIds: [],
      crackBackRisk: estimateCrackBackRisk(seats, turnState, activeSeatId, []),
      expectedScore: 0,
    }
  }
  const envByOppId = new Map(
    opponents.map((opp) => [opp.id, buildOpponentDefenseEnv(opp, activeSeat, attackerPool, turnState)]),
  )
  const zeroAttackCrackBack = estimateCrackBackRisk(seats, turnState, activeSeatId, [])
  const scoreAssignmentMap = (assignmentMap) => {
    const byOpp = new Map()
    for (const [p, oppId] of assignmentMap.entries()) {
      if (!byOpp.has(oppId)) byOpp.set(oppId, [])
      byOpp.get(oppId).push(p)
    }
    let totalScore = 0
    let totalLifeGained = 0
    const killedOpps = new Set()
    const deadOppCardIds = new Set()
    for (const opp of opponents) {
      const subset = byOpp.get(opp.id) ?? []
      if (subset.length === 0) continue
      const res = evaluateAttackSubsetAgainstOpponent(subset, envByOppId.get(opp.id))
      for (const bId of res.deadBlockerIds ?? []) deadOppCardIds.add(bId)
      const focusBonus = Math.max(0, getOpponentThreatBonus(options.opponentThreatScores, opp.id))
      const focusGain = res.damageDealt * focusBonus * 0.08
        + res.poisonDealt * focusBonus * 0.16
        + (res.killsOpponent ? focusBonus * 4 : 0)
      totalScore += res.score + focusGain
      totalLifeGained += res.attackerLifeGained
      if (res.killsOpponent) killedOpps.add(opp.id)
    }
    const tappedIds = []
    for (const p of assignmentMap.keys()) {
      if (!p.vigilance) tappedIds.push(p.id)
    }
    const crackBack = estimateCrackBackRisk(seats, turnState, activeSeatId, tappedIds, {
      eliminatedOpponentIds: killedOpps,
      deadOpponentCardIds: deadOppCardIds,
      lifeDelta: totalLifeGained,
    })
    if (crackBack.isLethalCrackBack) {
      if (zeroAttackCrackBack.isLethalCrackBack) {
        const extraDmg = Math.max(0, crackBack.expectedCrackBackDamage - zeroAttackCrackBack.expectedCrackBackDamage)
        totalScore -= extraDmg * 3.2
      } else {
        totalScore -= 8500 + crackBack.expectedCrackBackDamage * 20
      }
    } else if (crackBack.isNearLethalCrackBack) totalScore -= 65 + crackBack.expectedCrackBackDamage * 2.5
    else totalScore -= crackBack.expectedCrackBackDamage * 0.45
    return { totalScore, killedOpps, crackBack }
  }
  const baseMap = new Map()
  for (const p of attackerPool) {
    if (p.isAlreadyAttacking) {
      baseMap.set(p, p.lockedDefenderId)
    } else if (p.isForced) {
      let bestOppId = null
      let bestSingle = -Infinity
      for (const opp of opponents) {
        if (!p.legalDefenderIds.has(opp.id)) continue
        const sc = evaluateAttackSubsetAgainstOpponent([p], envByOppId.get(opp.id)).score
          + getOpponentThreatBonus(options.opponentThreatScores, opp.id) * 0.4
        if (sc > bestSingle) {
          bestSingle = sc
          bestOppId = opp.id
        }
      }
      if (bestOppId !== null) baseMap.set(p, bestOppId)
    }
  }
  let bestMap = baseMap
  let bestEval = scoreAssignmentMap(baseMap)
  const considerCandidateMap = (candMap) => {
    const ev = scoreAssignmentMap(candMap)
    if (ev.totalScore > bestEval.totalScore) {
      bestEval = ev
      bestMap = candMap
    }
    return ev
  }
  const rankedOpponents = opponents.slice().sort((a, b) => {
    const prioA = getOpponentThreatBonus(options.opponentThreatScores, a.id) * 2 - (a.lifeTotal ?? 40) * 0.5
    const prioB = getOpponentThreatBonus(options.opponentThreatScores, b.id) * 2 - (b.lifeTotal ?? 40) * 0.5
    return prioB - prioA
  })
  for (const targetOpp of rankedOpponents) {
    const oppEnv = envByOppId.get(targetOpp.id)
    const eligibleForOpp = attackerPool.filter(
      (p) => !p.isAlreadyAttacking && p.legalDefenderIds.has(targetOpp.id),
    )
    if (eligibleForOpp.length === 0) continue
    const buildMapWithSubset = (subset) => {
      const m = new Map(baseMap)
      for (const p of subset) m.set(p, targetOpp.id)
      return m
    }
    const nonDorkSubset = eligibleForOpp.filter((p) => p.isForced || !p.isFragileEngine)
    if (nonDorkSubset.length !== eligibleForOpp.length) {
      const allOutMap = buildMapWithSubset(eligibleForOpp)
      if (scoreAssignmentMap(allOutMap).killedOpps.has(targetOpp.id)) considerCandidateMap(allOutMap)
    }
    const wideEv = considerCandidateMap(buildMapWithSubset(nonDorkSubset))
    const vigSubset = nonDorkSubset.filter((p) => p.isForced || p.vigilance)
    if (vigSubset.length > 0 && vigSubset.length < nonDorkSubset.length) {
      const vigOut = evaluateAttackSubsetAgainstOpponent(vigSubset, oppEnv)
      const deadVig = new Set(vigOut.deadAttackerIds)
      const safeVig = vigSubset.filter((p) => p.isForced || !deadVig.has(p.id))
      if (safeVig.length > 0) considerCandidateMap(buildMapWithSubset(safeVig))
    }
    const wideVsOpp = evaluateAttackSubsetAgainstOpponent(nonDorkSubset, oppEnv)
    let working = nonDorkSubset.slice()
    if (!wideVsOpp.killsOpponent && wideVsOpp.deadAttackerIds.length > 0) {
      const deadSet = new Set(wideVsOpp.deadAttackerIds)
      const survivorsOnly = working.filter((p) => p.isForced || !deadSet.has(p.id))
      considerCandidateMap(buildMapWithSubset(survivorsOnly))
      const evasiveOrBig = working.filter(
        (p) => p.isForced || p.menace || p.trample || p.dt || hasKeyword(p.card, 'Flying') || !deadSet.has(p.id),
      )
      const evRes = considerCandidateMap(buildMapWithSubset(evasiveOrBig))
      working = evRes.totalScore > wideEv.totalScore ? evasiveOrBig : (survivorsOnly.length > 0 ? survivorsOnly : working)
    }
    const curEv = scoreAssignmentMap(buildMapWithSubset(working))
    if (curEv.crackBack.isLethalCrackBack || curEv.crackBack.isNearLethalCrackBack) {
      const trimOrder = working
        .filter((p) => !p.isForced && !p.vigilance)
        .sort((a, b) => (a.strikePow - a.tou * 0.5) - (b.strikePow - b.tou * 0.5))
      const trimmed = new Set(working)
      const stride = Math.max(1, Math.floor(trimOrder.length / 4))
      for (let idx = 0; idx < trimOrder.length; idx += 1) {
        trimmed.delete(trimOrder[idx])
        if (idx % stride !== 0 && idx !== trimOrder.length - 1) continue
        const ev = considerCandidateMap(buildMapWithSubset([...trimmed]))
        if (!ev.crackBack.isLethalCrackBack && !ev.crackBack.isNearLethalCrackBack) break
      }
    }
  }
  if (rankedOpponents.length >= 2 && bestEval.killedOpps.size > 0 && bestEval.killedOpps.size < rankedOpponents.length) {
    const secondaryOpp = rankedOpponents.find((o) => !bestEval.killedOpps.has(o.id))
    if (secondaryOpp) {
      const extraCandidates = attackerPool.filter(
        (p) => !bestMap.has(p) && !p.isFragileEngine && p.legalDefenderIds.has(secondaryOpp.id) && p.vigilance,
      )
      if (extraCandidates.length > 0) {
        const splitMap = new Map(bestMap)
        for (const p of extraCandidates) splitMap.set(p, secondaryOpp.id)
        considerCandidateMap(splitMap)
      }
    }
  }
  const attacks = [...bestMap.entries()]
    .sort(([a], [b]) => {
      if (a.isForced !== b.isForced) return a.isForced ? -1 : 1
      return b.strikePow - a.strikePow || b.threat - a.threat
    })
    .map(([p, defenderSeatId]) => ({
      cardId: p.id,
      cardName: p.card?.name,
      defenderSeatId,
      isForced: p.isForced,
      isVigilance: p.vigilance,
      power: p.pow,
    }))
  return {
    attacks,
    killsOpponentIds: [...bestEval.killedOpps],
    crackBackRisk: bestEval.crackBack,
    expectedScore: bestEval.totalScore,
  }
}

export function planBlockerDamageOrder(seats, turnState, activeSeatId) {
  const orders = new Map()
  const activeSeat = seats.find((s) => s.id === activeSeatId)
  if (!activeSeat) return orders
  for (const attack of turnState?.attackers ?? []) {
    const assignedEntries = (turnState?.blockers ?? []).filter((b) => b.attackerId === attack.cardId)
    if (assignedEntries.length < 2) continue
    const attackerCard = (activeSeat.battlefieldCards ?? []).find((c) => c.id === attack.cardId)
    const defendingSeat = seats.find((s) => s.id === attack.defenderSeatId) ?? null
    if (!attackerCard || !defendingSeat) continue
    const blockerCards = assignedEntries
      .map((b) => (defendingSeat.battlefieldCards ?? []).find((c) => c.id === b.cardId))
      .filter(Boolean)
    if (blockerCards.length >= 2) {
      const ex = simulateMultiBlockExchange(attackerCard, blockerCards, {
        attackingSeat: activeSeat,
        defendingSeat,
        defenderLifeTotal: defendingSeat.lifeTotal,
        defenderPoisonCounters: getPoisonCounters(defendingSeat),
        attackerIsCommander: isCommanderCard(attackerCard, activeSeat),
        existingCommanderDamage: getExistingCommanderDamage(defendingSeat, attackerCard, activeSeat),
      })
      orders.set(attack.cardId, ex.optimalBlockerOrder)
    }
  }
  return orders
}

export function selectNextAttackAction(seats, turnState, activeSeatId, candidates, options = {}) {
  if (!Array.isArray(candidates) || candidates.length === 0) return null
  const orderAction = candidates.find((a) => a.kind === 'order-combat-blockers')
  if (orderAction) {
    const orders = planBlockerDamageOrder(seats, turnState, activeSeatId)
    const attackerId = orderAction.payload?.attackerId
    const optimalOrder = attackerId ? orders.get(attackerId) : null
    if (Array.isArray(optimalOrder) && optimalOrder.length >= 2) {
      return { ...orderAction, payload: { attackerId, blockerIds: optimalOrder } }
    }
    return orderAction
  }
  const attackCandidates = candidates.filter((a) => a.kind === 'declare-attacker')
  if (attackCandidates.length === 0) {
    return candidates.find((a) => a.kind === 'pass-priority') ?? candidates[0]
  }
  const plan = planAttackPackage(seats, turnState, activeSeatId, options)
  const alreadyDeclared = new Set((turnState?.attackers ?? []).map((a) => a.cardId))
  for (const planned of plan.attacks) {
    if (alreadyDeclared.has(planned.cardId)) continue
    const match = attackCandidates.find(
      (a) => a.cardId === planned.cardId && a.payload?.defenderSeatId === planned.defenderSeatId,
    )
    if (match) return match
  }
  const forcedFallback = attackCandidates.find(
    (a) => a.isForcedAttacker === true && !alreadyDeclared.has(a.cardId),
  )
  if (forcedFallback) return forcedFallback
  return candidates.find((a) => a.kind === 'pass-priority') ?? null
}
