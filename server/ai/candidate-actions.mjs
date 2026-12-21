// Driver-agnostic legal-action enumerator for a seat given redacted
// `table-state` (`seats`) and `turn-state` (`turnState`).

import { createRng } from './rng.mjs'
import {
  COLORED_MANA,
  estimateTotalAvailableMana,
  parseManaCostString,
  solveManaForCost,
} from './mana-solver.mjs'
import { getPendingChoiceActions } from './decision-responder.mjs'
import { evaluatePermanentThreat, resolveEffectiveActingSeatId } from './heuristics-policy.mjs'
import { hasPendingInteraction } from '../rules-state/pending-interaction.mjs'
import {
  hasCardKeyword as hasKeyword,
  hasRemainingLandPlay,
  hasSummoningSickness as isSummoningSick,
  isCardArtifact as isArtifact,
  isCardCreature as isCreature,
  isCardEnchantment as isEnchantment,
  isCardLand as isLand,
  isCardPlaneswalker as isPlaneswalker,
  isCardUntapped as isUntapped,
  isMainPhaseStep as isMainPhase,
  isSorcerySpeedWindow,
  isStackEmpty,
} from '../rules-state/serialized-action-helpers.mjs'
import { getRoomDoorFaces } from '../faces/room-rules.mjs'

const BASIC_LAND_TYPES = ['Plains', 'Island', 'Swamp', 'Mountain', 'Forest']

function parseStat(value) {
  const n = Number(value)
  return Number.isFinite(n) ? n : 0
}

function getCardPower(card) {
  if (typeof card?.derivedPower === 'number' && Number.isFinite(card.derivedPower)) {
    return card.derivedPower
  }
  const plus = Number(card?.plusOneCounters ?? card?.counters?.['+1/+1'] ?? 0)
  const minus = Number(card?.counters?.['-1/-1'] ?? 0)
  return parseStat(card?.power) + plus - minus
}

function getCardToughness(card) {
  if (typeof card?.derivedToughness === 'number' && Number.isFinite(card.derivedToughness)) {
    return card.derivedToughness
  }
  const plus = Number(card?.plusOneCounters ?? card?.counters?.['+1/+1'] ?? 0)
  const minus = Number(card?.counters?.['-1/-1'] ?? 0)
  return parseStat(card?.toughness) + plus - minus
}

function hasOtherSeatPendingChoice(seats, turnState, seatId) {
  return hasPendingInteraction(turnState, seats, {
    excludeSeatId: seatId,
    includeSeatPendingRulesChoice: true,
    includePregame: true,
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
      if (lands.length < 2) return null // Cannot pay without sacrificing 2 lands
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
      // MDFC land on back face (e.g. Bala Ged Recovery // Bala Ged Sanctuary)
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

function matchesPermanentFilter(card, filter) {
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

function matchesCreatureFilter(card, summary, turnState) {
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

function isHarmfulSpell(card) {
  const text = `${card?.oracle_text ?? ''} ${(card?.card_faces ?? []).map((f) => f.oracle_text ?? '').join(' ')}`
  return /\b(destroy|exile|deals? \d+ damage|deals? X damage|-\d+\/-\d+|counter target|return target .* to .* hand|sacrifice|tap target|lose \d+ life|mill)\b/i.test(text)
    && !/\b(gains? \+|gets \+|indestructible|hexproof|lifelink|put .* \+1\/\+1 counter)\b/i.test(text)
}

function pickInitialTargetsForSpell(seats, turnState, seat, card, summary, rng) {
  if (!summary || summary.targetGroups) return {}
  const kind = summary.targetKind
  if (!kind) return {}

  const opponents = seats.filter((s) => s.occupied && !s.isEliminated && s.id !== seat.id)
  const harmful = isHarmfulSpell(card)
  const controllerFilter = summary.targetController

  const eligibleSeats = controllerFilter === 'controller'
    ? [seat]
    : controllerFilter === 'opponent'
      ? opponents
      : seats.filter((s) => s.occupied && !s.isEliminated)

  const preferredSeatOrder = (list) => {
    const shuffled = rng.shuffle(list)
    if (controllerFilter) return shuffled
    return shuffled.sort((a, b) => {
      const aPrefer = harmful ? (a.id !== seat.id ? 0 : 1) : (a.id === seat.id ? 0 : 1)
      const bPrefer = harmful ? (b.id !== seat.id ? 0 : 1) : (b.id === seat.id ? 0 : 1)
      return aPrefer - bPrefer
    })
  }

  if (kind === 'spell') {
    const stack = turnState.stack ?? []
    const allowedKinds = summary.targetStackKinds ?? ['spell']
    const candidates = stack.filter((obj) => allowedKinds.includes(obj.kind))
    const oppStack = candidates.filter((obj) => obj.controllerSeatId !== seat.id)
    const pool = oppStack.length > 0 ? oppStack : candidates
    if (pool.length === 0) return null
    return { stackObjectId: pool[pool.length - 1].id }
  }

  if (kind === 'player') {
    const ordered = preferredSeatOrder(eligibleSeats)
    if (ordered.length === 0) return null
    if (summary.targetCount) {
      const min = Math.max(0, summary.targetCount.min ?? 1)
      if (min === 0 && ordered.length === 0) return { targetSeatIds: [] }
      return { targetSeatIds: ordered.slice(0, Math.max(1, min)).map((s) => s.id) }
    }
    return { targetSeatId: ordered[0].id }
  }

  if (kind === 'graveyardCard') {
    const gyCards = eligibleSeats.flatMap((s) => (s.graveyardCards ?? []).map((c) => ({ card: c, seatId: s.id })))
    if (gyCards.length === 0) {
      if (summary.targetCount?.min === 0) return { targetCardIds: [] }
      return null
    }
    const picked = rng.pick(gyCards)
    if (summary.targetCount) return { targetCardIds: [picked.card.id] }
    return { targetCardId: picked.card.id }
  }

  const bfCards = []
  for (const s of eligibleSeats) {
    for (const c of s.battlefieldCards ?? []) {
      if (c.isFlipped && kind !== 'creature' && kind !== 'permanent' && kind !== 'nonlandPermanent' && kind !== 'creatureOrPlayer') {
        continue
      }
      // Basic hexproof/shroud avoidance on opponent permanents
      if (s.id !== seat.id && (hasKeyword(c, 'Hexproof') || hasKeyword(c, 'Shroud'))) continue
      if (s.id === seat.id && hasKeyword(c, 'Shroud')) continue

      if (kind === 'creature' || kind === 'creatureOrPlayer') {
        if (!isCreature(c)) continue
        if (!matchesCreatureFilter(c, summary, turnState)) continue
      } else if (kind === 'land') {
        if (!isLand(c)) continue
      } else if (kind === 'nonlandPermanent') {
        if (isLand(c)) continue
        if (summary.targetPermanentFilter && !matchesPermanentFilter(c, summary.targetPermanentFilter)) continue
      } else if (kind === 'permanent') {
        if (summary.targetPermanentFilter && !matchesPermanentFilter(c, summary.targetPermanentFilter)) continue
      }
      bfCards.push({ card: c, seatId: s.id })
    }
  }

  bfCards.sort((a, b) => {
    const aPrefer = harmful ? (a.seatId !== seat.id ? 0 : 1) : (a.seatId === seat.id ? 0 : 1)
    const bPrefer = harmful ? (b.seatId !== seat.id ? 0 : 1) : (b.seatId === seat.id ? 0 : 1)
    if (aPrefer !== bPrefer) return aPrefer - bPrefer
    const aSeat = seats.find((s) => s.id === a.seatId)
    const bSeat = seats.find((s) => s.id === b.seatId)
    return evaluatePermanentThreat(b.card, bSeat) - evaluatePermanentThreat(a.card, aSeat)
  })

  if (kind === 'creatureOrPlayer') {
    if (bfCards.length > 0 && (!harmful || rng.next() < 0.65)) {
      if (summary.targetCount) {
        const min = Math.max(0, summary.targetCount.min ?? 1)
        const count = Math.min(bfCards.length, Math.max(1, min))
        return { targetCardIds: bfCards.slice(0, count).map((e) => e.card.id) }
      }
      return { targetCardId: bfCards[0].card.id }
    }
    const orderedSeats = preferredSeatOrder(eligibleSeats)
    if (orderedSeats.length > 0) {
      if (summary.targetCount) return { targetSeatIds: [orderedSeats[0].id] }
      return { targetSeatId: orderedSeats[0].id }
    }
    if (bfCards.length > 0) return { targetCardId: bfCards[0].card.id }
    return null
  }

  if (summary.targetCount) {
    const min = Math.max(0, summary.targetCount.min ?? 1)
    if (bfCards.length < min) return null
    const count = min > 0 ? min : Math.min(bfCards.length, 1)
    const ids = bfCards.slice(0, count).map((e) => e.card.id)
    const result = { targetCardIds: ids }
    if (typeof summary.targetDivideAmount === 'number' && ids.length > 0) {
      result.divisions = [summary.targetDivideAmount]
    }
    return result
  }

  if (bfCards.length === 0) return null
  return { targetCardId: bfCards[0].card.id }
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
    let summary = card.rulesSpell
    const actionKey = `cast:${sourceZone}:${card.id}`
    if (failedKeys.has(actionKey)) continue
    if (summary.noManaCost && !overrideCost) continue
    if (summary.castOnlyFaceDown) continue

    const castOptions = { ...(extraPayload ?? {}), askTargetGroups: true }
    let manaCostInput = overrideCost ?? card.mana_cost ?? ''

    // Handle Room cards by choosing first playable door (populates `roomDoorIndex`)
    const roomFaces = getRoomDoorFaces(card)
      ?? (Array.isArray(summary.roomFaces) && summary.roomFaces.length > 0 ? summary.roomFaces : null)
    if (roomFaces) {
      let chosenDoor = -1
      for (let i = 0; i < roomFaces.length; i += 1) {
        const doorSummary = Array.isArray(summary.roomFaces) && summary.roomFaces[i]
          ? summary.roomFaces[i]
          : summary
        const doorTimingOk = doorSummary.speed === 'instant' || doorSummary.flash || canSorcery
        if (!doorTimingOk) continue
        const doorCost = card.card_faces?.[i]?.mana_cost ?? roomFaces[i]?.mana_cost ?? manaCostInput
        if (solveManaForCost(seats, seat, doorCost, { extraGeneric, turnState }).canPay) {
          chosenDoor = i
          summary = doorSummary
          manaCostInput = doorCost
          break
        }
      }
      if (chosenDoor < 0) continue
      castOptions.roomDoorIndex = chosenDoor
    } else if (Array.isArray(summary.splitFaces) && summary.splitFaces.length > 0) {
      // Handle split cards by choosing first playable half
      let chosenIdx = -1
      for (let i = 0; i < summary.splitFaces.length; i += 1) {
        const half = summary.splitFaces[i]
        const halfTimingOk = half.speed === 'instant' || half.flash || canSorcery
        if (!halfTimingOk) continue
        const halfCost = card.card_faces?.[i]?.mana_cost ?? manaCostInput
        if (solveManaForCost(seats, seat, halfCost, { extraGeneric, turnState }).canPay) {
          chosenIdx = i
          summary = half
          manaCostInput = halfCost
          break
        }
      }
      if (chosenIdx < 0) continue
      castOptions.splitFaceIndex = chosenIdx
    }

    const timingOk = summary.speed === 'instant' || summary.flash || canSorcery
    if (!timingOk) continue

    // Don't cast counterspells when the stack is empty
    if (summary.targetKind === 'spell' && stackEmpty) continue

    // Don't waste instant spells randomly during opponent's untap/upkeep/draw unless responding to stack or combat
    if (summary.speed === 'instant' && !canSorcery && stackEmpty
      && !['declareAttackers', 'declareBlockers', 'endStep'].includes(turnState.step ?? '')) {
      continue
    }

    // Handle modal spells
    if (Array.isArray(summary.modes) && summary.modes.length > 0) {
      const minModes = Math.max(1, summary.modeCount?.min ?? 1)
      if (summary.modes.length < minModes) continue
      const pickedIndexes = []
      const modeTargets = {}
      for (let idx = 0; idx < summary.modes.length && pickedIndexes.length < minModes; idx += 1) {
        const mode = summary.modes[idx]
        if (mode.targetKind && !mode.targetGroups) {
          const mt = pickInitialTargetsForSpell(seats, turnState, seat, card, mode, rng)
          if (mt === null) continue
          modeTargets[idx] = mt
        }
        pickedIndexes.push(idx)
      }
      if (pickedIndexes.length < minModes) continue
      castOptions.modeIndexes = pickedIndexes
      if (Object.keys(modeTargets).length > 0) castOptions.modeTargets = modeTargets
    }

    // Handle {X} spells: pick a modest affordable X (1..4)
    let xValue = 0
    const parsedCheck = typeof manaCostInput === 'string'
      ? parseManaCostString(manaCostInput, { extraGeneric })
      : null
    if (parsedCheck?.hasX || summary.variableManaCost) {
      const xCount = Math.max(1, parsedCheck?.xCount ?? 1)
      let bestX = 0
      for (let tryX = Math.min(4, Math.max(1, Math.floor(maxMana / xCount))); tryX >= 1; tryX -= 1) {
        if (solveManaForCost(seats, seat, manaCostInput, { extraGeneric, xValue: tryX, turnState }).canPay) {
          bestX = tryX
          break
        }
      }
      if (bestX === 0 && !summary.allowZeroX) continue
      xValue = bestX
      castOptions.xValue = xValue
    }

    const solved = solveManaForCost(seats, seat, manaCostInput, { extraGeneric, xValue, turnState })
    if (!solved.canPay) continue

    // Pick initial targets if the spell declares a simple targetKind
    const initialTargets = pickInitialTargetsForSpell(seats, turnState, seat, card, summary, rng)
    if (initialTargets === null) continue

    // Weight spells sensibly for v0 policy: creatures/rocks/commanders higher, instants situational
    let weight = 25
    if (sourceZone === 'commander') weight = 40
    else if (isCreature(card)) weight = 35
    else if (isArtifact(card) || isPlaneswalker(card) || isEnchantment(card)) weight = 30
    else if (summary.speed === 'instant' && stackEmpty) weight = 12

    actions.push({
      kind: 'cast-spell',
      event: 'cast-rule-spell',
      payload: {
        cardId: card.id,
        ...(sourceZone !== 'hand' ? { sourceZone } : {}),
        ...initialTargets,
        ...castOptions,
      },
      manaPlan: solved.selections,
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
  const stackEmpty = isStackEmpty(turnState)
  const canSorcery = isSorcerySpeedWindow(turnState, seat.id, { requirePriority: false })
  const maxActivationsPerCard = 2

  for (const card of seat.battlefieldCards ?? []) {
    if (card.isFlipped) continue

    // 1. Non-keyword activated abilities (lands, planeswalkers, artifacts, creatures)
    const abilities = Array.isArray(card.landActivatedAbilities) ? card.landActivatedAbilities : []
    abilities.forEach((ability, abilityIndex) => {
      if (!ability || ability.unpayable) return
      if (ability.activationZone && ability.activationZone !== 'battlefield') return
      if (ability.tapCost && (!isUntapped(card) || isSummoningSick(card, turnState))) return
      if (ability.untapSource && isUntapped(card)) return
      if (ability.upkeepOnly && turnState.step !== 'upkeep') return
      if (ability.endOfCombatOnly && turnState.step !== 'endOfCombat') return
      if (ability.sorceryOnly && !canSorcery) return
      // Skip complex multi-cost abilities in v0 baseline to avoid bogus cost errors
      if (ability.discardCardCount || ability.graveyardCostCount || ability.additionalPermanentCost
        || ability.sacrificeLandCost || ability.sacrificeDesertCost || ability.exileSpellYouControlCost
        || ability.choiceCardName || ability.manaChoice) {
        return
      }
      if ((ability.lifeCost ?? 0) > 0 && (seat.lifeTotal ?? 20) <= ability.lifeCost + 3) return
      if ((ability.energyCost ?? 0) > (seat.energyCounters ?? 0)) return

      // Planeswalker loyalty abilities: once per turn, sorcery speed, enough loyalty
      if (typeof ability.loyaltyCost === 'number') {
        if (!canSorcery) return
        if (card.loyaltyAbilityActivatedThisTurn) return
        const currentLoyalty = parseStat(card.loyalty)
        if (ability.loyaltyCost < 0 && currentLoyalty + ability.loyaltyCost < 0) return
      }

      // Skip self-sacrificing non-fetch abilities unless it's a land fetch (like Evolving Wilds / Bloodstained Mire!)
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

    // 2. Simple keyword abilities on battlefield (equip, adapt, monstrosity, outlast)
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

function getCombatActions(seats, turnState, seat, rng, failedKeys) {
  const actions = []

  // Combat damage resolution (active seat)
  if ((turnState.step === 'firstStrikeDamage' || turnState.step === 'combatDamage')
    && !turnState.damageResolved && turnState.activeSeatId === seat.id) {
    return [{
      kind: 'resolve-combat-damage',
      event: 'resolve-combat-damage',
      payload: undefined,
      label: `Resolve ${turnState.step}`,
      weight: 100,
    }]
  }

  // Blocker correction required (e.g. underblocked Menace or missing Provoke / Lure block)
  if (turnState.step === 'declareBlockers' && turnState.blockerCorrectionRequired
    && turnState.prioritySeatId === seat.id) {
    const myBlockerIds = new Set((seat.battlefieldCards ?? []).map((c) => c.id))
    const alreadyBlocking = new Set((turnState.blockers ?? []).map((b) => b.cardId))
    for (const req of turnState.provokeBlockRequirements ?? []) {
      if (req?.defendingSeatId === seat.id && myBlockerIds.has(req.blockerCardId) && !alreadyBlocking.has(req.blockerCardId)) {
        const actionKey = `block:${req.blockerCardId}:${req.attackerCardId}`
        if (!failedKeys.has(actionKey)) {
          return [{
            kind: 'declare-blocker',
            event: 'declare-blocker',
            payload: { cardId: req.blockerCardId, attackerId: req.attackerCardId },
            actionKey,
            cardId: req.blockerCardId,
            label: `Fulfill mandatory block ${req.blockerCardId} -> ${req.attackerCardId}`,
            weight: 200,
          }]
        }
      }
    }
    const menaceSet = new Set(turnState.menaceAttackerIds ?? [])
    const myBlockers = (turnState.blockers ?? []).filter((b) => myBlockerIds.has(b.cardId))
    const problematic = myBlockers.filter((b) => menaceSet.has(b.attackerId))
    if (problematic.length === 0) {
      // Missing Lure / "must block this turn if able" assignment: try assigning an available blocker
      const incoming = (turnState.attackers ?? []).filter((a) => a.defenderSeatId === seat.id)
      const untappedBlockers = (seat.battlefieldCards ?? []).filter(
        (c) => isCreature(c) && isUntapped(c) && !alreadyBlocking.has(c.id),
      )
      for (const atk of incoming) {
        for (const blk of untappedBlockers) {
          const actionKey = `block:${blk.id}:${atk.cardId}`
          if (!failedKeys.has(actionKey)) {
            return [{
              kind: 'declare-blocker',
              event: 'declare-blocker',
              payload: { cardId: blk.id, attackerId: atk.cardId },
              actionKey,
              cardId: blk.id,
              cardName: blk.name,
              label: `Assign required blocker ${blk.name}`,
              weight: 180,
            }]
          }
        }
      }
    }
    const toRemove = problematic.length > 0 ? problematic : myBlockers
    if (toRemove.length > 0) {
      return [{
        kind: 'unassign-blocker',
        event: 'unassign-blocker',
        payload: { cardId: toRemove[0].cardId },
        label: `Unassign illegal blocker ${toRemove[0].cardId}`,
        weight: 100,
      }]
    }
  }

  // Declare attackers (active seat, not finalized)
  if (turnState.step === 'declareAttackers' && turnState.activeSeatId === seat.id
    && !turnState.attackersFinalized && turnState.prioritySeatId === seat.id) {
    const opponents = seats.filter((s) => s.occupied && !s.isEliminated && s.id !== seat.id)
    if (opponents.length > 0) {
      const alreadyAttacking = new Set((turnState.attackers ?? []).map((a) => a.cardId))
      for (const card of seat.battlefieldCards ?? []) {
        if (!isCreature(card)) continue
        if (!isUntapped(card)) continue
        if (alreadyAttacking.has(card.id)) continue
        if (hasKeyword(card, 'Defender')) continue
        if (isSummoningSick(card, turnState)) continue
        const power = getCardPower(card)
        const isForcedAttacker = card.mustAttackTurnNumber === turnState.turnNumber
          || card.mustAttackCombat === true
          || (Array.isArray(card.goadedBySeatIds) && card.goadedBySeatIds.length > 0)
          || /\battacks each (?:combat|turn) if able\b/i.test(card.oracle_text ?? '')
          || failedKeys.has('pass-priority:combat-decl')
        if (power <= 0 && !isForcedAttacker) continue
        const toughness = getCardToughness(card)
        for (const defender of opponents) {
          const actionKey = `attack:${card.id}:${defender.id}`
          if (failedKeys.has(actionKey) || failedKeys.has(`attack:${card.id}`)) continue
          actions.push({
            kind: 'declare-attacker',
            event: 'declare-attacker',
            payload: {
              cardId: card.id,
              defenderSeatId: defender.id,
            },
            actionKey,
            cardId: card.id,
            cardName: card.name,
            label: `Attack seat ${defender.id} with ${card.name} (${power}/${toughness})`,
            weight: isForcedAttacker ? 240 : 40 + power * 5,
          })
        }
      }
    }
    return actions
  }

  // Declare blockers (defending seat, not finalized)
  if (turnState.step === 'declareBlockers' && !turnState.blockersFinalized
    && turnState.prioritySeatId === seat.id && turnState.activeSeatId !== seat.id) {
    const activeSeat = seats.find((s) => s.id === turnState.activeSeatId)
    const incomingAttackers = (turnState.attackers ?? [])
      .filter((a) => a.defenderSeatId === seat.id)
      .map((a) => ({
        attack: a,
        card: activeSeat?.battlefieldCards?.find((c) => c.id === a.cardId),
      }))
      .filter((entry) => Boolean(entry.card))

    if (incomingAttackers.length > 0) {
      const alreadyBlocking = new Set((turnState.blockers ?? []).map((b) => b.cardId))
      const blockerCountsByAttacker = new Map()
      for (const b of turnState.blockers ?? []) {
        blockerCountsByAttacker.set(b.attackerId, (blockerCountsByAttacker.get(b.attackerId) ?? 0) + 1)
      }

      const availableBlockers = (seat.battlefieldCards ?? []).filter((c) =>
        isCreature(c) && isUntapped(c) && !alreadyBlocking.has(c.id))
      const provokedPairs = new Set(
        (turnState.provokeBlockRequirements ?? [])
          .filter((r) => r?.defendingSeatId === seat.id)
          .map((r) => `${r.blockerCardId}:${r.attackerCardId}`),
      )

      for (const { attack, card: attacker } of incomingAttackers) {
        const attackerFlying = hasKeyword(attacker, 'Flying')
        const attackerMenace = hasKeyword(attacker, 'Menace')
        const currentBlockers = blockerCountsByAttacker.get(attack.cardId) ?? 0
        const hasProvokedHere = availableBlockers.some((b) => provokedPairs.has(`${b.id}:${attack.cardId}`))
        if (!hasProvokedHere && currentBlockers >= (attackerMenace ? 2 : 1)) continue

        const eligible = availableBlockers.filter((blocker) => {
          if (attackerFlying && !hasKeyword(blocker, 'Flying') && !hasKeyword(blocker, 'Reach')) return false
          return !failedKeys.has(`block:${blocker.id}:${attack.cardId}`)
        })
        if (attackerMenace && currentBlockers === 0 && eligible.length < 2) continue

        for (const blocker of eligible) {
          const actionKey = `block:${blocker.id}:${attack.cardId}`
          const isProvoked = provokedPairs.has(`${blocker.id}:${attack.cardId}`)
          actions.push({
            kind: 'declare-blocker',
            event: 'declare-blocker',
            payload: { cardId: blocker.id, attackerId: attack.cardId },
            actionKey,
            cardId: blocker.id,
            cardName: blocker.name,
            label: `Block ${attacker.name} with ${blocker.name}`,
            weight: isProvoked ? 220 : 30 + getCardPower(attacker) * 4,
          })
        }
      }
    }
    return actions
  }

  // Order multiple combat blockers (active seat during declareBlockers)
  if (turnState.step === 'declareBlockers' && turnState.activeSeatId === seat.id
    && turnState.prioritySeatId === seat.id) {
    for (const attack of turnState.attackers ?? []) {
      const assigned = (turnState.blockers ?? [])
        .filter((b) => b.attackerId === attack.cardId)
        .map((b) => b.cardId)
      if (assigned.length >= 2 && (!Array.isArray(attack.blockerOrder) || attack.blockerOrder.length !== assigned.length)) {
        const actionKey = `order-blockers:${attack.cardId}`
        if (!failedKeys.has(actionKey)) {
          actions.push({
            kind: 'order-combat-blockers',
            event: 'order-combat-blockers',
            payload: { attackerId: attack.cardId, blockerIds: assigned },
            actionKey,
            label: `Order ${assigned.length} blockers on ${attack.cardId}`,
            weight: 90,
          })
        }
      }
    }
  }

  return actions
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
    mulligansTaken: options.mulligansTaken ?? 0,
  }

  // 1. Seat-owned pending choices take strict precedence
  const pending = getPendingChoiceActions(seats, turnState, seat, rng, context)
  if (pending.length > 0) return pending

  // If game hasn't left mulligan or another player is answering a pending choice, wait
  if (turnState.mulliganWindowOpen === true) return []
  if (hasOtherSeatPendingChoice(seats, turnState, effectiveSeatId)) return []

  // 2. Untap step advancement (active seat)
  if (turnState.step === 'untap' && turnState.activeSeatId === effectiveSeatId) {
    return [{
      kind: 'advance-combat-step',
      event: 'advance-combat-step',
      payload: {},
      label: 'Advance untap step',
      weight: 100,
    }]
  }

  // 3. Mandatory combat damage resolution (active seat)
  if ((turnState.step === 'firstStrikeDamage' || turnState.step === 'combatDamage')
    && !turnState.damageResolved && turnState.activeSeatId === effectiveSeatId) {
    return [{
      kind: 'resolve-combat-damage',
      event: 'resolve-combat-damage',
      payload: undefined,
      label: `Resolve ${turnState.step}`,
      weight: 100,
    }]
  }

  // Only the priority seat acts from here on
  if (turnState.prioritySeatId !== effectiveSeatId) return []

  const candidates = []

  // 4. Combat-specific actions (attackers / blockers / blocker ordering / menace correction)
  const combatActions = getCombatActions(seats, turnState, seat, rng, failedKeys)
  candidates.push(...combatActions)

  // If blocker correction is required, ONLY return unassign-blocker until legal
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

  // 6. Pass priority is ALWAYS legal when holding priority (unless combat declaration requirements rejected passing in this exact state)
  const mustDeclareAttackerNow = turnState.step === 'declareAttackers'
    && turnState.attackerCorrectionRequired
    && candidates.some((a) => a.kind === 'declare-attacker')
  if (
    !mustDeclareAttackerNow
    && (!failedKeys.has('pass-priority:combat-decl') || !candidates.some((a) => a.kind === 'declare-attacker' || a.kind === 'declare-blocker'))
  ) {
    candidates.push({
      kind: 'pass-priority',
      event: 'pass-priority',
      payload: undefined,
      actionKey: 'pass-priority:combat-decl',
      label: `Pass priority (${turnState.step ?? 'step'}, stack=${turnState.stack?.length ?? 0})`,
      weight: 5,
    })
  }

  return candidates
}
