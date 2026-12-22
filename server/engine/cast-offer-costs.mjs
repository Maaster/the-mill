// Additional-cost, tax, cost-reduction, and mana-payment legality evaluation for `castOffer` decisions.

import {
  cardHasRule,
  doesBattlefieldProhibitLifePaymentForCosts,
  getPlayerStatics,
} from '../card-rules.mjs'
import { activeRuleList } from './card-definition.mjs'
import { applyColoredOrGenericReduction, sharedCardTypesWithExiledCount } from './activation-cost-helpers.mjs'
import { countSpellsCastThisTurn } from './cast-history.mjs'
import { costCandidates, costPartKind, costPartsMana } from './costs.mjs'
import { isSeated, resolvePrintedCostPayment } from './cost-validation.mjs'
import { getSelfStackTargetTax, isCostPaymentProhibited } from './domains/casting-and-spells.mjs'
import { getCallapheOpponentTargetingTax } from './domains/combat-and-damage-shields.mjs'
import { parsePrintedManaCost } from './domains/cost-and-static-modifiers.mjs'
import { getOpponentTargetedFlyingTax } from './domains/zone-and-target-rules.mjs'
import { matchesObject } from './filters.mjs'
import { paidCardTypes } from './object-characteristics.mjs'
import { evaluateCondition } from './quantities.mjs'
import { payableLife } from './spell-cast-helpers.mjs'
import { modalBackCost } from '../faces/modal-faces.mjs'
import { manaValueOf } from '../faces/spell-faces.mjs'
import {
  deriveCardCharacteristics,
  evaluateSourceQuantity,
  getCreatureTypes,
  hasCreatureSubtype,
  hasEveryCreatureType,
  hasLostAllAbilities,
  isCreature,
  sharesCreatureType,
} from '../rules-characteristics.mjs'
import { getCounterAmount, getPermanentCounterTypes } from '../rules-state/rules-counters.mjs'
import { declaredTargetCardIds, declaredTargetSeatIds, spellTargetsMatch } from '../rules-casting/shared.mjs'
import { getManaPayment } from '../rules-mana.mjs'
import { findPlayerEffects, spellCostChanges } from '../rules-state/player-effects.mjs'
import { solveManaForCost } from '../ai/mana-solver.mjs'

export const COLOR_TO_SYMBOL = {
  white: 'W',
  blue: 'U',
  black: 'B',
  red: 'R',
  green: 'G',
}

const MANA_KEYS = ['generic', 'white', 'blue', 'black', 'red', 'green', 'colorless']

function addManaInto(target, addition) {
  if (!addition || typeof addition !== 'object') return
  for (const key of MANA_KEYS) {
    const amount = addition[key]
    if (Number.isSafeInteger(amount) && amount > 0) {
      target[key] = (target[key] ?? 0) + amount
    }
  }
}

function totalMana(cost) {
  let sum = 0
  for (const key of MANA_KEYS) {
    const amount = cost?.[key]
    if (Number.isSafeInteger(amount) && amount > 0) sum += amount
  }
  return sum
}

function seatCantGainLife(seats, turnState, seatId) {
  return Boolean(getPlayerStatics(seats, turnState, seatId).cantGainLife)
    || findPlayerEffects(turnState, 'cantGainLife', seatId).length > 0
}

function groupMeetsTotalAtLeast(seats, turnState, group, { stat, amount }, atMost) {
  const cap = Number.isSafeInteger(atMost) && atMost > 0 ? Math.min(atMost, group.length) : group.length
  if (cap <= 0) return amount <= 0
  if (stat === 'cardTypes') {
    if (cap >= group.length) {
      return new Set(group.flatMap((c) => paidCardTypes(c))).size >= amount
    }
    const chosenTypes = new Set()
    const remaining = [...group]
    for (let step = 0; step < cap && remaining.length > 0 && chosenTypes.size < amount; step += 1) {
      let bestIdx = 0
      let bestGain = -1
      for (let i = 0; i < remaining.length; i += 1) {
        const gain = paidCardTypes(remaining[i]).filter((t) => !chosenTypes.has(t)).length
        if (gain > bestGain) {
          bestGain = gain
          bestIdx = i
        }
      }
      if (bestGain <= 0) break
      for (const t of paidCardTypes(remaining.splice(bestIdx, 1)[0])) chosenTypes.add(t)
    }
    return chosenTypes.size >= amount
  }
  const values = group.map((c) => {
    const raw = stat === 'power'
      ? Number(deriveCardCharacteristics(c, turnState.continuousEffects ?? [], seats, turnState).power)
      : Number(c.cmc)
    return Number.isFinite(raw) ? Math.max(0, raw) : 0
  }).sort((a, b) => b - a)
  let sum = 0
  for (let i = 0; i < cap; i += 1) sum += values[i]
  return sum >= amount
}

function subsetForTotalAtLeast(seats, turnState, group, { stat, amount }, atMost) {
  const cap = Number.isSafeInteger(atMost) && atMost > 0 ? Math.min(atMost, group.length) : group.length
  if (cap <= 0) return amount <= 0 ? [] : null
  if (stat === 'cardTypes') {
    const chosen = []
    const chosenTypes = new Set()
    const remaining = [...group]
    while (chosen.length < cap && remaining.length > 0 && chosenTypes.size < amount) {
      let bestIdx = 0
      let bestGain = -1
      for (let i = 0; i < remaining.length; i += 1) {
        const gain = paidCardTypes(remaining[i]).filter((t) => !chosenTypes.has(t)).length
        if (gain > bestGain) {
          bestGain = gain
          bestIdx = i
        }
      }
      if (bestGain <= 0) break
      const picked = remaining.splice(bestIdx, 1)[0]
      chosen.push(picked)
      for (const t of paidCardTypes(picked)) chosenTypes.add(t)
    }
    return chosenTypes.size >= amount ? chosen : null
  }
  const scored = group.map((card) => {
    const raw = stat === 'power'
      ? Number(deriveCardCharacteristics(card, turnState.continuousEffects ?? [], seats, turnState).power)
      : Number(card.cmc)
    return { card, val: Number.isFinite(raw) ? Math.max(0, raw) : 0 }
  }).sort((a, b) => b.val - a.val)
  const chosen = []
  let sum = 0
  for (let i = 0; i < Math.min(cap, scored.length) && sum < amount; i += 1) {
    chosen.push(scored[i].card)
    sum += scored[i].val
  }
  return sum >= amount ? chosen : null
}

function groupHasSharedCreatureType(seats, turnState, candidates, needed) {
  if (needed <= 0) return true
  if (candidates.length < needed) return false
  let changelings = 0
  const byType = new Map()
  for (const card of candidates) {
    const ch = deriveCardCharacteristics(card, turnState.continuousEffects ?? [], seats, turnState)
    if (hasEveryCreatureType(card, ch)) {
      changelings += 1
      continue
    }
    for (const type of new Set(getCreatureTypes(card, ch))) {
      byType.set(type, (byType.get(type) ?? 0) + 1)
    }
  }
  if (changelings >= needed) return true
  for (const count of byType.values()) {
    if (count + changelings >= needed) return true
  }
  return false
}

function selectionSatisfiesConstraints(seats, turnState, seat, kind, spec, chosenCards) {
  if (spec.totalAtLeast !== undefined && !groupMeetsTotalAtLeast(seats, turnState, chosenCards, spec.totalAtLeast, spec.atMost)) {
    return false
  }
  if (spec.sameGraveyard === true) {
    const holders = new Set(chosenCards.map((card) =>
      seats.find((holder) => (holder.graveyardCards ?? []).some((g) => g.id === card.id))?.id))
    if (holders.size > 1) return false
  }
  if (spec.sharesCreatureType === true) {
    const entries = chosenCards.map((card) => ({
      card,
      ch: deriveCardCharacteristics(card, turnState.continuousEffects ?? [], seats, turnState),
    }))
    const fixed = entries.filter(({ card, ch }) => !hasEveryCreatureType(card, ch))
    const shared = fixed.length === 0 ? entries.length > 0
      : getCreatureTypes(fixed[0].card, fixed[0].ch).some((type) =>
        fixed.every(({ card, ch }) => getCreatureTypes(card, ch).includes(type)))
    if (!shared) return false
  }
  if (spec.sameName === true && new Set(chosenCards.map((c) => c.name)).size > 1) return false
  if (spec.differentNames === true && new Set(chosenCards.map((c) => c.name)).size !== chosenCards.length) return false
  if (kind === 'exileFromGraveyard' && spec.payExiledCardManaCost === true) {
    for (const card of chosenCards) {
      const mc = parsePrintedManaCost(card.mana_cost ?? card.card_faces?.[0]?.mana_cost ?? '')
      if (!resolvePrintedCostPayment(seats, turnState, seat, mc)) return false
    }
  }
  return true
}

function canPayCostPartsTogether(seats, turnState, seat, card, parts, manaAccumulator, lifeRef, energyRef) {
  if (!Array.isArray(parts) || parts.length === 0) return true
  let deckNeeded = 0
  const objectParts = []
  for (const part of parts) {
    const kind = costPartKind(part)
    if (!kind) continue
    const spec = part[kind]
    if (kind === 'mana' || kind === 'rollDie') continue
    if (kind === 'payLife') {
      if (spec === 'half') {
        lifeRef.amount += Math.ceil(Math.max(0, seat.lifeTotal ?? 0) / 2)
      } else if (Number.isSafeInteger(spec) && spec > 0) {
        lifeRef.amount += spec
      }
      continue
    }
    if (kind === 'payEnergy') {
      const amount = Number.isSafeInteger(spec) ? spec : 0
      if (amount > 0) energyRef.amount += amount
      continue
    }
    if (kind === 'mill' || kind === 'exileTopLibrary') {
      const amount = Number.isSafeInteger(spec) ? spec : 0
      deckNeeded += amount
      if ((seat.mainDeck?.length ?? 0) < deckNeeded) return false
      continue
    }
    if (kind === 'opponentGainsLife') {
      if (!seats.some((other) => other.id !== seat.id && !other.isEliminated && isSeated(seats, other)
        && !seatCantGainLife(seats, turnState, other.id))) {
        return false
      }
      continue
    }
    if (kind === 'othersGainLife') {
      if (seats.some((other) => other.id !== seat.id && !other.isEliminated && isSeated(seats, other)
        && seatCantGainLife(seats, turnState, other.id))) {
        return false
      }
      continue
    }
    objectParts.push({ part, kind, spec })
  }

  if (objectParts.length > 0) {
    const usedIds = new Set()
    let visits = 0
    const MAX_VISITS = 512

    const pickExact = (partIdx, available, needed, kind, spec, startIdx, picked) => {
      if (visits > MAX_VISITS) return false
      if (picked.length === needed) {
        visits += 1
        if (!selectionSatisfiesConstraints(seats, turnState, seat, kind, spec, picked)) return false
        for (const c of picked) usedIds.add(c.id)
        const ok = assignPart(partIdx + 1)
        for (const c of picked) usedIds.delete(c.id)
        return ok
      }
      if (available.length - startIdx < needed - picked.length) return false
      for (let i = startIdx; i < available.length; i += 1) {
        if (visits > MAX_VISITS) return false
        picked.push(available[i])
        if (pickExact(partIdx, available, needed, kind, spec, i + 1, picked)) return true
        picked.pop()
      }
      return false
    }

    const assignPart = (partIdx) => {
      if (visits > MAX_VISITS) return false
      if (partIdx >= objectParts.length) return true
      const { part, kind, spec } = objectParts[partIdx]

      if (kind === 'forage') {
        const candidates = costCandidates(seats, turnState, seat.id, card.id, part).filter((c) => !usedIds.has(c.id))
        const foods = candidates.filter((c) => (seat.battlefieldCards ?? []).some((bf) => bf.id === c.id))
        for (const food of foods) {
          if (++visits > MAX_VISITS) return false
          usedIds.add(food.id)
          if (assignPart(partIdx + 1)) return true
          usedIds.delete(food.id)
        }
        const gy = candidates.filter((c) => (seat.graveyardCards ?? []).some((g) => g.id === c.id))
        if (gy.length >= 3) {
          return pickExact(partIdx, gy, 3, 'exileFromGraveyard', {}, 0, [])
        }
        return false
      }

      if (kind === 'unattachEquipmentFromSource') {
        const equips = costCandidates(seats, turnState, seat.id, card.id, part).filter((c) => !usedIds.has(c.id))
        for (const eq of equips) {
          if (++visits > MAX_VISITS) return false
          usedIds.add(eq.id)
          if (assignPart(partIdx + 1)) return true
          usedIds.delete(eq.id)
        }
        return false
      }

      if (!spec || typeof spec !== 'object') return assignPart(partIdx + 1)

      const allCandidates = costCandidates(seats, turnState, seat.id, card.id, part)
      const available = allCandidates.filter((c) => !usedIds.has(c.id))

      if (spec.all === true) {
        for (const c of available) usedIds.add(c.id)
        const ok = assignPart(partIdx + 1)
        for (const c of available) usedIds.delete(c.id)
        return ok
      }

      if (kind === 'waterbend') {
        return assignPart(partIdx + 1)
      }

      if (kind === 'removeCounters') {
        const minCount = spec.anyNumber === true ? (spec.oneOrMore === true ? 1 : 0)
          : spec.count === 'X' ? (spec.minX ?? 0)
          : (Number.isSafeInteger(spec.count) ? spec.count : 1)
        if (minCount <= 0) return assignPart(partIdx + 1)
        if (spec.among === true || spec.anyNumber === true) {
          const counterCapOf = (c) => (spec.counterType !== undefined
            ? getCounterAmount(c, spec.counterType)
            : Array.isArray(spec.counterTypes)
              ? spec.counterTypes.reduce((s, t) => s + getCounterAmount(c, t), 0)
              : getPermanentCounterTypes(c).reduce((s, t) => s + getCounterAmount(c, t), 0))
          const scored = available.map((c) => ({ c, cap: counterCapOf(c) })).filter((e) => e.cap > 0).sort((a, b) => b.cap - a.cap)
          const totalAvailable = scored.reduce((s, e) => s + e.cap, 0)
          if (totalAvailable < minCount) return false
          const usedNow = []
          let rem = minCount
          for (const entry of scored) {
            if (rem <= 0) break
            usedNow.push(entry.c)
            rem -= entry.cap
          }
          for (const c of usedNow) usedIds.add(c.id)
          const ok = assignPart(partIdx + 1)
          for (const c of usedNow) usedIds.delete(c.id)
          return ok
        }
        return pickExact(partIdx, available, minCount, kind, spec, 0, [])
      }

      if (spec.anyNumber === true) {
        if (spec.totalAtLeast !== undefined) {
          const groups = spec.sameGraveyard === true
            ? seats.filter((s) => !s.isEliminated).map((holder) =>
              available.filter((c) => (holder.graveyardCards ?? []).some((g) => g.id === c.id)))
            : [available]
          for (const group of groups) {
            const filteredGroup = kind === 'exileFromGraveyard' && spec.payExiledCardManaCost === true
              ? group.filter((c) => resolvePrintedCostPayment(seats, turnState, seat, parsePrintedManaCost(c.mana_cost ?? c.card_faces?.[0]?.mana_cost ?? '')))
              : group
            const subset = subsetForTotalAtLeast(seats, turnState, filteredGroup, spec.totalAtLeast, spec.atMost)
            if (!subset) continue
            if (spec.oneOrMore === true && subset.length < 1) continue
            if (++visits > MAX_VISITS) return false
            for (const c of subset) usedIds.add(c.id)
            if (assignPart(partIdx + 1)) return true
            for (const c of subset) usedIds.delete(c.id)
          }
          return false
        }
        if (spec.oneOrMore === true) {
          return pickExact(partIdx, available, 1, kind, spec, 0, [])
        }
        return assignPart(partIdx + 1)
      }

      const needed = spec.half === true ? Math.ceil(allCandidates.length / 2)
        : spec.count === 'opponentCount' ? seats.filter((s) => s.id !== seat.id && !s.isEliminated && isSeated(seats, s)).length
        : spec.count === 'X' ? (spec.minX ?? 0)
        : (Number.isSafeInteger(spec.count) ? spec.count : (Number.isSafeInteger(spec.min) ? spec.min : 1))

      if (needed <= 0) return assignPart(partIdx + 1)
      if (available.length < needed) return false
      if (spec.sharesCreatureType === true && !groupHasSharedCreatureType(seats, turnState, available, needed)) {
        return false
      }
      return pickExact(partIdx, available, needed, kind, spec, 0, [])
    }

    if (!assignPart(0)) return false
  }

  addManaInto(manaAccumulator, costPartsMana(parts, []))
  return true
}

export function canPaySyntheticAdditionalCosts(seats, turnState, seat, card, additionalCosts) {
  if (!Array.isArray(additionalCosts) || additionalCosts.length === 0) return true
  let sacrificeNeeded = 0
  let discardNeeded = 0
  let lifeNeeded = 0
  let exileGyNeeded = 0
  for (const entry of additionalCosts) {
    const kind = entry?.kind
    const count = Number.isSafeInteger(entry?.count) ? entry.count : 1
    if (count <= 0) continue
    if (kind === 'sacrifice') sacrificeNeeded += count
    else if (kind === 'discard') discardNeeded += count
    else if (kind === 'payLife') lifeNeeded += count
    else if (kind === 'exileFromGraveyard') exileGyNeeded += count
  }
  if (sacrificeNeeded > 0 && (seat.battlefieldCards ?? []).length < sacrificeNeeded) return false
  if (discardNeeded > 0 && (seat.handCards ?? []).filter((c) => c.id !== card.id).length < discardNeeded) return false
  if (exileGyNeeded > 0 && (seat.graveyardCards ?? []).filter((c) => c.id !== card.id).length < exileGyNeeded) return false
  if (lifeNeeded > 0) {
    if (doesBattlefieldProhibitLifePaymentForCosts(seats) || isCostPaymentProhibited(seats, turnState, 'payLife')) return false
    if (payableLife(seats, turnState, seat) < lifeNeeded || (seat.lifeTotal ?? 0) < lifeNeeded) return false
  }
  return true
}

function canPayManaCostWithAssist(seats, turnState, seat, card, manaCost, option) {
  if (totalMana(manaCost) === 0) return true
  const allowAnyColor = option.anyColorMana === true
  const allowAnyType = option.anyTypeMana === true
  if (getManaPayment(seat, manaCost, undefined, allowAnyColor, allowAnyType, seats)) return true
  const solved = solveManaForCost(seats, seat, manaCost, {
    flags: { allowAnyColor, allowAnyType },
    turnState,
    minLifeBuffer: 0,
  })
  if (solved.canPay) return true

  const keywords = (card.keywords ?? []).map((kw) => String(kw).toLowerCase())
  const reduced = { ...manaCost }
  let changed = false
  if (keywords.includes('delve') && (reduced.generic ?? 0) > 0) {
    const gyCount = (seat.graveyardCards ?? []).filter((c) => c.id !== card.id).length
    if (gyCount > 0) {
      reduced.generic = Math.max(0, (reduced.generic ?? 0) - gyCount)
      changed = true
    }
  }
  if (keywords.includes('improvise') && (reduced.generic ?? 0) > 0) {
    const untappedArtifacts = (seat.battlefieldCards ?? []).filter((p) => {
      if (p.isFlipped || (p.rotation ?? 0) !== 0) return false
      const ch = deriveCardCharacteristics(p, turnState.continuousEffects ?? [], seats, turnState)
      return /\bArtifact\b/i.test(ch?.typeLine ?? p.type_line ?? '')
    }).length
    if (untappedArtifacts > 0) {
      reduced.generic = Math.max(0, (reduced.generic ?? 0) - untappedArtifacts)
      changed = true
    }
  }
  if (keywords.includes('convoke')) {
    const untappedCreatures = (seat.battlefieldCards ?? []).filter((p) => {
      if (p.isFlipped || (p.rotation ?? 0) !== 0) return false
      const ch = deriveCardCharacteristics(p, turnState.continuousEffects ?? [], seats, turnState)
      return isCreature(p, ch)
    })
    for (const creature of untappedCreatures) {
      const ch = deriveCardCharacteristics(creature, turnState.continuousEffects ?? [], seats, turnState)
      const matchedColor = Object.entries(COLOR_TO_SYMBOL).find(([color, sym]) =>
        (reduced[color] ?? 0) > 0 && (ch?.colors ?? creature.colors ?? []).includes(sym))
      if (matchedColor) {
        reduced[matchedColor[0]] -= 1
        changed = true
      } else if ((reduced.generic ?? 0) > 0) {
        reduced.generic -= 1
        changed = true
      }
    }
  }
  if (!changed) return false
  if (totalMana(reduced) === 0) return true
  if (getManaPayment(seat, reduced, undefined, allowAnyColor, allowAnyType, seats)) return true
  return solveManaForCost(seats, seat, reduced, {
    flags: { allowAnyColor, allowAnyType },
    turnState,
    minLifeBuffer: 0,
  }).canPay
}

export function computeTaxesAndCheckCosts(seats, turnState, seat, card, option, faceInfo, castingStatics, castZone, extraModeCost = null, targets = {}) {
  const { definition, syntheticSummary, adventureFace, modalBackFace, face } = faceInfo
  const baseManaCost = { generic: 0 }
  const baseLifeRef = { amount: 0 }
  const baseEnergyRef = { amount: 0 }

  if (option.free === true) {
    // Base mana cost is {0}.
  } else if (option.manaCost && typeof option.manaCost === 'object') {
    addManaInto(baseManaCost, option.manaCost)
    if (option.manaCostX === true && option.allowZeroX !== true) {
      baseManaCost.generic += option.xMultiplier ?? 1
    }
  } else if (modalBackFace) {
    addManaInto(baseManaCost, modalBackCost(card))
  } else if (definition) {
    if (definition.cost?.noMana === true) return false
    addManaInto(baseManaCost, definition.cost?.mana)
  } else if (syntheticSummary?.manaCost) {
    addManaInto(baseManaCost, syntheticSummary.manaCost)
  }

  if (option.additionalManaCost && typeof option.additionalManaCost === 'object') {
    addManaInto(baseManaCost, option.additionalManaCost)
  }
  if (extraModeCost && typeof extraModeCost === 'object') {
    addManaInto(baseManaCost, extraModeCost)
  }

  if (castZone === 'command') {
    const prior = Number.isSafeInteger(seat.commanderCastCounts?.[card.id])
      ? Math.max(0, seat.commanderCastCounts[card.id]) : 0
    if (prior > 0) {
      if (definition?.permanent?.commanderTaxPaidWithLife === true) {
        baseLifeRef.amount += prior * 2
      } else {
        baseManaCost.generic += prior * 2
      }
    }
  }

  if (!definition && syntheticSummary) {
    if (!canPaySyntheticAdditionalCosts(seats, turnState, seat, card, syntheticSummary.additionalCosts)) {
      return false
    }
  }

  const castManaCostText = adventureFace?.mana_cost ?? face?.mana_cost ?? card.mana_cost ?? ''
  const offeredManaValue = adventureFace || face ? manaValueOf(castManaCostText) : (card.cmc ?? 0)
  const offerLifeCost = option.manaValueCost === 'life' ? offeredManaValue : option.lifeCost
  const offerEnergyCost = option.manaValueCost === 'energy' ? offeredManaValue : option.energyCost
  if (Number.isSafeInteger(offerLifeCost) && offerLifeCost > 0) baseLifeRef.amount += offerLifeCost
  if (Number.isSafeInteger(offerEnergyCost) && offerEnergyCost > 0) baseEnergyRef.amount += offerEnergyCost

  const spellCharacteristics = deriveCardCharacteristics(card, turnState.continuousEffects ?? [], seats, turnState)
  const spellTypeLine = adventureFace?.type_line ?? face?.type_line ?? spellCharacteristics.typeLine ?? card.type_line ?? ''
  const spellTypeHead = spellTypeLine.split(/\s+[—-]\s+/, 1)[0]
  const spellSubtypes = spellTypeLine.split(/\s+[—-]\s+/, 2)[1]?.split(/\s+/) ?? []
  const fromGraveyardZone = castZone === 'graveyard'
  const fromExileZone = castZone === 'exile'
  const planarCostSources = turnState?.planechaseEnabled === true && Array.isArray(turnState.activePlanes)
    ? turnState.activePlanes
      .filter((plane) => plane && typeof plane.id === 'string')
      .map((plane) => ({
        id: Number.isSafeInteger(turnState.planarControllerSeatId)
          ? turnState.planarControllerSeatId
          : (turnState.activeSeatId ?? seats[0]?.id ?? 0),
        card: plane,
      }))
    : []
  const costSources = [
    ...seats.flatMap((owner) => (owner.battlefieldCards ?? []).map((permanent) => ({ id: owner.id, card: permanent }))),
    ...planarCostSources,
  ]
  const costIncreases = costSources.flatMap(({ id: ownerId, card: permanent }) =>
    activeRuleList(seats, turnState, permanent, 'spellCostIncreases').map((increase) => ({
      ...increase,
      sourcePermanent: permanent,
      controllerSeatId: ownerId,
    })))

  for (const increase of costIncreases) {
    if (increase.minimumTotalMana === 3) continue
    const appliesToController = increase.scope === 'all'
      || (increase.scope === 'opponents' && increase.controllerSeatId !== seat.id)
      || (increase.scope === 'you' && increase.controllerSeatId === seat.id)
      || (increase.scope === 'notActivePlayerTurn' && turnState.activeSeatId !== seat.id)
      || increase.scope === 'caster'
      || (increase.scope === 'enchantedPlayer' && increase.sourcePermanent.attachedToSeatId === seat.id)
    const matchesSpellType = increase.spellType === 'any'
      || (increase.spellType === 'creature' && /\bCreature\b/i.test(spellTypeHead))
      || (increase.spellType === 'noncreature' && !/\bCreature\b/i.test(spellTypeHead))
      || (increase.spellType === 'sorcery' && /\bSorcery\b/i.test(spellTypeHead))
      || (increase.spellType === 'named' && increase.chosenCardName === true
        && increase.sourcePermanent.chosenCardName?.toLocaleLowerCase('en') === card.name?.toLocaleLowerCase('en'))
    if (!appliesToController || !matchesSpellType) continue
    if (increase.castFrom === 'graveyardOrExile' && !fromGraveyardZone && !fromExileZone) continue
    if (increase.duringYourTurn === true && turnState.activeSeatId !== increase.controllerSeatId) continue
    if (increase.color !== undefined && !(spellCharacteristics.colors ?? []).includes(COLOR_TO_SYMBOL[increase.color])) continue
    if (increase.spellFilter !== undefined && !matchesObject({
      seats,
      turnState,
      bindings: {},
      subject: null,
      stackObject: { controllerSeatId: seat.id, sourceCardId: increase.sourcePermanent?.id },
      characteristicsOverride: { cardId: card.id, characteristics: spellCharacteristics },
    }, card, seat, increase.spellFilter)) continue
    if (increase.targetsSource === true && !declaredTargetCardIds(targets).has(increase.sourcePermanent.id)) continue
    if (!spellTargetsMatch(increase, increase.controllerSeatId, targets, seats, turnState)) continue
    if (increase.targetFilter !== undefined
      && !spellTargetsMatch({ targetsFilter: increase.targetFilter }, increase.controllerSeatId, targets, seats, turnState)) continue
    if (increase.sourceChose !== undefined && increase.sourcePermanent.chosenOption !== increase.sourceChose) continue
    if (increase.chosenCardType === true) {
      const chosenType = increase.sourcePermanent?.chosenOption ?? increase.sourcePermanent?.chosenCardType
      if (!chosenType || !new RegExp(`\\b${chosenType}\\b`, 'i').test(spellCharacteristics.typeLine ?? card.type_line ?? '')) continue
    }
    if (increase.addColor !== undefined) {
      baseManaCost[increase.addColor] = (baseManaCost[increase.addColor] ?? 0) + 1
      continue
    }
    if (Number.isSafeInteger(increase.life) && increase.life > 0) {
      baseLifeRef.amount += increase.life
      continue
    }
    const amount = Number.isSafeInteger(increase.genericPerOtherSpellThisTurn)
      ? increase.genericPerOtherSpellThisTurn * (turnState.spellCastCountsBySeatThisTurn?.[seat.id] ?? 0)
      : increase.genericCount !== undefined
        ? evaluateSourceQuantity(increase.genericCount, seats, turnState, seat.id, increase.sourcePermanent?.id)
        : increase.generic ?? 0
    baseManaCost.generic = Math.min(999, (baseManaCost.generic ?? 0) + amount)
  }

  const targetedCardIds = [...declaredTargetCardIds(targets)]
  const targetedStackIds = Array.isArray(targets?.stackObjectIds)
    ? targets.stackObjectIds
    : (typeof targets?.stackObjectId === 'string' ? [targets.stackObjectId] : [])
  if (targetedStackIds.length > 0) {
    const selfStackTax = getSelfStackTargetTax(seats, turnState, targetedStackIds)
    if (selfStackTax > 0) baseManaCost.generic = Math.min(999, (baseManaCost.generic ?? 0) + selfStackTax)
  }
  if (targetedCardIds.length > 0) {
    const skybonderTax = getOpponentTargetedFlyingTax(seats, turnState, seat.id, targetedCardIds, deriveCardCharacteristics, cardHasRule, hasLostAllAbilities)
    if (skybonderTax > 0) baseManaCost.generic = Math.min(999, (baseManaCost.generic ?? 0) + skybonderTax)
    const callapheTax = getCallapheOpponentTargetingTax(seats, turnState, seat.id, targetedCardIds, cardHasRule, hasLostAllAbilities, deriveCardCharacteristics)
    if (callapheTax > 0) baseManaCost.generic = Math.min(999, (baseManaCost.generic ?? 0) + callapheTax)
  }

  const effectSpellMatches = (filter) => matchesObject(
    { seats, turnState, bindings: {}, subject: null, stackObject: { controllerSeatId: seat.id } },
    card, seat, filter,
  )
  const effectCostIncreases = spellCostChanges(turnState, 'spellCostIncrease', seat.id, effectSpellMatches)
  baseManaCost.generic = Math.min(999, (baseManaCost.generic ?? 0) + (effectCostIncreases.amount ?? 0))

  const creatureSpell = /\bCreature\b/i.test(spellTypeHead)
  const instantOrSorcery = /\b(?:Instant|Sorcery)\b/i.test(spellTypeHead)
  const spellColors = spellCharacteristics.colors ?? card.colors ?? []
  const staticReductionEntries = costSources.flatMap(({ id: ownerId, card: permanent }) =>
    activeRuleList(seats, turnState, permanent, 'spellCostReductions')
      .filter((reduction) => reduction.scope === 'all'
        || (reduction.scope === 'opponents' && ownerId !== seat.id)
        || (reduction.scope === undefined && ownerId === seat.id))
      .filter((reduction) => reduction.targetsSource !== true || declaredTargetCardIds(targets).has(permanent.id))
      .filter((reduction) => reduction.targetsAttached !== true
        || (typeof permanent.attachedToCardId === 'string' && declaredTargetCardIds(targets).has(permanent.attachedToCardId))
        || (Number.isSafeInteger(permanent.attachedToSeatId) && declaredTargetSeatIds(targets).has(permanent.attachedToSeatId)))
      .filter((reduction) => spellTargetsMatch(reduction, ownerId, targets, seats, turnState))
      .filter((reduction) => reduction.duringOtherTurns !== true || turnState.activeSeatId !== ownerId)
      .filter((reduction) => reduction.condition === undefined || evaluateCondition({
        seats,
        turnState,
        events: [],
        bindings: {},
        subject: null,
        stackObject: { controllerSeatId: ownerId, sourceCardId: permanent.id },
      }, reduction.condition) === true)
      .filter((reduction) => reduction.duringYourTurn !== true || turnState.activeSeatId === ownerId)
      .map((reduction) => ({ ...reduction, sourcePermanent: permanent, controllerSeatId: ownerId })))
    .filter((reduction) => (reduction.spellType === 'any'
        || (reduction.spellType === 'creature' && creatureSpell
          && (reduction.creatureSubtype !== 'chosen'
            || (typeof reduction.sourcePermanent?.chosenCreatureType === 'string'
              && hasCreatureSubtype(card, reduction.sourcePermanent.chosenCreatureType, spellCharacteristics))))
        || (reduction.spellType === 'instantOrSorcery' && instantOrSorcery)
        || (reduction.spellType === 'arcane' && spellSubtypes.some((subtype) => subtype.toLowerCase() === 'arcane'))
        || (reduction.spellType === 'instantOrEnchantment'
          && (/\bInstant\b/i.test(spellTypeHead) || /\bEnchantment\b/i.test(spellTypeHead)))
        || (reduction.spellType === 'instant' && /\bInstant\b/i.test(spellTypeHead))
        || (reduction.spellType === 'sorcery' && /\bSorcery\b/i.test(spellTypeHead))
        || (reduction.spellType === 'enchantment' && /\bEnchantment\b/i.test(spellTypeHead))
        || (reduction.spellType === 'artifact' && /\bArtifact\b/i.test(spellTypeHead))
        || (reduction.spellType === 'blue' && spellColors.includes('U'))
        || (reduction.spellType === 'black' && spellColors.includes('B'))
        || (reduction.spellType === 'matchingImprintedCardType'
          && typeof reduction.sourcePermanent?.imprintedCardTypeLine === 'string'
          && reduction.sourcePermanent.imprintedCardTypeLine
            .split(/\s+[—-]/, 1)[0].split(/\s+/)
            .some((type) => spellTypeHead.split(/\s+/).includes(type)))
        || (reduction.spellType === 'multicolored' && spellColors.length > 1)
        || (reduction.spellType === 'chosenSpellType'
          && spellTypeHead.toLowerCase().split(/\s+/).some((type) =>
            type === reduction.sourcePermanent?.chosenSpellType)))
      && (reduction.color === undefined || spellColors.includes(COLOR_TO_SYMBOL[reduction.color]))
      && (reduction.spellFilter === undefined || matchesObject({
        seats,
        turnState,
        bindings: {},
        subject: null,
        stackObject: { controllerSeatId: reduction.controllerSeatId, sourceCardId: reduction.sourcePermanent?.id },
        characteristicsOverride: { cardId: card.id, characteristics: spellCharacteristics },
      }, card, seat, reduction.spellFilter))
      && (reduction.firstThisTurn !== true || countSpellsCastThisTurn({
        seats,
        turnState,
        bindings: {},
        subject: null,
        stackObject: { controllerSeatId: reduction.controllerSeatId, sourceCardId: reduction.sourcePermanent?.id },
      }, { players: { seat: reduction.controllerSeatId }, where: reduction.spellFilter }) === 0)
      && (reduction.castFrom === undefined
        || (reduction.castFrom === 'graveyard'
          ? fromGraveyardZone
          : reduction.castFrom === 'graveyardOrExile'
            ? (fromGraveyardZone || fromExileZone)
            : (castZone !== 'hand' && castZone !== 'copy')))
      && (reduction.minimumSpeed === undefined || (seat.speed ?? 0) >= reduction.minimumSpeed)
      && (reduction.spellNumberThisTurn === undefined
        || (turnState.spellsCastThisTurn ?? []).filter((item) => item.seatId === seat.id).length + 1 === reduction.spellNumberThisTurn)
      && (reduction.requiredSourceChosenCreatureType !== true
        || (typeof reduction.sourcePermanent?.chosenCreatureType === 'string'
          && sharesCreatureType(card, { type_line: `Creature — ${reduction.sourcePermanent.chosenCreatureType}` }))))

  const staticReductions = staticReductionEntries.reduce((total, reduction) => total
    + (reduction.generic ?? 0)
    + (reduction.genericCount !== undefined
      ? evaluateSourceQuantity(reduction.genericCount, seats, turnState, reduction.controllerSeatId, reduction.sourcePermanent?.id)
      : 0)
    + (reduction.genericPerSharedCardTypeWithExiled === true
      ? sharedCardTypesWithExiledCount(seats, reduction.sourcePermanent, spellCharacteristics)
      : 0)
    + (reduction.genericPerInstantSorceryInGraveyard ?? 0)
      * (seat.graveyardCards ?? []).filter((gy) => /\b(?:Instant|Sorcery)\b/i.test((gy.type_line ?? '').split(/\s+[—-]/, 1)[0])).length
    + (reduction.genericPerCreatureCardInGraveyard ?? 0)
      * (seat.graveyardCards ?? []).filter((gy) => /\bCreature\b/i.test((gy.type_line ?? '').split(/\s+[—-]/, 1)[0])).length
    + (reduction.genericPerSameNameInGraveyard ?? 0)
      * (seat.graveyardCards ?? []).filter((gy) => gy.name === card.name).length
    + (reduction.genericPerChosenColor ?? 0)
      * (reduction.sourcePermanent?.chosenColors ?? []).filter((color) =>
        spellColors.includes(COLOR_TO_SYMBOL[color]) || spellColors.includes(color)).length
    + (reduction.genericPerCreatureSubtype?.amount ?? 0)
      * (reduction.genericPerCreatureSubtype?.amount > 0
        ? (seat.battlefieldCards ?? []).filter((permanent) => {
          const ch = deriveCardCharacteristics(permanent, turnState.continuousEffects ?? [], seats, turnState)
          return isCreature(permanent, ch) && hasCreatureSubtype(permanent, reduction.genericPerCreatureSubtype.subtype, ch)
        }).length
        : 0), 0)

  const effectCostReductions = spellCostChanges(turnState, 'spellCostReduction', seat.id, effectSpellMatches)
  const minimumSpellCosts = seats.flatMap((owner) => (owner.battlefieldCards ?? []).flatMap((permanent) =>
    activeRuleList(seats, turnState, permanent, 'spellCostIncreases')
      .filter((increase) => increase.minimumTotalMana === 3
        && increase.sourceUntapped === true && (permanent.rotation ?? 0) === 0)
      .map((increase) => increase.minimumTotalMana)))

  const mandatoryParts = [
    ...(Array.isArray(option.costParts) ? option.costParts : []),
    ...(Array.isArray(definition?.cost?.additional) ? definition.cost.additional : []),
  ]
  const additionalChoices = definition?.cost?.additionalChoice
  const branches = Array.isArray(additionalChoices) && additionalChoices.length > 0 ? additionalChoices : [[]]

  for (const branch of branches) {
    const branchMana = { ...baseManaCost }
    const branchLife = { amount: baseLifeRef.amount }
    const branchEnergy = { amount: baseEnergyRef.amount }
    const branchParts = Array.isArray(branch) ? branch : (Array.isArray(branch?.parts) ? branch.parts : [])
    const allParts = [...mandatoryParts, ...branchParts]
    if (allParts.length > 0 && !canPayCostPartsTogether(seats, turnState, seat, card, allParts, branchMana, branchLife, branchEnergy)) {
      continue
    }

    for (const reduction of staticReductionEntries) {
      for (const color of Array.isArray(reduction.coloredLess) ? reduction.coloredLess : []) {
        branchMana[color] = Math.max(0, (branchMana[color] ?? 0) - 1)
      }
      if (reduction.coloredOrGenericCount !== undefined) {
        const count = evaluateSourceQuantity(reduction.coloredOrGenericCount.count, seats, turnState,
          reduction.controllerSeatId, reduction.sourcePermanent?.id)
        applyColoredOrGenericReduction(branchMana, reduction.coloredOrGenericCount.color, count)
      }
    }
    branchMana.generic = (branchMana.generic ?? 0) - staticReductions
    if (Number.isSafeInteger(option.genericReduction) && option.genericReduction > 0) {
      branchMana.generic = (branchMana.generic ?? 0) - option.genericReduction
    }
    if ((effectCostReductions.amount ?? 0) > 0) {
      branchMana.generic = (branchMana.generic ?? 0) - effectCostReductions.amount
    }
    branchMana.generic = Math.max(0, branchMana.generic ?? 0)

    const currentTotal = totalMana(branchMana)
    if (minimumSpellCosts.length > 0 && currentTotal < Math.max(...minimumSpellCosts)) {
      branchMana.generic += Math.max(...minimumSpellCosts) - currentTotal
    }

    if (branchEnergy.amount > (Number.isSafeInteger(seat.energyCounters) ? seat.energyCounters : 0)) {
      continue
    }
    if (branchLife.amount > 0) {
      if (doesBattlefieldProhibitLifePaymentForCosts(seats) || isCostPaymentProhibited(seats, turnState, 'payLife')) continue
      if (payableLife(seats, turnState, seat) < branchLife.amount || (seat.lifeTotal ?? 0) < branchLife.amount) continue
    }
    if (canPayManaCostWithAssist(seats, turnState, seat, card, branchMana, option)) {
      return true
    }
  }
  return false
}
