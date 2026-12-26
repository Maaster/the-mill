// Zone-change (ETB/LTB/death/graveyard/exile/sacrifice/land/token/mill/discard/transform/phase)
// trigger predicate matcher.
// Tier 1 module — imports only ./shared.mjs within server/rules-triggers/.

import { enteredTypeLine, eventPermanentEntry } from './shared.mjs'
import { creatureHasUniqueNameOnFieldAndGraveyard } from '../engine/domains/mana-rules.mjs'
import { claimFirstDiscardBatchThisTurn, claimFirstTokenBatchThisTurn, countCardTypes } from '../engine/domains/turn-event-tracking.mjs'
import { claimFirstInvestigateThisTurn, getDestroyEventMeta } from '../engine/domains/trigger-and-counter-statics.mjs'
import { wasDyingCreatureGreatestPowerForController } from '../engine/domains/cost-and-static-modifiers.mjs'
import { getExiledCardMeta, getExileEventOrigin } from '../engine/exile-and-escape-helpers.mjs'
import { entryOriginMatches } from '../engine/entry-origin.mjs'
import { deriveCardCharacteristics, findBattlefieldCard, hasCreatureSubtype, isCreature } from '../rules-characteristics.mjs'
import {
  matchesDiscardedCard,
  matchesDiscardedHistoryEntry,
  matchesEnteringCard,
  matchesLeavingCard,
  matchesLeftGraveyardCards,
  matchesPutIntoGraveyardCards,
} from '../rules-state.mjs'
import { isOriginallyPrintedInArabianNights } from '../card-rules.mjs'
import { getCounterAmount, getPermanentCounterTypes } from '../rules-state/rules-counters.mjs'
import { getRoomDoorFaces, getUnlockedRoomDoors, isRoomCard } from '../faces/room-rules.mjs'

export function matchZonePredicates(matchCtx) {
  const { seats, turnState, events, event, definition, historyEntriesBefore } = matchCtx
  if (definition.requires.eventModified === true
    && event.hasCounters !== true
    && !(Array.isArray(event.attachedEquipmentCardIds)
      && event.attachedEquipmentCardIds.length > 0)
    && !(Array.isArray(event.attachedAuraControllerSeatIds)
      && event.attachedAuraControllerSeatIds.includes(definition.controllerSeatId))) return false
  if (definition.requires.eventPlusOneCounters === true
    && (!Number.isSafeInteger(event.plusOneCounters)
      || event.plusOneCounters <= 0)) return false
  if (definition.event.eventArabianNights === true) {
    const entrant = eventPermanentEntry(seats, turnState, event)?.card
    if (!entrant || entrant.id === definition.sourceCardId || entrant.isToken === true || !isOriginallyPrintedInArabianNights(entrant)) return false
  }
  if (definition.requires.controllerGraveyardEmpty === true
    && (seats.find((seat) => seat.id === definition.controllerSeatId)?.graveyardCards ?? []).length !== 0) return false
  if (definition.event.landEntry === true
    || typeof definition.event.landEntrySubtype === 'string') {
    const entrant = eventPermanentEntry(seats, turnState, event)?.card
      ?? (typeof event.typeLine === 'string'
        ? { type_line: event.typeLine, keywords: event.keywords ?? [] }
        : null)
    if (!entrant) return false
    const typeLine = deriveCardCharacteristics(
      entrant,
      turnState.continuousEffects ?? [],
      seats,
      turnState,
    ).typeLine
    const [cardTypes, subtypeLine = ''] = typeLine.split(/\s+[—-]\s+/, 2)
    if (!/\bLand\b/i.test(cardTypes)) return false
    if (typeof definition.event.landEntrySubtype === 'string'
      && !subtypeLine.split(/\s+/).some((subtype) =>
        subtype.toLocaleLowerCase('en')
          === definition.event.landEntrySubtype.toLocaleLowerCase('en'))) return false
  }
  // "When this leaves the battlefield" (LB1): only an event of leaving it.
  if (definition.event.leftBattlefield === true && event.leftBattlefield !== true) return false
  if (definition.requires.eventWasCast === true && event.wasCast !== true) return false
  if (definition.requires.giftPromised === true
    && findBattlefieldCard(seats, definition.sourceCardId)?.card.giftPromised !== true
    && findBattlefieldCard(seats, definition.sourceCardId)?.card.giftPromisedForEntry !== true) return false
  if (definition.requires.nontokenPermanentSacrificed === true
    && (event.type !== 'permanent-sacrificed'
      || event.isToken === true
      || !/\b(?:Artifact|Battle|Creature|Enchantment|Land|Planeswalker)\b/i
        .test(event.typeLine ?? ''))) return false
  if (definition.requires.discardedAtRandom === true && event.atRandom !== true) return false
  if (definition.requires.exiledByController === true) {
    const exiledCard = typeof event.cardId === 'string'
      ? seats.flatMap((s) => s.exileCards ?? []).find((c) => c.id === event.cardId)
      : null
    const exiler = Number.isSafeInteger(event.exiledBySeatId)
      ? event.exiledBySeatId
      : getExiledCardMeta(exiledCard)?.exiledBySeatId
    if (exiler !== definition.controllerSeatId) return false
  }
  if (definition.requires.permanentSacrificedThisTurn === true
    && turnState.permanentsSacrificedThisTurnBySeatId?.[definition.controllerSeatId]
      !== turnState.turnNumber) return false
  if (definition.requires.voidThisTurn === true
    && turnState.nonlandPermanentLeftBattlefieldThisTurn !== true
    && turnState.spellWarpedThisTurn !== true) return false
  if (definition.requires.opponentDiscardCause === true
    && event.causedByOpponent !== true) return false
  if (definition.requires.twoNonlandPermanentsEnteredThisTurn === true) {
    const enteredCount = turnState.nonlandPermanentsEnteredThisTurnBySeatId
      ?.[definition.controllerSeatId] ?? 0
    if (enteredCount < 2) return false
  }
  if (definition.requires.exploitedNontoken === true && event.exploitedIsToken === true) return false
  if (definition.requires.bagDevouringSacrifice === true) {
    const eventTypeLine = (event.typeLine ?? '').split(/\s+[—-]\s+/, 1)[0]
    if (!['permanent-sacrificed', 'creature-died'].includes(event.type)
      || event.reason !== 'sacrifice'
      || event.cardId === definition.sourceCardId
      || event.isToken === true
      || !/\b(?:Artifact|Creature)\b/i.test(eventTypeLine)) return false
  }
  if (definition.event.landSearchTriggerSacrifice
    && event.landSearchTriggerSacrifice !== true) return false
  const eventDest = event.destination ?? event.to ?? event.toZone
  if (definition.event.destination && definition.event.destination !== eventDest
    // CR 111.7 / 704.5d: a sacrificed or destroyed token enters the graveyard before ceasing to exist.
    && !(definition.event.destination === 'graveyard' && event.isToken === true && eventDest === 'ceases to exist'
      && ['permanent-sacrificed', 'permanent-destroyed', 'creature-died', 'aura-put-into-graveyard'].includes(event.type))) return false
  // "Whenever another creature you control dies" (LB2): the permanent as it left.
  if (definition.event.leavingCard && !matchesLeavingCard(seats, turnState,
    { controllerSeatId: definition.controllerSeatId, sourceCardId: definition.sourceCardId },
    definition.event.leavingCard, event)) return false
  // TM3: "Whenever one or more creature cards leave your graveyard": the cards that left.
  if (definition.event.leftGraveyardCards && !matchesLeftGraveyardCards(seats, turnState,
    { controllerSeatId: definition.controllerSeatId, sourceCardId: definition.sourceCardId },
    definition.event.leftGraveyardCards, event)) return false
  // TV1: "Whenever you discard a creature card": the discarded card.
  if (definition.event.discardedCard && !matchesDiscardedCard(seats, turnState,
    { controllerSeatId: definition.controllerSeatId, sourceCardId: definition.sourceCardId },
    definition.event.discardedCard, event)) return false
  // RV37: "for the first time each turn" (e.g., Veronica, Dissident Scribe):
  // check whether the player already discarded a matching card earlier this turn,
  // even before this permanent entered the battlefield.
  if (definition.event.firstMatchingThisTurn === true && event.type === 'card-discarded') {
    const prior = turnState.turnHistory?.turnNumber === turnState.turnNumber
      ? (turnState.turnHistory.entries ?? []).slice(0, historyEntriesBefore) : []
    const owner = { controllerSeatId: definition.controllerSeatId, sourceCardId: definition.sourceCardId }
    if (prior.some((entry) => entry.event === 'discarded' && entry.seatId === event.seatId
      && (!definition.event.discardedCard
        || matchesDiscardedHistoryEntry(seats, turnState, owner, definition.event.discardedCard, entry)))) {
      return false
    }
  }
  // TV3: "Whenever one or more land cards are put into your graveyard from anywhere".
  if (definition.event.putIntoGraveyardCards && !matchesPutIntoGraveyardCards(seats, turnState,
    { controllerSeatId: definition.controllerSeatId, sourceCardId: definition.sourceCardId },
    definition.event.putIntoGraveyardCards, event)) return false
  // P6.3C: Zenos yae Galvus — "When the chosen creature leaves the battlefield".
  if (definition.event.chosenPermanentLeaves === true) {
    const src = findBattlefieldCard(seats, definition.sourceCardId)?.card
    if (!src || typeof src.chosenPermanentCardId !== 'string' || event.cardId !== src.chosenPermanentCardId) return false
  }
  // P6.3F: Prince of Thralls (#7) — permanent an opponent controlled put into a graveyard.
  if (definition.event.opponentPermanentToGraveyard === true) {
    const prevCtrl = event.seatId ?? event.previousSeatId
    if (!Number.isSafeInteger(prevCtrl) || prevCtrl === definition.controllerSeatId) return false
    if (event.type === 'permanent-left-battlefield' && event.destination !== 'graveyard') return false
    if (event.destination !== undefined && event.destination !== 'graveyard') return false
  }
  // P6.3F: Guardian Project (#5) — nontoken creature enters without sharing name with another creature you control or creature card in your GY.
  if (definition.event.nontokenCreatureUniqueName === true) {
    const enteredFound = findBattlefieldCard(seats, event.cardId)
    if (!enteredFound || enteredFound.seat.id !== definition.controllerSeatId || enteredFound.card.isToken === true) return false
    const ch = deriveCardCharacteristics(enteredFound.card, turnState.continuousEffects ?? [], seats, turnState)
    if (!isCreature(enteredFound.card, ch)) return false
    if (!creatureHasUniqueNameOnFieldAndGraveyard(seats, turnState, enteredFound.seat, enteredFound.card, deriveCardCharacteristics)) return false
  }
  if (definition.event.batchEnterNoneCastOrNoManaSpent === true || definition.batchEnterNoneCastOrNoManaSpent === true) {
    const entered = findBattlefieldCard(seats, event.cardId)
    if (!entered || entered.seat.id !== definition.controllerSeatId || entered.card.isToken === true) return false
    const ch = deriveCardCharacteristics(entered.card, turnState.continuousEffects ?? [], seats, turnState)
    if (!isCreature(entered.card, ch)) return false
    const batchEnters = events.filter((ev) => {
      if (ev.type !== 'permanent-entered') return false
      const f = findBattlefieldCard(seats, ev.cardId)
      if (!f || f.seat.id !== definition.controllerSeatId || f.card.isToken === true) return false
      const c = deriveCardCharacteristics(f.card, turnState.continuousEffects ?? [], seats, turnState)
      return isCreature(f.card, c)
    })
    const anyCastWithMana = batchEnters.some((ev) => ev.wasCast === true && (Number.isSafeInteger(ev.castManaSpentTotal) ? ev.castManaSpentTotal : 0) > 0)
    if (anyCastWithMana) return false
  }
  if (definition.event.exiledFromYourHandOrByYourControl === true || definition.exiledFromYourHandOrByYourControl === true) {
    const fromHand = (event.from === 'hand' || event.exileOrigin === 'hand') && event.seatId === definition.controllerSeatId
    const fromBattlefield = event.type === 'permanent-exiled' || event.type === 'creature-exiled'
      || event.from === 'battlefield' || event.exileOrigin === 'battlefield'
    const byYou = event.exiledBySeatId === definition.controllerSeatId
      || event.controllerSeatId === definition.controllerSeatId
      || (event.exiledBySeatId === undefined && event.controllerSeatId === undefined && event.seatId === definition.controllerSeatId)
    if (!fromHand && !(fromBattlefield && byYou)) return false
  }
  // "Whenever another creature with power 2 or less enters" (ET1): the permanent on the battlefield.
  if (definition.event.enteringCard && !matchesEnteringCard(seats, turnState,
    { controllerSeatId: definition.controllerSeatId, sourceCardId: definition.sourceCardId },
    definition.event.enteringCard, event)) return false
  // SA1: why the permanent left ("whenever you sacrifice ...").
  if (definition.event.reason && event.reason !== definition.event.reason) return false
  // A4E: "Whenever an Aura becomes attached to this creature": the attached card has that subtype.
  if (definition.event.attachedCardSubtype) {
    const attached = typeof event.cardId === 'string' ? findBattlefieldCard(seats, event.cardId)?.card : null
    const typeLine = attached ? (deriveCardCharacteristics(attached, turnState.continuousEffects ?? [], seats, turnState).typeLine ?? attached.type_line ?? '') : ''
    const subtypes = typeLine.split(/\s+[—-]\s+/, 2)[1] ?? ''
    if (!new RegExp(`(?:^|\\s)${definition.event.attachedCardSubtype}(?:\\s|$)`, 'i').test(subtypes)) return false
  }
  if (definition.event.attachedBySource === 'aura'
    && !(event.attachedAuraCardIds ?? []).includes(definition.sourceCardId)) return false
  // TX6: "Whenever you fully unlock a Room": this unlock left the Room with
  // every door unlocked (709.5f).
  if (definition.event.fullyUnlocked === true) {
    const room = findBattlefieldCard(seats, event.cardId)?.card
    if (!room || !isRoomCard(room) || getUnlockedRoomDoors(room).length < getRoomDoorFaces(room).length) return false
  }
  // B18: "exile it instead. When you do, ...": this source's own 'dies' replacement exiled it.
  if (definition.event.diesReplacedBySource === true && event.diesReplacedBySourceCardId !== definition.sourceCardId) return false
  // TX6: "Whenever a creature dealt damage by this creature this turn dies".
  if (definition.event.damagedBySource === true
    && !(turnState.damageSourceCardIdsByCardThisTurn?.[event.cardId] ?? []).includes(definition.sourceCardId)) return false
  if (definition.event.attachedBySource === 'equipment'
    && !(event.attachedEquipmentCardIds ?? []).includes(definition.sourceCardId)) return false
  if (definition.requires.creatureDiedThisTurn === true
    && (turnState.creaturesDiedThisTurn ?? 0) < 1) return false
  if (definition.event.nontokenCard === true) {
    const entered = eventPermanentEntry(seats, turnState, event)?.card
    if (event.isToken === true || entered?.isToken === true) return false
  }
  if (definition.event.eventEnteredTapped === true) {
    const entered = eventPermanentEntry(seats, turnState, event)?.card
    if (event.enteredTapped !== true && entered?.rotation !== 90) return false
  }
  if (Number.isSafeInteger(definition.event.eventManaValueAtLeast)) {
    const entered = eventPermanentEntry(seats, turnState, event)?.card
    const manaValue = Number.isSafeInteger(event.manaValue) ? event.manaValue
      : Number.isSafeInteger(entered?.cmc) ? entered.cmc : null
    if (manaValue === null || manaValue < definition.event.eventManaValueAtLeast) return false
  }
  if (definition.event.eventLegendary === true
    && !/\bLegendary\b/i.test((event.typeLine
      ?? eventPermanentEntry(seats, turnState, event)?.card.type_line
      ?? '').split(/\s+[—-]\s+/, 1)[0])) return false
  if (definition.event.eventSharesSourceChosenCreatureType === true) {
    const source = findBattlefieldCard(seats, definition.sourceCardId)
    const chosenType = source?.card.chosenCreatureType
    if (typeof chosenType !== 'string' || !hasCreatureSubtype(
      { type_line: event.typeLine }, chosenType)) return false
  }
  if (definition.event.eventPowerEqualsToughness === true) {
    const entrant = eventPermanentEntry(seats, turnState, event)
    if (!entrant) return false
    const characteristics = entrant.characteristics ?? deriveCardCharacteristics(
      entrant.card, turnState.continuousEffects ?? [], seats, turnState,
    )
    if (!Number.isSafeInteger(characteristics.power)
      || !Number.isSafeInteger(characteristics.toughness)
      || characteristics.power !== characteristics.toughness) return false
  }
  if (typeof definition.event.eventCardType === 'string') {
    const entered = eventPermanentEntry(seats, turnState, event)
    const characteristics = entered
      ? entered.characteristics ?? deriveCardCharacteristics(entered.card, turnState.continuousEffects ?? [], seats, turnState)
      : null
    const typeLine = characteristics?.typeLine ?? event.typeLine
    if (typeof typeLine !== 'string'
      || (definition.event.eventCardType === 'InstantOrSorcery'
        ? !/\b(?:Instant|Sorcery)\b/i.test(typeLine.split(/\s+[—-]\s+/, 1)[0])
        : !new RegExp(`\\b${definition.event.eventCardType}\\b`, 'i')
          .test(typeLine.split(/\s+[—-]\s+/, 1)[0]))) return false
  }
  if (definition.event.eventNotArtifact === true) {
    const entered = eventPermanentEntry(seats, turnState, event)
    const typeLine = entered
      ? (entered.characteristics ?? deriveCardCharacteristics(entered.card, turnState.continuousEffects ?? [], seats, turnState)).typeLine
      : event.typeLine
    if (typeof typeLine !== 'string' || /\bArtifact\b/i.test(typeLine.split(/\s+[—-]/, 1)[0])) return false
  }
  if (definition.event.eventNotCreature === true) {
    const eventSpell = event.type === 'spell-cast'
      ? turnState.stack?.find((item) => item.cardSnapshot?.id === event.cardId)?.cardSnapshot
      : null
    const entered = eventPermanentEntry(seats, turnState, event)?.card
    const typeLine = entered
      ? deriveCardCharacteristics(entered, turnState.continuousEffects ?? [], seats, turnState).typeLine
      : eventSpell?.type_line ?? event.typeLine
    if (typeof typeLine !== 'string'
      || /\bCreature\b/i.test(typeLine.split(/\s+[—-]\s+/, 1)[0])) return false
  }
  if (definition.event.creature === true) {
    const entered = eventPermanentEntry(seats, turnState, event)
    const characteristics = entered
      ? entered.characteristics ?? deriveCardCharacteristics(entered.card, turnState.continuousEffects ?? [], seats, turnState)
      : null
    if (!entered || !isCreature(entered.card, characteristics)) return false
  }
  if (definition.event.legendaryCard === true) {
    const entered = eventPermanentEntry(seats, turnState, event)
    const characteristics = entered
      ? entered.characteristics ?? deriveCardCharacteristics(entered.card, turnState.continuousEffects ?? [], seats, turnState)
      : null
    if (!entered || !characteristics
      || !/\bLegendary\b/i.test(characteristics.typeLine.split(/\s+[—-]\s+/, 1)[0])) return false
  }
  if (Array.isArray(definition.event.eventCardSubtypes)) {
    const eventCard = eventPermanentEntry(seats, turnState, event)
    const characteristics = eventCard
      ? eventCard.characteristics ?? deriveCardCharacteristics(eventCard.card, turnState.continuousEffects ?? [], seats, turnState)
      : null
    const matchesSubtype = definition.event.eventCardSubtypes.some((subtype) =>
      typeof subtype === 'string' && (eventCard && characteristics
        ? hasCreatureSubtype(eventCard.card, subtype, characteristics)
        : typeof event.typeLine === 'string'
          && new RegExp(`(?:^|[—-]\\s*)${subtype}(?:\\b|$)`, 'i').test(event.typeLine)))
    if (!matchesSubtype) return false
  }
  if (Array.isArray(definition.event.creatureSubtypesAny)) {
    const entrant = eventPermanentEntry(seats, turnState, event)
    const characteristics = entrant
      ? entrant.characteristics ?? deriveCardCharacteristics(entrant.card, turnState.continuousEffects ?? [], seats, turnState)
      : null
    if (!entrant || !characteristics || !isCreature(entrant.card, characteristics)
      || !definition.event.creatureSubtypesAny.some((subtype) =>
        hasCreatureSubtype(entrant.card, subtype, characteristics))) return false
  }
  if (definition.event.planeswalker === true
    && !/\bPlaneswalker\b/i.test(event.typeLine ?? '')) return false
  if (Number.isSafeInteger(definition.event.sourceLinkedCreatureExileCountAtLeast)) {
    const linkedCreatureCount = seats.flatMap((seat) => seat.exileCards ?? [])
      .filter((card) => card.exiledWithCardId === definition.sourceCardId
        && /\bCreature\b/i.test((card.type_line ?? '').split('//', 1)[0])).length
    if (linkedCreatureCount < definition.event.sourceLinkedCreatureExileCountAtLeast) return false
  }
  // An entering permanent's event may not carry its type line (a cast
  // creature): read the permanent's (R5).
  const matchedTypeLine = event.typeLine ?? (event.type === 'permanent-entered'
    && (definition.event.typeLineIncludes || Array.isArray(definition.event.typeLineIncludesAny))
    ? enteredTypeLine(seats, turnState, event) : undefined)
  if (definition.event.typeLineIncludes
    && !matchedTypeLine?.toLocaleLowerCase('en')
      .includes(definition.event.typeLineIncludes.toLocaleLowerCase('en'))) return false
  if (Array.isArray(definition.event.typeLineIncludesAny)
    && !definition.event.typeLineIncludesAny.some((type) =>
      typeof type === 'string'
      && matchedTypeLine?.toLocaleLowerCase('en')
        .includes(type.toLocaleLowerCase('en')))) return false
  if (definition.event.eventNontoken === true && event.isToken === true) return false
  if (definition.event.eventCast === true && event.wasCast !== true) return false
  // L8: "enters from a graveyard" / "from your graveyard" (the owner's, under their control). An Unearth entry
  // carries no zone on its event: the permanent is marked as unearthed.
  if (definition.event.eventFromGraveyard !== undefined && event.type === 'permanent-entered'
    && (!(event.sourceZone === 'graveyard' || findBattlefieldCard(seats, event.cardId)?.card.unearthThisTurn === true)
      || definition.event.eventFromGraveyard === 'owner' && (event.ownerSeatId ?? event.seatId) !== event.seatId)) return false
  // R1B: "enters from your graveyard (exile)", "if you cast it (from ...)":
  // where the permanent entered from (server/engine/entry-origin.mjs).
  if (definition.event.eventEntryOrigin
    && !entryOriginMatches(definition.event.eventEntryOrigin, event, definition.controllerSeatId)) return false
  if (Array.isArray(definition.event.eventFromZones)) {
    const inferredFrom = getExileEventOrigin(event)
      ?? (event.type === 'land-impulse-card-exiled' ? 'library'
        : (event.type === 'creature-exiled' || event.type === 'permanent-exiled') ? 'battlefield' : undefined)
    if (!inferredFrom || !definition.event.eventFromZones.includes(inferredFrom)) return false
  }
  if (definition.event.exiledCreatureOnly === true) {
    const tl = String(event.typeLine ?? event.cardSnapshot?.type_line
      ?? seats.flatMap((s) => s.exileCards ?? []).find((c) => c.id === event.cardId)?.type_line ?? '')
    if (!/\bCreature\b/i.test(tl.split('//', 1)[0])) return false
  }
  // P6.2C: "Whenever a player (or you) plays a card exiled with this permanent" (Prowl, Voltaic Visionary).
  if (definition.event.eventExiledWithSource === true) {
    const playedCard = event.type === 'land-played' ? findBattlefieldCard(seats, event.cardId)?.card : null
    const exiledWith = event.exiledWithCardId ?? playedCard?.exiledWithCardId
    const exiledLink = event.exiledWithLink ?? playedCard?.exiledWithLink
    const source = findBattlefieldCard(seats, definition.sourceCardId)?.card
    const sourceExits = Number.isSafeInteger(source?.battlefieldExits) ? source.battlefieldExits : 0
    if (exiledWith !== definition.sourceCardId
      || (exiledLink?.cardId === definition.sourceCardId && exiledLink.exits !== sourceExits)) return false
  }
  if (definition.event.eventNameMatchesLinkedExile === true) {
    const source = findBattlefieldCard(seats, definition.sourceCardId)?.card
    const hasMatchingName = (source?.spellweaverHelixCardIds ?? []).some((id) =>
      seats.some((seat) => (seat.exileCards ?? []).some((card) =>
        card.id === id && card.exiledWithCardId === definition.sourceCardId
          && card.name === event.cardName)))
    if (!hasMatchingName) return false
  }
  // P6.4A: additive trigger event filters.
  if (definition.event.notPlayedAsLand === true) {
    const wasPlayed = event.playedAsLand === true
      || events.some((e) => e?.type === 'land-played' && e.cardId === event.cardId)
    if (wasPlayed) return false
  }
  if (definition.event.fromGraveyardToHand === true && !((event.from ?? event.fromZone) === 'graveyard' && (event.to ?? event.toZone) === 'hand')) return false
  if (definition.event.fromGraveyard === true && (event.from ?? event.fromZone) !== 'graveyard') return false
  if (definition.event.heroOfBretagardExile === true) {
    const isMove = event.type === 'card-moved'
    if (isMove && (event.to ?? event.toZone) !== 'exile') return false
    const fromZone = event.from ?? event.fromZone ?? getExileEventOrigin(event)
      ?? ((event.type === 'creature-exiled' || event.type === 'permanent-exiled') ? 'battlefield' : undefined)
    const fromYourHand = fromZone === 'hand' && (event.ownerSeatId ?? event.seatId) === definition.controllerSeatId && event.isToken !== true
    const permByYourControl = fromZone === 'battlefield' && event.exiledBySeatId === definition.controllerSeatId
    if (!fromYourHand && !permByYourControl) return false
    const batchCount = events.filter((e) => {
      if (!['card-exiled', 'creature-exiled', 'permanent-exiled', 'card-moved'].includes(e?.type)) return false
      if (e.type === 'card-moved' && (e.to ?? e.toZone) !== 'exile') return false
      const fz = e.from ?? e.fromZone ?? getExileEventOrigin(e)
        ?? ((e.type === 'creature-exiled' || e.type === 'permanent-exiled') ? 'battlefield' : undefined)
      const handHit = fz === 'hand' && (e.ownerSeatId ?? e.seatId) === definition.controllerSeatId && e.isToken !== true
      const bfHit = fz === 'battlefield' && e.exiledBySeatId === definition.controllerSeatId
      return handHit || bfHit
    }).length
    event.p64aHeroExileCount = Math.max(1, batchCount)
  }
  if (definition.event.creatureReturnedToYourHand === true) {
    const ownerId = event.ownerSeatId ?? event.seatId
    if (ownerId !== definition.controllerSeatId) return false
    const lki = (turnState.lastKnownInformation ?? []).findLast((e) => e.cardId === event.cardId)
    const handCard = seats.flatMap((s) => s.handCards ?? []).find((c) => c.id === event.cardId)
    const tl = String(lki?.characteristics?.typeLine ?? event.typeLine ?? event.cardSnapshot?.type_line ?? handCard?.type_line ?? '')
    if (!/\bCreature\b/i.test(tl)) return false
  }
  if (definition.event.exploitedNonHuman === true && event.exploitedIsHuman === true) return false
  if (definition.event.notToken === true && event.isToken === true) return false
  if (Array.isArray(definition.event.perCardLeftGraveyardTypes)) {
    const leftIds = Array.isArray(event.cardIds) ? event.cardIds : (typeof event.cardId === 'string' ? [event.cardId] : [])
    const wantedTypes = definition.event.perCardLeftGraveyardTypes
    const matchCount = leftIds.filter((id) => {
      const found = seats.flatMap((s) => [...(s.battlefieldCards ?? []), ...(s.handCards ?? []), ...(s.exileCards ?? []), ...(s.mainDeck ?? []), ...(s.graveyardCards ?? [])]).find((c) => c?.id === id)
        ?? (turnState.stack ?? []).find((s) => s.sourceCardId === id)?.cardSnapshot
      const tl = String(found?.type_line ?? '')
      return found?.isToken !== true && wantedTypes.some((t) => new RegExp(`\\b${t}\\b`, 'i').test(tl))
    }).length
    if (matchCount <= 0) return false
    event.p64aExtraCopies = Math.max(0, matchCount - 1)
  }
  if (definition.event.notFromBattlefield === true
    && ((event.from ?? event.fromZone ?? event.sourceZone) === 'battlefield'
      || events.some((e) => ['creature-died', 'permanent-sacrificed', 'permanent-destroyed'].includes(e?.type) && e.cardId === event.cardId))) return false
  if (typeof definition.event.discardedCardType === 'string') {
    const disc = seats.flatMap((s) => [...(s.graveyardCards ?? []), ...(s.exileCards ?? []), ...(s.handCards ?? [])]).find((c) => c?.id === event.cardId)
    if (!disc || !new RegExp(`\\b${definition.event.discardedCardType}\\b`, 'i').test(String(disc.type_line ?? ''))) return false
  }
  if (typeof definition.event.milledPerCardType === 'string') {
    const milledIds = Array.isArray(event.cardIds) ? event.cardIds : []
    const re = new RegExp(`\\b${definition.event.milledPerCardType}\\b`, 'i')
    const matchCount = milledIds.filter((id) => {
      const found = seats.flatMap((s) => [...(s.graveyardCards ?? []), ...(s.exileCards ?? [])]).find((c) => c?.id === id)
      return found && re.test(String(found.type_line ?? ''))
    }).length
    if (matchCount <= 0) return false
    event.p64aExtraCopies = Math.max(0, matchCount - 1)
  }
  if (definition.event.enteredAttacking === true && event.enteredAttacking !== true) return false
  // P6.4F: Wild Pair ("if you cast it from your hand"), Kodama ("if it wasn't put onto the battlefield with this ability"),
  // Twilight Diviner ("entered or were cast from a graveyard" batch).
  if (definition.event.castByYouFromHand === true) {
    if (event.wasCast !== true) return false
    if (event.castOriginZone !== 'hand' && event.castFromZone !== 'hand') return false
    const casterSeatId = Number.isSafeInteger(event.castOriginSeatId) ? event.castOriginSeatId : event.seatId
    if (casterSeatId !== definition.controllerSeatId) return false
  }
  if (definition.event.notEnteredByKodamaSource === true) {
    const srcCard = findBattlefieldCard(seats, definition.sourceCardId)?.card
    const srcExits = srcCard?.battlefieldExits ?? 0
    if (event.enteredByKodamaSourceId === definition.sourceCardId
      && (event.enteredByKodamaSourceExits === undefined || event.enteredByKodamaSourceExits === srcExits)) {
      return false
    }
  }
  if (definition.event.graveyardEnterBatch === true) {
    const isGyEntry = (ev) => ev?.type === 'permanent-entered'
      && ev.replacedByExile !== true
      && ev.seatId === definition.controllerSeatId
      && ev.cardId !== definition.sourceCardId
      && (ev.enteredFromZone === 'graveyard'
        || (ev.wasCast === true && (ev.castOriginZone === 'graveyard' || ev.castFromZone === 'graveyard')))
      && (() => {
        const live = findBattlefieldCard(seats, ev.cardId)
        const tl = live
          ? deriveCardCharacteristics(live.card, turnState.continuousEffects ?? [], seats, turnState).typeLine
          : String(ev.typeLine ?? '')
        return /\bCreature\b/i.test(tl)
      })()
    if (!isGyEntry(event)) return false
    event.p64fGraveyardEnteredBatch = events.filter(isGyEntry).map((ev) => ev.cardId)
  }
  if (definition.event.matchesLinkedExileName === true) {
    const playedName = String(
      event.cardName ?? event.name ?? event.stackObjectSnapshot?.cardSnapshot?.name
      ?? findBattlefieldCard(seats, event.cardId)?.card?.name ?? '',
    ).toLocaleLowerCase('en')
    if (!playedName) return false
    const srcLive = findBattlefieldCard(seats, definition.sourceCardId)?.card
    const srcExits = srcLive?.battlefieldExits ?? 0
    const hasMatch = seats.some((s) => (s.exileCards ?? []).some((ex) =>
      ex.exiledWithCardId === definition.sourceCardId
      && (ex.exiledWithCardExits === undefined || ex.exiledWithCardExits === srcExits)
      && String(ex.name ?? '').toLocaleLowerCase('en') === playedName))
    if (!hasMatch) return false
    event.cardName = event.cardName ?? event.name ?? event.stackObjectSnapshot?.cardSnapshot?.name ?? findBattlefieldCard(seats, event.cardId)?.card?.name
  }
  if (definition.event.leavingHadCounters === true) {
    const lki = (turnState.lastKnownInformation ?? []).findLast((e) => e.cardId === event.cardId)
    const snap = lki?.card ?? event.cardSnapshot
    const counts = {}
    if (snap) {
      for (const ct of getPermanentCounterTypes(snap)) {
        const amt = getCounterAmount(snap, ct)
        if (amt > 0) counts[ct] = amt
      }
    }
    if (Object.keys(counts).length === 0) return false
    event.p64fLeavingCounters = counts
  }
  if (definition.event.ownedByOpponent === true) {
    const att = findBattlefieldCard(seats, event.cardId)
    const ownerId = att?.card?.ownerSeatId ?? event.ownerSeatId
    if (!Number.isSafeInteger(ownerId) || ownerId === definition.controllerSeatId) return false
    event.p64fCardOwnerSeatId = ownerId
  }
  if (definition.event.exploredLand !== undefined && event.exploredLand !== definition.event.exploredLand) return false
  if (definition.event.equippedCreature === true) {
    const hasEquip = seats.some((s) => (s.battlefieldCards ?? []).some((p) => p.attachedToCardId === event.cardId && /\bEquipment\b/i.test(String(p.type_line ?? ''))))
    if (!hasEquip) return false
  }
  if (definition.event.equippedCreatureLki === true) {
    if (!Array.isArray(event.attachedEquipmentCardIds) || event.attachedEquipmentCardIds.length === 0) return false
  }
  if (definition.event.twoOrMoreCardTypes === true) {
    const tl = event.spellType ?? event.typeLine ?? event.stackObjectSnapshot?.cardSnapshot?.type_line
      ?? findBattlefieldCard(seats, event.cardId)?.card?.type_line ?? ''
    if (countCardTypes(tl) < 2) return false
  }
  if (definition.event.noncreatureArtifact === true) {
    const lki = typeof event.cardId === 'string'
      ? (turnState.lastKnownInformation ?? []).findLast((e) => e.cardId === event.cardId)
      : null
    const tl = String(lki?.characteristics?.typeLine ?? event.typeLine ?? lki?.card?.type_line ?? '')
    if (!/\bArtifact\b/i.test(tl) || /\bCreature\b/i.test(tl)) return false
  }
  if (definition.event.opponentSpellOrAbilityDestroyedNoncreature === true) {
    const meta = getDestroyEventMeta(event)
    const bySpellOrAbility = meta?.bySpellOrAbility === true || event.bySpellOrAbility === true
    const destroyerSeatId = Number.isSafeInteger(meta?.destroyerSeatId) ? meta.destroyerSeatId : event.destroyerSeatId
    if (!bySpellOrAbility) return false
    if (!Number.isSafeInteger(destroyerSeatId) || destroyerSeatId === definition.controllerSeatId) return false
    const lki = typeof event.cardId === 'string'
      ? (turnState.lastKnownInformation ?? []).findLast((e) => e.cardId === event.cardId)
      : null
    const tl = String(lki?.characteristics?.typeLine ?? event.typeLine ?? lki?.card?.type_line ?? '')
    if (/\bCreature\b/i.test(tl)) return false
  }
  if (definition.event.yourAuraOpponentNonlandLeMv === true) {
    const auraEntry = typeof event.cardId === 'string' ? findBattlefieldCard(seats, event.cardId) : null
    const targetEntry = typeof event.targetCardId === 'string' ? findBattlefieldCard(seats, event.targetCardId) : null
    if (!auraEntry || !targetEntry) return false
    if (auraEntry.seat.id !== definition.controllerSeatId) return false
    if (targetEntry.seat.id === definition.controllerSeatId) return false
    const auraChars = deriveCardCharacteristics(auraEntry.card, turnState.continuousEffects ?? [], seats, turnState)
    const targetChars = deriveCardCharacteristics(targetEntry.card, turnState.continuousEffects ?? [], seats, turnState)
    if (!/\bAura\b/i.test(String(auraChars?.typeLine ?? auraEntry.card.type_line ?? ''))) return false
    if (/\bLand\b/i.test(String(targetChars?.typeLine ?? targetEntry.card.type_line ?? '').split('—', 1)[0])) return false
    const auraMv = Number.isSafeInteger(auraEntry.card.cmc) ? auraEntry.card.cmc : 0
    const targetMv = Number.isSafeInteger(targetEntry.card.cmc) ? targetEntry.card.cmc : 0
    if (targetMv > auraMv) return false
  }
  if (definition.event.exiledSourceHasScreamCounter === true) {
    const srcId = definition.sourceCardId
    let hasScream = false
    for (const s of seats) {
      const hit = (s.exileCards ?? []).find((c) => c.id === srcId)
      if (hit) {
        hasScream = getCounterAmount(hit, 'scream') > 0
        break
      }
    }
    if (!hasScream) return false
  }
  if (definition.event.tokenEntering === true) {
    const ent = findBattlefieldCard(seats, event.cardId)?.card
    if (event.isToken !== true && ent?.isToken !== true) return false
  }
  if (definition.event.sourceZoneGraveyard === true) {
    if ((event.sourceZone ?? event.fromZone) !== 'graveyard') return false
  }
  if (definition.event.anotherCreatureToYourGraveyard === true) {
    if (event.cardId === definition.sourceCardId) return false
    const dest = event.destination ?? (event.type === 'creature-died' ? 'graveyard' : undefined)
    if (dest !== 'graveyard') return false
    const ownerId = event.ownerSeatId ?? event.seatId
    if (ownerId !== definition.controllerSeatId) return false
    const tl = String(event.typeLine ?? event.cardTypeLine ?? '')
    if (event.type !== 'creature-died' && !/\bCreature\b/i.test(tl.split(/\s+[—-]\s+/, 1)[0])) return false
    // Avoid double-triggering on creature-died + permanent-destroyed for the same dying creature in one batch.
    const firstDeath = events.find((e) => e?.cardId === event.cardId && ['creature-died', 'permanent-destroyed', 'permanent-sacrificed', 'permanent-left-battlefield'].includes(e?.type) && (e.destination === 'graveyard' || e.type === 'creature-died'))
    if (firstDeath !== event) return false
  }
  if (definition.event.p64dDyingAlone === true && event.wasAttackingOrBlockingAlone !== true) return false
  if (definition.event.p64dEnchantedCreatureDies === true) {
    if (!Array.isArray(event.attachedAuraCardIds) || event.attachedAuraCardIds.length === 0) return false
    event.p64dDyingAuraCount = Number(event.attachedAuraCountsBySeat?.[definition.controllerSeatId] ?? 0)
  }
  if (definition.event.p64dNontokenCreatureDuringCombat === true) {
    const ent = findBattlefieldCard(seats, event.cardId)
    if (!ent || event.isToken === true || ent.card.isToken === true) return false
    const ch = deriveCardCharacteristics(ent.card, turnState.continuousEffects ?? [], seats, turnState)
    if (!isCreature(ent.card, ch)) return false
    if (!['beginningOfCombat', 'declareAttackers', 'declareBlockers', 'firstStrikeDamage', 'combatDamage', 'endOfCombat'].includes(turnState?.step)) return false
  }
  if (definition.event.p64dNonlandPermanent === true) {
    const tl = event.typeLine ?? event.cardSnapshot?.type_line ?? ''
    if (/\bLand\b/i.test(tl) || !/\b(?:Artifact|Battle|Creature|Enchantment|Planeswalker)\b/i.test(tl)) return false
    if (event.destination !== undefined && event.destination !== 'graveyard') return false
  }
  if (definition.event.p65bArtifactOrCreatureSacrificed === true || definition.p65bArtifactOrCreatureSacrificed === true) {
    if (event.sacrificedPermanent !== true) return false
    const srcCard = findBattlefieldCard(seats, event.sourceCardId)?.card
      ?? (turnState.lastKnownInformation ?? []).findLast((e) => e.cardId === event.sourceCardId)?.card
      ?? event.cardSnapshot
    const ch = srcCard ? deriveCardCharacteristics(srcCard, turnState.continuousEffects ?? [], seats, turnState) : null
    const tl = String(ch?.typeLine ?? srcCard?.type_line ?? event.typeLine ?? '')
    if (!/\b(?:Artifact|Creature)\b/i.test(tl)) return false
  }
  if (definition.event.p65bKravenGreatestPower === true || definition.p65bKravenGreatestPower === true) {
    if (!wasDyingCreatureGreatestPowerForController(seats, turnState, event, events, deriveCardCharacteristics)) return false
  }
  if (definition.event.p65bMatchesLinkedExileCardType === true || definition.p65bMatchesLinkedExileCardType === true) {
    const srcCard = findBattlefieldCard(seats, definition.sourceCardId)?.card
    if (!srcCard) return false
    const linked = seats.flatMap((s) => s.exileCards ?? []).filter((c) =>
      c.exiledWithCardId === srcCard.id && (c.exiledWithExits ?? 0) === (srcCard.battlefieldExits ?? 0))
    if (linked.length === 0) return false
    const eventTypeLine = event.type === 'land-played'
      ? 'Land'
      : String(event.typeLine ?? event.cardSnapshot?.type_line ?? '')
    const CARD_TYPES_RE = /\b(Artifact|Battle|Creature|Enchantment|Instant|Kindred|Land|Planeswalker|Sorcery)\b/gi
    const eventTypes = new Set([...eventTypeLine.split('//', 1)[0].split(/\s+[—-]\s+/, 1)[0].matchAll(CARD_TYPES_RE)].map((m) => m[1].toLowerCase()))
    const shares = linked.some((ex) => {
      const exLine = String(ex.type_line ?? '').split('//', 1)[0].split(/\s+[—-]\s+/, 1)[0]
      return [...exLine.matchAll(CARD_TYPES_RE)].some((m) => eventTypes.has(m[1].toLowerCase()))
    })
    if (!shares) return false
  }
  if (definition.event.p65bDiedHadCounter === true || definition.p65bDiedHadCounter === true) {
    const lki = (turnState.lastKnownInformation ?? []).findLast((e) => e.cardId === event.cardId)
    const snap = lki?.card ?? event.cardSnapshot
    const counterTotal = snap ? getPermanentCounterTypes(snap).reduce((sum, ct) => sum + getCounterAmount(snap, ct), 0) : 0
    if (counterTotal <= 0) return false
    event.p65bCounterTotal = counterTotal
  }
  if (definition.event.p65bSelfOrOtherLegendary === true || definition.p65bSelfOrOtherLegendary === true) {
    const isSelf = event.cardId === definition.sourceCardId
    const lki = (turnState.lastKnownInformation ?? []).findLast((e) => e.cardId === event.cardId)
    const tl = String(lki?.characteristics?.typeLine ?? event.typeLine ?? event.cardSnapshot?.type_line ?? '')
    if (!isSelf && (!/\bLegendary\b/i.test(tl) || !/\bCreature\b/i.test(tl))) return false
    const mv = Number.isSafeInteger(lki?.card?.cmc) ? lki.card.cmc : Number.isSafeInteger(event.cardSnapshot?.cmc) ? event.cardSnapshot.cmc : 0
    event.manaValue = mv
  }
  if (definition.event.p65bSelfOrOtherArtifactToGy === true || definition.p65bSelfOrOtherArtifactToGy === true) {
    const isSelf = event.cardId === definition.sourceCardId
    const lki = (turnState.lastKnownInformation ?? []).findLast((e) => e.cardId === event.cardId)
    const tl = String(lki?.characteristics?.typeLine ?? event.typeLine ?? event.cardSnapshot?.type_line ?? '')
    if (!isSelf && !/\bArtifact\b/i.test(tl)) return false
    const mv = Number.isSafeInteger(lki?.card?.cmc) ? lki.card.cmc : Number.isSafeInteger(event.cardSnapshot?.cmc) ? event.cardSnapshot.cmc : 0
    event.manaValue = mv
  }
  if (definition.event.p65dOtherPermanentWithCounterToGy === true || definition.p65dOtherPermanentWithCounterToGy === true) {
    if (event.cardId === definition.sourceCardId) return false
    const lki = (turnState.lastKnownInformation ?? []).findLast((e) => e.cardId === event.cardId)
    const snap = lki?.card ?? event.cardSnapshot
    const counterTotal = snap ? getPermanentCounterTypes(snap).reduce((sum, ct) => sum + getCounterAmount(snap, ct), 0) : 0
    if (counterTotal <= 0) return false
    event.p65dCounterTotal = counterTotal
  }
  if (definition.event.p64eDesertEvent === true || definition.p64eDesertEvent === true) {
    if (!/\bDesert\b/i.test(String(event.typeLine ?? ''))) return false
  }
  if (definition.event.p64eDesertFromHandOrLibrary === true || definition.p64eDesertFromHandOrLibrary === true) {
    const from = event.from ?? event.originZone ?? event.sourceZone
    if (!['hand', 'library'].includes(from)) return false
    if (!/\bDesert\b/i.test(String(event.typeLine ?? ''))) return false
  }
  if (definition.event.p65cPhyrexianTransform === true || definition.p65cPhyrexianTransform === true) {
    const perm = typeof event.cardId === 'string' ? findBattlefieldCard(seats, event.cardId) : null
    const tl = perm ? (deriveCardCharacteristics(perm.card, turnState?.continuousEffects ?? [], seats, turnState)?.typeLine ?? perm.card.type_line ?? '') : (event.typeLine ?? '')
    if (!/\bPhyrexian\b/i.test(tl)) return false
  }
  if (definition.event.p65cNonlandReturned === true || definition.p65cNonlandReturned === true) {
    const tl = String(event.typeLine ?? event.cardSnapshot?.type_line ?? '').split(/\s+[—-]\s+/, 1)[0]
    if (/\bLand\b/i.test(tl)) return false
    if (event.cardId === definition.sourceCardId) return false
  }
  if (definition.event.p65cNontokenElemental === true || definition.p65cNontokenElemental === true) {
    if (event.type === 'creature-died' && event.reason !== 'sacrifice') return false
    if (event.isToken === true || event.cardSnapshot?.isToken === true) return false
    const tl = String(event.typeLine ?? event.cardSnapshot?.type_line ?? '')
    if (!/\bElemental\b/i.test(tl)) return false
  }
  if (definition.event.p64eNontokenIntoYourGyWithPriorThreshold === true || definition.p64eNontokenIntoYourGyWithPriorThreshold === true) {
    if (event.isToken === true) return false
    const ownerId = event.ownerSeatId ?? event.seatId
    if (ownerId !== definition.controllerSeatId) return false
    const ownerSeat = seats.find((s) => s.id === ownerId)
    const batchEnteringMyGy = events.filter((e) => e?.type === 'creature-died' && e.isToken !== true && (e.ownerSeatId ?? e.seatId) === ownerId).length
    const gyBefore = (ownerSeat?.graveyardCards?.length ?? 0) - batchEnteringMyGy
    if (gyBefore < 7) return false
  }
  if (Number.isSafeInteger(definition.event.eventToughnessAtLeast)
    && (!Number.isSafeInteger(event.toughness)
      || event.toughness < definition.event.eventToughnessAtLeast)) return false
  if (definition.requires.eventCounters === true
    && getPermanentCounterTypes(event.cardSnapshot).length === 0) return false
  if (definition.event.eventChosenCreatureType === true) {
    const source = findBattlefieldCard(seats, definition.sourceCardId)?.card
    const entrant = eventPermanentEntry(seats, turnState, event)
    const characteristics = entrant
      ? entrant.characteristics ?? deriveCardCharacteristics(
        entrant.card,
        turnState.continuousEffects ?? [],
        seats,
        turnState,
      )
      : null
    if (!source?.chosenCreatureType || !entrant
      || !isCreature(entrant.card, characteristics)
      || !hasCreatureSubtype(
        entrant.card,
        source.chosenCreatureType,
        characteristics,
      )) return false
  }
  if (definition.requires.eventMilledLandCards === true) {
    const eventSeat = seats.find((seat) => seat.id === event.seatId)
    const milledLands = (event.cardIds ?? []).some((cardId) =>
      eventSeat?.graveyardCards?.some((card) => card.id === cardId
        && /\bLand\b/i.test(card.type_line ?? '')))
    if (event.type !== 'cards-milled' || !milledLands) return false
  }
  if (definition.event.sourceZone
    && definition.event.sourceZone !== event.sourceZone) return false
  if (definition.requires.eventCardYouControl === true
    && eventPermanentEntry(seats, turnState, event)?.seat.id !== definition.controllerSeatId) return false
  if (definition.event.eventPower !== undefined) {
    const eventCard = eventPermanentEntry(seats, turnState, event)
    const eventCharacteristics = eventCard
      ? eventCard.characteristics ?? deriveCardCharacteristics(
        eventCard.card,
        turnState.continuousEffects ?? [],
        seats,
        turnState,
      )
      : null
    if (!Number.isSafeInteger(definition.event.eventPower)
      || eventCharacteristics?.power !== definition.event.eventPower) return false
  }
  if (definition.event.creatureSubtype) {
    const entrant = eventPermanentEntry(seats, turnState, event)?.card
      ?? (typeof event.typeLine === 'string'
        ? { type_line: event.typeLine, keywords: event.keywords ?? [] }
        : null)
    if (!entrant) return false
    const characteristics = deriveCardCharacteristics(
      entrant,
      turnState.continuousEffects ?? [],
      seats,
      turnState,
    )
    if (!isCreature(entrant, characteristics)
      || !hasCreatureSubtype(entrant, definition.event.creatureSubtype, characteristics)) return false
  }
  // Batch side-values and stateful first-this-turn claims run last after all stateless zone guards pass.
  if (definition.event.recordGraveyardExileBatchCount === true) {
    const matching = events.filter((e) => e?.type === 'card-exiled' && e.seatId === event.seatId && (e.fromZone === 'graveyard' || e.from === 'graveyard'))
    event.p65eGraveyardExileBatchCount = Math.max(1, matching.length)
  }
  if (definition.event.recordDiscardBatchIds === true) {
    event.p65eDiscardBatchCardIds = events
      .filter((e) => e?.type === 'card-discarded' && e.seatId === event.seatId && typeof e.cardId === 'string')
      .map((e) => e.cardId)
    event.cardIds = event.p65eDiscardBatchCardIds
  }
  if (definition.event.firstTokenBatchThisTurn === true) {
    if (!event.p64aFirstTokenClaimed && !claimFirstTokenBatchThisTurn(turnState, event.seatId)) return false
    event.p64aFirstTokenClaimed = true
  }
  if (definition.event.firstDiscardBatchThisTurn === true) {
    if (!event.p64aFirstDiscardClaimed && !claimFirstDiscardBatchThisTurn(turnState, event.seatId)) return false
    event.p64aFirstDiscardClaimed = true
    event.p64aDiscardBatchCount = events.filter((e) => e?.type === 'card-discarded' && e.seatId === event.seatId).length
  }
  if (definition.event.firstInvestigateThisTurn === true) {
    const isClue = event.type === 'player-investigated'
      || (event.type === 'token-created'
        && (/\bClue\b/i.test(String(event.typeLine ?? event.cardName ?? event.name ?? ''))
          || /\bClue\b/i.test(String(findBattlefieldCard(seats, event.cardId)?.card?.type_line ?? ''))))
    if (!isClue) return false
    if (!event.p65aFirstInvestigateClaimed && !claimFirstInvestigateThisTurn(turnState, event.seatId)) return false
    event.p65aFirstInvestigateClaimed = true
  }
  return true
}
