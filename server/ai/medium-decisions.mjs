// Multiplayer Commander threat assessment and semantic `EffectDecision` /
// pending-choice refinement for the Medium ('medium') tactical AI policy (#29).

import { createRng } from './rng.mjs'
import { estimateTotalAvailableMana, parseManaCostString, solveManaForCost } from './mana-solver.mjs'
import {
  getEffectivePower, getEffectiveToughness, hasKeyword, isArtifact,
  isCreature, isEnchantment, isHostilePrompt, isLand, isPlaneswalker, isUntapped,
} from './ai-card-helpers.mjs'
import { analyzeCardSemantics, analyzeModeSemantics } from './card-semantics.mjs'
import { evaluateHandCardValue, evaluatePermanentThreat } from './heuristics-policy.mjs'
import { getExistingCommanderDamage, getPoisonCounters, isCommanderCard } from './combat-solver.mjs'

const COLOR_SYM_TO_NAME = { W: 'white', U: 'blue', B: 'black', R: 'red', G: 'green', C: 'colorless' }
const BASIC_LAND_COLORS = [
  ['Plains', 'white'], ['Island', 'blue'], ['Swamp', 'black'], ['Mountain', 'red'], ['Forest', 'green'], ['Wastes', 'colorless'],
]
const KNOWN_BASIC_NAMES = new Map([
  ['plains', 'white'], ['snow-covered plains', 'white'],
  ['island', 'blue'], ['snow-covered island', 'blue'],
  ['swamp', 'black'], ['snow-covered swamp', 'black'],
  ['mountain', 'red'], ['snow-covered mountain', 'red'],
  ['forest', 'green'], ['snow-covered forest', 'green'],
  ['wastes', 'colorless'],
])

export function getProducedColorsForPermanent(card) {
  const colors = new Set()
  if (!card) return colors
  for (const c of card.landManaOptions ?? []) if (typeof c === 'string') colors.add(c)
  for (const opt of card.landManaAbilityOptions ?? []) {
    for (const c of opt?.colors ?? []) if (typeof c === 'string') colors.add(c)
    if (opt?.manaChoice === 'color' || opt?.manaChoice === 'commanderColor') {
      for (const c of ['white', 'blue', 'black', 'red', 'green']) colors.add(c)
    }
  }
  if (typeof card.basicLandManaColor === 'string') colors.add(card.basicLandManaColor)
  const tl = String(card.type_line ?? '')
  for (const [sub, col] of BASIC_LAND_COLORS) if (new RegExp(`\\b${sub}\\b`, 'i').test(tl)) colors.add(col)
  const lowerName = String(card.name ?? '').trim().toLowerCase()
  if (KNOWN_BASIC_NAMES.has(lowerName)) colors.add(KNOWN_BASIC_NAMES.get(lowerName))

  const text = [card.oracle_text ?? '', ...(card.card_faces ?? []).map((f) => f?.oracle_text ?? '')].join('\n')
  if (/\badd one mana of any (?:color|type)\b|\bmana of any color\b/i.test(text)) {
    for (const c of ['white', 'blue', 'black', 'red', 'green']) colors.add(c)
  }
  for (const m of text.matchAll(/\bAdd\b[^\n.]*?\{([WUBRGC])\}/gi)) {
    const mapped = COLOR_SYM_TO_NAME[m[1].toUpperCase()]
    if (mapped) colors.add(mapped)
  }
  for (const group of analyzeCardSemantics(card).landManaProductions ?? []) {
    for (const sym of group ?? []) {
      const mapped = COLOR_SYM_TO_NAME[String(sym).toUpperCase()]
      if (mapped) colors.add(mapped)
    }
  }
  return colors
}

function countSeatManaSources(seat) {
  let count = 0
  for (const c of seat?.battlefieldCards ?? []) {
    if (c.isFlipped) continue
    if (isLand(c) || (c.landManaOptions?.length ?? 0) > 0 || (c.landManaAbilityOptions?.length ?? 0) > 0
      || (c.landActivatedAbilities ?? []).some((a) => a?.manaAbility === true)
      || (/\bAdd \{/i.test(c.oracle_text ?? '') && (isArtifact(c) || isCreature(c) || isEnchantment(c)))) {
      count += 1
    }
  }
  return count
}

function getMaxCommanderDamageFromOpponent(mySeat, opp) {
  if (!mySeat || !opp) return 0
  let maxDmg = 0
  const candidates = [opp.commanderCard, opp.partnerCommanderCard, ...(opp.battlefieldCards ?? []).filter((c) => isCommanderCard(c, opp))].filter(Boolean)
  for (const cmdr of candidates) maxDmg = Math.max(maxDmg, getExistingCommanderDamage(mySeat, cmdr, opp))
  const cd = mySeat.commanderDamage
  if (cd && typeof cd === 'object' && !Array.isArray(cd)) {
    for (const [k, v] of Object.entries(cd)) {
      if (k === String(opp.id) || k.startsWith(`${opp.id}:`)) {
        if (typeof v === 'number') maxDmg = Math.max(maxDmg, v)
        else if (v && typeof v === 'object') {
          for (const sub of Object.values(v)) if (typeof sub === 'number') maxDmg = Math.max(maxDmg, sub)
        }
      }
    }
  }
  return maxDmg
}

export function computeOpponentThreatScores(seats, turnState, mySeatId) {
  void turnState
  const scores = new Map()
  if (!Array.isArray(seats)) return scores
  const mySeat = seats.find((s) => s.id === mySeatId) ?? null
  const opponents = seats.filter((s) => s.occupied !== false && !s.isEliminated && s.id !== mySeatId)
  if (opponents.length === 0) return scores

  const myManaSources = countSeatManaSources(mySeat)
  const myHandCount = mySeat?.handCount ?? mySeat?.handCards?.length ?? 0
  const myPoison = getPoisonCounters(mySeat)
  const myAttackPower = (mySeat?.battlefieldCards ?? [])
    .filter((c) => isCreature(c) && !hasKeyword(c, 'Defender'))
    .reduce((sum, c) => sum + getEffectivePower(c), 0)

  const rawById = new Map()
  for (const opp of opponents) {
    let raw = 4.0
    const bf = opp.battlefieldCards ?? []
    let hasPoisonThreatOnBoard = false
    let commanderOnBoard = false
    for (const c of bf) {
      if (c.isFlipped) { raw += 2.2; continue }
      if (isLand(c)) continue
      raw += evaluatePermanentThreat(c, opp) + (isPlaneswalker(c) ? 3.5 : 0)
      if (isCommanderCard(c, opp)) { raw += 4.0; commanderOnBoard = true }
      const sem = analyzeCardSemantics(c)
      if (sem.isCardDraw || sem.isSacOutlet || sem.isRecursion || /\bwhenever\b|\bat the beginning of\b/i.test(c.oracle_text ?? '')) raw += 2.2
      if (hasKeyword(c, 'Infect') || hasKeyword(c, 'Toxic') || hasKeyword(c, 'Poisonous') || /\bproliferate\b|\bpoison counter/i.test(c.oracle_text ?? '')) {
        hasPoisonThreatOnBoard = true; raw += 3.5
      }
    }

    const oppManaSources = countSeatManaSources(opp)
    if (!commanderOnBoard) {
      for (const [cmdr, taxCount] of [[opp.commanderCard, Number(opp.commanderCount ?? 0)], [opp.partnerCommanderCard, Number(opp.partnerCount ?? 0)]]) {
        if (!cmdr) continue
        const cmdrCost = Number(cmdr.cmc ?? 4) + taxCount * 2
        if (taxCount <= 1 && oppManaSources >= cmdrCost - 1) raw += 2.5 + (analyzeCardSemantics(cmdr).estimatedImpact >= 6 ? 2.5 : 0)
      }
    }
    const cmdrDmgToMe = getMaxCommanderDamageFromOpponent(mySeat, opp)
    if (cmdrDmgToMe >= 12) raw += 18 + (cmdrDmgToMe - 12) * 3.0
    else if (cmdrDmgToMe >= 7) raw += 4 + (cmdrDmgToMe - 6) * 1.2

    if (myPoison >= 6 && hasPoisonThreatOnBoard) raw += 20 + (myPoison - 6) * 4.5
    const oppPoison = getPoisonCounters(opp)
    if (oppPoison >= 6) raw += 15 + (oppPoison - 6) * 4.0

    raw += Math.max(0, oppManaSources - myManaSources) * 2.4 + oppManaSources * 0.55
    const oppHandCount = opp.handCount ?? opp.handCards?.length ?? 0
    raw += Math.max(0, oppHandCount - myHandCount) * 1.8 + oppHandCount * 0.45

    const oppLife = Number(opp.lifeTotal ?? 40)
    const oppUntappedBlockers = bf.filter((c) => isCreature(c) && isUntapped(c)).length
    if (oppLife <= 6 || (myAttackPower > 0 && myAttackPower >= oppLife && oppUntappedBlockers === 0)) raw += 24
    else if (oppLife <= 12) raw += 14 + (12 - oppLife) * 1.3
    else if (oppLife <= 18 && myAttackPower >= Math.ceil(oppLife / 2)) raw += 5
    rawById.set(opp.id, raw)
  }

  const sorted = [...rawById.entries()].sort((a, b) => b[1] - a[1])
  const leaderId = sorted[0]?.[0] ?? null
  const hasClearArchenemy = opponents.length >= 2 && (sorted[0]?.[1] ?? 0) >= (sorted[1]?.[1] ?? 0) * 1.25 + 5
  for (const [oppId, rawVal] of rawById.entries()) {
    scores.set(oppId, Math.max(1, Math.min(100, Number((rawVal + (hasClearArchenemy && oppId === leaderId ? 9 : 0)).toFixed(2)))))
  }
  return scores
}

export function getThreatScoreForSeat(opponentThreatScores, seatId) {
  if (!opponentThreatScores) return 0
  if (opponentThreatScores instanceof Map) return Number(opponentThreatScores.get(seatId) ?? 0)
  if (typeof opponentThreatScores === 'object') return Number(opponentThreatScores[seatId] ?? 0)
  return 0
}

export function hasGraveyardValue(card) {
  if (!card) return false
  const rs = card.rulesSpell
  if (rs?.flashback || rs?.disturb || rs?.escapeCost || rs?.retrace || rs?.jumpStart
    || rs?.aftermathCost || rs?.selfCastZone === 'graveyard' || rs?.graveyardCastPermitted) {
    return true
  }
  const kw = card.rulesKeywordAbilities
  if (kw?.unearth || kw?.embalm || kw?.eternalize || kw?.encore) return true
  for (const kwName of ['Flashback', 'Disturb', 'Unearth', 'Escape', 'Retrace', 'Jump-start', 'Aftermath', 'Embalm', 'Eternalize', 'Encore', 'Madness']) {
    if (hasKeyword(card, kwName)) return true
  }
  const text = [
    card.oracle_text ?? '',
    ...(Array.isArray(card.card_faces) ? card.card_faces.map((f) => f?.oracle_text ?? '') : []),
  ].join('\n')
  return /\b(?:Flashback|Disturb|Unearth|Escape|Retrace|Jump-start|Embalm|Eternalize|Encore)\b/i.test(text)
    || /\bcast (?:this card|it) from your graveyard\b/i.test(text)
}

export function analyzeSeatManaContext(seats, turnState, seat) {
  const bf = seat?.battlefieldCards ?? []
  const hand = seat?.handCards ?? []
  const landCount = bf.filter((c) => !c.isFlipped && isLand(c)).length
  const landsInHand = hand.filter((c) => isLand(c) || /\bLand\b/i.test(c?.card_faces?.[1]?.type_line ?? '')).length
  const totalLands = landCount + landsInHand
  const availableMana = estimateTotalAvailableMana(seats, seat, turnState)

  const colorSourceCounts = new Map([
    ['white', 0], ['blue', 0], ['black', 0], ['red', 0], ['green', 0], ['colorless', 0],
  ])
  const producibleColors = new Set()
  for (const [col, amt] of Object.entries(seat?.manaCounters ?? {})) {
    if (Number(amt) > 0) {
      producibleColors.add(col)
      colorSourceCounts.set(col, (colorSourceCounts.get(col) ?? 0) + Number(amt))
    }
  }
  for (const c of bf) {
    if (c.isFlipped) continue
    for (const col of getProducedColorsForPermanent(c)) {
      producibleColors.add(col)
      colorSourceCounts.set(col, (colorSourceCounts.get(col) ?? 0) + 1)
    }
  }

  const pipDemandByColor = new Map()
  const maxSingleCardPips = new Map()
  const playableSpells = []

  const considerSpellCard = (card, extraTax = 0, sourceZone = 'hand') => {
    if (!card || (isLand(card) && !card.rulesSpell)) return
    const costStr = card.mana_cost ?? card.card_faces?.[0]?.mana_cost ?? ''
    const parsed = parseManaCostString(costStr, { extraGeneric: extraTax })
    const totalCost = Object.values(parsed.cost).reduce((s, v) => (typeof v === 'number' ? s + v : s), 0)
      + parsed.hybridChoices.length
    for (const [col, amt] of Object.entries(parsed.cost)) {
      if (col === 'generic' || col === 'snow' || amt <= 0) continue
      pipDemandByColor.set(col, (pipDemandByColor.get(col) ?? 0) + amt)
      if (amt > (maxSingleCardPips.get(col) ?? 0)) maxSingleCardPips.set(col, amt)
    }
    if (card.rulesSpell || sourceZone === 'commander') {
      playableSpells.push({ card, cost: totalCost || Number(card.cmc ?? 0) + extraTax, parsedCost: parsed.cost, sourceZone })
    }
  }

  for (const h of hand) considerSpellCard(h, 0, 'hand')
  for (const [cmdr, rawCnt] of [[seat?.commanderCard, seat?.commanderCount], [seat?.partnerCommanderCard, seat?.partnerCount]]) {
    if (cmdr) considerSpellCard(cmdr, 2 * Math.max(Number(rawCnt ?? 0), Number(seat?.commanderCastCounts?.[cmdr.id] ?? 0), Number(cmdr.battlefieldExits ?? 0)), 'commander')
  }

  const missingColors = new Set()
  for (const [col, demand] of pipDemandByColor.entries()) {
    if (demand > 0 && !producibleColors.has(col)) missingColors.add(col)
  }

  const myBoardThreat = bf
    .filter((c) => !isLand(c))
    .reduce((sum, c) => sum + evaluatePermanentThreat(c, seat), 0)
  const myLife = Number(seat?.lifeTotal ?? 40)
  const myBlockerCount = bf.filter((c) => isCreature(c) && isUntapped(c)).length

  let maxOppBoardThreat = 0
  let totalOppBoardThreat = 0
  let oppLethalBoard = false
  for (const opp of seats ?? []) {
    if (opp.occupied === false || opp.isEliminated || opp.id === seat?.id) continue
    const oppBf = opp.battlefieldCards ?? []
    const oppThreat = oppBf.filter((c) => !isLand(c)).reduce((s, c) => s + evaluatePermanentThreat(c, opp), 0)
    if (oppThreat > maxOppBoardThreat) maxOppBoardThreat = oppThreat
    totalOppBoardThreat += oppThreat
    const oppCreatures = oppBf.filter((c) => isCreature(c) && !hasKeyword(c, 'Defender'))
    const sortedPow = oppCreatures.map((c) => getEffectivePower(c)).sort((a, b) => b - a)
    const unblockedEstimate = sortedPow.slice(myBlockerCount).reduce((s, p) => s + p, 0)
    if (unblockedEstimate >= myLife && myLife > 0) oppLethalBoard = true
  }

  return {
    landCount, landsInHand, totalLands, availableMana, producibleColors, colorSourceCounts,
    pipDemandByColor, maxSingleCardPips, missingColors, playableSpells,
    myBoardThreat, maxOppBoardThreat, totalOppBoardThreat, oppLethalBoard,
  }
}

function resolveOptionCard(opt, seats) {
  if (!opt) return null
  const ownerSeat = seats.find((s) => s.id === opt.seatId) ?? null
  if (opt.card && typeof opt.card === 'object') return { card: opt.card, zone: opt.zone ?? 'unknown', ownerSeat }
  if (opt.spellCard && typeof opt.spellCard === 'object') return { card: opt.spellCard, zone: opt.zone ?? 'effect', ownerSeat }

  for (const [zone, list] of [['battlefield', ownerSeat?.battlefieldCards], ['hand', ownerSeat?.handCards], ['graveyard', ownerSeat?.graveyardCards], ['exile', ownerSeat?.exileCards], ['library', ownerSeat?.mainDeck], ['sideboard', ownerSeat?.sideboardCards]]) {
    const hit = (list ?? []).find((c) => c?.id === opt.id)
    if (hit) return { card: hit, zone, ownerSeat }
  }
  for (const s of seats) {
    if (s.id === ownerSeat?.id) continue
    for (const [zone, list] of [['battlefield', s.battlefieldCards], ['graveyard', s.graveyardCards], ['exile', s.exileCards]]) {
      const hit = (list ?? []).find((c) => c?.id === opt.id)
      if (hit) return { card: hit, zone, ownerSeat: s }
    }
  }
  const name = opt.cardName ?? opt.name ?? ''
  const basicColor = KNOWN_BASIC_NAMES.get(String(name).trim().toLowerCase())
  return {
    card: {
      id: opt.id, name,
      ...(opt.type_line ? { type_line: opt.type_line } : basicColor ? { type_line: `Basic Land — ${name}` } : {}),
      ...(opt.oracle_text ? { oracle_text: opt.oracle_text } : {}),
      ...(opt.mana_cost ? { mana_cost: opt.mana_cost } : {}),
      ...(Number.isFinite(opt.cmc ?? opt.manaValue) ? { cmc: Number(opt.cmc ?? opt.manaValue) } : {}),
      ...(opt.power !== undefined ? { power: String(opt.power), toughness: String(opt.toughness ?? Math.max(1, Number(opt.power))) } : {}),
    },
    zone: 'library',
    ownerSeat,
  }
}

function selectConstrainedBestSubset(scoredEntries, decision, desiredCount) {
  const min = Math.max(0, Number(decision.min ?? 0))
  const max = Math.min(scoredEntries.length, Number(decision.max ?? scoredEntries.length))
  const exactOrZero = typeof decision.exactOrZero === 'number' ? decision.exactOrZero : null

  const candidateCounts = []
  if (exactOrZero !== null) {
    if (desiredCount > 0 && exactOrZero <= max) candidateCounts.push(exactOrZero)
    if (min === 0) candidateCounts.push(0)
    if (desiredCount === 0 && exactOrZero <= max && !candidateCounts.includes(exactOrZero)) candidateCounts.push(exactOrZero)
  } else {
    const clamped = Math.max(min, Math.min(max, desiredCount))
    for (let k = clamped; k >= min; k -= 1) candidateCounts.push(k)
    for (let k = clamped + 1; k <= max; k += 1) candidateCounts.push(k)
  }

  for (const targetCount of candidateCounts) {
    if (targetCount === 0) return []
    const chosen = []
    const usedSeats = new Set()
    const usedNames = new Set()
    const usedMvs = new Set()
    let nodes = 0
    const MAX_NODES = 1600

    const dfs = (startIdx, totalPow, totalMv, lockedSeatId) => {
      if (chosen.length === targetCount) return true
      if (nodes > MAX_NODES || scoredEntries.length - startIdx < targetCount - chosen.length) return false
      for (let i = startIdx; i < scoredEntries.length; i += 1) {
        nodes += 1
        if (nodes > MAX_NODES) return false
        const { opt, card } = scoredEntries[i]
        const pow = Number(opt.power ?? (card ? getEffectivePower(card) : 0))
        const mv = Number(opt.manaValue ?? card?.cmc ?? 0)
        const nameKey = String(opt.cardName ?? opt.name ?? card?.name ?? '').toLowerCase()

        if (decision.distinctSeats && usedSeats.has(opt.seatId)) continue
        if (decision.sameSeat && lockedSeatId !== null && opt.seatId !== lockedSeatId) continue
        if (typeof decision.maxTotalPower === 'number' && totalPow + pow > decision.maxTotalPower) continue
        if (typeof decision.maxTotalManaValue === 'number' && totalMv + mv > decision.maxTotalManaValue) continue
        if (decision.differentNames && usedNames.has(nameKey)) continue
        if (decision.differentManaValues && usedMvs.has(mv)) continue

        chosen.push(opt.id)
        if (decision.distinctSeats) usedSeats.add(opt.seatId)
        if (decision.differentNames) usedNames.add(nameKey)
        if (decision.differentManaValues) usedMvs.add(mv)

        if (dfs(i + 1, totalPow + pow, totalMv + mv, lockedSeatId ?? opt.seatId)) return true

        chosen.pop()
        if (decision.distinctSeats) usedSeats.delete(opt.seatId)
        if (decision.differentNames) usedNames.delete(nameKey)
        if (decision.differentManaValues) usedMvs.delete(mv)
      }
      return false
    }

    if (dfs(0, 0, 0, null)) return chosen
  }
  return null
}

function scoreTutorOption(card, sem, manaCtx) {
  const cmc = Number(card?.cmc ?? sem.inferredCmc ?? 0)
  const isLandCard = Boolean(sem.isLandCard || isLand(card))
  const manaScrewed = manaCtx.landCount < 4 && (manaCtx.landsInHand === 0 || manaCtx.missingColors.size > 0)
  const boardDeficit = manaCtx.maxOppBoardThreat - manaCtx.myBoardThreat
  const behindOnBoard = manaCtx.oppLethalBoard
    || (manaCtx.maxOppBoardThreat >= 12 && boardDeficit >= 6)
    || boardDeficit >= 10

  const producedColors = isLandCard ? getProducedColorsForPermanent(card) : new Set()
  let fixesMissingColor = false
  for (const col of producedColors) {
    if (manaCtx.missingColors.has(col)) fixesMissingColor = true
  }

  // 1. Overwhelming opponent board -> prioritize castable board wipe or spot removal
  if (behindOnBoard) {
    if (sem.isBoardWipe) {
      const castableSoon = cmc <= Math.max(4, manaCtx.availableMana + 1)
      return (castableSoon ? 120 : 88) + (sem.affectsOpponentsOnly ? 12 : 0)
    }
    if (sem.isSpotRemoval) {
      const castableNow = cmc <= Math.max(2, manaCtx.availableMana + 1)
      return castableNow ? 86 - cmc : 62
    }
  }

  // 2. Early game / mana-screwed -> prioritize needed land or castable ramp
  if (manaScrewed) {
    if (isLandCard) {
      const entersTapped = /\benters(?: the battlefield)? tapped\b/i.test(card?.oracle_text ?? '')
      return 106 + (fixesMissingColor ? 24 : 0) + (entersTapped ? -5 : 6)
    }
    if (sem.isRamp && cmc <= Math.max(3, manaCtx.availableMana + 1)) {
      return 98 + (cmc <= manaCtx.availableMana ? 8 : 0) - cmc * 1.5
    }
  }

  // 3. Stable or ahead -> highest-impact castable threat, card draw, or ramp
  if (isLandCard) {
    if (manaCtx.totalLands >= 5) return 8
    return 44 + (fixesMissingColor ? 20 : 0)
  }

  let score = 35 + sem.estimatedImpact * 5.0
  if (sem.isBoardWipe && manaCtx.myBoardThreat > manaCtx.maxOppBoardThreat + 4 && !sem.affectsOpponentsOnly) {
    // Symmetric backup sweeper while winning is lower priority than immediate threats/draw
    score -= 22
  }
  if (sem.isCardDraw) score += (manaCtx.playableSpells.length <= 2 ? 16 : 10)
  if (sem.isThreat) score += 12 + Math.min(12, cmc * 1.6)
  if (sem.isRamp) score += (manaCtx.totalLands <= 5 ? 14 : 2)
  if (sem.isCounterspell && manaCtx.myBoardThreat >= manaCtx.maxOppBoardThreat && manaCtx.myBoardThreat >= 6) {
    score += 14
  }

  // Prefer cards we can actually cast on curve
  if (cmc <= manaCtx.availableMana) score += 12
  else if (cmc <= manaCtx.availableMana + 1) score += 7
  else if (cmc > manaCtx.availableMana + 2) score -= (cmc - manaCtx.availableMana - 1) * 8

  return score
}

function refineInspectionMedium(seat, action, manaCtx, failedActionKeys) {
  const pending = seat?.pendingInspection
  const mode = pending?.mode
  if (mode !== 'scry' && mode !== 'surveil') return action
  const cards = Array.isArray(pending.cards) ? pending.cards : []
  if (cards.length === 0) return action

  const binDest = mode === 'surveil' ? 'graveyard' : 'bottom'
  const scoredTop = []
  const placements = cards.map((c, idx) => {
    const landCard = Boolean(c.isLand || isLand(c))
    if (mode === 'surveil' && !landCard && hasGraveyardValue(c)) return 'graveyard'
    if (landCard) {
      if (manaCtx.totalLands <= 3) { scoredTop.push({ idx, prio: 100 }); return 'top' }
      if (manaCtx.totalLands >= 5) return binDest
      if (manaCtx.landsInHand === 0 && manaCtx.playableSpells.some((sp) => sp.cost >= 5)) {
        scoredTop.push({ idx, prio: 70 }); return 'top'
      }
      return binDest
    }
    const cmc = Number(c.cmc ?? 2)
    if (manaCtx.totalLands <= 2 && manaCtx.landsInHand === 0 && cmc >= 4) return binDest
    if (manaCtx.totalLands >= 6 && cmc <= 1 && !analyzeCardSemantics(c).isSpotRemoval && !analyzeCardSemantics(c).isCardDraw) return binDest
    scoredTop.push({ idx, prio: 80 - Math.abs(cmc - Math.min(5, manaCtx.totalLands + 1)) * 5 })
    return 'top'
  })

  scoredTop.sort((a, b) => b.prio - a.prio)
  const topSet = new Set(scoredTop.map((e) => e.idx))
  const choiceOrder = [...scoredTop.map((e) => e.idx), ...cards.map((_, i) => i).filter((i) => !topSet.has(i))]
  const refinedKey = `inspection:${mode}:${placements.join(',')}`
  return failedActionKeys?.has(refinedKey) ? action : { ...action, actionKey: refinedKey, payload: { placements, choiceOrder } }
}

function refineLandcyclingMedium(seat, action, manaCtx, failedActionKeys) {
  const lc = seat?.pendingLandcycling
  const cards = Array.isArray(lc?.cards) ? lc.cards : []
  if (cards.length <= 1) return action
  const scored = cards.filter((c) => !failedActionKeys?.has(`landcycling:${c.id}`)).map((c) => {
    let score = 10 + (!/\benters(?: the battlefield)? tapped\b/i.test(c.oracle_text ?? '') ? 8 : 0)
    for (const col of getProducedColorsForPermanent(c)) {
      if (manaCtx.missingColors.has(col)) score += 35
      score += Math.min(12, (manaCtx.pipDemandByColor.get(col) ?? 0) * 3)
    }
    return { card: c, score }
  }).sort((a, b) => b.score - a.score)
  if (scored.length === 0) return action
  const best = scored[0].card
  return { ...action, actionKey: `landcycling:${best.id}`, payload: { cardId: best.id, declineSearch: false }, label: `Choose ${best.name} for ${lc.keyword ?? 'search'}` }
}

export function scoreMandatoryCandidateMedium(seats, turnState, seat, action, options = {}) {
  void turnState
  const manaCtx = options.manaCtx ?? analyzeSeatManaContext(seats, turnState, seat)
  if (action.kind === 'cast-offer' || action.kind === 'cast-discover' || action.kind === 'cast-cascade') {
    const card = (seat.handCards ?? []).find((c) => c.id === action.cardId)
      ?? seat.pendingDiscover?.card
      ?? seat.pendingCascade?.card
      ?? seat.pendingRulesChoice?.decision?.options?.find((o) => o.id === action.cardId)?.spellCard
      ?? { id: action.cardId, name: action.cardName }
    const sem = analyzeCardSemantics(card)
    if (sem.isBoardWipe && !sem.affectsOpponentsOnly && manaCtx.myBoardThreat > manaCtx.maxOppBoardThreat + 2) {
      return 940
    }
    return 1045 + sem.estimatedImpact * 3
  }
  if (action.payload?.value === 'decline' || action.kind === 'resolve-discover' || action.kind === 'resolve-cascade') {
    return 1005
  }
  return 1000
}

export function refineDecisionActionMedium(seats, turnState, seat, action, options = {}) {
  if (!seat || !action) return action
  const failedActionKeys = options.failedActionKeys ?? null
  const rng = options.rng ?? createRng(1)
  const opponentThreatScores = options.opponentThreatScores ?? computeOpponentThreatScores(seats, turnState, seat.id)
  const manaCtx = options.manaCtx ?? analyzeSeatManaContext(seats, turnState, seat)

  if (action.kind === 'resolve-inspection' && seat.pendingInspection) {
    return refineInspectionMedium(seat, action, manaCtx, failedActionKeys)
  }
  if (action.kind === 'resolve-landcycling' && seat.pendingLandcycling) {
    return refineLandcyclingMedium(seat, action, manaCtx, failedActionKeys)
  }
  if (action.kind === 'resolve-ward-payment' && action.payload === true) {
    const topSpell = (turnState?.stack ?? []).at(-1)
    const targetsSelf = topSpell?.targets?.some((t) =>
      (seat.battlefieldCards ?? []).some((c) => c.id === t?.cardId))
    if (targetsSelf && topSpell?.controllerSeatId === seat.id && !failedActionKeys?.has('ward:decline:redirected')) {
      return { ...action, payload: false, manaPlan: undefined, actionKey: 'ward:decline:redirected' }
    }
    return action
  }

  const pending = seat.pendingRulesChoice
  const decision = pending?.decision
  if (!decision) return action
  const prompt = String(decision.prompt ?? '')
  const basePrefix = typeof action.actionKey === 'string' && action.actionKey.includes('::')
    ? action.actionKey.split('::')[0]
    : `decision:${decision.type}:${prompt.slice(0, 50)}`

  // 1. chooseObjects: Library Tutor vs Self-Loss vs Beneficial vs Hostile
  if (decision.type === 'chooseObjects' && Array.isArray(decision.options) && decision.options.length > 0) {
    const resolved = decision.options.map((opt) => {
      const info = resolveOptionCard(opt, seats)
      return { opt, card: info.card, zone: info.zone, ownerSeat: info.ownerSeat, sem: analyzeCardSemantics(info.card) }
    })
    const isLibraryTutor = /\b(?:search (?:your|their|a) library|from your library)\b/i.test(prompt)
      || resolved.every((r) => r.zone === 'library')
    const isSelfLoss = !isLibraryTutor
      && /\b(?:discard|sacrifice|exile .* from your hand|put .* on the bottom|return .* you control to .* hand)\b/i.test(prompt)
    const isBeneficial = !isLibraryTutor && !isSelfLoss && (
      /\b(?:from (?:your|a) graveyard to (?:the battlefield|your hand)|put .* onto the battlefield|put .* \+1\/\+1 counter|gains? (?:indestructible|hexproof|flying|lifelink|haste)|gets? \+\d+|copy|clone|regenerate|untap)\b/i.test(prompt)
      || (resolved.every((r) => r.opt.seatId === seat.id) && !/\b(?:destroy|exile|damage|sacrifice|discard|lose)\b/i.test(prompt))
    )
    const isHostile = !isLibraryTutor && !isSelfLoss && !isBeneficial

    const fixedDmgMatch = prompt.match(/\bdeals?\s+(\d+)\s+damage\b/i)
    const fixedDamage = fixedDmgMatch ? Number(fixedDmgMatch[1]) : null
    const isTapPrompt = /\btap\b/i.test(prompt) && !/\buntap\b/i.test(prompt)

    const scored = resolved.map((entry) => {
      const { opt, card, zone, ownerSeat, sem } = entry
      const isMine = opt.seatId === seat.id
      let priority = 0
      if (isLibraryTutor) {
        priority = scoreTutorOption(card, sem, manaCtx)
      } else if (isSelfLoss) {
        let keepVal = 4.0
        if (zone === 'hand') {
          if (hasGraveyardValue(card)) keepVal = -5.0
          else if (isLand(card) || sem.isLandCard) keepVal = manaCtx.totalLands > 5 ? 0.4 : (manaCtx.landCount < 4 ? 8.5 : 3.2)
          else {
            const cmc = Number(card?.cmc ?? opt.manaValue ?? 2)
            keepVal = evaluateHandCardValue(card, manaCtx.landCount) + sem.estimatedImpact * 0.8
            if (cmc > manaCtx.availableMana + 3) keepVal -= (cmc - manaCtx.availableMana - 2) * 2.2
            if ((sem.isBoardWipe && manaCtx.maxOppBoardThreat > manaCtx.myBoardThreat + 6) || sem.isSpotRemoval) keepVal += 4.5
            if (sem.isRamp && manaCtx.totalLands <= 4 && cmc <= manaCtx.availableMana + 1) keepVal += 4.0
          }
        } else if (card?.isToken && !isCreature(card)) keepVal = 0.5
        else if (card?.isToken) keepVal = 1.2 + getEffectivePower(card) * 0.5
        else if (isLand(card) && manaCtx.landCount > 6) keepVal = 2.4
        else keepVal = evaluatePermanentThreat(card, seat) + sem.estimatedImpact * 0.5 + (isCommanderCard(card, seat) ? 16 : 0)
        priority = -keepVal + (isMine ? 0 : 120)
      } else if (isBeneficial) {
        const baseVal = evaluatePermanentThreat(card, ownerSeat) + sem.estimatedImpact * 1.3 + Number(card?.cmc ?? opt.manaValue ?? 0) * 0.7
        priority = isMine ? baseVal + 20 : baseVal - 25
      } else if (isHostile) {
        if (isMine) priority = -200 - evaluatePermanentThreat(card, seat)
        else {
          let baseThreat = evaluatePermanentThreat(card, ownerSeat) + sem.estimatedImpact * 0.4 - (isTapPrompt && !isUntapped(card) ? 18 : 0)
          if (fixedDamage !== null && isCreature(card)) {
            const remTou = getEffectiveToughness(card) - Number(card?.damageMarked ?? 0)
            baseThreat += (hasKeyword(card, 'Indestructible') || fixedDamage < remTou) ? -22 : 10
          }
          priority = baseThreat * (1 + getThreatScoreForSeat(opponentThreatScores, opt.seatId) / 55)
        }
      }
      return { ...entry, priority }
    })

    scored.sort((a, b) => b.priority - a.priority)
    const min = Math.max(0, Number(decision.min ?? 0))
    const max = Math.min(scored.length, Number(decision.max ?? scored.length))
    const desiredCount = isSelfLoss ? min : Math.max(min, Math.min(max, isLibraryTutor ? Math.max(1, max) : scored.filter((s) => s.priority > 0).length))
    const pickedIds = selectConstrainedBestSubset(scored, decision, desiredCount)
    if (pickedIds !== null) {
      const payload = pickedIds.length === 0 && min === 0 ? { value: 'decline' } : { values: pickedIds }
      const refinedKey = `${basePrefix}::${payload.value ?? pickedIds.join(',')}`
      if (!failedActionKeys?.has(refinedKey)) return { ...action, actionKey: refinedKey, payload }
    }
  }

  // 2. chooseMode: semantic scoring across modal text
  if (decision.type === 'chooseMode' && Array.isArray(decision.options) && decision.options.length > 0) {
    const min = Math.max(0, Number(decision.min ?? 1))
    const max = Math.min(decision.options.length, Number(decision.max ?? Math.max(1, min)))
    const oppHasCreatures = seats.some((s) => s.id !== seat.id && !s.isEliminated && (s.battlefieldCards ?? []).some(isCreature))
    const oppHasArtEnch = seats.some((s) => s.id !== seat.id && !s.isEliminated && (s.battlefieldCards ?? []).some((c) => isArtifact(c) || isEnchantment(c)))
    const oppSpellOnStack = (turnState?.stack ?? []).some((o) => o.controllerSeatId !== seat.id)

    const scoredModes = decision.options.map((opt, idx) => {
      const label = String(opt.label ?? '')
      const mSem = analyzeModeSemantics({}, { label }, idx)
      let sc = 10 + mSem.estimatedImpact * 3 - (/\byou sacrifice\b|\bdiscard (?:a|two|your)\b|\byou lose \d+ life\b/i.test(label) && !mSem.isCardDraw ? 35 : 0)
      if (mSem.isBoardWipe) {
        const delta = manaCtx.totalOppBoardThreat - (mSem.affectsOpponentsOnly ? 0 : manaCtx.myBoardThreat * 1.15)
        sc = delta >= 5 ? 70 + delta : -45
      } else if (mSem.isCounterspell) sc = oppSpellOnStack ? 65 : -60
      else if (mSem.isSpotRemoval) {
        const needsArtEnch = /\b(?:artifact|enchantment)\b/i.test(label) && !/\bcreature\b/i.test(label)
        sc = (needsArtEnch && !oppHasArtEnch) || (!needsArtEnch && /\bcreature\b/i.test(label) && !oppHasCreatures)
          ? -50 : 38 + Math.min(24, manaCtx.maxOppBoardThreat * 1.5)
      } else if (mSem.isCardDraw) sc = 44 + ((seat.handCards?.length ?? 0) <= 3 ? 12 : 0)
      else if (mSem.isRamp) sc = manaCtx.totalLands <= 5 ? 42 : 20
      else if (mSem.isThreat || /\bcreate\b|\+\d+\/\+\d+|\bcounter on\b/i.test(label)) sc = 36
      return { value: String(opt.value), sc }
    }).sort((a, b) => b.sc - a.sc)

    const posCount = scoredModes.filter((m) => m.sc > 0).length
    const count = Math.max(min, Math.min(max, posCount > 0 ? Math.min(max, Math.max(min || 1, posCount)) : min))
    const picked = scoredModes.slice(0, count).map((m) => m.value)
    if (picked.length >= min && !failedActionKeys?.has(`${basePrefix}::${picked.join(',')}`)) {
      return { ...action, actionKey: `${basePrefix}::${picked.join(',')}`, payload: { values: picked } }
    }
  }

  // 3. chooseOption: color fixing & semantic option ranking
  if (decision.type === 'chooseOption' && Array.isArray(decision.options) && decision.options.length > 0) {
    const valid = decision.options.filter((o) => o && !failedActionKeys?.has(`${basePrefix}::${String(o.value)}`))
    if (valid.length > 1) {
      const scored = valid.map((opt) => {
        const val = String(opt.value)
        const lowerVal = val.toLowerCase()
        const label = String(opt.label ?? val)
        const mappedColor = ['white', 'blue', 'black', 'red', 'green'].includes(lowerVal)
          ? lowerVal : (KNOWN_BASIC_NAMES.get(lowerVal) ?? COLOR_SYM_TO_NAME[val.toUpperCase()] ?? null)
        let sc = 10
        if (mappedColor) {
          sc += (manaCtx.missingColors.has(mappedColor) ? 40 : 0) + (manaCtx.pipDemandByColor.get(mappedColor) ?? 0) * 6
        } else {
          const optSem = analyzeModeSemantics({}, { label }, 0)
          sc += optSem.estimatedImpact * 4 + (optSem.isCardDraw ? 14 : 0)
          if (/\bdecline\b|\bnone\b|\bdo nothing\b/i.test(label)) sc -= 15
          if (/\bsacrifice\b|\bdiscard\b|\byou lose\b/i.test(label) && !optSem.isCardDraw) sc -= 30
        }
        return { val, sc }
      }).sort((a, b) => b.sc - a.sc)
      return { ...action, actionKey: `${basePrefix}::${scored[0].val}`, payload: { value: scored[0].val } }
    }
  }

  // 4. choosePlayer: archenemy / killable opponent for hostile, self for beneficial
  if (decision.type === 'choosePlayer' && Array.isArray(decision.options) && decision.options.length > 0) {
    const untried = decision.options.filter((o) => !failedActionKeys?.has(`${basePrefix}::${String(o.seatId)}`))
    if (untried.length > 0) {
      const beneficial = /\b(?:draws?|gains? \d+ life|extra turn|untap|add \{|put .* onto the battlefield)\b/i.test(prompt)
        && !/\b(?:target opponent|loses? \d+ life|deals? \d+ damage|sacrifices?|discards?)\b/i.test(prompt)
      const hostile = !beneficial && (isHostilePrompt(prompt) || /\b(?:loses?|opponent|sacrifices?|discards?|mills?)\b/i.test(prompt))
      if (!hostile) {
        const selfOpt = untried.find((o) => o.seatId === seat.id)
        if (selfOpt) return { ...action, actionKey: `${basePrefix}::${selfOpt.seatId}`, payload: { value: String(selfOpt.seatId) } }
      } else {
        const oppOpts = untried.filter((o) => o.seatId !== seat.id).sort((a, b) => {
          const lifeA = Number(seats.find((s) => s.id === a.seatId)?.lifeTotal ?? 40)
          const lifeB = Number(seats.find((s) => s.id === b.seatId)?.lifeTotal ?? 40)
          return (getThreatScoreForSeat(opponentThreatScores, b.seatId) + Math.max(0, 20 - lifeB) * 0.8)
            - (getThreatScoreForSeat(opponentThreatScores, a.seatId) + Math.max(0, 20 - lifeA) * 0.8)
        })
        if (oppOpts.length > 0) return { ...action, actionKey: `${basePrefix}::${oppOpts[0].seatId}`, payload: { value: String(oppOpts[0].seatId) } }
      }
    }
  }

  // 5. payCost: decline Rhystic / Smothering Tithe opponent-benefit taxes when mana is needed for turn plays
  if (decision.type === 'payCost' && !action.isPayCostDecline) {
    const isOpponentBenefitTax = /\b(?:draws? (?:a|\d+) cards?|creates? .* Treasure)\b/i.test(prompt)
      && !/\b(?:counter|sacrifice|destroy|exile|tap|lose \d+ life)\b/i.test(prompt)
    if (isOpponentBenefitTax) {
      const costSpec = decision.mana ?? decision.cost ?? {}
      const taxMana = (action.manaPlan?.length ?? 0) > 0
        ? action.manaPlan.reduce((s, sel) => s + (sel.colors?.length ?? 1), 0)
        : Object.values(costSpec).reduce((s, v) => (typeof v === 'number' ? s + v : s), 0) || 1
      const manaAfterTax = manaCtx.availableMana - taxMana
      const isMyMain = turnState?.activeSeatId === seat.id && (turnState?.step === 'precombatMain' || turnState?.step === 'postcombatMain')
      const blocksPlannedSpell = isMyMain && manaCtx.playableSpells.some(
        (sp) => sp.cost <= manaCtx.availableMana && sp.cost > manaAfterTax && solveManaForCost(seats, seat, sp.card.mana_cost ?? '', { turnState }).canPay,
      )
      const blocksHeldCounter = !isMyMain && (seat.handCards ?? []).some((h) => {
        const hSem = analyzeCardSemantics(h)
        return (hSem.isCounterspell || hSem.isProtection) && Number(h.cmc ?? 2) <= manaCtx.availableMana && Number(h.cmc ?? 2) > manaAfterTax
      })
      const declineKey = `${basePrefix}::decline`
      if ((blocksPlannedSpell || blocksHeldCounter) && !failedActionKeys?.has(declineKey)) {
        return {
          kind: 'resolve-keyword-choice', event: 'resolve-keyword-choice', payload: { value: 'decline' },
          actionKey: declineKey, isPayCostDecline: true, label: `Decline opponent tax to preserve curve mana: ${prompt.slice(0, 48)}`, weight: 10,
        }
      }
    }
  }

  // 6. distribute: archenemy-weighted lethal damage allocation or beneficial counter concentration
  if (decision.type === 'distribute' && Array.isArray(decision.options) && decision.options.length > 0) {
    const total = Math.max(0, Number(decision.total ?? 0))
    const minEach = Math.max(0, Number(decision.minEach ?? 0))
    const isCounterBuff = /\b\+1\/\+1 counter\b/i.test(prompt) && !isHostilePrompt(prompt)
    if (minEach === 0 && total > 0) {
      if (isCounterBuff) {
        const myTargets = decision.options.map((opt) => {
          const val = String(opt.value)
          const card = (seat.battlefieldCards ?? []).find((c) => c.id === (val.startsWith('card:') ? val.slice(5) : val))
          return card ? { val, sc: evaluatePermanentThreat(card, seat) + (hasKeyword(card, 'Flying') || hasKeyword(card, 'Trample') || hasKeyword(card, 'Lifelink') ? 4 : 0) } : null
        }).filter(Boolean).sort((a, b) => b.sc - a.sc)
        if (myTargets.length > 0 && !failedActionKeys?.has(`${basePrefix}::${myTargets[0].val}=${total}`)) {
          return { ...action, actionKey: `${basePrefix}::${myTargets[0].val}=${total}`, payload: { distribution: { [myTargets[0].val]: total } } }
        }
      } else {
        const oppTargets = []
        for (const opt of decision.options) {
          const val = String(opt.value)
          if (val.startsWith('card:')) {
            const cid = val.slice(5)
            const owner = seats.find((s) => (s.battlefieldCards ?? []).some((c) => c.id === cid))
            if (owner && owner.id !== seat.id) {
              const card = owner.battlefieldCards.find((c) => c.id === cid)
              oppTargets.push({
                value: val, isCreature: isCreature(card),
                lethal: hasKeyword(card, 'Indestructible') ? 999 : Math.max(1, getEffectiveToughness(card) - Number(card?.damageMarked ?? 0)),
                priority: evaluatePermanentThreat(card, owner) * (1 + getThreatScoreForSeat(opponentThreatScores, owner.id) / 55),
              })
            }
          } else if (val.startsWith('seat:')) {
            const sid = Number(val.slice(5))
            if (sid !== seat.id) {
              const life = Math.max(1, Number(seats.find((s) => s.id === sid)?.lifeTotal ?? 40))
              oppTargets.push({ value: val, lethal: life, priority: life <= total ? 500 : 6 + getThreatScoreForSeat(opponentThreatScores, sid) * 0.2, isCreature: false })
            }
          }
        }
        if (oppTargets.length > 0) {
          oppTargets.sort((a, b) => b.priority - a.priority)
          let rem = total
          const dist = {}
          for (const t of oppTargets) {
            if (rem <= 0) break
            if (!t.isCreature && t.priority >= 500 && rem >= t.lethal) { dist[t.value] = rem; rem = 0; break }
            if (t.isCreature && rem >= t.lethal) { dist[t.value] = t.lethal; rem -= t.lethal }
          }
          if (rem > 0) {
            const sink = oppTargets.find((t) => !t.isCreature) ?? oppTargets[0]
            dist[sink.value] = (dist[sink.value] ?? 0) + rem
          }
          const suffix = Object.entries(dist).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${k}=${v}`).join(',')
          if (!failedActionKeys?.has(`${basePrefix}::${suffix}`)) return { ...action, actionKey: `${basePrefix}::${suffix}`, payload: { distribution: dist } }
        }
      }
    }
  }

  // 7. chooseName: dominant tribal creature type or dangerous opponent card
  if (decision.type === 'chooseName') {
    if (decision.nameKind === 'creatureType') {
      const excluded = new Set((decision.excludeCreatureTypes ?? []).map((t) => String(t).toLowerCase()))
      const counts = new Map()
      for (const c of [...(seat.battlefieldCards ?? []), ...(seat.handCards ?? []), seat.commanderCard, seat.partnerCommanderCard].filter(Boolean)) {
        const subPart = String(c.type_line ?? '').split(/\s+[—-]\s+/)[1]
        if (!subPart || !isCreature(c)) continue
        for (const sub of subPart.trim().split(/\s+/)) {
          if (sub && !excluded.has(sub.toLowerCase())) counts.set(sub, (counts.get(sub) ?? 0) + 1)
        }
      }
      const bestType = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0]
      if (bestType && !failedActionKeys?.has(`${basePrefix}::${bestType}`)) {
        return { ...action, actionKey: `${basePrefix}::${bestType}`, payload: { value: bestType } }
      }
    }
  }

  void rng
  return action
}
