// Server-side priority automation (#363) and phase skipping / pass-until (#362, #363).
// All checks run strictly against the seat's own redacted view (`serializedSeats`)
// so opponent hidden information is never consulted or leaked.

import {
  getLandManaAbilityChoices,
  isLandManaOptionAvailable,
  parseManaCostString,
  solveManaForCost,
} from '../ai/mana-solver.mjs'
import { hasPendingInteraction } from '../rules-state/pending-interaction.mjs'
import {
  hasCardKeyword as hasKeyword,
  hasRemainingLandPlay,
  hasSummoningSickness as isSummoningSick,
  isCardCreature as isCreature,
  isCardLand as isLand,
  isCardUntapped as isUntapped,
  isSorcerySpeedWindow,
  isStackEmpty,
} from '../rules-state/serialized-action-helpers.mjs'

export const PHASE_IDS = ['untap', 'upkeep', 'draw', 'main1', 'combat', 'main2', 'end']
export const PASS_TARGET_PHASES = [...PHASE_IDS, 'endOfTurn']

export const PHASE_ORDER_INDEX = {
  untap: 0,
  upkeep: 1,
  draw: 2,
  main1: 3,
  combat: 4,
  main2: 5,
  end: 6,
  endOfTurn: 7,
}

export const PHASE_LABELS = {
  untap: 'Untap',
  upkeep: 'Upkeep',
  draw: 'Draw',
  main1: 'Main 1',
  combat: 'Combat',
  main2: 'Main 2',
  end: 'End',
  endOfTurn: 'End of turn',
}

export function mapStepToPhaseId(step) {
  switch (step) {
    case 'untap':
      return 'untap'
    case 'upkeep':
      return 'upkeep'
    case 'draw':
      return 'draw'
    case 'precombatMain':
      return 'main1'
    case 'beginningOfCombat':
    case 'declareAttackers':
    case 'declareBlockers':
    case 'firstStrikeDamage':
    case 'combatDamage':
    case 'endOfCombat':
      return 'combat'
    case 'postcombatMain':
      return 'main2'
    case 'endStep':
    case 'cleanup':
      return 'end'
    default:
      return null
  }
}

export function validatePriorityPassTarget(targetPhase, turnState) {
  if (!turnState?.rulesEnabled || turnState.gameOver) {
    return { ok: false, error: 'Enable rules enforcement before skipping phases.' }
  }
  if (turnState.mulliganWindowOpen === true || turnState.pregameStatus?.active === true || turnState.pregameWindow) {
    return { ok: false, error: 'Finish opening hands and pregame choices before skipping phases.' }
  }
  if (!PASS_TARGET_PHASES.includes(targetPhase)) {
    return { ok: false, error: 'Choose a valid phase to skip to.' }
  }
  const currentPhase = mapStepToPhaseId(turnState.step)
  if (!currentPhase) {
    return { ok: false, error: 'Phase skipping is not available right now.' }
  }
  const currentIndex = PHASE_ORDER_INDEX[currentPhase]
  const targetIndex = PHASE_ORDER_INDEX[targetPhase]
  if (targetIndex <= currentIndex) {
    return { ok: false, error: `Already at or past ${PHASE_LABELS[targetPhase]}.` }
  }
  return {
    ok: true,
    target: {
      targetPhase,
      turnNumber: turnState.turnNumber,
      activeSeatId: turnState.activeSeatId,
    },
  }
}

export function shouldClearPassTarget(target, turnState) {
  if (!target || !turnState?.rulesEnabled || turnState.gameOver) return Boolean(target)
  if (target.turnNumber !== turnState.turnNumber || target.activeSeatId !== turnState.activeSeatId) {
    return true
  }
  const currentPhase = mapStepToPhaseId(turnState.step)
  if (!currentPhase) return true
  const currentIndex = PHASE_ORDER_INDEX[currentPhase]
  const targetIndex = PHASE_ORDER_INDEX[target.targetPhase]
  if (targetIndex === undefined || currentIndex >= targetIndex) return true
  return false
}

function hasAnyPendingChoice(seats, turnState) {
  return hasPendingInteraction(turnState, seats, {
    includeSeatPendingRulesChoice: true,
    includePregame: true,
    includeProcedure: true,
  })
}

function hasComplexUntappedManaSource(seats, seat, turnState, excludeCardId = null) {
  for (const card of seat.battlefieldCards ?? []) {
    if (card.id === excludeCardId) continue
    if (card.isFlipped || !isUntapped(card) || isSummoningSick(card, turnState)) continue
    const choices = getLandManaAbilityChoices(card)
    for (const option of choices) {
      if (!isLandManaOptionAvailable(seats, card.id, option)) continue
      if (option.amountX || option.scaling || option.manaCost || option.manaCostAlternatives
        || option.sacrificeCreatureForMana || option.sacrificeSubtypeForMana || option.sacrificeXSubtype
        || option.tapCreatureForMana || option.exileGraveyardCardCount !== undefined
        || option.spellRestriction || option.spendEffect) {
        return true
      }
    }
  }
  return false
}

function canSeatAffordCost(seats, seat, manaCost, { extraGeneric = 0, xValue = 0, turnState = null, excludeCardId = null } = {}) {
  const effectiveSeat = excludeCardId
    ? {
      ...seat,
      battlefieldCards: (seat.battlefieldCards ?? []).filter((card) => card.id !== excludeCardId),
    }
    : seat
  const solved = solveManaForCost(seats, effectiveSeat, manaCost ?? {}, {
    extraGeneric,
    xValue,
    turnState,
    minLifeBuffer: 0,
  })
  if (solved.canPay) return true
  // Conservative fallback: if the seat has complex mana abilities (e.g. Cabal Coffers,
  // Phyrexian Altar, Ashnod's Altar, scaling/restricted mana) that the simple solver skips,
  // assume the player might be able to pay rather than falsely auto-passing.
  return hasComplexUntappedManaSource(seats, effectiveSeat, turnState, excludeCardId)
}

function hasPotentialBlockers(seats, turnState, seat) {
  const activeSeat = seats.find((s) => s.id === turnState.activeSeatId)
  const incomingAttackers = (turnState.attackers ?? [])
    .filter((attack) => attack.defenderSeatId === seat.id)
    .map((attack) => ({
      attack,
      card: activeSeat?.battlefieldCards?.find((c) => c.id === attack.cardId),
    }))
    .filter((entry) => Boolean(entry.card))

  if (incomingAttackers.length === 0) return false
  const alreadyBlocking = new Set((turnState.blockers ?? []).map((b) => b.cardId))
  const availableBlockers = (seat.battlefieldCards ?? []).filter((c) =>
    isCreature(c) && isUntapped(c) && !alreadyBlocking.has(c.id))
  if (availableBlockers.length === 0) return false

  return incomingAttackers.some(({ card: attacker }) => {
    const flying = hasKeyword(attacker, 'Flying')
    const eligible = availableBlockers.filter((blocker) =>
      !flying || hasKeyword(blocker, 'Flying') || hasKeyword(blocker, 'Reach'))
    return eligible.length > 0
  })
}

function hasEligibleAttacker(turnState, seat) {
  const alreadyAttacking = new Set((turnState.attackers ?? []).map((a) => a.cardId))
  return (seat.battlefieldCards ?? []).some((card) =>
    isCreature(card)
    && isUntapped(card)
    && !alreadyAttacking.has(card.id)
    && !hasKeyword(card, 'Defender')
    && !isSummoningSick(card, turnState))
}

function hasLegalTargetForSpell(seats, turnState, seat, summary) {
  if (!summary) return true
  if (summary.targetGroups) return true
  if (summary.targetCount?.min === 0) return true
  const kind = summary.targetKind
  if (!kind) return true

  const stack = turnState.stack ?? []
  if (kind === 'spell') {
    const allowedKinds = summary.targetStackKinds ?? ['spell']
    return stack.some((obj) => allowedKinds.includes(obj.kind))
  }

  const activeSeats = seats.filter((s) => s.occupied && !s.isEliminated)
  const eligibleSeats = summary.targetController === 'controller'
    ? [seat]
    : summary.targetController === 'opponent'
      ? activeSeats.filter((s) => s.id !== seat.id)
      : activeSeats

  if (kind === 'player' || kind === 'creatureOrPlayer') {
    return eligibleSeats.length > 0
  }
  if (kind === 'graveyardCard') {
    return eligibleSeats.some((s) => (s.graveyardCards?.length ?? 0) > 0)
  }
  if (kind === 'creature') {
    return eligibleSeats.some((s) => (s.battlefieldCards ?? []).some((c) => isCreature(c)))
  }
  if (kind === 'land') {
    return eligibleSeats.some((s) => (s.battlefieldCards ?? []).some((c) => isLand(c)))
  }
  if (kind === 'nonlandPermanent') {
    return eligibleSeats.some((s) => (s.battlefieldCards ?? []).some((c) => !isLand(c)))
  }
  if (kind === 'permanent') {
    return eligibleSeats.some((s) => (s.battlefieldCards?.length ?? 0) > 0)
  }
  return true
}

function spellHasAlternativeOrReducedCost(card, summary) {
  if (!summary) return false
  if (summary.freeCast === true) return true
  if (Array.isArray(summary.alternativeCosts) && summary.alternativeCosts.length > 0) return true
  if (summary.convoke || summary.delve || summary.affinity || summary.improvise
    || summary.emerge || summary.evoke || summary.dash || summary.blitz
    || summary.prototype || summary.bestow || summary.overload || summary.spectacle
    || summary.prowl || summary.freerunning || summary.surge || summary.pitch) {
    return true
  }
  if (typeof card?.mana_cost === 'string' && /\/P\}/i.test(card.mana_cost)) return true
  return false
}

function canCastSpellFace(seats, turnState, seat, card, summary, manaCostInput, extraGeneric, canSorcery) {
  if (!summary) return false
  if (summary.castOnlyFaceDown) return false
  const timingOk = summary.speed === 'instant' || summary.flash === true || hasKeyword(card, 'Flash') || canSorcery
  if (!timingOk) return false

  // Modal spells: at least one mode must be targetable
  if (Array.isArray(summary.modes) && summary.modes.length > 0) {
    const minModes = Math.max(1, summary.modeCount?.min ?? 1)
    const legalModes = summary.modes.filter((mode) => hasLegalTargetForSpell(seats, turnState, seat, mode))
    if (legalModes.length < minModes) return false
  } else if (!hasLegalTargetForSpell(seats, turnState, seat, summary)) {
    return false
  }

  if (spellHasAlternativeOrReducedCost(card, summary)) return true
  if (summary.noManaCost && !manaCostInput) return false

  const parsedCheck = typeof manaCostInput === 'string'
    ? parseManaCostString(manaCostInput, { extraGeneric })
    : null
  const xValue = (parsedCheck?.hasX || summary.variableManaCost) && !summary.allowZeroX ? 1 : 0
  return canSeatAffordCost(seats, seat, manaCostInput, { extraGeneric, xValue, turnState })
}

function hasPlayableLand(seats, turnState, seat, canSorcery) {
  if (!canSorcery) return false
  if (!hasRemainingLandPlay(turnState, seat)) return false
  if ((seat.handCards ?? []).some((card) => isLand(card))) return true
  if (seat.canPlayLandsFromGraveyard && (seat.graveyardCards ?? []).some((card) => isLand(card))) return true
  if (seat.canPlayTopCard && seat.libraryTopCard && isLand(seat.libraryTopCard)) return true
  if (seats.some((owner) => (owner.exileCards ?? []).some((card) =>
    isLand(card) && Array.isArray(card.exilePlaySeatIds) && card.exilePlaySeatIds.includes(seat.id)))) {
    return true
  }
  return false
}

function hasFaceDownCastKeyword(card) {
  const summary = card?.rulesSpell
  return Boolean(
    summary?.morphCost
    || summary?.disguiseCost
    || card?.rulesKeywordAbilities?.morph
    || card?.rulesKeywordAbilities?.disguise
    || hasKeyword(card, 'Morph')
    || hasKeyword(card, 'Megamorph')
    || hasKeyword(card, 'Disguise'),
  )
}

function getFlashbackManaCost(card, summary, turnState) {
  if (summary?.flashbackCost !== undefined) return summary.flashbackCost
  if (card?.graveyardFlashbackGrant?.grantedAtTurnNumber === turnState?.turnNumber
    && card.graveyardFlashbackGrant.manaCost !== undefined) {
    return card.graveyardFlashbackGrant.manaCost
  }
  const kwCost = card?.keywordCosts?.Flashback ?? card?.keywordCosts?.flashback
  if (kwCost !== undefined) return kwCost

  // Parse explicit Flashback cost from oracle_text (handles both mana costs like
  // "Flashback {2}{U}" / "Flashback—{1}{U}, Pay 3 life." and zero-mana costs like
  // "Flashback—Sacrifice a Mountain.").
  const text = [
    card?.oracle_text,
    ...(card?.card_faces ?? []).map((face) => face?.oracle_text),
  ].filter((value) => typeof value === 'string').join('\n')
  const match = text.match(/\bFlashback\b(?:—|-|\s+)([^\n(]+)/i)
  if (match) {
    const clause = match[1].trim()
    const symbols = clause.match(/\{[^}]+\}/g)
    if (symbols && symbols.length > 0) return symbols.join('')
    // Non-mana Flashback cost (e.g. "Flashback—Sacrifice a Mountain.") costs {0} mana
    return { generic: 0 }
  }

  return card?.mana_cost ?? ''
}

function hasCastableSpell(seats, turnState, seat, canSorcery) {
  const candidates = []

  for (const card of seat.handCards ?? []) {
    if (card.rulesSpell || hasFaceDownCastKeyword(card)) candidates.push({ card, extraGeneric: 0, fromHand: true })
  }
  if (seat.commanderCard?.rulesSpell) {
    candidates.push({ card: seat.commanderCard, extraGeneric: 2 * Number(seat.commanderCount ?? 0) })
  }
  if (seat.partnerCommanderCard?.rulesSpell) {
    candidates.push({ card: seat.partnerCommanderCard, extraGeneric: 2 * Number(seat.partnerCount ?? 0) })
  }
  for (const card of seat.graveyardCards ?? []) {
    const rs = card.rulesSpell
    const hasFlashback = Boolean(
      rs?.flashback
      || hasKeyword(card, 'Flashback')
      || card.graveyardFlashbackGrant?.grantedAtTurnNumber === turnState.turnNumber,
    )
    if (!rs && !hasFlashback) continue
    if (rs?.graveyardCastPermitted) candidates.push({ card, extraGeneric: 0 })
    else if (rs?.selfCastZone === 'graveyard') candidates.push({ card, extraGeneric: 0, overrideCost: rs.selfCastCost })
    else if (hasFlashback) {
      candidates.push({ card, extraGeneric: 0, overrideCost: getFlashbackManaCost(card, rs, turnState), isFlashback: true })
    } else if (rs?.disturb && rs.disturbCost) candidates.push({ card, extraGeneric: 0, overrideCost: rs.disturbCost })
    else if (rs?.escape && rs.escapeCost) candidates.push({ card, extraGeneric: 0, overrideCost: rs.escapeCost })
    else if (rs?.jumpStart || rs?.retrace || rs?.aftermath || rs?.mayhem || rs?.harmonize) {
      candidates.push({ card, extraGeneric: 0 })
    }
  }
  for (const owner of seats) {
    for (const card of owner.exileCards ?? []) {
      if (!card.rulesSpell) continue
      if (Array.isArray(card.exilePlaySeatIds) && card.exilePlaySeatIds.includes(seat.id)) {
        candidates.push({ card, extraGeneric: 0 })
      } else if (owner.id === seat.id && (card.foretoldTurnNumber !== undefined && card.foretoldTurnNumber < turnState.turnNumber)) {
        candidates.push({ card, extraGeneric: 0, overrideCost: card.rulesSpell.foretellCost ?? card.mana_cost })
      } else if (owner.id === seat.id && card.plottedTurnNumber !== undefined && card.plottedTurnNumber < turnState.turnNumber) {
        if (canSorcery) return true
      }
    }
  }
  if (seat.canPlayTopCard && seat.libraryTopCard?.rulesSpell) {
    candidates.push({ card: seat.libraryTopCard, extraGeneric: 0 })
  }
  if (seat.canPlayFromSideboard) {
    for (const card of seat.sideboardCards ?? []) {
      if (card.rulesSpell) candidates.push({ card, extraGeneric: 0 })
    }
  }

  for (const { card, extraGeneric, overrideCost, fromHand, isFlashback } of candidates) {
    const summary = card.rulesSpell
      ?? (isFlashback ? { speed: /\bInstant\b/i.test(card.type_line ?? '') ? 'instant' : 'sorcery', flashback: true } : null)

    // Morph / Megamorph / Disguise face-down cast ({3} generic mana, CR 702.37a / 702.168a)
    if (fromHand && hasFaceDownCastKeyword(card)) {
      const faceDownTimingOk = canSorcery
        || summary?.speed === 'instant'
        || summary?.flash === true
        || hasKeyword(card, 'Flash')
      if (faceDownTimingOk && canSeatAffordCost(seats, seat, { generic: 3 }, { extraGeneric, turnState })) {
        return true
      }
    }

    if (!summary) continue
    if (Array.isArray(summary.splitFaces) && summary.splitFaces.length > 0) {
      for (let i = 0; i < summary.splitFaces.length; i += 1) {
        const halfCost = card.card_faces?.[i]?.mana_cost ?? overrideCost ?? card.mana_cost ?? ''
        if (canCastSpellFace(seats, turnState, seat, card, summary.splitFaces[i], halfCost, extraGeneric, canSorcery)) {
          return true
        }
      }
      continue
    }
    if (Array.isArray(summary.roomFaces) && summary.roomFaces.length > 0) {
      for (let i = 0; i < summary.roomFaces.length; i += 1) {
        const doorCost = card.card_faces?.[i]?.mana_cost ?? overrideCost ?? card.mana_cost ?? ''
        if (canCastSpellFace(seats, turnState, seat, card, summary.roomFaces[i], doorCost, extraGeneric, canSorcery)) {
          return true
        }
      }
      continue
    }
    if (summary.adventureFace) {
      const advCost = card.card_faces?.[1]?.mana_cost ?? summary.adventureFace.manaCost ?? ''
      if (canCastSpellFace(seats, turnState, seat, card, summary.adventureFace, advCost, extraGeneric, canSorcery)) {
        return true
      }
    }
    const costInput = overrideCost ?? card.mana_cost ?? ''
    if (canCastSpellFace(seats, turnState, seat, card, summary, costInput, extraGeneric, canSorcery)) {
      return true
    }
  }

  return false
}

function hasActivatableAbility(seats, turnState, seat, canSorcery) {
  const controlledCreatures = (seat.battlefieldCards ?? []).filter((c) => isCreature(c))
  const untappedCreatures = controlledCreatures.filter((c) => isUntapped(c))

  // 1. Battlefield permanents: activated abilities + keyword abilities + morph/disguise flip
  for (const card of seat.battlefieldCards ?? []) {
    if (card.isMorphedFaceDown || card.isDisguisedFaceDown) {
      const flipDef = card.isMorphedFaceDown ? card.rulesKeywordAbilities?.morph : card.rulesKeywordAbilities?.disguise
      const flipCost = flipDef?.manaCost ?? {}
      if (canSeatAffordCost(seats, seat, flipCost, { turnState })) return true
    }
    if (card.isFlipped) continue

    const abilities = Array.isArray(card.landActivatedAbilities) ? card.landActivatedAbilities : []
    for (const ability of abilities) {
      if (!ability || ability.unpayable) continue
      if (ability.activationZone && ability.activationZone !== 'battlefield') continue
      if (ability.tapCost && (!isUntapped(card) || isSummoningSick(card, turnState))) continue
      if (ability.untapSource && isUntapped(card)) continue
      if (ability.upkeepOnly && turnState.step !== 'upkeep') continue
      if (ability.endOfCombatOnly && turnState.step !== 'endOfCombat') continue
      if (ability.sorceryOnly && !canSorcery) continue
      if (typeof ability.loyaltyCost === 'number') {
        if (!canSorcery) continue
        if (card.loyaltyAbilityActivatedThisTurn) continue
        const currentLoyalty = Number(card.loyalty) || 0
        if (ability.loyaltyCost < 0 && currentLoyalty + ability.loyaltyCost < 0) continue
      }
      if ((ability.energyCost ?? 0) > (seat.energyCounters ?? 0)) continue
      if ((ability.lifeCost ?? 0) > (seat.lifeTotal ?? 0)) continue
      if ((ability.discardCardCount ?? 0) > (seat.handCards?.length ?? 0)) continue
      if ((ability.graveyardCostCount ?? 0) > (seat.graveyardCards?.length ?? 0)) continue

      const excludeSelf = (ability.tapCost || ability.sacrificeSource || ability.exileSource) ? card.id : null
      if (canSeatAffordCost(seats, seat, ability.manaCost ?? {}, { turnState, excludeCardId: excludeSelf })) {
        return true
      }
    }

    const kw = card.rulesKeywordAbilities
    if (kw && typeof kw === 'object') {
      // Sorcery-speed battlefield keyword activations
      if (canSorcery) {
        if (kw.equip && controlledCreatures.some((c) => c.id !== card.attachedToCardId)) {
          if (canSeatAffordCost(seats, seat, kw.equip.manaCost ?? {}, { turnState })) return true
        }
        if (kw.reconfigure) {
          if (canSeatAffordCost(seats, seat, kw.reconfigure.manaCost ?? {}, { turnState })) return true
        }
        if (kw.fortify && (seat.battlefieldCards ?? []).some((c) => isLand(c) && c.id !== card.attachedToCardId)) {
          if (canSeatAffordCost(seats, seat, kw.fortify.manaCost ?? {}, { turnState })) return true
        }
        for (const key of ['outlast', 'levelUp', 'craft', 'saddle', 'station']) {
          const def = kw[key]
          if (!def) continue
          if (key === 'outlast' && (!isUntapped(card) || isSummoningSick(card, turnState))) continue
          if (key === 'saddle') {
            const totalPower = untappedCreatures
              .filter((c) => c.id !== card.id)
              .reduce((sum, c) => sum + Math.max(0, Number(c.power) || 0), 0)
            if (totalPower < (def.value ?? 1)) continue
          }
          if (canSeatAffordCost(seats, seat, def.manaCost ?? {}, { turnState })) return true
        }
      }
      // Instant-speed battlefield keyword activations
      for (const key of ['adapt', 'monstrosity', 'regenerate', 'clue', 'blood', 'auraSwap']) {
        const def = kw[key]
        if (!def) continue
        const excludeSelf = (key === 'clue' || key === 'blood') ? card.id : null
        if (canSeatAffordCost(seats, seat, def.manaCost ?? {}, { turnState, excludeCardId: excludeSelf })) return true
      }
      if (kw.boast && (turnState.attackedCardIdsThisTurn ?? []).includes(card.id)
        && !(turnState.boastedCardIdsThisTurn ?? []).includes(card.id)) {
        if (canSeatAffordCost(seats, seat, kw.boast.manaCost ?? {}, { turnState })) return true
      }
      if (kw.crew) {
        const totalPower = untappedCreatures
          .filter((c) => c.id !== card.id)
          .reduce((sum, c) => sum + Math.max(0, Number(c.power) || 0), 0)
        if (totalPower >= (kw.crew.value ?? 1)) return true
      }
      if (Array.isArray(kw.exhaust) && kw.exhaust.length > 0) {
        for (const ex of kw.exhaust) {
          if (ex.used) continue
          if (ex.sorceryOnly && !canSorcery) continue
          if (canSeatAffordCost(seats, seat, ex.manaCost ?? {}, { turnState })) return true
        }
      }
    }
  }

  // 2. Hand abilities (cycling, channel, foretell, plot, suspend, transmute, ninjutsu, discard-source)
  for (const card of seat.handCards ?? []) {
    const kw = card.rulesKeywordAbilities
    if (kw && typeof kw === 'object') {
      if (kw.cycling && canSeatAffordCost(seats, seat, kw.cycling.manaCost ?? {}, { turnState })) return true
      if (kw.landcycling && canSeatAffordCost(seats, seat, kw.landcycling.manaCost ?? {}, { turnState })) return true
      if (kw.channel && canSeatAffordCost(seats, seat, kw.channel.manaCost ?? {}, { turnState })) return true
      if (kw.reinforce && canSeatAffordCost(seats, seat, kw.reinforce.manaCost ?? {}, { turnState })) return true
      if (kw.forecast && turnState.step === 'upkeep' && turnState.activeSeatId === seat.id
        && canSeatAffordCost(seats, seat, kw.forecast.manaCost ?? {}, { turnState })) {
        return true
      }
      if (kw.ninjutsu && turnState.step === 'declareBlockers' && turnState.blockersFinalized
        && turnState.activeSeatId === seat.id && (turnState.attackers?.length ?? 0) > 0
        && canSeatAffordCost(seats, seat, kw.ninjutsu.manaCost ?? {}, { turnState })) {
        return true
      }
      if (canSorcery) {
        for (const key of ['foretell', 'plot', 'suspend', 'transmute']) {
          const def = kw[key]
          if (def && canSeatAffordCost(seats, seat, def.manaCost ?? {}, { turnState })) return true
        }
      }
    }
    for (const ability of card.landActivatedAbilities ?? []) {
      if (!ability || ability.unpayable) continue
      if (ability.activationZone !== 'hand' && !ability.discardSource) continue
      if (ability.sorceryOnly && !canSorcery) continue
      if (canSeatAffordCost(seats, seat, ability.manaCost ?? {}, { turnState })) return true
    }
  }

  // 3. Graveyard abilities (unearth, embalm, eternalize, encore, scavenge, graveyard activated abilities)
  for (const card of seat.graveyardCards ?? []) {
    const kw = card.rulesKeywordAbilities
    if (kw && typeof kw === 'object' && canSorcery) {
      for (const key of ['unearth', 'embalm', 'eternalize', 'encore', 'scavenge']) {
        const def = kw[key]
        if (def && canSeatAffordCost(seats, seat, def.manaCost ?? {}, { turnState })) return true
      }
    }
    for (const ability of card.landActivatedAbilities ?? []) {
      if (!ability || ability.unpayable) continue
      if (ability.activationZone !== 'graveyard') continue
      if (ability.sorceryOnly && !canSorcery) continue
      if (canSeatAffordCost(seats, seat, ability.manaCost ?? {}, { turnState })) return true
    }
  }

  // 4. Companion special action ({3} at sorcery speed)
  if (seat.companionCard && !seat.companionHasBeenCast && canSorcery) {
    if (canSeatAffordCost(seats, seat, { generic: 3 }, { turnState })) return true
  }

  return false
}

/**
 * Returns true if `seatId` has at least one legal, meaningful action they could take right now
 * (excluding pure mana abilities and passing priority). Conservative: returns true when uncertain.
 */
export function hasPossiblePlayerActions(serializedSeats, turnState, seatId) {
  if (!Array.isArray(serializedSeats) || !turnState || !turnState.rulesEnabled || turnState.gameOver) {
    return true
  }
  const seat = serializedSeats.find((s) => s.id === seatId)
  if (!seat || !seat.occupied || seat.isEliminated) return false
  if (hasAnyPendingChoice(serializedSeats, turnState)) return true

  // Untap step with optional untap choices
  if (turnState.step === 'untap' && turnState.activeSeatId === seatId) {
    return (turnState.optionalUntapCardIds?.length ?? 0) > 0
  }

  // Mandatory combat damage resolution
  if ((turnState.step === 'firstStrikeDamage' || turnState.step === 'combatDamage')
    && !turnState.damageResolved && turnState.activeSeatId === seatId) {
    return true
  }

  if (turnState.prioritySeatId !== seatId) return false

  // Combat declarations and blocker ordering
  if (turnState.step === 'declareAttackers' && turnState.activeSeatId === seatId
    && !turnState.attackersFinalized && hasEligibleAttacker(turnState, seat)) {
    return true
  }
  if (turnState.step === 'declareBlockers') {
    if (turnState.blockerCorrectionRequired) return true
    if (!turnState.blockersFinalized && turnState.activeSeatId !== seatId
      && hasPotentialBlockers(serializedSeats, turnState, seat)) {
      return true
    }
    if (turnState.activeSeatId === seatId) {
      const needsOrder = (turnState.attackers ?? []).some((attack) => {
        const assigned = (turnState.blockers ?? []).filter((b) => b.attackerId === attack.cardId)
        return assigned.length >= 2 && (!Array.isArray(attack.blockerOrder) || attack.blockerOrder.length !== assigned.length)
      })
      if (needsOrder) return true
    }
  }

  const canSorcery = isSorcerySpeedWindow(turnState, seatId, { requirePriority: false })

  // Free {0} Planechase planar die roll special action (CR 901.9)
  if (canSorcery && turnState.planechaseEnabled === true
    && (turnState.planarDieRollsThisTurn ?? 0) === 0) {
    return true
  }

  if (hasPlayableLand(serializedSeats, turnState, seat, canSorcery)) return true
  if (hasCastableSpell(serializedSeats, turnState, seat, canSorcery)) return true
  if (hasActivatableAbility(serializedSeats, turnState, seat, canSorcery)) return true

  return false
}

/**
 * Evaluates whether `rawSeat` should automatically pass priority (or advance untap for an explicit skip)
 * given the seat's redacted `serializedSeats` view and current `turnState`.
 */
export function evaluateSeatAutoPass(serializedSeats, turnState, rawSeat, controllerSeat = null) {
  if (!rawSeat || !rawSeat.resumeToken || rawSeat.isEliminated) {
    return { shouldPass: false, clearPassTarget: false }
  }

  // Respect the controlling player's auto-pass settings during Mindslaver (`controlledPlayerTurn`) turns.
  const control = turnState?.controlledPlayerTurn
  const isControlledTarget = Boolean(
    control
    && Number.isSafeInteger(control.controllerSeatId)
    && Number.isSafeInteger(control.targetSeatId)
    && control.controllerSeatId !== control.targetSeatId
    && turnState.activeSeatId === control.targetSeatId
    && rawSeat.id === control.targetSeatId,
  )

  let settingsSeat = rawSeat
  if (isControlledTarget) {
    const controller = controllerSeat
      ?? (Array.isArray(serializedSeats)
        ? serializedSeats.find((s) => s.id === control.controllerSeatId)
        : null)
    if (!controller || controller.isEliminated || controller.isAi === true) {
      return { shouldPass: false, clearPassTarget: false }
    }
    settingsSeat = controller
  } else if (rawSeat.isAi === true) {
    return { shouldPass: false, clearPassTarget: false }
  }

  const clearPassTarget = shouldClearPassTarget(settingsSeat.priorityPassTarget, turnState)
  const activeTarget = clearPassTarget ? null : settingsSeat.priorityPassTarget

  if (!turnState?.rulesEnabled || turnState.gameOver
    || turnState.mulliganWindowOpen === true
    || turnState.pregameStatus?.active === true
    || turnState.pregameWindow) {
    return { shouldPass: false, clearPassTarget }
  }

  if (hasAnyPendingChoice(serializedSeats, turnState)) {
    return { shouldPass: false, clearPassTarget }
  }

  // Untap step: only auto-advance if an explicit phase-skip target is set (prevents runaway turns).
  if (turnState.step === 'untap' && turnState.activeSeatId === rawSeat.id) {
    if ((turnState.optionalUntapCardIds?.length ?? 0) > 0) {
      return { shouldPass: false, clearPassTarget: true }
    }
    if (activeTarget) {
      return { shouldPass: true, reason: 'phase-skip', viaUntap: true, clearPassTarget }
    }
    return { shouldPass: false, clearPassTarget }
  }

  // Never auto-pass before real combat damage is resolved; however, when zero attackers
  // were declared, empty combat damage is a no-op so phase-skip / auto-pass can resolve it.
  if ((turnState.step === 'firstStrikeDamage' || turnState.step === 'combatDamage')
    && !turnState.damageResolved) {
    const noAttackers = (turnState.attackers?.length ?? 0) === 0
    if (noAttackers && turnState.activeSeatId === rawSeat.id
      && (activeTarget || settingsSeat.autoPassEnabled === true)) {
      return {
        shouldPass: true,
        reason: activeTarget ? 'phase-skip' : 'auto-pass',
        viaUntap: false,
        viaCombatDamage: true,
        clearPassTarget,
      }
    }
    return { shouldPass: false, clearPassTarget }
  }

  if (turnState.prioritySeatId !== rawSeat.id) {
    return { shouldPass: false, clearPassTarget }
  }

  // 1. Explicit phase-skip / pass-until target (#362, #363)
  if (activeTarget) {
    const stackEmpty = isStackEmpty(turnState)
    const seatView = serializedSeats.find((s) => s.id === rawSeat.id)
    const needsDefenseBlock = turnState.step === 'declareBlockers'
      && !turnState.blockersFinalized
      && turnState.activeSeatId !== rawSeat.id
      && seatView
      && hasPotentialBlockers(serializedSeats, turnState, seatView)
    const needsBlockerOrder = turnState.step === 'declareBlockers'
      && turnState.activeSeatId === rawSeat.id
      && (turnState.attackers ?? []).some((attack) => {
        const assigned = (turnState.blockers ?? []).filter((b) => b.attackerId === attack.cardId)
        return assigned.length >= 2 && (!Array.isArray(attack.blockerOrder) || attack.blockerOrder.length !== assigned.length)
      })
    const needsBlockerFix = turnState.step === 'declareBlockers' && turnState.blockerCorrectionRequired === true

    // Pause (do not force-pass) if something is on the stack or opponent is attacking you with blockers available.
    if (stackEmpty && !needsDefenseBlock && !needsBlockerOrder && !needsBlockerFix) {
      return { shouldPass: true, reason: 'phase-skip', viaUntap: false, clearPassTarget: false }
    }
  }

  // 2. General Auto-pass when no legal actions exist (#363)
  if (settingsSeat.autoPassEnabled === true) {
    if (!hasPossiblePlayerActions(serializedSeats, turnState, rawSeat.id)) {
      return { shouldPass: true, reason: 'auto-pass', viaUntap: false, clearPassTarget }
    }
  }

  return { shouldPass: false, clearPassTarget }
}
