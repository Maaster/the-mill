// Driver-agnostic responder for all 12 EffectDecision types and non-generic
// server pending choices (ward, rhystic, mulligan, discover, cascade, madness,
// landcycling, library inspection, blocker ordering, target groups, attack tax).

import { createRng } from './rng.mjs'
import {
  estimateTotalAvailableMana,
  parseManaCostString,
  solveManaForCost,
} from './mana-solver.mjs'
import { getPendingInteraction } from '../rules-state/pending-interaction.mjs'
import {
  hasCardKeyword as hasKeyword,
  isCardArtifact as isArtifact,
  isCardCreature as isCreature,
  isCardEnchantment as isEnchantment,
  isCardLand as isLand,
  isCardPlaneswalker as isPlaneswalker,
  isCardUntapped as isUntapped,
} from '../rules-state/serialized-action-helpers.mjs'
import { getRoomDoorFaces } from '../faces/room-rules.mjs'
import { matchesObject } from '../engine/filters.mjs'
import { getCardSpellSummary } from '../card-rules.mjs'

const FALLBACK_CREATURE_TYPES = [
  'Human', 'Wizard', 'Horror', 'Sphinx', 'Angel', 'Soldier', 'Elf', 'Goblin', 'Zombie', 'Dragon', 'Beast',
]

function pickChooseObjectsSubset(decision, rng, preferOpponentSeatId = null) {
  const options = Array.isArray(decision.options) ? decision.options : []
  const min = Math.max(0, Number(decision.min ?? 0))
  const max = Math.min(options.length, Number(decision.max ?? options.length))
  const exactOrZero = typeof decision.exactOrZero === 'number' ? decision.exactOrZero : null

  const validTargetCounts = []
  if (exactOrZero !== null) {
    if (exactOrZero <= options.length && exactOrZero <= max) validTargetCounts.push(exactOrZero)
    if (min === 0) validTargetCounts.push(0)
  } else {
    // Prefer picking at least 1 (up to min, or 1 if optional) so effects actually do things,
    // then fall back down to min if constraints prevent larger subsets.
    const desired = min > 0 ? min : (options.length > 0 && max > 0 ? 1 : 0)
    for (let k = desired; k <= max; k += 1) validTargetCounts.push(k)
    for (let k = desired - 1; k >= min; k -= 1) validTargetCounts.push(k)
  }

  // Sort/shuffle candidates slightly while respecting RNG
  const ordered = rng.shuffle(options)
  if (preferOpponentSeatId !== null) {
    ordered.sort((a, b) => {
      const aMatch = a.seatId === preferOpponentSeatId ? 0 : 1
      const bMatch = b.seatId === preferOpponentSeatId ? 0 : 1
      return aMatch - bMatch
    })
  }

  function tryFindSubset(targetCount) {
    if (targetCount === 0) return []
    if (targetCount > ordered.length) return null

    const chosen = []
    const usedSeats = new Set()
    const usedNames = new Set()
    const usedMvs = new Set()
    let nodes = 0
    const MAX_NODES = 1500

    function dfs(startIdx, totalPower, totalMv, lockedSeatId) {
      if (chosen.length === targetCount) return true
      if (nodes > MAX_NODES) return false
      const needed = targetCount - chosen.length
      if (ordered.length - startIdx < needed) return false

      for (let i = startIdx; i < ordered.length; i += 1) {
        nodes += 1
        if (nodes > MAX_NODES) return false
        const opt = ordered[i]
        const power = Number(opt.power ?? 0)
        const mv = Number(opt.manaValue ?? 0)
        const nameKey = String(opt.cardName ?? opt.name ?? '').toLowerCase()

        if (decision.distinctSeats && usedSeats.has(opt.seatId)) continue
        if (decision.sameSeat && lockedSeatId !== null && opt.seatId !== lockedSeatId) continue
        if (typeof decision.maxTotalPower === 'number' && totalPower + power > decision.maxTotalPower) continue
        if (typeof decision.maxTotalManaValue === 'number' && totalMv + mv > decision.maxTotalManaValue) continue
        if (decision.differentNames && usedNames.has(nameKey)) continue
        if (decision.differentManaValues && usedMvs.has(mv)) continue

        chosen.push(opt.id)
        if (decision.distinctSeats) usedSeats.add(opt.seatId)
        if (decision.differentNames) usedNames.add(nameKey)
        if (decision.differentManaValues) usedMvs.add(mv)

        if (dfs(i + 1, totalPower + power, totalMv + mv, lockedSeatId ?? opt.seatId)) return true

        chosen.pop()
        if (decision.distinctSeats) usedSeats.delete(opt.seatId)
        if (decision.differentNames) usedNames.delete(nameKey)
        if (decision.differentManaValues) usedMvs.delete(mv)
      }
      return false
    }

    return dfs(0, 0, 0, null) ? chosen : null
  }

  for (const targetCount of validTargetCounts) {
    const found = tryFindSubset(targetCount)
    if (found !== null) return found
  }

  // Last-resort slice if constraints were unexpectedly loose
  return ordered.slice(0, min).map((opt) => opt.id)
}

function pickChooseNameValue(decision, rng) {
  const excludedTypes = new Set(
    (decision.excludeCreatureTypes ?? []).map((t) => String(t).toLowerCase()),
  )
  if (Array.isArray(decision.suggestions) && decision.suggestions.length > 0) {
    const validSuggestions = decision.suggestions.filter((s) => {
      if (typeof s !== 'string' || !s.trim()) return false
      if (decision.nameKind === 'creatureType' && excludedTypes.has(s.toLowerCase())) return false
      return true
    })
    if (validSuggestions.length > 0) return rng.pick(validSuggestions)
  }

  if (decision.nameKind === 'creatureType') {
    const candidate = FALLBACK_CREATURE_TYPES.find((t) => !excludedTypes.has(t.toLowerCase()))
    return candidate ?? 'Human'
  }
  if (decision.nameKind === 'planeswalkerType') return 'Jace'
  if (decision.nameKind === 'landName') return 'Island'

  switch (decision.cardNameFilter) {
    case 'creature':
    case 'nonartifactNonland':
      return 'Llanowar Elves'
    case 'artifact':
    case 'noncreatureNonland':
      return 'Sol Ring'
    case 'nonBasicLand':
    case 'nonbasicLandCard':
      return 'Command Tower'
    default:
      return decision.excludeLandNames ? 'Sol Ring' : 'Island'
  }
}

function pickDistribution(decision, rng) {
  const options = Array.isArray(decision.options) ? decision.options : []
  const total = Math.max(0, Number(decision.total ?? 0))
  const minEach = Math.max(0, Number(decision.minEach ?? 0))
  const upTo = decision.upTo === true
  const distribution = {}

  if (options.length === 0) return distribution

  if (minEach > 0) {
    // Only include as many targets as can each receive minEach within total
    const maxTargets = Math.min(options.length, Math.floor(total / minEach))
    const selected = rng.shuffle(options).slice(0, Math.max(1, maxTargets))
    let remaining = total
    for (const opt of selected) {
      const share = Math.min(minEach, remaining)
      if (share > 0) {
        distribution[opt.value] = share
        remaining -= share
      }
    }
    if (remaining > 0 && selected.length > 0) {
      distribution[selected[0].value] = (distribution[selected[0].value] ?? 0) + remaining
    }
    return distribution
  }

  if (upTo && total === 0) return distribution

  const chosen = rng.pick(options)
  distribution[chosen.value] = total
  return distribution
}

function isHostilePrompt(prompt) {
  return /\b(damage|destroy|exile|sacrifice|discard|lose life|counter|mill|target opponent|defending player)\b/i.test(prompt ?? '')
}

function getOfferCardPower(card) {
  if (typeof card?.derivedPower === 'number' && Number.isFinite(card.derivedPower)) {
    return card.derivedPower
  }
  const plus = Number(card?.plusOneCounters ?? card?.counters?.['+1/+1'] ?? 0)
  const minus = Number(card?.counters?.['-1/-1'] ?? 0)
  const base = Number(card?.power)
  return (Number.isFinite(base) ? base : 0) + plus - minus
}

function matchesOfferPermanentFilter(card, filter) {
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

function matchesOfferCreatureFilter(card, summary, turnState) {
  const filter = summary?.targetCreatureFilter
  if (!filter) return true
  switch (filter) {
    case 'tapped': return !isUntapped(card)
    case 'nonblack': return !(card.colors ?? []).includes('B')
    case 'attacking': return (turnState.attackers ?? []).some((a) => a.cardId === card.id)
    case 'powerAtLeast': return getOfferCardPower(card) >= (summary.targetCreaturePower ?? 0)
    case 'powerAtMost': return getOfferCardPower(card) <= (summary.targetCreaturePower ?? 99)
    default: return true
  }
}

function isOfferHarmfulSpell(card) {
  const text = `${card?.oracle_text ?? ''} ${(card?.card_faces ?? []).map((f) => f.oracle_text ?? '').join(' ')}`
  return /\b(destroy|exile|deals? \d+ damage|deals? X damage|-\d+\/-\d+|counter target|return target .* to .* hand|sacrifice|tap target|lose \d+ life|mill)\b/i.test(text)
    && !/\b(gains? \+|gets \+|indestructible|hexproof|lifelink|put .* \+1\/\+1 counter)\b/i.test(text)
}

function matchesPairedRequirementCard(card, cardSeat, casterSeat, req, filterCtx) {
  if (req.requireController === true && cardSeat.id !== casterSeat.id) return false
  if ((req.requireOpponentControlled === true || req.requireOpponent === true) && cardSeat.id === casterSeat.id) return false
  if (req.graveyard !== true) {
    if (cardSeat.id !== casterSeat.id && (hasKeyword(card, 'Hexproof') || hasKeyword(card, 'Shroud'))) return false
    if (cardSeat.id === casterSeat.id && hasKeyword(card, 'Shroud')) return false
  }
  if (req.requireCreature === true && !isCreature(card)) return false
  if (req.requireArtifact === true && !isArtifact(card)) return false
  if (req.requireEnchantment === true && !isEnchantment(card)) return false
  if (req.requireLand === true && !isLand(card)) return false
  if (req.requirePlaneswalker === true && !isPlaneswalker(card)) return false
  if ((req.requireNonland === true || req.requireNonlandPermanent === true) && isLand(card)) return false
  if (req.requireAnyDamageTarget === true && !isCreature(card) && !isPlaneswalker(card)) return false
  if (req.where && !matchesObject(filterCtx, card, cardSeat, req.where)) return false
  return true
}

function pickPairedTargetsForOfferSpell(seats, turnState, seat, card, pairedRequirements, harmful, rng, filterCtx) {
  const activeSeats = seats.filter((s) => s.occupied !== false && !s.isEliminated)
  const picked = []
  const usedIds = new Set()

  for (const req of pairedRequirements) {
    if (req.onlyIfKicked === true) {
      picked.push(undefined)
      continue
    }
    const candidates = []
    if (req.stackSpell === true) {
      for (const obj of turnState.stack ?? []) {
        if (obj.kind !== 'spell') continue
        const key = `stack:${obj.id}`
        if (usedIds.has(key)) continue
        candidates.push({ key, stackObjectId: obj.id, prefer: obj.controllerSeatId !== seat.id ? 0 : 1, power: 0 })
      }
    } else {
      if (req.playersOnly !== true) {
        for (const s of activeSeats) {
          const zoneCards = req.graveyard === true ? (s.graveyardCards ?? []) : (s.battlefieldCards ?? [])
          for (const c of zoneCards) {
            if (usedIds.has(c.id)) continue
            if (!matchesPairedRequirementCard(c, s, seat, req, filterCtx)) continue
            const prefer = req.requireController === true
              ? 0
              : req.requireOpponentControlled === true || req.requireOpponent === true
                ? 0
                : harmful
                  ? (s.id !== seat.id ? 0 : 1)
                  : (s.id === seat.id ? 0 : 1)
            candidates.push({ key: c.id, id: c.id, prefer, power: getOfferCardPower(c) })
          }
        }
      }
      if (req.allowPlayers === true || req.playersOnly === true) {
        for (const s of activeSeats) {
          if (req.requireOpponent === true && s.id === seat.id) continue
          if (req.requireController === true && s.id !== seat.id) continue
          const key = `seat:${s.id}`
          if (usedIds.has(key)) continue
          const prefer = harmful ? (s.id !== seat.id ? 0 : 1) : (s.id === seat.id ? 0 : 1)
          candidates.push({ key, seatId: s.id, prefer, power: -1 })
        }
      }
    }

    if (candidates.length === 0) {
      if (req.optional === true) {
        picked.push(undefined)
        continue
      }
      return null
    }
    const shuffled = rng.shuffle(candidates)
    shuffled.sort((a, b) => (a.prefer !== b.prefer ? a.prefer - b.prefer : b.power - a.power))
    const chosen = shuffled[0]
    usedIds.add(chosen.key)
    picked.push(chosen)
  }

  const [firstPicked, secondPicked, thirdPicked] = picked
  return {
    ...(!firstPicked ? {} : firstPicked.stackObjectId !== undefined ? { stackObjectId: firstPicked.stackObjectId }
      : firstPicked.seatId === undefined ? { targetCardId: firstPicked.id }
        : { targetSeatId: firstPicked.seatId }),
    ...(!secondPicked ? {} : secondPicked.seatId === undefined ? { secondTargetCardId: secondPicked.id }
      : { secondTargetSeatId: secondPicked.seatId }),
    ...(!thirdPicked ? {} : thirdPicked.seatId === undefined ? { thirdTargetCardId: thirdPicked.id }
      : { thirdTargetSeatId: thirdPicked.seatId }),
  }
}

function pickInitialTargetsForOfferSpell(seats, turnState, seat, card, summary, rng) {
  if (!summary || summary.targetGroups) return {}
  const filterCtx = {
    seats,
    turnState,
    bindings: {},
    subject: null,
    stackObject: { controllerSeatId: seat.id, sourceCardId: card?.id },
  }
  const harmful = isOfferHarmfulSpell(card)
  if (Array.isArray(summary.pairedTargetRequirements) && summary.pairedTargetRequirements.length > 0) {
    return pickPairedTargetsForOfferSpell(seats, turnState, seat, card, summary.pairedTargetRequirements, harmful, rng, filterCtx)
  }
  const kind = summary.targetKind ?? summary.target?.kind
  if (!kind) return {}

  const activeSeats = seats.filter((s) => s.occupied !== false && !s.isEliminated)
  const opponents = activeSeats.filter((s) => s.id !== seat.id)
  const controllerFilter = summary.targetController

  const eligibleSeats = controllerFilter === 'controller'
    ? [seat]
    : controllerFilter === 'opponent'
      ? opponents
      : activeSeats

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
    const gyCards = eligibleSeats.flatMap((s) => (s.graveyardCards ?? [])
      .filter((c) => !summary.targetWhere || matchesObject(filterCtx, c, s, summary.targetWhere))
      .map((c) => ({ card: c, seatId: s.id })))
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
      if (c.isFlipped && kind !== 'creature' && kind !== 'permanent' && kind !== 'nonlandPermanent' && kind !== 'creatureOrPlayer' && kind !== 'any') {
        continue
      }
      if (s.id !== seat.id && (hasKeyword(c, 'Hexproof') || hasKeyword(c, 'Shroud'))) continue
      if (s.id === seat.id && hasKeyword(c, 'Shroud')) continue

      if (kind === 'creature' || kind === 'creatureOrPlayer' || kind === 'any') {
        if (!isCreature(c) && !(kind === 'any' && isPlaneswalker(c))) continue
        if (isCreature(c) && !matchesOfferCreatureFilter(c, summary, turnState)) continue
      } else if (kind === 'land') {
        if (!isLand(c)) continue
      } else if (kind === 'artifact') {
        if (!isArtifact(c)) continue
      } else if (kind === 'enchantment') {
        if (!isEnchantment(c)) continue
      } else if (kind === 'planeswalker') {
        if (!isPlaneswalker(c)) continue
      } else if (kind === 'nonlandPermanent') {
        if (isLand(c)) continue
        if (summary.targetPermanentFilter && !matchesOfferPermanentFilter(c, summary.targetPermanentFilter)) continue
      } else if (kind === 'permanent') {
        if (summary.targetPermanentFilter && !matchesOfferPermanentFilter(c, summary.targetPermanentFilter)) continue
      }
      if (summary.targetWhere && !matchesObject(filterCtx, c, s, summary.targetWhere)) continue
      bfCards.push({ card: c, seatId: s.id })
    }
  }

  bfCards.sort((a, b) => {
    const aPrefer = harmful ? (a.seatId !== seat.id ? 0 : 1) : (a.seatId === seat.id ? 0 : 1)
    const bPrefer = harmful ? (b.seatId !== seat.id ? 0 : 1) : (b.seatId === seat.id ? 0 : 1)
    if (aPrefer !== bPrefer) return aPrefer - bPrefer
    return getOfferCardPower(b.card) - getOfferCardPower(a.card)
  })

  if (kind === 'creatureOrPlayer' || kind === 'any') {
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

function matchesSimpleCostFilter(card, filter) {
  if (!filter || typeof filter !== 'object') return true
  if (Array.isArray(filter.anyOf) && filter.anyOf.length > 0) {
    return filter.anyOf.some((sub) => matchesSimpleCostFilter(card, sub))
  }
  const typeLine = card?.type_line ?? ''
  if (Array.isArray(filter.types) && filter.types.length > 0) {
    if (!filter.types.some((t) => new RegExp(`\\b${t}\\b`, 'i').test(typeLine))) return false
  }
  if (Array.isArray(filter.not?.types) && filter.not.types.length > 0) {
    if (filter.not.types.some((t) => new RegExp(`\\b${t}\\b`, 'i').test(typeLine))) return false
  }
  if (filter.subtype && !new RegExp(`\\b${filter.subtype}\\b`, 'i').test(typeLine)) return false
  if (filter.creatureType && !new RegExp(`\\b${filter.creatureType}\\b`, 'i').test(typeLine)) return false
  if (filter.hasColor && !(card?.colors ?? []).includes(filter.hasColor)) return false
  if (filter.colorless === true && (card?.colors ?? []).length > 0) return false
  return true
}

function buildOfferAdditionalCostPayments(seat, optId, additionalCosts) {
  if (!Array.isArray(additionalCosts) || additionalCosts.length === 0) return null
  const payments = []
  const usedIds = new Set([optId])
  for (const part of additionalCosts) {
    if (!part || typeof part !== 'object') {
      payments.push({})
      continue
    }
    const zone = part.zone
    const count = Number.isSafeInteger(part.count) ? part.count : 0
    if (zone && count > 0) {
      const pool = zone === 'battlefield'
        ? (seat.battlefieldCards ?? [])
        : zone === 'hand'
          ? (seat.handCards ?? [])
          : zone === 'graveyard'
            ? (seat.graveyardCards ?? [])
            : []
      const eligible = pool.filter((c) => {
        if (!c || usedIds.has(c.id)) return false
        if (part.kind === 'tapUntapped' && !isUntapped(c)) return false
        if (part.kind === 'untapTapped' && isUntapped(c)) return false
        return matchesSimpleCostFilter(c, part.filter)
      })
      if (eligible.length < count) return null
      const pickedIds = eligible.slice(0, count).map((c) => c.id)
      for (const id of pickedIds) usedIds.add(id)
      payments.push({ cardIds: pickedIds })
    } else if (zone && part.anyNumber === true) {
      payments.push({ cardIds: [] })
    } else {
      payments.push({})
    }
  }
  return payments
}

function buildCastOfferActions(seats, turnState, seat, decision, rng = createRng(1), context = {}) {
  const actions = []
  const failedKeys = context.failedActionKeys ?? new Set()
  const options = Array.isArray(decision.options) ? decision.options : []
  const maxMana = estimateTotalAvailableMana(seats, seat, turnState)

  for (const opt of options) {
    const actionKey = `castOffer:${opt.id}`
    if (failedKeys.has(actionKey)) continue
    const spellCard = opt.spellCard
    const computedSummary = spellCard ? getCardSpellSummary(spellCard, seats, turnState, seat.id) : null
    let summary = computedSummary
      ? (spellCard?.rulesSpell?.variableManaCost === true ? { ...computedSummary, variableManaCost: true } : computedSummary)
      : (spellCard?.rulesSpell ?? null)
    const free = opt.free === true
    const flags = {
      allowAnyColor: opt.anyColorMana === true,
      allowAnyType: opt.anyTypeMana === true,
    }
    const castOptions = { askTargetGroups: true }
    let manaCostInput = opt.manaCost ?? spellCard?.mana_cost ?? ''

    // Handle Room cards by choosing first playable door (`roomDoorIndex`)
    const roomFaces = (spellCard ? getRoomDoorFaces(spellCard) : null)
      ?? (Array.isArray(summary?.roomFaces) && summary.roomFaces.length > 0 ? summary.roomFaces : null)
    if (roomFaces) {
      let chosenDoor = -1
      for (let i = 0; i < roomFaces.length; i += 1) {
        const doorSummary = Array.isArray(summary?.roomFaces) && summary.roomFaces[i]
          ? summary.roomFaces[i]
          : summary
        const doorCost = free ? '' : (spellCard?.card_faces?.[i]?.mana_cost ?? roomFaces[i]?.mana_cost ?? manaCostInput)
        if (!free && !solveManaForCost(seats, seat, doorCost, { flags, turnState }).canPay) continue
        chosenDoor = i
        summary = doorSummary
        manaCostInput = doorCost
        break
      }
      if (chosenDoor < 0) continue
      castOptions.roomDoorIndex = chosenDoor
    } else if (Array.isArray(summary?.splitFaces) && summary.splitFaces.length > 0) {
      // Handle split cards by choosing first playable half (`splitFaceIndex`)
      let chosenIdx = -1
      for (let i = 0; i < summary.splitFaces.length; i += 1) {
        const half = summary.splitFaces[i]
        const halfCost = free ? '' : (spellCard?.card_faces?.[i]?.mana_cost ?? manaCostInput)
        if (!free && !solveManaForCost(seats, seat, halfCost, { flags, turnState }).canPay) continue
        if ((half?.targetKind ?? half?.target?.kind) && !half.targetGroups
          && pickInitialTargetsForOfferSpell(seats, turnState, seat, spellCard, half, rng) === null) {
          continue
        }
        chosenIdx = i
        summary = half
        manaCostInput = halfCost
        break
      }
      if (chosenIdx < 0) continue
      castOptions.splitFaceIndex = chosenIdx
    }

    // Handle modal spells (`modeIndexes`, `modeTargets`)
    if (Array.isArray(summary?.modes) && summary.modes.length > 0) {
      const minModes = Math.max(1, summary.modeCount?.min ?? 1)
      if (summary.modes.length < minModes) continue
      const pickedIndexes = []
      const modeTargets = {}
      for (let idx = 0; idx < summary.modes.length && pickedIndexes.length < minModes; idx += 1) {
        const mode = summary.modes[idx]
        if ((mode?.targetKind ?? mode?.target?.kind) && !mode.targetGroups) {
          const mt = pickInitialTargetsForOfferSpell(seats, turnState, seat, spellCard, mode, rng)
          if (mt === null) continue
          modeTargets[idx] = mt
        }
        pickedIndexes.push(idx)
      }
      if (pickedIndexes.length < minModes) continue
      castOptions.modeIndexes = pickedIndexes
      if (Object.keys(modeTargets).length > 0) castOptions.modeTargets = modeTargets
    }

    // Handle mandatory additional costs (`costs: { payments }`)
    if (Array.isArray(summary?.additionalCosts) && summary.additionalCosts.length > 0) {
      const payments = buildOfferAdditionalCostPayments(seat, opt.id, summary.additionalCosts)
      if (payments === null) continue
      castOptions.costs = { payments }
    }

    // Handle {X} spells (`xValue`)
    let xValue = 0
    const parsedCheck = typeof manaCostInput === 'string'
      ? parseManaCostString(manaCostInput)
      : null
    if (opt.manaCostX) {
      if (free) {
        xValue = opt.allowZeroX ? 0 : 1
      } else {
        const xCount = Math.max(1, parsedCheck?.xCount ?? 1)
        let bestX = 0
        for (let tryX = Math.min(4, Math.max(1, Math.floor(maxMana / xCount))); tryX >= 1; tryX -= 1) {
          if (solveManaForCost(seats, seat, manaCostInput, { flags, xValue: tryX, turnState }).canPay) {
            bestX = tryX
            break
          }
        }
        if (bestX === 0 && !opt.allowZeroX) continue
        xValue = bestX
      }
      castOptions.xValue = xValue
    } else if (!free && (parsedCheck?.hasX || summary?.variableManaCost)) {
      const xCount = Math.max(1, parsedCheck?.xCount ?? 1)
      let bestX = 0
      for (let tryX = Math.min(4, Math.max(1, Math.floor(maxMana / xCount))); tryX >= 1; tryX -= 1) {
        if (solveManaForCost(seats, seat, manaCostInput, { flags, xValue: tryX, turnState }).canPay) {
          bestX = tryX
          break
        }
      }
      if (bestX === 0 && !summary?.allowZeroX) continue
      xValue = bestX
      castOptions.xValue = xValue
    }

    let manaPlan = []
    if (!free) {
      const solved = solveManaForCost(seats, seat, manaCostInput, { flags, xValue, turnState })
      if (!solved.canPay) continue
      manaPlan = solved.selections
    }

    // Pick initial targets for non-modal spells declaring a simple targetKind
    let initialTargets = {}
    if (summary && !(Array.isArray(summary.modes) && summary.modes.length > 0)) {
      const picked = pickInitialTargetsForOfferSpell(seats, turnState, seat, spellCard, summary, rng)
      if (picked === null) continue
      initialTargets = picked
    }

    const payload = {
      cardId: opt.id,
      sourceZone: decision.sourceZone ?? 'effect',
      ...initialTargets,
      ...castOptions,
    }

    actions.push({
      kind: 'cast-offer',
      event: 'cast-rule-spell',
      payload,
      manaPlan,
      actionKey,
      cardId: opt.id,
      cardName: opt.name ?? spellCard?.name ?? 'Offered spell',
      sourceZone: decision.sourceZone ?? 'effect',
      label: `Cast offered ${opt.name ?? spellCard?.name ?? opt.id}`,
      weight: free ? 10 : 6,
    })
  }

  // Always offer declining unless mustCast forces casting and we have playable untried options
  const canDecline = !decision.mustCast || decision.canDeclineMustCast === true || actions.length === 0
  if (canDecline && !failedKeys.has('castOffer:decline')) {
    actions.push({
      kind: 'resolve-keyword-choice',
      event: 'resolve-keyword-choice',
      payload: { value: 'decline' },
      actionKey: 'castOffer:decline',
      label: `Decline castOffer (${decision.prompt ?? 'cast offer'})`,
      weight: actions.length > 0 ? 1 : 10,
    })
  }

  return actions
}

export function getEffectDecisionActions(seats, turnState, seat, pendingRulesChoice, rng = createRng(1), context = {}) {
  if (!pendingRulesChoice) return []

  if (pendingRulesChoice.kind !== 'effect-decision' || !pendingRulesChoice.decision) {
    return [{
      kind: 'resolve-keyword-choice',
      event: 'resolve-keyword-choice',
      payload: { value: 'decline' },
      label: `Fallback decline for ${pendingRulesChoice.kind}`,
      weight: 1,
    }]
  }

  const decision = pendingRulesChoice.decision
  const prompt = decision.prompt ?? ''
  const opponents = seats.filter((s) => s.occupied && !s.isEliminated && s.id !== seat.id)
  const firstOpponentId = opponents[0]?.id ?? null

  switch (decision.type) {
    case 'yesNo': {
      // Avoid endlessly paying life or sacrificing unless harmless; generally prefer 'yes' for draw/may triggers
      const risky = /\b(sacrifice|discard|pay \d+ life|exile all)\b/i.test(prompt)
      const value = risky ? 'no' : 'yes'
      return [{
        kind: 'resolve-keyword-choice',
        event: 'resolve-keyword-choice',
        payload: { value },
        label: `Answer yesNo (${value}): ${prompt.slice(0, 60)}`,
        weight: 10,
      }]
    }

    case 'chooseObjects': {
      const preferSeat = isHostilePrompt(prompt) ? firstOpponentId : seat.id
      const values = pickChooseObjectsSubset(decision, rng, preferSeat)
      const payload = values.length === 0 && (decision.min ?? 0) === 0
        ? { value: 'decline' }
        : { values }
      return [{
        kind: 'resolve-keyword-choice',
        event: 'resolve-keyword-choice',
        payload,
        label: `Choose ${values.length} object(s): ${prompt.slice(0, 60)}`,
        weight: 10,
      }]
    }

    case 'chooseMode': {
      const options = Array.isArray(decision.options) ? decision.options : []
      const min = Math.max(0, Number(decision.min ?? 1))
      const max = Math.min(options.length, Number(decision.max ?? Math.max(1, min)))
      const count = Math.max(min, Math.min(max, min > 0 ? min : 1))
      const picked = rng.shuffle(options).slice(0, count).map((opt) => String(opt.value))
      return [{
        kind: 'resolve-keyword-choice',
        event: 'resolve-keyword-choice',
        payload: { values: picked },
        label: `Choose mode(s) [${picked.join(',')}]: ${prompt.slice(0, 50)}`,
        weight: 10,
      }]
    }

    case 'choosePlayer': {
      const options = Array.isArray(decision.options) ? decision.options : []
      if (options.length === 0) {
        return [{
          kind: 'resolve-keyword-choice',
          event: 'resolve-keyword-choice',
          payload: { value: 'none' },
          label: 'Choose no player',
          weight: 10,
        }]
      }
      const hostile = isHostilePrompt(prompt)
      const preferred = hostile
        ? options.filter((o) => o.seatId !== seat.id)
        : options.filter((o) => o.seatId === seat.id)
      const picked = rng.pick(preferred.length > 0 ? preferred : options)
      return [{
        kind: 'resolve-keyword-choice',
        event: 'resolve-keyword-choice',
        payload: { value: String(picked.seatId) },
        label: `Choose player seat ${picked.seatId}: ${prompt.slice(0, 50)}`,
        weight: 10,
      }]
    }

    case 'chooseOption': {
      const options = Array.isArray(decision.options) ? decision.options : []
      const picked = rng.pick(options)
      return [{
        kind: 'resolve-keyword-choice',
        event: 'resolve-keyword-choice',
        payload: { value: String(picked?.value ?? '') },
        label: `Choose option "${picked?.label ?? picked?.value ?? ''}": ${prompt.slice(0, 50)}`,
        weight: 10,
      }]
    }

    case 'chooseNumber': {
      const min = Number(decision.min ?? 0)
      const max = Number(decision.max ?? min)
      // Pick a small sensible value in [min, min(max, min + 3)] so we don't pay 40 life or mill 90
      const upper = Math.min(max, min + 3)
      const value = rng.int(min, upper)
      return [{
        kind: 'resolve-keyword-choice',
        event: 'resolve-keyword-choice',
        payload: { value: String(value) },
        label: `Choose number ${value} [${min}..${max}]: ${prompt.slice(0, 50)}`,
        weight: 10,
      }]
    }

    case 'orderObjects': {
      const options = Array.isArray(decision.options) ? decision.options : []
      const values = rng.shuffle(options).map((o) => o.id)
      return [{
        kind: 'resolve-keyword-choice',
        event: 'resolve-keyword-choice',
        payload: { values },
        label: `Order ${values.length} object(s): ${prompt.slice(0, 50)}`,
        weight: 10,
      }]
    }

    case 'distribute': {
      const distribution = pickDistribution(decision, rng)
      return [{
        kind: 'resolve-keyword-choice',
        event: 'resolve-keyword-choice',
        payload: { distribution },
        label: `Distribute ${decision.total}: ${prompt.slice(0, 50)}`,
        weight: 10,
      }]
    }

    case 'look': {
      return [{
        kind: 'resolve-keyword-choice',
        event: 'resolve-keyword-choice',
        payload: { value: 'done' },
        label: `Acknowledge look (${decision.cards?.length ?? 0} cards)`,
        weight: 10,
      }]
    }

    case 'chooseName': {
      const value = pickChooseNameValue(decision, rng)
      return [{
        kind: 'resolve-keyword-choice',
        event: 'resolve-keyword-choice',
        payload: { value },
        label: `Choose name "${value}" (${decision.nameKind})`,
        weight: 10,
      }]
    }

    case 'castOffer': {
      return buildCastOfferActions(seats, turnState, seat, decision, rng, context)
    }

    case 'payCost': {
      // Rhystic Cave payment cannot tap additional mana sources while resolving; decline by default.
      if (pendingRulesChoice.rhysticCavePayment) {
        return [{
          kind: 'resolve-keyword-choice',
          event: 'resolve-keyword-choice',
          payload: { value: 'decline' },
          label: 'Decline Rhystic Cave payment',
          weight: 10,
        }]
      }
      const payValue = Array.isArray(decision.ways) && decision.ways.length > 0
        ? decision.ways[0].value
        : 'pay'
      if (decision.canPay) {
        return [{
          kind: 'resolve-keyword-choice',
          event: 'resolve-keyword-choice',
          payload: { value: payValue },
          label: `Pay cost (${payValue}): ${prompt.slice(0, 50)}`,
          weight: 10,
        }]
      }
      // CR 605.3a: tap mana sources to pay decision.mana during payCost
      const failedPayKey = `payCost:${prompt}`
      if (decision.mana && !(context.failedActionKeys?.has(failedPayKey))) {
        const solved = solveManaForCost(seats, seat, decision.mana, { turnState })
        if (solved.canPay && solved.selections.length > 0) {
          return [{
            kind: 'resolve-keyword-choice',
            event: 'resolve-keyword-choice',
            payload: { value: payValue },
            manaPlan: solved.selections,
            actionKey: failedPayKey,
            label: `Tap mana and pay cost: ${prompt.slice(0, 50)}`,
            weight: 8,
          }]
        }
      }
      return [{
        kind: 'resolve-keyword-choice',
        event: 'resolve-keyword-choice',
        payload: { value: 'decline' },
        label: `Decline payCost: ${prompt.slice(0, 50)}`,
        weight: 10,
      }]
    }

    default:
      return [{
        kind: 'resolve-keyword-choice',
        event: 'resolve-keyword-choice',
        payload: { value: 'decline' },
        label: `Fallback decline for unknown decision type ${decision.type}`,
        weight: 1,
      }]
  }
}

export function buildInspectionResolution(pendingInspection) {
  const mode = pendingInspection.mode
  const cards = Array.isArray(pendingInspection.cards) ? pendingInspection.cards : []
  const count = cards.length
  const choiceOrder = Array.from({ length: count }, (_, i) => i)

  if (mode === 'reorder') {
    return { placements: Array(count).fill('top'), choiceOrder }
  }
  if (mode === 'fertileThicket') {
    const basicIdx = cards.findIndex((c) => c.isBasicLand)
    const placements = cards.map((_, i) => (i === basicIdx ? 'top' : 'bottom'))
    return { placements, choiceOrder }
  }
  if (mode === 'planarAtlas') {
    const landIdx = cards.findIndex((c) => c.isLand)
    const placements = cards.map((_, i) => (i === landIdx ? 'top' : 'bottom'))
    return { placements, choiceOrder }
  }
  if (mode === 'aladdinsLamp') {
    const placements = cards.map((_, i) => (i === 0 ? 'top' : 'bottom'))
    return { placements, choiceOrder }
  }
  if (mode === 'chooseToHand') {
    const placements = cards.map((_, i) => (i === 0 ? 'hand' : 'bottom'))
    return { placements, choiceOrder }
  }
  if (mode === 'scry') {
    const placements = cards.map((c) => (c.isLand ? 'top' : 'top'))
    return { placements, choiceOrder }
  }
  // surveil, explore, gatheringStone, etc.: valid values are 'top' or 'graveyard'
  const placements = Array(count).fill('top')
  return { placements, choiceOrder }
}

export function getPendingChoiceActions(seats, turnState, seat, rng = createRng(1), context = {}) {
  if (!seat || !turnState) return []

  // 1. Opening hand mulligan window
  if (turnState.mulliganWindowOpen === true) {
    if (seat.openingHandLockedIn === true) return []
    const hand = seat.handCards ?? []
    const landCount = hand.filter((c) => /\bLand\b/i.test(c.type_line ?? '')).length
    const mulligansTaken = context.mulligansTaken ?? 0
    const shouldKeep = mulligansTaken >= 2 || (landCount >= 2 && landCount <= 5) || hand.length === 0
    return shouldKeep
      ? [{
          kind: 'keep-hand',
          event: 'lock-in-opening-hand',
          payload: undefined,
          label: `Keep opening hand (${landCount} lands)`,
          weight: 10,
        }]
      : [{
          kind: 'mulligan',
          event: 'mulligan',
          payload: undefined,
          label: `Mulligan hand (${landCount} lands)`,
          weight: 10,
        }]
  }

  // 2+. Unified pending interaction dispatch for this seat
  const pending = getPendingInteraction(turnState, [seat], {
    seatId: seat.id,
    includeSeatPendingRulesChoice: true,
  })
  if (!pending) return []

  switch (pending.kind) {
    case 'keywordChoice':
    case 'rhysticCavePayment':
      return getEffectDecisionActions(seats, turnState, seat, pending.payload, rng, context)

    case 'wardPayment': {
      const amount = pending.payload?.amount ?? 0
      const solved = solveManaForCost(seats, seat, { generic: amount }, { turnState })
      if (solved.canPay) {
        return [{
          kind: 'resolve-ward-payment',
          event: 'resolve-ward-payment',
          payload: true,
          manaPlan: solved.selections,
          label: `Pay ward {${amount}}`,
          weight: 10,
        }]
      }
      return [{
        kind: 'resolve-ward-payment',
        event: 'resolve-ward-payment',
        payload: false,
        label: `Decline ward {${amount}}`,
        weight: 10,
      }]
    }

    case 'discover': {
      const card = pending.payload?.card
      if (!card) return []
      const actionKey = `discover:${card.id}`
      const actions = []
      if (!context.failedActionKeys?.has(actionKey) && card.rulesSpell) {
        actions.push({
          kind: 'cast-discover',
          event: 'cast-rule-spell',
          payload: { cardId: card.id, sourceZone: 'discover', askTargetGroups: true },
          actionKey,
          cardId: card.id,
          cardName: card.name,
          sourceZone: 'discover',
          label: `Cast discovered ${card.name}`,
          weight: 8,
        })
      }
      actions.push({
        kind: 'resolve-discover',
        event: 'resolve-discover',
        payload: 'hand',
        label: `Put discovered ${card.name} into hand`,
        weight: actions.length > 0 ? 2 : 10,
      })
      return actions
    }

    case 'cascade': {
      const card = pending.payload?.card
      if (!card && !pending.payload?.avernaOnly) return []
      const actions = []
      if (card?.id) {
        const actionKey = `cascade:${card.id}`
        if (!context.failedActionKeys?.has(actionKey) && pending.payload.keywordCascade && card.rulesSpell) {
          actions.push({
            kind: 'cast-cascade',
            event: 'cast-rule-spell',
            payload: { cardId: card.id, sourceZone: 'cascade', askTargetGroups: true },
            actionKey,
            cardId: card.id,
            cardName: card.name,
            sourceZone: 'cascade',
            label: `Cast cascaded ${card.name}`,
            weight: 8,
          })
        }
      }
      actions.push({
        kind: 'resolve-cascade',
        event: 'resolve-cascade',
        payload: 'bottom',
        label: `Put cascaded ${card?.name ?? 'cards'} on bottom`,
        weight: actions.length > 0 ? 2 : 10,
      })
      return actions
    }

    case 'madness': {
      const card = pending.payload?.card
      if (!card) return []
      return [{
        kind: 'resolve-madness',
        event: 'resolve-madness',
        payload: 'graveyard',
        label: `Put madness ${card.name} into graveyard`,
        weight: 10,
      }]
    }

    case 'landcycling': {
      const cards = Array.isArray(pending.payload?.cards) ? pending.payload.cards : []
      if (cards.length > 0) {
        const picked = rng.pick(cards)
        return [{
          kind: 'resolve-landcycling',
          event: 'resolve-landcycling',
          payload: { cardId: picked.id, declineSearch: false },
          label: `Choose ${picked.name} for ${pending.payload.keyword ?? 'search'}`,
          weight: 10,
        }]
      }
      return [{
        kind: 'resolve-landcycling',
        event: 'resolve-landcycling',
        payload: { cardId: null, declineSearch: Boolean(pending.payload?.optionalSearch) },
        label: `Fail to find / decline ${pending.payload?.keyword ?? 'search'}`,
        weight: 10,
      }]
    }

    case 'inspection': {
      if (!seat.pendingInspection) return []
      const resolution = buildInspectionResolution(seat.pendingInspection)
      return [{
        kind: 'resolve-inspection',
        event: 'resolve-inspection',
        payload: resolution,
        label: `Resolve ${seat.pendingInspection.mode} inspection (${seat.pendingInspection.cards?.length ?? 0} cards)`,
        weight: 10,
      }]
    }

    default:
      return []
  }
}

export function pickTargetGroupAnswer(targetGroupChoice, seats, seatId, rng = createRng(1)) {
  const candidates = Array.isArray(targetGroupChoice?.candidates) ? targetGroupChoice.candidates : []
  const min = Math.max(0, Number(targetGroupChoice?.min ?? 1))
  const max = Math.min(candidates.length, Number(targetGroupChoice?.max ?? Math.max(1, min)))
  const count = max === 0 ? 0 : Math.max(min, Math.min(max, min > 0 ? min : (candidates.length > 0 ? 1 : 0)))
  const listKey = targetGroupChoice?.listKey

  const ordered = rng.shuffle(candidates)
  const chosen = ordered.slice(0, count)

  if (listKey === undefined) {
    return chosen.length > 0 ? chosen[0].value : null
  }

  // "Any target": cards first, then players (matching src/features/target-group-prompt.ts)
  const sorted = [...chosen].sort(
    (left, right) => Number(left.value?.seatId !== undefined) - Number(right.value?.seatId !== undefined),
  )
  const listed = (key) => sorted.flatMap((entry) => (entry.value?.[key] !== undefined ? [entry.value[key]] : []))
  const singleKey = listKey === 'cardIds' ? 'cardId' : listKey === 'seatIds' ? 'seatId' : 'stackObjectId'
  const seatIds = listed('seatId')
  const value = {
    [listKey]: listed(singleKey),
    ...(listKey === 'cardIds' && seatIds.length > 0 ? { seatIds } : {}),
  }

  if (typeof targetGroupChoice.divideAmount === 'number' && sorted.length >= 2) {
    const base = Math.floor(targetGroupChoice.divideAmount / sorted.length)
    const remainder = targetGroupChoice.divideAmount - base * sorted.length
    value.divisions = sorted.map((_, idx) => base + (idx === 0 ? remainder : 0))
  }
  return value
}

export function applyTargetGroupToPayload(payload, targetGroupChoice, groupValue) {
  if (targetGroupChoice?.modeIndex === undefined) {
    return {
      ...payload,
      targetGroups: [...(payload.targetGroups ?? []), groupValue],
    }
  }
  const modeTargets = { ...(payload.modeTargets ?? {}) }
  const existing = modeTargets[targetGroupChoice.modeIndex]?.targetGroups ?? []
  modeTargets[targetGroupChoice.modeIndex] = {
    ...(modeTargets[targetGroupChoice.modeIndex] ?? {}),
    targetGroups: [...existing, groupValue],
  }
  return { ...payload, modeTargets }
}

export function pickAttackSacrificeAnswer(attackSacrificeChoice, rng = createRng(1)) {
  const options = Array.isArray(attackSacrificeChoice?.options) ? attackSacrificeChoice.options : []
  if (options.length === 0) return null
  const picked = rng.pick(options)
  return picked.id
}
