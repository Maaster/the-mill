import { milledCardIdsOf } from './graveyard-entries.mjs'
import {
  deriveCardCharacteristics,
  evaluateSourceCondition,
  findBattlefieldCard,
  findEffectSource,
  hasKeyword,
  isCreature,
} from '../rules-characteristics.mjs'
import { enchantedPlayerSeatId } from '../engine/auras.mjs'
import { getCounterProperty } from './rules-counters.mjs'
import { matchesObject } from '../engine/filters.mjs'
import { eventObjectAsItLeft } from '../engine/trigger-events.mjs'
import { matchesExtendedDamageCondition, resolveExtendedDamageRedirect } from '../engine/damage-replacements.mjs'
import { commutesForDraw, matchesDrawCondition } from '../engine/draw-replacements.mjs'

// RE1: a damage replacement's source and recipient conditions, read from the
// replacement's controller ("a source you control", "an opponent or a
// permanent an opponent controls", "this creature").
// MY6: counter-placement replacements (122.6, 614.1): the kind of counter
// (`counterType`) and the permanent it would be put on, an object filter read
// from the replacement's controller (`counterRecipient`) or the replacement's
// own permanent (`counterRecipientIsSelf`).
function matchesCounterPlacement(effect, event, seats, turnState) {
  const { counterType, counterRecipient, counterRecipientIsSelf, counterRecipientPlayer, counterPutter, counterFromEffect } = effect.condition ?? {}
  if (counterFromEffect === true && (event.type !== 'counter-placement' || event.notByEffect === true)) return false
  if (counterType === undefined && counterRecipient === undefined && counterRecipientIsSelf === undefined
    && counterRecipientPlayer === undefined && counterPutter === undefined) return true
  if (event.type !== 'counter-placement') return false
  if (counterPutter === 'you' && event.putterSeatId !== effect.controllerSeatId) return false
  if (counterPutter === 'opponent' && event.putterSeatId === effect.controllerSeatId) return false
  if (counterType !== undefined && getCounterProperty(counterType) !== getCounterProperty(String(event.counterType ?? ''))) return false
  if (counterRecipientPlayer === 'permanentOrPlayer') return true
  if (counterRecipientPlayer === 'you') return event.isPlayer === true && event.targetSeatId === effect.controllerSeatId
  if (counterRecipientPlayer === 'any') return event.isPlayer === true
  if (event.isPlayer === true) return false
  if (counterRecipientIsSelf === true && event.targetCardId !== effect.sourceCardId) return false
  if (counterRecipient !== undefined) {
    const found = (typeof event.targetCardId === 'string' ? findBattlefieldCard(seats, event.targetCardId) : null)
      ?? (event.object?.card?.id === event.targetCardId ? event.object : null)
    if (!found || !matchesObject({ seats, turnState, bindings: {}, subject: null,
      stackObject: { controllerSeatId: effect.controllerSeatId, sourceCardId: effect.sourceCardId } },
    found.card, found.seat, counterRecipient)) return false
  }
  return true
}

// RM1: "would die" replacements: the creature that would die, the
// replacement's own permanent (`dyingIsSelf`) or an object filter read from the
// replacement's controller (`dying`: "a creature an opponent controls").
function matchesDyingCreature(effect, event, seats, turnState) {
  const { dying, dyingIsSelf } = effect.condition ?? {}
  if (dying === undefined && dyingIsSelf === undefined) return true
  if (event.type !== 'dies' || !event.object?.card) return false
  if (dyingIsSelf === true && event.targetCardId !== effect.sourceCardId) return false
  if (dying !== undefined && !matchesObject({ seats, turnState, bindings: {}, subject: null,
    stackObject: { controllerSeatId: effect.controllerSeatId, sourceCardId: effect.sourceCardId } },
  event.object.card, event.object.seat, dying)) return false
  return true
}

function matchesDamageParties(effect, event, seats, turnState) {
  const conditions = { sourceFilter: effect.damageSourceFilter, sourceIsSelf: effect.damageSourceIsEffectSource,
    recipient: effect.damageRecipient, recipientIsSelf: effect.damageRecipientIsEffectSource }
  if (Object.values(conditions).every((value) => value === undefined)) return true
  if (event.type !== 'damage') return false
  return matchesDamageConditions(seats, turnState,
    { controllerSeatId: effect.controllerSeatId, sourceCardId: effect.sourceCardId }, conditions, event)
}

// Damage source and recipient conditions (RE1, T2), read from `owner` (the
// replacement's or trigger's controller and source card): `sourceFilter` (an
// object filter on what deals the damage), `sourceIsSelf`, `recipient`
// ({ players: any | you | opponents, permanents: true | object filter }) and
// `recipientIsSelf`. A recipient that already left the battlefield (a
// planeswalker the damage destroyed) is matched where it went.
function damageSourceOwnerSeatId(seats, turnState, event) {
  const source = damageSourceObject(seats, turnState, event)
  return source ? (Number.isSafeInteger(source.card.ownerSeatId) ? source.card.ownerSeatId : source.seat?.id) : undefined
}

export function matchesDamageConditions(seats, turnState, owner, conditions, event, bindings = {}) {
  const ctx = { seats, turnState, bindings, subject: null,
    stackObject: { controllerSeatId: owner.controllerSeatId, sourceCardId: owner.sourceCardId } }
  if (conditions.noncombatOnly === true && event.combatDamage === true) return false
  if (conditions.sourceIsSpell === true && event.sourceIsSpell !== true) return false
  // TT3: "deals N or more (exactly N) damage": this damage event's amount.
  if (conditions.amount?.gte !== undefined && !(event.amount >= conditions.amount.gte)) return false
  if (conditions.amount?.eq !== undefined && event.amount !== conditions.amount.eq) return false
  // B10: "deals noncombat damage to a creature equal to that creature's toughness" (Taii Wakeen).
  if (conditions.amountEqualsTargetToughness === true) {
    const found = typeof event.targetCardId === 'string'
      ? findBattlefieldCard(seats, event.targetCardId) ?? cardInOtherZone(seats, event.targetCardId) : null
    const targetChars = found ? deriveCardCharacteristics(found.card, turnState.continuousEffects ?? [], seats, turnState) : null
    if (!found || !targetChars || !isCreature(found.card, targetChars)
      || !Number.isSafeInteger(targetChars.toughness) || event.amount !== targetChars.toughness) return false
  }
  // B10: "is dealt excess damage" (Aegar, the Freezing Flame).
  if (conditions.excessDamageOnly === true && !(Number.isSafeInteger(event.excessDamage) && event.excessDamage > 0)) return false
  // A13: "while you're the monarch": the player dealt the damage was the monarch as it was dealt (the crown may move before triggers are put on the stack).
  if (conditions.recipientWasMonarch === true && event.recipientWasMonarch !== true) return false
  if (conditions.sourceIsSelf === true && event.sourceCardId !== owner.sourceCardId) return false
  if (conditions.recipientIsSelf === true && event.targetCardId !== owner.sourceCardId) return false
  if (conditions.sourceFilter !== undefined) {
    const source = damageSourceObject(seats, turnState, event)
    // RV44 (603.10, 608.2h): a permanent that died in the same damage is judged as it last existed on the battlefield.
    const sourceCtx = source?.lastKnown?.characteristics
      ? { ...ctx, characteristicsOverride: { cardId: source.card.id, characteristics: source.lastKnown.characteristics } } : ctx
    if (!source || !matchesObject(sourceCtx, source.card, source.seat, conditions.sourceFilter)) return false
  }
  const recipient = conditions.recipient
  // RV44: the trigger's source that died in the same damage, as it last existed (603.10a).
  const sourceAsItWas = () => findBattlefieldCard(seats, owner.sourceCardId)?.card
    ?? (turnState.lastKnownInformation ?? []).findLast((entry) => entry.cardId === owner.sourceCardId)?.card
  if (recipient !== undefined) {
    if (Number.isSafeInteger(event.targetSeatId) && typeof event.targetCardId !== 'string') {
      const players = recipient.players
      if (players === undefined || players === 'you' && event.targetSeatId !== owner.controllerSeatId
        || players === 'opponents' && event.targetSeatId === owner.controllerSeatId
        // AP1: the player the source Aura enchants; A4D: the player chosen as the source entered.
        || players === 'enchantedPlayer' && event.targetSeatId !== enchantedPlayerSeatId(ctx)
        || players === 'chosenPlayer' && event.targetSeatId !== sourceAsItWas()?.chosenOpponentSeatId
        // A13: one of the players chosen as the source entered ("whenever damage is dealt to one of the chosen players").
        || players === 'chosenPlayers' && !(sourceAsItWas()?.chosenPlayerSeatIds ?? []).includes(event.targetSeatId)
        // A11: the damage source's owner ("whenever a creature deals combat damage to its owner"; The Beast, Deathless Prince).
        || players === 'sourceOwner' && event.targetSeatId !== damageSourceOwnerSeatId(seats, turnState, event)) return false
    } else {
      const found = typeof event.targetCardId === 'string'
        ? findBattlefieldCard(seats, event.targetCardId) ?? cardInOtherZone(seats, event.targetCardId) : null
      const permFilter = recipient.permanents !== true && recipient.permanents?.blocking === true && event.targetWasBlocking === true
        ? (() => { const { blocking: _b, ...rest } = recipient.permanents; return rest })()
        : recipient.permanents
      if (!found || recipient.permanents === undefined
        || recipient.permanents !== true && Object.keys(permFilter).length > 0 && !matchesObject(ctx, found.card, found.seat, permFilter)) return false
    }
  }
  return true
}

// "Whenever another creature you control dies" (LB2): an object filter on the
// permanent that left, matched against it as it last existed (its event's
// snapshot, with its controller as it left; 603.10a). `owner` is the trigger's
// controller and source.
export function matchesLeavingCard(seats, turnState, owner, filter, event) {
  const snapshot = event.cardSnapshot
  if (!snapshot || typeof snapshot.id !== 'string') return false
  // O12: what was attached to it as it left (the attachments are gone from the battlefield by now): "an equipped creature dies",
  // "if an Aura you controlled was attached to it".
  const card = { ...snapshot, lastKnownAttachments: { equipment: event.attachedEquipmentCardIds ?? [], auras: event.attachedAuraCardIds ?? [],
    auraControllers: event.attachedAuraControllerSeatIds ?? [] } }
  const seat = seats.find((item) => item.id === event.seatId) ?? { id: event.seatId }
  const lastKnown = (turnState.lastKnownInformation ?? []).find((entry) => entry.cardId === snapshot.id)?.characteristics
  // The other permanents' static effects still apply to it as it last existed
  // (an anthem's bonus counts for "power 5 or greater", or static subtype grants).
  const ctx = { seats, turnState, bindings: {}, subject: null,
    ...(lastKnown ? { characteristicsOverride: { cardId: card.id, characteristics: lastKnown } } : {}),
    stackObject: { controllerSeatId: owner.controllerSeatId, sourceCardId: owner.sourceCardId } }
  return matchesObject(ctx, card, seat, filter)
}

// ET1: "Whenever <a permanent matching a filter> enters": the permanent as it
// is on the battlefield, seen from the trigger's controller and source.
export function matchesEnteringCard(seats, turnState, owner, filter, event, anyZoneSource = false) {
  const found = typeof event.cardId === 'string' ? findBattlefieldCard(seats, event.cardId) : null
  if (found) {
    const cardView = typeof event?.preTransformTypeLine === 'string'
      ? { ...found.card, type_line: event.preTransformTypeLine, isTransformed: false }
      : found.card
    const ctx = { seats, turnState, bindings: {}, subject: null,
      stackObject: { controllerSeatId: owner.controllerSeatId, sourceCardId: owner.sourceCardId } }
    return matchesObject(ctx, cardView, found.seat, filter)
  }
  // RV38S, RV45S: a permanent that has already left matches as it last existed (Powerleech; engine/event-objects.mjs).
  const left = eventObjectAsItLeft(seats, turnState, event)
  if (left) {
    const ctx = { seats, turnState, bindings: {}, subject: null, eventObjectLeft: true,
      ...(left.characteristics ? { characteristicsOverride: { cardId: left.card.id, characteristics: left.characteristics } } : {}),
      stackObject: { controllerSeatId: owner.controllerSeatId, sourceCardId: owner.sourceCardId } }
    return matchesObject(ctx, left.card, left.seat, filter)
  }
  if (anyZoneSource === true && event?.type === 'activated-ability-activated' && typeof event.cardId === 'string') {
    for (const seat of seats ?? []) {
      const card = [...(seat.handCards ?? []), ...(seat.graveyardCards ?? []), ...(seat.exileCards ?? []),
        ...(seat.mainDeck ?? []), ...(seat.commanderCard ? [seat.commanderCard] : []),
        ...(seat.partnerCommanderCard ? [seat.partnerCommanderCard] : [])]
        .find((entry) => entry?.id === event.cardId)
      if (card) {
        const ctx = { seats, turnState, bindings: {}, subject: null,
          stackObject: { controllerSeatId: owner.controllerSeatId, sourceCardId: owner.sourceCardId } }
        return matchesObject(ctx, card, seat, filter)
      }
    }
  }
  return false
}

// TM3: "Whenever one or more creature cards leave your graveyard": some card
// the event says left the graveyard (`cardIds`) matches the filter, as a card
// (its printed characteristics), found in the zone it went to. The seat is the
// graveyard's owner.
export function matchesLeftGraveyardCards(seats, turnState, owner, filter, event) {
  const seat = seats.find((item) => item.id === event.seatId)
  if (!seat || !Array.isArray(event.cardIds)) return false
  const ctx = { seats, turnState, bindings: {}, subject: null,
    stackObject: { controllerSeatId: owner.controllerSeatId, sourceCardId: owner.sourceCardId } }
  const find = (cardId) => {
    for (const candidate of seats) {
      const card = [...(candidate.battlefieldCards ?? []), ...(candidate.handCards ?? []), ...(candidate.exileCards ?? []),
        ...(candidate.graveyardCards ?? []), ...(candidate.mainDeck ?? [])].find((item) => item.id === cardId)
      if (card) return card
    }
    return (turnState.stack ?? []).find((item) => item.cardSnapshot?.id === cardId)?.cardSnapshot ?? null
  }
  return event.cardIds.slice(0, 200).some((cardId) => {
    const card = typeof cardId === 'string' ? find(cardId) : null
    return card !== null && card.isToken !== true && matchesObject(ctx, card, seat, filter)
  })
}

// TV1: "Whenever you discard a creature card": the discarded card (the event's
// card) matches the filter as a card, wherever it went (a graveyard, exile, or
// a madness discard still waiting for its owner's choice). The seat is the
// discarding player.
export function matchesDiscardedCard(seats, turnState, owner, filter, event) {
  const seat = seats.find((item) => item.id === event.seatId)
  if (!seat || typeof event.cardId !== 'string') return false
  const ctx = { seats, turnState, bindings: {}, subject: null,
    stackObject: { controllerSeatId: owner.controllerSeatId, sourceCardId: owner.sourceCardId } }
  const card = seats.flatMap((candidate) => [...(candidate.graveyardCards ?? []), ...(candidate.exileCards ?? []),
    ...(candidate.handCards ?? []), ...(candidate.battlefieldCards ?? []), ...(candidate.mainDeck ?? []),
    ...[candidate.pendingMadness?.card, ...(candidate.pendingMadness?.additionalCards ?? [])].filter(Boolean)])
    .find((item) => item?.id === event.cardId)
  return Boolean(card) && matchesObject(ctx, card, seat, filter)
}

// RV37: check whether a prior `turnHistory` discard entry matched a discard
// trigger's card filter ("discard one or more nonland cards for the first time each turn").
export function matchesDiscardedHistoryEntry(seats, turnState, owner, filter, entry) {
  const seat = seats.find((item) => item.id === entry?.seatId)
  if (!seat) return false
  if (typeof entry.typeLine !== 'string') return matchesDiscardedCard(seats, turnState, owner, filter, entry)
  const ctx = { seats, turnState, bindings: {}, subject: null,
    stackObject: { controllerSeatId: owner.controllerSeatId, sourceCardId: owner.sourceCardId } }
  const card = {
    id: `history:${entry.cardId}`,
    name: entry.name ?? '',
    type_line: entry.typeLine,
    colors: entry.colors ?? [],
    color_identity: entry.colors ?? [],
    keywords: [],
    card_faces: [],
    tokens: [],
    mana_cost: '',
    cmc: entry.manaValue ?? 0,
    isToken: entry.isToken === true,
    ownerSeatId: Number.isSafeInteger(entry.ownerSeatId) ? entry.ownerSeatId : entry.seatId,
  }
  return matchesObject(ctx, card, seat, filter)
}

// TV2: "Whenever a player taps an Island for mana": the permanent whose mana
// ability with a tap cost produced the mana (the event's card, or the ability's
// source), on the battlefield; 'self' is the trigger's own source.
export function matchesManaSource(seats, turnState, owner, filter, event) {
  const cardId = typeof event.cardId === 'string' ? event.cardId : event.sourceCardId
  const found = typeof cardId === 'string' ? findBattlefieldCard(seats, cardId) : null
  if (!found) return false
  if (filter === 'self') return found.card.id === owner.sourceCardId
  const ctx = { seats, turnState, bindings: {}, subject: null,
    stackObject: { controllerSeatId: owner.controllerSeatId, sourceCardId: owner.sourceCardId } }
  return matchesObject(ctx, found.card, found.seat, filter)
}

// TV3: "Whenever one or more land cards are put into your graveyard from
// anywhere (creature cards from your library)": some card the event reports
// (put there from a library, `fromLibrary`) matches, as a card in the graveyard.
export function matchesPutIntoGraveyardCards(seats, turnState, owner, filter, event) {
  // A7: a `cards-put-into-graveyards-together` event has no seat: each card is read in its owner's graveyard.
  const together = event.type === 'cards-put-into-graveyards-together'
  const seat = seats.find((item) => item.id === event.seatId)
  if (!seat && !together) return false
  const ctx = { seats, turnState, bindings: {}, subject: null,
    stackObject: { controllerSeatId: owner.controllerSeatId, sourceCardId: owner.sourceCardId } }
  const rawIds = (filter.milled ? milledCardIdsOf(event) : filter.fromLibrary ? event.fromLibraryCardIds : event.cardIds) ?? []
  const fromBattlefield = filter.notFromBattlefield === true ? new Set(event.fromBattlefieldCardIds ?? []) : null
  const cardIds = fromBattlefield ? rawIds.filter((cardId) => !fromBattlefield.has(cardId)) : rawIds
  return cardIds.slice(0, 200).some((cardId) => {
    const holder = together ? seats.find((item) => (item.graveyardCards ?? []).some((entry) => entry.id === cardId)) : seat
    const card = (holder?.graveyardCards ?? []).find((item) => item.id === cardId)
    return Boolean(card) && (!filter.where || matchesObject(ctx, card, holder, filter.where))
  })
}

// SC1: "Whenever you cast <a spell matching a filter>": the spell's card as it
// was cast (the cast face's type line, colors and mana value), controlled by
// its caster.
export function matchesSpellCard(seats, turnState, owner, filter, event, bindings = {}) {
  const printed = event.stackObjectSnapshot?.cardSnapshot
  if (!printed || typeof printed !== 'object') return false
  const card = { ...printed,
    ...(typeof event.spellType === 'string' ? { type_line: event.spellType } : {}),
    ...(Array.isArray(event.spellColors) ? { colors: [...event.spellColors] } : {}),
    ...(Number.isSafeInteger(event.manaValue) ? { cmc: event.manaValue } : {}) }
  const seat = seats.find((item) => item.id === event.seatId)
  if (!seat) return false
  const ctx = { seats, turnState, bindings, subject: null,
    stackObject: { controllerSeatId: owner.controllerSeatId, sourceCardId: owner.sourceCardId } }
  return matchesObject(ctx, card, seat, filter)
}

// The Auras and Equipment attached to a permanent, recorded as it leaves (LB2).
export function attachedCardIdsOf(seats, cardId) {
  const attached = seats.flatMap((seat) => (seat.battlefieldCards ?? []).filter((card) => card.attachedToCardId === cardId))
  const ids = (pattern) => attached.filter((card) => pattern.test(card.type_line ?? '')).map((card) => card.id)
  const auras = ids(/\bAura\b/i)
  const equipment = ids(/\bEquipment\b/i)
  // O12: the seats that controlled one of the Auras.
  const auraControllers = seats.filter((seat) => (seat.battlefieldCards ?? []).some((card) =>
    card.attachedToCardId === cardId && /\bAura\b/i.test(card.type_line ?? ''))).map((seat) => seat.id)
  return { ...(auras.length ? { attachedAuraCardIds: auras, attachedAuraControllerSeatIds: auraControllers } : {}),
    ...(equipment.length ? { attachedEquipmentCardIds: equipment } : {}) }
}

function cardInOtherZone(seats, cardId) {
  for (const seat of seats) {
    const card = [...(seat.graveyardCards ?? []), ...(seat.exileCards ?? []), ...(seat.handCards ?? [])]
      .find((candidate) => candidate.id === cardId)
    if (card) return { card, seat }
  }
  return null
}

// The object dealing the damage: a permanent, or a spell (on the stack, or
// already moved off it as it resolves) with its controller as its seat.
function damageSourceObject(seats, turnState, event) {
  const permanent = findBattlefieldCard(seats, event.sourceCardId)
  if (permanent) return permanent
  const stackObject = (turnState.stack ?? []).find((item) => item.cardSnapshot?.id === event.sourceCardId
    || item.sourceCardId === event.sourceCardId)
  // RV44: an attacker or blocker that died in the damage it dealt, as it last existed. (A spell deals no combat damage.)
  const lastKnown = event.combatDamage === true
    ? (turnState.lastKnownInformation ?? []).findLast((entry) => entry.cardId === event.sourceCardId && entry.card) : undefined
  const lastSeat = lastKnown && seats.find((candidate) => candidate.id === (lastKnown.controllerSeatId ?? event.sourceControllerSeatId))
  if (lastSeat) return { card: lastKnown.card, seat: lastSeat, lastKnown }
  const seat = seats.find((candidate) => candidate.id === (stackObject?.controllerSeatId ?? event.sourceControllerSeatId))
  const card = stackObject?.cardSnapshot ?? seats.flatMap((candidate) =>
    [...(candidate.graveyardCards ?? []), ...(candidate.exileCards ?? []), ...(candidate.handCards ?? [])])
    .find((candidate) => candidate.id === event.sourceCardId)
    // A resolving spell between zones: what the damage event says about it.
    ?? (typeof event.sourceCardTypeLine === 'string' && event.sourceCardTypeLine
      ? { id: event.sourceCardId, type_line: event.sourceCardTypeLine, colors: event.sourceColors ?? [] } : null)
  return card && seat ? { card, seat } : null
}

export function matchesReplacement(effect, event, seats, turnState, damageBatchId) {
  // RV36: a "next time" effect used up by damage of one batch (combat damage dealt at once) still applies to the rest of that batch.
  const usedUp = effect.remainingUses === 0 && !(damageBatchId !== undefined && effect.usedInDamageBatch === damageBatchId)
  if (effect.eventType !== event.type || usedUp || !findEffectSource(seats, effect)) return false
  if (effect.filterEventController) {
    const affectedSeatId = event.targetSeatId ?? event.seatId
      ?? (typeof event.targetCardId === 'string' ? findBattlefieldCard(seats, event.targetCardId)?.seat.id : undefined)
    const affectedSeat = seats.find((seat) => seat.id === affectedSeatId && !seat.isEliminated)
    if (!affectedSeat || (effect.filterEventController === 'controller'
      ? affectedSeat.id !== effect.controllerSeatId : affectedSeat.id === effect.controllerSeatId)) return false
  }
  if (effect.condition?.amount) {
    const { min, max } = effect.condition.amount
    if (!Number.isSafeInteger(event.amount) || min !== undefined && event.amount < min
      || max !== undefined && event.amount > max) return false
  }
  if (effect.condition?.combatDamage !== undefined
    && (event.combatDamage === true) !== effect.condition.combatDamage) return false
  if (effect.condition?.tokenType === 'creature' && !/\bCreature\b/i.test(event.tokenTypeLine ?? '')) return false
  if (effect.condition?.tokenType === 'artifact' && !/\bArtifact\b/i.test(event.tokenTypeLine ?? '')) return false
  // B22: a token of one of these subtypes (the subtypes after the dash of its type line).
  if (Array.isArray(effect.condition?.tokenSubtypes) && (event.type !== 'token-creation' || !String(event.tokenTypeLine ?? '').split(/\s+—\s+/)[1]
    ?.split(/\s+/).some((subtype) => effect.condition.tokenSubtypes.includes(subtype)))) return false
  if (effect.operation?.type === 'preventAndExilePreventedDamage'
    && (!Number.isSafeInteger(event.amount) || event.amount <= 0)) return false
  if (!matchesDamageParties(effect, event, seats, turnState)) return false
  if (!matchesExtendedDamageCondition(effect, event, seats, turnState,
    { findBattlefieldCard, deriveCardCharacteristics, damageSourceObject })) return false
  // SH1: "as long as ..."; a spell's damage.
  if (effect.condition?.while && !evaluateSourceCondition(effect.condition.while, seats, turnState, effect.controllerSeatId, effect.sourceCardId)) return false
  if (effect.condition?.sourceIsSpell === true && (findBattlefieldCard(seats, event.sourceCardId)
    || !(turnState.stack ?? []).some((item) => item.kind === 'spell' && (item.sourceCardId === event.sourceCardId || item.cardSnapshot?.id === event.sourceCardId))
      && !/\b(?:Instant|Sorcery)\b/.test(event.sourceCardTypeLine ?? ''))) return false
  if (['preventThen', 'insteadThen', 'alsoThen'].includes(effect.operation?.type) && !(event.amount > 0)) return false
  if (!matchesCounterPlacement(effect, event, seats, turnState)) return false
  if (!matchesDyingCreature(effect, event, seats, turnState)) return false
  if (!matchesDrawCondition(effect, event, turnState)) return false
  if (effect.targetCardId && effect.targetCardId !== event.targetCardId) return false
  if (effect.targetSeatId && effect.targetSeatId !== event.targetSeatId) return false
  if (effect.damageSourceCardId && effect.damageSourceCardId !== event.sourceCardId) return false
  if (effect.damageToOrByCardId
    && effect.damageToOrByCardId !== event.sourceCardId
    && effect.damageToOrByCardId !== event.targetCardId) return false
  if (effect.playerDamageOnly === true && !Number.isSafeInteger(event.targetSeatId)) return false
  if (effect.combatDamageOnly === true && event.combatDamage !== true) return false
  if (effect.requiresSourceUntapped === true
    && (findBattlefieldCard(seats, effect.sourceCardId)?.card.rotation ?? 0) !== 0) return false
  if (effect.requiresCreatureDamageSource === true) {
    const source = findBattlefieldCard(seats, event.sourceCardId)
    const sourceCharacteristics = source
      ? deriveCardCharacteristics(source.card, turnState.continuousEffects ?? [], seats, turnState)
      : null
    if (!source || !isCreature(source.card, sourceCharacteristics)) return false
  }
  if (effect.preventsDamageToControllerFromAttackingNonFlyingCreatures === true) {
    const attacker = findBattlefieldCard(seats, event.sourceCardId)
    const characteristics = attacker
      ? deriveCardCharacteristics(attacker.card, turnState.continuousEffects ?? [], seats, turnState)
      : null
    if (!attacker || !characteristics || !isCreature(attacker.card, characteristics)
      || hasKeyword(characteristics, 'Flying')
      || !(turnState.attackers ?? []).some((entry) =>
        entry.cardId === attacker.card.id && entry.defenderSeatId === event.targetSeatId)) {
      return false
    }
  }
  if (effect.requiresRedInstantSorceryOrPlaneswalkerSource === true) {
    const source = findBattlefieldCard(seats, event.sourceCardId)
    const spell = turnState.stack?.find((item) => item.sourceCardId === event.sourceCardId)
    const sourceCard = source?.card ?? spell?.cardSnapshot
    const characteristics = sourceCard
      ? deriveCardCharacteristics(sourceCard, turnState.continuousEffects ?? [], seats, turnState)
      : null
    const typeLine = characteristics?.typeLine ?? sourceCard?.type_line ?? ''
    const isSpell = spell && /\b(?:Instant|Sorcery)\b/i.test(typeLine)
    const isRed = characteristics?.colors?.includes('R')
      ?? sourceCard?.colors?.includes('R')
    const sourceControllerSeatId = event.sourceControllerSeatId
      ?? source?.seat.id ?? spell?.controllerSeatId
    if (!sourceCard || isRed !== true
      || sourceControllerSeatId !== effect.controllerSeatId
      || !isSpell && !/\bPlaneswalker\b/i.test(typeLine)) return false
  }
  if (effect.redirectCreatureControllerSeatId !== undefined
    && !Number.isSafeInteger(effect.redirectCreatureControllerSeatId)) return false
  if (effect.remainingAmount !== undefined && effect.remainingAmount <= 0) return false
  return true
}

export function replacementEffectsCommute(first, second) {
  const firstOperation = first.operation ?? {}
  const secondOperation = second.operation ?? {}
  const type = firstOperation.type
  const otherType = secondOperation.type
  if (commutesForDraw(first, second)) return true
  if (type === otherType && ['prevent', 'preventToOne', 'preventOne', 'preventUpToAmount',
    'modifyAmount', 'multiplyAmount', 'halve', 'doubleLifeGain', 'doubleDrawExceptFirstDrawStep',
    // B28: two "loses that much life instead": the first replaces the gain, the other no longer applies (either order).
    'lifeGainToLoss'].includes(type)) return true
  // Preventing all of the damage leaves nothing to multiply, in either order.
  if (type === 'prevent' && otherType === 'multiplyAmount' || type === 'multiplyAmount' && otherType === 'prevent') return true
  if (type === 'setAmount' && otherType === 'setAmount') return firstOperation.amount === secondOperation.amount
  if (type === 'redirect' && otherType === 'redirect') {
    return firstOperation.toCardId === secondOperation.toCardId
      && firstOperation.toSeatId === secondOperation.toSeatId
      && firstOperation.to === secondOperation.to
      && firstOperation.amount === secondOperation.amount
      && first.remainingAmount === second.remainingAmount
  }
  const purePrevention = new Set(['prevent', 'preventToOne', 'preventOne', 'preventUpToAmount', 'preventAmount'])
  return purePrevention.has(type) && purePrevention.has(otherType)
}

// The replacement operations that prevent damage (DP1: skipped when damage
// can't be prevented). Their other results depend on the damage prevented
// ("for each 1 damage prevented this way"), so nothing else happens either,
// unless the effect has results of its own (`evenIfNotPrevented`: "prevent that
// damage and put that many +1/+1 counters on it"): those still happen (615.12).
export const DAMAGE_PREVENTION_OPERATIONS = new Set(['prevent', 'preventToOne', 'preventOne', 'preventUpToAmount',
  'preventAmount', 'preventThen', 'optionalPreventBySubtypeCount', 'preventAndExilePreventedDamage', 'immortalCoilDamagePrevention', 'preventAndGainLife', 'preventAndPutCounters'])

// DR1: where a redirection sends damage: { targetCardId } (a permanent still on
// the battlefield) or { targetSeatId } (a player still in the game), or null
// when the new recipient is gone and the damage stays where it was.
export function damageRedirectRecipient(seats, turnState, operation, event, effect) {
  const extended = resolveExtendedDamageRedirect(seats, operation, event, { findBattlefieldCard })
  if (extended) return extended
  const seatId = operation.type === 'redirectSeat' ? operation.seatId
    : operation.type === 'redirectToSourceController' ? event.sourceControllerSeatId : undefined
  if (Number.isSafeInteger(seatId)) {
    return seats.some((seat) => seat.id === seatId && !seat.isEliminated) ? { targetSeatId: seatId } : null
  }
  const cardId = operation.type === 'redirectCard' ? operation.cardId
    : operation.type === 'redirectToDamageSource' ? event.sourceCardId
      : operation.type === 'redirectToSource' ? effect?.sourceCardId
        : operation.type === 'redirectToAttached' ? findBattlefieldCard(seats, effect?.sourceCardId)?.card?.attachedToCardId : undefined
  return typeof cardId === 'string' && findBattlefieldCard(seats, cardId) ? { targetCardId: cardId } : null
}

export const preventsWithoutResult = (operation) => DAMAGE_PREVENTION_OPERATIONS.has(operation?.type) && operation.evenIfNotPrevented !== true
