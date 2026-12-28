// Tactical Medium ('medium') AI policy (#29):
// - Multiplayer Commander threat assessment (`computeOpponentThreatScores`)
// - Turn-level mana, land, MDFC, and 2-spell curve sequencing
// - Precombat vs postcombat main phase discipline & symmetric board-wipe sandbagging
// - Reactive mana reservation & semantic stack threat filtering
// - Full `combat-solver.mjs` multi-block / go-wide alpha-strike integration
// - Semantic `EffectDecision` refinement (`refineDecisionActionMedium`)

import { createRng } from './rng.mjs'
import { parseManaCostString, solveManaForCost } from './mana-solver.mjs'
import {
  getEffectivePower, getEffectiveToughness, hasKeyword, isArtifact, isCreature,
  isEnchantment, isHarmfulSpell, isLand, isPlaneswalker, isSummoningSick,
  isUntapped, resolveEffectiveActingSeatId,
} from './ai-card-helpers.mjs'
import { analyzeAbilitySemantics, analyzeCardSemantics, analyzeModeSemantics } from './card-semantics.mjs'
import { MANDATORY_DECISION_KINDS, evaluatePermanentThreat } from './heuristics-policy.mjs'
import {
  isCommanderCard, planAttackPackage, planBlockAssignments,
  selectNextAttackAction, selectNextBlockAction, simulateMultiBlockExchange,
} from './combat-solver.mjs'
import { getCandidateActions } from './candidate-actions.mjs'
import {
  analyzeSeatManaContext, computeOpponentThreatScores, getProducedColorsForPermanent,
  getThreatScoreForSeat, refineDecisionActionMedium, scoreMandatoryCandidateMedium,
} from './medium-decisions.mjs'

export { computeOpponentThreatScores, refineDecisionActionMedium }

const COLOR_SYM_TO_NAME = { W: 'white', U: 'blue', B: 'black', R: 'red', G: 'green', C: 'colorless' }

function findOwnedCard(seat, cardId) {
  if (!seat || !cardId) return null
  for (const list of [seat.handCards, seat.battlefieldCards, [seat.commanderCard, seat.partnerCommanderCard, seat.companionCard, seat.libraryTopCard], seat.graveyardCards, seat.exileCards, seat.sideboardCards]) {
    const hit = (list ?? []).find((c) => c && c.id === cardId)
    if (hit) return hit
  }
  return null
}

function findCardAnywhere(seats, cardId) {
  if (!cardId) return { card: null, ownerSeat: null }
  for (const s of seats ?? []) {
    for (const list of [s.battlefieldCards, s.handCards, s.graveyardCards, s.exileCards]) {
      const hit = (list ?? []).find((c) => c && c.id === cardId)
      if (hit) return { card: hit, ownerSeat: s }
    }
  }
  return { card: null, ownerSeat: null }
}

function collectPayloadTargets(payload) {
  const cardIds = []
  const seatIds = []
  const stackObjectIds = []
  if (!payload || typeof payload !== 'object') return { cardIds, seatIds, stackObjectIds }
  if (typeof payload.targetCardId === 'string') cardIds.push(payload.targetCardId)
  if (typeof payload.secondTargetCardId === 'string') cardIds.push(payload.secondTargetCardId)
  if (typeof payload.graveyardCardId === 'string') cardIds.push(payload.graveyardCardId)
  if (Array.isArray(payload.targetCardIds)) {
    for (const id of payload.targetCardIds) if (typeof id === 'string') cardIds.push(id)
  }
  if (Number.isSafeInteger(payload.targetSeatId)) seatIds.push(payload.targetSeatId)
  if (Array.isArray(payload.targetSeatIds)) {
    for (const id of payload.targetSeatIds) if (Number.isSafeInteger(id)) seatIds.push(id)
  }
  if (typeof payload.stackObjectId === 'string') stackObjectIds.push(payload.stackObjectId)
  if (typeof payload.targetStackObjectId === 'string') stackObjectIds.push(payload.targetStackObjectId)
  for (const g of payload.targetGroups ?? []) {
    for (const id of g?.cardIds ?? []) if (typeof id === 'string') cardIds.push(id)
    for (const id of g?.seatIds ?? []) if (Number.isSafeInteger(id)) seatIds.push(id)
    for (const id of g?.stackObjectIds ?? []) if (typeof id === 'string') stackObjectIds.push(id)
  }
  if (payload.modeTargets && typeof payload.modeTargets === 'object') {
    for (const mt of Object.values(payload.modeTargets)) {
      const sub = collectPayloadTargets(mt)
      cardIds.push(...sub.cardIds)
      seatIds.push(...sub.seatIds)
      stackObjectIds.push(...sub.stackObjectIds)
    }
  }
  return { cardIds, seatIds, stackObjectIds }
}

function resolveEffectiveActionSemantics(action, card) {
  if (action.kind === 'activate-land-ability') {
    const ab = card?.landActivatedAbilities?.[action.payload?.abilityIndex ?? 0]
    return action.semantics ?? (ab ? analyzeAbilitySemantics(card, ab) : analyzeCardSemantics(card))
  }
  const baseSem = action.semantics ?? analyzeCardSemantics(card)
  const payload = action.payload ?? {}

  if (payload.morph === true || payload.disguise === true) {
    return {
      ...baseSem,
      isBoardWipe: false, isSpotRemoval: false, isCounterspell: false, isCombatTrick: false,
      isThreat: true, polarity: 'beneficial', estimatedImpact: 4.5,
    }
  }
  if (payload.adventureFaceIndex === 1 && card?.card_faces?.[1]) {
    const f = card.card_faces[1]
    return analyzeCardSemantics({ ...f, id: card.id, rulesSpell: card.rulesSpell?.spellFaces?.[1] ?? card.rulesSpell?.adventureFace })
  }
  if (payload.modalBackFace === true && card?.card_faces?.[1]) {
    const f = card.card_faces[1]
    return analyzeCardSemantics({ ...f, id: card.id, rulesSpell: card.rulesSpell?.modalBackFace })
  }
  if (Array.isArray(payload.modeIndexes) && payload.modeIndexes.length > 0) {
    const rawModes = card?.rulesSpell?.modes ?? []
    const pickedModes = payload.modeIndexes
      .map((idx) => baseSem.modes?.[idx] ?? (rawModes[idx] ? analyzeModeSemantics(card, rawModes[idx], idx) : null))
      .filter(Boolean)
    if (pickedModes.length > 0) {
      const anyHostile = pickedModes.some((m) => m.polarity === 'hostile')
      const anyBeneficial = pickedModes.some((m) => m.polarity === 'beneficial')
      return {
        ...baseSem,
        isBoardWipe: pickedModes.some((m) => m.isBoardWipe),
        isSpotRemoval: pickedModes.some((m) => m.isSpotRemoval),
        isCounterspell: pickedModes.some((m) => m.isCounterspell),
        isCombatTrick: pickedModes.some((m) => m.isCombatTrick),
        isRamp: pickedModes.some((m) => m.isRamp),
        isCardDraw: pickedModes.some((m) => m.isCardDraw),
        isTutor: pickedModes.some((m) => m.isTutor),
        isRecursion: pickedModes.some((m) => m.isRecursion),
        isProtection: pickedModes.some((m) => m.isProtection),
        isThreat: pickedModes.some((m) => m.isThreat),
        affectsOwnBoard: pickedModes.some((m) => m.affectsOwnBoard),
        affectsOpponentsOnly: pickedModes.every((m) => m.affectsOpponentsOnly),
        estimatedImpact: pickedModes.reduce((s, m) => s + (m.estimatedImpact ?? 3), 0),
        polarity: anyHostile ? 'hostile' : (anyBeneficial ? 'beneficial' : baseSem.polarity),
      }
    }
  }
  // Non-overloaded Cyclonic Rift / targeted dual-mode spells act as spot removal, not a board wipe
  if (baseSem.isBoardWipe && baseSem.isSpotRemoval && !payload.overload && (payload.targetCardId || payload.targetCardIds?.length)) {
    return { ...baseSem, isBoardWipe: false, affectsOwnBoard: false }
  }
  return baseSem
}

function estimateActionManaSpent(action, card, seat) {
  if (Array.isArray(action.manaPlan) && action.manaPlan.length > 0) {
    const tappedMana = action.manaPlan.reduce((s, sel) => s + (sel.colors?.length ?? 1), 0)
    const floating = Object.values(seat?.manaCounters ?? {}).reduce((s, v) => s + (Number(v) || 0), 0)
    if (floating === 0) return tappedMana
  }
  if (action.payload?.morph || action.payload?.disguise) return 3
  const xVal = Number(action.payload?.xValue ?? action.variantMeta?.xValue ?? 0)
  const extraTax = action.sourceZone === 'commander'
    ? 2 * Math.max(
        Number((seat?.partnerCommanderCard?.id === card?.id ? seat?.partnerCount : seat?.commanderCount) ?? 0),
        Number(seat?.commanderCastCounts?.[card?.id] ?? 0),
        Number(card?.battlefieldExits ?? 0),
      )
    : 0
  const costStr = action.payload?.modalBackFace && card?.card_faces?.[1]?.mana_cost
    ? card.card_faces[1].mana_cost
    : action.payload?.adventureFaceIndex === 1 && card?.card_faces?.[1]?.mana_cost
      ? card.card_faces[1].mana_cost
      : (card?.mana_cost ?? '')
  const parsed = parseManaCostString(costStr, { extraGeneric: extraTax, xValue: xVal })
  const baseTotal = Object.values(parsed.cost).reduce((s, v) => (typeof v === 'number' ? s + v : s), 0) + parsed.hybridChoices.length
  return baseTotal || Number(card?.cmc ?? 0) + extraTax
}

function estimateImmediateManaGain(card, effSem, action) {
  if (!card || !effSem.isRamp || action.kind !== 'cast-spell') return 0
  const text = String(card.oracle_text ?? '')
  if (/\benters(?: the battlefield)? tapped\b/i.test(text)) return 0
  if (isCreature(card) && !hasKeyword(card, 'Haste')) return 0
  if (isArtifact(card) || isEnchantment(card) || (isCreature(card) && hasKeyword(card, 'Haste'))) {
    if (/\bAdd \{C\}\{C\}\{C\}\b|\bAdd three mana\b/i.test(text)) return 3
    if (/\bAdd \{C\}\{C\}\b|\bAdd two mana\b/i.test(text)) return 2
    if (/\bAdd \{[WUBRGC]\}\b|\bAdd one mana\b/i.test(text) || (card.landManaOptions?.length ?? 0) > 0 || (card.landManaAbilityOptions?.length ?? 0) > 0) {
      return 1
    }
    if (effSem.ops?.includes('addMana')) return 1
  }
  if (!isCreature(card) && !isArtifact(card) && !isEnchantment(card) && !isPlaneswalker(card) && effSem.ops?.includes('addMana')) {
    const m = text.match(/\bAdd\b([^.]+)/i)
    const pips = m ? (m[1].match(/\{[WUBRGC]\}/g)?.length ?? 1) : 2
    return Math.max(1, pips)
  }
  return 0
}

function evaluateBoardWipeImpact(card, effSem, seats, seat, opponentThreatScores, action) {
  const text = [
    card?.oracle_text ?? '',
    ...(Array.isArray(card?.card_faces) ? card.card_faces.map((f) => f?.oracle_text ?? '') : []),
  ].join('\n')
  const asymmetric = effSem.affectsOpponentsOnly === true || Boolean(action?.payload?.overload && /\byou don't control\b/i.test(text))
  const isExileOrBounceOrMinus = /\b(?:exile all|return all|all creatures get -)\b/i.test(text)
    || effSem.ops?.some((op) => op === 'exile' || op === 'exilePermanent' || op === 'returnToHand' || op === 'move')
  const dmgMatch = text.match(/\bdeals?\s+(\d+|X)\s+damage\s+to\s+each\s+creature\b/i)
  const minusMatch = text.match(/\ball\s+creatures\s+get\s+-(\d+|X)\/-(\d+|X)/i)
  const xVal = Number(action?.payload?.xValue ?? action?.variantMeta?.xValue ?? 0)
  const wipeDamage = dmgMatch ? (dmgMatch[1].toUpperCase() === 'X' ? xVal : Number(dmgMatch[1])) : null
  const wipeMinus = minusMatch ? (minusMatch[2].toUpperCase() === 'X' ? xVal : Number(minusMatch[2])) : null

  const sweepsNonland = /\ball nonland permanents\b/i.test(text)
  const sweepsArtEnch = !sweepsNonland && /\ball (?:artifacts|enchantments)\b/i.test(text) && !/\bcreatures\b/i.test(text)

  const affectsCard = (c) => {
    if (!c || c.isFlipped || isLand(c)) return false
    if (sweepsNonland) return isExileOrBounceOrMinus || !hasKeyword(c, 'Indestructible')
    if (sweepsArtEnch) return (isArtifact(c) || isEnchantment(c)) && (isExileOrBounceOrMinus || !hasKeyword(c, 'Indestructible'))
    if (!isCreature(c)) return false
    const tou = getEffectiveToughness(c) - Number(c.damageMarked ?? 0)
    if (wipeMinus !== null) return wipeMinus >= tou
    if (wipeDamage !== null) return !hasKeyword(c, 'Indestructible') && wipeDamage >= tou
    return isExileOrBounceOrMinus || !hasKeyword(c, 'Indestructible')
  }

  let oppAffectedThreat = 0
  for (const opp of seats) {
    if (opp.occupied === false || opp.isEliminated || opp.id === seat.id) continue
    const mult = 1 + getThreatScoreForSeat(opponentThreatScores, opp.id) / 140
    for (const c of opp.battlefieldCards ?? []) if (affectsCard(c)) oppAffectedThreat += evaluatePermanentThreat(c, opp) * mult
  }
  let ownAffectedThreat = 0
  if (!asymmetric) {
    for (const c of seat.battlefieldCards ?? []) if (affectsCard(c)) ownAffectedThreat += evaluatePermanentThreat(c, seat)
  }
  return { oppAffectedThreat, ownAffectedThreat, netDelta: oppAffectedThreat - ownAffectedThreat * 1.15, isSymmetric: !asymmetric, affectsCard }
}

function resolveStackObjectCard(stackObj) {
  if (!stackObj) return null
  if (stackObj.cardSnapshot && typeof stackObj.cardSnapshot === 'object') return stackObj.cardSnapshot
  if (stackObj.card && typeof stackObj.card === 'object') return stackObj.card
  if (stackObj.sourceCardSnapshot && typeof stackObj.sourceCardSnapshot === 'object') return stackObj.sourceCardSnapshot
  return {
    id: stackObj.sourceCardId ?? stackObj.id,
    name: stackObj.name ?? stackObj.cardName ?? stackObj.label ?? '',
    type_line: stackObj.type_line ?? '', oracle_text: stackObj.oracle_text ?? '',
    mana_cost: stackObj.mana_cost ?? '', cmc: stackObj.cmc, power: stackObj.power, toughness: stackObj.toughness,
  }
}

function scoreMediumLandPlay(action, seats, turnState, seat, manaCtx) {
  const card = findOwnedCard(seat, action.cardId)
  if (!card) return { score: 85, reason: 'land-drop' }

  const isBackLand = action.payload?.faceIndex === 1
  const face = isBackLand && card.card_faces?.[1] ? card.card_faces[1] : card
  const landText = String(face?.oracle_text ?? card.oracle_text ?? '')
  const frontIsSpell = isBackLand && !isLand({ type_line: card.card_faces?.[0]?.type_line ?? '' })

  let entersTapped = /\benters(?: the battlefield)? tapped\b/i.test(landText)
  if (action.payload?.payLife === true || action.payload?.revealCardId) entersTapped = false
  if (entersTapped && /\bunless you control two or fewer other lands\b/i.test(landText) && manaCtx.landCount <= 2) entersTapped = false
  if (entersTapped && /\bunless you control two or more other lands\b/i.test(landText) && manaCtx.landCount >= 2) entersTapped = false

  const produced = getProducedColorsForPermanent(face)
  if (typeof action.payload?.chosenManaColor === 'string') produced.add(action.payload.chosenManaColor)
  if (typeof action.payload?.chosenBasicLandType === 'string') {
    const subMap = { Plains: 'white', Island: 'blue', Swamp: 'black', Mountain: 'red', Forest: 'green' }
    if (subMap[action.payload.chosenBasicLandType]) produced.add(subMap[action.payload.chosenBasicLandType])
  }
  for (const m of landText.matchAll(/\{([WUBRGC])\}/g)) {
    const col = COLOR_SYM_TO_NAME[m[1]]
    if (col) produced.add(col)
  }

  let fixesMissing = false
  let reinforcesMultiPip = false
  for (const col of produced) {
    if (manaCtx.missingColors.has(col)) fixesMissing = true
    const maxPip = manaCtx.maxSingleCardPips.get(col) ?? 0
    if (maxPip >= 2 && (manaCtx.colorSourceCounts.get(col) ?? 0) < maxPip) reinforcesMultiPip = true
  }

  const nextMana = manaCtx.availableMana + 1
  const unlocksOneSpell = manaCtx.playableSpells.some((sp) =>
    sp.cost === nextMana || (fixesMissing && sp.cost <= nextMana && Object.keys(sp.parsedCost).some((c) => produced.has(c) && manaCtx.missingColors.has(c))))
  let unlocksTwoSpells = false
  for (let i = 0; i < manaCtx.playableSpells.length && !unlocksTwoSpells; i += 1) {
    for (let j = i + 1; j < manaCtx.playableSpells.length; j += 1) {
      const a = manaCtx.playableSpells[i]
      const b = manaCtx.playableSpells[j]
      if (a.card.id !== b.card.id && a.cost > 0 && b.cost > 0 && a.cost + b.cost === nextMana) {
        unlocksTwoSpells = true
        break
      }
    }
  }

  let score = 88
  if (fixesMissing) score += entersTapped ? 20 : 28
  else if (reinforcesMultiPip) score += 10

  if (unlocksTwoSpells) {
    score += entersTapped ? -22 : 30
  } else if (unlocksOneSpell) {
    score += entersTapped ? -18 : 24
  } else {
    // No immediate curve play requires +1 mana this turn -> deploy taplands now to preserve untapped basics later!
    score += entersTapped ? 14 : 0
  }

  // MDFC Land vs Spell discipline: preserve spell face when mana is already healthy (landCount >= 5)
  if (frontIsSpell) {
    const hasDedicatedLandInHand = (seat.handCards ?? []).some((h) => h.id !== card.id && isLand(h))
    if (manaCtx.landCount >= 5 && manaCtx.availableMana >= 5 && !unlocksOneSpell && !unlocksTwoSpells) {
      return { score: hasDedicatedLandInHand ? -60 : -25, reason: 'hold-mdfc-for-spell-face' }
    }
    if (hasDedicatedLandInHand) score -= 18
  }

  if (action.sourceZone === 'landImpulse' || action.sourceZone === 'graveyard') score += 12
  void seats
  void turnState
  return { score, reason: entersTapped ? 'tapland-sequencing' : 'untapped-land-sequencing' }
}

function scoreCounterspellOnStack(stackObj, seats, turnState, seat, manaCtx, opponentThreatScores) {
  if (!stackObj || stackObj.controllerSeatId === seat.id) return { score: -200, reason: 'never-counter-own-spell' }
  const oppSeat = seats.find((s) => s.id === stackObj.controllerSeatId) ?? null
  const stackCard = resolveStackObjectCard(stackObj)
  const stackSem = analyzeCardSemantics(stackCard)
  const stackCmc = Number(stackCard?.cmc ?? stackSem.inferredCmc ?? 0)
  const stackThreat = evaluatePermanentThreat(stackCard, oppSeat)
  const oppThreatScore = getThreatScoreForSeat(opponentThreatScores, stackObj.controllerSeatId)
  const archenemyMult = 1 + oppThreatScore / 80
  const isOppCommander = Boolean(stackObj.sourceZone === 'commander' || isCommanderCard(stackCard, oppSeat))

  // 1. Countering opponent's counterspell aimed at our own spell on the stack
  const stackTargets = stackObj.targets ?? []
  const countersOurSpell = stackSem.isCounterspell && stackTargets.some((t) =>
    (turnState.stack ?? []).some((sObj) => sObj.id === t?.stackObjectId && sObj.controllerSeatId === seat.id))
  if (countersOurSpell) return { score: 88, reason: 'protect-own-spell-in-counterwar' }

  // 2. Countering opponent board wipe when we have board presence (or asymmetric wipe against us)
  if (stackSem.isBoardWipe) {
    if (stackSem.affectsOpponentsOnly || manaCtx.myBoardThreat >= 4.5) {
      return { score: 94, reason: 'counter-board-wipe' }
    }
    if (manaCtx.myBoardThreat === 0 && manaCtx.maxOppBoardThreat >= 6) {
      return { score: -35, reason: 'let-opponent-wipe-own-board' }
    }
  }

  // 3. Countering removal / burn targeting our high-value permanent or lethal to our face
  const threatenedMyCard = stackTargets
    .map((t) => (seat.battlefieldCards ?? []).find((c) => c.id === t?.cardId))
    .find(Boolean)
  if (threatenedMyCard) {
    const myCardVal = evaluatePermanentThreat(threatenedMyCard, seat)
    if (myCardVal >= 5.0 || isCommanderCard(threatenedMyCard, seat)) {
      return { score: 74 + Math.min(16, myCardVal), reason: 'counter-removal-on-key-permanent' }
    }
  }
  const targetsMe = stackObj.targetSeatId === seat.id || stackTargets.some((t) => t?.seatId === seat.id)
  if (targetsMe && (seat.lifeTotal ?? 40) <= 10 && isHarmfulSpell(stackCard)) {
    return { score: 85, reason: 'counter-dangerous-player-burn' }
  }

  // 4. Countering opponent Commander, Tutor, Planeswalker, or high-impact threat (CMC >= 4 or high threat)
  if (isOppCommander || stackSem.isTutor || isPlaneswalker(stackCard)
    || stackCmc >= 4 || stackThreat >= 6.0 || stackSem.estimatedImpact >= 6.2) {
    const raw = 62 + Math.min(22, Math.max(stackCmc * 2.5, stackThreat * 2.0, stackSem.estimatedImpact * 2.2))
    return { score: Math.min(95, Number((raw * archenemyMult).toFixed(2))), reason: 'counter-high-impact-threat' }
  }

  // 5. Trivial low-impact spell (e.g. 1/1 creature or minor cantrip): save Counterspell!
  return { score: -28, reason: 'save-counterspell-against-trivial-spell' }
}

function findReactiveHoldRequirement(seats, turnState, seat, manaCtx) {
  const turn = Number(turnState?.turnNumber ?? 1)
  if (turn <= 3) return null
  let bestReserveCost = null
  let holdStrength = 0

  for (const h of seat.handCards ?? []) {
    const isInstant = /\bInstant\b/i.test(h.type_line ?? '') || hasKeyword(h, 'Flash')
      || h.rulesSpell?.speed === 'instant' || h.rulesSpell?.flash === true
    if (!isInstant) continue
    const sem = analyzeCardSemantics(h)
    if (!sem.isCounterspell && !sem.isSpotRemoval && !sem.isProtection) continue
    const cost = Number(h.cmc ?? 2)
    if (cost > manaCtx.availableMana) continue
    if (!solveManaForCost(seats, seat, h.mana_cost ?? '', { turnState }).canPay) continue

    const aheadWithShield = (sem.isCounterspell || sem.isProtection)
      && manaCtx.myBoardThreat >= 7 && manaCtx.myBoardThreat >= manaCtx.maxOppBoardThreat * 1.1
    const dangerousOpponent = seats.some((s) => s.id !== seat.id && s.occupied !== false && !s.isEliminated
      && ((s.battlefieldCards ?? []).filter(isLand).length >= 4 || evaluatePermanentThreat(s.commanderCard, s) >= 7))

    if (aheadWithShield || (sem.isCounterspell && dangerousOpponent && manaCtx.myBoardThreat >= 5)) {
      const strength = aheadWithShield ? 20 : 14
      if (strength > holdStrength || (strength === holdStrength && (bestReserveCost === null || cost < bestReserveCost))) {
        holdStrength = strength
        bestReserveCost = cost
      }
    }
  }
  return bestReserveCost !== null ? { reserveCost: bestReserveCost, holdPenalty: holdStrength } : null
}

function scoreMediumProactiveAction(action, seats, turnState, seat, ctx) {
  const { manaCtx, opponentThreatScores, hasActiveAttacks, plannedSymmetricWipe, reactiveHold, allCandidates } = ctx
  const card = findOwnedCard(seat, action.cardId)
  const stack = turnState.stack ?? []
  const step = turnState.step ?? ''
  const isMyTurn = turnState.activeSeatId === seat.id
  const isPreMain = isMyTurn && step === 'precombatMain' && stack.length === 0
  const isPostMain = isMyTurn && step === 'postcombatMain' && stack.length === 0
  const isMainEmpty = isPreMain || isPostMain
  const turn = Number(turnState.turnNumber ?? 1)

  if (action.kind === 'tap-land-for-mana') return { score: stack.length > 0 ? 88 : 68, reason: 'bank-retained-mana' }
  if (action.kind === 'roll-planar-die') return { score: isPostMain ? 14 : 6, reason: 'free-planar-die' }
  if (action.kind === 'cycle-card') {
    const sc = (manaCtx.totalLands <= 2 && manaCtx.availableMana >= 2) ? 48 : (manaCtx.totalLands >= 6 && !isMyTurn && step === 'endStep') ? 34 : (isPostMain ? 12 : -6)
    return { score: sc, reason: 'cycle-card' }
  }

  const effSem = resolveEffectiveActionSemantics(action, card)
  const { cardIds, seatIds, stackObjectIds } = collectPayloadTargets(action.payload)
  const text = [
    card?.oracle_text ?? '',
    ...(Array.isArray(card?.card_faces) ? card.card_faces.map((f) => f?.oracle_text ?? '') : []),
  ].join('\n')
  const costC = estimateActionManaSpent(action, card, seat)
  const isInstantAction = action.kind !== 'cast-spell'
    || /\bInstant\b/i.test(card?.type_line ?? '') || hasKeyword(card, 'Flash')
    || card?.rulesSpell?.speed === 'instant' || card?.rulesSpell?.flash === true

  // 1. Stack-targeted actions (Counterspells)
  if (stackObjectIds.length > 0) {
    const targetObj = stack.find((o) => o.id === stackObjectIds[0])
    if (!targetObj) return { score: -120, reason: 'missing-stack-target' }
    if (effSem.isCounterspell || effSem.polarity === 'hostile') {
      return scoreCounterspellOnStack(targetObj, seats, turnState, seat, manaCtx, opponentThreatScores)
    }
  }

  // 2. Zero self-sabotage & hostile/beneficial target polarity checks
  const hostile = effSem.polarity === 'hostile' || effSem.isSpotRemoval || isHarmfulSpell(card)
  const beneficialTarget = !hostile && (effSem.isCombatTrick || effSem.isProtection
    || /\b(?:gets? \+\d+|gains? |indestructible|hexproof|lifelink|\+1\/\+1 counter|equip|attach)\b/i.test(text))

  if (cardIds.length > 0) {
    const myPermIds = new Set((seat.battlefieldCards ?? []).map((c) => c.id))
    const hitsOwnPerm = cardIds.some((id) => myPermIds.has(id))
    if (hostile && hitsOwnPerm && !effSem.isRecursion) return { score: -150, reason: 'avoid-self-removal' }
    if (beneficialTarget && !hitsOwnPerm) return { score: -80, reason: 'avoid-buffing-opponent' }
  }
  if (seatIds.length > 0 && hostile && seatIds.includes(seat.id) && seatIds.length === 1) {
    return { score: -150, reason: 'avoid-self-burn' }
  }

  // 3. Board-Wipe evaluation (`netDelta = oppAffected - ownAffected * 1.15`)
  if (effSem.isBoardWipe && action.kind === 'cast-spell') {
    const wipe = evaluateBoardWipeImpact(card, effSem, seats, seat, opponentThreatScores, action)
    if (wipe.oppAffectedThreat < 4) return { score: -65, reason: 'hold-board-wipe-empty-opp-board' }
    if (wipe.netDelta >= 5.0 || (manaCtx.oppLethalBoard && wipe.netDelta >= -2.0)) {
      const wipeScore = 62 + Math.min(48, wipe.netDelta * 2.1) + (manaCtx.oppLethalBoard ? 28 : 0)
      return { score: Number(wipeScore.toFixed(2)), reason: 'profitable-board-wipe' }
    }
    return { score: Number((-45 + wipe.netDelta * 2).toFixed(2)), reason: 'refuse-board-wipe-while-ahead' }
  }

  // 4. Activated abilities & keyword abilities tactical timing
  if (action.kind === 'activate-land-ability' || action.kind === 'activate-keyword-ability') {
    if (effSem.isManaAbility) {
      const scalingPerm = (seat.battlefieldCards ?? []).find((p) => /\bdon't lose unspent (?:[a-z]+ )?mana\b/i.test(p.oracle_text ?? ''))
      if (scalingPerm) {
        const savesOnStack = stack.some((o) => o.controllerSeatId !== seat.id && (o.targetCardId === scalingPerm.id || (o.targets ?? []).some((t) => t?.cardId === scalingPerm.id)))
        if (savesOnStack) return { score: 86, reason: 'pump-mana-scaling-threat-against-removal' }
        const pumpsInCombat = step === 'declareBlockers' && !allCandidates.some((c) => c.kind === 'declare-blocker')
          && ((turnState.attackers ?? []).some((a) => a.cardId === scalingPerm.id) || (turnState.blockers ?? []).some((b) => b.cardId === scalingPerm.id))
        if (pumpsInCombat) return { score: 65, reason: 'pump-mana-scaling-threat-in-combat' }
        if (!isMyTurn && step === 'endStep') return { score: 35, reason: 'bank-unspent-mana-endstep' }
      }
      return { score: -15, reason: 'avoid-floating-unused-mana' }
    }
    const rawAb = card?.landActivatedAbilities?.[action.payload?.abilityIndex ?? 0]
    const abLabel = `${action.label ?? ''} ${rawAb?.label ?? ''}`

    // Firebreathing / temporary self-pump abilities (`{R}: +1/+0 until end of turn`): activate in combat damage window!
    const isTempPumpAbility = !effSem.isCardDraw && !effSem.isSpotRemoval && !effSem.isThreat
      && /\bgets? \+\d+\/\+\d+ until end of turn\b/i.test(`${text} ${abLabel}`)
    if (isTempPumpAbility) {
      const postBlockersWindow = step === 'declareBlockers' && !allCandidates.some((c) => c.kind === 'declare-blocker')
      const isAttacking = (turnState.attackers ?? []).some((a) => a.cardId === action.cardId)
      const isBlocking = (turnState.blockers ?? []).some((b) => b.cardId === action.cardId)
      if (postBlockersWindow && (isAttacking || isBlocking)) return { score: 45, reason: 'combat-firebreathing-pump' }
      return { score: -25, reason: 'save-pump-ability-for-combat' }
    }

    // Instant tap-to-create-tokens / draw engines on creatures (e.g. Krenko): hold open to block, fire on opponent endStep or in response to removal!
    const isInstantCreatureTapEngine = action.kind === 'activate-land-ability' && isCreature(card)
      && rawAb?.tapCost !== false && !rawAb?.sorceryOnly && !rawAb?.sorcerySpeed && !rawAb?.yourTurnOnly && !rawAb?.requiresControllerTurn
      && (effSem.isThreat || effSem.isCardDraw || effSem.ops?.some((op) => op === 'createTokens' || op === 'createToken'))
    if (isInstantCreatureTapEngine) {
      const threatenedOnStack = stack.some((o) => o.controllerSeatId !== seat.id
        && (o.targetCardId === card.id || (o.targets ?? []).some((t) => t?.cardId === card.id) || analyzeCardSemantics(resolveStackObjectCard(o)).isBoardWipe))
      if (threatenedOnStack) return { score: 92, reason: 'activate-tap-engine-in-response-to-removal' }
      if (!isMyTurn && step === 'endStep') return { score: 74, reason: 'end-step-tap-engine-haste-tokens' }
      return { score: -8, reason: 'hold-tap-engine-for-opponent-endstep' }
    }

    if (action.payload?.abilityName === 'equip') {
      const tgt = (seat.battlefieldCards ?? []).find((c) => c.id === action.payload?.targetCardId)
      const readyAttacker = tgt && isUntapped(tgt) && !isSummoningSick(tgt, turnState)
      return { score: isPreMain && readyAttacker ? 48 : 26, reason: 'equip-creature' }
    }
    if (action.payload?.abilityName === 'crew') {
      return { score: (isPreMain || step === 'beginningOfCombat' || (!isMyTurn && step === 'declareAttackers')) ? 30 : -10, reason: 'crew-vehicle' }
    }
    return {
      score: 22 + effSem.estimatedImpact * 3 + (!isMyTurn && step === 'endStep' && effSem.isCardDraw ? 16 : 0),
      reason: 'activate-value-ability',
    }
  }

  // 5. Protection & Combat Tricks: fire in response to threats or lethal combat, NEVER into empty main-phase air!
  if ((effSem.isProtection || effSem.isCombatTrick) && !isCreature(card) && !isArtifact(card) && !isEnchantment(card) && !isPlaneswalker(card)) {
    if (stack.length > 0) {
      const oppStack = stack.filter((o) => o.controllerSeatId !== seat.id)
      const savesTarget = oppStack.some((o) => {
        const oSem = analyzeCardSemantics(resolveStackObjectCard(o))
        if (oSem.isBoardWipe && effSem.isProtection) return manaCtx.myBoardThreat >= 5
        const oTgts = o.targets ?? []
        return cardIds.length > 0
          ? cardIds.some((id) => oTgts.some((t) => t?.cardId === id) || o.targetCardId === id)
          : oTgts.some((t) => (seat.battlefieldCards ?? []).some((c) => c.id === t?.cardId && evaluatePermanentThreat(c, seat) >= 4.5))
      })
      if (savesTarget) return { score: 80, reason: 'protect-permanent-from-stack-threat' }
      return { score: -35, reason: 'hold-protection-no-matching-threat' }
    }
    if (step === 'declareBlockers' && cardIds.length > 0) {
      const myCreature = (seat.battlefieldCards ?? []).find((c) => c.id === cardIds[0])
      if (myCreature) {
        const atkEntry = (turnState.attackers ?? []).find((a) => a.cardId === myCreature.id)
        const blkEntries = atkEntry ? (turnState.blockers ?? []).filter((b) => b.attackerId === myCreature.id) : []
        if (atkEntry && blkEntries.length > 0) {
          const defSeat = seats.find((s) => s.id === atkEntry.defenderSeatId)
          const blkCards = blkEntries.map((b) => (defSeat?.battlefieldCards ?? []).find((c) => c.id === b.cardId)).filter(Boolean)
          const baseEx = simulateMultiBlockExchange(myCreature, blkCards, { attackingSeat: seat, defendingSeat: defSeat })
          if (baseEx.attackerDies || baseEx.deadBlockerIds.length < blkCards.length) {
            return { score: 68, reason: 'combat-trick-exchange-swing' }
          }
        }
        if ((turnState.blockers ?? []).some((b) => b.cardId === myCreature.id)) {
          return { score: 66, reason: 'combat-trick-blocker-swing' }
        }
      }
    }
    return { score: -35, reason: 'hold-combat-or-protection-trick' }
  }

  // 6. Pre-sweeper sandbagging: do NOT deploy sweepable permanents right before casting a planned symmetric wipe!
  const isPermanentSpell = Boolean(
    action.payload?.morph || action.payload?.disguise
    || ((isCreature(card) || isArtifact(card) || isEnchantment(card) || isPlaneswalker(card)) && !action.payload?.adventureFaceIndex),
  )
  if (isMainEmpty && isPermanentSpell && plannedSymmetricWipe && plannedSymmetricWipe.affectsCard(card)) {
    return { score: -80, reason: 'sandbag-permanent-before-board-wipe' }
  }

  // 7. Spot Removal & Burn scoring (archenemy multiplier, fixed-damage lethality check, 2-for-1 & blocker clearing)
  if (effSem.isSpotRemoval || (hostile && (cardIds.length > 0 || seatIds.length > 0))) {
    const fixedDmgMatch = text.match(/\bdeals?\s+(\d+|X)\s+damage\b/i)
    const minusMatch = text.match(/\bgets?\s+-(\d+|X)\/-(\d+|X)\b/i)
    const xVal = Number(action.payload?.xValue ?? action.variantMeta?.xValue ?? 0)
    const fixedDmg = fixedDmgMatch
      ? (fixedDmgMatch[1].toUpperCase() === 'X' ? xVal : Number(fixedDmgMatch[1]))
      : (action.payload?.kicker && /\bkicked\b.*?\bdeals?\s+(\d+)\s+damage/i.test(text) ? Number(RegExp.$1) : null)
    const fixedMinus = minusMatch ? (minusMatch[2].toUpperCase() === 'X' ? xVal : Number(minusMatch[2])) : null

    // Direct player burn
    if (seatIds.length > 0 && cardIds.length === 0) {
      const oppSeat = seats.find((s) => s.id === seatIds[0])
      const oppLife = Number(oppSeat?.lifeTotal ?? 40)
      const dmgEst = fixedDmg ?? Math.max(2, xVal)
      if (oppSeat && dmgEst >= oppLife) return { score: 140, reason: 'lethal-burn-finish' }
      const canHitCreatures = /\b(?:any target|creature or player|creature or planeswalker)\b/i.test(text)
      if (isInstantAction && oppLife > 10 && (isMainEmpty || canHitCreatures)) {
        return { score: -18, reason: 'hold-flexible-burn-for-creatures-or-low-life' }
      }
      return { score: (oppLife <= 10 ? 36 : 14) + getThreatScoreForSeat(opponentThreatScores, seatIds[0]) * 0.2, reason: 'player-burn-pressure' }
    }

    if (cardIds.length > 0) {
      const { card: targetCard, ownerSeat: targetOwner } = findCardAnywhere(seats, cardIds[0])
      if (targetCard && targetOwner && targetOwner.id !== seat.id) {
        if (isCreature(targetCard)) {
          const remTou = getEffectiveToughness(targetCard) - Number(targetCard.damageMarked ?? 0)
          if (fixedDmg !== null && (hasKeyword(targetCard, 'Indestructible') || fixedDmg < remTou)) return { score: -35, reason: 'burn-insufficient-to-kill-creature' }
          if (fixedMinus !== null && fixedMinus < remTou) return { score: -25, reason: 'minus-spell-insufficient-to-kill' }
          if (/\bdestroy target\b/i.test(text) && hasKeyword(targetCard, 'Indestructible')) return { score: -45, reason: 'destroy-cannot-kill-indestructible' }
        }
        const archenemyMult = 1 + getThreatScoreForSeat(opponentThreatScores, targetOwner.id) / 55
        const targetPermThreat = evaluatePermanentThreat(targetCard, targetOwner)
        let removalScore = (18 + targetPermThreat * 3.4) * archenemyMult

        const twoForOne = stack.some((o) => o.controllerSeatId !== seat.id
          && (o.targetCardId === targetCard.id || (o.targets ?? []).some((t) => t?.cardId === targetCard.id)))
        if (twoForOne) return { score: removalScore + 45, reason: 'two-for-one-stack-removal' }

        const hasReadyAttackers = (seat.battlefieldCards ?? []).some(
          (c) => isCreature(c) && isUntapped(c) && !hasKeyword(c, 'Defender') && !isSummoningSick(c, turnState) && getEffectivePower(c) > 0,
        )
        const clearsUntappedBlocker = isPreMain && hasReadyAttackers && isCreature(targetCard) && isUntapped(targetCard)
        if (clearsUntappedBlocker) removalScore += 24
        if (isInstantAction && isMainEmpty && !clearsUntappedBlocker && targetPermThreat < 7.5) {
          return { score: -14, reason: 'hold-instant-removal-for-reactive-window' }
        }
        if (isInstantAction && !isMyTurn && ['beginningOfCombat', 'declareAttackers', 'endStep'].includes(step)) removalScore += 20
        return { score: Number(removalScore.toFixed(2)), reason: 'spot-removal-archenemy-weighted' }
      }
    }
  }

  // 8. Proactive Curve Sequencing, Multi-Spell Efficiency & Main-Phase Discipline
  let score = 20 + effSem.estimatedImpact * 2.8 + Math.min(10, costC * 1.4)
  let reason = 'proactive-development'
  const immGain = estimateImmediateManaGain(card, effSem, action)
  const postCastMana = Math.max(0, manaCtx.availableMana - costC) + immGain
  const unlocksFollowupSpell = isMainEmpty && manaCtx.playableSpells.some(
    (sp) => sp.card.id !== action.cardId && sp.cost > 0 && sp.cost <= postCastMana,
  )

  if (effSem.isRamp) {
    if (turn <= 5 || manaCtx.landCount <= 5) { score += turn <= 3 ? 28 : 20; reason = 'early-mana-ramp' }
    if (immGain > 0 && unlocksFollowupSpell) { score += 36; reason = 'immediate-mana-rock-enables-second-spell' }
    else if (unlocksFollowupSpell) score += 18
  } else if (unlocksFollowupSpell && costC > 0) {
    score += 16 + Math.min(8, costC * 1.5)
    reason = 'two-spell-curve-sequence'
  }

  const noLandPlayedYet = Number(turnState.landPlaysThisTurn ?? 0) === 0
  if (isMainEmpty && effSem.isCardDraw && costC <= 2 && noLandPlayedYet && manaCtx.landCount < 4) {
    score += (manaCtx.landsInHand === 0 || manaCtx.missingColors.size > 0) ? 52 : 16
    reason = 'cantrip-before-land-drop'
  } else if (effSem.isCardDraw) {
    if (isInstantAction && isMainEmpty && reactiveHold) { score -= 22; reason = 'hold-instant-draw-with-reactive-mana' }
    else if (isInstantAction && !isMyTurn && step === 'endStep') { score += 26; reason = 'end-step-instant-card-draw' }
    else score += (seat.handCards?.length ?? 0) <= 3 ? 16 : 9
  }

  if (effSem.isTutor && isMainEmpty) score += 16
  if (isCreature(card)) score += Math.min(14, getEffectivePower(card) * 1.5 + getEffectiveToughness(card) * 0.7)
  if (/\bfor each unspent [a-z]+ mana\b/i.test(text)) {
    if (manaCtx.availableMana >= costC + 2) score += 18
    else if (turn <= 5 && (seat.handCards?.length ?? 0) > 0 && manaCtx.availableMana <= costC) return { score: -10, reason: 'wait-one-turn-to-bank-mana-for-scaling-threat' }
  }
  if (isPlaneswalker(card)) score += 14
  if (action.sourceZone === 'commander') score += 8
  if (['graveyard', 'escape', 'foretell', 'landImpulse'].includes(action.sourceZone)) score += 10
  if (action.variantMeta?.kicked || action.variantMeta?.entwine || action.variantMeta?.offspring) score += 8

  // Precombat vs Postcombat Main Phase Discipline
  if (isPreMain && hasActiveAttacks) {
    const hasCombatImpact = hasKeyword(card, 'Haste') || effSem.isSpotRemoval || effSem.isCombatTrick
      || /\b(?:creatures you control get \+|other [a-z]+ creatures you control get \+|gains? haste|whenever .* attacks)\b/i.test(text)
      || (effSem.isRamp && immGain > 0 && unlocksFollowupSpell)
      || (effSem.isCardDraw && noLandPlayedYet && manaCtx.landCount < 4 && manaCtx.landsInHand === 0)
    const feedsScalingTapEngine = isCreature(card) && (seat.battlefieldCards ?? []).some(
      (p) => isUntapped(p) && /\bwhere X is the number of ([A-Za-z]+)s you control\b/i.test(p.oracle_text ?? ''),
    )
    if (!hasCombatImpact && !feedsScalingTapEngine) return { score: -12, reason: 'hold-for-postcombat-main' }
    if (hasCombatImpact) { score += 18; reason = 'precombat-combat-multiplier' }
  }

  // Reactive mana reservation against low-impact filler plays (Turns 4+)
  if (isMainEmpty && reactiveHold && manaCtx.availableMana - costC < reactiveHold.reserveCost && score < 52) {
    score -= reactiveHold.holdPenalty
    if (score < 0) reason = 'reserve-mana-for-instant-interaction'
  }

  return { score: Number(score.toFixed(2)), reason }
}

export function rankMediumCandidates(seats, turnState, seatId, rawCandidates = null, options = {}) {
  const effectiveSeatId = resolveEffectiveActingSeatId(seats, turnState, seatId)
  if (effectiveSeatId === null) return []
  const seat = (seats ?? []).find((s) => s.id === effectiveSeatId)
  if (!seat) return []

  const rng = options.rng ?? createRng(options.seed ?? 1)
  const failedActionKeys = options.failedActionKeys ?? null
  const candidates = Array.isArray(rawCandidates)
    ? rawCandidates
    : getCandidateActions(seats, turnState, seatId, {
        ...options,
        rng,
        expandCandidates: options.expandCandidates ?? true,
        allowMultiBlock: options.allowMultiBlock ?? true,
      })
  if (candidates.length === 0) return []

  const opponentThreatScores = options.opponentThreatScores ?? computeOpponentThreatScores(seats, turnState, effectiveSeatId)
  const manaCtx = analyzeSeatManaContext(seats, turnState, seat)

  // 1. Mandatory / Pending-choice resolution
  const mandatory = candidates.filter((a) => MANDATORY_DECISION_KINDS.has(a.kind))
  if (mandatory.length > 0) {
    if (mandatory.some((a) => a.kind === 'order-combat-blockers')) {
      const picked = selectNextAttackAction(seats, turnState, effectiveSeatId, mandatory, { opponentThreatScores, failedActionKeys })
      return mandatory.map((a) => ({
        action: picked && a.actionKey === picked.actionKey ? picked : a,
        score: picked && a.actionKey === picked.actionKey ? 1050 : 990,
        reason: 'order-combat-blockers',
      })).sort((a, b) => b.score - a.score)
    }
    if (mandatory.some((a) => a.kind === 'unassign-blocker')) {
      const picked = selectNextBlockAction(seats, turnState, effectiveSeatId, mandatory, { opponentThreatScores, failedActionKeys })
      return mandatory.map((a) => ({
        action: a,
        score: picked && a.actionKey === picked.actionKey ? 1050 : 990,
        reason: 'repair-illegal-blockers',
      })).sort((a, b) => b.score - a.score)
    }
    return mandatory.map((cand) => {
      const refined = refineDecisionActionMedium(seats, turnState, seat, cand, { rng, failedActionKeys, opponentThreatScores, manaCtx })
      return { action: refined, score: scoreMandatoryCandidateMedium(seats, turnState, seat, refined, { manaCtx }), reason: 'mandatory-decision' }
    }).sort((a, b) => b.score - a.score)
  }

  // 2. Combat declarations via Wave 1 Combinatorial Combat Solver (#28)
  if (candidates.some((a) => a.kind === 'declare-attacker')) {
    const nextAtk = selectNextAttackAction(seats, turnState, effectiveSeatId, candidates, { opponentThreatScores, failedActionKeys })
    const pkg = planAttackPackage(seats, turnState, effectiveSeatId, { opponentThreatScores, failedActionKeys })
    const rankMap = new Map(pkg.attacks.map((p, idx) => [`${p.cardId}:${p.defenderSeatId}`, idx]))
    return candidates.map((cand) => {
      if (nextAtk && cand === nextAtk && cand.kind === 'declare-attacker') {
        return { action: cand, score: 500, reason: pkg.killsOpponentIds.length > 0 ? 'lethal-alpha-strike' : 'combat-solver-attack' }
      }
      if (cand.kind === 'declare-attacker') {
        const idx = rankMap.get(`${cand.cardId}:${cand.payload?.defenderSeatId}`)
        return idx !== undefined
          ? { action: cand, score: 480 - idx * 2, reason: 'planned-package-attacker' }
          : { action: cand, score: cand.isForcedAttacker ? 200 : -50, reason: 'unprofitable-attack' }
      }
      if (cand.kind === 'pass-priority') return { action: cand, score: nextAtk?.kind === 'pass-priority' ? 500 : 10, reason: 'finalize-attackers' }
      return { action: cand, score: -100, reason: 'defer-until-attackers-declared' }
    }).sort((a, b) => b.score - a.score)
  }

  if (candidates.some((a) => a.kind === 'declare-blocker')) {
    const nextBlk = selectNextBlockAction(seats, turnState, effectiveSeatId, candidates, { opponentThreatScores, failedActionKeys })
    const blkPlan = planBlockAssignments(seats, turnState, effectiveSeatId, { opponentThreatScores, failedActionKeys })
    const rankMap = new Map(blkPlan.flatAssignments.map((f, idx) => [`${f.blockerId}:${f.attackerId}`, idx]))
    return candidates.map((cand) => {
      if (nextBlk && cand === nextBlk && cand.kind === 'declare-blocker') return { action: cand, score: 500, reason: 'combat-solver-block' }
      if (cand.kind === 'declare-blocker') {
        const idx = rankMap.get(`${cand.cardId}:${cand.payload?.attackerId}`)
        return idx !== undefined
          ? { action: cand, score: 480 - idx * 2, reason: 'planned-multi-block' }
          : { action: cand, score: -50, reason: 'unprofitable-block' }
      }
      if (cand.kind === 'pass-priority') return { action: cand, score: nextBlk?.kind === 'pass-priority' ? 500 : 10, reason: 'finalize-blockers' }
      return { action: cand, score: -100, reason: 'defer-until-blockers-declared' }
    }).sort((a, b) => b.score - a.score)
  }

  // 3. Normal Priority Window: unified ranking across lands, proactive curve, sweepers & stack interaction
  const isPreMainEmpty = turnState.activeSeatId === seat.id && turnState.step === 'precombatMain' && (turnState.stack?.length ?? 0) === 0
  const hasActiveAttacks = isPreMainEmpty
    ? planAttackPackage(seats, turnState, seat.id, { opponentThreatScores, failedActionKeys }).attacks.length > 0 : false

  let plannedSymmetricWipe = null
  if (turnState.activeSeatId === seat.id && ['precombatMain', 'postcombatMain'].includes(turnState.step ?? '') && (turnState.stack?.length ?? 0) === 0) {
    for (const cand of candidates) {
      if (cand.kind !== 'cast-spell') continue
      const card = findOwnedCard(seat, cand.cardId)
      const effSem = resolveEffectiveActionSemantics(cand, card)
      if (!effSem.isBoardWipe) continue
      const wipe = evaluateBoardWipeImpact(card, effSem, seats, seat, opponentThreatScores, cand)
      if (wipe.isSymmetric && wipe.oppAffectedThreat >= 4 && (wipe.netDelta >= 5.0 || (manaCtx.oppLethalBoard && wipe.netDelta >= -2.0))) {
        if (!plannedSymmetricWipe || wipe.netDelta > plannedSymmetricWipe.netDelta) plannedSymmetricWipe = wipe
      }
    }
  }

  const reactiveHold = (turnState.activeSeatId === seat.id && (turnState.stack?.length ?? 0) === 0)
    ? findReactiveHoldRequirement(seats, turnState, seat, manaCtx) : null
  const ctx = { manaCtx, opponentThreatScores, hasActiveAttacks, plannedSymmetricWipe, reactiveHold, allCandidates: candidates }

  return candidates.map((cand) => {
    if (cand.kind === 'pass-priority') return { action: cand, score: 0, reason: 'pass-priority' }
    const res = cand.kind === 'play-land'
      ? scoreMediumLandPlay(cand, seats, turnState, seat, manaCtx)
      : scoreMediumProactiveAction(cand, seats, turnState, seat, ctx)
    return { action: cand, score: res.score, reason: res.reason }
  }).sort((a, b) => b.score - a.score)
}

export function chooseActionMedium(seats, turnState, seatId, candidates = null, options = {}) {
  return rankMediumCandidates(seats, turnState, seatId, candidates, options)[0]?.action ?? null
}
