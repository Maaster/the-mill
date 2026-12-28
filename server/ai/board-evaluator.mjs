// Post-simulation board state evaluator (`evaluateBoardStateV2`) for Hard AI lookahead (#31).
// Evaluates terminal/elimination outcomes, non-linear survival margins (low life, poison,
// Commander damage proximity to 21, mill-out risk), post-layer derived permanent quality,
// hand & determinized `isSimulatedUnknown` draw value, playable impulse-exile / graveyard
// recursion value, mana production capacity, and open reactive shields.

import { deriveCardCharacteristics, withDerivationCache } from '../rules-characteristics.mjs'
import {
  getEffectivePower, getEffectiveToughness, hasKeyword, isArtifact, isCreature,
  isEnchantment, isLand, isMainPhase, isPlaneswalker, isSummoningSick, isUntapped, parseStat,
} from './ai-card-helpers.mjs'
import { analyzeCardSemantics } from './card-semantics.mjs'
import { getExistingCommanderDamage, getPoisonCounters, isCommanderCard } from './combat-solver.mjs'
import { solveManaForCost } from './mana-solver.mjs'
import { hasGraveyardValue } from './medium-decisions.mjs'

const TERMINAL_WIN_SCORE = 10_000
const TERMINAL_LOSS_SCORE = -10_000
const ELIMINATED_OPPONENT_BONUS = 600

function hasDerivedKeyword(derived, card, keyword) {
  const target = keyword.toLowerCase()
  if (Array.isArray(derived?.keywords)) {
    return derived.keywords.some((kw) => typeof kw === 'string' && kw.toLowerCase() === target)
  }
  return hasKeyword(card, keyword)
}

function safeDerivePermanent(card, effects, seats, turnState, canDerive) {
  if (canDerive) {
    try {
      const d = deriveCardCharacteristics(card, effects, seats, turnState)
      if (d && typeof d === 'object') return d
    } catch {
      // Fall back to printed / pre-serialized characteristics on minimal mock states.
    }
  }
  return {
    name: card?.name ?? '',
    power: isCreature(card) ? getEffectivePower(card) : null,
    toughness: isCreature(card) ? getEffectiveToughness(card) : null,
    keywords: Array.isArray(card?.keywords) ? card.keywords : [],
    typeLine: card?.type_line ?? '',
    abilitiesRemoved: card?.abilitiesRemoved === true,
    cantBeBlocked: false,
  }
}

function getSeatLibraryCount(seat) {
  if (Array.isArray(seat?.mainDeck) && seat.mainDeck.length > 0) return seat.mainDeck.length
  if (Number.isSafeInteger(seat?.deckCount) && seat.deckCount >= 0) return seat.deckCount
  if (Number.isSafeInteger(seat?.libraryCount) && seat.libraryCount >= 0) return seat.libraryCount
  return Array.isArray(seat?.mainDeck) ? seat.mainDeck.length : 40
}

function getMaxCommanderDamageTaken(seat, allSeats) {
  if (!seat) return 0
  let maxDmg = 0
  for (const opp of allSeats ?? []) {
    if (!opp || opp.id === seat.id) continue
    const cmdrs = [
      opp.commanderCard,
      opp.partnerCommanderCard,
      ...(opp.battlefieldCards ?? []).filter((c) => isCommanderCard(c, opp)),
    ].filter(Boolean)
    for (const cmdr of cmdrs) {
      maxDmg = Math.max(maxDmg, getExistingCommanderDamage(seat, cmdr, opp))
    }
  }
  const cd = seat.commanderDamage
  if (cd && typeof cd === 'object' && !Array.isArray(cd)) {
    for (const val of Object.values(cd)) {
      if (typeof val === 'number') maxDmg = Math.max(maxDmg, val)
      else if (val && typeof val === 'object') {
        for (const sub of Object.values(val)) {
          if (typeof sub === 'number') maxDmg = Math.max(maxDmg, sub)
        }
      }
    }
  }
  return maxDmg
}

function scoreSurvivalMargins(seat, allSeats) {
  const life = Number(seat?.lifeTotal ?? 40)
  let score = 0
  if (life > 40) {
    score += 40 * 0.55 + Math.min(40, life - 40) * 0.25
  } else if (life >= 13) {
    score += life * 0.55
  } else if (life > 0) {
    score += life * 0.55 - ((13 - life) ** 1.85) * 1.4
  } else {
    score -= 2500
  }

  const poison = getPoisonCounters(seat)
  if (poison > 0) {
    score -= poison * 1.6
    if (poison >= 6) {
      score -= ((poison - 5) ** 2) * 5.5
    }
  }

  const maxCmdrDmg = getMaxCommanderDamageTaken(seat, allSeats)
  if (maxCmdrDmg > 0) {
    score -= maxCmdrDmg * 0.45
    if (maxCmdrDmg >= 14) {
      score -= ((maxCmdrDmg - 13) ** 2) * 3.2
    }
  }

  const libCount = getSeatLibraryCount(seat)
  if (libCount === 0) score -= 350
  else if (libCount === 1) score -= 85
  else if (libCount === 2) score -= 38
  else if (libCount === 3) score -= 15

  return score
}

function scoreManaCapacityCurve(manaUnits) {
  let total = 0
  const full = Math.floor(Math.max(0, manaUnits))
  const frac = Math.max(0, manaUnits) - full
  const unitVal = (idx) => (idx <= 4 ? 4.5 : idx <= 6 ? 3.3 : idx <= 8 ? 2.1 : 1.15)
  for (let i = 1; i <= full; i += 1) total += unitVal(i)
  if (frac > 0) total += frac * unitVal(full + 1)
  return total
}

function estimatePermanentManaUnits(card, derivedTypeLine, abilitiesRemoved) {
  if (!card || card.isFlipped) return 0
  if (/\bLand\b/i.test(derivedTypeLine)) {
    const text = String(card.oracle_text ?? '')
    if (/\bAdd \{[WUBRGC]\}\{[WUBRGC]\}/i.test(text) || /\bAdd two mana\b/i.test(text)) return 1.8
    return 1.0
  }
  if (abilitiesRemoved) return 0
  if ((card.landManaOptions?.length ?? 0) > 0 || (card.landManaAbilityOptions?.length ?? 0) > 0) return 1.0
  const sem = analyzeCardSemantics(card)
  if (sem.isRamp && !card.isToken) {
    const text = String(card.oracle_text ?? '')
    if (/\bAdd \{C\}\{C\}\{C\}\b|\bAdd three mana\b/i.test(text)) return 2.4
    if (/\bAdd \{[WUBRGC]\}\{[WUBRGC]\}|\bAdd two mana\b/i.test(text)) return 1.85
    if (/\bAdd \{[WUBRGC]\}|\bAdd one mana\b/i.test(text) || sem.ops?.includes('addMana')) {
      return /\bCreature\b/i.test(derivedTypeLine) ? 0.85 : 1.0
    }
  }
  return 0
}

export function evaluatePermanentQualityV2(card, seat, seats, turnState, derived = null) {
  if (!card) return 0
  if (card.isFlipped || card.isMorphedFaceDown || card.isDisguisedFaceDown || card.isCloakedFaceDown || card.isManifestedFaceDown) {
    return 3.4 + (isUntapped(card) ? 0.35 : 0)
  }

  const d = derived ?? safeDerivePermanent(card, turnState?.continuousEffects ?? [], seats, turnState, false)
  const tl = String(d.typeLine ?? card.type_line ?? '')
  const untapped = isUntapped(card)
  const abilitiesLost = d.abilitiesRemoved === true
  const text = String(card.oracle_text ?? '')

  if (/\bLand\b/i.test(tl) && !/\bCreature\b/i.test(tl)) {
    let landScore = !/\bBasic\b/i.test(tl) ? 0.45 : 0
    if (untapped) landScore += 0.35
    if (!abilitiesLost && (card.landActivatedAbilities?.length ?? 0) > 0) landScore += 0.35
    return landScore
  }

  let score = 0
  const counters = card.counters && typeof card.counters === 'object' ? card.counters : {}
  const stunCount = Number(counters.stun ?? card.stunCounters ?? 0)
  const shieldCount = Number(counters.shield ?? card.shieldCounters ?? 0)
  const chargeCount = Number(counters.charge ?? card.chargeCounters ?? 0)
  if (stunCount > 0) score -= stunCount * 1.1
  if (shieldCount > 0) score += shieldCount * 1.4
  if (chargeCount > 0) score += Math.min(2.4, chargeCount * 0.4)

  if (/\bCreature\b/i.test(tl)) {
    const pow = Math.max(0, typeof d.power === 'number' ? d.power : getEffectivePower(card))
    const tou = Math.max(0, typeof d.toughness === 'number' ? d.toughness : getEffectiveToughness(card))
    const marked = Math.max(0, Number(card.damageMarked ?? 0))
    score += 1.8 + pow * 1.35 + tou * 0.65 - (marked > 0 ? Math.min(1.2, marked * 0.25) : 0)
    if (card.isToken) score -= 0.35

    if (hasDerivedKeyword(d, card, 'Flying')) score += 1.35 + pow * 0.15
    if (hasDerivedKeyword(d, card, 'Deathtouch')) score += 2.1
    if (hasDerivedKeyword(d, card, 'Double strike')) score += Math.max(2.0, pow * 1.25)
    else if (hasDerivedKeyword(d, card, 'First strike')) score += 1.1
    if (hasDerivedKeyword(d, card, 'Trample')) score += 0.7 + (pow >= 4 ? 0.55 : 0)
    if (hasDerivedKeyword(d, card, 'Lifelink')) score += 1.25 + pow * 0.15
    if (hasDerivedKeyword(d, card, 'Indestructible')) score += 3.2
    if (hasDerivedKeyword(d, card, 'Hexproof') || hasDerivedKeyword(d, card, 'Shroud')) score += 1.5
    if (hasDerivedKeyword(d, card, 'Ward')) score += 0.8
    if (hasDerivedKeyword(d, card, 'Vigilance')) score += 0.8
    if (hasDerivedKeyword(d, card, 'Menace')) score += 0.9
    if (hasDerivedKeyword(d, card, 'Reach')) score += 0.45
    if (d.cantBeBlocked || hasDerivedKeyword(d, card, "Can't be blocked")) score += 1.8 + pow * 0.25
    if (hasDerivedKeyword(d, card, 'Infect') || hasDerivedKeyword(d, card, 'Toxic')) score += 2.1 + pow * 0.35
    if (hasDerivedKeyword(d, card, 'Haste') && card.enteredTurnNumber === turnState?.turnNumber) {
      score += 0.85
    }

    if (untapped) {
      score += 0.4 + Math.min(0.85, (pow + tou) * 0.06)
    }

    if (!abilitiesLost && !card.isToken) {
      const sem = analyzeCardSemantics(card)
      if (sem.isCardDraw) score += 2.2
      if (sem.isSacOutlet) score += 1.5
      if (sem.isRecursion) score += 1.7
      if (/\b(?:whenever|at the beginning of|creatures you control get|spells you cast cost)\b/i.test(text)) {
        score += 1.65
      }
    }
  } else if (/\bPlaneswalker\b/i.test(tl) || isPlaneswalker(card)) {
    const loyalty = Number.isSafeInteger(card.numberCounter)
      ? card.numberCounter
      : parseStat(card.loyalty ?? counters.loyalty ?? 3)
    const sem = analyzeCardSemantics(card)
    score += 5.0 + loyalty * 1.35 + (loyalty <= 1 ? -1.1 : 0) + sem.estimatedImpact * 0.35
  } else if (/\b(?:Artifact|Enchantment|Battle)\b/i.test(tl) || isArtifact(card) || isEnchantment(card)) {
    if (card.isToken) {
      const nm = String(card.name ?? '')
      if (nm === 'Treasure' || nm === 'Gold') return 1.75
      if (nm === 'Clue') return 2.1
      if (nm === 'Powerstone') return 1.2
      if (nm === 'Blood' || nm === 'Map' || nm === 'Shard') return 0.9
      if (nm === 'Food') return 0.8
      return 1.1
    }
    const sem = analyzeCardSemantics(card)
    score += 2.1 + Math.min(4.8, Number(card.cmc ?? 0) * 0.5)
    if (typeof card.attachedToCardId === 'string' && card.attachedToCardId.length > 0) {
      score += 1.35
    }
    if (!abilitiesLost) {
      if (sem.isCardDraw) score += 2.5
      if (sem.isSacOutlet || sem.isRecursion) score += 1.6
      if (/\b(?:whenever|at the beginning of|creatures you control|spells you cast cost)\b/i.test(text)) {
        score += 1.9
      }
    }
    if (untapped && (card.landActivatedAbilities?.length ?? 0) > 0) score += 0.3
  } else {
    score += 1.5
  }

  if (isCommanderCard(card, seat)) {
    score += 3.1
  }
  return score
}

function scoreSingleKnownOrUnknownHandCard(card, manaSourceCount) {
  if (!card) return 0
  if (card.isSimulatedUnknown === true) {
    return manaSourceCount < 4 ? 3.9 : 3.6
  }
  if (isLand(card)) {
    return manaSourceCount < 3 ? 2.6 : manaSourceCount < 5 ? 2.0 : manaSourceCount < 7 ? 1.3 : 0.7
  }
  const sem = analyzeCardSemantics(card)
  const cmc = Number(card.cmc ?? sem.inferredCmc ?? 2)
  let val = 2.0 + Math.min(2.4, sem.estimatedImpact * 0.34)
  if (cmc > manaSourceCount + 1) {
    val -= Math.min(1.4, (cmc - manaSourceCount - 1) * 0.35)
  }
  if (sem.isCounterspell || sem.isBoardWipe || sem.isSpotRemoval || sem.isProtection) {
    val += 0.55
  }
  return Math.max(0.8, val)
}

function isExileCardPlayableBySeat(card, seats, turnState, seatId) {
  if (!card || typeof card !== 'object') return false
  if (Array.isArray(card.exilePlaySeatIds) && card.exilePlaySeatIds.includes(seatId)) return true
  const imp = card.landImpulsePermission
  if (imp && (imp.seatId === seatId || imp.controllerSeatId === seatId || (imp.seatId === undefined && card.ownerSeatId === seatId))) {
    return true
  }
  if (card.foretoldBySeatId === seatId || card.plottedBySeatId === seatId || card.airbentBySeatId === seatId) {
    return true
  }
  if ((card.onAdventure === true || card.isForetold === true || card.isPlotted === true) && card.ownerSeatId === seatId) {
    return true
  }
  return false
}

function scoreSeatPosition(seat, seats, turnState, { isPerspectiveSeat, canDerive, persistentEffects, fullEffects, tempBuffWeight }) {
  let score = scoreSurvivalMargins(seat, seats)

  const bf = seat?.battlefieldCards ?? []
  let manaUnits = 0
  for (let i = 0; i < bf.length; i += 1) {
    const card = bf[i]
    if (!card) continue
    const dPersist = safeDerivePermanent(card, persistentEffects, seats, turnState, canDerive)
    const dFull = fullEffects === persistentEffects
      ? dPersist
      : safeDerivePermanent(card, fullEffects, seats, turnState, canDerive)

    const persistQual = evaluatePermanentQualityV2(card, seat, seats, turnState, dPersist)
    let cardQual = persistQual
    if (dFull !== dPersist) {
      const fullQual = evaluatePermanentQualityV2(card, seat, seats, turnState, dFull)
      const effectiveTempWeight = (
        turnState?.step === 'precombatMain'
        && turnState?.activeSeatId === seat.id
        && (!isUntapped(card) || isSummoningSick(card, turnState) || hasDerivedKeyword(dFull, card, 'Defender'))
      )
        ? 0.06
        : tempBuffWeight
      cardQual = persistQual + (fullQual - persistQual) * effectiveTempWeight
    }
    score += cardQual
    manaUnits += estimatePermanentManaUnits(card, dPersist.typeLine ?? card.type_line ?? '', dPersist.abilitiesRemoved === true)
  }

  // Concave mana capacity bonus (strongest on turns 1-8)
  const turnNum = Math.max(1, Number(turnState?.turnNumber ?? 1))
  const turnScale = turnNum <= 6 ? 1.0 : turnNum <= 10 ? 0.82 : 0.65
  score += scoreManaCapacityCurve(manaUnits) * turnScale

  // Floating usable mana during active main-phase chaining
  if (turnState?.activeSeatId === seat.id && isMainPhase(turnState?.step)) {
    const floating = Object.values(seat?.manaCounters ?? {}).reduce((s, v) => s + Math.max(0, Number(v) || 0), 0)
    if (floating > 0) score += Math.min(8, floating) * 0.3
  }

  // Hand card evaluation (including determinized `isSimulatedUnknown` draws!)
  const handCards = Array.isArray(seat?.handCards) ? seat.handCards : []
  const rawHandCount = Number.isSafeInteger(seat?.handCount) ? seat.handCount : handCards.length
  const manaSourceFloor = Math.floor(manaUnits)

  if (handCards.length > 0) {
    for (let i = 0; i < handCards.length; i += 1) {
      const mult = i < 7 ? 1.0 : 0.38
      score += scoreSingleKnownOrUnknownHandCard(handCards[i], manaSourceFloor) * mult
    }
  } else if (rawHandCount > 0) {
    const avgUnknown = manaSourceFloor < 4 ? 3.5 : 3.3
    const normalCards = Math.min(7, rawHandCount)
    const overflowCards = Math.max(0, rawHandCount - 7)
    score += normalCards * avgUnknown + overflowCards * avgUnknown * 0.38
  }

  // Playable impulse-exile / foretell / plot / adventure-exile cards
  for (const exCard of seat?.exileCards ?? []) {
    if (isExileCardPlayableBySeat(exCard, seats, turnState, seat.id)) {
      score += scoreSingleKnownOrUnknownHandCard(exCard, manaSourceFloor) * 0.82
    }
  }

  // Graveyard recursion / flashback value + tiny death-vs-exile tie-breaker
  let gyBonus = 0
  for (const gyCard of seat?.graveyardCards ?? []) {
    if (!gyCard || gyCard.isSimulatedUnknown) continue
    if (hasGraveyardValue(gyCard)) gyBonus += 1.65
    else if (isCreature(gyCard)) gyBonus += 0.14
    else gyBonus += 0.06
  }
  score += Math.min(9.0, gyBonus)

  // Commander tax penalty & non-numeric player counters
  score -= Number(seat?.commanderCount ?? 0) * 1.3 + Number(seat?.partnerCount ?? 0) * 1.3
  score += Math.min(4.0, Number(seat?.experienceCounters ?? 0) * 0.65 + Number(seat?.energyCounters ?? 0) * 0.25)

  // Open reactive shield bonus (holding untapped mana with castable Counterspell / Protection while on board)
  if (isPerspectiveSeat && (turnState?.stack?.length ?? 0) === 0 && bf.length >= 3) {
    const untappedSources = bf.filter((c) => !c.isFlipped && isUntapped(c) && (isLand(c) || (c.landManaOptions?.length ?? 0) > 0 || (c.landManaAbilityOptions?.length ?? 0) > 0)).length
    if (untappedSources >= 1) {
      const hasOpenShield = handCards.some((h) => {
        if (!h || h.isSimulatedUnknown) return false
        if (Number(h.cmc ?? 2) > untappedSources + 1) return false
        const isInst = /\bInstant\b/i.test(h.type_line ?? '') || hasKeyword(h, 'Flash')
          || h.rulesSpell?.speed === 'instant' || h.rulesSpell?.flash === true
        if (!isInst) return false
        const sem = analyzeCardSemantics(h)
        if (!sem.isCounterspell && !sem.isProtection) return false
        return solveManaForCost(seats, seat, h.mana_cost ?? '', { turnState }).canPay
      })
      if (hasOpenShield) score += 2.1
    }
  }

  return score
}

function scoreUnresolvedStack(turnState, perspectiveSeatId) {
  const stack = turnState?.stack
  if (!Array.isArray(stack) || stack.length === 0) return 0
  let delta = 0
  for (const obj of stack) {
    if (!obj) continue
    const snap = obj.cardSnapshot ?? obj.card ?? {
      name: obj.cardName ?? obj.name ?? '',
      oracle_text: obj.oracle_text ?? '',
      type_line: obj.type_line ?? '',
      cmc: obj.cmc ?? 2,
    }
    const sem = analyzeCardSemantics(snap)
    const weight = Math.min(5.0, sem.estimatedImpact * 0.55)
    delta += obj.controllerSeatId === perspectiveSeatId ? weight * 0.45 : -weight * 0.75
  }
  return delta
}

export function evaluateBoardStateV2(seats, turnState = {}, seatId, options = {}) {
  void options
  if (!Array.isArray(seats) || seats.length === 0) return 0
  const ts = turnState && typeof turnState === 'object' ? turnState : {}

  if (ts.gameOver === true) {
    if (ts.winnerSeatId === seatId) return TERMINAL_WIN_SCORE
    if (ts.winnerSeatId !== null && ts.winnerSeatId !== undefined) return TERMINAL_LOSS_SCORE
    return -200
  }

  const me = seats.find((s) => s?.id === seatId)
  if (!me || me.isEliminated === true || Number(me.lifeTotal ?? 40) <= 0 || getPoisonCounters(me) >= 10) {
    return TERMINAL_LOSS_SCORE
  }

  const activeOpponents = []
  let eliminatedOpponents = 0
  for (const s of seats) {
    if (!s || s.id === seatId) continue
    const wasParticipant = s.occupied === true || Boolean(s.resumeToken) || s.isEliminated === true
    if (!wasParticipant) continue
    if (s.isEliminated === true || Number(s.lifeTotal ?? 40) <= 0 || getPoisonCounters(s) >= 10) {
      eliminatedOpponents += 1
    } else {
      activeOpponents.push(s)
    }
  }
  if (activeOpponents.length === 0) return TERMINAL_WIN_SCORE

  const fullEffects = Array.isArray(ts.continuousEffects) ? ts.continuousEffects : []
  const hasTempEffects = fullEffects.some((e) => e?.duration === 'untilEndOfTurn')
  const persistentEffects = hasTempEffects
    ? fullEffects.filter((e) => e?.duration !== 'untilEndOfTurn')
    : fullEffects

  const step = ts.step ?? ''
  const inCombatOrStack = (ts.stack?.length ?? 0) > 0
    || ['declareAttackers', 'declareBlockers', 'firstStrikeDamage', 'combatDamage'].includes(step)
  const tempBuffWeight = inCombatOrStack ? 0.85 : step === 'precombatMain' ? 0.5 : 0.06
  const canDerive = ts.rulesEnabled !== false && Array.isArray(ts.continuousEffects)

  const computeCore = () => {
    const ctx = { canDerive, persistentEffects, fullEffects, tempBuffWeight }
    const myScore = scoreSeatPosition(me, seats, ts, { ...ctx, isPerspectiveSeat: true })
    const oppScores = activeOpponents
      .map((opp) => scoreSeatPosition(opp, seats, ts, { ...ctx, isPerspectiveSeat: false }))
      .sort((a, b) => b - a)

    const oppAggregate = oppScores.length === 1
      ? oppScores[0]
      : oppScores[0] * 0.55 + (oppScores.reduce((sum, v) => sum + v, 0) / oppScores.length) * 0.65

    const eliminationBonus = eliminatedOpponents * ELIMINATED_OPPONENT_BONUS
    const stackDelta = scoreUnresolvedStack(ts, seatId)
    return Number((myScore - oppAggregate + eliminationBonus + stackDelta).toFixed(3))
  }

  return canDerive ? withDerivationCache(seats, ts, computeCore) : computeCore()
}
