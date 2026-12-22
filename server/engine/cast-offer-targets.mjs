// Target candidate enumeration and bounded combination backtracking for `castOffer` legality.

import { cardHasRule } from '../card-rules.mjs'
import { activeRuleList } from './card-definition.mjs'
import { getSelfStackTargetTax } from './domains/casting-and-spells.mjs'
import { hasLostAllAbilities } from '../rules-characteristics.mjs'
import { isLegalTarget } from '../rules-targeting.mjs'

export function targetCandidatesForDeclaration(seats, turnState, decl, chooserSeatId, targetingCard) {
  const { cardId, seatId, stackObjectId, minTargets, maxTargets, orSpell, ...requirements } = decl
  const candidates = []
  const seen = new Set()
  const addCandidate = (key) => {
    if (!seen.has(key)) {
      seen.add(key)
      candidates.push(key)
    }
  }

  if (stackObjectId !== undefined) {
    for (const item of turnState.stack ?? []) {
      if (isLegalTarget(seats, turnState, { ...requirements, stackObjectId: item.id }, chooserSeatId, targetingCard)) {
        addCandidate(`stack:${item.id}`)
      }
    }
  }
  if (orSpell && typeof orSpell === 'object') {
    const { stackObjectId: _s, ...spellReqs } = orSpell
    for (const item of turnState.stack ?? []) {
      if (isLegalTarget(seats, turnState, { ...spellReqs, stackObjectId: item.id }, chooserSeatId, targetingCard)) {
        addCandidate(`stack:${item.id}`)
      }
    }
  }
  if (seatId !== undefined) {
    for (const candidateSeat of seats) {
      if (candidateSeat.isEliminated) continue
      if (isLegalTarget(seats, turnState, { ...requirements, seatId: candidateSeat.id }, chooserSeatId, targetingCard)) {
        addCandidate(`seat:${candidateSeat.id}`)
      }
    }
  }
  if (cardId !== undefined) {
    const zones = requirements.zone === 'graveyard'
      ? ['graveyardCards']
      : requirements.zone === 'exile'
        ? ['exileCards']
        : requirements.zone === 'hand'
          ? ['handCards']
          : requirements.zone === 'graveyardOrBattlefield'
            ? ['battlefieldCards', 'graveyardCards']
            : ['battlefieldCards']
    for (const owner of seats) {
      if (owner.isEliminated) continue
      for (const zoneField of zones) {
        for (const candidateCard of owner[zoneField] ?? []) {
          if (isLegalTarget(seats, turnState, { ...requirements, cardId: candidateCard.id }, chooserSeatId, targetingCard)) {
            addCandidate(`card:${candidateCard.id}`)
          }
        }
      }
    }
  }
  return candidates
}

export function legacyTargetKindToDeclaration(targetKind) {
  switch (targetKind) {
    case 'spell':
      return { stackObjectId: 'targetStackObjectId' }
    case 'creatureOrPlayer':
    case 'any':
      return { cardId: 'targetCard', seatId: 'targetSeat', requireCreatureOrPlaneswalker: true }
    case 'creature':
      return { cardId: 'targetCard', requireCreature: true }
    case 'land':
      return { cardId: 'targetCard', requireLand: true }
    case 'artifact':
      return { cardId: 'targetCard', requireArtifact: true }
    case 'enchantment':
      return { cardId: 'targetCard', requireEnchantment: true }
    case 'planeswalker':
      return { cardId: 'targetCard', requirePlaneswalker: true }
    case 'permanent':
      return { cardId: 'targetCard' }
    case 'nonlandPermanent':
      return { cardId: 'targetCard', requireNonland: true }
    case 'player':
      return { seatId: 'targetSeat' }
    case 'graveyardCard':
      return { cardId: 'targetCard', zone: 'graveyard' }
    default:
      return null
  }
}

export function collectRequiredTargetSlots(seats, turnState, declarations, chooserSeatId, targetingCard) {
  const requiredSlots = []
  for (const decl of declarations) {
    if (!decl || typeof decl !== 'object') continue
    if (decl.kickedTargets === true) continue
    if (decl.xTargets === true && (decl.minTargets === undefined || decl.minTargets === 0)) continue
    const minNeeded = Number.isSafeInteger(decl.minTargets) ? decl.minTargets : 1
    if (minNeeded <= 0) continue
    const candidates = targetCandidatesForDeclaration(seats, turnState, decl, chooserSeatId, targetingCard)
    if (candidates.length < minNeeded) return null
    requiredSlots.push({ candidates, minNeeded })
  }
  return requiredSlots
}

function targetKeysToTargets(keys) {
  const targetCardIds = []
  const targetSeatIds = []
  const stackObjectIds = []
  for (const key of keys) {
    if (key.startsWith('card:')) targetCardIds.push(key.slice(5))
    else if (key.startsWith('seat:')) targetSeatIds.push(Number(key.slice(5)))
    else if (key.startsWith('stack:')) stackObjectIds.push(key.slice(6))
  }
  return {
    ...(targetCardIds.length > 0 ? { targetCardIds } : {}),
    ...(targetSeatIds.length > 0 ? { targetSeatIds } : {}),
    ...(stackObjectIds.length > 0 ? { stackObjectIds } : {}),
    ...(stackObjectIds.length === 1 ? { stackObjectId: stackObjectIds[0] } : {}),
  }
}

export function hasTargetDependentCostModifiers(seats, turnState) {
  const activePlanes = turnState?.planechaseEnabled === true && Array.isArray(turnState.activePlanes)
    ? turnState.activePlanes.filter((plane) => plane && typeof plane.id === 'string')
    : []
  const permanents = [
    ...seats.flatMap((owner) => owner.battlefieldCards ?? []),
    ...activePlanes,
  ]
  for (const permanent of permanents) {
    if (activeRuleList(seats, turnState, permanent, 'spellCostIncreases').some((inc) =>
      inc.targetsSource === true
      || inc.targetsFilter !== undefined
      || inc.targetFilter !== undefined
      || inc.targetsController === true)) {
      return true
    }
    if (activeRuleList(seats, turnState, permanent, 'spellCostReductions').some((red) =>
      red.targetsSource === true
      || red.targetsAttached === true
      || red.targetsFilter !== undefined
      || red.targetsController === true)) {
      return true
    }
    if (!hasLostAllAbilities(permanent, seats, turnState)
      && (cardHasRule(permanent, 'opponentTargetedFlyingTax', seats, turnState)
        || cardHasRule(permanent, 'callapheOpponentTargetingTax', seats, turnState))) {
      return true
    }
  }
  if ((turnState.stack ?? []).length > 0) {
    const stackIds = (turnState.stack ?? []).map((item) => item.id).filter(Boolean)
    if (getSelfStackTargetTax(seats, turnState, stackIds) > 0) return true
  }
  return false
}

export function hasPayableTargetAssignment(requiredSlots, checkTargetsFn, maxChecks = 512) {
  if (requiredSlots.length === 0) return checkTargetsFn({})
  let checks = 0
  const used = new Set()
  const chosen = []

  function pickKFromSlot(slotIndex, available, startIdx, remaining) {
    if (checks >= maxChecks) return false
    if (remaining === 0) return assign(slotIndex + 1)
    if (available.length - startIdx < remaining) return false
    for (let i = startIdx; i < available.length; i += 1) {
      if (checks >= maxChecks) return false
      const id = available[i]
      used.add(id)
      chosen.push(id)
      if (pickKFromSlot(slotIndex, available, i + 1, remaining - 1)) return true
      chosen.pop()
      used.delete(id)
    }
    return false
  }

  function assign(index) {
    if (checks >= maxChecks) return false
    if (index >= requiredSlots.length) {
      checks += 1
      return checkTargetsFn(targetKeysToTargets(chosen))
    }
    const { candidates, minNeeded } = requiredSlots[index]
    if (minNeeded <= 0) return assign(index + 1)
    if (minNeeded === 1) {
      for (const id of candidates) {
        if (checks >= maxChecks) return false
        if (used.has(id)) continue
        used.add(id)
        chosen.push(id)
        if (assign(index + 1)) return true
        chosen.pop()
        used.delete(id)
      }
      return false
    }
    const available = candidates.filter((id) => !used.has(id))
    if (available.length < minNeeded) return false
    return pickKFromSlot(index, available, 0, minNeeded)
  }

  return assign(0)
}

export function hasDistinctTargetAssignment(candidateLists) {
  if (candidateLists.length === 0) return true
  if (candidateLists.length === 1) return candidateLists[0].candidates.length >= candidateLists[0].minNeeded
  return hasPayableTargetAssignment(candidateLists, () => true, 1024)
}

export function instructionsDeclaredTargets(instructions) {
  if (!Array.isArray(instructions)) return []
  return instructions
    .filter((inst) => inst?.type === 'effectProgram' && Array.isArray(inst.targets))
    .flatMap((inst) => inst.targets)
}
