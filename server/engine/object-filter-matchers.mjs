// Per-field dispatch table for matchesObject (O(|filter|) checks per candidate).

import { cardHasRule, getCardRuleDefinition, isOriginallyPrintedInAntiquities, isOriginallyPrintedInArabianNights } from '../card-rules.mjs'
import { spellFaceKind } from '../faces/spell-faces.mjs'
import { deriveCardCharacteristics, findBattlefieldCard, isSeatCommanderCard, sharesCreatureType } from '../rules-characteristics.mjs'
import { canAuraEnchantCreature } from '../rules-permanents.mjs'
import { canSacrificePermanentForRules } from '../rules-state.mjs'
import { ringBearerSeatId } from '../rules-state/ring-tempts.mjs'
import { getCounterAmount } from '../rules-state/rules-counters.mjs'
import { isLegalTarget } from '../rules-targeting.mjs'
import { enchantedPlayerSeatId } from './auras.mjs'
import { lastAttackOf } from './combat-restrictions.mjs'
import { craftMaterialsOf } from './craft.mjs'
import {
  cardDealtDamageThisTurn,
  cardWasDealtDamageBySpecThisTurn,
  cardWasDealtExcessDamageThisTurn,
  getDamageEventsThisTurn,
  saddledSourceThisTurn,
  wasMilledThisTurn,
  wasPutIntoGraveyardFromLibraryThisTurn,
} from './damage-history.mjs'
import { opponentsProhibitSacrificeOnly, wasPutIntoGraveyardThisCombat } from './domains/choices-and-players.mjs'
import { couldHaveAttackedThisTurn, wasTappedForSourceAbilitiesThisTurn } from './domains/combat-runtime.mjs'
import { cardsShareListedType } from './domains/combat-statics.mjs'
import { matchesGraveyardNameAlias } from './domains/zone-and-target-rules.mjs'
import { isExiledWithObject } from './exile-and-escape-helpers.mjs'
import {
  cardTypesIn,
  cardTypesOfObject,
  characteristicsFor,
  currentName,
  matchesObject,
  matchesStatCompare,
} from './filters.mjs'
import {
  attachedControllerSeatId,
  currentManaValue,
  hasPrintedAbilities,
  isFaceDownPermanent,
  paidCardTypes,
  printedManaCost,
} from './object-characteristics.mjs'
import { hasCardName, OBJECT_FILTER_COMBAT_AND_STATE_MATCHERS, sourcePermanent } from './object-filter-combat-and-state.mjs'
import { compareNumber, matchesPlayer } from './player-filters.mjs'
import { isReturnedSource, objectNowOrLast } from './source-object.mjs'

function compareBound(value, statBound, ctx) {
  const bound = ctx.bindings?.[statBound.binding]?.value
  return Number.isSafeInteger(bound) && compareNumber(value, { [statBound.compare]: bound })
}

// TZ4: a card with this id in any zone (battlefield, hand, graveyard, exile, library), or null.
function cardAnywhere(ctx, cardId) {
  for (const seat of ctx.seats ?? []) {
    for (const zone of ['battlefieldCards', 'handCards', 'graveyardCards', 'exileCards', 'mainDeck']) {
      const found = (seat[zone] ?? []).find((item) => item.id === cardId)
      if (found) return found
    }
  }
  return null
}

// RV45S: the card of a bound object: one that left the battlefield (a Clone) as it last existed there, not as it is in its new zone.
function boundObjectCard(ctx, bound) {
  const exits = bound.leftExits ?? bound.exits
  const { live, known } = Number.isSafeInteger(exits) ? objectNowOrLast(ctx, { id: bound.cardId, battlefieldExits: exits }) : {}
  return live ?? known?.card ?? cardAnywhere(ctx, bound.cardId)
}

// CQ4: the card has the name bound to `binding` (a chooseName's { value }),
// case-insensitively, by its full name or its front face's name.
function hasBoundName(ctx, card, binding) {
  const bound = [ctx.bindings?.[binding]].flat()[0]
  return typeof bound?.value === 'string' && hasCardName(card, bound.value)
}

// RV43 (202.3e): a spell's mana value counts the X announced for it (`announcedX`, rules-targeting sourceWithAnnouncedX).
function manaValueWithX(card) {
  const printed = currentManaValue(card)
  return Number.isSafeInteger(card.announcedX) ? printed + card.announcedX * (String(card.mana_cost ?? '').match(/\{X\}/g)?.length ?? 0) : printed
}

export const OBJECT_FILTER_MATCHERS = Object.assign(Object.create(null), {
  anyOf: (ctx, card, seat, value) => !value || value.some((candidate) => matchesObject(ctx, card, seat, candidate)),
  allOf: (ctx, card, seat, value) => !value || value.every((entry) => matchesObject(ctx, card, seat, entry)),
  not: (ctx, card, seat, value) => !value || !matchesObject(ctx, card, seat, value),
  controller(ctx, _card, seat, value) {
    const controllerSeatId = ctx.stackObject?.controllerSeatId
    if (value === 'you' && seat.id !== controllerSeatId) return false
    if (value === 'opponents' && (seat.id === controllerSeatId || seat.isEliminated)) return false
    if (value?.chosenPlayer === true && seat.id !== sourcePermanent(ctx)?.chosenOpponentSeatId) return false
    if (value === 'active' && seat.id !== ctx.turnState?.activeSeatId) return false
    if (value === 'defending'
      && !(ctx.turnState?.attackers ?? []).some((attacker) => attacker.defenderSeatId === seat.id)) return false
    if (value === 'sourceDefending'
      && lastAttackOf(ctx.turnState, ctx.stackObject?.sourceCardId)?.defenderSeatId !== seat.id) return false
    if (value?.seat !== undefined && seat.id !== value.seat) return false
    if (value?.binding !== undefined && seat.id !== ctx.bindings?.[value.binding]?.seatId) return false
    if (value?.where !== undefined && !matchesPlayer(ctx, seat, value.where)) return false
    if (value === 'enchantedPlayer' && seat.id !== enchantedPlayerSeatId(ctx)) return false
    if (value === 'attachedController' && seat.id !== attachedControllerSeatId(ctx)) return false
    return true
  },
  sameNameAsAnother(ctx, card, _seat, value) {
    if (value !== true) return true
    const name = currentName(card)
    return Boolean(name) && ctx.seats.some((owner) => (owner.battlefieldCards ?? []).some((other) => other.id !== card.id && currentName(other) === name))
  },
  sameNameAsSource(ctx, card, _seat, value) {
    if (value !== true) return true
    const sourceId = ctx.stackObject?.sourceCardId
    const source = (ctx.seats ?? []).flatMap((s) => s.battlefieldCards ?? []).find((entry) => entry.id === sourceId)
      ?? (ctx.stackObject?.cardSnapshot?.id === sourceId ? ctx.stackObject.cardSnapshot : null)
      // RV47: the source died in the same event (combat damage): as it last existed (603.10a).
      ?? (ctx.turnState?.lastKnownInformation ?? []).findLast((entry) => entry.cardId === sourceId && entry.card)?.card
    const name = currentName(card)
    return Boolean(source && name) && currentName(source) === name
  },
  wasAttachedToSource(ctx, card, _seat, value) {
    if (value !== true) return true
    const link = card.unattachedFromCardId
    const sourceId = ctx.stackObject?.sourceCardId
    const snapshot = ctx.stackObject?.cardSnapshot?.id === sourceId ? ctx.stackObject.cardSnapshot : null
    return Boolean(link) && link.cardId === sourceId && link.exits === (snapshot?.battlefieldExits ?? 0)
  },
  createdWithSource(ctx, card, _seat, value) {
    if (value !== true) return true
    const link = card.createdWithSource
    const sourceId = ctx.stackObject?.sourceCardId
    const snapshot = ctx.stackObject?.cardSnapshot?.id === sourceId ? ctx.stackObject.cardSnapshot : null
    const live = (ctx.seats ?? []).flatMap((s) => s.battlefieldCards ?? []).find((entry) => entry.id === sourceId)
    // The source as the ability saw it: its snapshot (a leave trigger: as it last existed) or the permanent.
    const exits = (snapshot ?? live)?.battlefieldExits ?? 0
    return Boolean(link) && link.cardId === sourceId && link.exits === exits
  },
  sameNameAsBound(ctx, card, _seat, value) {
    const name = currentName(card)
    // B26: with several bound cards, the name of any of them ("with different names" chosen one at a time).
    const named = [ctx.bindings?.[value]].flat()
      .map((bound) => (typeof bound?.cardId === 'string' ? boundObjectCard(ctx, bound) : null)).filter(Boolean)
    return Boolean(name) && named.some((other) => currentName(other) === name)
  },
  sameNameAsYourToken(ctx, card, _seat, value) {
    const name = currentName(card)
    const controllerSeatId = ctx.stackObject?.controllerSeatId
    const hit = Boolean(name) && ctx.seats.some((owner) => owner.id === controllerSeatId
      && (owner.battlefieldCards ?? []).some((other) => other.isToken === true && currentName(other) === name))
    return hit === value
  },
  historic(_ctx, card, _seat, value, state) {
    const typeLine = String(state.getChars().typeLine ?? card.type_line ?? '')
    return /\bArtifact\b|\bLegendary\b|\bSaga\b/.test(typeLine.split('//', 1)[0]) === value
  },
  attackingChosenPlayer(ctx, card, _seat, value) {
    if (value !== true) return true
    const chosenSeatId = sourcePermanent(ctx)?.chosenOpponentSeatId
    return Number.isSafeInteger(chosenSeatId)
      && (ctx.turnState?.attackers ?? []).some((attack) => attack.cardId === card.id && attack.defenderSeatId === chosenSeatId
        // Attacking the player, not a planeswalker or battle of theirs.
        && !attack.defenderCardId)
  },
  attackingPlayer(ctx, card, _seat, value) {
    const bound = ctx.bindings?.[value.binding]
    const targetSeatId = Array.isArray(bound) ? bound[0]?.seatId : bound?.seatId
    return Number.isSafeInteger(targetSeatId)
      && (ctx.turnState?.attackers ?? []).some((attack) => attack.cardId === card.id && attack.defenderSeatId === targetSeatId
        && !attack.defenderCardId)
  },
  another: (ctx, card, _seat, value) => value !== true || card.id !== ctx.stackObject.sourceCardId || isReturnedSource(ctx, card),
  isSource(ctx, card, _seat, value) {
    if (value !== true) return true
    if (card.id !== ctx.stackObject.sourceCardId) return false
    const snap = ctx.stackObject.cardSnapshot
    return !(snap?.id === ctx.stackObject.sourceCardId && (card.battlefieldExits ?? 0) !== (snap.battlefieldExits ?? 0))
  },
  hasAdventure(_ctx, card, _seat, value) {
    if (value !== true) return true
    return String(card.layout ?? '').toLowerCase() === 'adventure'
      || (card.card_faces ?? []).some((face) => /\bAdventure\b/.test(face?.type_line ?? ''))
  },
  damagedBySourceThisTurn(ctx, card, _seat, value) {
    if (value !== true) return true
    const sourceId = ctx.stackObject.sourceCardId
    const damageEvents = getDamageEventsThisTurn(ctx.turnState)
    if (damageEvents.length > 0) {
      const snap = ctx.stackObject.cardSnapshot
      const sourceExits = snap?.id === sourceId ? (snap.battlefieldExits ?? 0)
        : (findBattlefieldCard(ctx.seats, sourceId)?.card.battlefieldExits ?? 0)
      const onBattlefield = findBattlefieldCard(ctx.seats, card.id)?.card === card
      const targetExits = onBattlefield ? (card.battlefieldExits ?? 0) : Math.max(0, (card.battlefieldExits ?? 0) - 1)
      return cardWasDealtDamageBySpecThisTurn(ctx.turnState, card.id, { sourceCardId: sourceId, sourceExits, targetExits })
    }
    return (ctx.turnState?.damageSourceCardIdsByCardThisTurn?.[card.id] ?? []).includes(sourceId)
  },
  damagedByControllerThisTurn(ctx, card, _seat, value) {
    if (value !== true) return true
    const controllerSeatId = ctx.stackObject?.controllerSeatId
    const onBattlefield = findBattlefieldCard(ctx.seats, card.id)?.card === card
    const targetExits = onBattlefield ? (card.battlefieldExits ?? 0) : Math.max(0, (card.battlefieldExits ?? 0) - 1)
    return Number.isSafeInteger(controllerSeatId)
      && cardWasDealtDamageBySpecThisTurn(ctx.turnState, card.id, { sourceControllerSeatId: controllerSeatId, targetExits })
  },
  diedThisTurn(ctx, card, seat, value) {
    if (value !== true) return true
    return ctx.turnState?.turnHistory?.turnNumber === ctx.turnState?.turnNumber
      && (ctx.turnState.turnHistory.entries ?? []).some((entry) => entry.event === 'putIntoGraveyardFromBattlefield' && entry.cardId === card.id
        && /\bCreature\b/i.test(entry.typeLine ?? ''))
      && (seat.graveyardCards ?? []).some((entry) => entry.id === card.id)
      // RV42: the card that died, not one that has left the graveyard and come back from another zone since (400.7).
      && ['battlefield', undefined].includes((ctx.turnState.turnHistory.entries ?? [])
        .findLast((entry) => entry.event === 'putIntoGraveyard' && entry.cardId === card.id)?.from)
  },
  damagedByAttachedThisTurn(ctx, card, _seat, value) {
    if (value !== true) return true
    const attachedId = sourcePermanent(ctx)?.attachedToCardId
    return typeof attachedId === 'string' && (ctx.turnState?.damageSourceCardIdsByCardThisTurn?.[card.id] ?? []).includes(attachedId)
  },
  excludeCard: (_ctx, card, _seat, value) => !(card.id === value || Array.isArray(value) && value.includes(card.id)),
  sameNameAsCard(ctx, card, _seat, value) {
    const namedId = typeof value === 'string'
      ? value
      : [ctx.bindings?.[value.binding]].flat()[0]?.cardId
    const named = typeof namedId === 'string' ? cardAnywhere(ctx, namedId) : null
    const name = named ? currentName(named) : null
    return Boolean(name) && currentName(card) === name
  },
  canBeAttachedBy(ctx, card, seat, value) {
    const attachment = cardAnywhere(ctx, value)
    return !(attachment && /\bAura\b/i.test((attachment.type_line ?? '').split('//', 1)[0])
      && !canAuraEnchantCreature(attachment, { card, seat }, ctx.stackObject.controllerSeatId, ctx.seats, ctx.turnState))
  },
  doubleFaced: (_ctx, card, _seat, value) => (Array.isArray(card?.card_faces) && card.card_faces.length >= 2) === value,
  exiledWith: (_ctx, card, _seat, value) => card.exiledWithCardId === value,
  exiledWithSource: (ctx, card, _seat, value) => value !== true || isExiledWithObject(card, ctx.stackObject),
  assimilatedWithSource(ctx, card, _seat, value) {
    if (value !== true) return true
    const srcId = ctx.stackObject?.sourceCardId
    const srcExits = ctx.stackObject?.cardSnapshot?.id === srcId
      ? (ctx.stackObject.cardSnapshot.battlefieldExits ?? 0)
      : (findBattlefieldCard(ctx.seats, srcId)?.card?.battlefieldExits ?? 0)
    return typeof srcId === 'string' && card.assimilatedWithCardId === srcId
      && (!Number.isSafeInteger(card.assimilatedWithSourceExits) || card.assimilatedWithSourceExits === srcExits)
  },
  sharesCreatureTypeWithConvoker(ctx, card, _seat, value) {
    if (value !== true) return true
    const convokers = ctx.stackObject?.convokeTappedSnapshots ?? []
    const ch = deriveCardCharacteristics(card, ctx.turnState?.continuousEffects ?? [], ctx.seats, ctx.turnState)
    const typeLine = ch?.typeLine ?? card?.type_line ?? ''
    if (!/\bCreature\b/i.test(typeLine) || convokers.length === 0) return false
    const isChangeling = (ch?.keywords ?? card?.keywords ?? []).some((k) => typeof k === 'string' && k.toLocaleLowerCase('en') === 'changeling')
    const subPart = typeLine.split(/\s+[—-]\s+/)[1] ?? ''
    const mySubs = new Set(subPart.split(/\s+/).filter(Boolean).map((s) => s.toLocaleLowerCase('en')))
    return convokers.some((c) => (c.changeling ? (isChangeling || mySubs.size > 0) : (isChangeling ? c.subtypes.length > 0 : c.subtypes.some((s) => mySubs.has(s)))))
  },
  craftedIntoSource(ctx, card, _seat, value) {
    if (value !== true) return true
    return craftMaterialsOf(ctx.seats, ctx.seats.flatMap((owner) => owner.battlefieldCards ?? [])
      .find((permanent) => permanent.id === ctx.stackObject?.sourceCardId)).some((material) => material.id === card.id)
  },
  nameOfExiledWithSource(ctx, card, _seat, value) {
    if (value !== true) return true
    const name = currentName(card)
    return Boolean(name) && ctx.seats.some((owner) => (owner.exileCards ?? []).some((exiled) =>
      exiled.exiledWithCardId === ctx.stackObject?.sourceCardId && currentName(exiled) === name))
  },
  cardIds: (_ctx, card, _seat, value) => !value || value.includes(card.id),
  targetable: (ctx, card, _seat, value) => value !== true || isLegalTarget(ctx.seats, ctx.turnState, { cardId: card.id, requirePermanent: true },
      ctx.stackObject.controllerSeatId, ctx.stackObject.cardSnapshot),
  bound(ctx, card, _seat, value) {
    const bound = ctx.bindings?.[value]
    return (Array.isArray(bound) ? bound : [bound]).some((entry) => entry?.cardId === card.id)
  },
  notBound(ctx, card, _seat, value) {
    for (const name of Array.isArray(value) ? value : [value]) {
      const bound = ctx.bindings?.[name]
      if ((Array.isArray(bound) ? bound : [bound]).some((entry) => entry?.cardId === card.id)) return false
    }
    return true
  },
  token: (_ctx, card, _seat, value) => (card.isToken === true) === value,
  castForWarp: (_ctx, card, _seat, value) => value !== true || (Number.isSafeInteger(card.castForWarpExits) && card.castForWarpExits === (card.battlefieldExits ?? 0)),
  manaCostHasX: (_ctx, card, _seat, value) => value !== true || /\{X\}/.test(printedManaCost(card)),
  commander(ctx, card, _seat, value) {
    if (typeof value !== 'boolean') return true
    return ctx.seats.some((owner) => isSeatCommanderCard(owner, card)) === value
  },
  sharesCreatureTypeWithAll(ctx, card, _seat, value) {
    const bound = ctx.bindings?.[value]
    const entries = Array.isArray(bound) ? bound : []
    const subtypes = ((card.type_line ?? '').split('—', 2)[1] ?? '').split(/\s+/).filter(Boolean)
      .map((subtype) => subtype.toLocaleLowerCase('en'))
    return entries.length > 0 && subtypes.some((subtype) => entries.every((entry) =>
      Array.isArray(entry?.creatureTypes) && entry.creatureTypes.some((type) =>
        String(type).toLocaleLowerCase('en') === subtype)))
  },
  hasChosenCreatureType(ctx, card, _seat, value, state) {
    const chosen = ctx.stackObject?.cardSnapshot?.chosenCreatureType
      ?? (ctx.seats ?? []).flatMap((s) => s.battlefieldCards ?? []).find((p) => p.id === ctx.stackObject?.sourceCardId)?.chosenCreatureType
    const ch = state.getChars()
    const typeLine = String(ch.typeLine ?? card.type_line ?? '')
    const isChangeling = /\bCreature\b|\bKindred\b|\bTribal\b/i.test(typeLine.split(/\s+[—-]\s+/, 1)[0])
      && (ch.allCreatureTypes === true || (ch.keywords ?? []).some((kw) => typeof kw === 'string' && kw.toLocaleLowerCase('en') === 'changeling'))
    const subtypes = ` ${(typeLine.split(/[—-]/, 2)[1] ?? '').toLocaleLowerCase('en')} `
    const has = typeof chosen === 'string' && (isChangeling || subtypes.includes(` ${chosen.toLocaleLowerCase('en')} `))
    return has === value
  },
  paired: (_ctx, card, _seat, value) => (card.pairedCardId !== undefined) === value,
  inSourcePair(ctx, card, _seat, value) {
    const source = ctx.seats.flatMap((owner) => (owner.battlefieldCards ?? []).map((permanent) => ({ permanent, owner })))
      .find((entry) => entry.permanent.id === ctx.stackObject.sourceCardId)
    const partnerId = source?.permanent.pairedCardId
    const partner = typeof partnerId === 'string' ? (source.owner.battlefieldCards ?? []).find((permanent) =>
      permanent.id === partnerId && permanent.pairedCardId === source.permanent.id) : undefined
    const inPair = Boolean(partner) && (card.id === source.permanent.id || card.id === partner.id)
    return inPair === value
  },
  pairedWith(ctx, card, seat, value) {
    const targetEntry = ctx.seats.flatMap((owner) => (owner.battlefieldCards ?? []).map((permanent) => ({ permanent, owner })))
      .find((entry) => entry.permanent.id === value)
    const partnerId = targetEntry?.permanent.pairedCardId
    return Boolean(targetEntry) && typeof partnerId === 'string' && seat?.id === targetEntry.owner.id
      && card.id === partnerId && card.pairedCardId === targetEntry.permanent.id
  },
  tappedToPaySourceAbilitiesThisTurn: (ctx, card, _seat, value) => value !== true || wasTappedForSourceAbilitiesThisTurn(ctx, card),
  bandedWithSource(ctx, card, _seat, value) {
    if (value !== true) return true
    const sourceId = ctx.stackObject?.sourceCardId
    const attackers = ctx.turnState?.attackers ?? []
    const sourceAttack = attackers.find((entry) => entry.cardId === sourceId && typeof entry.bandId === 'string')
    const cardAttack = attackers.find((entry) => entry.cardId === card.id)
    return Boolean(sourceAttack && cardAttack) && card.id !== sourceId && cardAttack.bandId === sourceAttack.bandId
  },
  blockingAttackerFrom(ctx, card, _seat, value) {
    const bound = ctx.bindings?.[value]
    const attackerId = (Array.isArray(bound) ? bound[0] : bound)?.cardId
    return typeof attackerId === 'string'
      && (ctx.turnState?.blockers ?? []).some((entry) => entry.cardId === card.id && entry.attackerId === attackerId)
  },
  couldHaveAttackedThisTurn: (ctx, card, _seat, value) => value !== true || couldHaveAttackedThisTurn(ctx.turnState, card.id),
  ringBearer: (ctx, card, seat, value) => (ringBearerSeatId(ctx.seats, ctx.turnState, card.id) === seat?.id) === value,
  saddled: (ctx, card, _seat, value) => (card.saddledTurnNumber === ctx.turnState.turnNumber) === value,
  saddledSource: (ctx, card, _seat, value) => value !== true || saddledSourceThisTurn(ctx, card),
  owner(ctx, card, seat, value) {
    const controllerSeatId = ctx.stackObject?.controllerSeatId
    if (value === 'you' && card.ownerSeatId !== controllerSeatId) return false
    if (value === 'enchantedPlayer') {
      const aura = ctx.seats.flatMap((entry) => entry.battlefieldCards ?? []).find((permanent) => permanent.id === ctx.stackObject?.sourceCardId)
      if (!Number.isSafeInteger(aura?.attachedToSeatId) || (Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : seat?.id) !== aura.attachedToSeatId) return false
    }
    if (value === 'opponents'
      && (Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : seat?.id) === controllerSeatId) return false
    return true
  },
  putIntoGraveyardFromBattlefieldThisTurn(ctx, card, _seat, value) {
    if (value !== true) return true
    // The list is reset as events of a new turn are tracked; a list from an earlier turn counts as empty.
    return ctx.turnState?.graveyardTrackingTurnNumber === ctx.turnState?.turnNumber
      && (ctx.turnState?.cardsPutIntoGraveyardFromBattlefieldThisTurn ?? []).includes(card.id)
  },
  milledThisTurn: (ctx, card, _seat, value) => value !== true || wasMilledThisTurn(ctx.turnState, card.id),
  notPutIntoGraveyardThisCombat: (ctx, card, _seat, value) => value !== true || !wasPutIntoGraveyardThisCombat(ctx.turnState, card.id),
  putIntoGraveyardThisTurn(ctx, card, _seat, value) {
    if (value === true) {
      const inLegacyList = ctx.turnState?.graveyardAnyTrackingTurnNumber === ctx.turnState?.turnNumber
        && (ctx.turnState?.cardsPutIntoGraveyardThisTurn ?? []).includes(card.id)
      const inHistory = ctx.turnState?.turnHistory?.turnNumber === ctx.turnState?.turnNumber
        && (ctx.turnState.turnHistory.entries ?? []).some((entry) => entry.event === 'putIntoGraveyard' && entry.cardId === card.id)
      return inLegacyList || inHistory
    }
    if (value && typeof value === 'object') {
      const { from, notFrom } = value
      const allowed = from === undefined ? null : new Set(Array.isArray(from) ? from : [from])
      const entries = ctx.turnState?.turnHistory?.turnNumber === ctx.turnState?.turnNumber
        ? (ctx.turnState.turnHistory.entries ?? []) : []
      return entries.some((entry) => entry.event === 'putIntoGraveyard' && entry.cardId === card.id
        && (!allowed || allowed.has(entry.from))
        && (notFrom === undefined || (typeof entry.from === 'string' && entry.from !== notFrom)))
        // A7: a mill's moves are recorded beside the history (server/engine/milled-history.mjs).
        || ((!allowed || allowed.has('library')) && notFrom !== 'library' && wasPutIntoGraveyardFromLibraryThisTurn(ctx.turnState, card.id))
    }
    return true
  },
  ownerBinding: (ctx, card, seat, value) => (card.ownerSeatId ?? seat.id) === ctx.bindings?.[value]?.seatId,
  statBound(ctx, card, _seat, value, state) {
    if (value?.stat === 'manaValue') return compareBound(currentManaValue(card), value, ctx)
    if (value?.stat === 'power' || value?.stat === 'toughness') {
      const statValue = state.getChars()[value.stat]
      return Number.isSafeInteger(statValue) && compareBound(statValue, value, ctx)
    }
    return true
  },
  statCompare: (ctx, card, seat, value) => !value || matchesStatCompare(ctx, card, value, seat),
  wordy: (_ctx, card, _seat, value) => value !== true || (() => {
    const raw = String(card.oracle_text ?? card.card_faces?.[0]?.oracle_text ?? '')
    const rules = raw.replace(/\([^)]*\)/g, '').trim()
    if (!rules) return false
    const paragraphs = rules.split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
    const estimatedLines = paragraphs.reduce((sum, p) => sum + Math.max(1, Math.ceil(p.length / 45)), 0)
    return estimatedLines >= 4
  })(),
  oracleMentions: (_ctx, card, _seat, value) => {
    if (!Array.isArray(value) || value.length === 0) return true
    const raw = String(card.oracle_text ?? (card.card_faces ?? []).map((face) => face?.oracle_text ?? '').join('\n'))
    const rules = raw.replace(/\([^)]*\)/g, '')
    return value.some((term) => new RegExp(`\\b${String(term).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}s?\\b`, 'i').test(rules))
  },
  controllerPlanarChoice: (ctx, _card, seat, value) => {
    if (!seat || !Number.isSafeInteger(seat.id)) return false
    return ctx.turnState?.planarPlayerChoices?.[seat.id] === value
  },
  rarities: (_ctx, card, _seat, value) => {
    if (!Array.isArray(value) || value.length === 0) return true
    const r = String(card?.rarity ?? '').toLocaleLowerCase('en')
    return r.length > 0 && value.includes(r)
  },
  hasReminderText: (_ctx, card, _seat, value) => {
    const raw = String(card?.oracle_text ?? (card?.card_faces ?? []).map((f) => f?.oracle_text ?? '').join('\n'))
    return /\([^)]+\)/.test(raw) === value
  },
  nameWordCount: (_ctx, card, _seat, value) => {
    const words = String(card?.name ?? '').trim().split(/\s+/).filter(Boolean).length
    if (Number.isSafeInteger(value.gte) && words < value.gte) return false
    if (Number.isSafeInteger(value.lte) && words > value.lte) return false
    if (Number.isSafeInteger(value.eq) && words !== value.eq) return false
    if (value.parity === 'odd' && words % 2 !== 1) return false
    if (value.parity === 'even' && words % 2 !== 0) return false
    return true
  },
  nameLetterMatch: (ctx, card, _seat, value, state) => {
    const name = String(state?.getChars?.()?.name ?? card?.name ?? '')
    if (!name) return false
    if (value.lowercase === true) return name === name.toLocaleLowerCase('en') && /[a-z]/.test(name)
    let target = ''
    if (value.sourceChosenLetter === true) {
      const srcId = ctx.stackObject?.sourceCardId
      const src = typeof srcId === 'string'
        ? (findBattlefieldCard(ctx.seats, srcId)?.card
          ?? (ctx.turnState?.lastKnownInformation ?? []).findLast((e) => e?.cardId === srcId)?.card)
        : null
      target = String(src?.chosenOption ?? '')
    } else if (typeof value.boundLetter === 'string') {
      target = String(ctx.bindings?.[value.boundLetter]?.value ?? '')
    } else {
      target = String(value.letter ?? '')
    }
    if (!target) return false
    const lowerFull = name.toLocaleLowerCase('en')
    const lowerName = value.inFirstWord === true ? (lowerFull.trim().split(/\s+/)[0] ?? '') : lowerFull
    const lowerTarget = target.toLocaleLowerCase('en')
    if (value.startsWith === true) return lowerName.startsWith(lowerTarget)
    if (Number.isSafeInteger(value.countAtLeast)) {
      let count = 0
      for (const ch of lowerName) if (ch === lowerTarget[0]) count += 1
      return count >= value.countAtLeast
    }
    return lowerName.includes(lowerTarget)
  },
  isAlliterative: (_ctx, card, _seat, value, state) => {
    if (value !== true) return true
    const name = String(state?.getChars?.()?.name ?? card?.name ?? '')
    const words = name.split(/[\s/—-]+/).map((w) => w.replace(/^[^A-Za-z]+/, '')).filter((w) => /^[A-Z]/.test(w))
    const counts = new Map()
    for (const w of words) {
      const ch = w[0].toUpperCase()
      const next = (counts.get(ch) ?? 0) + 1
      if (next >= 2) return true
      counts.set(ch, next)
    }
    return false
  },
  inAlphaStrikeCombat: (ctx, card, _seat, value, state) => {
    if (value !== true) return true
    const blockers = ctx.turnState?.blockers ?? []
    const pairedIds = [
      ...blockers.filter((b) => b.cardId === card.id).map((b) => b.attackerId),
      ...blockers.filter((b) => b.attackerId === card.id).map((b) => b.cardId),
    ].filter((id) => typeof id === 'string')
    if (pairedIds.length === 0) return false
    const ownName = String(state?.getChars?.()?.name ?? card?.name ?? '').toLocaleLowerCase('en')
    if (!ownName) return false
    return pairedIds.some((otherId) => {
      const other = findBattlefieldCard(ctx.seats, otherId)?.card
      if (!other) return false
      const otherName = String(characteristicsFor(ctx, other)?.name ?? other.name ?? '').toLocaleLowerCase('en')
      return Boolean(otherName) && otherName > ownName
    })
  },
  containsSourceChosenWord: (ctx, card, _seat, value) => {
    const srcId = ctx.stackObject?.sourceCardId
    const src = typeof srcId === 'string'
      ? (findBattlefieldCard(ctx.seats, srcId)?.card
        ?? (ctx.turnState?.lastKnownInformation ?? []).findLast((e) => e?.cardId === srcId)?.card)
      : null
    const word = String(src?.chosenOption ?? '').trim()
    if (!word) return false
    const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const re = new RegExp(`\\b${escaped}\\b`, 'i')
    const oracleNoReminder = String(card?.oracle_text ?? '').replace(/\([^)]*\)/g, ' ')
    if (value === 'textBox') return re.test(oracleNoReminder) || re.test(String(card?.oracle_text ?? ''))
    return re.test(String(card?.name ?? '')) || re.test(String(card?.type_line ?? '')) || re.test(oracleNoReminder) || re.test(String(card?.oracle_text ?? ''))
  },
  matchesSourceChosenNumberStat: (ctx, card, _seat, value, state) => {
    if (value !== true) return true
    const srcId = ctx.stackObject?.sourceCardId
    const src = typeof srcId === 'string'
      ? (findBattlefieldCard(ctx.seats, srcId)?.card
        ?? (ctx.turnState?.lastKnownInformation ?? []).findLast((e) => e?.cardId === srcId)?.card)
      : null
    const chosen = src?.chosenNumber
    if (!Number.isSafeInteger(chosen) || chosen <= 0) return false
    const chars = state?.getChars?.() ?? {}
    const check = (raw, derived) => {
      if (raw !== undefined && raw !== null && String(raw).trim() !== '') {
        const n = Number(derived ?? raw)
        if (Number.isFinite(n) && n === chosen) return true
      }
      return false
    }
    return check(card?.power, chars.power) || check(card?.toughness, chars.toughness) || check(card?.loyalty, chars.loyalty)
  },
  hasBaronIndicatedNumeral: (ctx, card, _seat, value) => {
    if (value !== true) return true
    const srcId = ctx.stackObject?.sourceCardId
    const src = typeof srcId === 'string' ? findBattlefieldCard(ctx.seats, srcId)?.card : null
    const doom = src ? getCounterAmount(src, 'doom') : 0
    if (!Number.isSafeInteger(doom) || doom < 1) return false
    const digit = String(doom)
    const numRe = new RegExp(`(?<!\\d)${digit}(?!\\d)`)
    const rulesText = String(card?.oracle_text ?? '').replace(/\([^)]*\)/g, ' ')
    return numRe.test(String(card?.mana_cost ?? ''))
      || numRe.test(rulesText)
      || String(card?.power ?? '').trim() === digit
      || String(card?.toughness ?? '').trim() === digit
  },
  alphabeticallyFirst: (ctx, card) => {
    const names = (ctx.seats ?? []).flatMap((s) => s.battlefieldCards ?? [])
      .filter((c) => !/\bLand\b/i.test(c?.type_line ?? ''))
      .map((c) => String(c?.name ?? '').toLocaleLowerCase('en'))
      .filter(Boolean)
    if (names.length === 0) return false
    const first = [...names].sort()[0]
    return String(card?.name ?? '').toLocaleLowerCase('en') === first
  },
  alphabeticallyLast: (ctx, card) => {
    const names = (ctx.seats ?? []).flatMap((s) => s.battlefieldCards ?? [])
      .filter((c) => !/\bLand\b/i.test(c?.type_line ?? ''))
      .map((c) => String(c?.name ?? '').toLocaleLowerCase('en'))
      .filter(Boolean)
    if (names.length === 0) return false
    const last = [...names].sort().at(-1)
    return String(card?.name ?? '').toLocaleLowerCase('en') === last
  },
  powerParity: (_ctx, _card, _seat, value, state) => (Math.abs(Math.trunc(Number(state.getChars().power) || 0)) % 2 === 1) === (value === 'odd'),
  manaValueParity: (_ctx, card, _seat, value) => (manaValueWithX(card) % 2 === 1) === (value === 'odd'),
  manaValueIs: (_ctx, card, _seat, value) => manaValueWithX(card) === value,
  basePowerIs: (_ctx, card, _seat, value) => Number(card.power) === value,
  enchantCreature: (_ctx, card, _seat, value) => value !== true || (/\bAura\b/i.test(card.type_line ?? '') && /(?:^|\n)Enchant creature(?: \([^)\n]*\))?(?:\n|$)/i.test(card.oracle_text ?? '')),
  manaValueAtMost: (_ctx, card, _seat, value) => Number.isSafeInteger(card.cmc) && manaValueWithX(card) <= value,
  manaValueAtLeast: (_ctx, card, _seat, value) => Number.isFinite(card.cmc) && manaValueWithX(card) >= value,
  manaValueAtMostBound(ctx, card, _seat, value) {
    const bound = ctx.bindings?.[value]?.value
    return Number.isSafeInteger(bound) && currentManaValue(card) <= bound
  },
  manaValueIsBound(ctx, card, _seat, value) {
    const bound = ctx.bindings?.[value]?.value
    return Number.isSafeInteger(bound) && (isFaceDownPermanent(card) ? 0 : Number(card.cmc ?? card.mana_value ?? 0)) === bound
  },
  // RV43: every Aura attached to that permanent could enchant this one ("attach all Auras enchanting target permanent to another").
  canTakeAurasOf(ctx, card, seat, value) {
    return ctx.seats.flatMap((holder) => (holder.battlefieldCards ?? []).map((aura) => ({ aura, holder })))
      .filter(({ aura }) => aura.attachedToCardId === value && /\bAura\b/i.test(aura.type_line ?? ''))
      .every(({ aura, holder }) => aura.id !== card.id && canAuraEnchantCreature(aura, { card, seat }, holder.id, ctx.seats, ctx.turnState))
  },
  flipped: (_ctx, card, _seat, value) => (card.isFlipped === true) === value,
  canBeSacrificed(ctx, card, seat, value) {
    const canSac = canSacrificePermanentForRules(ctx.seats, card.id)
      && !opponentsProhibitSacrificeOnly(ctx.seats, ctx.turnState, seat?.id, ctx.stackObject?.controllerSeatId, cardHasRule)
    return canSac === value
  },
  enteredThisTurn: (ctx, card, _seat, value) => (card.enteredTurnNumber === ctx.turnState.turnNumber) === value,
  enteredUnderYourControlThisTurn(ctx, card, seat, value) {
    let enteredUnderYou = card.enteredTurnNumber === ctx.turnState.turnNumber
    if (enteredUnderYou) {
      const history = ctx.turnState?.turnHistory?.turnNumber === ctx.turnState?.turnNumber
        ? (ctx.turnState.turnHistory.entries ?? []) : []
      const lastEntered = history.findLast((entry) => entry.event === 'entered' && entry.cardId === card.id)
      enteredUnderYou = lastEntered ? lastEntered.seatId === ctx.stackObject.controllerSeatId
        : seat?.id === ctx.stackObject.controllerSeatId
    }
    return enteredUnderYou === value
  },
  controlledSinceTurnStart: (ctx, card, _seat, value) => !(ctx.turnState.cardsEnteredOrChangedControlThisTurn ?? []).includes(card.id) === value,
  dealtDamageThisTurn: (ctx, card, _seat, value) => (card.damagedTurnNumber === ctx.turnState.turnNumber) === value,
  dealtDamageToYouThisTurn(ctx, card, _seat, value) {
    const controllerSeatId = ctx.stackObject?.controllerSeatId
    const dealtToYou = getDamageEventsThisTurn(ctx.turnState).some((ev) =>
      ev.sourceCardId === card.id && ev.targetSeatId === controllerSeatId)
    return dealtToYou === value
  },
  dealtNoncombatDamageThisTurn: (ctx, card, _seat, value) => (card.noncombatDamagedTurnNumber === ctx.turnState.turnNumber) === value,
  hasDealtDamage: (_ctx, card, _seat, value) => (card.hasDealtDamage === true) === value,
  hasDealtCombatDamage: (_ctx, card, _seat, value) => (card.hasDealtCombatDamage === true) === value,
  dealtCombatDamageToPlayerThisTurn: (ctx, card, _seat, value) => cardDealtDamageThisTurn(ctx.turnState, card.id, { combatOnly: true, toPlayer: true }) === value,
  wasDealtExcessDamageThisTurn: (ctx, card, _seat, value) => cardWasDealtExcessDamageThisTurn(ctx.turnState, card.id) === value,
  wasDealtDamageBySpecThisTurn(ctx, card, _seat, value) {
    const controllerSeatId = ctx.stackObject?.controllerSeatId
    const resolveSpec = (spec) => ({
      ...spec,
      ...(spec.sourceController === 'you' ? { sourceControllerSeatId: controllerSeatId } : {}),
      ...(spec.sourceIsSelf === true ? { sourceCardId: ctx.stackObject?.sourceCardId } : {}),
      ...(typeof spec.sourceFromBinding === 'string'
        ? { sourceCardId: [ctx.bindings?.[spec.sourceFromBinding]].flat()[0]?.cardId } : {}),
      ...(Array.isArray(spec.sourceAnyOf) ? { sourceAnyOf: spec.sourceAnyOf.map(resolveSpec) } : {}),
    })
    return cardWasDealtDamageBySpecThisTurn(ctx.turnState, card.id, resolveSpec(value))
  },
  kicked: (_ctx, card, _seat, value) => (card.isKicked === true || card.kickerPaid === true || (card.multikickerCount ?? 0) > 0) === value,
  sourceDealtDamageThisTurn(ctx, card, _seat, value) {
    if (value !== true) return true
    const bySeat = Object.values(ctx.turnState?.damageSourceCardIdsBySeatThisTurn ?? {})
    const byCard = Object.values(ctx.turnState?.damageSourceCardIdsByCardThisTurn ?? {})
    return cardDealtDamageThisTurn(ctx.turnState, card.id)
      || bySeat.some((list) => Array.isArray(list) && list.includes(card.id))
      || byCard.some((list) => Array.isArray(list) && list.includes(card.id))
  },
  attackingOpponent(ctx, card, _seat, value) {
    if (value !== true) return true
    const controllerSeatId = ctx.stackObject?.controllerSeatId
    const attack = (ctx.turnState?.attackers ?? []).find((entry) => entry.cardId === card.id)
    return Boolean(attack) && Number.isSafeInteger(attack.defenderSeatId) && attack.defenderSeatId !== controllerSeatId
      && typeof attack.defenderCardId !== 'string'
  },
  attackingOpponentOrPlaneswalker(ctx, card, _seat, value) {
    if (value !== true) return true
    const controllerSeatId = ctx.stackObject?.controllerSeatId
    const attack = (ctx.turnState?.attackers ?? []).find((entry) => entry.cardId === card.id)
    if (!attack) return false
    if (typeof attack.defenderCardId === 'string') {
      return Boolean((ctx.seats ?? []).find((owner) => owner.id !== controllerSeatId
        && (owner.battlefieldCards ?? []).some((permanent) => permanent.id === attack.defenderCardId
          && /\bPlaneswalker\b/i.test(permanent.type_line ?? ''))))
    }
    return Number.isSafeInteger(attack.defenderSeatId) && attack.defenderSeatId !== controllerSeatId
  },
  attackingSameDefenderAsSource(ctx, card, _seat, value) {
    if (value !== true) return true
    const attackers = ctx.turnState?.attackers ?? []
    const srcAttack = attackers.find((entry) => entry.cardId === ctx.stackObject?.sourceCardId)
    const attack = attackers.find((entry) => entry.cardId === card.id)
    if (!srcAttack || !attack) return false
    if ((srcAttack.defenderCardId ?? null) !== (attack.defenderCardId ?? null)) return false
    return Boolean(srcAttack.defenderCardId) || srcAttack.defenderSeatId === attack.defenderSeatId
  },
  hasNoAbilities(_ctx, card, _seat, value, state) {
    if (value !== true) return true
    const ch = state.getChars()
    return !(hasPrintedAbilities(card, ch) || (ch.keywords ?? []).length > 0 || (ch.grantedAbilities ?? []).length > 0
      || (ch.grantedWardAmounts ?? []).length > 0 || (ch.grantedExaltedCount ?? 0) > 0)
  },
  controllerInGame: (_ctx, _card, seat, value) => (seat.isEliminated !== true) === value,
  damagedYouThisTurn(ctx, card, _seat, value) {
    const controllerSeatId = ctx.stackObject?.controllerSeatId
    return (ctx.turnState.damageSourceCardIdsBySeatThisTurn?.[controllerSeatId] ?? []).includes(card.id) === value
  },
  damagedOpponentThisTurn(ctx, card, _seat, value) {
    const controllerSeatId = ctx.stackObject?.controllerSeatId
    return Object.entries(ctx.turnState.damageSourceCardIdsBySeatThisTurn ?? {}).some(([seatId, sourceIds]) =>
      Number(seatId) !== controllerSeatId && (sourceIds ?? []).includes(card.id)) === value
  },
  damagedAnotherCreatureThisTurn(ctx, card, _seat, value) {
    return Object.entries(ctx.turnState?.damageSourceCardIdsByCardThisTurn ?? {}).some(([damagedId, sourceIds]) => {
      if (damagedId === card.id || !(sourceIds ?? []).includes(card.id)) return false
      const damaged = cardAnywhere(ctx, damagedId)
      return !damaged || /\bCreature\b/i.test(damaged.type_line ?? '')
    }) === value
  },
  name: (ctx, card, _seat, value, state) => (state.getChars()?.name ?? card.name) === value
      || matchesGraveyardNameAlias(card, value, ctx.stackObject?.cardSnapshot?.name ?? ctx.stackObject?.label, getCardRuleDefinition),
  notNamed: (_ctx, card, _seat, value, state) => (state.getChars()?.name ?? card.name) !== value,
  names: (_ctx, card, _seat, value, state) => value.includes(state.getChars()?.name ?? card.name),
  chosenBySourcePermanent(ctx, card, _seat, value) {
    if (value !== true) return true
    const source = ctx.seats?.flatMap((s) => s.battlefieldCards ?? []).find((c) => c.id === ctx.stackObject?.sourceCardId)
    if (!source || typeof source.chosenPermanentCardId !== 'string' || card.id !== source.chosenPermanentCardId) return false
    return !Number.isSafeInteger(source.chosenPermanentExits) || (card.battlefieldExits ?? 0) === source.chosenPermanentExits
  },
  nameFrom: (ctx, card, _seat, value) => hasBoundName(ctx, card, value),
  attachedToPlayer(ctx, card, _seat, value) {
    if (value === 'you' && card.attachedToSeatId !== ctx.stackObject.controllerSeatId) return false
    if (value === 'enchantedPlayer'
      && (!Number.isSafeInteger(card.attachedToSeatId) || card.attachedToSeatId !== enchantedPlayerSeatId(ctx))) return false
    return true
  },
  attachedToSubject: (ctx, card, _seat, value) => value !== true || (Boolean(ctx.subject?.card?.id) && card.attachedToCardId === ctx.subject.card.id),
  attachedTo(ctx, card, _seat, value) {
    const host = typeof card.attachedToCardId === 'string'
      ? ctx.seats.flatMap((candidate) => (candidate.battlefieldCards ?? []).map((permanent) => ({ permanent, candidate })))
        .find(({ permanent }) => permanent.id === card.attachedToCardId) : undefined
    return Boolean(host) && matchesObject(ctx, host.permanent, host.candidate, value)
  },
  printedInAntiquities: (_ctx, card, _seat, value) => value !== true || isOriginallyPrintedInAntiquities(card),
  printedInArabianNights: (_ctx, card, _seat, value, state) => {
    if (value !== true) return true
    if (isFaceDownPermanent(card)) return false
    const effectiveName = state.getChars().name ?? card.name
    return isOriginallyPrintedInArabianNights({ ...card, name: effectiveName })
  },
  sharesColorWith(ctx, card, _seat, value, state) {
    const otherId = value === 'source' ? ctx.stackObject?.sourceCardId : value
    const other = typeof otherId !== 'string' || otherId === card.id ? null : cardAnywhere(ctx, otherId)
    const otherColors = new Set(other ? (characteristicsFor(ctx, other).colors ?? []).map((color) => String(color).toUpperCase()) : [])
    const ownColors = (state.getChars().colors ?? []).map((color) => String(color).toUpperCase())
    return ownColors.some((color) => otherColors.has(color))
  },
  sharesColorWithPaidCost(ctx, _card, _seat, value, state) {
    const paidColors = new Set((ctx.stackObject?.paidCosts ?? []).filter((entry) => entry?.kind === value)
      .flatMap((entry) => entry.cards ?? []).flatMap((paid) => paid?.colors ?? []).map((color) => String(color).toUpperCase()))
    const colors = (state.getChars().colors ?? []).map((color) => String(color).toUpperCase())
    return colors.some((color) => paidColors.has(color))
  },
  sharesColorWithActivationMana(ctx, _card, _seat, value, state) {
    if (value !== true) return true
    const spent = new Set((ctx.stackObject?.activationManaColorsSpent ?? []).map((c) => String(c).toUpperCase()))
    if (spent.size === 0) return false
    const colors = (state.getChars().colors ?? []).map((color) => String(color).toUpperCase())
    return colors.some((color) => spent.has(color))
  },
  castByYouThisTurn(ctx, card, seat, value) {
    if (value !== true) return true
    const youId = ctx.stackObject?.controllerSeatId
    return card.enteredTurnNumber === ctx.turnState?.turnNumber && card.wasCast === true
      && (card.castBySeatId === youId || (card.castBySeatId === undefined && seat?.id === youId))
  },
  sharesCardTypeWithPaidCost(ctx, card, _seat, value, state) {
    const paidTypes = new Set((ctx.stackObject?.paidCosts ?? []).filter((entry) => entry?.kind === value)
      .flatMap((entry) => entry.cards ?? []).flatMap((paid) => paidCardTypes(paid)))
    const typeLine = state.getChars().typeLine ?? card.type_line
    return paidCardTypes({ type_line: typeLine }).some((type) => paidTypes.has(type))
  },
  sharesColorWithBound(ctx, _card, _seat, value, state) {
    const bound = ctx.bindings?.[value]
    const otherId = (Array.isArray(bound) ? bound[0] : bound)?.cardId
    const other = typeof otherId === 'string' ? cardAnywhere(ctx, otherId) : null
    const otherColors = new Set(other ? (characteristicsFor(ctx, other).colors ?? []).map((color) => String(color).toUpperCase()) : [])
    const ownColors = (state.getChars().colors ?? []).map((color) => String(color).toUpperCase())
    return ownColors.some((color) => otherColors.has(color))
  },
  sharesPermanentTypeWith(ctx, card, _seat, value, state) {
    const other = ctx.seats.flatMap((entry) => entry.battlefieldCards ?? []).find((entry) => entry.id === value)
    if (!other || other.id === card.id) return false
    const kinds = (typeLine) => new Set((typeLine ?? '').split(/\s+[—-]/, 1)[0]
      .split(/\s+/).map((v) => v.toLowerCase())
      .filter((v) => ['artifact', 'battle', 'creature', 'enchantment', 'land', 'planeswalker'].includes(v)))
    const otherKinds = kinds(characteristicsFor(ctx, other).typeLine)
    return [...kinds(state.getChars().typeLine)].some((kind) => otherKinds.has(kind))
  },
  sharesArtifactOrCreatureWith(ctx, card, _seat, value, state) {
    const otherId = typeof value === 'string' ? value : ctx.stackObject?.targetCardId
    const other = typeof otherId === 'string'
      ? ctx.seats.flatMap((entry) => entry.battlefieldCards ?? []).find((entry) => entry.id === otherId)
      : null
    if (!other || other.id === card.id) return false
    return cardsShareListedType(state.getChars().typeLine, characteristicsFor(ctx, other).typeLine, ['Artifact', 'Creature'])
  },
  controllerControlsAtMostLands(ctx, _card, seat, value) {
    if (!seat) return false
    let landCount = 0
    for (const perm of seat.battlefieldCards ?? []) {
      const tl = characteristicsFor(ctx, perm).typeLine ?? perm.type_line ?? ''
      if (/\bLand\b/i.test(tl)) landCount += 1
    }
    return landCount <= value
  },
  sharesCardTypeWithBound(ctx, _card, _seat, value, state) {
    const kinds = (typeLine) => new Set(String(typeLine ?? '').split('//', 1)[0].split(/\s+[—-]/, 1)[0].split(/\s+/).map((v) => v.toLowerCase())
      .filter((v) => ['artifact', 'battle', 'creature', 'enchantment', 'land', 'planeswalker', 'kindred'].includes(v)))
    const entries = [ctx.bindings?.[value]].flat().filter(Boolean)
    // B26: a bound permanent still on the battlefield is read as it is now ("shares a card type with it" as it enters).
    const live = (entry) => {
      const found = typeof entry?.cardId === 'string' ? findBattlefieldCard(ctx.seats, entry.cardId) : null
      return found ? characteristicsFor(ctx, found.card).typeLine : undefined
    }
    const lastKnownTypeLine = (entry) => live(entry) ?? (ctx.turnState?.lastKnownInformation ?? []).find((info) => info.cardId === entry.cardId)?.characteristics?.typeLine
      ?? entry.lastKnown?.type_line
    const otherKinds = new Set(entries.flatMap((entry) => [...kinds(lastKnownTypeLine(entry))]))
    return [...kinds(state.getChars().typeLine)].some((kind) => otherKinds.has(kind))
  },
  sharesAnyCardTypeWith(ctx, card, _seat, value, state) {
    // RV42: a card of two faces shares a type with any face it may be cast with; the cast checks the face chosen (`castTypes`).
    const otherKinds = cardTypesOfObject(ctx, value)
    const cardKinds = [cardTypesIn(state.getChars().typeLine ?? card.type_line),
      ...(spellFaceKind(card, 1) !== null ? [cardTypesIn(card.card_faces[1].type_line)] : [])]
    return cardKinds.some((own) => own.some((kind) => otherKinds.includes(kind)))
  },
  sharesCardTypeWith(ctx, card, _seat, value, state) {
    const other = ctx.seats.flatMap((entry) => entry.battlefieldCards ?? []).find((entry) => entry.id === value)
    if (!other || other.id === card.id) return false
    const kinds = (typeLine) => new Set((typeLine ?? '').split(/\s+[—-]/, 1)[0]
      .split(/\s+/).map((v) => v.toLowerCase())
      .filter((v) => ['artifact', 'battle', 'creature', 'enchantment', 'land', 'planeswalker', 'kindred'].includes(v)))
    const otherKinds = kinds(characteristicsFor(ctx, other).typeLine)
    return [...kinds(state.getChars().typeLine)].some((kind) => otherKinds.has(kind))
  },
  sharesCreatureTypeWith(ctx, card, _seat, value, state) {
    const other = ctx.seats.flatMap((entry) => [
      ...(entry.battlefieldCards ?? []), ...(entry.graveyardCards ?? []),
      ...(entry.exileCards ?? []), ...(entry.handCards ?? []), ...(entry.mainDeck ?? []),
    ]).find((entry) => entry.id === value)
      ?? (ctx.turnState?.lastKnownInformation ?? []).find((entry) => entry?.cardId === value)?.card
    if (!other || other.id === card.id) return false
    const cardCh = state.getChars()
    const otherCh = characteristicsFor(ctx, other)
    return sharesCreatureType(
      { ...card, type_line: cardCh.typeLine ?? card.type_line, keywords: cardCh.keywords ?? card.keywords, allCreatureTypes: cardCh.allCreatureTypes === true },
      { ...other, type_line: otherCh.typeLine ?? other.type_line, keywords: otherCh.keywords ?? other.keywords, allCreatureTypes: otherCh.allCreatureTypes === true },
    )
  },
}, OBJECT_FILTER_COMBAT_AND_STATE_MATCHERS)
