// Player and object references used by effect programs.

import { attachedControllerSeatId } from './object-characteristics.mjs'
import { lastKnownEntry, liveSourceEntry, sourceCardOrLast, sourceMatchesSnapshot } from './source-object.mjs'
import { deriveCardCharacteristics, findBattlefieldCard } from '../rules-characteristics.mjs'
import { enchantedPlayerSeatId } from './auras.mjs'
import { OBJECT_FILTER, PLAYER_FILTER, collectBattlefield, matchesObject, matchesPlayer } from './filters.mjs'
import { lastDamageEventToPlayerThisTurn } from './damage-history.mjs'
import { arrayOf, boolean, integer, json, lazy, literal, object, optional, string, union } from './schema.mjs'

const BINDING_NAME = string({ maxLength: 40, pattern: /^[A-Za-z][A-Za-z0-9_]{0,39}$/ })

// A set of players. Eliminated players are never included.
// 'sourceOwner' is the owner of the ability's source (its controller when the
// owner left the game).
export const PLAYER_SET = union(
  literal('you', 'opponents', 'all', 'sourceOwner'),
  // AP1: the player the source Aura enchants (its last known one once it left).
  literal('enchantedPlayer'),
  // S6C: the controller of the permanent the source (an Aura) is attached to.
  literal('attachedController'),
  // #407: controller of the candidate card being evaluated inside a filter's `statCompare`.
  literal('cardController'),
  object({ seat: integer() }),
  // EY1: the player chosen as the source entered.
  object({ chosenPlayer: literal(true) }),
  object({ binding: BINDING_NAME }),
  // P6.2F: all live opponents of a bound player (Shared Fate: "one of their opponents").
  object({ opponentsOf: BINDING_NAME }),
  // RV37S: the owner of a card a step bound ("that player shuffles, then draws...").
  object({ ownerOfBound: BINDING_NAME }),
  // RV43S: the controller of the permanent a step or the trigger bound, or its last one (608.2h).
  object({ controllerOfBound: BINDING_NAME }),
  // "That permanent's controller or that player".
  object({ playerOrController: object({ card: optional(string({ maxLength: 64 })), seat: optional(integer()) }) }),
  // The controller of a spell or ability on the stack (nobody once it left).
  object({ controllerOfStackObject: string({ maxLength: 64 }) }),
  // B10: controller of the last matching damage source that dealt damage to you this turn (Suffocation).
  object({ lastDamageSourceController: json({ maxLength: 400 }) }),
  object({
    set: literal('you', 'opponents', 'all'),
    seatedOnly: optional(boolean()),
    where: optional(lazy(() => PLAYER_FILTER)),
    // In turn order, starting with the active player.
    turnOrder: optional(boolean()),
    // CO1: in turn order, starting with you ("starting with you, each player
    // ...") or with the next player after you ("starting with the next
    // opponent in turn order").
    startingWith: optional(literal('you', 'nextPlayer')),
  }),
)

// A single player, for quantities such as hand size or life total.
// 'playerToRight' is the seated player before the controller in seat order.
export const PLAYER_REF = union(
  literal('you', 'subject', 'sourceOwner', 'playerToRight'),
  // AP1: the player the source Aura enchants.
  literal('enchantedPlayer'),
  // S6C: the controller of the permanent the source (an Aura) is attached to ("enchanted creature's controller").
  literal('attachedController'),
  object({ seat: integer() }),
  object({ chosenPlayer: literal(true) }),
  object({ binding: BINDING_NAME }),
  // P6.2F: all live opponents of a bound player (Shared Fate: "one of their opponents").
  object({ opponentsOf: BINDING_NAME }),
  object({ controllerOf: object({ card: string({ maxLength: 64 }) }) }),
  // A3A: the controller of the permanent bound by an enclosing forEach over objects ("its controller").
  object({ controllerOfBound: BINDING_NAME }),
  object({ controllerOfStackObject: string({ maxLength: 64 }) }),
  // B25: the owner of a spell on the stack.
  object({ ownerOfStackObject: string({ maxLength: 64 }) }),
  // The owner of a permanent.
  object({ ownerOf: object({ card: string({ maxLength: 64 }) }) }),
  // O20C: the owner of the permanent a step bound (`forEach` over objects: "its owner", "that player").
  object({ ownerOfBound: BINDING_NAME }),
  // "That permanent's controller or that player": the controller of `card`
  // when it is given (nobody once it is gone), or else the player `seat`.
  object({ playerOrController: object({ card: optional(string({ maxLength: 64 })), seat: optional(integer()) }) }),
)

// Where to look for the source object (or another named card) when reading
// its state. `battlefield` only; `battlefieldOrSnapshot` falls back to the
// stack object's snapshot; `anyZone` also checks graveyards first.
const SOURCE_LOOKUP = literal('battlefield', 'battlefieldOrSnapshot', 'anyZone')
export const SOURCE_REF = object({
  lookup: SOURCE_LOOKUP,
  card: optional(string({ maxLength: 64 })),
})

// A set of battlefield permanents. `where` narrows a named permanent.
export const OBJECT_SET = union(
  object({ card: string({ maxLength: 64 }), where: optional(lazy(() => OBJECT_FILTER)) }),
  object({ source: literal(true), where: optional(lazy(() => OBJECT_FILTER)) }),
  object({ attachedToSource: literal(true), where: optional(lazy(() => OBJECT_FILTER)) }),
  // The Equipment that granted the resolving ability (an equipped creature's
  // granted ability), or else the Equipment with this name attached to the
  // source. `attachedFirst`: look for the attached Equipment first.
  object({ grantingEquipment: object({ name: string({ maxLength: 200 }), attachedFirst: optional(boolean()) }) }),
  object({ all: lazy(() => OBJECT_FILTER) }),
  // RV3: `where` keeps the bound permanents that match it.
  object({ binding: BINDING_NAME, where: optional(lazy(() => OBJECT_FILTER)) }),
  // P6.3A: live creatures that convoked this spell (Lethal Scheme, Zephyr Singer; CR 400.7).
  object({ convokedThisSpell: literal(true), where: optional(lazy(() => OBJECT_FILTER)) }),
  // RV3: the permanent `card` names, or none when it is not given ("any
  // target" with a player chosen leaves the target card slot unfilled).
  object({ cardIfAny: object({ card: optional(string({ maxLength: 64 })) }), where: optional(lazy(() => OBJECT_FILTER)) }),
  // B9D: the permanent(s) tapped to pay this spell's or ability's additional cost (Swallow Whole).
  object({ tappedForCost: literal(true), where: optional(lazy(() => OBJECT_FILTER)) }),
)

export { BINDING_NAME }

// RC2: bind the card a step just put onto the battlefield ([{ cardId, seatId }],
// empty when it didn't arrive), for later steps ("that creature gains haste").
export function bindEnteredPermanent(ctx, binding, cardId) {
  if (!binding) return
  const entry = battlefieldEntry(ctx, cardId)
  // RV42: with the exit count, so that it names this object only (400.7).
  ctx.bindings[binding] = entry ? [{ cardId: entry.card.id, seatId: entry.seat.id, exits: entry.card.battlefieldExits ?? 0 }] : []
}

export { liveSourceEntry, sourceMatchesSnapshot }

function activePlaneEntry(ctx, cardId) {
  if (typeof cardId !== 'string') return null
  const planes = ctx.turnState?.activePlanes
  if (!Array.isArray(planes) || planes.length === 0) return null
  const plane = planes.find((p) => p?.id === cardId)
  if (!plane) return null
  const controllerSeatId = Number.isSafeInteger(ctx.turnState?.planarControllerSeatId)
    ? ctx.turnState.planarControllerSeatId
    : (ctx.stackObject?.controllerSeatId ?? ctx.turnState?.activeSeatId ?? ctx.seats?.[0]?.id)
  const seat = (ctx.seats ?? []).find((s) => s.id === controllerSeatId) ?? ctx.seats?.[0] ?? null
  return seat ? { card: plane, seat } : null
}

function battlefieldEntry(ctx, cardId) {
  return typeof cardId === 'string' ? findBattlefieldCard(ctx.seats, cardId) ?? null : null
}

// The permanent the source is attached to; of a source that left, the one it was attached to then. `last`: also the one a source still
// on the battlefield was attached to until that permanent left (an Aura, before the state-based actions put it into the graveyard).
export function attachedHostId(ctx, { last = false } = {}) {
  const { stackObject } = ctx
  const live = liveSourceEntry(ctx)?.card
  if (live) return live.attachedToCardId ?? (last ? live.lastAttachedToCardId : undefined)
  if (stackObject.cardSnapshot?.id !== stackObject.sourceCardId) return undefined
  // B16: or, for a leave trigger of the Aura itself, what it was attached to as it left (rules-state.mjs `lastAttachedToCardId`).
  return stackObject.cardSnapshot.attachedToCardId ?? stackObject.cardSnapshot.lastAttachedToCardId
    ?? leftCardOf(ctx, stackObject.sourceCardId)?.lastAttachedToCardId
}

// T3: the permanent the source is attached to, respecting CR 400.7 object identity
// when the host left and returned (`unattachedFromCardId.exits`).
function attachedHostEntry(ctx) {
  const cardId = attachedHostId(ctx)
  const entry = battlefieldEntry(ctx, cardId)
  if (!entry) return null
  const { stackObject } = ctx
  const live = liveSourceEntry(ctx)?.card
  if (live?.attachedToCardId === cardId) return entry
  const source = live ?? (ctx.seats ?? []).flatMap((seat) => seat.graveyardCards ?? []).find((card) => card.id === stackObject?.sourceCardId)
  const unattached = source?.unattachedFromCardId ?? leftCardOf(ctx, stackObject?.sourceCardId)?.unattachedFromCardId
  if (unattached?.cardId === cardId && Number.isSafeInteger(unattached.exits)
    && unattached.exits !== (entry.card.battlefieldExits ?? 0)) return null
  return entry
}

// Resolve an object set to battlefield entries ({ card, seat }), in seat order
// for filters and in binding order for bindings.
export function resolveObjects(ctx, ref) {
  if (ref.all) return collectBattlefield(ctx, ref.all)
  if (ref.binding !== undefined) {
    const bound = ctx.bindings[ref.binding]
    return (Array.isArray(bound) ? bound : [bound])
      // A chooseOption over cards binds the card id as { value }.
      .map((entry) => {
        const found = battlefieldEntry(ctx, entry?.cardId ?? entry?.value)
        // RV42: an entry bound with its exit count names one object: not a card that left and came back (400.7).
        return found && Number.isSafeInteger(entry?.exits) && entry.exits !== (found.card.battlefieldExits ?? 0) ? null : found
      })
      .filter((entry) => entry && (!ref.where || matchesObject(ctx, entry.card, entry.seat, ref.where)))
  }
  if (ref.grantingEquipment) {
    const equipment = grantingEquipmentCard(ctx, ref.grantingEquipment)
    const entry = equipment ? battlefieldEntry(ctx, equipment.id) : null
    return entry ? [entry] : []
  }
  if (ref.convokedThisSpell === true) {
    return (ctx.stackObject?.convokeTappedSnapshots ?? [])
      .map((snap) => {
        const found = battlefieldEntry(ctx, snap?.id)
        return found && (found.card.battlefieldExits ?? 0) === (snap.exits ?? 0) ? found : null
      })
      .filter((entry) => entry && (!ref.where || matchesObject(ctx, entry.card, entry.seat, ref.where)))
  }
  if (ref.tappedForCost === true) {
    return (ctx.stackObject?.paidCosts ?? [])
      .filter((entry) => entry?.kind === 'tapUntapped')
      .flatMap((entry) => entry.cards ?? [])
      .map((paidCard) => battlefieldEntry(ctx, paidCard?.id))
      .filter((entry) => entry && (!ref.where || matchesObject(ctx, entry.card, entry.seat, ref.where)))
  }
  if (ref.cardIfAny) {
    const entry = battlefieldEntry(ctx, ref.cardIfAny.card)
    return entry && (!ref.where || matchesObject(ctx, entry.card, entry.seat, ref.where)) ? [entry] : []
  }
  // ZC24: a source that left the battlefield (a sacrificed Aura) is read with
  // its last known attachment: the stack object's snapshot of it, taken as the
  // ability was put on the stack, before its costs (608.2h).
  const entry = ref.card !== undefined ? (battlefieldEntry(ctx, ref.card) ?? activePlaneEntry(ctx, ref.card))
    : ref.source ? (battlefieldEntry(ctx, liveSourceEntry(ctx)?.card.id) ?? activePlaneEntry(ctx, ctx.stackObject?.sourceCardId))
      : attachedHostEntry(ctx)
  if (!entry) return []
  // #407: Log Flume radiant targeting — "If a spell or ability you control targets one of them, it targets all of them."
  if (ref.card !== undefined && ctx.stackObject?.controllerSeatId === entry.seat.id) {
    const derived = deriveCardCharacteristics(entry.card, ctx.turnState?.continuousEffects ?? [], ctx.seats, ctx.turnState)
    if (Array.isArray(derived?.logGroups) && derived.logGroups.length > 0) {
      const expanded = []
      const seenIds = new Set()
      const pushIfValid = (item) => {
        if (!item || seenIds.has(item.card.id)) return
        if (ref.where && !matchesObject(ctx, item.card, item.seat, ref.where)) return
        seenIds.add(item.card.id)
        expanded.push(item)
      }
      pushIfValid(entry)
      for (const group of derived.logGroups) {
        for (const memberId of group.memberCardIds ?? []) {
          const memberEntry = battlefieldEntry(ctx, memberId)
          if (memberEntry && memberEntry.seat.id === entry.seat.id) pushIfValid(memberEntry)
        }
      }
      return expanded
    }
  }
  return ref.where && !matchesObject(ctx, entry.card, entry.seat, ref.where) ? [] : [entry]
}

function grantingEquipmentCard(ctx, { name, attachedFirst = false }) {
  if (!attachedFirst && typeof ctx.stackObject.grantedByEquipmentCardId === 'string') {
    const found = findBattlefieldCard(ctx.seats, ctx.stackObject.grantedByEquipmentCardId)?.card ?? null
    if (!found) return null
    if (Number.isSafeInteger(ctx.stackObject.grantedByEquipmentExits)
      && (found.battlefieldExits ?? 0) !== ctx.stackObject.grantedByEquipmentExits) {
      return null
    }
    return found
  }
  const host = findBattlefieldCard(ctx.seats, ctx.stackObject.sourceCardId)
  return host?.seat.battlefieldCards.find((item) => item.name === name && item.attachedToCardId === host.card.id) ?? null
}

function seatHasAnyCards(seat) {
  return (seat.battlefieldCards?.length ?? 0) > 0
    || (seat.handCards?.length ?? 0) > 0
    || (seat.graveyardCards?.length ?? 0) > 0
    || (seat.exileCards?.length ?? 0) > 0
    || (seat.mainDeck?.length ?? 0) > 0
    || Boolean(seat.commanderCard || seat.partnerCommanderCard)
}

function liveSeats(ctx) {
  const seats = ctx?.seats ?? []
  const anyClaimed = seats.some((seat) => Boolean(seat?.resumeToken))
  return seats.filter((seat) =>
    seat && !seat.isEliminated && (!anyClaimed || Boolean(seat.resumeToken) || seatHasAnyCards(seat)))
}

export function seatedLiveSeats(ctx) {
  const seats = ctx?.seats ?? []
  const anyClaimed = seats.some((seat) => Boolean(seat?.resumeToken))
  return seats.filter((seat) => seat && !seat.isEliminated && (!anyClaimed || Boolean(seat.resumeToken)))
}

function sourceOwnerSeatId(ctx) {
  const sourceId = ctx.stackObject.sourceCardId
  // RV43: a source that left is looked up where it went (a dies trigger is its last controller's, not its owner's).
  const source = findBattlefieldCard(ctx.seats, sourceId)?.card ?? ctx.stackObject.cardSnapshot
    ?? ctx.seats.flatMap((seat) => [...(seat.graveyardCards ?? []), ...(seat.exileCards ?? [])]).find((card) => card.id === sourceId)
  // B23: a snapshot without its owner: the card where it went names it.
  const ownerSeatId = source?.ownerSeatId ?? ctx.seats.flatMap((seat) => [...(seat.graveyardCards ?? []), ...(seat.exileCards ?? []),
    ...(seat.handCards ?? []), ...(seat.mainDeck ?? [])]).find((card) => card.id === sourceId)?.ownerSeatId
  return liveSeats(ctx).some((seat) => seat.id === ownerSeatId) ? ownerSeatId : ctx.stackObject.controllerSeatId
}

// B16: the card a permanent became after it left the battlefield (graveyard, exile, hand or library), by its id.
function leftCardOf(ctx, cardId) {
  if (typeof cardId !== 'string') return null
  for (const seat of ctx.seats ?? []) {
    for (const zone of ['graveyardCards', 'exileCards', 'handCards', 'mainDeck']) {
      const card = (seat[zone] ?? []).find((entry) => entry.id === cardId)
      if (card) return card
    }
  }
  return null
}

export function resolvePlayers(ctx, ref) {
  const controllerSeatId = ctx.stackObject.controllerSeatId
  if (ref === 'sourceOwner') return liveSeats(ctx).filter((seat) => seat.id === sourceOwnerSeatId(ctx))
  if (ref === 'enchantedPlayer') return liveSeats(ctx).filter((seat) => seat.id === enchantedPlayerSeatId(ctx))
  if (ref === 'attachedController') {
    const seatId = attachedControllerSeatId(ctx)
    return liveSeats(ctx).filter((seat) => seat.id === seatId)
  }
  if (ref === 'cardController') {
    return liveSeats(ctx).filter((seat) => seat.id === ctx.filterCardSeatId)
  }
  const normalized = typeof ref === 'string' ? { set: ref } : ref
  if (normalized.seat !== undefined) {
    return liveSeats(ctx).filter((seat) => seat.id === normalized.seat)
  }
  if (normalized.chosenPlayer === true) {
    const source = sourceCardOrLast(ctx)
    const chosenId = Number.isSafeInteger(source?.chosenOpponentSeatId)
      ? source.chosenOpponentSeatId
      : (ctx.turnState?.stack ?? []).find((item) =>
        item.kind === 'triggeredAbility'
        && item.sourceCardId === ctx.stackObject?.sourceCardId
        && item.id !== ctx.stackObject?.id
        && Number.isSafeInteger(item.targets?.[0]?.seatId))?.targets?.[0]?.seatId
    return liveSeats(ctx).filter((seat) => seat.id === chosenId)
  }
  if (normalized.opponentsOf !== undefined) {
    const bound = ctx.bindings[normalized.opponentsOf]
    const seatIds = new Set((Array.isArray(bound) ? bound : [bound])
      .map((entry) => (typeof entry === 'number' ? entry : entry?.seatId))
      .filter((id) => Number.isSafeInteger(id)))
    return seatIds.size > 0 ? liveSeats(ctx).filter((seat) => !seatIds.has(seat.id)) : []
  }
  if (normalized.binding !== undefined) {
    const bound = ctx.bindings[normalized.binding]
    const seatIds = Array.isArray(bound) ? bound : [bound]
    return liveSeats(ctx).filter((seat) =>
      seatIds.some((entry) => entry?.seatId === seat.id))
  }
  if (normalized.lastDamageSourceController !== undefined) {
    const last = lastDamageEventToPlayerThisTurn(ctx.turnState, controllerSeatId, normalized.lastDamageSourceController)
    return Number.isSafeInteger(last?.sourceControllerSeatId)
      ? liveSeats(ctx).filter((seat) => seat.id === last.sourceControllerSeatId) : []
  }
  if (normalized.controllerOfBound !== undefined) {
    const bound = ctx.bindings[normalized.controllerOfBound]
    const entry = Array.isArray(bound) ? bound[0] : bound
    const target = battlefieldEntry(ctx, entry?.cardId)
    const liveMatch = target && (!Number.isSafeInteger(entry?.exits) || (target.card.battlefieldExits ?? 0) === entry.exits)
      ? target : null
    const lkiEntry = (ctx.turnState?.lastKnownInformation ?? []).findLast((item) => item.cardId === entry?.cardId)
    const seatId = liveMatch ? liveMatch.seat.id
      : Number.isSafeInteger(lkiEntry?.controllerSeatId) ? lkiEntry.controllerSeatId
      : Number.isSafeInteger(entry?.seatId) ? entry.seatId : undefined
    return Number.isSafeInteger(seatId) ? liveSeats(ctx).filter((seat) => seat.id === seatId) : []
  }
  if (normalized.controllerOf !== undefined) {
    const target = findBattlefieldCard(ctx.seats, normalized.controllerOf.card)
    return target ? liveSeats(ctx).filter((seat) => seat.id === target.seat.id) : []
  }
  if (normalized.ownerOfStackObject !== undefined) {
    const target = ctx.turnState?.stack?.find((item) => item.id === normalized.ownerOfStackObject && item.kind === 'spell')
    return target ? liveSeats(ctx).filter((seat) => seat.id === (target.ownerSeatId ?? target.controllerSeatId)) : []
  }
  if (normalized.controllerOfStackObject !== undefined) {
    const target = ctx.turnState?.stack?.find((item) => item.id === normalized.controllerOfStackObject)
    return target ? liveSeats(ctx).filter((seat) => seat.id === target.controllerSeatId) : []
  }
  if (normalized.playerOrController !== undefined) {
    const { card, seat } = normalized.playerOrController
    if (card !== undefined) {
      const target = findBattlefieldCard(ctx.seats, card)
      return target ? liveSeats(ctx).filter((entry) => entry.id === target.seat.id) : []
    }
    return liveSeats(ctx).filter((entry) => entry.id === seat)
  }
  if (normalized.ownerOfBound !== undefined) {
    const bound = ctx.bindings[normalized.ownerOfBound]
    const entry = Array.isArray(bound) ? bound[0] : bound
    const cardId = entry?.cardId
    const target = cardId ? findBattlefieldCard(ctx.seats, cardId) : null
    // RV37S: a bound card in a graveyard, exile, hand or library has an owner too (matching ownerOf).
    const offBattlefield = target || !cardId ? null : ctx.seats.flatMap((seat) => ['graveyardCards', 'exileCards', 'handCards', 'mainDeck']
      .flatMap((zone) => (seat[zone] ?? []).filter((card) => card.id === cardId).map((card) => ({ card, seat }))))[0]
    const found = target ?? offBattlefield
    const ownerSeatId = found
      ? (Number.isSafeInteger(found.card.ownerSeatId) ? found.card.ownerSeatId : found.seat.id)
      : (Number.isSafeInteger(entry?.seatId) ? entry.seatId : null)
    return liveSeats(ctx).filter((seat) => seat.id === ownerSeatId)
  }
  if (normalized.ownerOf !== undefined) {
    const target = findBattlefieldCard(ctx.seats, normalized.ownerOf.card)
    // O10A: a card in a graveyard, in exile, in a hand or in a library has an owner too ("Exile target card from a graveyard. Its owner creates ...").
    const offBattlefield = target ? null : ctx.seats.flatMap((seat) => ['graveyardCards', 'exileCards', 'handCards', 'mainDeck']
      .flatMap((zone) => (seat[zone] ?? []).filter((card) => card.id === normalized.ownerOf.card).map((card) => ({ card, seat }))))[0]
    const found = target ?? offBattlefield
    const ownerSeatId = found ? (Number.isSafeInteger(found.card.ownerSeatId) ? found.card.ownerSeatId : found.seat.id) : null
    return liveSeats(ctx).filter((seat) => seat.id === ownerSeatId)
  }
  const matching = liveSeats(ctx).filter((seat) => {
    if (normalized.set === 'you' && seat.id !== controllerSeatId) return false
    if (normalized.set === 'opponents' && seat.id === controllerSeatId) return false
    if (normalized.seatedOnly === true && !seat.resumeToken) return false
    return matchesPlayer(ctx, seat, normalized.where)
  })
  if (normalized.startingWith !== undefined) {
    // Rotate every live seat in turn order, then keep the matching ones (you
    // may not be among them).
    const seats = liveSeats(ctx).sort((first, second) => first.id - second.id)
    if (ctx.turnState?.turnOrderReversed === true) seats.reverse()
    const you = Math.max(0, seats.findIndex((seat) => seat.id === controllerSeatId))
    const start = normalized.startingWith === 'nextPlayer' ? (you + 1) % Math.max(1, seats.length) : you
    return [...seats.slice(start), ...seats.slice(0, start)].filter((seat) => matching.includes(seat))
  }
  if (normalized.turnOrder !== true) return matching
  // RV45S (101.4): from the active player on, also when that player isn't one of them ("each opponent" on your turn: the next one first).
  const ordered = [...ctx.seats].sort((first, second) => first.id - second.id)
  if (ctx.turnState?.turnOrderReversed === true) ordered.reverse()
  const startIndex = Math.max(0, ordered.findIndex((seat) => seat.id === ctx.turnState?.activeSeatId))
  return [...ordered.slice(startIndex), ...ordered.slice(0, startIndex)].filter((seat) => matching.includes(seat))
}

// RV46 (101.4): a loop over a set of players goes in turn order from the active player on, unless the set names its own start.
export function setInTurnOrder(players) {
  if (players === 'all' || players === 'opponents') return { set: players, turnOrder: true }
  return players?.set !== undefined && players.startingWith === undefined ? { ...players, turnOrder: true } : players
}

export function resolvePlayer(ctx, ref) {
  if (ref === 'subject') return ctx.subject ?? null
  if (ref === 'playerToRight') {
    const anyClaimed = ctx.seats.some((seat) => Boolean(seat?.resumeToken))
    const seated = ctx.seats
      .filter((seat) => !seat.isEliminated && (!anyClaimed || Boolean(seat.resumeToken)))
      .sort((first, second) => first.id - second.id)
    if (seated.length < 2) return null
    const index = seated.findIndex((seat) => seat.id === ctx.stackObject.controllerSeatId)
    if (index === -1) return null
    return seated[(index - 1 + seated.length) % seated.length] ?? null
  }
  if (ref === 'you') return resolvePlayers(ctx, 'you')[0] ?? null
  return resolvePlayers(ctx, ref)[0] ?? null
}

export function resolveSource(ctx, ref) {
  const { seats, stackObject } = ctx
  const sourceCardId = ref.card ?? stackObject.sourceCardId
  const entry = findBattlefieldCard(seats, sourceCardId)
  // The ability's own source as the object it was (400.7).
  const replaced = Boolean(entry) && ref.card === undefined && !sourceMatchesSnapshot(ctx, entry)
  const onBattlefield = replaced ? undefined : (entry?.card ?? activePlaneEntry(ctx, sourceCardId)?.card)
  if (ref.lookup === 'battlefield') return onBattlefield ?? null
  if (ref.lookup === 'battlefieldOrSnapshot') {
    const lastKnown = !onBattlefield && typeof sourceCardId === 'string'
      ? lastKnownEntry(ctx, sourceCardId)?.card
      : null
    return onBattlefield ?? lastKnown ?? stackObject.cardSnapshot ?? null
  }
  return onBattlefield
    ?? (replaced ? lastKnownEntry(ctx, sourceCardId)?.card : undefined)
    ?? seats.flatMap((seat) => seat.graveyardCards ?? []).find((card) => card.id === sourceCardId)
    ?? seats.flatMap((seat) => seat.exileCards ?? []).find((card) => card.id === sourceCardId)
    ?? stackObject.cardSnapshot
    ?? null
}
