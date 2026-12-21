// Board-aware heuristic policy (v1) for the playable AI opponent (#359).
// Operates strictly on the AI seat's redacted `table-state` / `turn-state`
// (legal open information + the AI's own hand/zones). Pluggable via `chooseAction(..., { policy: 'v1' })`.

import { createRng } from './rng.mjs'
import { estimateTotalAvailableMana } from './mana-solver.mjs'

export const MANDATORY_DECISION_KINDS = new Set([
  'mulligan',
  'keep-hand',
  'resolve-keyword-choice',
  'cast-offer',
  'resolve-ward-payment',
  'cast-discover',
  'resolve-discover',
  'cast-cascade',
  'resolve-cascade',
  'resolve-madness',
  'resolve-landcycling',
  'resolve-inspection',
  'advance-combat-step',
  'resolve-combat-damage',
  'unassign-blocker',
  'order-combat-blockers',
])

function hasKw(card, keyword) {
  const target = keyword.toLowerCase()
  return Array.isArray(card?.keywords)
    && card.keywords.some((kw) => String(kw).toLowerCase() === target)
}

function isCreature(card) {
  return /\bCreature\b/i.test(card?.type_line ?? '')
}

function isLand(card) {
  return /\bLand\b/i.test(card?.type_line ?? '')
}

function isPlaneswalker(card) {
  return /\bPlaneswalker\b/i.test(card?.type_line ?? '')
}

function isArtifact(card) {
  return /\bArtifact\b/i.test(card?.type_line ?? '')
}

function isEnchantment(card) {
  return /\bEnchantment\b/i.test(card?.type_line ?? '')
}

function parseStat(value) {
  const n = Number(value)
  return Number.isFinite(n) ? n : 0
}

function getEffectivePower(card) {
  if (typeof card?.derivedPower === 'number' && Number.isFinite(card.derivedPower)) {
    return Math.max(0, card.derivedPower)
  }
  const plus = Number(card?.plusOneCounters ?? card?.counters?.['+1/+1'] ?? 0)
  const minus = Number(card?.counters?.['-1/-1'] ?? 0)
  return Math.max(0, parseStat(card?.power) + plus - minus)
}

function getEffectiveToughness(card) {
  if (typeof card?.derivedToughness === 'number' && Number.isFinite(card.derivedToughness)) {
    return Math.max(0, card.derivedToughness)
  }
  const plus = Number(card?.plusOneCounters ?? card?.counters?.['+1/+1'] ?? 0)
  const minus = Number(card?.counters?.['-1/-1'] ?? 0)
  return Math.max(0, parseStat(card?.toughness) + plus - minus)
}

function seatHasPendingChoice(seat, turnState) {
  if (!seat) return false
  return Boolean(
    seat.pendingRulesChoice
    || seat.pendingDiscover
    || seat.pendingCascade
    || seat.pendingMadness
    || seat.pendingLandcycling
    || seat.pendingInspection
    || turnState?.pendingWardPayment?.payerSeatId === seat.id,
  )
}

export function resolveEffectiveActingSeatId(seats, turnState, seatId) {
  const control = turnState?.controlledPlayerTurn
  if (!control
    || !Number.isSafeInteger(control.controllerSeatId)
    || !Number.isSafeInteger(control.targetSeatId)
    || control.controllerSeatId === control.targetSeatId
    || turnState.activeSeatId !== control.targetSeatId) {
    return seatId
  }
  const targetSeat = seats.find((s) => s.id === control.targetSeatId && s.occupied && !s.isEliminated)
  const controllerSeat = seats.find((s) => s.id === control.controllerSeatId && s.occupied && !s.isEliminated)
  if (!targetSeat || !controllerSeat) return seatId

  // Controlled target seat cannot act while another player controls its turn
  if (seatId === control.targetSeatId) return null

  // Controller seat acts on behalf of the controlled target seat whenever targetSeat would act
  if (seatId === control.controllerSeatId) {
    if (seatHasPendingChoice(controllerSeat, turnState)) return controllerSeat.id
    if (seatHasPendingChoice(targetSeat, turnState)) return targetSeat.id
    const decisionSeatId = Number.isSafeInteger(turnState.prioritySeatId)
      ? turnState.prioritySeatId
      : turnState.activeSeatId
    return decisionSeatId === targetSeat.id ? targetSeat.id : controllerSeat.id
  }

  return seatId
}

export function evaluatePermanentThreat(card, seat = null) {
  if (!card) return 0
  let score = 0
  const text = String(card.oracle_text ?? '')

  if (isCreature(card)) {
    const p = getEffectivePower(card)
    const t = getEffectiveToughness(card)
    score += p * 1.4 + t * 0.6 + 1.5
    if (hasKw(card, 'Flying')) score += 1.5
    if (hasKw(card, 'Deathtouch')) score += 2.2
    if (hasKw(card, 'Double strike')) score += Math.max(2, p * 1.2)
    if (hasKw(card, 'First strike')) score += 1.2
    if (hasKw(card, 'Trample')) score += 0.8
    if (hasKw(card, 'Lifelink')) score += 1.4
    if (hasKw(card, 'Indestructible')) score += 3.0
    if (hasKw(card, 'Hexproof')) score += 1.5
    if (hasKw(card, 'Vigilance')) score += 0.8
    if (hasKw(card, 'Menace')) score += 1.0
    if (/\bwhenever\b|\bdraw a card\b|\badd \{/i.test(text)) score += 1.5
  } else if (isPlaneswalker(card)) {
    score += 5.0 + parseStat(card.loyalty) * 1.2
  } else if (isArtifact(card) || isEnchantment(card)) {
    score += 2.0 + Math.min(6, Number(card.cmc ?? 0) * 0.6)
    if (/\badd \{|\bdraw\b|\bwhenever\b|\beach opponent\b/i.test(text)) score += 2.0
  } else if (isLand(card)) {
    score += 1.2
    if (!/\bBasic\b/i.test(card.type_line ?? '')) score += 0.5
  } else {
    score += 1.0
  }

  if (seat?.commanderCard?.name && card.name === seat.commanderCard.name) {
    score += 3.5
  }
  return score
}

export function evaluateHandCardValue(card, landCountOnBoard) {
  if (!card) return 0
  if (isLand(card)) {
    // Early lands are high value; excess lands late game are low value (ideal discard fodder)
    return landCountOnBoard < 4 ? 7 : landCountOnBoard < 6 ? 3.5 : 1.0
  }
  const cmc = Number(card.cmc ?? 2)
  const text = String(card.oracle_text ?? '')
  let score = 4.0
  if (cmc <= landCountOnBoard + 2) score += 2.5
  else score -= Math.min(3, (cmc - landCountOnBoard - 2) * 0.7)
  if (/\bdraw\b|\bsearch your library\b|\bdestroy\b|\bexile\b|\bcounter target\b/i.test(text)) score += 2.0
  if (isCreature(card)) score += getEffectivePower(card) * 0.4 + 1.0
  if (isPlaneswalker(card)) score += 3.0
  return score
}

export function evaluateBoardState(seats, seatId) {
  const me = seats.find((s) => s.id === seatId)
  if (!me || me.isEliminated) return -1000
  const opponents = seats.filter((s) => s.occupied && !s.isEliminated && s.id !== seatId)
  if (opponents.length === 0) return 1000

  const myBoard = (me.battlefieldCards ?? []).reduce((sum, c) => sum + evaluatePermanentThreat(c, me), 0)
  const oppBoardAvg = opponents.reduce(
    (sum, opp) => sum + (opp.battlefieldCards ?? []).reduce((s, c) => s + evaluatePermanentThreat(c, opp), 0),
    0,
  ) / opponents.length

  const myLife = Math.min(50, me.lifeTotal ?? 0) * 0.4
  const oppLifeAvg = opponents.reduce((sum, o) => sum + Math.min(50, o.lifeTotal ?? 0), 0) / opponents.length * 0.4
  const myHand = (me.handCount ?? me.handCards?.length ?? 0) * 1.1
  const oppHandAvg = opponents.reduce((sum, o) => sum + (o.handCount ?? 0), 0) / opponents.length * 1.1

  return (myBoard - oppBoardAvg) + (myLife - oppLifeAvg) + (myHand - oppHandAvg)
}

export function canBlockerBlockAttacker(attacker, blocker) {
  if (!attacker || !blocker) return false
  if (!isCreature(blocker) || (blocker.rotation ?? 0) !== 0) return false
  if (hasKw(attacker, 'Flying') && !hasKw(blocker, 'Flying') && !hasKw(blocker, 'Reach')) return false
  if (hasKw(attacker, 'Shadow') && !hasKw(blocker, 'Shadow')) return false
  if (hasKw(attacker, 'Horsemanship') && !hasKw(blocker, 'Horsemanship')) return false
  return true
}

export function simulateCombatExchange(attacker, blocker) {
  const aPow = getEffectivePower(attacker)
  const aTou = getEffectiveToughness(attacker)
  const bPow = getEffectivePower(blocker)
  const bTou = getEffectiveToughness(blocker)

  const aFS = hasKw(attacker, 'First strike') || hasKw(attacker, 'Double strike')
  const aDS = hasKw(attacker, 'Double strike')
  const bFS = hasKw(blocker, 'First strike') || hasKw(blocker, 'Double strike')
  const bDS = hasKw(blocker, 'Double strike')
  const aDT = hasKw(attacker, 'Deathtouch')
  const bDT = hasKw(blocker, 'Deathtouch')
  const aInd = hasKw(attacker, 'Indestructible')
  const bInd = hasKw(blocker, 'Indestructible')

  const kills = (pow, dt, targetTou, targetInd) => !targetInd && pow > 0 && (dt || pow >= targetTou)

  let attackerDies = false
  let blockerDies = false

  // First strike step
  if (aFS && !bFS) {
    blockerDies = kills(aPow, aDT, bTou, bInd)
    if (!blockerDies) {
      attackerDies = kills(bPow, bDT, aTou, aInd)
      if (aDS) blockerDies = kills(aPow * 2, aDT, bTou, bInd)
    }
  } else if (bFS && !aFS) {
    attackerDies = kills(bPow, bDT, aTou, aInd)
    if (!attackerDies) {
      blockerDies = kills(aPow, aDT, bTou, bInd)
      if (bDS) attackerDies = kills(bPow * 2, bDT, aTou, aInd)
    }
  } else {
    // Simultaneous damage
    const aTotal = aDS ? aPow * 2 : aPow
    const bTotal = bDS ? bPow * 2 : bPow
    blockerDies = kills(aTotal, aDT, bTou, bInd)
    attackerDies = kills(bTotal, bDT, aTou, aInd)
  }

  const trampleDamage = hasKw(attacker, 'Trample')
    ? Math.max(0, (aDS ? aPow * 2 : aPow) - (aDT ? 1 : bTou))
    : 0

  return { attackerDies, blockerDies, trampleDamage }
}

function scoreAttackAction(action, seats, seat) {
  const attacker = (seat.battlefieldCards ?? []).find((c) => c.id === action.cardId)
  const defender = seats.find((s) => s.id === action.payload?.defenderSeatId)
  if (!attacker || !defender) return -10

  const aPow = getEffectivePower(attacker)
  if (aPow <= 0) return -10

  const aThreat = evaluatePermanentThreat(attacker, seat)
  const oppBlockers = (defender.battlefieldCards ?? []).filter((b) => canBlockerBlockAttacker(attacker, b))
  const menaceUnblockable = hasKw(attacker, 'Menace') && oppBlockers.length < 2

  // Unblocked attack is strongly positive
  if (oppBlockers.length === 0 || menaceUnblockable) {
    let score = 25 + aPow * 4
    if (aPow >= (defender.lifeTotal ?? 40)) score += 60 // lethal!
    if (hasKw(attacker, 'Lifelink')) score += 6
    if (hasKw(attacker, 'Vigilance')) score += 4
    // Prefer attacking the opponent with lowest life in multiplayer
    score += Math.max(0, 40 - (defender.lifeTotal ?? 40)) * 0.4
    return score
  }

  // Evaluate worst single block opponent could make against this attacker
  let worstBlockScore = 20
  for (const blocker of oppBlockers) {
    const ex = simulateCombatExchange(attacker, blocker)
    const bThreat = evaluatePermanentThreat(blocker, defender)
    let outcomeScore = 0
    if (!ex.attackerDies && ex.blockerDies) {
      // Opponent loses blocker for free -> awesome attack!
      outcomeScore = 25 + bThreat * 2
    } else if (!ex.attackerDies && !ex.blockerDies) {
      // Bounce; worthwhile if vigilance, trample, or lifelink
      outcomeScore = (hasKw(attacker, 'Vigilance') ? 10 : 2) + ex.trampleDamage * 3 + (hasKw(attacker, 'Lifelink') ? 5 : 0)
    } else if (ex.attackerDies && ex.blockerDies) {
      // Trade: good if opponent's blocker is worth more or equal
      outcomeScore = (bThreat - aThreat) * 3 + (hasKw(attacker, 'Deathtouch') ? 6 : 0)
    } else {
      // Suicidal attack: our attacker dies and blocker lives!
      outcomeScore = -20 - aThreat * 3
    }
    if (outcomeScore < worstBlockScore) worstBlockScore = outcomeScore
  }

  // If total unblocked power on our board could overwhelm defender's blockers for lethal, be bolder
  const totalMyPower = (seat.battlefieldCards ?? [])
    .filter((c) => isCreature(c) && (c.rotation ?? 0) === 0)
    .reduce((sum, c) => sum + getEffectivePower(c), 0)
  if (totalMyPower >= (defender.lifeTotal ?? 40) + oppBlockers.length * 2) {
    worstBlockScore += 18
  }

  // Don't throw away a utility mana dork if it might die
  const isManaDork = (attacker.landManaAbilityOptions?.length ?? 0) > 0 && aPow <= 1
  if (isManaDork && worstBlockScore < 10) return -15

  return worstBlockScore
}

function scoreBlockAction(action, seats, turnState, seat) {
  const blocker = (seat.battlefieldCards ?? []).find((c) => c.id === action.cardId)
  const activeSeat = seats.find((s) => s.id === turnState.activeSeatId)
  const attacker = (activeSeat?.battlefieldCards ?? []).find((c) => c.id === action.payload?.attackerId)
  if (!blocker || !attacker) return -10

  const ex = simulateCombatExchange(attacker, blocker)
  const aPow = getEffectivePower(attacker)
  const aThreat = evaluatePermanentThreat(attacker, activeSeat)
  const bThreat = evaluatePermanentThreat(blocker, seat)

  // Compute total incoming unblocked damage to know if we MUST chump-block lethal
  const blockedIds = new Set((turnState.blockers ?? []).map((b) => b.attackerId))
  const incomingUnblocked = (turnState.attackers ?? [])
    .filter((a) => a.defenderSeatId === seat.id && !blockedIds.has(a.cardId))
    .reduce((sum, a) => {
      const c = (activeSeat?.battlefieldCards ?? []).find((x) => x.id === a.cardId)
      return sum + (c ? getEffectivePower(c) : 0)
    }, 0)

  const lifeTotal = seat.lifeTotal ?? 40
  const isLethalOrCritical = incomingUnblocked >= lifeTotal || (incomingUnblocked >= lifeTotal - 4 && aPow >= 3)

  if (ex.attackerDies && !ex.blockerDies) {
    // Free kill: eat their attacker and keep our blocker!
    return 50 + aThreat * 3 + aPow * 2
  }
  if (ex.attackerDies && ex.blockerDies) {
    // Trade: strongly prefer trading up (e.g. Deathtouch 1/1 into a 5/5 Dragon)
    const diff = aThreat - bThreat
    if (diff >= -1) return 22 + diff * 3 + aPow
    return isLethalOrCritical ? 18 + aPow * 2 : -8
  }
  if (!ex.attackerDies && !ex.blockerDies) {
    // Clean bounce: prevent damage and keep blocker alive
    const prevented = Math.max(0, aPow - ex.trampleDamage)
    return prevented > 0 ? 15 + prevented * 2 : -5
  }
  // Blocker dies and attacker lives (chump block): only do it if lethal/critical!
  if (isLethalOrCritical && aPow > ex.trampleDamage) {
    return 15 + (aPow - ex.trampleDamage) * 2 - bThreat
  }
  return -25 - bThreat * 2
}

function isInteractionSpell(card) {
  const text = `${card?.oracle_text ?? ''} ${(card?.card_faces ?? []).map((f) => f.oracle_text ?? '').join(' ')}`
  const speed = card?.rulesSpell?.speed
  if (speed !== 'instant' && !card?.rulesSpell?.flash) return false
  return /\b(counter target|destroy target|exile target|return target .* to .* hand|deals? \d+ damage to target|-\d+\/-\d+)\b/i.test(text)
}

function scoreSpellCastAction(action, seats, turnState, seat) {
  const allOwn = [
    ...(seat.handCards ?? []),
    seat.commanderCard,
    seat.partnerCommanderCard,
    ...(seat.graveyardCards ?? []),
    ...(seat.exileCards ?? []),
  ].filter(Boolean)
  const card = allOwn.find((c) => c.id === action.cardId)
  if (!card) return 10

  const stack = turnState.stack ?? []
  const isMyTurn = turnState.activeSeatId === seat.id
  const isMain = turnState.step === 'precombatMain' || turnState.step === 'postcombatMain'
  const text = String(card.oracle_text ?? '')
  const cmc = Number(card.cmc ?? 0)
  const turn = turnState.turnNumber ?? 1

  // Hold instant-speed interaction on our own empty-stack main phase!
  if (isInteractionSpell(card) && isMyTurn && isMain && stack.length === 0) {
    // Exception: opponent has a massive threat (>= 8 threat) and we have no instant combat window needed,
    // otherwise hold up mana for opponent's combat / end step!
    const maxOppThreat = Math.max(
      0,
      ...seats
        .filter((s) => s.occupied && !s.isEliminated && s.id !== seat.id)
        .flatMap((s) => (s.battlefieldCards ?? []).map((c) => evaluatePermanentThreat(c, s))),
    )
    if (maxOppThreat < 9) return -20
  }

  // Never target our own permanent with hostile removal!
  if (action.payload?.targetCardId) {
    const isMyTarget = (seat.battlefieldCards ?? []).some((c) => c.id === action.payload.targetCardId)
    const hostile = /\b(destroy|exile|deals? \d+ damage|-\d+\/-\d+|return target .* to .* hand|sacrifice|tap target)\b/i.test(text)
      && !/\b(gets \+|gains? |indestructible|hexproof|\+1\/\+1 counter)\b/i.test(text)
    if (hostile && isMyTarget) return -50
    if (!hostile && !isMyTarget && /\b(gets \+|gains? |indestructible|hexproof|\+1\/\+1 counter|aura)\b/i.test(text)) {
      return -30
    }
  }

  // Never counter our own spell on the stack
  if (action.payload?.stackObjectId) {
    const targetObj = stack.find((o) => o.id === action.payload.stackObjectId)
    if (targetObj && targetObj.controllerSeatId === seat.id) return -100
    return 55 // Countering an opponent's spell is high value!
  }

  let score = 20 + Math.min(8, cmc * 2.5) // Prefer spending mana efficiently on curve

  // Early ramp bonus (mana rocks, mana dorks, land ramp)
  const isRamp = /\badd \{|\badd one mana|\bsearch your library for a (?:basic )?land\b/i.test(text)
  if (isRamp && turn <= 5) score += 22

  // Card draw & planeswalkers
  if (/\bdraw (?:two|three|\d+) cards|\bdraw a card\b/i.test(text)) score += 10
  if (isPlaneswalker(card)) score += 14
  if (action.sourceZone === 'commander') score += 16
  if (isCreature(card)) score += 8 + getEffectivePower(card) * 0.8

  // Bonus for firing instant removal during combat or opponent's end step
  if (isInteractionSpell(card) && !isMyTurn && ['declareAttackers', 'declareBlockers', 'endStep'].includes(turnState.step ?? '')) {
    score += 18
  }

  return score
}

function scoreLandPlayAction(action, seats, turnState, seat) {
  const card = (seat.handCards ?? []).find((c) => c.id === action.cardId)
  if (!card) return 50
  const text = String(card.oracle_text ?? '')
  const entersTapped = /\benters(?: the battlefield)? tapped\b/i.test(text) && !card.landEntryChoice
  const availableNow = estimateTotalAvailableMana(seats, seat, turnState)
  const hasCurveSpell = (seat.handCards ?? []).some((h) =>
    h.rulesSpell && !isLand(h) && Number(h.cmc ?? 99) === availableNow + 1)

  // If playing an untapped land lets us cast a spell on curve this turn, prefer untapped!
  // Otherwise play tapped lands early when we wouldn't use the mana anyway!
  if (hasCurveSpell) return entersTapped ? 40 : 80
  return entersTapped ? 75 : 60
}

function refineDecisionActionV1(seats, turnState, seat, action, rng) {
  const pending = seat?.pendingRulesChoice
  const decision = pending?.decision
  if (!decision) return action

  const landCount = (seat.battlefieldCards ?? []).filter((c) => isLand(c)).length
  const prompt = decision.prompt ?? ''

  // Smart chooseObjects: discard/sacrifice worst vs keep/destroy best
  if (decision.type === 'chooseObjects' && Array.isArray(decision.options) && decision.options.length > 0) {
    const isSelfLoss = /\b(discard|sacrifice|exile .* from your hand|put .* on the bottom)\b/i.test(prompt)
    const isHostile = /\b(destroy|exile|damage|return .* to .* hand|tap|counter)\b/i.test(prompt) && !isSelfLoss

    if (isSelfLoss || isHostile) {
      const scored = decision.options.map((opt) => {
        const ownerSeat = seats.find((s) => s.id === opt.seatId)
        const card = ownerSeat?.battlefieldCards?.find((c) => c.id === opt.id)
          ?? ownerSeat?.handCards?.find((c) => c.id === opt.id)
          ?? ownerSeat?.graveyardCards?.find((c) => c.id === opt.id)
        const inHand = ownerSeat?.handCards?.some((h) => h.id === opt.id) === true
        const threat = card
          ? (inHand
            ? evaluateHandCardValue(card, landCount)
            : evaluatePermanentThreat(card, ownerSeat))
          : Number(opt.manaValue ?? opt.power ?? 1)
        const isMine = opt.seatId === seat.id
        // Self-loss: prefer lowest threat of our own cards.
        // Hostile: prefer highest threat of opponent's cards.
        const priority = isSelfLoss
          ? -threat + (isMine ? 0 : 100)
          : (isMine ? -50 - threat : threat)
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
        return {
          ...action,
          payload: values.length === 0 && min === 0 ? { value: 'decline' } : { values },
        }
      }
    }
  }

  // Smart distribute: kill opponent's highest-threat creatures first, then face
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
            const card = owner.battlefieldCards.find((c) => c.id === cid)
            oppTargets.push({
              value: val,
              toughness: Math.max(1, getEffectiveToughness(card)),
              threat: evaluatePermanentThreat(card, owner),
              isCreature: isCreature(card),
            })
          }
        } else if (val.startsWith('seat:')) {
          const sid = Number(val.slice(5))
          if (sid !== seat.id) {
            oppTargets.push({ value: val, toughness: 999, threat: 5, isCreature: false })
          }
        }
      }
      if (oppTargets.length > 0) {
        oppTargets.sort((a, b) => b.threat - a.threat)
        let remaining = total
        const dist = {}
        for (const t of oppTargets) {
          if (remaining <= 0) break
          if (t.isCreature && remaining >= t.toughness) {
            dist[t.value] = t.toughness
            remaining -= t.toughness
          }
        }
        if (remaining > 0) {
          const sink = oppTargets.find((t) => !t.isCreature) ?? oppTargets[0]
          dist[sink.value] = (dist[sink.value] ?? 0) + remaining
        }
        return { ...action, payload: { distribution: dist } }
      }
    }
  }

  // Smart scry / surveil inspection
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
      return { ...action, payload: { placements, choiceOrder } }
    }
  }

  void rng
  return action
}

export function chooseActionV1(seats, turnState, seatId, candidates, options = {}) {
  if (!Array.isArray(candidates) || candidates.length === 0) return null
  const effectiveSeatId = resolveEffectiveActingSeatId(seats, turnState, seatId)
  if (effectiveSeatId === null) return null
  const seat = seats.find((s) => s.id === effectiveSeatId)
  if (!seat) return candidates[0]
  const rng = options.rng ?? createRng(options.seed ?? 1)

  // Tier 1: Mandatory / pending-choice resolution (with smart v1 decision refinement)
  const mandatory = candidates.filter((a) => MANDATORY_DECISION_KINDS.has(a.kind))
  if (mandatory.length > 0) {
    const picked = mandatory.length === 1
      ? mandatory[0]
      : rng.weightedPick(mandatory, (a) => a.weight ?? 1)
    return refineDecisionActionV1(seats, turnState, seat, picked, rng)
  }

  // Tier 2: Land plays (tempo-aware untapped vs tapped ordering)
  const landPlays = candidates.filter((a) => a.kind === 'play-land')
  if (landPlays.length > 0) {
    const scored = landPlays
      .map((a) => ({ action: a, score: scoreLandPlayAction(a, seats, turnState, seat) }))
      .sort((a, b) => b.score - a.score)
    return scored[0].action
  }

  // Tier 3: Combat declarations with real P/T & keyword combat math
  const attacks = candidates.filter((a) => a.kind === 'declare-attacker')
  if (attacks.length > 0) {
    const scored = attacks
      .map((a) => ({ action: a, score: scoreAttackAction(a, seats, seat) }))
      .filter((entry) => entry.score > 0)
      .sort((a, b) => b.score - a.score)
    if (scored.length > 0) return scored[0].action
    return candidates.find((a) => a.kind === 'pass-priority') ?? candidates[0]
  }

  const blocks = candidates.filter((a) => a.kind === 'declare-blocker')
  if (blocks.length > 0) {
    const scored = blocks
      .map((a) => ({ action: a, score: scoreBlockAction(a, seats, turnState, seat) }))
      .filter((entry) => entry.score > 0)
      .sort((a, b) => b.score - a.score)
    if (scored.length > 0) return scored[0].action
    return candidates.find((a) => a.kind === 'pass-priority') ?? candidates[0]
  }

  // Tier 4: Proactive spells & abilities scored by mana efficiency, tempo & interaction timing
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
          ? scoreSpellCastAction(a, seats, turnState, seat)
          : (a.weight ?? 15),
      }))
      .filter((entry) => entry.score > 0)
      .sort((a, b) => b.score - a.score)
    if (scored.length > 0) return scored[0].action
  }

  // Tier 5: Pass priority
  return candidates.find((a) => a.kind === 'pass-priority') ?? candidates[0]
}
