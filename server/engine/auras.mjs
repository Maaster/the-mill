import { canAuraEnchantCreature, attachEquipmentToTarget } from '../rules-permanents.mjs'
import { findBattlefieldCard, deriveCardCharacteristics, hasCreatureSubtype, hasLostAllAbilities, isCreature } from '../rules-characteristics.mjs'
import { cardHasRule, getCardSpell, getPlayerStatics } from '../card-rules.mjs'
import { isProtectedPlayerFromSourceSeat } from './domains/choices-and-players.mjs'
import { matchesObject } from './filters.mjs'
import { matchesStructuredProtection } from './protection-helpers.mjs'

// --- Merged from aura-filters.mjs ---
// B16 (round 42): Aura enchant filters and Aura moves.
//
// - `enchantedByAnotherAura` (an object filter): an Aura other than the ability's source is attached to the permanent
//   ("Enchant creature with another Aura attached to it", Daybreak Coronet; 303.4d: checked as the Aura is cast and as a
//   state-based action, with the Aura itself as the source).
// - `attachTo` of `returnPermanentFromGraveyard`: an Aura or Equipment card returned from a graveyard attached to a permanent
//   ("return target Aura or Equipment card from your graveyard to the battlefield attached to that creature"). An Aura that
//   can't legally enchant that permanent stays in the graveyard (303.4g); an Equipment that can't equip it enters unattached (301.5c).
const isAuraCard = (card) => /\bAura\b/i.test((card?.type_line ?? '').split('//', 1)[0])
const isEquipmentCard = (card) => /\bEquipment\b/i.test((card?.type_line ?? '').split('//', 1)[0])

export function enchantedByAnotherAura(ctx, card) {
  const sourceId = ctx?.stackObject?.sourceCardId
  return (ctx?.seats ?? []).some((seat) => (seat.battlefieldCards ?? []).some((attachment) =>
    attachment.attachedToCardId === card?.id && attachment.id !== sourceId
    && (isAuraCard(attachment) || attachment.isBestowed === true)))
}

// Whether the graveyard card may be put onto the battlefield attached to the host (an Aura only if it could enchant it).
export function mayEnterAttachedFromGraveyard(ctx, card, host, controllerSeatId) {
  if (!card || !host) return false
  if (isAuraCard(card)) return canAuraEnchantCreature(card, host, controllerSeatId, ctx.seats, ctx.turnState)
  return true
}

// After the card entered: attach it to the host (an Equipment only to a creature).
export function attachEnteredFromGraveyard(ctx, cardId, host, step) {
  const entered = findBattlefieldCard(ctx.seats, cardId)
  const current = host ? findBattlefieldCard(ctx.seats, host.card.id) : null
  if (!entered || !current) return
  if (isEquipmentCard(entered.card) && !isAuraCard(entered.card) && !/\bCreature\b/i.test(current.card.type_line ?? '')) return
  attachEquipmentToTarget(ctx.seats, entered.card, current.card, ctx.events, ctx.turnState, ctx.stackObject, ctx.legacyInstruction ?? step)
  delete entered.card.invalidAuraAttachment
}

export function graveyardCardById(ctx, cardId) {
  for (const seat of ctx.seats ?? []) {
    const card = (seat.graveyardCards ?? []).find((entry) => entry.id === cardId)
    if (card) return card
  }
  return null
}

// The permanent the source is attached to (a sacrificed Aura: as it last existed, the stack object's snapshot; 608.2h).
export function hostOfSource(ctx) {
  const sourceId = ctx?.stackObject?.sourceCardId
  const found = typeof sourceId === 'string' ? findBattlefieldCard(ctx.seats, sourceId)?.card : null
  const snap = ctx?.stackObject?.cardSnapshot
  const source = found && (!snap || snap.id !== sourceId || (found.battlefieldExits ?? 0) === (snap.battlefieldExits ?? 0)) ? found : null
  return source?.attachedToCardId ?? (snap?.id === sourceId ? snap?.attachedToCardId : undefined)
}

// `blockingAttachedToSource`: the creature blocks the permanent the source is attached to ("creatures blocking enchanted creature").
export function blockingAttachedToSource(ctx, card) {
  const host = hostOfSource(ctx)
  return typeof host === 'string' && (ctx.turnState?.blockers ?? []).some((block) => block.cardId === card?.id && block.attackerId === host)
}


// --- Merged from player-auras.mjs ---
// AP1: Auras attached to a player ("Enchant player", "Enchant opponent"; 303.4, 702.5).
// The Aura's `attachedToSeatId` is the player it enchants. It is written as the
// Aura enters (its spell's player target, or the player its controller chooses
// when it enters without being cast) or by the `attachToPlayer` op, and cleared
// when the Aura leaves the battlefield (rules-state clearCardAttachments).

// 'player' or 'opponent' for an Aura that enchants a player, else null.
export function playerEnchantKind(card) {
  if (!card || !/\bAura\b/i.test(card.type_line ?? '')) return null
  const spell = getCardSpell(card)
  if (spell?.permanent?.aura === true && spell.target?.kind === 'player') {
    return spell.target.controller === 'opponent' ? 'opponent' : 'player'
  }
  if (card.isToken === true && typeof card.oracle_text === 'string') {
    if (/^Enchant opponent\b/im.test(card.oracle_text)) return 'opponent'
    if (/^Enchant player\b/im.test(card.oracle_text)) return 'player'
  }
  return null
}

// Whether the Aura (controlled by `controllerSeatId`) could be attached to the
// player in seat `seatId` (303.4d, 303.4f): the player is in the game, an
// "Enchant opponent" Aura enchants an opponent of its controller, and protection
// from everything, or (RV47) from a quality the Aura has, keeps Auras off the player (702.16c). Hexproof and shroud only
// matter for targeting.
export function canAuraEnchantPlayer(seats, turnState, aura, seatId, controllerSeatId) {
  const kind = playerEnchantKind(aura)
  if (!kind) return false
  const seat = seats.find((entry) => entry.id === seatId)
  if (!seat || seat.isEliminated || !seat.resumeToken) return false
  if (kind === 'opponent' && seatId === controllerSeatId) return false
  if (seat.protectionFromEverything
    && (turnState?.turnNumber ?? 0) >= (seat.protectionFromEverything.activeFromTurnNumber ?? 0)) return false
  if (isProtectedPlayerFromSourceSeat(seatId, controllerSeatId, seats, turnState, cardHasRule, hasLostAllAbilities)) return false
  const protections = turnState ? getPlayerStatics(seats, turnState, seatId).protections ?? [] : []
  if (!protections.length) return true
  const characteristics = deriveCardCharacteristics(aura, turnState.continuousEffects ?? [], seats, turnState)
  return !protections.some((entry) => matchesStructuredProtection(entry, aura, characteristics,
    { seats, turnState, sourceSeatId: controllerSeatId, targetSeatId: seatId }, { isCreature, hasCreatureSubtype, matchesObject }))
}

// Attach the Aura to a player (it stops being attached to any object).
export function attachAuraToPlayer(aura, seatId) {
  delete aura.attachedToCardId
  aura.attachedToSeatId = seatId
}

// The player the resolving object's source enchants: the source's attachment
// while it is on the battlefield, else its last known one (the stack object's
// snapshot of it; 608.2h). Undefined when it enchants no player.
export function enchantedPlayerSeatId(ctx) {
  const sourceId = ctx.stackObject?.sourceCardId
  const source = typeof sourceId === 'string' ? findBattlefieldCard(ctx.seats, sourceId)?.card : null
  if (source) return Number.isSafeInteger(source.attachedToSeatId) ? source.attachedToSeatId : undefined
  const snapshot = ctx.stackObject?.cardSnapshot
  return snapshot?.id === sourceId && Number.isSafeInteger(snapshot?.attachedToSeatId) ? snapshot.attachedToSeatId : undefined
}
