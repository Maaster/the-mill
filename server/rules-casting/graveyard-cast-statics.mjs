// PZ3 / B1: "during each of your turns, you may cast a <kind> spell [or play a land]
// from your [or any] graveyard" (Karador, Gisa and Geralf, Kess, Maestros Ascendancy,
// Banon, Serra Paragon, Coram): a player static `castFromGraveyard` (and
// `playLandFromGraveyard` for separate once-per-turn land permissions) on the
// permanent's controller, used once each turn per permanent. Collected by
// getPlayerStatics; castSpell uses `graveyardCastStatic` and playLand uses
// `graveyardLandPlayStatic`.

import { cardHasRule, getPlayerStatics } from '../card-rules.mjs'
import { abilityLoss } from '../rules-characteristics.mjs'
import {
  findEyeOfDuskmantleGrant,
  hasShamansTrancePermission,
  isBlockedFromOwnGraveyardByShamansTrance,
} from '../engine/domains/zone-and-target-rules.mjs'
import { preferredPermission } from '../engine/spell-cast-helpers.mjs'
import { matchesObject } from '../engine/filters.mjs'
import { getSeatSideboardCards } from '../engine/sideboard.mjs'
import { getAbilityStickerSpecsForCard } from '../engine/stickers.mjs'

function usedSet(turnState, field) {
  return new Set((turnState?.[field] ?? [])
    .filter((use) => use?.turnNumber === turnState?.turnNumber)
    .map((use) => use.sourceCardId))
}

function recordUse(turnState, field, grant) {
  turnState[field] = [
    ...(turnState[field] ?? []).filter((use) => use?.turnNumber === turnState.turnNumber),
    { sourceCardId: grant.sourceCardId, turnNumber: turnState.turnNumber },
  ].slice(-100)
}

// A7: the permanent types (205.2a) a card has, for a `perPermanentType` permission ("a permanent spell of each permanent type").
const PERMANENT_TYPE_ORDER = ['Artifact', 'Battle', 'Creature', 'Enchantment', 'Planeswalker']
function permanentTypesOf(card) {
  const front = String(card?.card_faces?.[0]?.type_line ?? card?.type_line ?? '').split('//', 1)[0].split(/\s+[—-]\s+/, 1)[0]
  return PERMANENT_TYPE_ORDER.filter((type) => new RegExp(`\\b${type}\\b`).test(front))
}
function usedTypes(turnState, sourceCardId) {
  return new Set((turnState?.graveyardCastPermissionTypeUses ?? [])
    .filter((use) => use?.turnNumber === turnState?.turnNumber && use.sourceCardId === sourceCardId).map((use) => use.permanentType))
}

// The permission (with its source) that lets `actorSeatId` cast this card from
// a graveyard now, unused this turn, or null. A7: a `perPermanentType` permission
// is used once for each permanent type; the card is cast as `chosenType` (one of
// its permanent types not used yet; without a choice, the first such type).
// RV47: of several, the one `preferredPermission` chooses; `paid` when the player sent a payment for a permission's additional cost.
export function graveyardCastStatic(seats, turnState, card, actorSeatId, chosenType = undefined, paid = false) {
  const owner = seats.find((seat) => (seat.graveyardCards ?? []).some((entry) => entry.id === card?.id))
  if (!owner) return null
  if (owner.id === actorSeatId && isBlockedFromOwnGraveyardByShamansTrance(turnState, actorSeatId)) return null
  const used = usedSet(turnState, 'graveyardCastPermissionUses')
  const matching = []
  const shamansTrance = owner.id !== actorSeatId && hasShamansTrancePermission(turnState, actorSeatId)
  if (shamansTrance) {
    matching.push({
      controllerSeatId: actorSeatId,
      sourceCardId: 'shamans-trance',
      unlimited: true,
      anyGraveyard: true,
      cards: { not: { types: ['Land'] } },
    })
  }
  const eyeGrant = findEyeOfDuskmantleGrant(seats, turnState, card, actorSeatId, cardHasRule, abilityLoss)
  if (eyeGrant) matching.push(eyeGrant)
  // Stickers (#383): Eldrazi Guacamole Tightrope ability sticker lets its owner cast it from their graveyard by paying 2 life.
  if (owner.id === actorSeatId) {
    const stickerGyCast = getAbilityStickerSpecsForCard(card, seats, { includeSharedSources: false })
      .find((entry) => entry.spec?.graveyardCast)
    if (stickerGyCast) {
      matching.push({
        controllerSeatId: actorSeatId,
        sourceCardId: card.id,
        unlimited: true,
        additionalLifeCost: stickerGyCast.spec.graveyardCast.additionalLifeCost ?? 2,
      })
    }
  }
  for (const grant of getPlayerStatics(seats, turnState ?? {}, actorSeatId).graveyardCastPermissions) {
    if (grant.unlimited !== true && grant.perPermanentType !== true && used.has(grant.sourceCardId)) continue
    if (grant.anyGraveyard !== true && owner.id !== actorSeatId && !shamansTrance) continue
    if (!matchesObject({ seats, turnState: turnState ?? {}, bindings: {}, subject: null,
      stackObject: { controllerSeatId: grant.controllerSeatId, sourceCardId: grant.sourceCardId } }, card, owner, grant.cards)) continue
    if (grant.perPermanentType !== true) {
      matching.push(grant)
      continue
    }
    const free = permanentTypesOf(card).filter((type) => !usedTypes(turnState, grant.sourceCardId).has(type))
    const permanentType = chosenType === undefined ? free[0] : free.find((type) => type === chosenType)
    if (permanentType) matching.push({ ...grant, permanentType })
  }
  return preferredPermission(matching, { paid, isLimited: (grant) => grant.unlimited !== true })
}

export function useGraveyardCastStatic(turnState, grant) {
  if (grant?.perPermanentType === true && grant.permanentType) {
    turnState.graveyardCastPermissionTypeUses = [
      ...(turnState.graveyardCastPermissionTypeUses ?? []).filter((use) => use?.turnNumber === turnState.turnNumber),
      { sourceCardId: grant.sourceCardId, permanentType: grant.permanentType, turnNumber: turnState.turnNumber },
    ].slice(-100)
    return
  }
  recordUse(turnState, 'graveyardCastPermissionUses', grant)
}

// B1: the static permission (if any) that lets `actorSeatId` play `card` as a
// land from a graveyard now. Checks both dedicated `playLandFromGraveyard`
// statics (Coram) and `castFromGraveyard` statics with `allowLandPlay: true`
// (Serra Paragon, sharing the once-per-turn cap with spell casts).
export function graveyardLandPlayStatic(seats, turnState, card, actorSeatId) {
  const owner = seats.find((seat) => (seat.graveyardCards ?? []).some((entry) => entry.id === card?.id))
  if (!owner) return null
  if (owner.id === actorSeatId && isBlockedFromOwnGraveyardByShamansTrance(turnState, actorSeatId)) return null
  const shamansTrance = owner.id !== actorSeatId && hasShamansTrancePermission(turnState, actorSeatId)
  if (shamansTrance) {
    return { controllerSeatId: actorSeatId, sourceCardId: 'shamans-trance', anyGraveyard: true, useField: null }
  }
  const eyeGrant = findEyeOfDuskmantleGrant(seats, turnState, card, actorSeatId, cardHasRule, abilityLoss)
  if (eyeGrant) return { ...eyeGrant, useField: null }
  const statics = getPlayerStatics(seats, turnState ?? {}, actorSeatId)
  const usedLand = usedSet(turnState, 'graveyardLandPermissionUses')
  const dedicated = (statics.graveyardLandPlayPermissions ?? []).find((grant) =>
    (!grant.oncePerTurn || !usedLand.has(grant.sourceCardId))
    && (grant.anyGraveyard === true || owner.id === actorSeatId)
    && matchesObject({ seats, turnState: turnState ?? {}, bindings: {}, subject: null,
      stackObject: { controllerSeatId: grant.controllerSeatId, sourceCardId: grant.sourceCardId } }, card, owner, grant.cards))
  if (dedicated) return { ...dedicated, useField: dedicated.oncePerTurn ? 'graveyardLandPermissionUses' : null }
  const usedCast = usedSet(turnState, 'graveyardCastPermissionUses')
  const shared = statics.graveyardCastPermissions.find((grant) =>
    grant.allowLandPlay === true
    && !usedCast.has(grant.sourceCardId)
    && (grant.anyGraveyard === true || owner.id === actorSeatId)
    && (grant.landCards === undefined
      || matchesObject({ seats, turnState: turnState ?? {}, bindings: {}, subject: null,
        stackObject: { controllerSeatId: grant.controllerSeatId, sourceCardId: grant.sourceCardId } }, card, owner, grant.landCards)))
  if (shared) return { ...shared, useField: 'graveyardCastPermissionUses' }
  return null
}

export function useGraveyardLandPlayStatic(turnState, grant) {
  if (grant?.useField) recordUse(turnState, grant.useField, grant)
}

// Static permission that lets `actorSeatId` play `card` from outside the game (sideboard),
// sharing the permanent's once-per-turn cap with `castFromGraveyard` (e.g. The Holodeck).
export function sideboardPlayStatic(seats, turnState, card, actorSeatId, forLand = false) {
  const owner = seats.find((seat) => seat.id === actorSeatId
    && getSeatSideboardCards(seat).some((entry) => entry.id === card?.id))
  if (!owner) return null
  const used = usedSet(turnState, 'graveyardCastPermissionUses')
  const statics = getPlayerStatics(seats, turnState ?? {}, actorSeatId)
  const matching = []
  for (const grant of statics.graveyardCastPermissions) {
    if (grant.allowSideboard !== true) continue
    if (grant.unlimited !== true && used.has(grant.sourceCardId)) continue
    if (forLand) {
      if (grant.allowLandPlay !== true) continue
      if (grant.landCards !== undefined
        && !matchesObject({ seats, turnState: turnState ?? {}, bindings: {}, subject: null,
          stackObject: { controllerSeatId: grant.controllerSeatId, sourceCardId: grant.sourceCardId } }, card, owner, grant.landCards)) {
        continue
      }
      matching.push(grant)
      continue
    }
    if (!matchesObject({ seats, turnState: turnState ?? {}, bindings: {}, subject: null,
      stackObject: { controllerSeatId: grant.controllerSeatId, sourceCardId: grant.sourceCardId } }, card, owner, grant.cards)) {
      continue
    }
    matching.push(grant)
  }
  return preferredPermission(matching, { paid: false, isLimited: (grant) => grant.unlimited !== true })
}

export function hasUnusedSideboardPlayStatic(seats, turnState, actorSeatId) {
  const used = usedSet(turnState, 'graveyardCastPermissionUses')
  return getPlayerStatics(seats, turnState ?? {}, actorSeatId).graveyardCastPermissions.some((grant) =>
    grant.allowSideboard === true && (grant.unlimited === true || !used.has(grant.sourceCardId)))
}

// PZ2: keywords a permanent's static ability grants to cards in its controller's graveyard.
export function graveyardKeywordGrants(seats, turnState, card, keyword) {
  const owner = seats.find((seat) => (seat.graveyardCards ?? []).some((entry) => entry.id === card?.id))
  if (!owner) return []
  // PZ6 / B1: an effect's "gains flashback [cost] until end of turn" on the card itself.
  const effectGrant = keyword === 'flashback' && card.graveyardFlashbackGrant?.grantedAtTurnNumber === turnState?.turnNumber
    && Number.isSafeInteger(turnState?.turnNumber)
    ? [{ zone: 'graveyard', keyword, controllerSeatId: owner.id,
      ...(card.graveyardFlashbackGrant.manaCost ? { manaCost: card.graveyardFlashbackGrant.manaCost } : {}) }]
    : []
  return [...effectGrant, ...getPlayerStatics(seats, turnState ?? {}, owner.id).zoneKeywordGrants.filter((grant) =>
    grant.zone === 'graveyard' && grant.keyword === keyword
    && matchesObject({ seats, turnState: turnState ?? {}, bindings: {}, subject: null,
      stackObject: { controllerSeatId: grant.controllerSeatId, sourceCardId: grant.sourceCardId } }, card, owner, grant.cards))]
}
