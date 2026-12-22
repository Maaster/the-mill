// Delayed triggered abilities ("at the beginning of the next end step, ...",
// "when that creature leaves the battlefield, ...").
//
// A `delayedTrigger` step stores an entry in `turnState.delayedTriggers`:
// { id, controllerSeatId, sourceCardId, sourceName, label, when, program,
//   bindings, createdTurnNumber }. `when` is an event pattern with concrete
// ids. When a matching event reaches trigger queuing, the entry is removed
// and its program goes on the stack as an `effectProgram` instruction,
// starting with the stored bindings.

import { delayedTriggerModes, reflexiveTriggerModes } from './modal-and-spell-targets.mjs'
import { withDiscardLookupTurnState } from './domains/zone-and-target-rules.mjs'
import { randomUUID } from 'node:crypto'
import { OBJECT_FILTER } from './filters.mjs'
import { deriveCardCharacteristics, findBattlefieldCard } from '../rules-characteristics.mjs'
import { cardWasDealtDamageBySpecThisTurn } from './damage-history.mjs'
import { bindingsOfObjects } from './object-characteristics.mjs'
import { dealtDamageEvents } from './dealt-damage-batches.mjs'
import { resolvePlayer } from './refs.mjs'
import { arrayOf, integer, json, lazy, literal, object, optional, string, union, isSlotReference } from './schema.mjs'

const MAX_DELAYED_TRIGGERS = 200

// Events that mean "left the battlefield".
export const LEFT_BATTLEFIELD_EVENTS = Object.freeze([
  'creature-died', 'creature-exiled', 'permanent-destroyed', 'permanent-sacrificed', 'permanent-exiled',
  'permanent-returned', 'creature-returned', 'permanent-left-battlefield', 'permanent-put-on-library',
  'land-returned-to-owner-hand',
])

const EVENT_TYPE = string({ maxLength: 60, pattern: /^[a-z][a-z-]{0,59}$/ })

// 'source', { binding }, or { cardId }: the card an event pattern is about.
const CARD_REF = {
  kind: 'cardRef',
  check(value, path) {
    if (value === 'source') return null
    if (value && typeof value === 'object' && typeof value.binding === 'string'
      && /^[A-Za-z][A-Za-z0-9_]{0,39}$/.test(value.binding) && Object.keys(value).length === 1) return null
    if (value && typeof value === 'object' && typeof value.cardId === 'string' && value.cardId.length > 0
      && value.cardId.length <= 64 && Object.keys(value).length === 1) return null
    // A card slot ({ cardId: { slot } }), filled before the program runs.
    if (value && typeof value === 'object' && isSlotReference(value.cardId) && Object.keys(value).length === 1) return null
    return `${path}: expected 'source', { binding }, or { cardId }`
  },
}

// Definition form, as written in a program.
export const EVENT_PATTERN = object({
  // Event types to match; 'leaves-battlefield' expands to LEFT_BATTLEFIELD_EVENTS.
  events: arrayOf(EVENT_TYPE, { min: 1, max: 20 }),
  // Only events about this card.
  card: optional(CARD_REF),
  // Only events for the controller (their turn's steps, or about them), or (DW1) for an opponent.
  // O20E: or `{ binding }`, the player a step bound ("that player's next draw step").
  seat: optional(union(literal('you', 'opponents'), object({ binding: string({ maxLength: 40, pattern: /^[A-Za-z][A-Za-z0-9_]{0,39}$/ }) }))),
  // RW2: only life-changed events that gained life.
  lifeGain: optional(literal(true)),
  // DW1: only events whose card matches (the permanent that entered, attacked, blocked or left; the
  // spell that was cast), read from the trigger's controller.
  where: optional(lazy(() => OBJECT_FILTER)),
  // DW1, damage events: combat damage only; dealt to a player, to you, to a permanent that matches or
  // to this card; dealt by a source that matches or by this card.
  combat: optional(literal(true)),
  toPlayer: optional(literal(true)),
  toSeat: optional(union(literal('you', 'opponents'), object({ binding: string({ maxLength: 40, pattern: /^[A-Za-z][A-Za-z0-9_]{0,39}$/ }) }))),
  toYouOrYourPlaneswalker: optional(literal(true)),
  to: optional(lazy(() => OBJECT_FILTER)),
  toCard: optional(CARD_REF),
  source: optional(lazy(() => OBJECT_FILTER)),
  sourceCard: optional(CARD_REF),
  // A10: "Whenever a creature dealt damage by that creature dies this turn" (Touch of Moonglove).
  dealtDamageByCard: optional(CARD_REF),
  // DW1: "whenever one or more ...": once for the events that happen together, or once for each player.
  batch: optional(literal(true, 'player')),
  // V5F: only on a turn after the one the trigger was created in ("at the beginning of that turn's end step", the extra turn that follows this one).
  laterTurn: optional(literal(true)),
  // Only during the extra turn a step scheduled and bound (`extraTurn` op `bind`): "at the beginning of that turn's end step".
  extraTurn: optional(object({ binding: string({ maxLength: 40, pattern: /^[A-Za-z][A-Za-z0-9_]{0,39}$/ }) })),
  // P6.3B: only during the extra combat phase scheduled and bound by `turnStructure` `bind`.
  extraCombat: optional(object({ binding: string({ maxLength: 40, pattern: /^[A-Za-z][A-Za-z0-9_]{0,39}$/ }) })),
  // P1: only during the first combat phase of the turn ("at the end of the first combat phase on your turn").
  firstCombat: optional(literal(true)),
  // P2D: only on the Nth spell that player casts this turn ("Whenever an opponent casts their first spell each turn").
  nthSpell: optional(integer({ min: 1, max: 20 })),
  // B20: an attack event whose defending player is the monarch as it happens ("whenever that creature attacks the monarch").
  defenderIsMonarch: optional(literal(true)),
  // RV47S: "When you cast a spell this way" — restrict spell-cast delayed triggers to the zone / permission that granted it.
  fromZone: optional(literal('exile', 'graveyard', 'hand', 'library', 'command')),
  viaSourcePermission: optional(literal(true)),
  // P6.2B: loyalty/activated ability delayed triggers (Jaya's Phoenix, Leori, Repeated Reverberation).
  isLoyaltyAbility: optional(literal(true)),
  isNonManaAbility: optional(literal(true)),
  sourceSubtypeFrom: optional(string({ maxLength: 40, pattern: /^[A-Za-z][A-Za-z0-9_]{0,39}$/ })),
  spellOrLoyalty: optional(literal(true)),
  // P6.2A: spell-cast delayed trigger matching spells that target one or more permanents (Dack Fayden emblem).
  targetsPermanent: optional(literal(true)),
  // P6.4C: Pit Automaton (exhaust non-mana) & Magus Lucea Kane (spell or ability with {X} in cost).
  exhaustNonMana: optional(literal(true)),
  hasXInCost: optional(literal(true)),
  p64aLostControlFromSeatId: optional(integer()),
  p64aShieldId: optional(string({ maxLength: 64 })),
  p64aSourceIsCreature: optional(literal(true)),
  p64dBlockerColor: optional(string({ maxLength: 20 })),
})
const DW1_FIELDS = ['where', 'combat', 'toPlayer', 'toYouOrYourPlaneswalker', 'to', 'source', 'batch', 'laterTurn', 'firstCombat', 'nthSpell',
  'defenderIsMonarch', 'fromZone', 'viaSourcePermission', 'isLoyaltyAbility', 'isNonManaAbility', 'spellOrLoyalty', 'targetsPermanent',
  'exhaustNonMana', 'hasXInCost']

// Stored form, with concrete ids.
const STORED_PATTERN = object({
  events: arrayOf(EVENT_TYPE, { min: 1, max: 20 }),
  cardId: optional(string({ maxLength: 64 })),
  // RV43: how often that card had left the battlefield (400.7).
  cardExits: optional(integer({ min: 0 })),
  seatId: optional(integer()),
  notSeatId: optional(integer()),
  lifeGain: optional(literal(true)),
  where: optional(lazy(() => OBJECT_FILTER)),
  combat: optional(literal(true)),
  toPlayer: optional(literal(true)),
  toSeat: optional(literal('you', 'opponents')),
  toSeatId: optional(integer()),
  toYouOrYourPlaneswalker: optional(literal(true)),
  to: optional(lazy(() => OBJECT_FILTER)),
  toCardId: optional(string({ maxLength: 64 })),
  source: optional(lazy(() => OBJECT_FILTER)),
  sourceCardId: optional(string({ maxLength: 64 })),
  sourceBattlefieldExits: optional(integer({ min: 0 })),
  sourceGraveyardExits: optional(integer({ min: 0 })),
  sourceExits: optional(integer({ min: 0 })),
  dealtDamageByCardId: optional(string({ maxLength: 64 })),
  dealtDamageByCardExits: optional(integer({ min: 0 })),
  batch: optional(literal(true, 'player')),
  laterTurn: optional(literal(true)),
  extraTurnId: optional(string({ maxLength: 64 })),
  extraCombatId: optional(string({ maxLength: 64 })),
  firstCombat: optional(literal(true)),
  nthSpell: optional(integer({ min: 1, max: 20 })),
  defenderIsMonarch: optional(literal(true)),
  fromZone: optional(literal('exile', 'graveyard', 'hand', 'library', 'command')),
  viaSourcePermission: optional(literal(true)),
  isLoyaltyAbility: optional(literal(true)),
  isNonManaAbility: optional(literal(true)),
  sourceSubtype: optional(string({ maxLength: 40 })),
  spellOrLoyalty: optional(literal(true)),
  targetsPermanent: optional(literal(true)),
  exhaustNonMana: optional(literal(true)),
  hasXInCost: optional(literal(true)),
  p64aLostControlFromSeatId: optional(integer()),
  p64aShieldId: optional(string({ maxLength: 64 })),
  p64aSourceIsCreature: optional(literal(true)),
  p64dBlockerColor: optional(string({ maxLength: 20 })),
})

const STORED_TRIGGER = object({
  id: string({ maxLength: 64 }),
  controllerSeatId: integer(),
  sourceCardId: optional(string({ maxLength: 64 })),
  sourceBattlefieldExits: optional(integer({ min: 0 })),
  sourceGraveyardExits: optional(integer({ min: 0 })),
  dealtDamageByCardId: optional(string({ maxLength: 64 })),
  sourceName: string({ maxLength: 120 }),
  sourceQualities: optional(json({ maxLength: 1000 })),
  label: string({ maxLength: 200 }),
  when: STORED_PATTERN,
  program: json({ maxLength: 20000 }),
  bindings: json({ maxLength: 20000 }),
  createdTurnNumber: integer({ min: 0 }),
  createdCombatPhaseNumber: optional(integer({ min: 0 })),
  seenNextTurnNumber: optional(integer({ min: 0 })),
  targetKind: optional(string({ maxLength: 40 })),
  targets: optional(json({ maxLength: 2000 })),
  modes: optional(json({ maxLength: 20000 })),
  repeat: optional(literal('thisTurn', 'always')),
  while: optional(json({ maxLength: 4000 })),
  expires: optional(literal('endOfTurn', 'yourNextTurn', 'endOfYourNextTurn', 'endOfCombat')),
  eventBindings: optional(json({ maxLength: 400 })),
  tokens: optional(json({ maxLength: 20000 })),
})

function expandEvents(events) {
  return [...new Set(events.flatMap((type) => type === 'leaves-battlefield' ? LEFT_BATTLEFIELD_EVENTS : [type]))]
}

// "At end of combat" (603.7): one event at the start of the end of combat
// step. A delayed trigger keyed to a card (`when.card`) waits for it whether or
// not that card is still in combat; the card is then the trigger's event card
// (its `eventBindings`), and the program acts on it if it is still there.
export const END_OF_COMBAT_STEP_EVENT = 'end-of-combat-step'
// Step events a card-keyed delayed trigger matches without naming the card.
const STEP_EVENTS = new Set([END_OF_COMBAT_STEP_EVENT, 'declare-attackers-begins'])

// The event a reflexive trigger waits for (603.12).
export const REFLEXIVE_TRIGGER_EVENT = 'reflexive-trigger'

// "When you do, ..." (603.12): a reflexive triggered ability triggers on an
// event that happened during the resolution of the ability that created it,
// and is put on the stack the next time a player would receive priority, its
// targets chosen then (603.3d). It is stored as a one-shot delayed trigger
// keyed to a fresh id, and the event naming that id is emitted now, so the
// next trigger check puts it on the stack. `step` is a validated
// `reflexiveTrigger` step.
export function createReflexiveTrigger(ctx, step) {
  const id = randomUUID()
  createDelayedTrigger(ctx, { ...step, when: { events: [REFLEXIVE_TRIGGER_EVENT], card: { cardId: id } } })
  if (Array.isArray(ctx.events)) ctx.events.push({ type: REFLEXIVE_TRIGGER_EVENT, cardId: id })
}

// What its source is like: the ability is from that source, so protection from its color or type applies to its targets (702.16b).
// Read as the trigger is created: the source as it is on the battlefield, else as it last existed (608.2h).
function sourceQualities(ctx) {
  const snapshot = ctx.stackObject.cardSnapshot
  const live = findBattlefieldCard(ctx.seats, ctx.stackObject.sourceCardId)?.card
  const card = live && (!snapshot || (live.battlefieldExits ?? 0) === (snapshot.battlefieldExits ?? 0)) ? live : snapshot
  if (!card) return {}
  const { colors, typeLine } = deriveCardCharacteristics(card, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
  return { sourceQualities: { colors: [...(colors ?? [])], ...(typeof typeLine === 'string' ? { type_line: typeLine.slice(0, 200) } : {}),
    ...(Number.isFinite(card.cmc) ? { cmc: card.cmc } : {}) } }
}

// Store a delayed trigger. `step` is a validated `delayedTrigger` step.
export function createDelayedTrigger(ctx, step) {
  const referredCard = (ref) => (ref === 'source'
    ? ctx.stackObject.sourceCardId
    : typeof ref?.cardId === 'string' ? ref.cardId
    : ref ? (Array.isArray(ctx.bindings[ref.binding])
      ? ctx.bindings[ref.binding][0]
      : ctx.bindings[ref.binding])?.cardId : undefined)
  const cardRef = step.when.card
  const cardId = referredCard(cardRef)
  if (cardRef && typeof cardId !== 'string') return undefined
  const toCardId = referredCard(step.when.toCard)
  const damagingCardId = referredCard(step.when.sourceCard)
  const dealtDamageByCardId = referredCard(step.when.dealtDamageByCard)
  if (step.when.toCard && typeof toCardId !== 'string' || step.when.sourceCard && typeof damagingCardId !== 'string'
    || step.when.dealtDamageByCard && typeof dealtDamageByCardId !== 'string') return undefined
  const controllerSeatId = step.controller === undefined ? ctx.stackObject.controllerSeatId
    : resolvePlayer(ctx, step.controller)?.id
  if (!Number.isSafeInteger(controllerSeatId)) return undefined
  const list = ctx.turnState.delayedTriggers ??= []
  const sourceName = String(ctx.stackObject.cardSnapshot?.name ?? ctx.stackObject.label ?? 'Delayed trigger').slice(0, 120)
  list.push({
    id: randomUUID(),
    controllerSeatId,
    ...(typeof ctx.stackObject.sourceCardId === 'string' ? (() => {
      const sourceExits = ctx.stackObject.cardSnapshot?.id === ctx.stackObject.sourceCardId
        ? (ctx.stackObject.cardSnapshot.battlefieldExits ?? 0)
        : (findBattlefieldCard(ctx.seats, ctx.stackObject.sourceCardId)?.card.battlefieldExits ?? 0)
      return { sourceCardId: ctx.stackObject.sourceCardId, ...(sourceExits > 0 ? { sourceBattlefieldExits: sourceExits } : {}) }
    })() : {}),
    ...(() => {
      // RV43: the object in a graveyard the ability was about (rules-stack graveyardObjectField).
      const exits = ctx.stackObject.sourceGraveyardExits ?? ctx.seats.flatMap((seat) => seat.graveyardCards ?? [])
        .find((card) => card.id === ctx.stackObject.sourceCardId)?.battlefieldExits
      return Number.isSafeInteger(exits) ? { sourceGraveyardExits: exits } : {}
    })(),
    sourceName,
    // (An ability for the rest of the game is an emblem's, which has no color or type: 114.3.)
    ...((step.targetKind || Array.isArray(step.modes) || (Array.isArray(step.targets) && step.targets.length > 0)) && step.repeat !== 'always' ? sourceQualities(ctx) : {}),
    // '{source}' in the label is the source's name.
    label: step.label.replaceAll('{source}', sourceName).slice(0, 200),
    when: {
      events: expandEvents(step.when.events),
      ...(cardId ? { cardId } : {}),
      ...(cardId && findBattlefieldCard(ctx.seats, cardId) ? { cardExits: findBattlefieldCard(ctx.seats, cardId).card.battlefieldExits ?? 0 } : {}),
      ...(step.when.seat === 'you' ? { seatId: controllerSeatId } : {}),
      ...(step.when.seat === 'opponents' ? { notSeatId: controllerSeatId } : {}),
      ...(step.when.seat?.binding !== undefined ? (() => {
        const bound = ctx.bindings[step.when.seat.binding]
        const seatId = (Array.isArray(bound) ? bound[0] : bound)?.seatId
        return Number.isSafeInteger(seatId) ? { seatId } : { seatId: -1 }
      })() : {}),
      ...(step.when.extraTurn ? { extraTurnId: String([ctx.bindings[step.when.extraTurn.binding]].flat()[0]?.value ?? 'missing') } : {}),
      ...(step.when.extraCombat ? { extraCombatId: String([ctx.bindings[step.when.extraCombat.binding]].flat()[0]?.value ?? 'missing') } : {}),
      ...Object.fromEntries(DW1_FIELDS.filter((field) => step.when[field] !== undefined).map((field) => [field, structuredClone(step.when[field])])),
      ...(step.when.toSeat === 'you' || step.when.toSeat === 'opponents' ? { toSeat: step.when.toSeat } : {}),
      ...(step.when.toSeat?.binding !== undefined ? (() => {
        const bound = ctx.bindings[step.when.toSeat.binding]
        const seatId = (Array.isArray(bound) ? bound[0] : bound)?.seatId
        return Number.isSafeInteger(seatId) ? { toSeatId: seatId } : { toSeatId: -1 }
      })() : {}),
      ...(toCardId ? { toCardId } : {}),
      ...(damagingCardId ? { sourceCardId: damagingCardId } : {}),
      ...(damagingCardId && findBattlefieldCard(ctx.seats, damagingCardId)
        ? { sourceExits: findBattlefieldCard(ctx.seats, damagingCardId).card.battlefieldExits ?? 0 } : {}),
      ...(dealtDamageByCardId ? { dealtDamageByCardId } : {}),
      ...(dealtDamageByCardId && findBattlefieldCard(ctx.seats, dealtDamageByCardId)
        ? { dealtDamageByCardExits: findBattlefieldCard(ctx.seats, dealtDamageByCardId).card.battlefieldExits ?? 0 } : {}),
      ...(step.when.lifeGain ? { lifeGain: true } : {}),
      ...(step.when.sourceSubtypeFrom !== undefined ? (() => {
        const chosen = ctx.bindings?.[step.when.sourceSubtypeFrom]
        const subtype = (Array.isArray(chosen) ? chosen[0] : chosen)?.value
        return typeof subtype === 'string' && subtype.length > 0 ? { sourceSubtype: subtype } : { sourceSubtype: '__none__' }
      })() : {}),
      ...(Number.isSafeInteger(step.when.p64aLostControlFromSeatId) ? { p64aLostControlFromSeatId: step.when.p64aLostControlFromSeatId } : {}),
      ...(typeof step.when.p64aShieldId === 'string' ? { p64aShieldId: step.when.p64aShieldId } : {}),
      ...(step.when.p64aSourceIsCreature === true ? { p64aSourceIsCreature: true } : {}),
      ...(typeof step.when.p64dBlockerColor === 'string' ? { p64dBlockerColor: step.when.p64dBlockerColor } : {}),
    },
    program: withOwnSacrifices(structuredClone(step.program), new Set(Object.keys(ctx.bindings ?? {}))),
    bindings: bindingsOfObjects(ctx.seats, ctx.bindings),
    createdTurnNumber: Number.isSafeInteger(ctx.turnState.turnNumber) ? ctx.turnState.turnNumber : 0,
    ...(step.expires === 'endOfCombat' ? { createdCombatPhaseNumber: Number.isSafeInteger(ctx.turnState.combatPhaseNumber) ? ctx.turnState.combatPhaseNumber : 0 } : {}),
    ...(step.targetKind ? { targetKind: step.targetKind } : {}),
    ...(step.targetKind || (Array.isArray(step.targets) && step.targets.length > 0) ? { targets: structuredClone(step.targets ?? []) } : {}),
    // B25: a modal reflexive trigger's modes (engine/b25-targeting-modal.mjs).
    ...(Array.isArray(step.modes) ? { modes: reflexiveTriggerModes(step.modes, step.modeCount) } : {}),
    ...(step.repeat ? { repeat: step.repeat } : {}),
    ...(step.expires ? { expires: step.expires }
      : step.duration === 'untilEndOfCombat' ? { expires: 'endOfCombat' }
        : step.duration === 'untilEndOfTurn' ? { expires: 'endOfTurn' } : {}),
    ...(step.while ? { while: structuredClone(step.while) } : {}),
    ...(step.eventBindings ? { eventBindings: structuredClone(step.eventBindings) }
      : step.bindings && typeof step.bindings === 'object' ? { eventBindings: structuredClone(step.bindings) } : {}),
    ...(step.keepTokens && Array.isArray(ctx.stackObject.cardSnapshot?.tokens)
      ? { tokens: structuredClone(ctx.stackObject.cardSnapshot.tokens.slice(0, 8)) } : {}),
  })
  if (list.length > MAX_DELAYED_TRIGGERS) list.splice(0, list.length - MAX_DELAYED_TRIGGERS)
  return undefined
}

function matches(trigger, event, turnState) {
  if (!trigger.when.events.includes(event.type)) return false
  if (trigger.when.cardId !== undefined && !STEP_EVENTS.has(event.type) && event.cardId !== trigger.when.cardId) return false
  if (trigger.when.seatId !== undefined && event.seatId !== trigger.when.seatId) return false
  if (trigger.when.notSeatId !== undefined && (!Number.isSafeInteger(event.seatId) || event.seatId === trigger.when.notSeatId)) return false
  if (trigger.when.lifeGain === true && !(Number.isSafeInteger(event.delta) && event.delta > 0)) return false
  if (trigger.when.defenderIsMonarch === true && (!Number.isSafeInteger(event.defenderSeatId) || event.targetCardId !== undefined
    || event.defenderSeatId !== turnState?.monarchSeatId)) return false
  if (trigger.when.fromZone !== undefined && (event.castOriginZone ?? event.sourceZone) !== trigger.when.fromZone) return false
  if (trigger.when.viaSourcePermission === true
    && (!trigger.sourceCardId || event.castPermissionSourceCardId !== trigger.sourceCardId)) return false
  if (trigger.when.isLoyaltyAbility === true && event.isLoyaltyAbility !== true) return false
  if (trigger.when.isNonManaAbility === true && event.isManaAbility === true) return false
  if (trigger.when.exhaustNonMana === true && !(event.isExhaust === true && event.isManaAbility !== true)) return false
  if (trigger.when.hasXInCost === true) {
    const isXSpell = event.type === 'spell-cast'
      && /\{X\}/i.test(String(event.stackObjectSnapshot?.cardSnapshot?.mana_cost ?? event.manaCost ?? ''))
    const isXAbility = event.type === 'activated-ability-activated' && event.hasXInCost === true
    if (!isXSpell && !isXAbility) return false
  }
  if (trigger.when.targetsPermanent === true) {
    const targeted = [
      ...(typeof event.targetCardId === 'string' ? [event.targetCardId] : []),
      ...(Array.isArray(event.stackObjectSnapshot?.targets)
        ? event.stackObjectSnapshot.targets.map((t) => t?.cardId).filter((id) => typeof id === 'string') : []),
    ]
    if (targeted.length === 0) return false
  }
  if (trigger.when.spellOrLoyalty === true) {
    const isInstOrSorc = event.type === 'spell-cast'
      && /\b(?:Instant|Sorcery)\b/i.test(event.spellType ?? event.typeLine ?? event.stackObjectSnapshot?.cardSnapshot?.type_line ?? '')
    const isLoyalty = event.type === 'activated-ability-activated' && event.isLoyaltyAbility === true
    if (!isInstOrSorc && !isLoyalty) return false
  }
  if (trigger.when.nthSpell !== undefined) {
    const castCount = (turnState?.spellsCastThisTurn ?? []).filter((entry) => entry.seatId === event.seatId).length
    if (castCount !== trigger.when.nthSpell) return false
  }
  if (trigger.when.dealtDamageByCardId !== undefined) {
    const lkiTarget = (turnState?.lastKnownInformation ?? []).findLast((entry) => entry.cardId === event.cardId)
    const targetExits = lkiTarget?.card ? (lkiTarget.card.battlefieldExits ?? 0) : undefined
    if (!cardWasDealtDamageBySpecThisTurn(turnState, event.cardId, {
      sourceCardId: trigger.when.dealtDamageByCardId,
      ...(Number.isSafeInteger(trigger.when.dealtDamageByCardExits) ? { sourceExits: trigger.when.dealtDamageByCardExits } : {}),
      ...(Number.isSafeInteger(targetExits) ? { targetExits } : {}),
    })) return false
  }
  if (trigger.when.extraCombatId !== undefined && event.extraCombatId !== trigger.when.extraCombatId) return false
  if (Number.isSafeInteger(trigger.when.p64aLostControlFromSeatId)
    && !(event.previousSeatId === trigger.when.p64aLostControlFromSeatId && event.seatId !== trigger.when.p64aLostControlFromSeatId)) return false
  if (typeof trigger.when.p64aShieldId === 'string' && event.shieldId !== trigger.when.p64aShieldId) return false
  if (trigger.when.p64aSourceIsCreature === true && event.sourceIsCreature !== true) return false
  if (typeof trigger.when.p64dBlockerColor === 'string'
    && !(Array.isArray(event.blockerColors) && event.blockerColors.includes(trigger.when.p64dBlockerColor))) return false
  return true
}

// Remove the delayed triggers matched by `events` and return them as pending
// triggered abilities for trigger queuing. Each fires once, except a
// "this turn" trigger, which fires on each match until the turn ends.
// `resolveEventBindings(bindings, event)` fills a trigger's event bindings;
// `holds(trigger)` checks a trigger's `while` condition.
export function collectDelayedTriggers(turnState, events, orderIndex, resolveEventBindings = () => ({}),
  holds = () => true, matchesEvent = () => true) {
  const triggers = turnState.delayedTriggers
  if (!Array.isArray(triggers) || triggers.length === 0) return []
  const fired = []
  turnState.delayedTriggers = triggers.filter((trigger) => {
    // "Until your next turn": removed once a later turn of its controller has begun.
    // P6.3F: "Until the end of your next turn": note when the controller's next turn starts, expire after it ends.
    if (trigger.expires === 'endOfYourNextTurn'
      && trigger.seenNextTurnNumber === undefined
      && turnState.turnNumber > trigger.createdTurnNumber
      && turnState.activeSeatId === trigger.controllerSeatId) {
      trigger.seenNextTurnNumber = turnState.turnNumber
    }
    const expired = (trigger.repeat === 'thisTurn' || trigger.expires === 'endOfTurn')
      && trigger.createdTurnNumber !== turnState.turnNumber
      || trigger.expires === 'endOfCombat' && (trigger.createdTurnNumber !== turnState.turnNumber
        || trigger.createdCombatPhaseNumber !== (Number.isSafeInteger(turnState.combatPhaseNumber) ? turnState.combatPhaseNumber : 0)
        || !['beginningOfCombat', 'declareAttackers', 'declareBlockers', 'firstStrikeDamage', 'combatDamage', 'endOfCombat'].includes(turnState.step))
      || trigger.expires === 'yourNextTurn' && turnState.turnNumber > trigger.createdTurnNumber
        && turnState.activeSeatId === trigger.controllerSeatId
      || trigger.expires === 'endOfYourNextTurn' && Number.isSafeInteger(trigger.seenNextTurnNumber)
        && turnState.turnNumber > trigger.seenNextTurnNumber
    if (expired) return false
    if (trigger.when.laterTurn === true && !(turnState.turnNumber > trigger.createdTurnNumber)) return true
    // Bound to one extra turn: waits until that turn is the current one.
    if (trigger.when.extraTurnId !== undefined && turnState.currentExtraTurnId !== trigger.when.extraTurnId) return true
    if (trigger.when.firstCombat === true && turnState.combatPhaseNumber !== 1) return true
    const all = dealtDamageEvents(trigger.when, events.filter((item) => matches(trigger, item, turnState) && matchesEvent(trigger, item)))
    if (!all.length) return true
    // DW1: "one or more": once for them together, or for each damaged player.
    const matching = trigger.when.batch === true
      ? [{ ...all[0], batchCount: all.length, batchCardIds: all.map((e) => e.cardId).filter((id) => typeof id === 'string') }]
      : trigger.when.batch === 'player' ? all.filter((item, index) => all.findIndex((other) => other.targetSeatId === item.targetSeatId) === index) : all
    if (trigger.while && !holds(trigger)) return false
    const repeating = trigger.repeat === 'thisTurn' || trigger.repeat === 'always'
    // SU3: a repeating trigger triggers once for each matching event ("whenever
    // a creature dies this turn" and two creatures die at once: twice, 603.2c);
    // a one-shot trigger fires once.
    if (orderIndex.has(trigger.controllerSeatId)) {
      for (const event of repeating ? matching : matching.slice(0, 1)) fired.push({ trigger, event })
    }
    return repeating
  })
  return withDiscardLookupTurnState(turnState, () => fired.map(({ trigger, event }) => ({
    kind: 'triggeredAbility',
    controllerSeatId: trigger.controllerSeatId,
    sourceCardId: trigger.sourceCardId ?? null,
    ...(Number.isSafeInteger(trigger.sourceGraveyardExits) ? { sourceGraveyardExits: trigger.sourceGraveyardExits } : {}),
    cardSnapshot: { id: trigger.sourceCardId ?? trigger.id, name: trigger.sourceName,
      battlefieldExits: trigger.sourceBattlefieldExits ?? 0,
      ...(trigger.sourceQualities ? structuredClone(trigger.sourceQualities) : {}),
      ...(trigger.tokens ? { tokens: structuredClone(trigger.tokens) } : {}) },
    label: trigger.label,
    ...(Array.isArray(event.lostPermanents) ? { eventLostPermanents: event.lostPermanents } : {}),
    ...(trigger.targetKind ? { targetKind: trigger.targetKind } : {}),
    ...(Array.isArray(trigger.modes) ? { triggerModes: delayedTriggerModes(trigger) } : {}),
    instructions: [{ type: 'effectProgram', label: trigger.label, program: fillEventStackObject(trigger.program, event),
      ...(event.cardSnapshot ? { eventCardSnapshot: structuredClone(event.cardSnapshot) } : {}),
      ...(event.stackObjectSnapshot ? { sourceStackObjectSnapshot: structuredClone(event.stackObjectSnapshot) } : {}),
      ...(typeof event.stackObjectId === 'string' && !trigger.targetKind ? { stackObjectId: event.stackObjectId } : {}),
      bindings: { ...trigger.bindings,
        ...(trigger.eventBindings ? resolveEventBindings(trigger.eventBindings, STEP_EVENTS.has(event.type)
          && trigger.when.cardId !== undefined ? { ...event, cardId: trigger.when.cardId, stepCardExits: trigger.when.cardExits } : event) : {}) },
      ...(trigger.targetKind || (Array.isArray(trigger.targets) && trigger.targets.length > 0) ? {
        ...((trigger.targets ?? []).some((t) => (t?.maxTargets ?? 1) > 1)
          && JSON.stringify(trigger.program ?? '').includes('"targetCardIds"')
          ? { targetCardIds: 'targetCards' } : { targetCardId: 'targetCard' }),
        ...((trigger.targets ?? []).some((t) => (t?.maxTargets ?? 1) > 1 && t?.seatId)
          && JSON.stringify(trigger.program ?? '').includes('"targetSeatIds"')
          ? { targetSeatIds: 'targetSeats' } : {}),
        targets: trigger.targets,
      } : {}),
      // V4: two declared targets (TQ4 `pairedTargets`): the second slot is chosen after the first.
      ...(trigger.targetKind === 'pairedTargets' ? { secondTargetCardId: 'secondTargetCard' } : {}),
      ...(trigger.targetKind === 'stackObject' ? { targetStackObjectId: 'targetStackObject' } : {}),
      ...(['anyDamageTarget', 'player'].includes(trigger.targetKind) ? { targetSeatId: 'targetSeat' } : {}) }],
    apnapIndex: orderIndex.get(trigger.controllerSeatId),
  })))
}

// RV43 (701.21a): "sacrifice it at the beginning of the next end step" is for the ability's controller: an object somebody else
// controls by then stays. Objects chosen while the delayed ability resolves ("each opponent sacrifices ...") aren't meant.
function withOwnSacrifices(value, names) {
  if (Array.isArray(value)) return value.map((entry) => withOwnSacrifices(entry, names))
  if (!value || typeof value !== 'object') return value
  const next = Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, withOwnSacrifices(entry, names)]))
  if (next.op === 'sacrifice' && next.anyController !== true
    && (next.objects?.source === true || next.objects?.card !== undefined || names.has(next.objects?.binding))) next.ownOnly = true
  return next
}

// U2: the spell a spell-cast event reports fills the placeholder string 'eventStackObject' of the trigger's program
// ("whenever a player casts an instant or sorcery spell this turn, that player copies it": `copySpell`'s `stackObjectId`).
function fillEventStackObject(program, event) {
  if (!['spell-cast', 'activated-ability-activated'].includes(event.type) || typeof event.stackObjectId !== 'string') return program
  const fill = (value) => value === 'eventStackObject' ? event.stackObjectId
    : Array.isArray(value) ? value.map(fill)
      : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, fill(entry)])) : value
  return fill(program)
}

// Persistence: keep well-formed stored triggers with valid programs.
export function sanitizeDelayedTriggers(value, validateProgram) {
  if (!Array.isArray(value)) return []
  return value.filter((trigger) => STORED_TRIGGER.check(trigger, 'trigger') === null
    && validateProgram(trigger.program) === null
    && trigger.bindings && typeof trigger.bindings === 'object' && !Array.isArray(trigger.bindings))
    .slice(-MAX_DELAYED_TRIGGERS)
    .map((trigger) => structuredClone(trigger))
}
