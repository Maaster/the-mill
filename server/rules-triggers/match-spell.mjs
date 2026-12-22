// Spell-cast, mana, targeting, and activated/triggered-ability predicate matcher.
// Tier 1 module — imports only ./shared.mjs within server/rules-triggers/.

import { eventPermanentEntry, spellColorName, spellWasKicked } from './shared.mjs'
import { creatureSpellSharesNoTypeWithFieldOrGraveyard } from '../engine/domains/mana-rules.mjs'
import { noteFirstSpellTypeCastThisTurn } from '../engine/domains/zone-statics-and-locks.mjs'
import { getGlobalNoncreatureSpellsCastThisTurn } from '../engine/domains/combat-and-damage-shields.mjs'
import { getCounteredSpellMeta } from '../engine/turn-history.mjs'
import { matchesObject } from '../engine/filters.mjs'
import { deriveCardCharacteristics, findBattlefieldCard, isCreature } from '../rules-characteristics.mjs'
import { inferTargetsFromInstructions } from '../rules-targeting.mjs'
import { matchesManaSource, matchesSpellCard } from '../rules-state.mjs'
import { getCounterAmount } from '../rules-state/rules-counters.mjs'

// B17: what a spell (or an ability) on the stack targets, for cast and activation triggers (CR 115.1).
function targetedObjects(turnState, event) {
  const objects = new Map()
  for (const cardId of Array.isArray(event.spellTargetCardIds) ? event.spellTargetCardIds : []) {
    if (typeof cardId === 'string') objects.set(`card:${cardId}`, { cardId })
  }
  for (const seatId of Array.isArray(event.spellTargetSeatIds) ? event.spellTargetSeatIds : []) {
    if (Number.isSafeInteger(seatId)) objects.set(`seat:${seatId}`, { seatId })
  }
  const live = typeof event.stackObjectId === 'string' ? (turnState.stack ?? []).find((item) => item.id === event.stackObjectId) : null
  const liveTargets = live?.targets?.length ? live.targets : live ? inferTargetsFromInstructions(live.instructions ?? []) : []
  const snapshotTargets = [...(event.stackObjectSnapshot?.targets ?? []), ...liveTargets]
  for (const target of snapshotTargets) {
    if (typeof target?.stackObjectId === 'string') objects.set(`stack:${target.stackObjectId}`, { stackObjectId: target.stackObjectId })
    else if (typeof target?.cardId === 'string') objects.set(`card:${target.cardId}`, { cardId: target.cardId })
    else if (Number.isSafeInteger(target?.seatId)) objects.set(`seat:${target.seatId}`, { seatId: target.seatId })
  }
  const snapshot = event.stackObjectSnapshot ?? {}
  if (typeof snapshot.targetCardId === 'string') objects.set(`card:${snapshot.targetCardId}`, { cardId: snapshot.targetCardId })
  for (const cardId of Array.isArray(snapshot.targetCardIds) ? snapshot.targetCardIds : []) {
    if (typeof cardId === 'string') objects.set(`card:${cardId}`, { cardId })
  }
  if (Number.isSafeInteger(snapshot.targetSeatId)) objects.set(`seat:${snapshot.targetSeatId}`, { seatId: snapshot.targetSeatId })
  if (typeof snapshot.targetStackObjectId === 'string') objects.set(`stack:${snapshot.targetStackObjectId}`, { stackObjectId: snapshot.targetStackObjectId })
  return [...objects.values()]
}

function permanentMatches(seats, turnState, definition, cardId, where) {
  const found = findBattlefieldCard(seats, cardId)
  if (!found) return false
  if (where === 'source') return cardId === definition.sourceCardId
  return matchesObject({ seats, turnState, bindings: {}, subject: null,
    stackObject: { controllerSeatId: definition.controllerSeatId, sourceCardId: definition.sourceCardId } }, found.card, found.seat, where)
}

export function spellTargetsOnlyMatches(seats, turnState, definition, event) {
  const objects = targetedObjects(turnState, event)
  return objects.length === 1 && typeof objects[0].cardId === 'string'
    && permanentMatches(seats, turnState, definition, objects[0].cardId, definition.event.spellTargetsOnly)
}

export function spellTargetsAnyMatches(seats, turnState, definition, event) {
  return targetedObjects(turnState, event).some((object) => typeof object.cardId === 'string'
    && permanentMatches(seats, turnState, definition, object.cardId, definition.event.spellTargetsAny))
}

export function targetingStackKindMatches(turnState, definition, event) {
  const live = typeof event.stackObjectId === 'string' ? (turnState.stack ?? []).find((item) => item.id === event.stackObjectId) : null
  return live?.kind === definition.event.targetingStackKind
}

export function matchSpellPredicates(matchCtx) {
  const { seats, turnState, event, definition, state } = matchCtx
  // P6.3D: Widespread Panic ("Whenever a spell or ability causes its controller to shuffle their library")
  if (definition.requires.controllerShuffleCause === true
    && Number.isSafeInteger(event.sourceControllerSeatId) && event.sourceControllerSeatId !== event.seatId) return false
  // P6.3D: Aboleth Spawn & Firebender Ascension ("triggered-ability-queued")
  if (definition.event.triggeredCause === 'opponentCreatureEnters'
    && (event.cause !== 'creatureEnters' || event.seatId === definition.controllerSeatId)) return false
  if (definition.event.triggeredCause === 'yourCreatureAttacks'
    && (event.cause !== 'creatureAttacks' || event.seatId !== definition.controllerSeatId)) return false
  if (definition.requires.eventManaCostContainsPhyrexianSymbol === true) {
    const eventCard = event.stackObjectSnapshot?.cardSnapshot
      ?? eventPermanentEntry(seats, turnState, event)?.card
    const manaCost = eventCard?.mana_cost ?? event.manaCost ?? ''
    if (typeof manaCost !== 'string' || !/\{[WUBRGC]\/P\}/i.test(manaCost)) return false
  }
  if (definition.requires.eventXValueAtLeast !== undefined
    && (!Number.isSafeInteger(event.xValue)
      || event.xValue < definition.requires.eventXValueAtLeast)) return false
  if (Number.isSafeInteger(definition.requires.manaSpentAtLeast)
    && (event.manaSpent ?? 0) < definition.requires.manaSpentAtLeast) return false
  if (definition.requires.noManaSpent === true && (event.manaSpent ?? 0) !== 0) return false
  if (definition.requires.noColoredManaSpent === true
    && (event.coloredManaSpent ?? 0) !== 0) return false
  if (definition.requires.treasureManaSpent === true
    && !((event.treasureManaSpent ?? 0) > 0)) return false
  if (definition.requires.manaFromSource === true
    && !(Array.isArray(event.manaSourceCardIds) && event.manaSourceCardIds.includes(definition.sourceCardId))) return false
  if (definition.requires.assistedByAnotherPlayer === true
    && !(Array.isArray(event.assistSeatIds) && event.assistSeatIds.some((id) => id !== event.seatId))) return false
  if (definition.requires.hasXInCost === true && event.hasXInCost !== true) return false
  if (definition.requires.exhaustAbility === true && event.stackObjectSnapshot?.exhaustAbility !== true
    && !String(event.stackObjectSnapshot?.label ?? '').endsWith(' Exhaust')) return false
  if (definition.requires.secondSpellCastThisTurn === true
    && (turnState.spellCastCountsBySeatThisTurn?.[event.seatId] !== 2
      || event.seatId !== definition.controllerSeatId)) return false
  if (definition.requires.fourthNoncreatureSpellCastThisTurn === true
    && (turnState.noncreatureSpellCastCountsBySeatThisTurn?.[event.seatId] !== 4
      || event.seatId !== definition.controllerSeatId)) return false
  if (definition.event.eventNoncreatureSpell === true
    && (/\bCreature\b/i.test(event.spellType ?? event.typeLine ?? '')
      || event.isCreatureSpell === true)) return false
  if (definition.requires.permanentTappedForMana === true
    && event.isPermanentTappedForMana !== true) return false
  if (definition.requires.sourceControlledByController === true) {
    const source = findBattlefieldCard(seats, event.sourceCardId)
    if (!source || source.seat.id !== definition.controllerSeatId) return false
  }
  if (definition.requires.sourceControlledByActivator === true) {
    const source = findBattlefieldCard(seats, event.cardId ?? event.sourceCardId)
    if (!source || source.seat.id !== event.seatId) return false
  }
  if (definition.requires.nonManaAbility === true && event.isManaAbility === true) return false
  if (definition.requires.loyaltyAbility === true && event.isLoyaltyAbility !== true) return false
  if (definition.requires.boastAbility === true && event.isBoastAbility !== true) return false
  if (definition.requires.ninjutsuAbility === true && event.isNinjutsuAbility !== true) return false
  if (definition.requires.powerUpAbility === true && event.isPowerUpAbility !== true) return false
  if (Number.isSafeInteger(definition.requires.minLoyaltyRemoved)
    && !(Number.isSafeInteger(event.loyaltyCountersRemoved) && event.loyaltyCountersRemoved >= definition.requires.minLoyaltyRemoved)) return false
  if (definition.requires.noTapCostAbility === true && event.hasTapCost === true) return false
  if (definition.requires.eventTargetCountAtLeast !== undefined
    && !(Number.isSafeInteger(event.targetCount) && event.targetCount >= definition.requires.eventTargetCountAtLeast)) return false
  if (definition.requires.eventExactTargetCount !== undefined
    && !(Number.isSafeInteger(event.targetCount) && event.targetCount === definition.requires.eventExactTargetCount)) return false
  if (definition.requires.notFirstMatchingSpellThisTurn === true) {
    const wantedTypes = definition.event?.spellCard?.types ?? []
    const matchingCount = (turnState.spellsCastThisTurn ?? []).filter((entry) =>
      entry.seatId === event.seatId
      && (wantedTypes.length === 0 || wantedTypes.every((t) => new RegExp(`\\b${t}\\b`, 'i').test(entry.typeLine ?? '')))).length
    if (matchingCount < 2) return false
  }
  if (definition.requires.chandraLoyaltyAbility === true) {
    const source = findBattlefieldCard(seats, event.sourceCardId)
    if (event.isLoyaltyAbility !== true || !source || source.seat.id !== definition.controllerSeatId
      || !/\bChandra\b/i.test(source.card.type_line ?? '')
      || !/\bPlaneswalker\b/i.test(source.card.type_line ?? '')) return false
  }
  if (definition.event.landNameLinkedToImprint === true) {
    const sourceLand = findBattlefieldCard(seats, event.sourceCardId)
    const sourceCard = findBattlefieldCard(seats, definition.sourceCardId)?.card
    if (typeof sourceCard?.extraplanarLensImprintedLandName !== 'string'
      || sourceLand?.card.name?.toLocaleLowerCase('en')
        !== sourceCard.extraplanarLensImprintedLandName.toLocaleLowerCase('en')) return false
  }
  // TV2: "Whenever a player taps an Island for mana": the permanent tapped for mana.
  if (definition.event.manaSource && !matchesManaSource(seats, turnState,
    { controllerSeatId: definition.controllerSeatId, sourceCardId: definition.sourceCardId },
    definition.event.manaSource, event)) return false
  // P6.3C: Ultima, Origin of Oblivion — "Whenever you tap a land for {C}".
  if (definition.event.manaColorless === true && event.color !== 'colorless' && !(Array.isArray(event.manaColors) && event.manaColors.includes('colorless'))) return false
  // P6.3C: Multani's Presence — "Whenever a spell you've cast is countered".
  if (definition.event.spellCounteredController !== undefined) {
    const spellSeatId = event.controllerSeatId ?? event.seatId
    if (definition.event.spellCounteredController === 'you' && spellSeatId !== definition.controllerSeatId) return false
    if (definition.event.spellCounteredController === 'opponent' && spellSeatId === definition.controllerSeatId) return false
    if (definition.event.spellCounteredCastOnly === true && event.spellCopy === true) return false
  }
  // P6.3F: Eternalize/Embalm activation trigger (#53 Vizier of the Anointed).
  if (Array.isArray(definition.event.keywords) && !definition.event.keywords.includes(event.keyword)) return false
  // P6.3F: Volo, Guide to Monsters (#17) — cast creature spell sharing no creature type with battlefield/GY.
  if (definition.event.creatureSpellNoSharedType === true) {
    const ctrlSeat = seats.find((s) => s.id === definition.controllerSeatId)
    const stackObj = (turnState.stack ?? []).find((item) => item.id === event.stackObjectId)
    const snap = event.cardSnapshot ?? stackObj?.cardSnapshot ?? {
      name: event.cardName,
      type_line: event.typeLine,
      oracle_text: event.oracleText,
      keywords: event.keywords,
    }
    if (!ctrlSeat || !snap || !creatureSpellSharesNoTypeWithFieldOrGraveyard(seats, turnState, ctrlSeat, snap, deriveCardCharacteristics)) return false
  }
  // P6.3F: Feather, the Redeemed (#38) — instant/sorcery spell you cast targeting a creature you control.
  if (definition.event.instantOrSorceryTargetingControllerCreature === true) {
    const stackObj = (turnState.stack ?? []).find((item) => item.id === event.stackObjectId)
    const snap = event.cardSnapshot ?? stackObj?.cardSnapshot ?? { type_line: event.typeLine }
    if (!snap || !/\b(?:Instant|Sorcery)\b/i.test(snap.type_line ?? '')) return false
    const targetIds = Array.isArray(event.spellTargetPermanentIds) && event.spellTargetPermanentIds.length > 0
      ? event.spellTargetPermanentIds
      : (stackObj?.targets ?? []).map((t) => t?.cardId).filter((id) => typeof id === 'string')
    const targetsYourCreature = targetIds.some((id) => {
      const found = findBattlefieldCard(seats, id)
      if (!found || found.seat.id !== definition.controllerSeatId) return false
      const ch = deriveCardCharacteristics(found.card, turnState.continuousEffects ?? [], seats, turnState)
      return isCreature(found.card, ch)
    })
    if (!targetsYourCreature) return false
  }
  // P6.4B trigger filters (#17, #24, #41, #53, #58, #76, #77).
  if ((definition.event.filterTeamworkPaid === true || definition.event.teamworkPaid === true) && event.teamworkPaid !== true) return false
  if ((definition.event.filterExcludeCopies === true || definition.event.excludeCopies === true) && (event.isSpellCopy === true || event.castFromCopy === true)) return false
  const minCreatureMana = definition.event.minCreatureManaSpent ?? definition.minCreatureManaSpent
  if (Number.isSafeInteger(minCreatureMana)
    && (Number.isSafeInteger(event.creatureManaSpent) ? event.creatureManaSpent : 0) < minCreatureMana) return false
  if ((definition.event.requireMatchingSnowMana === true || definition.requireMatchingSnowMana === true) && event.snowManaMatchesSpellColors !== true) return false
  // P6.3E: Surrak, Elusive Hunter — creature spell you control becomes target of opponent's spell or ability.
  if (definition.event.targetCreatureSpellController === 'controller') {
    if (event.targetSpellIsCreature !== true || event.targetSpellControllerSeatId !== definition.controllerSeatId) return false
  }
  // DF6: "whenever you cast a spell that targets ~": only the targets chosen as the spell is cast.
  if (definition.event.whileCasting === true && event.whileCasting !== true) return false
  // "Whenever you cast a Wizard spell" (SC1): the spell as cast.
  if (definition.event.spellCard && !matchesSpellCard(seats, turnState,
    { controllerSeatId: definition.controllerSeatId, sourceCardId: definition.sourceCardId },
    definition.event.spellCard, event)) return false
  // TG5: "a spell that targets a creature" (Repartee): a creature on the
  // battlefield among the spell's targets as it is cast.
  // TF3: 'controller', a creature the trigger's controller controls.
  if ((definition.event.spellTargetsCreature === true || definition.event.spellTargetsCreature === 'controller')
    && !(event.spellTargetCardIds ?? []).some((cardId) => {
      const target = findBattlefieldCard(seats, cardId)
      return target && (definition.event.spellTargetsCreature !== 'controller' || target.seat.id === definition.controllerSeatId)
        && /\bCreature\b/i.test(deriveCardCharacteristics(target.card, turnState.continuousEffects ?? [], seats, turnState).typeLine ?? '')
    })) return false
  // B17: "a spell that targets only this creature / only a single creature you control",
  // "if it targets one or more other permanents you control".
  if (definition.event.spellTargetsOnly !== undefined && !spellTargetsOnlyMatches(seats, turnState, definition, event)) return false
  if (definition.event.spellTargetsAny !== undefined && !spellTargetsAnyMatches(seats, turnState, definition, event)) return false
  if (definition.event.targetingStackKind !== undefined && !targetingStackKindMatches(turnState, definition, event)) return false
  if (definition.event.eventSpellSubtype?.length) {
    const typeLine = event.spellType ?? event.typeLine ?? ''
    const subtypes = typeLine.split(/\s+[—-]\s+/, 2)[1] ?? ''
    if (!definition.event.eventSpellSubtype.some((subtype) =>
      new RegExp(`(?:^|\\s)${subtype}(?:\\s|$)`, 'i').test(subtypes))) return false
  }
  if (definition.event.eventAdventureSpell === true
    && event.isAdventureSpell !== true
    && event.stackObjectSnapshot?.adventureSpell !== true) {
    return false
  }
  if (definition.event.eventSpellManaValueEqualsSourceCounters) {
    const source = findBattlefieldCard(seats, definition.sourceCardId)?.card
    if (!source || !Number.isSafeInteger(event.manaValue)
      || event.manaValue !== getCounterAmount(source, definition.event.eventSpellManaValueEqualsSourceCounters)) return false
  }
  if (definition.event.eventSpellNumberThisTurn !== undefined
    && event.spellNumberThisTurn !== definition.event.eventSpellNumberThisTurn) return false
  // TF3: "a spell other than your first spell each turn".
  if (Number.isSafeInteger(definition.event.eventSpellNumberAtLeast)
    && !(event.spellNumberThisTurn >= definition.event.eventSpellNumberAtLeast)) return false
  if (definition.event.targetCreature === true) {
    const target = findBattlefieldCard(seats, event.cardId)
    const characteristics = target
      ? deriveCardCharacteristics(target.card, turnState.continuousEffects ?? [], seats, turnState)
      : null
    if (!target || !isCreature(target.card, characteristics)) return false
  }
  // EK3: "whenever you expend N": the total the spell reached.
  if (Number.isSafeInteger(definition.event.expendAmount) && event.amount !== definition.event.expendAmount) return false
  if (definition.event.eventSpellFromHand === true
    && event.sourceZone !== 'hand') return false
  if (definition.event.eventSpellNotFromHand === true
    && event.sourceZone === 'hand') return false
  // TT1: "a spell from your (a) graveyard": the cast card left a graveyard
  // as it was cast; 'owner', its owner's (the caster's own) graveyard.
  if (definition.event.eventSpellFromGraveyard === 'any' || definition.event.eventSpellFromGraveyard === 'owner') {
    const owner = event.stackObjectSnapshot?.ownerSeatId
    if (!(event.leftGraveyardCardIds ?? []).includes(event.cardId)
      || definition.event.eventSpellFromGraveyard === 'owner' && owner !== event.seatId) return false
  }
  // R1A / D1: "a spell from exile" or "a land from exile" (`land-played`), "from your library": the zone the card
  // was cast/played from (castOriginZone / sourceZone) and, for a library, its owner.
  if (definition.event.eventSpellFromZone === 'exile'
    && event.castOriginZone !== 'exile'
    && !(event.type === 'land-played' && ['exile', 'landImpulse', 'ubaMask'].includes(event.sourceZone))) return false
  if (definition.event.eventSpellFromZone === 'hand' && (event.castOriginZone !== 'hand' || event.castOriginSeatId !== event.seatId)) return false
  if (definition.event.eventSpellFromZone === 'yourLibrary' && (event.castOriginZone !== 'library'
    || event.castOriginSeatId !== event.seatId)) return false
  // TT1: "a creature spell that has an Adventure" ("an Adventure spell" is
  // the eventAdventureSpell filter above).
  if (definition.event.eventSpellHasAdventure === true
    && !(event.stackObjectSnapshot?.cardSnapshot?.card_faces ?? []).some((face) =>
      /\bAdventure\b/.test(String(face?.type_line ?? '').split(/\s+[—-]\s+/)[1] ?? ''))) return false
  if (definition.event.targetYourCreature === true) {
    const tgt = typeof event.targetCardId === 'string' ? findBattlefieldCard(seats, event.targetCardId) : null
    if (!tgt || tgt.seat.id !== definition.controllerSeatId) return false
    const chars = deriveCardCharacteristics(tgt.card, turnState.continuousEffects ?? [], seats, turnState)
    if (!isCreature(tgt.card, chars)) return false
  }
  if (definition.event.backupAbility === true && event.isBackupAbility !== true) return false
  if (definition.event.notManaAbility === true && event.isManaAbility === true) return false
  if (definition.event.paidLife === true && !(Number.isSafeInteger(event.lifePaid) && event.lifePaid > 0)) return false
  if (typeof definition.event.spellHasKeyword === 'string') {
    const kwLower = definition.event.spellHasKeyword.toLocaleLowerCase('en')
    const kws = event.stackObjectSnapshot?.cardSnapshot?.keywords ?? event.keywords ?? []
    const hasKw = Array.isArray(kws) && kws.some((k) => typeof k === 'string' && k.toLocaleLowerCase('en') === kwLower)
    if (!hasKw) return false
  }
  if (definition.event.targetYouOrYourPermanent === true) {
    const targetsYou = event.targetSeatId === definition.controllerSeatId
    const targetsYourPerm = typeof event.targetCardId === 'string' && findBattlefieldCard(seats, event.targetCardId)?.seat.id === definition.controllerSeatId
    if (!targetsYou && !targetsYourPerm) return false
  }
  if (definition.event.originExile === true) {
    const origin = event.castOriginZone ?? event.castFromZone ?? event.fromZone ?? event.sourceZone
    if (origin !== 'exile' && origin !== 'landImpulse' && origin !== 'ubaMask') return false
  }
  if (definition.event.originNotHand === true) {
    const origin = event.castOriginZone ?? event.castFromZone ?? event.fromZone ?? event.sourceZone
    if (!origin || origin === 'hand') return false
  }
  if (definition.event.counteredByController === true) {
    const meta = getCounteredSpellMeta(event)
    const counterer = meta?.counteredBySeatId ?? event.counteredBySeatId
    if (counterer !== definition.controllerSeatId) return false
  }
  if (definition.event.dragonCreatureFromGraveyard === true || definition.filterDragonCreatureFromGraveyard === true) {
    const origin = event.castOriginZone ?? event.castFromZone ?? event.fromZone ?? event.sourceZone
    if (!['graveyard', 'graveyardPermission', 'escape', 'flashback'].includes(origin)) return false
    const tl = String(event.spellType ?? event.stackObjectSnapshot?.cardSnapshot?.type_line ?? '')
    const isDragon = /\bDragon\b/i.test(tl)
      || (event.stackObjectSnapshot?.cardSnapshot?.keywords ?? []).some((k) => typeof k === 'string' && k.toLowerCase() === 'changeling')
    if (!/\bCreature\b/i.test(tl) || !isDragon) return false
  }
  if (definition.event.preparedSpell === true && event.isPreparedSpell !== true) return false
  if (definition.event.modalSpell === true && event.isModalSpell !== true) return false
  if (definition.event.treasureManaSpent === true && event.treasureManaSpent !== true && !(event.manaSpent?.treasure > 0)) return false
  if (definition.event.originGraveyard === true) {
    const origin = event.castOriginZone ?? event.castFromZone ?? event.fromZone ?? event.sourceZone
    if (!['graveyard', 'graveyardPermission', 'escape', 'flashback', 'jumpStart', 'retrace', 'aftermath', 'harmonize', 'beamMeUp', 'disturb', 'mayhem'].includes(origin)) return false
  }
  if (definition.event.fromCraftActivation === true) {
    if (event.fromCraftActivation !== true || event.craftControllerSeatId !== definition.controllerSeatId) return false
  }
  if (definition.event.firstSpellByCasterThisTurn === true) {
    const casterId = event.seatId
    const castCount = (turnState.spellsCastThisTurn ?? []).filter((e) => e.seatId === casterId).length
    if (castCount !== 1) return false
  }
  if (definition.event.p64dSingleTargetSpell === true) {
    const stackObj = (turnState?.stack ?? []).find((s) => s.id === event.stackObjectId) ?? event.stackObjectSnapshot
    const targets = Array.isArray(stackObj?.targets) ? stackObj.targets : []
    if (targets.length !== 1) return false
  }
  if (Number.isSafeInteger(definition.event.p64dSpellMinMv)) {
    const mv = Number.isSafeInteger(event.manaValue) ? event.manaValue : (event.stackObjectSnapshot?.cardSnapshot?.cmc ?? 0)
    if (mv < definition.event.p64dSpellMinMv) return false
  }
  if (definition.event.p64dSpellTargetsCreatureYouControl === true) {
    const stackObj = (turnState?.stack ?? []).find((s) => s.id === event.stackObjectId) ?? event.stackObjectSnapshot
    const targets = Array.isArray(stackObj?.targets) ? stackObj.targets : []
    const hitsYourCreature = targets.some((t) => {
      if (typeof t?.cardId !== 'string') return false
      const found = findBattlefieldCard(seats, t.cardId)
      if (!found || found.seat.id !== definition.controllerSeatId) return false
      const ch = deriveCardCharacteristics(found.card, turnState.continuousEffects ?? [], seats, turnState)
      return isCreature(found.card, ch)
    })
    if (!hitsYourCreature) return false
  }
  if (definition.event.p64eFirstInstantOrSorceryForSeat === true || definition.p64eFirstInstantOrSorceryForSeat === true) {
    if (event.instantSorceryCastNumberForSeat !== 1) return false
  }
  if (definition.event.p65bNoManaSpent === true || definition.p65bNoManaSpent === true) {
    const spentTotal = Number.isSafeInteger(event.manaSpent) ? event.manaSpent
      : event.manaSpent && typeof event.manaSpent === 'object'
        ? Object.values(event.manaSpent).reduce((s, v) => s + (Number.isSafeInteger(v) ? v : 0), 0)
        : 0
    if (spentTotal > 0) return false
  }
  if (definition.event.p65dOtherCreatureTargetedByLabyrinth === true || definition.p65dOtherCreatureTargetedByLabyrinth === true) {
    if (typeof event.targetCardId !== 'string' || event.targetCardId === definition.sourceCardId) return false
    const target = findBattlefieldCard(seats, event.targetCardId)
    if (!target) return false
    const targetCh = deriveCardCharacteristics(target.card, turnState.continuousEffects ?? [], seats, turnState)
    if (!isCreature(target.card, targetCh)) return false
    const srcEntry = typeof event.cardId === 'string' ? findBattlefieldCard(seats, event.cardId) : null
    const srcCard = srcEntry?.card ?? (turnState.lastKnownInformation ?? []).findLast((e) => e.cardId === event.cardId)?.card
    const srcSeatId = srcEntry?.seat?.id ?? event.seatId
    if (!srcCard || srcSeatId !== definition.controllerSeatId) return false
    const srcCh = srcEntry ? deriveCardCharacteristics(srcCard, turnState.continuousEffects ?? [], seats, turnState) : null
    const srcName = String(srcCh?.name ?? srcCard.name ?? '').trim()
    const srcTl = String(srcCh?.typeLine ?? srcCard.type_line ?? '')
    if (srcName !== 'Labyrinth of Skophos' || !/\bLand\b/i.test(srcTl)) return false
  }
  if (definition.event.p65dPermanentSpellWithX === true || definition.p65dPermanentSpellWithX === true) {
    const snap = event.cardSnapshot ?? (turnState.stack ?? []).find((s) => s.id === event.stackObjectId)?.cardSnapshot
    const tl = String(snap?.type_line ?? event.typeLine ?? '').split('//', 1)[0].split(/\s+[—-]\s+/, 1)[0]
    const mc = String(snap?.mana_cost ?? snap?.card_faces?.[0]?.mana_cost ?? '')
    if (!/\b(?:Artifact|Battle|Creature|Enchantment|Land|Planeswalker)\b/i.test(tl) || !/\{X\}/i.test(mc)) return false
  }
  if (definition.event.p65dInstantOrSorceryWithX === true || definition.p65dInstantOrSorceryWithX === true) {
    const snap = event.cardSnapshot ?? (turnState.stack ?? []).find((s) => s.id === event.stackObjectId)?.cardSnapshot
    const tl = String(snap?.type_line ?? event.typeLine ?? '').split('//', 1)[0].split(/\s+[—-]\s+/, 1)[0]
    const mc = String(snap?.mana_cost ?? snap?.card_faces?.[0]?.mana_cost ?? '')
    if (!/\b(?:Instant|Sorcery)\b/i.test(tl) || !/\{X\}/i.test(mc)) return false
  }
  if (definition.event.p65dActivatedAbilityWithX === true || definition.p65dActivatedAbilityWithX === true) {
    if (event.hasXInCost !== true) return false
  }
  if (definition.event.p64eYourCreatureTargetedByActivatedAbility === true || definition.p64eYourCreatureTargetedByActivatedAbility === true) {
    if (event.abilityKind && event.abilityKind !== 'activatedAbility') return false
    const target = typeof event.targetCardId === 'string' ? findBattlefieldCard(seats, event.targetCardId) : null
    if (!target || target.seat.id !== definition.controllerSeatId) return false
    const ch = deriveCardCharacteristics(target.card, turnState.continuousEffects ?? [], seats, turnState)
    if (!isCreature(target.card, ch)) return false
  }
  if (definition.event.p64eIncrementManaGtSourcePt === true || definition.p64eIncrementManaGtSourcePt === true) {
    const src = findBattlefieldCard(seats, definition.sourceCardId)
    if (!src) return false
    const ch = deriveCardCharacteristics(src.card, turnState.continuousEffects ?? [], seats, turnState)
    const spent = Number.isSafeInteger(event.manaSpent) ? event.manaSpent : 0
    const p = Number.isSafeInteger(ch?.power) ? ch.power : 0
    const t = Number.isSafeInteger(ch?.toughness) ? ch.toughness : 0
    if (!(spent > p || spent > t)) return false
  }
  if (definition.event.p64eOriginExile === true || definition.p64eOriginExile === true) {
    const origin = event.originZone ?? event.castOriginZone ?? event.sourceZone
    if (!['exile', 'landImpulse', 'ubaMask', 'foretell', 'warp', 'adventure', 'plot', 'suspend'].includes(origin)) return false
  }
  if (definition.event.p65cActivatedTargetingCreatureOrPlayer === true || definition.p65cActivatedTargetingCreatureOrPlayer === true) {
    const stackObj = typeof event.stackObjectId === 'string'
      ? (turnState?.stack ?? []).find((s) => s.id === event.stackObjectId)
      : null
    if (stackObj && stackObj.kind !== 'activatedAbility') return false
    if (!stackObj && event.stackObjectKind && event.stackObjectKind !== 'activatedAbility') return false
    const isPlayerTarget = Number.isSafeInteger(event.targetSeatId)
    const targetPerm = typeof event.targetCardId === 'string' ? findBattlefieldCard(seats, event.targetCardId) : null
    const targetIsCreature = Boolean(targetPerm && isCreature(targetPerm.card,
      deriveCardCharacteristics(targetPerm.card, turnState?.continuousEffects ?? [], seats, turnState)))
    if (!isPlayerTarget && !targetIsCreature) return false
  }
  if (definition.event.p65cSingleTargetOnly === true || definition.p65cSingleTargetOnly === true) {
    const stackObj = (turnState?.stack ?? []).find((s) => s.id === event.stackObjectId)
    const targets = stackObj?.targets ?? []
    const distinctTargets = new Set(targets.map((t) => (typeof t.cardId === 'string' ? `c:${t.cardId}` : Number.isSafeInteger(t.seatId) ? `s:${t.seatId}` : null)).filter(Boolean))
    if (distinctTargets.size !== 1) return false
  }
  if (definition.event.p65fFirstNoncreatureSpellOfTurn === true || definition.p65fFirstNoncreatureSpellOfTurn === true) {
    if (event.p65fFirstNoncreatureSpellOfTurn !== true && getGlobalNoncreatureSpellsCastThisTurn(turnState) !== 1) return false
  }
  if (definition.event.p64eTargetsYourCreaturesOrVehicles === true || definition.p64eTargetsYourCreaturesOrVehicles === true) {
    const tIds = [...new Set([
      ...(typeof event.targetCardId === 'string' ? [event.targetCardId] : []),
      ...(Array.isArray(event.targetCardIds) ? event.targetCardIds : []),
    ])]
    const matchingCount = tIds.filter((id) => {
      const f = findBattlefieldCard(seats, id)
      if (!f || f.seat.id !== definition.controllerSeatId) return false
      const ch = deriveCardCharacteristics(f.card, turnState.continuousEffects ?? [], seats, turnState)
      return isCreature(f.card, ch) || /\bVehicle\b/i.test(String(ch?.typeLine ?? f.card.type_line ?? ''))
    }).length
    if (matchingCount <= 0) return false
    event.p64eTargetedYourCreaturesOrVehiclesCount = matchingCount
  }
  if (definition.event.eventManaValueMatchesSourceImprint === true) {
    const source = findBattlefieldCard(seats, definition.sourceCardId)?.card
    const matchesManaValue = Number.isSafeInteger(event.manaValue)
      && event.manaValue === source?.imprintedCardManaValue
    const matchesColor = (event.spellColors ?? []).some((color) =>
      source?.imprintedCardColors?.includes(color))
    if (!source || !matchesManaValue && !matchesColor) return false
  }
  if (definition.event.eventSpellType === 'instantOrSorcery'
    && !/\b(?:Instant|Sorcery)\b/i.test(event.spellType ?? event.typeLine ?? '')) return false
  if (definition.event.eventSpellSubtypeMatchesSourceChosenType === true) {
    const source = findBattlefieldCard(seats, definition.sourceCardId)?.card
    const [spellTypes = '', spellSubtypes = ''] =
      (event.typeLine ?? '').split(/\s+[—-]\s+/, 2)
    if (!source?.chosenCreatureType
      || !/\bCreature\b/i.test(spellTypes)
      || !spellSubtypes.split(/\s+/).some((subtype) =>
        subtype.toLocaleLowerCase('en')
          === source.chosenCreatureType.toLocaleLowerCase('en'))) return false
  }
  if (definition.event.spellType === 'instant-or-sorcery'
    && !/\b(?:Instant|Sorcery)\b/i.test(event.spellType ?? '')) return false
  if (definition.event.spellType === 'artifact-creature'
    && (!/\bArtifact\b/i.test(event.spellType ?? '')
      || !/\bCreature\b/i.test(event.spellType ?? ''))) return false
  if (definition.event.spellType === 'creature'
    && !/\bCreature\b/i.test(event.spellType ?? '')) return false
  if (definition.event.spellType === 'noncreature'
    && /\bCreature\b/i.test(event.spellType ?? '')) return false
  if (definition.event.spellType === 'artifact'
    && !/\bArtifact\b/i.test(event.spellType ?? '')) return false
  // Historic: an artifact, a legendary card or a Saga (TS1).
  if (definition.event.spellType === 'historic'
    && !/\b(?:Artifact|Legendary|Saga)\b/i.test(event.spellType ?? '')) return false
  if (definition.event.spellType === 'instant'
    && !/\bInstant\b/i.test(event.spellType ?? '')) return false
  if (definition.event.spellType === 'aura'
    && !/\bAura\b/i.test(event.spellType ?? '')) return false
  // A cast carries the spell's derived colors, which are letters ('R'); the
  // filters name them ('red').
  if (definition.event.spellColor
    && !event.spellColors?.some((color) => spellColorName(color) === definition.event.spellColor)) return false
  if (definition.event.spellMatchesChosenColors === true) {
    const source = findBattlefieldCard(seats, definition.sourceCardId)?.card
    const chosenColors = Array.isArray(source?.chosenColors) ? source.chosenColors : []
    state.matchingChosenColorCount = chosenColors.filter((color) =>
      event.spellColors?.some((spellColor) => spellColorName(spellColor) === color)).length
    if (state.matchingChosenColorCount === 0) return false
  }
  if (definition.event.sourceWasKicked === true
    && findBattlefieldCard(seats, event.cardId)?.card.kickerPaid !== true) return false
  // TF2: "whenever you cast a kicked spell" (kicker or multikicker paid).
  if (definition.event.spellKicked === true && !spellWasKicked(event.stackObjectSnapshot)) return false
  if (definition.event.multicoloredSpell === true
    && (!Array.isArray(event.spellColors) || event.spellColors.length < 2)) return false
  if (definition.event.spellHasXCost === true && event.spellHasXCost !== true) return false
  if (definition.event.colorlessSpell === true
    && (!Array.isArray(event.spellColors) || event.spellColors.length !== 0)) return false
  if (definition.event.coloredSpell === true
    && (!Array.isArray(event.spellColors) || event.spellColors.length === 0)) return false
  if (definition.event.manaColor
    && !event.manaColors?.includes(definition.event.manaColor)) return false
  if (definition.event.manaSubtype
    && !event.typeLine?.split(/\s+[—-]\s+/, 2)[1]?.split(/\s+/)
      .some((subtype) => subtype.toLocaleLowerCase('en')
        === definition.event.manaSubtype.toLocaleLowerCase('en'))) return false
  if (definition.event.basicLandSource === true && event.isBasicLand !== true) return false
  if (definition.requires.landAbility === true && event.isLandAbility !== true) return false
  if (definition.event.spellController === 'controller'
    && event.seatId !== definition.controllerSeatId) return false
  // Stateful per-turn tracking check runs after stateless spell predicates.
  if (definition.event.alaniaFirstCast === true) {
    const snap = event.stackObjectSnapshot?.cardSnapshot ?? { id: event.cardId, type_line: event.spellType ?? event.typeLine ?? '' }
    const flags = noteFirstSpellTypeCastThisTurn(turnState, event.seatId, snap, event.stackObjectId ?? `${turnState.turnNumber}:${event.cardId}:${(turnState.spellsCastThisTurn ?? []).length}`)
    const matched = flags.firstInstant || flags.firstSorcery || (flags.firstOtter && event.cardId !== definition.sourceCardId)
    if (!matched) return false
  }
  return true
}
