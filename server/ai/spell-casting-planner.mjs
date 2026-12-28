// Unified spell-casting target selection & payload planner shared by normal spell
// enumeration (`spell-candidates.mjs` / `candidate-actions.mjs`) and offered-spell
// casting (`decision-responder.mjs`).
// Supports pairedTargetRequirements, targetWhere filters, all target kinds,
// Room doors, split halves, modal/Spree/Tiered/Entwine spells, mandatory & optional
// additional costs, {X} breakpoints, Affinity reductions, and bounded
// multi-target / multi-mode variant fan-out (`planSpellCastVariants`).

import { createRng } from './rng.mjs'
import { estimateTotalAvailableMana, parseManaCostString, solveManaForCost } from './mana-solver.mjs'
import {
  getCardPower, hasKeyword, isArtifact, isCreature, isEnchantment,
  isHarmfulSpell, isHostilePrompt, isLand, isPlaneswalker, isUntapped,
} from './ai-card-helpers.mjs'
import { evaluatePermanentThreat } from './heuristics-policy.mjs'
import { analyzeCardSemantics, analyzeModeSemantics } from './card-semantics.mjs'
import { getRoomDoorFaces } from '../faces/room-rules.mjs'
import { matchesObject } from '../engine/filters.mjs'

const COLOR_TO_SYM = { white: 'W', blue: 'U', black: 'B', red: 'R', green: 'G', colorless: 'C', snow: 'S' }

export function costObjectToManaString(costObj) {
  if (!costObj || typeof costObj !== 'object') return typeof costObj === 'string' ? costObj : ''
  const parts = []
  const generic = Number(costObj.generic ?? 0)
  if (generic > 0) parts.push(`{${generic}}`)
  else if (generic === 0 && Object.keys(costObj).every((k) => k === 'generic' || !costObj[k])) parts.push('{0}')
  for (const [col, sym] of Object.entries(COLOR_TO_SYM)) {
    for (let i = 0; i < Number(costObj[col] ?? 0); i += 1) parts.push(`{${sym}}`)
  }
  if (Array.isArray(costObj.hybrid)) {
    for (const group of costObj.hybrid) {
      if (!Array.isArray(group) || group.length === 0) continue
      const tokens = group.map((t) => COLOR_TO_SYM[t] ?? (t === 'generic2' ? '2' : t === 'life2' ? 'P' : '')).filter(Boolean)
      if (tokens.length >= 2) parts.push(`{${tokens.join('/')}}`)
    }
  }
  return parts.join('')
}

export function mergeManaCosts(baseCostInput, extraCostInput = null, { extraGeneric = 0, genericReduction = 0 } = {}) {
  const baseParsed = typeof baseCostInput === 'string'
    ? parseManaCostString(baseCostInput, { extraGeneric })
    : { cost: { ...(baseCostInput ?? {}) }, hasX: false, xCount: 0, hybridChoices: Array.isArray(baseCostInput?.hybrid) ? baseCostInput.hybrid : [] }
  if (typeof baseCostInput !== 'string' && extraGeneric > 0) {
    baseParsed.cost.generic = (baseParsed.cost.generic ?? 0) + extraGeneric
  }
  const merged = { ...baseParsed.cost }
  const hybrid = [...(baseParsed.hybridChoices ?? [])]

  const addExtra = (extra) => {
    if (!extra) return
    if (typeof extra === 'string') {
      const p = parseManaCostString(extra)
      for (const [k, v] of Object.entries(p.cost)) if (typeof v === 'number' && v > 0) merged[k] = (merged[k] ?? 0) + v
      if (p.hybridChoices.length > 0) hybrid.push(...p.hybridChoices)
    } else if (typeof extra === 'object') {
      for (const [k, v] of Object.entries(extra)) {
        if (k === 'hybrid' && Array.isArray(v)) hybrid.push(...v)
        else if (typeof v === 'number' && v > 0) merged[k] = (merged[k] ?? 0) + v
      }
    }
  }
  if (Array.isArray(extraCostInput)) for (const item of extraCostInput) addExtra(item)
  else addExtra(extraCostInput)

  if (genericReduction > 0) merged.generic = Math.max(0, (merged.generic ?? 0) - genericReduction)
  if (hybrid.length > 0) merged.hybrid = hybrid
  return { cost: merged, hasX: baseParsed.hasX, xCount: baseParsed.xCount }
}

export function computeAffinityReduction(seat, summary) {
  const aff = summary?.affinityFor
  if (!aff) return 0
  const bf = seat?.battlefieldCards ?? []
  if (aff === 'artifacts' || aff === 'artifact') return bf.filter((c) => !c.isFlipped && isArtifact(c)).length
  if (aff === 'creatures' || aff === 'creature') return bf.filter((c) => isCreature(c)).length
  if (aff === 'enchantments' || aff === 'enchantment') return bf.filter((c) => !c.isFlipped && isEnchantment(c)).length
  return 0
}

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

function isEffectHarmful(card, polarityOverride = null) {
  if (polarityOverride === 'hostile') return true
  if (polarityOverride === 'beneficial') return false
  const sem = analyzeCardSemantics(card)
  return sem.polarity === 'hostile' ? true : sem.polarity === 'beneficial' ? false : isHarmfulSpell(card)
}

function matchesPairedRequirementCard(card, cardSeat, casterSeat, req, filterCtx) {
  if (req.requireController === true && cardSeat.id !== casterSeat.id) return false
  if ((req.requireOpponentControlled === true || req.requireOpponent === true) && cardSeat.id === casterSeat.id) return false
  if (req.graveyard !== true) {
    if (cardSeat.id !== casterSeat.id && (hasKeyword(card, 'Hexproof') || hasKeyword(card, 'Shroud'))) return false
    if (cardSeat.id === casterSeat.id && hasKeyword(card, 'Shroud')) return false
  }
  if ((req.requireCreature === true && !isCreature(card)) || (req.requireArtifact === true && !isArtifact(card))) return false
  if ((req.requireEnchantment === true && !isEnchantment(card)) || (req.requireLand === true && !isLand(card))) return false
  if ((req.requirePlaneswalker === true && !isPlaneswalker(card)) || ((req.requireNonland === true || req.requireNonlandPermanent === true) && isLand(card))) return false
  if (req.requireAnyDamageTarget === true && !isCreature(card) && !isPlaneswalker(card)) return false
  return !req.where || matchesObject(filterCtx, card, cardSeat, req.where)
}

function formatPairedTargetTuple([firstPicked, secondPicked, thirdPicked]) {
  return {
    ...(!firstPicked ? {} : firstPicked.stackObjectId !== undefined ? { stackObjectId: firstPicked.stackObjectId }
      : firstPicked.seatId === undefined ? { targetCardId: firstPicked.id } : { targetSeatId: firstPicked.seatId }),
    ...(!secondPicked ? {} : secondPicked.seatId === undefined ? { secondTargetCardId: secondPicked.id } : { secondTargetSeatId: secondPicked.seatId }),
    ...(!thirdPicked ? {} : thirdPicked.seatId === undefined ? { thirdTargetCardId: thirdPicked.id } : { thirdTargetSeatId: thirdPicked.seatId }),
  }
}

function collectPairedRequirementCandidates(seats, turnState, seat, req, harmful, rng, filterCtx) {
  const activeSeats = seats.filter((s) => s.occupied !== false && !s.isEliminated)
  const candidates = []
  if (req.stackSpell === true) {
    for (const obj of turnState.stack ?? []) {
      if (obj.kind === 'spell') candidates.push({ key: `stack:${obj.id}`, stackObjectId: obj.id, prefer: obj.controllerSeatId !== seat.id ? 0 : 1, threat: 5 })
    }
  } else {
    if (req.playersOnly !== true) {
      for (const s of activeSeats) {
        for (const c of (req.graveyard === true ? (s.graveyardCards ?? []) : (s.battlefieldCards ?? []))) {
          if (!matchesPairedRequirementCard(c, s, seat, req, filterCtx)) continue
          const prefer = (req.requireController || req.requireOpponentControlled || req.requireOpponent) ? 0
            : harmful ? (s.id !== seat.id ? 0 : 1) : (s.id === seat.id ? 0 : 1)
          candidates.push({ key: c.id, id: c.id, prefer, threat: evaluatePermanentThreat(c, s) })
        }
      }
    }
    if (req.allowPlayers === true || req.playersOnly === true) {
      for (const s of activeSeats) {
        if ((req.requireOpponent === true && s.id === seat.id) || (req.requireController === true && s.id !== seat.id)) continue
        const prefer = harmful ? (s.id !== seat.id ? 0 : 1) : (s.id === seat.id ? 0 : 1)
        candidates.push({ key: `seat:${s.id}`, seatId: s.id, prefer, threat: Math.max(0, 40 - (s.lifeTotal ?? 20)) * 0.1 })
      }
    }
  }
  return rng.shuffle(candidates).sort((a, b) => (a.prefer !== b.prefer ? a.prefer - b.prefer : b.threat - a.threat))
}

function pickPairedTargetVariantsForSpell(seats, turnState, seat, pairedRequirements, harmful, rng, filterCtx, { maxVariants = 1, kicked = false } = {}) {
  const pools = []
  for (const req of pairedRequirements) {
    if ((req.onlyIfKicked === true && !kicked) || (req.unlessKicked === true && kicked)) {
      pools.push([undefined])
      continue
    }
    const candidates = collectPairedRequirementCandidates(seats, turnState, seat, req, harmful, rng, filterCtx)
    if (candidates.length === 0) {
      if (req.optional === true) { pools.push([undefined]); continue }
      return []
    }
    pools.push(candidates.slice(0, Math.max(2, maxVariants)))
  }
  const results = []
  const build = (idx, chosen, usedKeys) => {
    if (results.length >= maxVariants) return
    if (idx >= pools.length) {
      results.push({ targets: formatPairedTargetTuple(chosen), suffix: `pair-${chosen.map((p) => (p ? p.key.replace(':', '-') : 'none')).join('_')}` })
      return
    }
    for (const cand of pools[idx]) {
      if (cand && usedKeys.has(cand.key)) continue
      const nextUsed = new Set(usedKeys)
      if (cand) nextUsed.add(cand.key)
      build(idx + 1, [...chosen, cand], nextUsed)
    }
  }
  build(0, [], new Set())
  return results
}

export function pickInitialTargetVariantsForSpell(
  seats, turnState, seat, card, summary, rng = createRng(1),
  { maxVariants = 4, kicked = false, polarityOverride = null } = {},
) {
  if (!summary || summary.targetGroups) return [{ targets: {}, suffix: 'base' }]
  const filterCtx = { seats, turnState, bindings: {}, subject: null, stackObject: { controllerSeatId: seat.id, sourceCardId: card?.id } }
  const harmful = isEffectHarmful(card, polarityOverride)
  if (Array.isArray(summary.pairedTargetRequirements) && summary.pairedTargetRequirements.length > 0) {
    return pickPairedTargetVariantsForSpell(seats, turnState, seat, summary.pairedTargetRequirements, harmful, rng, filterCtx, { maxVariants, kicked })
  }
  const kind = summary.targetKind ?? summary.target?.kind
  if (!kind) return [{ targets: {}, suffix: 'base' }]

  const activeSeats = seats.filter((s) => s.occupied !== false && !s.isEliminated)
  const controllerFilter = summary.targetController
  const eligibleSeats = controllerFilter === 'controller' ? [seat] : controllerFilter === 'opponent' ? activeSeats.filter((s) => s.id !== seat.id) : activeSeats
  const preferredSeatOrder = (list) => {
    const shuffled = rng.shuffle(list)
    if (controllerFilter) return shuffled
    return shuffled.sort((a, b) => {
      const aPrefer = harmful ? (a.id !== seat.id ? 0 : 1) : (a.id === seat.id ? 0 : 1)
      const bPrefer = harmful ? (b.id !== seat.id ? 0 : 1) : (b.id === seat.id ? 0 : 1)
      return aPrefer !== bPrefer ? aPrefer - bPrefer : (harmful ? (a.lifeTotal ?? 40) - (b.lifeTotal ?? 40) : 0)
    })
  }

  if (kind === 'spell') {
    const allowedKinds = summary.targetStackKinds ?? ['spell']
    const candidates = (turnState.stack ?? []).filter((obj) => allowedKinds.includes(obj.kind))
    const oppStack = candidates.filter((obj) => obj.controllerSeatId !== seat.id)
    const pool = oppStack.length > 0 ? oppStack : candidates
    return pool.length === 0 ? [] : [...pool].reverse().slice(0, maxVariants).map((obj) => ({ targets: { stackObjectId: obj.id }, suffix: `stk-${obj.id}` }))
  }
  if (kind === 'player') {
    const ordered = preferredSeatOrder(eligibleSeats)
    if (ordered.length === 0) return []
    if (summary.targetCount) {
      const picked = ordered.slice(0, Math.max(1, summary.targetCount.min ?? 1)).map((s) => s.id)
      return [{ targets: { targetSeatIds: picked }, suffix: `seats-${picked.join('_')}` }]
    }
    return ordered.slice(0, maxVariants).map((s) => ({ targets: { targetSeatId: s.id }, suffix: `seat-${s.id}` }))
  }
  if (kind === 'graveyardCard') {
    const gyCards = eligibleSeats.flatMap((s) => (s.graveyardCards ?? [])
      .filter((c) => !summary.targetWhere || matchesObject(filterCtx, c, s, summary.targetWhere))
      .map((c) => ({ card: c, seatId: s.id })))
    if (gyCards.length === 0) return summary.targetCount?.min === 0 ? [{ targets: { targetCardIds: [] }, suffix: 'gy-none' }] : []
    gyCards.sort((a, b) => {
      const aPref = harmful ? (a.seatId !== seat.id ? 0 : 1) : (a.seatId === seat.id ? 0 : 1)
      const bPref = harmful ? (b.seatId !== seat.id ? 0 : 1) : (b.seatId === seat.id ? 0 : 1)
      return aPref !== bPref ? aPref - bPref : Number(b.card.cmc ?? 0) - Number(a.card.cmc ?? 0)
    })
    return gyCards.slice(0, maxVariants).map((e) => ({
      targets: summary.targetCount ? { targetCardIds: [e.card.id] } : { targetCardId: e.card.id }, suffix: `gy-${e.card.id}`,
    }))
  }

  const bfCards = []
  for (const s of eligibleSeats) {
    for (const c of s.battlefieldCards ?? []) {
      if (c.isFlipped && !['creature', 'permanent', 'nonlandPermanent', 'creatureOrPlayer', 'any'].includes(kind)) continue
      if ((s.id !== seat.id && (hasKeyword(c, 'Hexproof') || hasKeyword(c, 'Shroud'))) || (s.id === seat.id && hasKeyword(c, 'Shroud'))) continue
      if (kind === 'creature' || kind === 'creatureOrPlayer' || kind === 'any') {
        if (!isCreature(c) && !(kind === 'any' && isPlaneswalker(c))) continue
        if (isCreature(c) && !matchesCreatureFilter(c, summary, turnState)) continue
      } else if ((kind === 'land' && !isLand(c)) || (kind === 'artifact' && !isArtifact(c))
        || (kind === 'enchantment' && !isEnchantment(c)) || (kind === 'planeswalker' && !isPlaneswalker(c))) continue
      else if (kind === 'nonlandPermanent') {
        if (isLand(c) || (summary.targetPermanentFilter && !matchesPermanentFilter(c, summary.targetPermanentFilter))) continue
      } else if (kind === 'permanent') {
        if (summary.targetPermanentFilter && !matchesPermanentFilter(c, summary.targetPermanentFilter)) continue
      } else if (!['land', 'artifact', 'enchantment', 'planeswalker'].includes(kind)) continue
      if (summary.targetWhere && !matchesObject(filterCtx, c, s, summary.targetWhere)) continue
      bfCards.push({ card: c, seatId: s.id })
    }
  }
  bfCards.sort((a, b) => {
    const aPrefer = harmful ? (a.seatId !== seat.id ? 0 : 1) : (a.seatId === seat.id ? 0 : 1)
    const bPrefer = harmful ? (b.seatId !== seat.id ? 0 : 1) : (b.seatId === seat.id ? 0 : 1)
    if (aPrefer !== bPrefer) return aPrefer - bPrefer
    return evaluatePermanentThreat(b.card, seats.find((s) => s.id === b.seatId))
      - evaluatePermanentThreat(a.card, seats.find((s) => s.id === a.seatId))
  })

  if (kind === 'creatureOrPlayer' || kind === 'any') {
    const orderedSeats = preferredSeatOrder(eligibleSeats)
    if (maxVariants <= 1) {
      if (bfCards.length > 0 && (!harmful || rng.next() < 0.65)) {
        const count = summary.targetCount ? Math.min(bfCards.length, Math.max(1, summary.targetCount.min ?? 1)) : 1
        return [{ targets: summary.targetCount ? { targetCardIds: bfCards.slice(0, count).map((e) => e.card.id) } : { targetCardId: bfCards[0].card.id }, suffix: `tgt-${bfCards[0].card.id}` }]
      }
      if (orderedSeats.length > 0) {
        return [{ targets: summary.targetCount ? { targetSeatIds: [orderedSeats[0].id] } : { targetSeatId: orderedSeats[0].id }, suffix: `seat-${orderedSeats[0].id}` }]
      }
      return bfCards.length > 0 ? [{ targets: { targetCardId: bfCards[0].card.id }, suffix: `tgt-${bfCards[0].card.id}` }] : []
    }
    const out = bfCards.slice(0, orderedSeats.length > 0 ? Math.max(1, maxVariants - 1) : maxVariants).map((e) => ({
      targets: summary.targetCount ? { targetCardIds: [e.card.id] } : { targetCardId: e.card.id }, suffix: `tgt-${e.card.id}`,
    }))
    for (const s of orderedSeats) {
      if (out.length >= maxVariants) break
      out.push({ targets: summary.targetCount ? { targetSeatIds: [s.id] } : { targetSeatId: s.id }, suffix: `seat-${s.id}` })
    }
    return out
  }
  if (summary.targetCount) {
    const min = Math.max(0, summary.targetCount.min ?? 1)
    if (bfCards.length < min) return []
    const count = min > 0 ? min : Math.min(bfCards.length, 1)
    const out = []
    for (let start = 0; start < Math.min(maxVariants, Math.max(1, bfCards.length - count + 1)); start += 1) {
      const ids = bfCards.slice(start, start + count).map((e) => e.card.id)
      const targets = { targetCardIds: ids, ...(typeof summary.targetDivideAmount === 'number' && ids.length > 0 ? { divisions: [summary.targetDivideAmount] } : {}) }
      out.push({ targets, suffix: `tgts-${ids.join('_')}` })
    }
    return out
  }
  return bfCards.slice(0, maxVariants).map((e) => ({ targets: { targetCardId: e.card.id }, suffix: `tgt-${e.card.id}` }))
}

export function pickInitialTargetsForSpell(seats, turnState, seat, card, summary, rng = createRng(1)) {
  const variants = pickInitialTargetVariantsForSpell(seats, turnState, seat, card, summary, rng, { maxVariants: 1 })
  return variants.length > 0 ? variants[0].targets : null
}

function matchesSimpleCostFilter(card, filter) {
  if (!filter || typeof filter !== 'object') return true
  if (Array.isArray(filter.anyOf) && filter.anyOf.length > 0) return filter.anyOf.some((sub) => matchesSimpleCostFilter(card, sub))
  const tl = card?.type_line ?? ''
  if (Array.isArray(filter.types) && filter.types.length > 0 && !filter.types.some((t) => new RegExp(`\\b${t}\\b`, 'i').test(tl))) return false
  if (Array.isArray(filter.not?.types) && filter.not.types.some((t) => new RegExp(`\\b${t}\\b`, 'i').test(tl))) return false
  if ((filter.subtype && !new RegExp(`\\b${filter.subtype}\\b`, 'i').test(tl)) || (filter.creatureType && !new RegExp(`\\b${filter.creatureType}\\b`, 'i').test(tl))) return false
  if (filter.hasColor && !(card?.colors ?? []).includes(filter.hasColor)) return false
  return !(filter.colorless === true && (card?.colors ?? []).length > 0)
}

export function getOpponentTargetedCardIdsOnStack(turnState, seatId) {
  const ids = new Set()
  const stack = turnState?.stack
  if (!Array.isArray(stack) || stack.length === 0) return ids
  const addId = (val) => {
    if (typeof val === 'string' && val.length > 0) ids.add(val)
  }
  const addList = (arr) => {
    if (Array.isArray(arr)) for (const item of arr) addId(typeof item === 'string' ? item : item?.cardId)
  }
  for (const obj of stack) {
    if (!obj || obj.controllerSeatId === seatId) continue
    addId(obj.targetCardId)
    addId(obj.secondTargetCardId)
    addList(obj.targetCardIds)
    addList(obj.targets)
    for (const inst of obj.instructions ?? []) {
      if (!inst || typeof inst !== 'object') continue
      addId(inst.targetCardId)
      addId(inst.secondTargetCardId)
      addId(inst.thirdTargetCardId)
      addList(inst.targetCardIds)
      addList(inst.secondTargetCardIds)
      addList(inst.targets)
    }
  }
  return ids
}

function scoreFodderCost(card, seat, zone, doomedCardIds = null) {
  if (zone === 'battlefield') {
    if (doomedCardIds?.has(card?.id)) return -25 + (card?.isToken ? -2 : 0)
    return evaluatePermanentThreat(card, seat) - (card?.isToken ? 2.5 : 0)
      + (seat?.commanderCard?.id === card?.id || seat?.partnerCommanderCard?.id === card?.id ? 20 : 0)
  }
  const rs = card?.rulesSpell
  if (zone === 'graveyard') {
    return (rs?.flashback || rs?.escapeCost || rs?.disturb || rs?.selfCastZone === 'graveyard' || card?.rulesKeywordAbilities?.unearth ? 10 : 0) + Number(card?.cmc ?? 0) * 0.2
  }
  return (rs?.flashback || rs?.madness || rs?.escapeCost || rs?.disturb) ? -2 : isLand(card) ? 0 : 2 + Number(card?.cmc ?? 0) * 0.3
}

export function buildAdditionalCostPayments(seat, sourceCardId, additionalCosts, { excludeIds = [], turnState = null } = {}) {
  if (!Array.isArray(additionalCosts) || additionalCosts.length === 0) return null
  const payments = []
  const usedIds = new Set([...(sourceCardId ? [sourceCardId] : []), ...excludeIds])
  const doomedIds = turnState ? getOpponentTargetedCardIdsOnStack(turnState, seat?.id) : null
  if (turnState?.step === 'declareBlockers') {
    for (const b of turnState.blockers ?? []) if (typeof b?.cardId === 'string') doomedIds.add(b.cardId)
  }
  for (const part of additionalCosts) {
    if (!part || typeof part !== 'object') { payments.push({}); continue }
    const zone = part.zone
    const count = Number.isSafeInteger(part.count) ? part.count : 0
    if (zone && count > 0) {
      const pool = zone === 'battlefield' ? (seat.battlefieldCards ?? []) : zone === 'hand' ? (seat.handCards ?? []) : zone === 'graveyard' ? (seat.graveyardCards ?? []) : []
      const eligible = pool.filter((c) => c && !usedIds.has(c.id)
        && !(part.kind === 'tapUntapped' && !isUntapped(c)) && !(part.kind === 'untapTapped' && isUntapped(c))
        && matchesSimpleCostFilter(c, part.filter))
      if (eligible.length < count) return null
      eligible.sort((a, b) => scoreFodderCost(a, seat, zone, doomedIds) - scoreFodderCost(b, seat, zone, doomedIds))
      const pickedIds = eligible.slice(0, count).map((c) => c.id)
      for (const id of pickedIds) usedIds.add(id)
      payments.push({ cardIds: pickedIds })
    } else {
      payments.push(zone && part.anyNumber === true ? { cardIds: [] } : {})
    }
  }
  return payments
}

const hasTargetDeclaration = (summary) => Boolean(summary?.targetKind || summary?.target?.kind || summary?.pairedTargetRequirements?.length)

function findAffordableXBreakpoints(seats, seat, costInput, { flags, extraGeneric, turnState, availableMana, allowZero, expand = false }) {
  const parsedCheck = typeof costInput === 'string' ? parseManaCostString(costInput, { extraGeneric }) : null
  const xCount = Math.max(1, parsedCheck?.xCount ?? 1)
  let bestX = 0
  for (let tryX = Math.min(16, Math.max(1, Math.floor(availableMana / xCount))); tryX >= 1; tryX -= 1) {
    if (solveManaForCost(seats, seat, costInput, { flags, extraGeneric, xValue: tryX, turnState }).canPay) { bestX = tryX; break }
  }
  if (bestX === 0) return allowZero ? [0] : []
  if (!expand || bestX < 3) return [bestX]
  const midX = Math.max(1, Math.floor(bestX / 2))
  return midX !== bestX ? [bestX, midX] : [bestX]
}

function checkSpellTiming(summary, canSorcery, stackEmpty, turnState) {
  if (!(summary?.speed === 'instant' || summary?.flash || canSorcery)) return false
  if ((summary?.targetKind ?? summary?.target?.kind) === 'spell' && stackEmpty) return false
  if (summary?.speed === 'instant' && !canSorcery && stackEmpty && !['declareAttackers', 'declareBlockers', 'endStep'].includes(turnState.step ?? '')) return false
  return true
}

export function planSpellCast({
  seats, turnState, seat, card, summary: initialSummary, manaCostInput: initialManaCostInput,
  sourceCardId = card?.id, extraGeneric = 0, free = false, flags = {}, requireTiming = false,
  canSorcery = false, stackEmpty = true, manaCostX = false, allowZeroXOverride = undefined,
  extraPayload = null, maxMana = null, rng = createRng(1),
}) {
  let summary = initialSummary
  let manaCostInput = initialManaCostInput ?? card?.mana_cost ?? ''
  const castOptions = { ...(extraPayload ?? {}), askTargetGroups: true }
  const availableMana = typeof maxMana === 'number' ? maxMana : estimateTotalAvailableMana(seats, seat, turnState)
  const affinityRed = free ? 0 : computeAffinityReduction(seat, summary)

  const roomFaces = (card ? getRoomDoorFaces(card) : null) ?? (summary?.roomFaces?.length ? summary.roomFaces : null)
  if (roomFaces) {
    let chosenDoor = -1
    for (let i = 0; i < roomFaces.length; i += 1) {
      const doorSummary = summary?.roomFaces?.[i] ?? summary
      if (requireTiming && !(doorSummary?.speed === 'instant' || doorSummary?.flash || canSorcery)) continue
      const doorCost = free ? '' : (card?.card_faces?.[i]?.mana_cost ?? roomFaces[i]?.mana_cost ?? manaCostInput)
      if (!free && !solveManaForCost(seats, seat, doorCost, { flags, extraGeneric, turnState }).canPay) continue
      chosenDoor = i; summary = doorSummary; manaCostInput = doorCost; break
    }
    if (chosenDoor < 0) return null
    castOptions.roomDoorIndex = chosenDoor
  } else if (Array.isArray(summary?.splitFaces) && summary.splitFaces.length > 0 && castOptions.splitFaceIndex === undefined) {
    let chosenIdx = -1
    for (let i = 0; i < summary.splitFaces.length; i += 1) {
      const half = summary.splitFaces[i]
      if (requireTiming && !(half?.speed === 'instant' || half?.flash || canSorcery)) continue
      const halfCost = free ? '' : (card?.card_faces?.[i]?.mana_cost ?? manaCostInput)
      if (!free && !solveManaForCost(seats, seat, halfCost, { flags, extraGeneric, turnState }).canPay) continue
      if (hasTargetDeclaration(half) && !half.targetGroups && pickInitialTargetsForSpell(seats, turnState, seat, card, half, rng) === null) continue
      chosenIdx = i; summary = half; manaCostInput = halfCost; break
    }
    if (chosenIdx < 0) return null
    castOptions.splitFaceIndex = chosenIdx
  } else if (Array.isArray(summary?.splitFaces) && Number.isSafeInteger(castOptions.splitFaceIndex)) {
    summary = summary.splitFaces[castOptions.splitFaceIndex] ?? summary
  }

  if (requireTiming && !checkSpellTiming(summary, canSorcery, stackEmpty, turnState)) return null

  const extraModeCosts = []
  if (Array.isArray(summary?.modes) && summary.modes.length > 0) {
    const minModes = castOptions.entwine === true ? summary.modes.length : Math.max(1, summary.modeCount?.min ?? 1)
    if (summary.modes.length < minModes) return null
    const pickedIndexes = []
    const modeTargets = {}
    for (let idx = 0; idx < summary.modes.length && pickedIndexes.length < minModes; idx += 1) {
      const mode = summary.modes[idx]
      if (!free && (summary.spree || summary.tiered) && mode?.cost) {
        const trial = mergeManaCosts(manaCostInput, [...extraModeCosts, mode.cost], { extraGeneric, genericReduction: affinityRed })
        if (!solveManaForCost(seats, seat, trial.cost, { flags, turnState }).canPay) continue
      }
      if (hasTargetDeclaration(mode) && !mode.targetGroups) {
        const modeSem = analyzeModeSemantics(card, mode, idx)
        const mtList = pickInitialTargetVariantsForSpell(seats, turnState, seat, card, mode, rng, {
          maxVariants: 1, polarityOverride: modeSem.polarity !== 'neutral' ? modeSem.polarity : null,
        })
        if (mtList.length === 0) continue
        modeTargets[idx] = mtList[0].targets
      }
      pickedIndexes.push(idx)
      if ((summary.spree || summary.tiered) && mode?.cost) extraModeCosts.push(mode.cost)
    }
    if (pickedIndexes.length < minModes) return null
    castOptions.modeIndexes = pickedIndexes
    if (Object.keys(modeTargets).length > 0) castOptions.modeTargets = modeTargets
  }

  if (Array.isArray(summary?.additionalCosts) && summary.additionalCosts.length > 0 && !castOptions.costs) {
    const payments = buildAdditionalCostPayments(seat, sourceCardId, summary.additionalCosts, { turnState })
    if (payments === null) return null
    castOptions.costs = { payments }
  }

  let xValue = 0
  const parsedCheck = typeof manaCostInput === 'string' ? parseManaCostString(manaCostInput, { extraGeneric }) : null
  if (manaCostX || (!free && (parsedCheck?.hasX || summary?.variableManaCost))) {
    const allowZero = allowZeroXOverride !== undefined ? Boolean(allowZeroXOverride) : Boolean(summary?.allowZeroX)
    if (free) xValue = allowZero ? 0 : 1
    else {
      const xs = findAffordableXBreakpoints(seats, seat, manaCostInput, { flags, extraGeneric, turnState, availableMana, allowZero, expand: false })
      if (xs.length === 0) return null
      xValue = xs[0]
    }
    castOptions.xValue = xValue
  }

  let manaPlan = []
  if (!free) {
    const useMerged = extraModeCosts.length > 0 || affinityRed > 0
    const effectiveCost = useMerged
      ? mergeManaCosts(manaCostInput, extraModeCosts, { extraGeneric: extraGeneric + xValue * Math.max(1, parsedCheck?.xCount ?? 1), genericReduction: affinityRed }).cost
      : manaCostInput
    const solved = useMerged
      ? solveManaForCost(seats, seat, effectiveCost, { flags, turnState })
      : solveManaForCost(seats, seat, manaCostInput, { flags, extraGeneric, xValue, turnState })
    if (!solved.canPay) return null
    manaPlan = solved.selections
  }

  let initialTargets = {}
  const skipsTargets = castOptions.overload === true || castOptions.morph === true || castOptions.disguise === true
  if (summary && !skipsTargets && !(Array.isArray(summary.modes) && summary.modes.length > 0)) {
    const variants = pickInitialTargetVariantsForSpell(seats, turnState, seat, card, summary, rng, {
      maxVariants: 1, kicked: castOptions.kicker === true || Boolean(castOptions.bargainSacrificeCardId),
    })
    if (variants.length === 0) return null
    initialTargets = variants[0].targets
  }
  return { summary, castOptions, initialTargets, manaPlan, xValue }
}

function enumerateModalSelections(seats, turnState, seat, card, summary, baseCostInput, {
  extraGeneric, affinityRed, flags, free, rng, maxVariants, forceAll = false,
}) {
  const modes = summary.modes ?? []
  const minModes = forceAll ? modes.length : Math.max(1, summary.modeCount?.min ?? 1)
  const maxModes = forceAll ? modes.length : Math.min(modes.length, summary.modeCount?.max ?? (summary.spree ? modes.length : minModes))
  const perModeTargets = modes.map((mode, idx) => {
    if (!hasTargetDeclaration(mode) || mode.targetGroups) return [{ targets: null, suffix: '' }]
    const modeSem = analyzeModeSemantics(card, mode, idx)
    return pickInitialTargetVariantsForSpell(seats, turnState, seat, card, mode, rng, {
      maxVariants: 2, polarityOverride: modeSem.polarity !== 'neutral' ? modeSem.polarity : null,
    })
  })

  const candidateIndexSets = []
  if (forceAll) candidateIndexSets.push(modes.map((_, idx) => idx))
  else {
    const addCombinations = (start, current, targetLen) => {
      if (candidateIndexSets.length >= maxVariants * 3) return
      if (current.length === targetLen) { candidateIndexSets.push(current); return }
      for (let i = start; i < modes.length; i += 1) {
        if (perModeTargets[i].length > 0) addCombinations(i + 1, [...current, i], targetLen)
      }
    }
    addCombinations(0, [], minModes)
    if (maxModes > minModes) {
      const safeModes = modes.map((m, idx) => ({ idx, sem: analyzeModeSemantics(card, m, idx) }))
        .filter(({ idx, sem }) => perModeTargets[idx].length > 0 && !(sem.isBoardWipe && sem.affectsOwnBoard && (seat.battlefieldCards?.length ?? 0) >= 3))
        .map((x) => x.idx)
      if (safeModes.length > minModes && safeModes.length <= maxModes) candidateIndexSets.unshift(safeModes)
      if (minModes === 1 && maxModes >= 2) addCombinations(0, [], 2)
    }
  }

  const results = []
  const seenKeys = new Set()
  for (const idxs of candidateIndexSets) {
    if (results.length >= maxVariants || idxs.some((i) => perModeTargets[i].length === 0)) continue
    const modeCosts = (summary.spree || summary.tiered) ? idxs.map((i) => modes[i]?.cost).filter(Boolean) : []
    let manaPlan = []
    if (!free) {
      const merged = mergeManaCosts(baseCostInput, modeCosts, { extraGeneric, genericReduction: affinityRed })
      const solved = solveManaForCost(seats, seat, merged.cost, { flags, turnState })
      if (!solved.canPay) continue
      manaPlan = solved.selections
    }
    const tvCap = idxs.length === 1 ? Math.min(2, perModeTargets[idxs[0]].length) : 1
    for (let tvIdx = 0; tvIdx < tvCap && results.length < maxVariants; tvIdx += 1) {
      const modeTargets = {}
      const suffixParts = [`m${idxs.join('+')}`]
      for (const mIdx of idxs) {
        const pick = perModeTargets[mIdx][idxs.length === 1 ? tvIdx : 0]
        if (pick?.targets) {
          modeTargets[mIdx] = pick.targets
          if (pick.suffix) suffixParts.push(pick.suffix)
        }
      }
      const suffix = suffixParts.join(':')
      if (seenKeys.has(suffix)) continue
      seenKeys.add(suffix)
      results.push({ modeIndexes: idxs, modeTargets: Object.keys(modeTargets).length > 0 ? modeTargets : undefined, manaPlan, suffix })
    }
  }
  return results
}

export function planSpellCastVariants({
  seats, turnState, seat, card, summary: initialSummary, manaCostInput: initialManaCostInput,
  sourceCardId = card?.id, extraGeneric = 0, free = false, flags = {}, requireTiming = false,
  canSorcery = false, stackEmpty = true, extraPayload = null, maxMana = null,
  maxVariants = 4, variantPrefix = '', rng = createRng(1),
}) {
  const baseManaCostInput = initialManaCostInput ?? card?.mana_cost ?? ''
  const availableMana = typeof maxMana === 'number' ? maxMana : estimateTotalAvailableMana(seats, seat, turnState)
  const faceEntries = []
  const roomFaces = (card ? getRoomDoorFaces(card) : null) ?? (initialSummary?.roomFaces?.length ? initialSummary.roomFaces : null)
  if (roomFaces && extraPayload?.roomDoorIndex === undefined) {
    for (let i = 0; i < roomFaces.length; i += 1) {
      faceEntries.push({
        summary: initialSummary?.roomFaces?.[i] ?? initialSummary,
        costInput: free ? '' : (card?.card_faces?.[i]?.mana_cost ?? roomFaces[i]?.mana_cost ?? baseManaCostInput),
        facePayload: { roomDoorIndex: i }, facePrefix: `door${i}`,
      })
    }
  } else if (Array.isArray(initialSummary?.splitFaces) && initialSummary.splitFaces.length > 0 && extraPayload?.splitFaceIndex === undefined && extraPayload?.fuse !== true) {
    for (let i = 0; i < initialSummary.splitFaces.length; i += 1) {
      faceEntries.push({
        summary: initialSummary.splitFaces[i],
        costInput: free ? '' : (card?.card_faces?.[i]?.mana_cost ?? baseManaCostInput),
        facePayload: { splitFaceIndex: i }, facePrefix: `half${i}`,
      })
    }
  } else {
    const subSummary = (Array.isArray(initialSummary?.splitFaces) && Number.isSafeInteger(extraPayload?.splitFaceIndex))
      ? (initialSummary.splitFaces[extraPayload.splitFaceIndex] ?? initialSummary) : initialSummary
    faceEntries.push({ summary: subSummary, costInput: baseManaCostInput, facePayload: {}, facePrefix: '' })
  }

  const variants = []
  const seenSuffixes = new Set()
  for (const { summary, costInput, facePayload, facePrefix } of faceEntries) {
    if (variants.length >= maxVariants || !summary) continue
    if (requireTiming && !checkSpellTiming(summary, canSorcery, stackEmpty, turnState)) continue

    const baseCastOptions = { ...(extraPayload ?? {}), ...facePayload, askTargetGroups: true }
    if (Array.isArray(summary.additionalCosts) && summary.additionalCosts.length > 0 && !baseCastOptions.costs) {
      const payments = buildAdditionalCostPayments(seat, sourceCardId, summary.additionalCosts, {
        excludeIds: baseCastOptions.bargainSacrificeCardId ? [baseCastOptions.bargainSacrificeCardId] : [],
        turnState,
      })
      if (payments === null) continue
      baseCastOptions.costs = { payments }
    }
    const affinityRed = free ? 0 : computeAffinityReduction(seat, summary)
    const prefixParts = [variantPrefix, facePrefix].filter(Boolean)

    if (Array.isArray(summary.modes) && summary.modes.length > 0) {
      const modalChoices = enumerateModalSelections(seats, turnState, seat, card, summary, costInput, {
        extraGeneric, affinityRed, flags, free, rng, maxVariants: Math.max(1, maxVariants - variants.length), forceAll: baseCastOptions.entwine === true,
      })
      for (const mc of modalChoices) {
        if (variants.length >= maxVariants) break
        const fullSuffix = [...prefixParts, mc.suffix].filter(Boolean).join(':') || 'base'
        if (seenSuffixes.has(fullSuffix)) continue
        seenSuffixes.add(fullSuffix)
        variants.push({
          summary, castOptions: { ...baseCastOptions, modeIndexes: mc.modeIndexes, ...(mc.modeTargets ? { modeTargets: mc.modeTargets } : {}) },
          initialTargets: {}, manaPlan: mc.manaPlan, xValue: 0, variantSuffix: fullSuffix,
        })
      }
      continue
    }

    const parsedCheck = typeof costInput === 'string' ? parseManaCostString(costInput, { extraGeneric }) : null
    const hasX = !free && (Boolean(parsedCheck?.hasX) || Boolean(summary.variableManaCost))
    const xBreakpoints = hasX
      ? findAffordableXBreakpoints(seats, seat, costInput, { flags, extraGeneric, turnState, availableMana, allowZero: Boolean(summary.allowZeroX), expand: true })
      : [0]
    if (xBreakpoints.length === 0) continue

    const skipsTargets = baseCastOptions.overload === true || baseCastOptions.morph === true || baseCastOptions.disguise === true
    const targetVariants = skipsTargets
      ? [{ targets: {}, suffix: 'notgt' }]
      : pickInitialTargetVariantsForSpell(seats, turnState, seat, card, summary, rng, {
          maxVariants: Math.max(1, maxVariants - variants.length),
          kicked: baseCastOptions.kicker === true || Boolean(baseCastOptions.bargainSacrificeCardId),
        })
    if (targetVariants.length === 0) continue

    for (const xVal of xBreakpoints) {
      if (variants.length >= maxVariants) break
      let manaPlan = []
      if (!free) {
        const effectiveCost = affinityRed > 0
          ? mergeManaCosts(costInput, null, { extraGeneric: extraGeneric + xVal * Math.max(1, parsedCheck?.xCount ?? 1), genericReduction: affinityRed }).cost
          : costInput
        const solved = affinityRed > 0
          ? solveManaForCost(seats, seat, effectiveCost, { flags, turnState })
          : solveManaForCost(seats, seat, costInput, { flags, extraGeneric, xValue: xVal, turnState })
        if (!solved.canPay) continue
        manaPlan = solved.selections
      }
      const perXTargetCap = xBreakpoints.length > 1 ? Math.min(2, targetVariants.length) : targetVariants.length
      for (const tv of targetVariants.slice(0, perXTargetCap)) {
        if (variants.length >= maxVariants) break
        const parts = [...prefixParts, ...(hasX ? [`x${xVal}`] : []), ...(tv.suffix && tv.suffix !== 'base' ? [tv.suffix] : [])]
        const fullSuffix = parts.join(':') || 'base'
        if (seenSuffixes.has(fullSuffix)) continue
        seenSuffixes.add(fullSuffix)
        variants.push({
          summary, castOptions: { ...baseCastOptions, ...(hasX ? { xValue: xVal } : {}) },
          initialTargets: tv.targets, manaPlan, xValue: xVal, variantSuffix: fullSuffix,
        })
      }
    }
  }
  return variants
}

export function pickTargetGroupAnswer(targetGroupChoice, seats, seatId, rng = createRng(1)) {
  const candidates = Array.isArray(targetGroupChoice?.candidates) ? targetGroupChoice.candidates : []
  const min = Math.max(0, Number(targetGroupChoice?.min ?? 1))
  const max = Math.min(candidates.length, Number(targetGroupChoice?.max ?? Math.max(1, min)))
  const count = max === 0 ? 0 : Math.max(min, Math.min(max, min > 0 ? min : (candidates.length > 0 ? 1 : 0)))
  const listKey = targetGroupChoice?.listKey

  const hostile = isHostilePrompt(targetGroupChoice?.prompt ?? targetGroupChoice?.label ?? '')
  const shuffled = rng.shuffle(candidates)
  if (Array.isArray(seats) && Number.isInteger(seatId) && shuffled.length > 1) {
    shuffled.sort((a, b) => {
      const aOwn = a?.seatId === seatId || a?.value?.seatId === seatId
      const bOwn = b?.seatId === seatId || b?.value?.seatId === seatId
      return (hostile ? (aOwn ? 1 : 0) : (aOwn ? 0 : 1)) - (hostile ? (bOwn ? 1 : 0) : (bOwn ? 0 : 1))
    })
  }
  const chosen = shuffled.slice(0, count)
  if (listKey === undefined) return chosen.length > 0 ? chosen[0].value : null

  const sorted = [...chosen].sort((l, r) => Number(l.value?.seatId !== undefined) - Number(r.value?.seatId !== undefined))
  const listed = (key) => sorted.flatMap((entry) => (entry.value?.[key] !== undefined ? [entry.value[key]] : []))
  const singleKey = listKey === 'cardIds' ? 'cardId' : listKey === 'seatIds' ? 'seatId' : 'stackObjectId'
  const seatIds = listed('seatId')
  const value = { [listKey]: listed(singleKey), ...(listKey === 'cardIds' && seatIds.length > 0 ? { seatIds } : {}) }
  if (typeof targetGroupChoice.divideAmount === 'number' && sorted.length >= 2) {
    const base = Math.floor(targetGroupChoice.divideAmount / sorted.length)
    const remainder = targetGroupChoice.divideAmount - base * sorted.length
    value.divisions = sorted.map((_, idx) => base + (idx === 0 ? remainder : 0))
  }
  return value
}

export function applyTargetGroupToPayload(payload, targetGroupChoice, groupValue) {
  if (targetGroupChoice?.modeIndex === undefined) {
    return { ...payload, targetGroups: [...(payload.targetGroups ?? []), groupValue] }
  }
  const modeTargets = { ...(payload.modeTargets ?? {}) }
  const existing = modeTargets[targetGroupChoice.modeIndex]?.targetGroups ?? []
  modeTargets[targetGroupChoice.modeIndex] = { ...(modeTargets[targetGroupChoice.modeIndex] ?? {}), targetGroups: [...existing, groupValue] }
  return { ...payload, modeTargets }
}
