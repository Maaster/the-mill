// Driver-agnostic legal-action enumerator for a seat given redacted
// `table-state` (`seats`) and `turn-state` (`turnState`).

import { createRng } from './rng.mjs'
import {
  COLORED_MANA,
  estimateTotalAvailableMana,
  solveManaForCost,
} from './mana-solver.mjs'
import {
  getCardPower,
  hasRemainingLandPlay,
  isArtifact,
  isCreature,
  isEnchantment,
  isLand,
  isPlaneswalker,
  isSorcerySpeedWindow,
  isStackEmpty,
  isSummoningSick,
  isUntapped,
  parseStat,
  resolveEffectiveActingSeatId,
} from './ai-card-helpers.mjs'
import { planSpellCast } from './spell-casting-planner.mjs'
import { getCombatActions } from './combat-candidates.mjs'
import { getPendingChoiceActions } from './decision-responder.mjs'
import { hasPendingInteraction } from '../rules-state/pending-interaction.mjs'

const BASIC_LAND_TYPES = ['Plains', 'Island', 'Swamp', 'Mountain', 'Forest']

function hasOtherSeatPendingChoice(seats, turnState, seatId) {
  return hasPendingInteraction(turnState, seats, {
    excludeSeatId: seatId,
    includeSeatPendingRulesChoice: true,
    includePregame: true,
  })
}

function hasSeatOwnPendingChoice(turnState, seat) {
  return hasPendingInteraction(turnState, [seat], {
    seatId: seat.id,
    includeSeatPendingRulesChoice: true,
  })
}

function buildLandEntryPayload(card, seat, seats, rng) {
  const choice = card?.landEntryChoice
  if (!choice) return {}
  switch (choice.kind) {
    case 'payLifeOrTapped': {
      const payLife = (seat.lifeTotal ?? 20) > (choice.payLife ?? 2) + 4
      return { payLife }
    }
    case 'chooseBasicLandTypePayLife': {
      const payLife = (seat.lifeTotal ?? 20) > (choice.payLife ?? 2) + 4
      return { chosenBasicLandType: rng.pick(BASIC_LAND_TYPES), payLife }
    }
    case 'revealOrTapped': {
      const subtypes = choice.subtypes ?? []
      const match = (seat.handCards ?? []).find((h) => h.id !== card.id
        && subtypes.some((st) => new RegExp(`\\b${st}\\b`, 'i').test(h.type_line ?? '')))
      const extra = {}
      if (match) extra.revealCardId = match.id
      if (choice.chooseColor) {
        const colors = COLORED_MANA.filter((c) => c !== choice.excludedColor)
        extra.chosenManaColor = rng.pick(colors)
      }
      return extra
    }
    case 'chooseColor': {
      const colors = COLORED_MANA.filter((c) => c !== choice.excludedColor)
      return { chosenManaColor: rng.pick(colors) }
    }
    case 'mayEnterTappedForRadCounters':
      return { enterTappedForRadCounters: false }
    case 'chooseBasicLandType':
      return { chosenBasicLandType: rng.pick(BASIC_LAND_TYPES) }
    case 'chooseCreatureType': {
      const opts = Array.isArray(choice.options) && choice.options.length > 0
        ? choice.options
        : ['Human', 'Wizard', 'Horror', 'Sphinx', 'Angel', 'Soldier']
      return { chosenCreatureType: rng.pick(opts) }
    }
    case 'sacrificeTwoLands': {
      const lands = (seat.battlefieldCards ?? []).filter((c) => isLand(c))
      if (lands.length < 2) return null
      return { sacrificeLandCardIds: lands.slice(0, 2).map((c) => c.id) }
    }
    case 'sacrificeSwamp':
    case 'sacrificeForest':
    case 'sacrificeMountain': {
      const subtype = choice.kind.replace('sacrifice', '')
      const land = (seat.battlefieldCards ?? []).find((c) =>
        new RegExp(`\\b${subtype}\\b`, 'i').test(c.type_line ?? ''))
      if (!land) return null
      return { sacrificeLandCardIds: [land.id] }
    }
    case 'copyLandFromGraveyard': {
      const target = (seat.graveyardCards ?? []).find((c) => isLand(c))
      return { copyLandCardId: target?.id ?? null }
    }
    case 'copyLandFromBattlefield': {
      const allLands = seats.flatMap((s) => (s.battlefieldCards ?? []).filter((c) => isLand(c)))
      const target = allLands[0]
      return { copyLandCardId: target?.id ?? null }
    }
    case 'gemstoneCavernsOpeningHand':
      return {}
    default:
      return {}
  }
}

function getPlayLandActions(seats, turnState, seat, rng, failedKeys) {
  if (!isSorcerySpeedWindow(turnState, seat.id, { requirePriority: false })) return []
  if (!hasRemainingLandPlay(turnState, seat)) return []

  const actions = []
  const addCandidate = (card, sourceZone, faceIndex = undefined) => {
    const actionKey = `play-land:${sourceZone}:${card.id}:${faceIndex ?? 0}`
    if (failedKeys.has(actionKey)) return
    const entryChoices = buildLandEntryPayload(card, seat, seats, rng)
    if (entryChoices === null) return
    actions.push({
      kind: 'play-land',
      event: 'play-land',
      payload: {
        cardId: card.id,
        ...(sourceZone !== 'hand' ? { sourceZone } : {}),
        ...(faceIndex !== undefined ? { faceIndex } : {}),
        ...entryChoices,
      },
      actionKey,
      cardId: card.id,
      cardName: card.name,
      sourceZone,
      label: `Play land ${card.name} (${sourceZone}${faceIndex === 1 ? ' back face' : ''})`,
      weight: 100,
    })
  }

  for (const card of seat.handCards ?? []) {
    const frontTypeLine = Array.isArray(card.card_faces) && card.card_faces.length >= 2
      ? (card.card_faces[0]?.type_line ?? '')
      : (card.type_line ?? '')
    const backTypeLine = Array.isArray(card.card_faces) && card.card_faces.length >= 2
      ? (card.card_faces[1]?.type_line ?? '')
      : ''
    if (/\bLand\b/i.test(frontTypeLine)) {
      addCandidate(card, 'hand')
    } else if (/\bLand\b/i.test(backTypeLine)) {
      addCandidate(card, 'hand', 1)
    }
  }

  if (seat.canPlayLandsFromGraveyard) {
    for (const card of seat.graveyardCards ?? []) {
      if (isLand(card)) addCandidate(card, 'graveyard')
    }
  }

  for (const card of seat.exileCards ?? []) {
    if (isLand(card) && Array.isArray(card.exilePlaySeatIds) && card.exilePlaySeatIds.includes(seat.id)) {
      addCandidate(card, 'landImpulse')
    }
  }

  if (seat.canPlayTopCard && seat.libraryTopCard && isLand(seat.libraryTopCard)) {
    addCandidate(seat.libraryTopCard, 'libraryTop')
  }

  return actions
}

function getCastSpellActions(seats, turnState, seat, rng, failedKeys) {
  const actions = []
  const stackEmpty = isStackEmpty(turnState)
  const canSorcery = isSorcerySpeedWindow(turnState, seat.id, { requirePriority: false })
  const maxMana = estimateTotalAvailableMana(seats, seat, turnState)

  const candidates = []
  for (const card of seat.handCards ?? []) {
    if (card.rulesSpell) candidates.push({ card, sourceZone: 'hand', extraGeneric: 0 })
  }
  if (seat.commanderCard?.rulesSpell) {
    candidates.push({
      card: seat.commanderCard,
      sourceZone: 'commander',
      extraGeneric: 2 * Number(seat.commanderCount ?? 0),
    })
  }
  if (seat.partnerCommanderCard?.rulesSpell) {
    candidates.push({
      card: seat.partnerCommanderCard,
      sourceZone: 'commander',
      extraGeneric: 2 * Number(seat.partnerCount ?? 0),
    })
  }
  for (const card of seat.graveyardCards ?? []) {
    if (!card.rulesSpell) continue
    if (card.rulesSpell.graveyardCastPermitted) {
      candidates.push({ card, sourceZone: 'graveyardPermission', extraGeneric: 0 })
    } else if (card.rulesSpell.selfCastZone === 'graveyard') {
      candidates.push({ card, sourceZone: 'graveyard', extraGeneric: 0, overrideCost: card.rulesSpell.selfCastCost })
    } else if (card.rulesSpell.flashback) {
      candidates.push({
        card,
        sourceZone: 'graveyard',
        extraGeneric: 0,
        overrideCost: card.rulesSpell.flashbackCost ?? card.keywordCosts?.Flashback ?? card.keywordCosts?.flashback,
      })
    } else if (card.rulesSpell.disturb && card.rulesSpell.disturbCost) {
      candidates.push({ card, sourceZone: 'disturb', extraGeneric: 0, overrideCost: card.rulesSpell.disturbCost, extraPayload: { disturb: true } })
    }
  }
  for (const card of seat.exileCards ?? []) {
    if (!card.rulesSpell) continue
    if (Array.isArray(card.exilePlaySeatIds) && card.exilePlaySeatIds.includes(seat.id)) {
      candidates.push({ card, sourceZone: 'exile', extraGeneric: 0 })
    }
  }
  if (seat.canPlayTopCard && seat.libraryTopCard?.rulesSpell) {
    candidates.push({ card: seat.libraryTopCard, sourceZone: 'libraryTop', extraGeneric: 0 })
  }

  for (const entry of candidates) {
    const { card, sourceZone, extraGeneric, overrideCost, extraPayload } = entry
    const rawSummary = card.rulesSpell
    const actionKey = `cast:${sourceZone}:${card.id}`
    if (failedKeys.has(actionKey)) continue
    if (rawSummary.noManaCost && !overrideCost) continue
    if (rawSummary.castOnlyFaceDown) continue

    const planned = planSpellCast({
      seats,
      turnState,
      seat,
      card,
      summary: rawSummary,
      manaCostInput: overrideCost ?? card.mana_cost ?? '',
      sourceCardId: card.id,
      extraGeneric,
      requireTiming: true,
      canSorcery,
      stackEmpty,
      extraPayload,
      maxMana,
      rng,
    })
    if (!planned) continue

    let weight = 25
    if (sourceZone === 'commander') weight = 40
    else if (isCreature(card)) weight = 35
    else if (isArtifact(card) || isPlaneswalker(card) || isEnchantment(card)) weight = 30
    else if (planned.summary?.speed === 'instant' && stackEmpty) weight = 12

    actions.push({
      kind: 'cast-spell',
      event: 'cast-rule-spell',
      payload: {
        cardId: card.id,
        ...(sourceZone !== 'hand' ? { sourceZone } : {}),
        ...planned.initialTargets,
        ...planned.castOptions,
      },
      manaPlan: planned.manaPlan,
      actionKey,
      cardId: card.id,
      cardName: card.name,
      sourceZone,
      label: `Cast ${card.name} (${sourceZone})`,
      weight,
    })
  }

  return actions
}

function getActivateAbilityActions(seats, turnState, seat, rng, failedKeys, activationCounts) {
  const actions = []
  const canSorcery = isSorcerySpeedWindow(turnState, seat.id, { requirePriority: false })
  const maxActivationsPerCard = 2

  for (const card of seat.battlefieldCards ?? []) {
    if (card.isFlipped) continue

    const abilities = Array.isArray(card.landActivatedAbilities) ? card.landActivatedAbilities : []
    abilities.forEach((ability, abilityIndex) => {
      if (!ability || ability.unpayable) return
      if (ability.activationZone && ability.activationZone !== 'battlefield') return
      if (ability.tapCost && (!isUntapped(card) || isSummoningSick(card, turnState))) return
      if (ability.untapSource && isUntapped(card)) return
      if (ability.upkeepOnly && turnState.step !== 'upkeep') return
      if (ability.endOfCombatOnly && turnState.step !== 'endOfCombat') return
      if (ability.sorceryOnly && !canSorcery) return
      if (ability.discardCardCount || ability.graveyardCostCount || ability.additionalPermanentCost
        || ability.sacrificeLandCost || ability.sacrificeDesertCost || ability.exileSpellYouControlCost
        || ability.choiceCardName || ability.manaChoice) {
        return
      }
      if ((ability.lifeCost ?? 0) > 0 && (seat.lifeTotal ?? 20) <= ability.lifeCost + 3) return
      if ((ability.energyCost ?? 0) > (seat.energyCounters ?? 0)) return

      if (typeof ability.loyaltyCost === 'number') {
        if (!canSorcery) return
        if (card.loyaltyAbilityActivatedThisTurn) return
        const currentLoyalty = parseStat(card.loyalty)
        if (ability.loyaltyCost < 0 && currentLoyalty + ability.loyaltyCost < 0) return
      }

      const isLandFetch = ability.instructions?.some((inst) =>
        inst?.clause === 'searchLibraryForCard'
        || inst?.program?.some?.((step) => step?.op === 'searchLibrary')) === true
      if (ability.sacrificeSource && !isLandFetch) return

      const capKey = `ability:${card.id}:${abilityIndex}`
      if ((activationCounts.get(capKey) ?? 0) >= maxActivationsPerCard) return
      const actionKey = `activate:${card.id}:${abilityIndex}`
      if (failedKeys.has(actionKey)) return

      const solved = solveManaForCost(seats, seat, ability.manaCost ?? {}, { turnState })
      if (!solved.canPay) return

      actions.push({
        kind: 'activate-land-ability',
        event: 'activate-land-ability',
        payload: {
          cardId: card.id,
          abilityIndex,
          askTargetGroups: true,
        },
        manaPlan: solved.selections,
        actionKey,
        capKey,
        cardId: card.id,
        cardName: card.name,
        label: `Activate ${card.name} ability #${abilityIndex}${ability.label ? ` (${ability.label})` : ''}`,
        weight: isLandFetch ? 80 : (typeof ability.loyaltyCost === 'number' ? 35 : 15),
      })
    })

    const kw = card.rulesKeywordAbilities
    if (kw && canSorcery) {
      if (kw.equip) {
        const capKey = `kw:${card.id}:equip`
        const actionKey = `kw:${card.id}:equip`
        if ((activationCounts.get(capKey) ?? 0) < 1 && !failedKeys.has(actionKey)) {
          const creatures = (seat.battlefieldCards ?? []).filter((c) => isCreature(c) && c.id !== card.attachedToCardId)
          if (creatures.length > 0) {
            const solved = solveManaForCost(seats, seat, kw.equip.manaCost ?? {}, { turnState })
            if (solved.canPay) {
              actions.push({
                kind: 'activate-keyword-ability',
                event: 'activate-keyword-ability',
                payload: {
                  cardId: card.id,
                  abilityName: 'equip',
                  targetCardId: rng.pick(creatures).id,
                  askTargetGroups: true,
                },
                manaPlan: solved.selections,
                actionKey,
                capKey,
                cardId: card.id,
                cardName: card.name,
                label: `Equip ${card.name}`,
                weight: 18,
              })
            }
          }
        }
      }
      for (const kwName of ['adapt', 'monstrosity', 'outlast']) {
        const def = kw[kwName]
        if (!def) continue
        const capKey = `kw:${card.id}:${kwName}`
        const actionKey = `kw:${card.id}:${kwName}`
        if ((activationCounts.get(capKey) ?? 0) >= 1 || failedKeys.has(actionKey)) continue
        const solved = solveManaForCost(seats, seat, def.manaCost ?? {}, { turnState })
        if (!solved.canPay) continue
        actions.push({
          kind: 'activate-keyword-ability',
          event: 'activate-keyword-ability',
          payload: { cardId: card.id, abilityName: kwName, askTargetGroups: true },
          manaPlan: solved.selections,
          actionKey,
          capKey,
          cardId: card.id,
          cardName: card.name,
          label: `Activate ${kwName} on ${card.name}`,
          weight: 15,
        })
      }
    }
  }

  return actions
}

function getFrontTypeLine(card) {
  return String(card?.type_line ?? '').split(/\s+[—-]/, 1)[0]
}

function hasFrontType(card, typeName) {
  return new RegExp(`\\b${typeName}\\b`, 'i').test(getFrontTypeLine(card))
}

function satisfiesUntapRestrictions(newlyUntapped, restrictions) {
  for (const restriction of restrictions) {
    if (!restriction || typeof restriction !== 'object') continue
    if (restriction.type === 'creature'
      && (Number.isSafeInteger(restriction.powerAtMost)
        || Number.isSafeInteger(restriction.powerAtLeast))) {
      const hasForbiddenCreature = newlyUntapped.some((card) => {
        if (!hasFrontType(card, 'Creature')) return false
        const rawPower = typeof card?.derivedPower === 'number' && Number.isFinite(card.derivedPower)
          ? card.derivedPower
          : getCardPower(card)
        if (!Number.isSafeInteger(rawPower)) return false
        return (restriction.powerAtMost === undefined || rawPower <= restriction.powerAtMost)
          && (restriction.powerAtLeast === undefined || rawPower >= restriction.powerAtLeast)
      })
      if (hasForbiddenCreature) return false
      continue
    }
    if (restriction.type === 'artifact' && Number.isSafeInteger(restriction.maximum)) {
      if (newlyUntapped.filter((card) => hasFrontType(card, 'Artifact')).length > restriction.maximum) {
        return false
      }
      continue
    }
    if (restriction.type === 'nonbasicLand' && Number.isSafeInteger(restriction.maximum)) {
      const count = newlyUntapped.filter(
        (card) => hasFrontType(card, 'Land') && !hasFrontType(card, 'Basic'),
      ).length
      if (count > restriction.maximum) return false
      continue
    }
    if (Number.isSafeInteger(restriction.maximum)) {
      const affected = newlyUntapped.filter((card) => {
        if (restriction.type === 'land') return hasFrontType(card, 'Land')
        if (restriction.type === 'creature') return hasFrontType(card, 'Creature')
        return true
      })
      if (affected.length > restriction.maximum) return false
    }
    if (restriction.chosenType === true && newlyUntapped.length > 0) {
      const hasOneSharedType = ['Artifact', 'Creature', 'Land'].some((type) =>
        newlyUntapped.every((card) => getFrontTypeLine(card).split(/\s+/).includes(type)))
      if (!hasOneSharedType) return false
    }
  }
  return true
}

export function buildUntapKeepTappedCardIds(seat, turnState) {
  const optionalIds = Array.isArray(turnState?.optionalUntapCardIds)
    ? turnState.optionalUntapCardIds
    : []
  const restrictions = Array.isArray(turnState?.untapRestrictions)
    ? turnState.untapRestrictions
    : []
  if (optionalIds.length === 0 || restrictions.length === 0) return []

  const bfById = new Map((seat?.battlefieldCards ?? []).map((card) => [card.id, card]))
  const optionalCandidates = optionalIds
    .map((id) => bfById.get(id))
    .filter((card) => card && (card.rotation ?? 0) === 0)
  if (optionalCandidates.length === 0) return []
  if (satisfiesUntapRestrictions(optionalCandidates, restrictions)) return []

  const hasMatrixChoice = restrictions.some((r) => r?.chosenType === true)
  let preferredMatrixType = null
  if (hasMatrixChoice) {
    let bestScore = -1
    for (const matrixType of ['Land', 'Artifact', 'Creature']) {
      const matching = optionalCandidates.filter(
        (card) => getFrontTypeLine(card).split(/\s+/).includes(matrixType)
          && satisfiesUntapRestrictions([card], restrictions),
      )
      const score = matching.length * 10 + (matrixType === 'Land' ? 3 : matrixType === 'Artifact' ? 2 : 1)
      if (score > bestScore) {
        bestScore = score
        preferredMatrixType = matrixType
      }
    }
  }

  const scoreCandidate = (card) => {
    let score = 0
    if (preferredMatrixType && getFrontTypeLine(card).split(/\s+/).includes(preferredMatrixType)) {
      score += 500
    }
    if (hasFrontType(card, 'Land')) {
      score += hasFrontType(card, 'Basic') ? 210 : 200
    } else if (hasFrontType(card, 'Artifact')) {
      const hasManaOption = (card.landManaOptions?.length ?? 0) > 0
        || (card.landManaAbilityOptions?.length ?? 0) > 0
        || (card.landActivatedAbilities ?? []).some((a) => a?.manaAbility === true)
      score += hasManaOption ? 180 : 90
    } else if (hasFrontType(card, 'Creature')) {
      score += 120 + Math.max(0, getCardPower(card)) * 5
    } else {
      score += 60
    }
    return score
  }

  const ordered = [...optionalCandidates].sort((a, b) => scoreCandidate(b) - scoreCandidate(a))
  const allowed = []
  for (const card of ordered) {
    if (satisfiesUntapRestrictions([...allowed, card], restrictions)) {
      allowed.push(card)
    }
  }
  const allowedIds = new Set(allowed.map((card) => card.id))
  return optionalCandidates
    .filter((card) => !allowedIds.has(card.id))
    .map((card) => card.id)
}

export function getCandidateActions(seats, turnState, seatId, options = {}) {
  if (!Array.isArray(seats) || !turnState) return []
  if (turnState.gameOver) return []

  const effectiveSeatId = resolveEffectiveActingSeatId(seats, turnState, seatId)
  if (effectiveSeatId === null) return []

  const seat = seats.find((s) => s.id === effectiveSeatId)
  if (!seat || !seat.occupied || seat.isEliminated) return []

  const rng = options.rng ?? createRng(options.seed ?? 1)
  const failedKeys = options.failedActionKeys ?? new Set()
  const activationCounts = options.activationCounts ?? new Map()
  const context = {
    failedActionKeys: failedKeys,
    activationCounts,
    payCostAttempts: options.payCostAttempts ?? null,
    failedPayCostIds: options.failedPayCostIds ?? null,
    mulligansTaken: options.mulligansTaken ?? 0,
  }

  // 1. Seat-owned pending choices take strict precedence (never fall through to priority actions while open)
  if (turnState.mulliganWindowOpen === true || hasSeatOwnPendingChoice(turnState, seat)) {
    return getPendingChoiceActions(seats, turnState, seat, rng, context)
  }

  if (hasOtherSeatPendingChoice(seats, turnState, effectiveSeatId)) return []

  // 2. Untap step advancement (active seat)
  if (turnState.step === 'untap' && turnState.activeSeatId === effectiveSeatId) {
    const untapKey = `advance-untap:${turnState.turnNumber ?? 0}`
    if (failedKeys.has(untapKey)) return []
    const keepTappedCardIds = buildUntapKeepTappedCardIds(seat, turnState)
    return [{
      kind: 'advance-combat-step',
      event: 'advance-combat-step',
      payload: keepTappedCardIds.length > 0 ? { keepTappedCardIds } : {},
      actionKey: untapKey,
      label: 'Advance untap step',
      weight: 100,
    }]
  }

  // 3. Mandatory combat damage resolution (active seat)
  if ((turnState.step === 'firstStrikeDamage' || turnState.step === 'combatDamage')
    && !turnState.damageResolved && turnState.activeSeatId === effectiveSeatId) {
    const dmgKey = `combat-damage:${turnState.turnNumber ?? 0}:${turnState.step}`
    return failedKeys.has(dmgKey)
      ? []
      : [{
          kind: 'resolve-combat-damage',
          event: 'resolve-combat-damage',
          payload: undefined,
          actionKey: dmgKey,
          label: `Resolve ${turnState.step}`,
          weight: 100,
        }]
  }

  if (turnState.prioritySeatId !== effectiveSeatId) return []

  const candidates = []

  // 4. Combat-specific actions (attackers / blockers / blocker ordering / menace correction)
  const combatActions = getCombatActions(seats, turnState, seat, rng, failedKeys)
  candidates.push(...combatActions)

  if (turnState.step === 'declareBlockers' && turnState.blockerCorrectionRequired) {
    if (candidates.length > 0) return candidates
  }

  // 5. Normal priority actions (lands, spells, abilities, free planar die roll)
  candidates.push(...getPlayLandActions(seats, turnState, seat, rng, failedKeys))
  candidates.push(...getCastSpellActions(seats, turnState, seat, rng, failedKeys))
  candidates.push(...getActivateAbilityActions(seats, turnState, seat, rng, failedKeys, activationCounts))
  if (
    turnState.planechaseEnabled === true
    && (turnState.planarDieRollsThisTurn ?? 0) === 0
    && isSorcerySpeedWindow(turnState, seat.id, { requirePriority: false })
    && !failedKeys.has('roll-planar-die:free')
    && (activationCounts.get('planar-die-free') ?? 0) < 1
  ) {
    candidates.push({
      kind: 'roll-planar-die',
      event: 'roll-planar-die',
      payload: undefined,
      actionKey: 'roll-planar-die:free',
      capKey: 'planar-die-free',
      label: 'Roll the planar die ({0})',
      weight: 22,
    })
  }

  // 6. Pass priority
  const passKey = `pass-priority:${turnState.step ?? 'step'}:${turnState.stack?.length ?? 0}`
  const mustDeclareAttackerNow = turnState.step === 'declareAttackers'
    && turnState.attackerCorrectionRequired
    && candidates.some((a) => a.kind === 'declare-attacker')
  const combatPassBlocked = failedKeys.has('pass-priority:combat-decl')
    && candidates.some((a) => a.kind === 'declare-attacker' || a.kind === 'declare-blocker')
  if (!mustDeclareAttackerNow && !combatPassBlocked && !failedKeys.has(passKey)) {
    candidates.push({
      kind: 'pass-priority',
      event: 'pass-priority',
      payload: undefined,
      actionKey: (turnState.step === 'declareAttackers' || turnState.step === 'declareBlockers')
        ? 'pass-priority:combat-decl'
        : passKey,
      label: `Pass priority (${turnState.step ?? 'step'}, stack=${turnState.stack?.length ?? 0})`,
      weight: 5,
    })
  }

  return candidates
}
