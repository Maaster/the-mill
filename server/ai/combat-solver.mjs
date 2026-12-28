// Combinatorial combat solver: bounded branch-and-bound multi-blocker assignment,
// multiplayer crack-back risk estimation, joint go-wide / alpha-strike attack package
// planning, and incremental candidate mapping (#28).
import {
  hasKeyword,
  isCreature,
  isPlaneswalker,
  isSummoningSick,
  isUntapped,
  parseStat,
} from './ai-card-helpers.mjs'
import { evaluatePermanentThreat } from './heuristics-policy.mjs'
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
  simulateProfilesWithOptimalOrder,
} from './combat-exchange-math.mjs'
export {
  canCreatureBlockAttacker,
  estimateCrackBackRisk,
  getCardColors,
  getExistingCommanderDamage,
  getPoisonCounters,
  isCommanderCard,
  simulateMultiBlockExchange,
}
function enumerateCandidateBlockerGroups(aInfo, availBlockers, lockedIndices, getCachedSim, bitMasks) {
  const { prof: aProf, isMenace } = aInfo
  const lockedSet = lockedIndices.length > 0 ? new Set(lockedIndices) : null
  const freeEligible = lockedSet ? availBlockers.filter((bIdx) => !lockedSet.has(bIdx)) : availBlockers
  const groups = []
  const seenKeys = new Set()
  const pushGroup = (indices) => {
    const len = indices.length
    if (isMenace && len === 1) return
    const sorted = len <= 1 ? indices : indices.slice().sort((x, y) => x - y)
    const key = len === 0 ? '' : len === 1 ? String(sorted[0]) : sorted.join(',')
    if (seenKeys.has(key)) return
    seenKeys.add(key)
    let mask = 0n
    for (let i = 0; i < len; i += 1) mask |= bitMasks[sorted[i]]
    groups.push({ indices: sorted, key, mask })
  }
  if (!(isMenace && lockedIndices.length === 1)) pushGroup(lockedIndices)
  if (lockedIndices.length >= (isMenace ? 2 : 1)) {
    const lockedSim = getCachedSim(lockedIndices)
    if (lockedSim.attackerDies && (!aProf.trample || lockedSim.trampleDamage === 0)) {
      return groups
    }
  }
  if (freeEligible.length > 0 && !(isMenace && lockedIndices.length === 0)) {
    const singleScored = freeEligible.map((bIdx) => {
      const grp = [...lockedIndices, bIdx]
      const sim = getCachedSim(grp)
      let val = (sim.attackerDies ? aProf.threat * 2.8 : 0)
        - sim.deadBlockerLossCost
        - sim.lifeLossToDefender * 1.1
        - sim.poisonDealt * 3.0
        + sim.defenderLifeGained * 0.6
      if (!sim.attackerDies && sim.deadBlockerIds.length > 0) val -= 2
      return { grp, sim, val }
    })
    singleScored.sort((a, b) => b.val - a.val)
    const limit = Math.min(5, singleScored.length)
    for (let i = 0; i < limit; i += 1) pushGroup(singleScored[i].grp)
    let cheapestChump = null
    let cheapestCost = Infinity
    for (const item of singleScored) {
      if (item.sim.lifeLossToDefender < aProf.strikePow && item.sim.deadBlockerLossCost < cheapestCost) {
        cheapestCost = item.sim.deadBlockerLossCost
        cheapestChump = item.grp
      }
    }
    if (cheapestChump) pushGroup(cheapestChump)
  }
  if (freeEligible.length >= (lockedIndices.length === 0 ? 2 : 1)) {
    const topPool = freeEligible.slice(0, 5)
    if (lockedIndices.length <= 1 && topPool.length >= 2) {
      const pairCandidates = []
      for (let i = 0; i < topPool.length; i += 1) {
        for (let j = i + 1; j < topPool.length; j += 1) {
          const grp = [...lockedIndices, topPool[i], topPool[j]]
          const sim = getCachedSim(grp)
          const val = (sim.attackerDies ? aProf.threat * 2.9 : 0)
            - sim.deadBlockerLossCost
            - sim.lifeLossToDefender * 1.2
            - sim.poisonDealt * 3.2
            + sim.defenderLifeGained * 0.6
          pairCandidates.push({ grp, sim, val })
        }
      }
      pairCandidates.sort((a, b) => b.val - a.val)
      let addedPairs = 0
      for (const pc of pairCandidates) {
        if (addedPairs >= 3) break
        if (pc.sim.attackerDies || isMenace || aProf.trample) {
          pushGroup(pc.grp)
          addedPairs += 1
        }
      }
    }
    if (lockedIndices.length === 0 && !aProf.ind && aProf.tou >= 4 && topPool.length >= 3) {
      const triplePool = topPool.slice(0, 4)
      let bestTriple = null
      let bestTripleVal = -Infinity
      for (let i = 0; i < triplePool.length; i += 1) {
        for (let j = i + 1; j < triplePool.length; j += 1) {
          for (let k = j + 1; k < triplePool.length; k += 1) {
            const grp = [triplePool[i], triplePool[j], triplePool[k]]
            const sim = getCachedSim(grp)
            if (!sim.attackerDies) continue
            const val = aProf.threat * 2.9 - sim.deadBlockerLossCost - sim.lifeLossToDefender
            if (val > bestTripleVal) {
              bestTripleVal = val
              bestTriple = grp
            }
          }
        }
      }
      if (bestTriple) pushGroup(bestTriple)
      if (freeEligible.length >= 4 && aProf.tou >= 6) {
        const gang = []
        let sumPow = 0
        for (const bIdx of freeEligible) {
          gang.push(bIdx)
          sumPow += aInfo.blockerProfiles[bIdx].strikePow
          if (gang.length >= 4 && sumPow >= aProf.tou) {
            if (getCachedSim(gang).attackerDies) pushGroup(gang)
            break
          }
          if (gang.length >= 5) break
        }
      }
    }
  }
  return groups
}
function scoreFullDefenseState(state, defContext) {
  const { myLife, myPoison, planeswalkerLoyaltyById } = defContext
  const remLife = myLife - (state.playerLifeLoss - state.defenderLifeGained)
  const totalPoison = myPoison + state.poisonDealt
  let score = state.killedAttackerValue - state.deadBlockerCost
  score += state.defenderLifeGained * 0.45 - state.attackerLifeGained * 0.35
  score -= state.blockersUsedCount * 0.15
  const netLoss = Math.max(0, state.playerLifeLoss - state.defenderLifeGained)
  const lifeUrgency = myLife <= 12 ? 2.4 : myLife <= 22 ? 1.35 : 0.88
  score -= netLoss * lifeUrgency
  if (remLife <= 0) score -= 12000 + Math.abs(remLife) * 40
  else if (remLife <= 3) score -= 155 + (4 - remLife) * 20
  else if (remLife <= 6) score -= 55 + (7 - remLife) * 8
  score -= state.poisonDealt * 4.2
  if (totalPoison >= 10) score -= 12000 + (totalPoison - 9) * 120
  else if (totalPoison >= 8) score -= 140
  else if (totalPoison >= 6) score -= 40
  if (state.commanderLethalCount > 0) score -= 12000 * state.commanderLethalCount
  if (state.commanderCriticalCount > 0) score -= 150 * state.commanderCriticalCount
  score -= state.commanderDamageAdded * 0.9
  if (state.pwDamageById) {
    for (const [pwId, dmg] of state.pwDamageById.entries()) {
      const pwInfo = planeswalkerLoyaltyById.get(pwId)
      if (!pwInfo) continue
      score -= dmg >= pwInfo.loyalty ? pwInfo.threat * 2.45 : dmg * 1.45
    }
  }
  if (state.blockersUsedCount === 1 && state.usedCantBlockAlone) score -= 8000
  return score
}
function solveOptimalBlocksCore(incomingInfos, blockerProfiles, defContext, solverOpts = {}) {
  const maxNodes = solverOpts.maxNodes ?? 2000
  const beamWidth = solverOpts.beamWidth ?? 18
  const numAttackers = incomingInfos.length
  if (numAttackers === 0) {
    return {
      assignmentsByAttackerId: new Map(), flatAssignments: [], score: 0,
      expectedLifeLoss: 0, rawPlayerDamage: 0, expectedDefenderLifeGained: 0,
      expectedAttackerLifeGained: 0, expectedPoisonDealt: 0,
      commanderLethalTaken: false, isLethalTaken: false,
      deadAttackerIds: [], deadBlockerIds: [], nodesVisited: 0,
    }
  }
  const bitMasks = blockerProfiles.map((_, i) => 1n << BigInt(i))
  let initialMask = 0n
  for (const bIdx of defContext.preLockedBlockerIndices ?? []) initialMask |= bitMasks[bIdx]

  const simCaches = incomingInfos.map(() => new Map())
  for (let aIdx = 0; aIdx < numAttackers; aIdx += 1) {
    const aInfo = incomingInfos[aIdx]
    aInfo.blockerProfiles = blockerProfiles
    let lockedMask = 0n
    for (const lIdx of aInfo.lockedIndices) lockedMask |= bitMasks[lIdx]
    aInfo.lockedMask = lockedMask
    const cache = simCaches[aIdx]
    aInfo.getCachedSim = (indices) => {
      const len = indices.length
      const key = len === 0 ? '' : len === 1 ? String(indices[0]) : indices.join(',')
      let res = cache.get(key)
      if (!res) {
        const profs = len === 0 ? [] : indices.map((idx) => blockerProfiles[idx])
        res = simulateProfilesWithOptimalOrder(aInfo.prof, profs, {
          attackingSeat: defContext.attackingSeat, defendingSeat: defContext.defendingSeat,
          defenderLifeTotal: defContext.myLife, defenderPoisonCounters: defContext.myPoison,
          attackerIsCommander: aInfo.prof.isCommander, existingCommanderDamage: aInfo.prof.existingCmdrDmg,
        })
        cache.set(key, res)
      }
      return res
    }
  }
  let beam = [{
    usedMask: initialMask, groups: new Array(numAttackers), sims: new Array(numAttackers),
    killedAttackerValue: 0, deadBlockerCost: 0, playerLifeLoss: 0,
    defenderLifeGained: 0, attackerLifeGained: 0, poisonDealt: 0,
    commanderDamageAdded: 0, commanderLethalCount: 0, commanderCriticalCount: 0,
    blockersUsedCount: 0, usedCantBlockAlone: false, pwDamageById: null,
  }]
  let nodesVisited = 0
  for (let aIdx = 0; aIdx < numAttackers; aIdx += 1) {
    const aInfo = incomingInfos[aIdx]
    const nextBeam = []
    const elig = aInfo.eligibleBlockerIndices
    for (const st of beam) {
      const availMaskCheck = st.usedMask & ~aInfo.lockedMask
      const avail = []
      for (let e = 0; e < elig.length; e += 1) {
        const bIdx = elig[e]
        if ((availMaskCheck & bitMasks[bIdx]) === 0n) avail.push(bIdx)
      }
      const candidateGroups = nodesVisited >= maxNodes
        ? [{ indices: aInfo.lockedIndices, mask: aInfo.lockedMask }]
        : enumerateCandidateBlockerGroups(aInfo, avail, aInfo.lockedIndices, aInfo.getCachedSim, bitMasks)
      for (const cg of candidateGroups) {
        nodesVisited += 1
        const indices = cg.indices
        if (aInfo.isMenace && indices.length === 1) continue
        const sim = aInfo.getCachedSim(indices)
        const nextUsedMask = st.usedMask | cg.mask
        let usedCantAlone = st.usedCantBlockAlone
        if (!usedCantAlone) {
          for (let i = 0; i < indices.length; i += 1) {
            if (blockerProfiles[indices[i]].cantBlockAlone) { usedCantAlone = true; break }
          }
        }
        const isPwTarget = Boolean(aInfo.targetPlaneswalkerId)
        const dmgToFace = indices.length === 0
          ? (aInfo.prof.infect ? 0 : aInfo.prof.strikePow) : sim.lifeLossToDefender
        const poisonFromAtk = indices.length === 0
          ? (aInfo.prof.infect ? aInfo.prof.strikePow : 0)
            + (aInfo.prof.toxic > 0 && aInfo.prof.strikePow > 0 ? (aInfo.prof.ds ? aInfo.prof.toxic * 2 : aInfo.prof.toxic) : 0)
          : sim.poisonDealt
        const atkLifelink = indices.length === 0
          ? (aInfo.prof.lifelink ? aInfo.prof.strikePow : 0) : sim.attackerLifeGained
        let cmdrAdd = 0, cmdrLethal = 0, cmdrCrit = 0
        if (!isPwTarget && aInfo.prof.isCommander && dmgToFace > 0) {
          cmdrAdd = dmgToFace
          const newCmdr = aInfo.prof.existingCmdrDmg + dmgToFace
          if (newCmdr >= 21) cmdrLethal = 1
          else if (newCmdr >= 18) cmdrCrit = 1
        }
        let nextPwMap = st.pwDamageById
        if (isPwTarget && dmgToFace > 0) {
          nextPwMap = new Map(st.pwDamageById ?? [])
          nextPwMap.set(aInfo.targetPlaneswalkerId, (nextPwMap.get(aInfo.targetPlaneswalkerId) ?? 0) + dmgToFace)
        }
        const nextGroups = st.groups.slice()
        nextGroups[aIdx] = indices
        const nextSims = st.sims.slice()
        nextSims[aIdx] = sim
        const child = {
          usedMask: nextUsedMask, groups: nextGroups, sims: nextSims,
          killedAttackerValue: st.killedAttackerValue + (sim.attackerDies ? aInfo.prof.threat * 2.8 : 0),
          deadBlockerCost: st.deadBlockerCost + sim.deadBlockerLossCost,
          playerLifeLoss: st.playerLifeLoss + (isPwTarget ? 0 : dmgToFace),
          defenderLifeGained: st.defenderLifeGained + sim.defenderLifeGained,
          attackerLifeGained: st.attackerLifeGained + atkLifelink,
          poisonDealt: st.poisonDealt + (isPwTarget ? 0 : poisonFromAtk),
          commanderDamageAdded: st.commanderDamageAdded + cmdrAdd,
          commanderLethalCount: st.commanderLethalCount + cmdrLethal,
          commanderCriticalCount: st.commanderCriticalCount + cmdrCrit,
          blockersUsedCount: st.blockersUsedCount + indices.length,
          usedCantBlockAlone: usedCantAlone, pwDamageById: nextPwMap, heuristicScore: 0,
        }
        child.heuristicScore = scoreFullDefenseState(child, defContext)
        nextBeam.push(child)
      }
    }
    if (nextBeam.length > 0) {
      nextBeam.sort((a, b) => b.heuristicScore - a.heuristicScore)
      beam = nextBeam.length > beamWidth ? nextBeam.slice(0, beamWidth) : nextBeam
    }
  }
  beam.sort((a, b) => b.heuristicScore - a.heuristicScore)
  const best = beam[0]
  const assignmentsByAttackerId = new Map()
  const flatAssignments = []
  const deadAttackerIds = []
  const deadBlockerIds = []
  for (let aIdx = 0; aIdx < numAttackers; aIdx += 1) {
    const aInfo = incomingInfos[aIdx]
    const indices = best?.groups[aIdx] ?? []
    const sim = best?.sims[aIdx] ?? aInfo.getCachedSim(indices)
    const blockerIds = indices.map((bIdx) => blockerProfiles[bIdx].id)
    assignmentsByAttackerId.set(aInfo.attackerId, blockerIds)
    if (sim.attackerDies) deadAttackerIds.push(aInfo.attackerId)
    for (const deadId of sim.deadBlockerIds) deadBlockerIds.push(deadId)
    for (const bIdx of indices) {
      flatAssignments.push({
        blockerId: blockerProfiles[bIdx].id,
        attackerId: aInfo.attackerId,
        isMenace: aInfo.isMenace,
        isProvoked: aInfo.provokedBlockerSet.has(blockerProfiles[bIdx].id),
        attackerPower: aInfo.prof.pow,
      })
    }
  }
  const netLifeLoss = (best?.playerLifeLoss ?? 0) - (best?.defenderLifeGained ?? 0)
  const isLethalTaken = (defContext.myLife - netLifeLoss <= 0)
    || (defContext.myPoison + (best?.poisonDealt ?? 0) >= 10)
    || ((best?.commanderLethalCount ?? 0) > 0)
  return {
    assignmentsByAttackerId,
    flatAssignments,
    score: best?.heuristicScore ?? -Infinity,
    expectedLifeLoss: Math.max(0, netLifeLoss),
    rawPlayerDamage: best?.playerLifeLoss ?? 0,
    expectedDefenderLifeGained: best?.defenderLifeGained ?? 0,
    expectedAttackerLifeGained: best?.attackerLifeGained ?? 0,
    expectedPoisonDealt: best?.poisonDealt ?? 0,
    commanderLethalTaken: (best?.commanderLethalCount ?? 0) > 0,
    isLethalTaken,
    deadAttackerIds,
    deadBlockerIds,
    nodesVisited,
  }
}
export function planBlockAssignments(seats, turnState, defendingSeatId, options = {}) {
  const defendingSeat = seats.find((s) => s.id === defendingSeatId)
  const attackingSeat = seats.find((s) => s.id === turnState?.activeSeatId) ?? null
  if (!defendingSeat) return solveOptimalBlocksCore([], [], {}, options)
  const failedKeys = options.failedActionKeys ?? new Set()
  const menaceIds = new Set(turnState?.menaceAttackerIds ?? [])
  const findAttackerCard = (cardId) => (
    attackingSeat?.battlefieldCards?.find((c) => c.id === cardId)
    ?? seats.flatMap((s) => s.battlefieldCards ?? []).find((c) => c.id === cardId)
  )
  const rawIncoming = (turnState?.attackers ?? [])
    .filter((a) => a.defenderSeatId === defendingSeatId)
    .map((a, idx) => ({ entry: a, card: findAttackerCard(a.cardId), idx }))
    .filter((x) => Boolean(x.card))
  const emptyCtx = {
    defendingSeat,
    attackingSeat,
    myLife: defendingSeat.lifeTotal ?? 40,
    myPoison: getPoisonCounters(defendingSeat),
    planeswalkerLoyaltyById: new Map(),
    preLockedBlockerIndices: [],
  }
  if (rawIncoming.length === 0) return solveOptimalBlocksCore([], [], emptyCtx, options)
  const existingBlocks = options.ignoreExistingBlockers === true ? [] : (turnState?.blockers ?? [])
  const existingByBlockerId = new Map()
  for (const b of existingBlocks) {
    if (b?.cardId && b?.attackerId) existingByBlockerId.set(b.cardId, b.attackerId)
  }
  const candidateBlockers = (defendingSeat.battlefieldCards ?? []).filter(
    (c) => isCreature(c) && (isUntapped(c) || existingByBlockerId.has(c.id)),
  )
  const blockerProfiles = candidateBlockers.map((c, idx) =>
    buildCombatantProfile(c, idx, defendingSeat, attackingSeat))
  const provokeReqs = (turnState?.provokeBlockRequirements ?? []).filter(
    (r) => r?.defendingSeatId === defendingSeatId,
  )
  const preLockedBlockerIndices = new Set()
  const incomingInfos = rawIncoming.map(({ entry, card, idx }) => {
    const prof = buildCombatantProfile(card, idx, attackingSeat, defendingSeat)
    const isMenace = prof.menace || menaceIds.has(prof.id)
    const provokedSet = new Set(
      provokeReqs.filter((r) => r.attackerCardId === prof.id).map((r) => r.blockerCardId),
    )
    const eligible = []
    const locked = []
    for (let bIdx = 0; bIdx < blockerProfiles.length; bIdx += 1) {
      const bp = blockerProfiles[bIdx]
      const alreadyOnThis = existingByBlockerId.get(bp.id) === prof.id
      if (existingByBlockerId.has(bp.id) && !alreadyOnThis) continue
      if (!alreadyOnThis) {
        if (failedKeys.has(`block:${bp.id}:${prof.id}`)) continue
        if (!canCreatureBlockAttacker(card, bp.card, { defendingSeat, attackingSeat, turnState })) continue
      }
      eligible.push(bIdx)
      if (alreadyOnThis || provokedSet.has(bp.id)) {
        locked.push(bIdx)
        preLockedBlockerIndices.add(bIdx)
      }
    }
    const validLocked = (isMenace && locked.length === 1 && eligible.length < 2) ? [] : locked
    if (validLocked.length === 0 && locked.length === 1) preLockedBlockerIndices.delete(locked[0])
    eligible.sort((a, b) => {
      const pa = blockerProfiles[a]
      const pb = blockerProfiles[b]
      const effA = ((pa.dt ? 8 : pa.strikePow * 1.6) + (pa.fs ? 2 : 0)) / Math.max(1, pa.lossCost)
      const effB = ((pb.dt ? 8 : pb.strikePow * 1.6) + (pb.fs ? 2 : 0)) / Math.max(1, pb.lossCost)
      return effB - effA
    })
    return {
      attackerId: prof.id,
      prof,
      isMenace,
      provokedBlockerSet: provokedSet,
      eligibleBlockerIndices: eligible,
      lockedIndices: validLocked,
      targetPlaneswalkerId: entry.targetPlaneswalkerId ?? entry.planeswalkerId ?? entry.planeswalkerCardId ?? null,
    }
  })
  incomingInfos.sort((a, b) => {
    const prioA = (a.prof.isCommander && a.prof.existingCmdrDmg + a.prof.strikePow >= 18 ? 40 : 0)
      + (a.prof.infect ? a.prof.strikePow * 4 : a.prof.strikePow * 1.8) + a.prof.threat
    const prioB = (b.prof.isCommander && b.prof.existingCmdrDmg + b.prof.strikePow >= 18 ? 40 : 0)
      + (b.prof.infect ? b.prof.strikePow * 4 : b.prof.strikePow * 1.8) + b.prof.threat
    return prioB - prioA
  })
  const planeswalkerLoyaltyById = new Map()
  for (const c of defendingSeat.battlefieldCards ?? []) {
    if (isPlaneswalker(c) && c.id) {
      planeswalkerLoyaltyById.set(c.id, {
        loyalty: Math.max(1, parseStat(c.loyalty ?? c.counters?.loyalty ?? 1)),
        threat: evaluatePermanentThreat(c, defendingSeat),
      })
    }
  }
  return solveOptimalBlocksCore(incomingInfos, blockerProfiles, {
    defendingSeat, attackingSeat,
    myLife: defendingSeat.lifeTotal ?? 40,
    myPoison: getPoisonCounters(defendingSeat),
    planeswalkerLoyaltyById,
    preLockedBlockerIndices: [...preLockedBlockerIndices],
  }, {
    maxNodes: options.maxNodes ?? 1200,
    beamWidth: options.beamWidth ?? 12,
  })
}
export function selectNextBlockAction(seats, turnState, defendingSeatId, candidates, options = {}) {
  if (!Array.isArray(candidates) || candidates.length === 0) return null
  const unassignActions = candidates.filter((a) => a.kind === 'unassign-blocker')
  if (unassignActions.length > 0 && turnState?.blockerCorrectionRequired) {
    const cleanPlan = planBlockAssignments(seats, turnState, defendingSeatId, {
      ...options,
      ignoreExistingBlockers: true,
    })
    const wantedBlockers = new Set(cleanPlan.flatAssignments.map((f) => f.blockerId))
    return unassignActions.find((a) => !wantedBlockers.has(a.payload?.cardId)) ?? unassignActions[0]
  }
  const blockCandidates = candidates.filter((a) => a.kind === 'declare-blocker')
  if (blockCandidates.length === 0) {
    return candidates.find((a) => a.kind === 'pass-priority') ?? candidates[0]
  }
  const plan = planBlockAssignments(seats, turnState, defendingSeatId, options)
  const alreadyDeclared = new Set((turnState?.blockers ?? []).map((b) => `${b.cardId}:${b.attackerId}`))
  const pending = plan.flatAssignments
    .filter((f) => !alreadyDeclared.has(`${f.blockerId}:${f.attackerId}`))
    .sort((a, b) => {
      if (a.isProvoked !== b.isProvoked) return a.isProvoked ? -1 : 1
      if (a.isMenace !== b.isMenace) return a.isMenace ? -1 : 1
      return b.attackerPower - a.attackerPower
    })
  for (const item of pending) {
    const match = blockCandidates.find(
      (a) => a.cardId === item.blockerId && a.payload?.attackerId === item.attackerId,
    )
    if (match) return match
  }
  return candidates.find((a) => a.kind === 'pass-priority') ?? null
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
