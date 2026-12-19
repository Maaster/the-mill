// Live board legality evaluator for `castOffer` decisions (used to set
// `canDeclineMustCast` on projected decisions and validate `mustCast: true`
// declines in `parseAnswer`).

import {
  cardHasRule,
  doesBattlefieldProhibitLifePaymentForCosts,
  getCardAdventureSpellDefinition,
  getCardRuleDefinition,
  getCardSpell,
  getPlayerStatics,
} from '../card-rules.mjs'
import { activeRuleList, normalizeSpell } from './card-definition.mjs'
import { applyColoredOrGenericReduction, sharedCardTypesWithExiledCount } from './activation-cost-helpers.mjs'
import { countSpellsCastThisTurn } from './cast-history.mjs'
import { costCandidates, costPartKind, costPartsMana } from './costs.mjs'
import { getSelfStackTargetTax, hasSplitSecondOnStack, isCostPaymentProhibited } from './domains/casting-and-spells.mjs'
import {
  getNullChamberBlockError,
  getSanctumPrelateBlockError,
  isCorneredMarketProhibited,
  isSenTripletsLockedPlayer,
} from './domains/choices-and-players.mjs'
import { getAngelicArbiterCastError, getCallapheOpponentTargetingTax } from './domains/combat-and-damage-shields.mjs'
import {
  checkLaviniaCastingRestriction,
  checkManaMazeCastingRestriction,
  withBiotransferenceTypeLine,
} from './domains/cost-and-static-modifiers.mjs'
import { getCastLimitRestOfTurnError, getP64bCastRestrictionError } from './domains/mana-rules.mjs'
import { withAddedPermanentSpellTypes } from './domains/multiface-and-rooms.mjs'
import {
  hasCircuCastProhibition,
  isCastOnlyDuringDeclareBlockersBlocked,
} from './domains/trigger-and-counter-statics.mjs'
import {
  getOpponentTargetedFlyingTax,
  isBlockedFromOwnGraveyardByShamansTrance,
  isCardLockedByFirestormPhoenix,
} from './domains/zone-and-target-rules.mjs'
import { hasCantPlayLandsOrCastFromHand, isAbeyanceLocked } from './domains/zone-statics-and-locks.mjs'
import { cardTypesIn, matchesObject } from './filters.mjs'
import { evaluateCondition } from './quantities.mjs'
import { getSeatSideboardCards } from './sideboard.mjs'
import { payableLife } from './spell-cast-helpers.mjs'
import { transformedFaceSpell } from '../faces/face-transitions.mjs'
import { isModalPermanentBack, modalBackCost, modalBackView } from '../faces/modal-faces.mjs'
import { manaValueOf } from '../faces/spell-faces.mjs'
import {
  deriveCardCharacteristics,
  evaluateSourceCondition,
  evaluateSourceQuantity,
  hasCreatureSubtype,
  hasLostAllAbilities,
  isCreature,
  sharesCreatureType,
} from '../rules-characteristics.mjs'
import { declaredTargetCardIds, declaredTargetSeatIds, spellTargetsMatch } from '../rules-casting/shared.mjs'
import { getManaPayment } from '../rules-mana.mjs'
import { findPlayerEffects, playerEffectForbidsSpell, spellCostChanges } from '../rules-state/player-effects.mjs'
import { isLegalTarget, sourceWithAnnouncedX } from '../rules-targeting.mjs'
import { solveManaForCost } from '../ai/mana-solver.mjs'

const OFFER_ZONE_FIELDS = {
  hand: 'handCards',
  graveyard: 'graveyardCards',
  exile: 'exileCards',
  library: 'mainDeck',
}

const COLOR_TO_SYMBOL = {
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

function findOfferCardInZone(seats, option) {
  if (option.copy === true) return { found: true, card: option.spellCard }
  if (!option.zone) return { found: true, card: option.spellCard }
  const owner = seats.find((item) => item.id === option.seatId)
  if (!owner) return { found: false, card: null }
  if (option.zone === 'command') {
    const cmd = owner.commanderCard?.id === option.id ? owner.commanderCard
      : owner.partnerCommanderCard?.id === option.id ? owner.partnerCommanderCard : null
    return cmd ? { found: true, card: cmd } : { found: false, card: null }
  }
  if (option.zone === 'sideboard') {
    const card = getSeatSideboardCards(owner).find((item) => item.id === option.id)
    return card ? { found: true, card } : { found: false, card: null }
  }
  const field = OFFER_ZONE_FIELDS[option.zone]
  if (!field) return { found: true, card: option.spellCard }
  const card = (owner[field] ?? []).find((item) => item.id === option.id)
  return card ? { found: true, card } : { found: false, card: null }
}

function collectCandidateFaces(card, option) {
  const faces = []
  const seen = new Set()
  const pushFace = (definition, meta = {}) => {
    if (!definition) return
    const normalized = normalizeSpell(definition)
    if (!normalized || !['instant', 'sorcery'].includes(normalized.speed)) return
    const key = `${meta.kind ?? 'front'}:${meta.splitIndex ?? ''}`
    if (seen.has(key)) return
    seen.add(key)
    faces.push({ definition: normalized, ...meta })
  }

  if (option.transformed === true) {
    const transformed = transformedFaceSpell(card)
    if (transformed) pushFace(transformed, { kind: 'transformed', castTransformedFace: true, face: card.card_faces?.[1] ?? null })
  } else {
    const front = getCardSpell(card)
    if (front) {
      pushFace(front, {
        kind: 'front',
        face: front.face?.split === true ? card.card_faces?.[front.face.splitIndex] : card.card_faces?.[0] ?? null,
      })
    }
    if (Array.isArray(card.card_faces) && card.card_faces.length >= 2) {
      const adv = getCardAdventureSpellDefinition(card)
      if (adv) {
        pushFace(adv, { kind: 'adventure', adventureFace: card.card_faces[1] })
      }
      if (card.layout === 'split' || card.layout === 'room') {
        for (let idx = 0; idx < card.card_faces.length; idx += 1) {
          const faceCard = { ...card, ...card.card_faces[idx], card_faces: card.card_faces }
          const splitDef = getCardSpell(faceCard)
          if (splitDef) pushFace(splitDef, { kind: card.layout, splitIndex: idx, face: card.card_faces[idx] })
        }
      }
      if (card.layout === 'modal_dfc' && !isModalPermanentBack(card)) {
        const backView = modalBackView(card)
        const backDef = backView ? getCardSpell(backView) : null
        if (backDef) pushFace(backDef, { kind: 'modalBack', modalBackFace: true, face: card.card_faces[1] })
      }
    }
  }

  // Fallback for synthetic test cards that provide `rulesSpell` directly without a catalog entry.
  if (faces.length === 0 && option.spellCard?.rulesSpell) {
    faces.push({ definition: null, syntheticSummary: option.spellCard.rulesSpell, kind: 'synthetic' })
  }
  return faces
}

function targetCandidatesForDeclaration(seats, turnState, decl, chooserSeatId, targetingCard) {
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

function legacyTargetKindToDeclaration(targetKind) {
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

function hasDistinctTargetAssignment(candidateLists) {
  if (candidateLists.length === 0) return true
  if (candidateLists.length === 1) return candidateLists[0].candidates.length >= candidateLists[0].minNeeded
  // Backtracking for small numbers of required target declarations (spells have <= 8).
  const used = new Set()
  function assign(index) {
    if (index >= candidateLists.length) return true
    const { candidates, minNeeded } = candidateLists[index]
    if (minNeeded <= 0) return assign(index + 1)
    if (minNeeded === 1) {
      for (const id of candidates) {
        if (used.has(id)) continue
        used.add(id)
        if (assign(index + 1)) return true
        used.delete(id)
      }
      return false
    }
    const available = candidates.filter((id) => !used.has(id))
    if (available.length < minNeeded) return false
    // Pick the first `minNeeded` distinct candidates for counted slots.
    const chosen = available.slice(0, minNeeded)
    for (const id of chosen) used.add(id)
    const ok = assign(index + 1)
    for (const id of chosen) used.delete(id)
    return ok
  }
  return assign(0)
}

function collectRequiredTargetSlots(seats, turnState, declarations, chooserSeatId, targetingCard) {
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

function hasTargetDependentCostModifiers(seats, turnState) {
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

function hasPayableTargetAssignment(requiredSlots, checkTargetsFn) {
  if (requiredSlots.length === 0) return checkTargetsFn({})
  const MAX_ASSIGNMENT_CHECKS = 256
  let checks = 0
  const used = new Set()
  const chosen = []

  function pickKFromSlot(slotIndex, available, startIdx, remaining) {
    if (checks >= MAX_ASSIGNMENT_CHECKS) return false
    if (remaining === 0) return assign(slotIndex + 1)
    if (available.length - startIdx < remaining) return false
    for (let i = startIdx; i < available.length; i += 1) {
      if (checks >= MAX_ASSIGNMENT_CHECKS) return false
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
    if (checks >= MAX_ASSIGNMENT_CHECKS) return false
    if (index >= requiredSlots.length) {
      checks += 1
      return checkTargetsFn(targetKeysToTargets(chosen))
    }
    const { candidates, minNeeded } = requiredSlots[index]
    if (minNeeded <= 0) return assign(index + 1)
    if (minNeeded === 1) {
      for (const id of candidates) {
        if (checks >= MAX_ASSIGNMENT_CHECKS) return false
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

function instructionsDeclaredTargets(instructions) {
  if (!Array.isArray(instructions)) return []
  return instructions
    .filter((inst) => inst?.type === 'effectProgram' && Array.isArray(inst.targets))
    .flatMap((inst) => inst.targets)
}

function canPaySingleCostPart(seats, turnState, seat, card, part, extraLifeRef, extraEnergyRef) {
  const kind = costPartKind(part)
  if (!kind) return true
  const spec = part[kind]
  if (kind === 'mana') return true
  if (kind === 'payLife') {
    const amount = Number.isSafeInteger(spec) ? spec : 0
    if (amount > 0) extraLifeRef.amount += amount
    return true
  }
  if (kind === 'payEnergy') {
    const amount = Number.isSafeInteger(spec) ? spec : 0
    if (amount > 0) extraEnergyRef.amount += amount
    return true
  }
  if (kind === 'mill' || kind === 'exileTopLibrary') {
    const amount = Number.isSafeInteger(spec) ? spec : 0
    return (seat.mainDeck?.length ?? 0) >= amount
  }
  if (kind === 'opponentGainsLife') {
    return seats.some((other) => other.id !== seat.id && !other.isEliminated)
  }
  if (kind === 'othersGainLife' || kind === 'rollDie') return true
  if (kind === 'forage') {
    const candidates = costCandidates(seats, turnState, seat.id, card.id, part)
    const foods = candidates.filter((c) => (seat.battlefieldCards ?? []).some((bf) => bf.id === c.id))
    const gy = candidates.filter((c) => (seat.graveyardCards ?? []).some((g) => g.id === c.id))
    return foods.length >= 1 || gy.length >= 3
  }
  if (spec && typeof spec === 'object') {
    if (spec.all === true || spec.half === true) return true
    if (spec.count === 'X') return (spec.minX ?? 0) <= costCandidates(seats, turnState, seat.id, card.id, part).length
    const needed = Number.isSafeInteger(spec.count) ? spec.count : (Number.isSafeInteger(spec.min) ? spec.min : 1)
    if (needed <= 0) return true
    return costCandidates(seats, turnState, seat.id, card.id, part).length >= needed
  }
  return true
}

function canPayAdditionalCostList(seats, turnState, seat, card, parts, manaAccumulator, lifeRef, energyRef) {
  if (!Array.isArray(parts) || parts.length === 0) return true
  for (const part of parts) {
    if (!canPaySingleCostPart(seats, turnState, seat, card, part, lifeRef, energyRef)) return false
  }
  addManaInto(manaAccumulator, costPartsMana(parts, []))
  return true
}

function canPaySyntheticAdditionalCosts(seats, turnState, seat, card, additionalCosts) {
  if (!Array.isArray(additionalCosts) || additionalCosts.length === 0) return true
  for (const entry of additionalCosts) {
    const kind = entry?.kind
    const count = Number.isSafeInteger(entry?.count) ? entry.count : 1
    if (count <= 0) continue
    if (kind === 'sacrifice') {
      const bf = seat.battlefieldCards ?? []
      if (bf.length < count) return false
    } else if (kind === 'discard') {
      const hand = (seat.handCards ?? []).filter((c) => c.id !== card.id)
      if (hand.length < count) return false
    } else if (kind === 'payLife') {
      if (doesBattlefieldProhibitLifePaymentForCosts(seats) || isCostPaymentProhibited(seats, turnState, 'payLife')) return false
      if (payableLife(seats, turnState, seat) < count || (seat.lifeTotal ?? 0) < count) return false
    } else if (kind === 'exileFromGraveyard') {
      const gy = (seat.graveyardCards ?? []).filter((c) => c.id !== card.id)
      if (gy.length < count) return false
    }
  }
  return true
}

function canPayManaCostWithAssist(seats, turnState, seat, card, manaCost, option, definition) {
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

  // Account for Delve, Improvise, or Convoke reducing the remaining mana cost.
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

function computeTaxesAndCheckCosts(seats, turnState, seat, card, option, faceInfo, castingStatics, castZone, extraModeCost = null, targets = {}) {
  const { definition, syntheticSummary, castTransformedFace, adventureFace, modalBackFace, face } = faceInfo
  const manaCost = { generic: 0 }
  const lifeRef = { amount: 0 }
  const energyRef = { amount: 0 }

  if (option.free === true) {
    // Base mana cost is {0}.
  } else if (option.manaCost && typeof option.manaCost === 'object') {
    addManaInto(manaCost, option.manaCost)
    if (option.manaCostX === true && option.allowZeroX !== true) {
      manaCost.generic += option.xMultiplier ?? 1
    }
  } else if (modalBackFace) {
    addManaInto(manaCost, modalBackCost(card))
  } else if (definition) {
    if (definition.cost?.noMana === true) return false
    addManaInto(manaCost, definition.cost?.mana)
  } else if (syntheticSummary?.manaCost) {
    addManaInto(manaCost, syntheticSummary.manaCost)
  }

  if (option.additionalManaCost && typeof option.additionalManaCost === 'object') {
    addManaInto(manaCost, option.additionalManaCost)
  }
  if (extraModeCost && typeof extraModeCost === 'object') {
    addManaInto(manaCost, extraModeCost)
  }

  // Commander tax when casting from command zone.
  if (castZone === 'command') {
    const prior = Number.isSafeInteger(seat.commanderCastCounts?.[card.id])
      ? Math.max(0, seat.commanderCastCounts[card.id]) : 0
    if (prior > 0) {
      if (definition?.permanent?.commanderTaxPaidWithLife === true) {
        lifeRef.amount += prior * 2
      } else {
        manaCost.generic += prior * 2
      }
    }
  }

  // Mandatory additional costs on the offer or spell definition.
  if (Array.isArray(option.costParts) && option.costParts.length > 0) {
    if (!canPayAdditionalCostList(seats, turnState, seat, card, option.costParts, manaCost, lifeRef, energyRef)) {
      return false
    }
  }
  if (definition && Array.isArray(definition.cost?.additional) && definition.cost.additional.length > 0) {
    if (!canPayAdditionalCostList(seats, turnState, seat, card, definition.cost.additional, manaCost, lifeRef, energyRef)) {
      return false
    }
  }
  if (!definition && syntheticSummary) {
    if (!canPaySyntheticAdditionalCosts(seats, turnState, seat, card, syntheticSummary.additionalCosts)) {
      return false
    }
  }

  // Offer-specific life/energy costs (e.g. "pay life/energy equal to its mana value").
  const castManaCostText = adventureFace?.mana_cost ?? face?.mana_cost ?? card.mana_cost ?? ''
  const offeredManaValue = adventureFace || face ? manaValueOf(castManaCostText) : (card.cmc ?? 0)
  const offerLifeCost = option.manaValueCost === 'life' ? offeredManaValue : option.lifeCost
  const offerEnergyCost = option.manaValueCost === 'energy' ? offeredManaValue : option.energyCost
  if (Number.isSafeInteger(offerLifeCost) && offerLifeCost > 0) lifeRef.amount += offerLifeCost
  if (Number.isSafeInteger(offerEnergyCost) && offerEnergyCost > 0) energyRef.amount += offerEnergyCost

  // Battlefield spell cost increases (Thalia, Sphere of Resistance, Vryn Wingmare, Frost Titan, Kopala, etc.).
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
      manaCost[increase.addColor] = (manaCost[increase.addColor] ?? 0) + 1
      continue
    }
    if (Number.isSafeInteger(increase.life) && increase.life > 0) {
      lifeRef.amount += increase.life
      continue
    }
    const amount = Number.isSafeInteger(increase.genericPerOtherSpellThisTurn)
      ? increase.genericPerOtherSpellThisTurn * (turnState.spellCastCountsBySeatThisTurn?.[seat.id] ?? 0)
      : increase.genericCount !== undefined
        ? evaluateSourceQuantity(increase.genericCount, seats, turnState, seat.id, increase.sourcePermanent?.id)
        : increase.generic ?? 0
    manaCost.generic = Math.min(999, (manaCost.generic ?? 0) + amount)
  }

  // Target-specific cast-time taxes (Kaervek's Torch, Skybonder, Callaphe).
  const targetedCardIds = [...declaredTargetCardIds(targets)]
  const targetedStackIds = Array.isArray(targets?.stackObjectIds)
    ? targets.stackObjectIds
    : (typeof targets?.stackObjectId === 'string' ? [targets.stackObjectId] : [])
  if (targetedStackIds.length > 0) {
    const selfStackTax = getSelfStackTargetTax(seats, turnState, targetedStackIds)
    if (selfStackTax > 0) manaCost.generic = Math.min(999, (manaCost.generic ?? 0) + selfStackTax)
  }
  if (targetedCardIds.length > 0) {
    const skybonderTax = getOpponentTargetedFlyingTax(seats, turnState, seat.id, targetedCardIds, deriveCardCharacteristics, cardHasRule, hasLostAllAbilities)
    if (skybonderTax > 0) manaCost.generic = Math.min(999, (manaCost.generic ?? 0) + skybonderTax)
    const callapheTax = getCallapheOpponentTargetingTax(seats, turnState, seat.id, targetedCardIds, cardHasRule, hasLostAllAbilities, deriveCardCharacteristics)
    if (callapheTax > 0) manaCost.generic = Math.min(999, (manaCost.generic ?? 0) + callapheTax)
  }

  // Resolved-effect spell cost increases.
  const effectSpellMatches = (filter) => matchesObject(
    { seats, turnState, bindings: {}, subject: null, stackObject: { controllerSeatId: seat.id } },
    card, seat, filter,
  )
  const effectCostIncreases = spellCostChanges(turnState, 'spellCostIncrease', seat.id, effectSpellMatches)
  manaCost.generic = Math.min(999, (manaCost.generic ?? 0) + (effectCostIncreases.amount ?? 0))

  // Battlefield static spell cost reductions (Goblin Electromancer, Baral, Medallions, etc.) before Trinisphere.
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

  for (const reduction of staticReductionEntries) {
    for (const color of Array.isArray(reduction.coloredLess) ? reduction.coloredLess : []) {
      manaCost[color] = Math.max(0, (manaCost[color] ?? 0) - 1)
    }
    if (reduction.coloredOrGenericCount !== undefined) {
      const count = evaluateSourceQuantity(reduction.coloredOrGenericCount.count, seats, turnState,
        reduction.controllerSeatId, reduction.sourcePermanent?.id)
      applyColoredOrGenericReduction(manaCost, reduction.coloredOrGenericCount.color, count)
    }
  }
  manaCost.generic = (manaCost.generic ?? 0) - staticReductions

  // Generic reductions (offer reduction + resolved-effect reductions).
  if (Number.isSafeInteger(option.genericReduction) && option.genericReduction > 0) {
    manaCost.generic = (manaCost.generic ?? 0) - option.genericReduction
  }
  const effectCostReductions = spellCostChanges(turnState, 'spellCostReduction', seat.id, effectSpellMatches)
  if ((effectCostReductions.amount ?? 0) > 0) {
    manaCost.generic = (manaCost.generic ?? 0) - effectCostReductions.amount
  }
  manaCost.generic = Math.max(0, manaCost.generic ?? 0)

  // Trinisphere (CR 601.2f: applied after all increases and reductions).
  const minimumSpellCosts = seats.flatMap((owner) => (owner.battlefieldCards ?? []).flatMap((permanent) =>
    activeRuleList(seats, turnState, permanent, 'spellCostIncreases')
      .filter((increase) => increase.minimumTotalMana === 3
        && increase.sourceUntapped === true && (permanent.rotation ?? 0) === 0)
      .map((increase) => increase.minimumTotalMana)))
  const currentTotal = totalMana(manaCost)
  if (minimumSpellCosts.length > 0 && currentTotal < Math.max(...minimumSpellCosts)) {
    manaCost.generic += Math.max(...minimumSpellCosts) - currentTotal
  }

  // Check additionalCostChoices ("sacrifice a creature or pay {3}{B}"): at least one branch must be payable.
  const additionalChoices = definition?.cost?.additionalChoice
  const branches = Array.isArray(additionalChoices) && additionalChoices.length > 0 ? additionalChoices : [[]]

  for (const branch of branches) {
    const branchMana = { ...manaCost }
    const branchLife = { amount: lifeRef.amount }
    const branchEnergy = { amount: energyRef.amount }
    const branchParts = Array.isArray(branch) ? branch : (Array.isArray(branch?.parts) ? branch.parts : [])
    if (branchParts.length > 0 && !canPayAdditionalCostList(seats, turnState, seat, card, branchParts, branchMana, branchLife, branchEnergy)) {
      continue
    }
    if (branchEnergy.amount > (Number.isSafeInteger(seat.energyCounters) ? seat.energyCounters : 0)) {
      continue
    }
    if (branchLife.amount > 0) {
      if (doesBattlefieldProhibitLifePaymentForCosts(seats) || isCostPaymentProhibited(seats, turnState, 'payLife')) continue
      if (payableLife(seats, turnState, seat) < branchLife.amount || (seat.lifeTotal ?? 0) < branchLife.amount) continue
    }
    if (canPayManaCostWithAssist(seats, turnState, seat, card, branchMana, option, definition)) {
      return true
    }
  }
  return false
}

function canLegallyCastFace(seats, turnState, seat, card, option, faceInfo, castingStatics, castZone) {
  const { definition, syntheticSummary, castTransformedFace, adventureFace, modalBackFace, face } = faceInfo
  const frontTypeLine = adventureFace?.type_line ?? face?.type_line ?? card.type_line ?? ''
  const baseCastCmc = adventureFace && Number.isFinite(definition?.face?.adventureManaValue)
    ? definition.face.adventureManaValue
    : modalBackFace || (definition?.face?.split === true || definition?.face?.room === true)
      ? manaValueOf(face?.mana_cost)
      : Number.isFinite(face?.cmc) ? face.cmc
      : Number.isFinite(card.cmc) ? card.cmc : 0

  if (Array.isArray(option.castTypes)
    && !cardTypesIn(frontTypeLine).some((type) => option.castTypes.includes(type))) {
    return false
  }

  const rawCastSpellView = {
    ...card,
    cmc: baseCastCmc,
    ...(frontTypeLine ? { type_line: frontTypeLine } : {}),
  }
  const castSpellViewBase = castingStatics.permanentSpellsAddTypes?.length > 0 && !adventureFace
    ? withAddedPermanentSpellTypes(rawCastSpellView, castingStatics.permanentSpellsAddTypes)
    : rawCastSpellView
  const bioCastTypeLine = !adventureFace
    ? withBiotransferenceTypeLine(castSpellViewBase.type_line, seat.id, seats, turnState, cardHasRule, hasLostAllAbilities)
    : castSpellViewBase.type_line
  const castSpellView = bioCastTypeLine !== castSpellViewBase.type_line
    ? { ...castSpellViewBase, type_line: bioCastTypeLine }
    : castSpellViewBase

  if (Number.isSafeInteger(option.castMaxManaValue) && castSpellView.cmc > option.castMaxManaValue) return false
  if (Number.isSafeInteger(option.castMinManaValue) && castSpellView.cmc < option.castMinManaValue) return false

  const typeHead = (castSpellView.type_line ?? '').split(/\s+[—-]\s+/, 1)[0]
  const isCreatureSpell = /\bCreature\b/i.test(typeHead)

  if (/\b(?:Instant|Sorcery)\b/i.test(typeHead) && isAbeyanceLocked(turnState, seat.id)) return false

  // Noncreature spell limit (Deafening Silence, etc.).
  if (castingStatics.noncreatureSpellsEachTurnLimit !== null
    && !isCreatureSpell
    && (turnState.noncreatureSpellCastCountsBySeatThisTurn?.[seat.id] ?? 0) >= castingStatics.noncreatureSpellsEachTurnLimit) {
    return false
  }

  // Kind spell limits (Ethersworn Canonist, etc.).
  if (castingStatics.kindSpellLimits?.some(({ cards, limit, controllerSeatId, sourceCardId }) => {
    const ctx = { seats, turnState, bindings: {}, subject: null, stackObject: { controllerSeatId, sourceCardId } }
    return matchesObject(ctx, castSpellView, seat, cards)
      && countSpellsCastThisTurn(ctx, { players: { seat: seat.id }, where: cards }) >= limit
  })) return false

  // Static cantCastFilters (Void Winnower, Gaddock Teeg, Meddling Mage, etc.).
  if (castingStatics.cantCastFilters?.some(({ filter, controllerSeatId, sourceCardId }) =>
    matchesObject({ seats, turnState, bindings: {}, subject: null, stackObject: { controllerSeatId, sourceCardId } },
      castSpellView, seat, filter))) {
    return false
  }

  if (castingStatics.cantCastSharedTypeWithTopOfLibrary === true) {
    const spellTypes = cardTypesIn(castSpellView.type_line ?? '')
    const sharedTop = seats.some((other) => {
      if (other.isEliminated) return false
      const topCard = other.mainDeck?.at(-1)
      if (!topCard) return false
      const topTypes = cardTypesIn(topCard.type_line ?? topCard.typeLine ?? '')
      return spellTypes.some((t) => topTypes.includes(t))
    })
    if (sharedTop) return false
  }

  // Resolved-effect cantCastSpells with spell filter.
  if (findPlayerEffects(turnState, 'cantCastSpells', seat.id).some((effect) =>
    playerEffectForbidsSpell(effect, (filter) => matchesObject({
      seats,
      turnState,
      bindings: {},
      subject: null,
      stackObject: { controllerSeatId: effect.controllerSeatId ?? seat.id, sourceCardId: effect.sourceCardId },
    }, castSpellView, seat, filter)))) {
    return false
  }

  if (getP64bCastRestrictionError(turnState, seat.id, card, 'effect', castSpellView)) return false
  if (checkLaviniaCastingRestriction(seats, turnState, seat.id, castSpellView.type_line, castSpellView.cmc, cardHasRule, hasLostAllAbilities)) return false
  if (getSanctumPrelateBlockError(castSpellView.type_line, castSpellView.cmc, seats, turnState, cardHasRule, hasLostAllAbilities)) return false
  const castColorsForMaze = deriveCardCharacteristics(castSpellView, turnState.continuousEffects ?? [], seats, turnState)?.colors ?? castSpellView.colors ?? []
  if (checkManaMazeCastingRestriction(seats, turnState, castColorsForMaze, cardHasRule, hasLostAllAbilities)) return false

  // Spell-specific timing/condition restrictions.
  if (definition?.traits) {
    if (definition.traits.castOnlyCombatBeforeBlockers === true
      && !['beginningOfCombat', 'declareAttackers'].includes(turnState.step)) return false
    if (isCastOnlyDuringDeclareBlockersBlocked(turnState, definition.traits)) return false
    if (definition.traits.castOnlyDuringCombat === true
      && !['beginningOfCombat', 'declareAttackers', 'declareBlockers', 'firstStrikeDamage', 'combatDamage', 'endOfCombat'].includes(turnState.step)) return false
    if (definition.traits.castOnlyDuringYourDeclareAttackers === true
      && (turnState.step !== 'declareAttackers' || turnState.activeSeatId !== seat.id)) return false
    if (definition.traits.castCondition
      && !evaluateSourceCondition(definition.traits.castCondition, seats, turnState, seat.id, card.id)) return false
  }

  const targetingCard = sourceWithAnnouncedX(castSpellView, 0)
  const targetDependentCostActive = hasTargetDependentCostModifiers(seats, turnState)
  const checkDeclsAndCosts = (declarations, extraModeCost = null) => {
    const requiredSlots = collectRequiredTargetSlots(seats, turnState, declarations, seat.id, targetingCard)
    if (requiredSlots === null) return false
    if (requiredSlots.length === 0) {
      return computeTaxesAndCheckCosts(seats, turnState, seat, castSpellView, option, faceInfo, castingStatics, castZone, extraModeCost, {})
    }
    if (!targetDependentCostActive) {
      return hasDistinctTargetAssignment(requiredSlots)
        && computeTaxesAndCheckCosts(seats, turnState, seat, castSpellView, option, faceInfo, castingStatics, castZone, extraModeCost, {})
    }
    return hasPayableTargetAssignment(requiredSlots, (chosenTargets) =>
      computeTaxesAndCheckCosts(seats, turnState, seat, castSpellView, option, faceInfo, castingStatics, castZone, extraModeCost, chosenTargets))
  }

  // Modal spells: check that at least `minModes` modes have legal targets and payable costs.
  const modes = definition?.modes ?? syntheticSummary?.modes
  if (Array.isArray(modes) && modes.length > 0) {
    const minModes = Number.isSafeInteger(definition?.modeCount?.min)
      ? definition.modeCount.min
      : (Number.isSafeInteger(syntheticSummary?.modeCount?.min) ? syntheticSummary.modeCount.min : 1)
    const canRepeat = definition?.modeCount?.repeat === true || definition?.allowRepeatModes === true
    let playableModeCount = 0
    for (const mode of modes) {
      let modeDecls = []
      if (mode?.targetKind) {
        const legacyDecl = legacyTargetKindToDeclaration(mode.targetKind)
        if (legacyDecl) modeDecls = [legacyDecl]
      } else if (Array.isArray(mode?.instructions)) {
        modeDecls = instructionsDeclaredTargets(mode.instructions)
      }
      const modeCost = mode?.cost && typeof mode.cost === 'object' ? mode.cost : null
      if (!checkDeclsAndCosts(modeDecls, modeCost)) continue
      playableModeCount += 1
    }
    return canRepeat ? playableModeCount >= 1 : playableModeCount >= minModes
  }

  // Non-modal target legality + cast-time cost check (including target-dependent taxes/reductions).
  let spellDecls = []
  if (definition) {
    const legacyTargetKind = definition.target?.kind
    if (legacyTargetKind) {
      const legacyDecl = legacyTargetKindToDeclaration(legacyTargetKind)
      if (legacyDecl) spellDecls = [legacyDecl]
    } else {
      spellDecls = instructionsDeclaredTargets(definition.effect)
    }
  } else if (syntheticSummary?.targetKind) {
    const legacyDecl = legacyTargetKindToDeclaration(syntheticSummary.targetKind)
    if (legacyDecl) spellDecls = [legacyDecl]
  }

  return checkDeclsAndCosts(spellDecls)
}

/**
 * Evaluates whether `chooserSeatId` can legally cast `option` on the live board.
 */
export function canLegallyCastOfferOption(seats, turnState, chooserSeatId, option, decision = null) {
  if (!Array.isArray(seats) || !turnState || !Number.isSafeInteger(chooserSeatId) || !option) return false
  if (turnState.rulesEnabled === false || turnState.gameOver === true) return false

  const seat = seats.find((candidate) => candidate.id === chooserSeatId && !candidate.isEliminated)
  if (!seat) return false

  // Global lockouts.
  if (turnState.epicLockedSeatIds?.includes(chooserSeatId)) return false
  if (hasSplitSecondOnStack(seats, turnState)) return false
  if (findPlayerEffects(turnState, 'cantCastSpells', chooserSeatId).some((effect) => effect.spells === undefined)) return false
  if (getAngelicArbiterCastError(seats, turnState, chooserSeatId, cardHasRule, hasLostAllAbilities)) return false
  if (isSenTripletsLockedPlayer(chooserSeatId, turnState)) return false
  if (getCastLimitRestOfTurnError(turnState, chooserSeatId)) return false

  const located = findOfferCardInZone(seats, option)
  if (!located.found || !located.card) return false
  const card = located.card

  const castZone = option.copy === true ? 'copy' : option.zone
  if (castZone === 'hand' && seat.memoryVesselRestriction) return false
  if (castZone === 'hand' && hasCantPlayLandsOrCastFromHand(seats, turnState, chooserSeatId, { cardHasRule, hasLostAllAbilities })) return false

  const fromGraveyardZone = castZone === 'graveyard'
  const fromLibraryZone = castZone === 'library'
  const fromExileZone = castZone === 'exile'
  const fromCommandZone = castZone === 'command'

  // Grafdigger's Cage.
  const battlefieldCards = seats.flatMap((owner) => owner.battlefieldCards ?? [])
  if ((fromGraveyardZone || fromLibraryZone)
    && battlefieldCards.some((permanent) =>
      cardHasRule(permanent, 'prohibitsCastingFromGraveyardsAndLibraries', seats, turnState) === true)) {
    return false
  }

  // Drannith Magistrate and other zone-based cast locks (`cantCastFromZones`).
  const cardTypeHeadForZoneLock = (card.type_line ?? '').split(/\s+[—-]\s+/, 1)[0]
  const isCreatureSpellForZoneLock = /\bCreature\b/i.test(cardTypeHeadForZoneLock)
  const zoneCastBlocker = seats.flatMap((owner) => (owner.battlefieldCards ?? []).map((permanent) => ({ owner, permanent })))
    .find(({ owner, permanent }) => activeRuleList(seats, turnState, permanent, 'cantCastFromZones').some((rule) =>
      (rule.opponentsOnly !== true || owner.id !== chooserSeatId)
      && (rule.noncreatureOnly !== true || !isCreatureSpellForZoneLock)
      && (fromGraveyardZone && rule.zones.includes('graveyard')
        || fromExileZone && rule.zones.includes('exile')
        || fromLibraryZone && rule.zones.includes('library')
        || fromCommandZone && rule.zones.includes('command'))))
  if (zoneCastBlocker) return false

  if (fromGraveyardZone && option.seatId === chooserSeatId
    && isBlockedFromOwnGraveyardByShamansTrance(turnState, chooserSeatId)) {
    return false
  }
  if (isCardLockedByFirestormPhoenix(turnState, card.id)) return false
  if (hasCircuCastProhibition(seats, turnState, chooserSeatId, card, { cardHasRule, hasLostAllAbilities })) return false
  if (getNullChamberBlockError(card.name, seats, turnState, cardHasRule, hasLostAllAbilities)) return false
  if (isCorneredMarketProhibited(seats, turnState, card, false, cardHasRule)) return false

  const castingStatics = getPlayerStatics(seats, turnState, chooserSeatId)

  // Rule of Law / spell-limit-per-turn.
  if (castingStatics.spellsEachTurnLimit !== null
    && (turnState.spellCastCountsBySeatThisTurn?.[chooserSeatId] ?? 0) >= castingStatics.spellsEachTurnLimit) {
    return false
  }

  // Teferi, Time Raveler / sorcery-speed-only casting restriction.
  const inSorceryTimingWindow = turnState.activeSeatId === chooserSeatId
    && ['precombatMain', 'postcombatMain'].includes(turnState.step)
    && (turnState.stack ?? []).length === 0
  if (castingStatics.castOnlyAsSorcery === true && !inSorceryTimingWindow) {
    return false
  }

  const candidateFaces = collectCandidateFaces(card, option)
  if (candidateFaces.length === 0) return false

  return candidateFaces.some((faceInfo) =>
    canLegallyCastFace(seats, turnState, seat, card, option, faceInfo, castingStatics, castZone))
}

/**
 * Returns true iff declining a `castOffer` decision is legally allowed on the
 * current board (always true when `mustCast !== true`; when `mustCast === true`,
 * true iff NO offered option is legally castable).
 */
export function canDeclineCastOffer(seats, turnState, decision) {
  if (decision?.type !== 'castOffer') return false
  if (!decision.mustCast) return true
  const options = Array.isArray(decision.options) ? decision.options : []
  return !options.some((option) => canLegallyCastOfferOption(seats, turnState, decision.chooserSeatId, option, decision))
}
