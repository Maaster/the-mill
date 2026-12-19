import { grantSurvivesLoss, grantsLeftAfterLoss, leftWithoutOwnAbilities, worksFromNewZone } from './object-characteristics.mjs'

// --- Merged from damage-look-back.mjs ---
// RV47 (603.2, 603.10, 704.3): damage and the state-based actions that follow it are looked at in one batch of events, so a permanent
// may have left the battlefield when the triggers of the damage are collected. It was there when the damage was dealt: its own
// "whenever this deals damage" abilities, also granted ones, and those of what was attached to it still trigger.
export const LEAVE_EVENT_TYPES = new Set(['creature-died', 'permanent-destroyed', 'permanent-sacrificed', 'creature-exiled',
  'permanent-exiled', 'permanent-left-battlefield', 'permanent-returned', 'creature-returned',
  'permanent-put-on-library', 'aura-put-into-graveyard'])

// Whether the event is a permanent leaving the battlefield.
export const isLeaveEvent = (event) => LEAVE_EVENT_TYPES.has(event?.type)
  && (event.type === 'creature-died' || event.leftBattlefield === true || typeof event.destination === 'string')

// Whether the trigger is about damage being dealt (schema form or compiled form).
export const isDamageTrigger = (trigger) => (trigger?.eventType ?? trigger?.event?.type) === 'damage-dealt'

// Whether the permanent `cardId` left in this batch after damage was dealt in it.
export function leftAfterDamage(events, cardId) {
  const left = (events ?? []).findIndex((event) => event?.cardId === cardId && isLeaveEvent(event))
  return left > 0 && events.slice(0, left).some((event) => event?.type === 'damage-dealt')
}

// The creature `attachmentId` (an Aura, an Equipment) was attached to as it left in this batch after the damage (`damageEvent`, or any
// damage of the batch): { cardId, seatId } with its last controller, or null.
export function hostLeftAfterDamage(events, attachmentId, damageEvent = undefined) {
  if (typeof attachmentId !== 'string') return null
  const left = (events ?? []).findIndex((event) => isLeaveEvent(event)
    && [...(event.attachedAuraCardIds ?? []), ...(event.attachedEquipmentCardIds ?? [])].includes(attachmentId))
  if (left <= 0) return null
  const dealt = damageEvent ? events.slice(0, left).includes(damageEvent)
    : events.slice(0, left).some((event) => event?.type === 'damage-dealt')
  return dealt ? { cardId: events[left].cardId, seatId: events[left].seatId } : null
}

// --- Merged from death-events.mjs ---
// "Dies" means "is put into a graveyard from the battlefield" (700.4). A creature's death is the event `creature-died`; a permanent
// that is no creature then (an enchantment copy of one, a Vehicle nobody crewed) leaves with another event, and its own "when this
// dies" ability triggers on that. "Whenever a creature dies" doesn't.

const OTHER_DEATHS = new Set(['permanent-destroyed', 'permanent-sacrificed', 'permanent-left-battlefield', 'aura-put-into-graveyard'])

// A token is put into the graveyard too before it ceases to exist (111.7); its event says only that it ceased.
export function isDeathEvent(event) {
  if (event.type === 'creature-died') return true
  if (!OTHER_DEATHS.has(event.type) || event.leftBattlefield !== true) return false
  return event.destination === 'graveyard' || event.isToken === true && event.destination === 'ceases to exist'
    && (event.type !== 'permanent-left-battlefield' || ['legend-rule', 'zero-loyalty'].includes(event.reason))
}

// RV47: the "whenever ... deals damage" abilities a permanent that died had from its copy effect (what an effect granted it isn't copied).
export function copiedDamageTriggers(event) {
  const triggers = isDeathEvent(event) ? (event.cardSnapshot?.copiedTriggeredAbilities ?? []).filter((trigger) => trigger.granted !== true
    && (trigger.eventType ?? trigger.event?.type) === 'damage-dealt') : []
  return triggers.length ? { copiedTriggeredAbilities: triggers } : {}
}

// Whether the event is the noncreature death an ability's own "when this dies" watches for. An ability that names its ways into the
// graveyard (`destination`, `leftBattlefield`) lists those events itself.
export function isOwnNoncreatureDeath(definition, event) {
  return event.type !== 'creature-died' && isDeathEvent(event) && definition.event?.type === 'creature-died'
    && event.cardId === definition.sourceCardId && ['sourceCard', event.cardId].includes(definition.event.cardId)
    && definition.event.destination === undefined && definition.event.leftBattlefield === undefined
}

// --- Merged from event-objects.mjs ---
// RV45S (603.2, 603.6a, 704.3): the permanent an event names, when it has already left the battlefield as its triggers are looked for:
// a creature that entered and died at once to state-based actions, an artifact tapped and sacrificed for one cost. It is matched as it
// last existed (608.2h). The same card that has since come back or been somewhere else is another object (400.7).

const EVENTS = new Set(['permanent-entered', 'permanent-became-tapped', 'activated-ability-activated'])
const ZONES = ['battlefieldCards', 'graveyardCards', 'exileCards', 'handCards', 'mainDeck']
const exitsOf = (card) => Number.isSafeInteger(card?.battlefieldExits) ? card.battlefieldExits : 0

function presentCard(seats, cardId) {
  for (const seat of seats) {
    for (const zone of ZONES) {
      const card = (seat[zone] ?? []).find((entry) => entry.id === cardId)
      if (card) return card
    }
    for (const slot of ['commanderCard', 'partnerCommanderCard']) if (seat[slot]?.id === cardId) return seat[slot]
  }
  return null
}

// { card, seat, characteristics } of the event's permanent as it left, or null. A token that ceased to exist is in no zone.
export function eventObjectAsItLeft(seats, turnState, event) {
  if (!EVENTS.has(event?.type) || typeof event.cardId !== 'string') return null
  const known = (turnState?.lastKnownInformation ?? []).findLast((entry) => entry?.cardId === event.cardId && entry.card)
  if (!known) return null
  const present = presentCard(seats, event.cardId)
  if (present && exitsOf(present) !== exitsOf(known.card) + 1) return null
  const seat = seats.find((item) => item.id === (known.controllerSeatId ?? event.seatId))
  return seat ? { card: known.card, seat, characteristics: known.characteristics } : null
}

// The name a prompt calls a trigger by: its source's, also when the source is in a graveyard or exile and the trigger has no snapshot of it.
export function triggerSourceName(seats, stackObject) {
  const source = stackObject.cardSnapshot ?? (typeof stackObject.sourceCardId === 'string' ? presentCard(seats, stackObject.sourceCardId) : null)
  const name = source && !source.isFaceDown && !source.faceDown ? source.name : undefined
  return String(name ?? stackObject.label ?? 'This ability').slice(0, 120)
}

// Whether `attachment` was attached to `card` as that permanent left (rules-state clearCardAttachments notes the host).
export const wasAttachedToLeft = (attachment, card) => attachment?.unattachedFromCardId?.cardId === card.id
  && attachment.unattachedFromCardId.exits === exitsOf(card)

// --- Merged from granted-triggers.mjs ---
// B21 (GT4): triggered abilities a permanent had only because something granted them — a static
// ("this creature has 'When this creature dies, ...'", "creatures you control have '...'") or a
// resolved effect ("it gains 'When this token dies, ...'") — still trigger on the permanent leaving
// the battlefield. A leaves-the-battlefield ability "looks back in time" (CR 603.10a): it triggers
// as the permanent last existed on the battlefield, so the granted abilities are read from its last
// known information (recorded as it left), with the ability-adding and -removing effects (layer 6)
// already applied there. Only the abilities whose event is that permanent's own departure are kept, and (RV47) its damage triggers
// when damage was dealt before it left in the same batch (Popular Entertainer: the commander that deals damage and dies of it).

// The leave events of this batch for the permanent `cardId`.
function leaveEventTypesOf(cardId, events) {
  return new Set((events ?? []).filter((event) => event?.cardId === cardId && isLeaveEvent(event))
    .map((event) => event.type))
}

function lastKnownEntry(turnState, cardId) {
  return (turnState?.lastKnownInformation ?? []).findLast((entry) => entry?.cardId === cardId) ?? null
}

// The granted leave triggers of a permanent that has left the battlefield in this batch of events
// (`normalize` is card-definition's normalizeTrigger).
// `hasOwnCopied`: the card carries its copied/granted abilities with it (a nontoken card in a
// graveyard), so only the static grants are read back.
export function lastKnownGrantedLeaveTriggers(card, events, turnState, { normalize, hasOwnCopied }) {
  if (typeof card?.id !== 'string') return []
  const leaveTypes = leaveEventTypesOf(card.id, events)
  if (leaveTypes.size === 0) return []
  const entry = lastKnownEntry(turnState, card.id)
  if (!entry) return []
  const typeOf = (trigger) => trigger?.eventType ?? trigger?.event?.type
  const damaged = leftAfterDamage(events, card.id)
  const leaves = (trigger) => LEAVE_EVENT_TYPES.has(typeOf(trigger)) && leaveTypes.has(typeOf(trigger)) || damaged && isDamageTrigger(trigger)
  const fromStatics = (entry.characteristics?.grantedAbilities ?? []).flatMap((grant) =>
    (grant?.triggeredAbilities ?? []).filter(leaves).map((trigger) => normalize(structuredClone(trigger))))
  // Granted by a resolved effect during this stay on the battlefield only (400.7): the last known
  // card was recorded before its exit was counted.
  const exits = Number.isSafeInteger(entry.card?.battlefieldExits) ? entry.card.battlefieldExits : 0
  const fromEffects = !hasOwnCopied && Array.isArray(entry.card?.copiedTriggeredAbilities)
    ? entry.card.copiedTriggeredAbilities.filter((trigger) => trigger?.granted === true && trigger.exitsAtGrant === exits
      && (trigger.untilTurnNumber === undefined || trigger.untilTurnNumber === turnState?.turnNumber) && leaves(trigger)
      && grantSurvivesLoss(trigger, entry.characteristics))
      .map(({ granted: _granted, untilTurnNumber: _until, exitsAtGrant: _exits, grantedAtTimestamp: _at, ...trigger }) => normalize(structuredClone(trigger)))
    : []
  return [...fromStatics, ...fromEffects]
}

// --- Merged from sacrifice-events.mjs ---
// RV46R (701.21a): the events of a sacrificed permanent leaving the battlefield. One sacrifice makes exactly one of them: a creature dies,
// another permanent is 'permanent-sacrificed', and one that a replacement effect puts into exile, a library or a hand instead of the
// graveyard (Rest in Peace) has the event of that move. The event's `reason` says that it was a sacrifice.
export const SACRIFICE_EVENT_TYPES = Object.freeze(['creature-died', 'permanent-sacrificed', 'creature-exiled', 'permanent-exiled', 'permanent-left-battlefield'])

export const isSacrificeEvent = (event) => event?.type === 'permanent-sacrificed'
  || event?.reason === 'sacrifice' && SACRIFICE_EVENT_TYPES.includes(event.type)

// The event patterns of "whenever <a permanent matching `where`> is sacrificed" (`self`: the ability's own source), for the trigger
// family and for definitions written by hand. This module imports nothing: card-rules.mjs and authored scripts load it before the families.
export function sacrificedEventPatterns(sacrificed) {
  return SACRIFICE_EVENT_TYPES.map((eventType) => ({ eventType, filterLeftBattlefield: true,
    ...(sacrificed.self ? { filterCardId: 'sourceCard', ...(['creature-died', 'permanent-sacrificed'].includes(eventType) ? { triggerFromGraveyard: true } : {}) }
      : { filterLeavingCard: structuredClone(sacrificed.where) }), filterReason: 'sacrifice' }))
}
