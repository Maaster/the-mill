// An ability's source, and an object a step bound, as one object (400.7): a card that left the battlefield and came back is another.
// Once the object is gone, what the ability needs to know about it comes from its last known information (608.2h).

import { findBattlefieldCard } from '../rules-characteristics.mjs'
import { getGraveyardGen } from './zone-generation.mjs'

const exitsOf = (card) => Number.isSafeInteger(card?.battlefieldExits) ? card.battlefieldExits : 0

// RV42S: whether a battlefield permanent is still the object that put `ctx.stackObject` on the stack.
export function sourceMatchesSnapshot(ctx, entry) {
  if (!entry) return false
  const snap = ctx?.stackObject?.cardSnapshot
  if (!snap || snap.id !== ctx?.stackObject?.sourceCardId) return true
  return exitsOf(entry.card) === exitsOf(snap)
}

export function liveSourceEntry(ctx) {
  const sourceId = ctx?.stackObject?.sourceCardId
  const entry = typeof sourceId === 'string' ? findBattlefieldCard(ctx.seats, sourceId) ?? null : null
  return sourceMatchesSnapshot(ctx, entry) ? entry : null
}

// RV45S: whether `cardId` is the card of the ability's own source while that object is gone ("deals damage to this creature" after it
// was flickered): nothing is done to the new object, unless that one is itself a target of the ability.
export function isReplacedSource(ctx, cardId) {
  const { stackObject } = ctx
  if (typeof cardId !== 'string' || cardId !== stackObject?.sourceCardId || stackObject.kind === 'spell') return false
  const entry = findBattlefieldCard(ctx.seats, cardId)
  return Boolean(entry) && !sourceMatchesSnapshot(ctx, entry) && stackObject.targetExitCounts?.[cardId] !== exitsOf(entry.card)
}

export function lastKnownEntry(ctx, cardId) {
  return typeof cardId !== 'string' ? undefined
    : (ctx.turnState?.lastKnownInformation ?? []).findLast((entry) => entry.cardId === cardId)
}

// The last known information of the source that left after its ability was put on the stack: not that of an earlier stay (an
// ability of the card in the graveyard).
export function leftSourceEntry(ctx) {
  const { stackObject } = ctx
  if (liveSourceEntry(ctx)) return undefined
  const known = lastKnownEntry(ctx, stackObject?.sourceCardId)
  return known?.card && stackObject.cardSnapshot?.id === stackObject.sourceCardId
    && exitsOf(known.card) === exitsOf(stackObject.cardSnapshot) ? known : undefined
}

// The source's card as it is, or as it last was: for what was chosen as it entered.
export function sourceCardOrLast(ctx) {
  return liveSourceEntry(ctx)?.card ?? leftSourceEntry(ctx)?.card ?? ctx?.stackObject?.cardSnapshot ?? null
}

// RV43, RV46 (400.7): whether the resolving ability's source is still the object that was in the graveyard as it triggered or was
// activated (`sourceGraveyardExits`, `sourceLeftGraveyard`: graveyard-object.mjs). A source that wasn't there then has no mark.
export function sameGraveyardObject(ctx) {
  if (ctx.stackObject?.sourceLeftGraveyard === true) return false
  const exits = ctx.stackObject?.sourceGraveyardExits
  const card = ctx.seats.flatMap((seat) => seat.graveyardCards ?? []).find((item) => item.id === ctx.stackObject.sourceCardId)
  if (!card) return true
  if (Number.isSafeInteger(ctx.stackObject?.sourceGraveyardGen) && getGraveyardGen(card) !== ctx.stackObject.sourceGraveyardGen) {
    return false
  }
  if (!Number.isSafeInteger(exits)) return true
  return exitsOf(card) === exits
}

// RV45S: whether the source's card is in a graveyard, as that same object.
export function sourceInGraveyard(ctx) {
  return ctx.seats.some((seat) => (seat.graveyardCards ?? []).some((card) => card.id === ctx.stackObject?.sourceCardId))
    && sameGraveyardObject(ctx)
}

// The permanent a quantity names: 'source', a binding ({ binding }) or a card id. Undefined when that object is gone, also when its
// card is back on the battlefield.
export function permanentNamed(ctx, ref, cardId) {
  const entry = typeof cardId === 'string' ? findBattlefieldCard(ctx.seats, cardId) : null
  if (!entry || ref === 'source' && !sourceMatchesSnapshot(ctx, entry)) return undefined
  const bound = ref && typeof ref === 'object' ? [ctx.bindings?.[ref.binding]].flat()[0] : undefined
  const exits = bound?.leftExits ?? bound?.exits
  return Number.isSafeInteger(exits) && exits !== exitsOf(entry.card) ? undefined : entry.card
}

// RV45S: the permanent `object` ({ id, battlefieldExits }, as a cost noted it) is or was: `live` while it is still that object on
// the battlefield, else its last known information.
export function objectNowOrLast(ctx, object) {
  const entry = typeof object?.id === 'string' ? findBattlefieldCard(ctx.seats, object.id) : null
  if (entry && exitsOf(entry.card) === exitsOf(object)) return { live: entry.card }
  const known = lastKnownEntry(ctx, object?.id)
  return { known: known?.card && exitsOf(known.card) === exitsOf(object) ? known : undefined }
}

// RV45S: whether the card is the new object the ability's source became: it left the battlefield after the ability was put on the
// stack and came back, so it is "another" permanent for that ability (400.7). In any other zone it is still "this card".
export function isReturnedSource(ctx, card) {
  const snap = ctx?.stackObject?.cardSnapshot
  return snap?.id === card.id && exitsOf(card) !== exitsOf(snap) && findBattlefieldCard(ctx.seats, card.id)?.card === card
}

// RV45S: what was attached to a permanent as it left, with its last known information (608.2h: "for each Aura and Equipment attached
// to Stangg"): `attached` is attachedCardIdsOf (rules-state.mjs). Kept out of the serialized state, as `attachedToCardId` is.
export function noteLastAttachments(seats, turnState, cardId, attached) {
  const known = (turnState.lastKnownInformation ?? []).findLast((entry) => entry.cardId === cardId)
  const ids = [...(attached.attachedAuraCardIds ?? []), ...(attached.attachedEquipmentCardIds ?? [])]
  if (!known || ids.length === 0) return
  const entries = [...new Set(ids)].flatMap((id) => {
    const entry = findBattlefieldCard(seats, id)
    return entry ? [{ cardId: id, seatId: entry.seat.id, exits: exitsOf(entry.card) }] : []
  })
  Object.defineProperty(known, 'attachments', { value: entries, enumerable: false, configurable: true })
}
export const lastAttachmentsOfSource = (ctx) => leftSourceEntry(ctx)?.attachments ?? []
