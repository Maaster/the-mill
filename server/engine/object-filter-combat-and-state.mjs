// Extended per-field dispatch table for matchesObject.

import { attackedThisTurn } from '../../shared/attacked-key.ts'
import { getClassLevel } from '../../shared/class-level.ts'
import { isBattlefieldEntryProhibitedFromZone } from '../card-rules.mjs'
import { isPrepared } from '../faces/prepared.mjs'
import { cardSharesNameWithControlledRoom } from '../faces/room-rules.mjs'
import {
  effectSourceEntry,
  findBattlefieldCard,
  getCardNameInOtherZones,
  hasCreatureSubtype,
  hasKeyword,
  isCreature,
  sharesCreatureType,
} from '../rules-characteristics.mjs'
import { canAuraEnchantCreature } from '../rules-permanents.mjs'
import { getCounterAmount, getPermanentCounterTypes } from '../rules-state/rules-counters.mjs'
import { blockingAttachedToSource, enchantedByAnotherAura, enchantedPlayerSeatId } from './auras.mjs'
import { hasAttackerAttackedPlayerThisTurn, lastAttackOf, sameNameGoadingSeatIds } from './combat-restrictions.mjs'
import { crewedThisTurn } from './damage-history.mjs'
import { landCouldProduceColorless } from './domains/cost-and-static-modifiers.mjs'
import { didSeatPutCounterOnPermanentThisTurn } from './domains/zone-and-target-rules.mjs'
import {
  cardTypesIn,
  characteristicsFor,
  collectBattlefield,
  currentName,
  isFaceDownObject,
  matchesObject,
} from './filters.mjs'
import { hasManaAbility } from './mana-ability-helpers.mjs'
import { currentManaValue, isFaceDownPermanent, NONCREATURE_SUBTYPES, staticGrantSurvivesLoss } from './object-characteristics.mjs'
import { compareNumber } from './player-filters.mjs'
import { liveSourceEntry } from './source-object.mjs'
import { isCardStickered, splitNameWords } from './stickers.mjs'
import { wasAttachedToLeft } from './trigger-events.mjs'

const COLOR_LETTERS = { white: 'W', blue: 'U', black: 'B', red: 'R', green: 'G', W: 'W', U: 'U', B: 'B', R: 'R', G: 'G' }

const CARD_TYPE_WORDS = new Set(['Artifact', 'Basic', 'Battle', 'Creature', 'Enchantment', 'Instant', 'Kindred', 'Land', 'Legendary',
  'Planeswalker', 'Snow', 'Sorcery', 'Token', 'World'])

// EY1: the source on the battlefield, or the card that is it (as an ability's snapshot).
const sourceOnBattlefield = (ctx) => ctx.seats.flatMap((entry) => entry.battlefieldCards ?? []).find((entry) => entry.id === ctx.stackObject?.sourceCardId)

export // The source as it is, as long as it is the same object (400.7).
const sourcePermanent = (ctx) => liveSourceEntry(ctx)?.card ?? ctx.stackObject?.cardSnapshot

function hasWord(text, word) {
  return new RegExp(`\\b${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(text)
}

// RV46: a word of the type line; a creature type also where the object has every one (a changeling is an Army, 702.73a).
function hasTypeWord(card, characteristics, word) {
  return hasWord(characteristics.typeLine ?? '', word)
    || /^[A-Z]/.test(word) && !CARD_TYPE_WORDS.has(word) && !NONCREATURE_SUBTYPES.has(word) && hasCreatureSubtype(card, word, characteristics)
}

function hasAnyCounter(card) {
  return getPermanentCounterTypes(card).length > 0
}

function hasAttached(ctx, card, subtype) {
  // O12: a permanent that left the battlefield (a trigger's look back) as its event recorded what was attached to it.
  if (card.lastKnownAttachments) return (subtype === 'Equipment' ? card.lastKnownAttachments.equipment : subtype === 'Aura' ? card.lastKnownAttachments.auras : []).length > 0
  const pattern = new RegExp(`\\b${subtype}\\b`, 'i')
  return ctx.seats.some((seat) => (seat.battlefieldCards ?? []).some((attachment) =>
    attachment.attachedToCardId === card.id && (pattern.test(attachment.type_line ?? '')
      // A bestowed creature card is an Aura while attached (702.103b).
      || subtype === 'Aura' && attachment.isBestowed === true)))
}

// 700.9: equipped, or enchanted by an Aura its controller controls (DF6: an
// opponent's Aura doesn't make it modified).
function hasAttachedEquipmentOrAura(ctx, card, seat) {
  if (card.lastKnownAttachments) {
    return card.lastKnownAttachments.equipment.length > 0
      || (card.lastKnownAttachments.auraControllers ?? []).includes(seat?.id)
  }
  const controller = seat ?? ctx.seats.find((entry) => (entry.battlefieldCards ?? []).some((item) => item.id === card.id))
  return ctx.seats.some((entry) => (entry.battlefieldCards ?? []).some((attachment) =>
    attachment.attachedToCardId === card.id && (/\bEquipment\b/i.test(attachment.type_line ?? '')
      || /\bAura\b/i.test(attachment.type_line ?? '') && entry === controller)))
}

export function hasCardName(card, value) {
  const name = value.toLocaleLowerCase('en')
  // RV42: an object that is face down has no name (708.2a).
  if (!name || isFaceDownObject(card) || card?.hasNoName === true) return false
  return [card.name, card.card_faces?.[0]?.name].some((candidate) =>
    typeof candidate === 'string' && candidate.toLocaleLowerCase('en') === name)
}

// What the resolving object's source is attached to: while the source is on
// the battlefield its attachment, else (ZC29: a sacrificed Aura) its last known
// attachment, the stack object's snapshot of it (608.2h; engine/refs.mjs ZC24).
function sourceAttachmentId(ctx) {
  const sourceId = ctx.stackObject?.sourceCardId
  const source = ctx.seats.flatMap((entry) => entry.battlefieldCards ?? []).find((entry) => entry.id === sourceId)
  if (source) return source.attachedToCardId
  const snapshot = ctx.stackObject?.cardSnapshot
  return snapshot?.id === sourceId ? snapshot?.attachedToCardId : undefined
}

function hasSubtypeOf(card, subtype, state) {
  const { subtypes } = state.getTypeLine()
  return subtypes.some((candidate) => candidate.toLocaleLowerCase('en') === subtype.toLocaleLowerCase('en'))
    || !NONCREATURE_SUBTYPES.has(subtype) && hasCreatureSubtype(card, subtype, state.getChars())
}

function matchesBlockHistoryThisTurn(ctx, card, subFilter, directions) {
  const blockPairs = [...(ctx.turnState.blockPairsThisTurn ?? []),
    ...(ctx.turnState.blockers ?? []).map((block) => ({ blockerCardId: block.cardId, attackerCardId: block.attackerId }))]
  return blockPairs.some((pair) => directions.some((direction) => {
    // `direction` is the side this card was on: 'attacker' = it was blocked by `other`, 'blocker' = it blocked `other`.
    const own = direction === 'attacker' ? pair.attackerCardId : pair.blockerCardId
    if (own !== card.id) return false
    const otherId = direction === 'attacker' ? pair.blockerCardId : pair.attackerCardId
    for (const other of ctx.seats ?? []) {
      const found = (other.battlefieldCards ?? []).find((entry) => entry.id === otherId)
      if (found) return matchesObject(ctx, found, other, subFilter)
    }
    // It has left the battlefield since: as it was when the block was declared.
    const known = direction === 'attacker' ? pair.blocker : pair.attacker
    const controller = known && (ctx.seats ?? []).find((entry) => entry.id === known.controllerSeatId)
    return Boolean(known && controller) && matchesObject(ctx, known, controller, subFilter)
  }))
}

function sourcePowerOf(ctx) {
  const sourceId = ctx.stackObject?.sourceCardId
  const source = ctx.seats.flatMap((owner) => owner.battlefieldCards ?? [])
    .find((permanent) => permanent.id === sourceId)
  const lki = sourceId ? (ctx.turnState?.lastKnownInformation ?? []).find((entry) => entry?.cardId === sourceId) : null
  const snap = ctx.stackObject?.cardSnapshot
  return source ? characteristicsFor(ctx, source).power
    : Number.isSafeInteger(lki?.power) ? lki.power
    : Number.isSafeInteger(lki?.characteristics?.power) ? lki.characteristics.power
    : snap ? characteristicsFor(ctx, snap).power : undefined
}

export const OBJECT_FILTER_COMBAT_AND_STATE_MATCHERS = {
  excludeBoundCard(ctx, card, _seat, value) {
    const raw = ctx.bindings?.[value]
    const boundIds = new Set((Array.isArray(raw) ? raw : raw ? [raw] : []).map((e) => e?.cardId ?? e?.id).filter(Boolean))
    return !boundIds.has(card.id)
  },
  sharesCreatureTypeWithBound(ctx, card, _seat, value, state) {
    const raw = ctx.bindings?.[value]
    const entry = Array.isArray(raw) ? raw[0] : raw
    const targetId = entry?.cardId ?? entry?.id
    const lastKnown = typeof targetId === 'string' ? (ctx.turnState?.lastKnownInformation ?? []).findLast((l) => l?.cardId === targetId) : undefined
    const other = typeof targetId !== 'string' ? null
      : ctx.seats.flatMap((s) => s.battlefieldCards ?? []).find((c) => c.id === targetId)
        // RV42: a creature that left is read as it last existed on the battlefield (608.2h), not as the card it became.
        ?? (lastKnown?.card ? { ...lastKnown.card, ...(lastKnown.characteristics?.typeLine ? { type_line: lastKnown.characteristics.typeLine } : {}),
          ...(lastKnown.characteristics?.keywords ? { keywords: lastKnown.characteristics.keywords } : {}),
          allCreatureTypes: lastKnown.characteristics?.allCreatureTypes === true, isLastKnown: true } : null)
        ?? ctx.seats.flatMap((s) => [...(s.graveyardCards ?? []), ...(s.exileCards ?? [])]).find((c) => c.id === targetId)
    if (!other) return false
    const cardCh = state.getChars()
    const cardView = { ...card, type_line: cardCh.typeLine ?? card.type_line, keywords: cardCh.keywords ?? card.keywords, allCreatureTypes: cardCh.allCreatureTypes === true }
    if (other.isLastKnown) return sharesCreatureType(cardView, other)
    const otherCh = characteristicsFor(ctx, other)
    return sharesCreatureType(cardView, { ...other, type_line: otherCh.typeLine ?? other.type_line, keywords: otherCh.keywords ?? other.keywords, allCreatureTypes: otherCh.allCreatureTypes === true })
  },
  sharesCreatureTypeWithControlledCreature(ctx, card, _seat, value, state) {
    if (value !== true) return true
    const controller = ctx.seats.find((entry) => entry.id === ctx.stackObject?.controllerSeatId)
    const creatures = (controller?.battlefieldCards ?? []).filter((entry) => {
      const ch = characteristicsFor(ctx, entry)
      return isCreature(entry, ch)
    })
    const cardCh = state.getChars()
    const cardView = { ...card, type_line: cardCh.typeLine ?? card.type_line, keywords: cardCh.keywords ?? card.keywords,
      allCreatureTypes: cardCh.allCreatureTypes === true }
    return creatures.some((entry) => {
      const ch = characteristicsFor(ctx, entry)
      return sharesCreatureType(cardView, { ...entry, type_line: ch.typeLine ?? entry.type_line, keywords: ch.keywords ?? entry.keywords,
        allCreatureTypes: ch.allCreatureTypes === true })
    })
  },
  controllerChoseOnSource(ctx, _card, seat, value) {
    const chosen = sourcePermanent(ctx)?.chosenOptionsBySeat
    return Boolean(chosen && typeof chosen === 'object') && chosen[seat?.id] === value
  },
  notSameNameAsAttachedToEnchantedPlayer(ctx, card, _seat, value) {
    if (value !== true) return true
    const enchanted = enchantedPlayerSeatId(ctx)
    if (Number.isSafeInteger(enchanted)) {
      const attachedNames = new Set(ctx.seats.flatMap((entry) => entry.battlefieldCards ?? [])
        .filter((entry) => entry.attachedToSeatId === enchanted)
        .map((entry) => entry.name))
      if (attachedNames.has(card.name)) return false
    }
    return true
  },
  colorAmong(_ctx, _card, _seat, value, state) {
    const words = { W: 'white', U: 'blue', B: 'black', R: 'red', G: 'green' }
    const colors = (state.getChars().colors ?? []).map((color) => words[String(color).toUpperCase()] ?? String(color).toLowerCase())
    const allowed = value.map((entry) => entry.toLowerCase())
    return colors.some((color) => ['white', 'blue', 'black', 'red', 'green'].includes(color) && allowed.includes(color))
  },
  sourceChosenName(ctx, card, _seat, value) {
    if (value !== true) return true
    const chosen = ctx.seats.flatMap((entry) => entry.battlefieldCards ?? [])
      .find((entry) => entry.id === ctx.stackObject.sourceCardId)?.chosenCardName
    return typeof chosen === 'string' && hasCardName(card, chosen)
  },
  sourceChosenColor(ctx, card, _seat, value, state) {
    if (value !== true) return true
    const letter = COLOR_LETTERS[sourcePermanent(ctx)?.chosenManaColor]
    const colors = ctx.seats.some((entry) => (entry.battlefieldCards ?? []).some((permanent) => permanent.id === card.id))
      ? state.getChars().colors : card.colors
    return Boolean(letter) && (colors ?? []).includes(letter)
  },
  sourceChosenCreatureType(ctx, card, _seat, value, state) {
    if (value !== true) return true
    const chosen = ctx.seats.flatMap((entry) => entry.battlefieldCards ?? [])
      .find((entry) => entry.id === ctx.stackObject.sourceCardId)?.chosenCreatureType
    if (typeof chosen !== 'string' || chosen.length === 0) return false
    const onBattlefield = ctx.seats.some((entry) => (entry.battlefieldCards ?? []).some((permanent) => permanent.id === card.id))
    return onBattlefield
      ? hasCreatureSubtype(card, chosen, state.getChars())
      : sharesCreatureType(card, { type_line: `Creature — ${chosen}` })
  },
  enterableFromGraveyard: (ctx, card, _seat, value) => value !== true || !isBattlefieldEntryProhibitedFromZone(ctx.seats, card, 'graveyard', ctx.turnState),
  enterableFromLibrary: (ctx, card, _seat, value) => value !== true || !isBattlefieldEntryProhibitedFromZone(ctx.seats, card, 'library', ctx.turnState),
  suspended: (_ctx, card, _seat, value) => value !== true || card.suspendInExile === true,
  spaceSectorFrom(ctx, card, _seat, value) {
    const raw = ctx.bindings?.[value]
    const chosenSector = typeof raw === 'string' ? raw : (Array.isArray(raw) ? raw[0] : raw)?.value
    return Boolean(chosenSector) && card.spaceSector === chosenSector
  },
  uniqueNameAmongControlled(ctx, card, _seat, value) {
    if (value !== true) return true
    const controllerSeat = ctx.seats.find((s) => s.id === ctx.stackObject?.controllerSeatId)
    const name = currentName(card)
    if (!controllerSeat || !name) return false
    const matches = (controllerSeat.battlefieldCards ?? []).filter((perm) => currentName(perm) === name)
    return matches.length <= 1
  },
  hasNonmanaActivatedAbility(_ctx, card, _seat, value) {
    if (value !== true) return true
    const oracle = String(card.oracle_text ?? '')
    const lines = oracle.split('\n').map((l) => l.trim()).filter(Boolean)
    return lines.some((line) => {
      if (!line.includes(':')) return false
      const afterColon = line.slice(line.indexOf(':') + 1).trim()
      if (/^Add\b/i.test(afterColon) && !/\btarget\b/i.test(afterColon) && !/loyalty/i.test(line)) return false
      return true
    })
  },
  mvLteCounters(_ctx, card, _seat, value) {
    const mv = currentManaValue(card)
    const count = getCounterAmount(card, value)
    return Number.isFinite(mv) && mv <= count
  },
  faceUp: (_ctx, card, _seat, value) => value !== true || !isFaceDownObject(card),
  isForetold: (_ctx, card, _seat, value) => (card.isForetoldFaceDown === true) === value,
  notSameNameAsControlledRoom: (ctx, card, _seat, value) => value !== true || !cardSharesNameWithControlledRoom(ctx.seats, ctx.stackObject?.controllerSeatId, card),
  cardTypeFrom(ctx, card, _seat, value, state) {
    const raw = ctx.bindings?.[value]
    const chosenType = (Array.isArray(raw) ? raw[0] : raw)?.value
    if (typeof chosenType !== 'string' || !chosenType) return false
    const types = cardTypesIn(state.getChars().typeLine ?? card.type_line)
    return types.some((t) => t.toLocaleLowerCase('en') === chosenType.toLocaleLowerCase('en'))
  },
  turnedFaceUpThisTurn: (ctx, card, _seat, value) => (card.turnedFaceUpTurnNumber === ctx.turnState.turnNumber) === value,
  attackingBoundPlayer(ctx, card, _seat, value) {
    const attack = (ctx.turnState.attackers ?? []).find((item) => item.cardId === card.id)
    const bound = [ctx.bindings?.[value]].flat()[0]?.seatId
    return Boolean(attack) && Number.isSafeInteger(bound) && attack.defenderSeatId === bound && !attack.defenderCardId
  },
  attackingDefendedBy(ctx, card, _seat, value) {
    const attack = (ctx.turnState.attackers ?? []).find((item) => item.cardId === card.id)
    const bound = [ctx.bindings?.[value]].flat()[0]?.seatId
    return Boolean(attack) && Number.isSafeInteger(bound) && attack.defenderSeatId === bound
  },
  attackingEnchantedPlayer(ctx, card, _seat, value) {
    if (value !== true) return true
    const attack = (ctx.turnState.attackers ?? []).find((item) => item.cardId === card.id)
    const enchanted = enchantedPlayerSeatId(ctx)
    return Boolean(attack) && Number.isSafeInteger(enchanted) && attack.defenderSeatId === enchanted && !attack.defenderCardId
  },
  attackingYou(ctx, card, _seat, value) {
    if (value !== true) return true
    const attack = (ctx.turnState.attackers ?? []).find((item) => item.cardId === card.id)
    return Boolean(attack) && attack.defenderSeatId === ctx.stackObject.controllerSeatId && !attack.defenderCardId
  },
  attackingYouOrYourPlaneswalkers(ctx, card, _seat, value) {
    if (value !== true) return true
    const yourSeatId = ctx.stackObject.controllerSeatId
    const attack = (ctx.turnState.attackers ?? []).find((item) => item.cardId === card.id)
    const walker = attack && typeof attack.defenderCardId === 'string'
      && ctx.seats.some((owner) => owner.id === yourSeatId && (owner.battlefieldCards ?? []).some((permanent) => permanent.id === attack.defenderCardId
        && /\bPlaneswalker\b/.test(permanent.type_line ?? '')))
    return Boolean(attack) && (walker || (attack.defenderSeatId === yourSeatId && !attack.defenderCardId))
  },
  attackingYouUnblocked(ctx, card, _seat, value) {
    if (value !== true) return true
    const attack = (ctx.turnState.attackers ?? []).find((item) => item.cardId === card.id)
    return Boolean(attack) && attack.defenderSeatId === ctx.stackObject.controllerSeatId && !attack.defenderCardId
      && attack.remainsBlocked !== true
      && !(ctx.turnState.blockers ?? []).some((blocker) => blocker.attackerId === card.id)
  },
  attackerBlocked(ctx, card, _seat, value) {
    const attack = (ctx.turnState.attackers ?? []).find((item) => item.cardId === card.id)
    if (!attack) return false
    const blocked = attack.remainsBlocked === true || (ctx.turnState.blockers ?? []).some((blocker) => blocker.attackerId === card.id)
    return blocked === value
  },
  sharesCreatureTypeWithTypeLine: (_ctx, card, _seat, value) => sharesCreatureType(card, { type_line: value }),
  sharesCreatureTypeWithEquipped(ctx, card, _seat, value) {
    if (value !== true) return true
    const permanents = ctx.seats.flatMap((entry) => entry.battlefieldCards ?? [])
    const attachedId = sourceAttachmentId(ctx)
    const equipped = attachedId ? permanents.find((entry) => entry.id === attachedId) : undefined
    return Boolean(equipped) && sharesCreatureType(equipped, card)
  },
  nameCastThisTurn(ctx, card, _seat, value) {
    if (value !== true) return true
    const names = (ctx.turnState.spellCastNamesBySeatThisTurn?.[ctx.stackObject.controllerSeatId] ?? [])
      .map((name) => String(name).toLocaleLowerCase('en'))
    return typeof card.name === 'string' && names.includes(card.name.toLocaleLowerCase('en'))
  },
  nameInOtherZones: (ctx, card, _seat, value) => getCardNameInOtherZones(card, ctx.seats)?.toLocaleLowerCase('en') === value.toLocaleLowerCase('en'),
  equippedBySource(ctx, card, _seat, value) {
    if (value !== true) return true
    return sourceAttachmentId(ctx) === card.id
      || (ctx.eventObjectLeft === true && wasAttachedToLeft(sourceOnBattlefield(ctx), card))
  },
  attachedToSource: (ctx, card, _seat, value) => value !== true || (typeof ctx.stackObject?.sourceCardId === 'string' && card.attachedToCardId === ctx.stackObject.sourceCardId),
  attachedToCardId: (_ctx, card, _seat, value) => card.attachedToCardId === value,
  hostOfCardId: (ctx, card, _seat, value) => ctx.seats.some((entry) =>
      (entry.battlefieldCards ?? []).some((attachment) => attachment.id === value && attachment.attachedToCardId === card.id)),
  auraYouControl(ctx, card, _seat, value) {
    if (value !== true) return true
    const you = ctx.stackObject.controllerSeatId
    return card.lastKnownAttachments
      ? card.lastKnownAttachments.auraControllers.includes(you)
      : ctx.seats.some((entry) => entry.id === you && (entry.battlefieldCards ?? []).some((aura) =>
        aura.attachedToCardId === card.id && /\bAura\b/i.test(aura.type_line ?? '')))
  },
  equippedByAttachedEquipment(ctx, card, _seat, value) {
    const attachmentId = sourceAttachmentId(ctx)
    const equipment = attachmentId === undefined ? undefined
      : ctx.seats.flatMap((entry) => entry.battlefieldCards ?? []).find((entry) => entry.id === attachmentId)
    if (!equipment || !/\bEquipment\b/i.test(equipment.type_line ?? '') || equipment.attachedToCardId !== card.id) return false
    return value !== 'granted' || staticGrantSurvivesLoss(characteristicsFor(ctx, equipment), sourceOnBattlefield(ctx))
  },
  keepsAbilityFromSource: (ctx, _card, _seat, value, state) => value !== true || staticGrantSurvivesLoss(state.getChars(), sourceOnBattlefield(ctx)),
  nameDiffersFromEachYouControl(ctx, card, _seat, value) {
    const name = currentName(card)
    const controller = ctx.seats.find((owner) => owner.id === ctx.stackObject?.controllerSeatId)
    return !(controller?.battlefieldCards ?? []).some((other) => other.id !== card.id && currentName(other) === name
      && matchesObject(ctx, other, controller, value))
  },
  canEnchant(ctx, card, seat, value) {
    // A12: `canEnchant: 'source'` names the ability's source ("an Aura card that could enchant it").
    const enchantId = value === 'source' ? ctx.stackObject?.sourceCardId : value
    // A12: the ability's source that has left the battlefield is read as it last existed ("search your library for an Aura card that
    // could enchant it"), from the resolving object's snapshot, under its controller.
    const target = ctx.seats.flatMap((entry) => (entry.battlefieldCards ?? []).map((permanent) => ({ card: permanent, seat: entry })))
      .find((entry) => entry.card.id === enchantId)
      ?? (enchantId === ctx.stackObject?.sourceCardId && ctx.stackObject?.cardSnapshot?.id === enchantId
        ? { card: ctx.stackObject.cardSnapshot, seat: ctx.seats.find((entry) => entry.id === ctx.stackObject.controllerSeatId) } : undefined)
    return Boolean(target?.seat) && canAuraEnchantCreature(card, target, seat.id, ctx.seats, ctx.turnState)
  },
  enchantableByCard(ctx, card, seat, value) {
    const bound = typeof value === 'string' ? value : ctx.bindings?.[value.binding]
    const auraId = typeof bound === 'string' ? bound : (Array.isArray(bound) ? bound[0] : bound)?.cardId
    const grave = auraId === undefined ? undefined : ctx.seats.flatMap((entry) => entry.graveyardCards ?? []).find((entry) => entry.id === auraId)
    const permanent = !grave && auraId !== undefined
      ? ctx.seats.flatMap((entry) => (entry.battlefieldCards ?? []).map((item) => ({ card: item, seat: entry })))
        .find((entry) => entry.card.id === auraId)
      : undefined
    const aura = grave ?? permanent?.card
    const auraControllerId = permanent ? permanent.seat.id : ctx.stackObject.controllerSeatId
    return Boolean(aura) && canAuraEnchantCreature(aura, { card, seat }, auraControllerId, ctx.seats, ctx.turnState)
  },
  ownedByController: (_ctx, card, seat, value) => ((Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : seat.id) === seat.id) === value,
  modified: (ctx, card, seat, value) => (hasAnyCounter(card) || hasAttachedEquipmentOrAura(ctx, card, seat)) === value,
  tapped: (_ctx, card, _seat, value) => (card.rotation === 90) === value,
  attachedToPermanent: (_ctx, card, _seat, value) => (typeof card.attachedToCardId === 'string' && card.attachedToCardId.length > 0) === value,
  counters(ctx, card, _seat, value) {
    if (!value) return true
    let cnt = getCounterAmount(card, value.type)
    // P6.4F (Biomancer's Familiar): next time target creature adapts this turn, it adapts as though it had no +1/+1 counters on it.
    if (value.type === '+1/+1' && cnt > 0
      && card.adaptAsNoPlusOneUses > 0 && card.adaptAsNoPlusOneTurnNumber === ctx.turnState?.turnNumber
      && /\bAdapt\b/i.test(String(ctx.legacyInstruction?.label ?? ctx.stackObject?.instructions?.[0]?.label ?? ctx.stackObject?.label ?? ''))) {
      cnt = 0
    }
    return compareNumber(cnt, value.count)
  },
  classLevel: (_ctx, card, _seat, value) => !value || compareNumber(getClassLevel(card), value),
  monstrous: (_ctx, card, _seat, value) => (card.isMonstrous === true) === value,
  renowned: (_ctx, card, _seat, value) => (card.isRenowned === true) === value,
  suspected(ctx, card, _seat, value) {
    const suspected = ctx.characteristicsOverride?.characteristics?.suspected !== undefined
      ? ctx.characteristicsOverride.characteristics.suspected === true
      : (ctx.turnState?.continuousEffects ?? []).some((effect) =>
        effect.designation === 'suspected' && effect.targetCardId === card.id)
    return suspected === value
  },
  prepared: (ctx, card, _seat, value) => isPrepared(ctx.turnState, card.id) === value,
  equipped: (ctx, card, _seat, value) => hasAttached(ctx, card, 'Equipment') === value,
  equippedBy(ctx, card, _seat, value) {
    return ctx.seats.some((holder) => (holder.battlefieldCards ?? []).some((attachment) =>
      attachment.attachedToCardId === card.id && /\bEquipment\b/i.test(attachment.type_line ?? '')
      && matchesObject(ctx, attachment, holder, value)))
  },
  enchantedBy(ctx, card, _seat, value) {
    return ctx.seats.some((holder) => (holder.battlefieldCards ?? []).some((attachment) =>
      attachment.attachedToCardId === card.id && /\bAura\b/i.test(attachment.type_line ?? '')
      && matchesObject(ctx, attachment, holder, value)))
  },
  enchanted: (ctx, card, _seat, value) => hasAttached(ctx, card, 'Aura') === value,
  enchantedByAnotherAura: (ctx, card, _seat, value) => enchantedByAnotherAura(ctx, card) === value,
  blockingAttachedToSource: (ctx, card, _seat, value) => value !== true || blockingAttachedToSource(ctx, card),
  enchantedByOwnControllerAura: (_ctx, card, seat, value) => (seat?.battlefieldCards ?? []).some((attachment) =>
      attachment.attachedToCardId === card.id && /\bAura\b/i.test(attachment.type_line ?? '')) === value,
  hasCounters: (_ctx, card, _seat, value) => (getPermanentCounterTypes(card).length > 0) === value,
  // A14: or a counter of that kind put with the common counter fields (addCounters `zone: 'exile'`).
  withCounter(_ctx, card, _seat, value) {
    if (typeof value !== 'string') return true
    return Number(card?.counters?.[value] ?? 0) > 0 || getCounterAmount(card, value) > 0
  },
  hasManaAbility: (ctx, card, _seat, value) => hasManaAbility(card, ctx.seats, ctx.turnState) === value,
  caseSolved: (_ctx, card, _seat, value) => (card.isCaseSolved === true) === value,
  becameAura: (_ctx, card, _seat, value) => (card.becameAura === true) === value,
  controlledByDefendingPlayerOfSource(ctx, _card, seat, value) {
    if (value !== true) return true
    // 508.5: the player it was attacking, when it isn't attacking any more.
    const attack = lastAttackOf(ctx.turnState, ctx.stackObject?.sourceCardId)
    return Boolean(attack) && Number.isSafeInteger(attack.defenderSeatId) && seat?.id === attack.defenderSeatId
  },
  attacking: (ctx, card, _seat, value) => (ctx.turnState.attackers ?? []).some((attack) => attack.cardId === card.id) === value,
  attackingAlone: (ctx, card, _seat, value) => ((ctx.turnState.attackers ?? []).length === 1 && ctx.turnState.attackers[0].cardId === card.id) === value,
  blocking: (ctx, card, _seat, value) => (ctx.turnState.blockers ?? []).some((block) => block.cardId === card.id) === value,
  blocked(ctx, card, _seat, value) {
    const isAttacking = (ctx.turnState.attackers ?? []).some((attack) => attack.cardId === card.id)
    const isBlocked = isAttacking && ((ctx.turnState.blockers ?? []).some((block) => block.attackerId === card.id)
      || (ctx.turnState.blockPairsThisTurn ?? []).some((pair) => pair.attackerCardId === card.id)
      // A11: blocked with no creature blocking it (509.1h; Trap Runner's "becomes blocked").
      || (ctx.turnState.attackers ?? []).some((attack) => attack.cardId === card.id && attack.remainsBlocked === true))
    return isBlocked === value
  },
  blockingSource(ctx, card, _seat, value) {
    if (value !== true) return true
    return (ctx.turnState.blockers ?? []).some((block) =>
      block.cardId === card.id && block.attackerId !== undefined && block.attackerId === ctx.stackObject?.sourceCardId)
  },
  blockingCardId: (ctx, card, _seat, value) => (ctx.turnState.blockers ?? []).some((block) =>
      block.cardId === card.id && block.attackerId === value),
  blockingBound(ctx, card, _seat, value) {
    const blocked = new Set([ctx.bindings?.[value]].flat().map((entry) => entry?.cardId).filter(Boolean))
    return (ctx.turnState.blockers ?? []).some((block) => block.cardId === card.id && blocked.has(block.attackerId))
  },
  blockedByCardId: (ctx, card, _seat, value) => (ctx.turnState.blockers ?? []).some((block) =>
      block.attackerId === card.id && block.cardId === value),
  blockedBySource(ctx, card, _seat, value) {
    if (value !== true) return true
    return (ctx.turnState.blockers ?? []).some((block) =>
      block.attackerId === card.id && block.cardId !== undefined && block.cardId === ctx.stackObject?.sourceCardId)
  },
  wasBlockedThisTurn: (ctx, card, _seat, value) => (ctx.turnState.blockPairsThisTurn ?? []).some((pair) => pair.attackerCardId === card.id) === value,
  blockedOrBlockedByThisTurn: (ctx, card, _seat, value) => matchesBlockHistoryThisTurn(ctx, card, value, ['blocker', 'attacker']),
  blockedByThisTurn: (ctx, card, _seat, value) => matchesBlockHistoryThisTurn(ctx, card, value, ['attacker']),
  attackedLastTurn: (_ctx, card, seat, value) => (card.hallsMistAttackedLastTurn === true && card.hallsMistAttackedControllerSeatId === seat?.id) === value,
  crewedThisTurnBySource(ctx, card, _seat, value) {
    if (value !== true) return true
    return crewedThisTurn(card, ctx.stackObject.sourceCardId, (ctx.stackObject.cardSnapshot?.id === ctx.stackObject.sourceCardId
      ? ctx.stackObject.cardSnapshot : findBattlefieldCard(ctx.seats, ctx.stackObject.sourceCardId)?.card)?.battlefieldExits ?? 0)
  },
  controllerIsMonarch: (ctx, _card, seat, value) => (Number.isSafeInteger(seat?.id) && ctx.turnState.monarchSeatId === seat.id) === value,
  controllerControlsSubtype: (ctx, _card, seat, value) => (seat?.battlefieldCards ?? []).some((perm) => matchesObject(ctx, perm, seat, { subtype: value })),
  transformed: (_ctx, card, _seat, value) => (card.isTransformed === true) === value,
  attackedThisTurn: (ctx, card, _seat, value) => ((ctx.turnState.attackers ?? []).some((attack) => attack.cardId === card.id)
      || attackedThisTurn(ctx.turnState, card)) === value,
  attackedYouThisTurn(ctx, card, _seat, value) {
    const youSeatId = ctx.stackObject?.controllerSeatId
    const attackedYou = Number.isSafeInteger(youSeatId)
      && hasAttackerAttackedPlayerThisTurn(ctx.turnState, card.id, youSeatId, card.battlefieldExits ?? 0)
    return attackedYou === value
  },
  activatedThisTurn(ctx, card, _seat, value) {
    const bucket = ctx.turnState?.[Symbol.for('mtg.p62b.activatedPermanentsThisTurn')]
    const key = `${card.id}\0${Number.isSafeInteger(card.battlefieldExits) ? card.battlefieldExits : 0}`
    const wasActivated = Boolean(bucket && bucket.turnNumber === (Number.isSafeInteger(ctx.turnState?.turnNumber) ? ctx.turnState.turnNumber : 0) && bucket.keys?.has(key))
    return wasActivated === value
  },
  attackedBattleThisTurn: (ctx, card, _seat, value) => (card.attackedBattleTurnNumber === ctx.turnState.turnNumber) === value,
  manaValueLteControllerGraveyardCount(_ctx, card, seat, value) {
    if (value !== true) return true
    const mv = currentManaValue(card)
    const gyCount = Array.isArray(seat?.graveyardCards) ? seat.graveyardCards.length : 0
    return Number.isFinite(mv) && mv <= gyCount
  },
  notPrintedSubtype(_ctx, card, _seat, value) {
    const escaped = value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    return !new RegExp(`\\b${escaped}\\b`, 'i').test(String(card.type_line ?? ''))
  },
  attackedThisCombat: (ctx, card, _seat, value) => (ctx.turnState.attackers ?? []).some((attack) => attack.cardId === card.id) === value,
  goaded(ctx, card, _seat, value, state) {
    const hasLinkedGoad = (card.goadedWhileSourceOnBattlefield ?? []).some((entry) => {
      const src = effectSourceEntry(ctx.seats ?? [], entry)
      return Boolean(src && (entry.whileYouControlSource !== true || src.seat?.id === entry.seatId))
    })
    const controlledGoad = (card.goadedWhileControlledBy ?? []).some((entry) => (ctx.seats ?? []).find((s) =>
      (s.battlefieldCards ?? []).some((p) => p.id === card.id))?.id === entry?.controllerSeatId)
    const isGoaded = controlledGoad || (card.goadedBySeatIds ?? []).length > 0
      || (card.goadedForeverBySeatIds ?? []).length > 0
      || hasLinkedGoad
      || sameNameGoadingSeatIds(card, ctx.seats ?? [], ctx.turnState).length > 0
      || (state.getChars().goadedBySeatIds ?? []).length > 0
    return isGoaded === value
  },
  counterPutByYouThisTurn(ctx, card, _seat, value) {
    const didPut = didSeatPutCounterOnPermanentThisTurn(
      ctx.turnState,
      ctx.stackObject?.controllerSeatId,
      card.id,
      card.battlefieldExits ?? 0,
    )
    return didPut === value
  },
  hasName(_ctx, card, _seat, value, state) {
    const faceDown = card.faceDown === true || card.isFaceDown === true
      || card.isMorphedFaceDown === true || card.isDisguisedFaceDown === true
      || card.isCloakedFaceDown === true || card.isManifestedFaceDown === true
    const derivedName = state?.getChars()?.name
    const rawName = derivedName !== undefined ? derivedName : card.name
    const named = !faceDown && card.hasNoName !== true && typeof rawName === 'string' && rawName.trim().length > 0
    return named === value
  },
  blockedThisTurn: (ctx, card, _seat, value) => ((ctx.turnState.blockers ?? []).some((block) => block.blockerCardId === card.id)
      || (ctx.turnState.blockedCardIdsThisTurn ?? []).includes(card.id)) === value,
  types(_ctx, card, _seat, value, state) {
    if (!value) return true
    const characteristics = state.getChars()
    const { types } = state.getTypeLine()
    for (const type of value) {
      const matches = type.toLocaleLowerCase('en') === 'creature'
        ? isCreature(card, characteristics)
        : hasWord(types, type)
      if (!matches) return false
    }
    return true
  },
  anyTypes(_ctx, card, _seat, value, state) {
    if (!value) return true
    const characteristics = state.getChars()
    const { types } = state.getTypeLine()
    return value.some((type) => type.toLocaleLowerCase('en') === 'creature'
      ? isCreature(card, characteristics)
      : hasWord(types, type))
  },
  supertypes(_ctx, _card, _seat, value, state) {
    if (!value) return true
    const { types } = state.getTypeLine()
    for (const supertype of value) {
      if (!hasWord(types, supertype)) return false
    }
    return true
  },
  // RV43S: a creature type also matches a changeling and "is every creature type" (702.73a).
  subtype: (_ctx, card, _seat, value, state) => !value || hasSubtypeOf(card, value, state),
  lacksSubtype: (_ctx, card, _seat, value, state) => !value || !hasSubtypeOf(card, value, state),
  creatureType: (_ctx, card, _seat, value, state) => !value || hasCreatureSubtype(card, value, state.getChars()),
  creatureTypeFrom(ctx, card, _seat, value, state) {
    // A list of choices (chooseName with `append`, "each player chooses a creature type"): any chosen type matches.
    const bound = ctx.bindings?.[value]
    const chosenTypes = (Array.isArray(bound) ? bound.map((entry) => entry?.value) : [bound?.value]).filter((v) => typeof v === 'string')
    const characteristics = state.getChars()
    return chosenTypes.some((chosen) => hasCreatureSubtype(card, chosen, characteristics))
  },
  colorless: (_ctx, _card, _seat, value, state) => ((state.getChars().colors ?? []).length === 0) === value,
  multicolored: (_ctx, _card, _seat, value, state) => ((state.getChars().colors ?? []).length > 1) === value,
  colorCount: (_ctx, _card, _seat, value, state) => (state.getChars().colors ?? []).length === value,
  couldProduceColorless(_ctx, card, _seat, value, state) {
    if (value !== true) return true
    const characteristics = state.getChars()
    return landCouldProduceColorless(card, characteristics.typeLine, characteristics.rulesTextAbilitiesRemoved === true)
  },
  sharesColorWithControlledLegendaryCreature(ctx, _card, _seat, value, state) {
    if (value !== true) return true
    const controllerId = ctx.stackObject?.controllerSeatId
    const controller = ctx.seats.find((s) => s.id === controllerId && !s.isEliminated)
    const cardColors = state.getChars().colors ?? []
    if (!controller || cardColors.length === 0) return false
    const legColors = new Set()
    for (const perm of controller.battlefieldCards ?? []) {
      const ch = characteristicsFor(ctx, perm)
      if (isCreature(perm, ch) && /\bLegendary\b/i.test(String(ch?.typeLine ?? ''))) {
        for (const c of ch?.colors ?? []) legColors.add(c)
      }
    }
    return cardColors.some((c) => legColors.has(c))
  },
  typeLineHas: (_ctx, card, _seat, value, state) => !value || hasTypeWord(card, state.getChars(), value),
  lacksTypeLineHas: (_ctx, card, _seat, value, state) => !value || !hasTypeWord(card, state.getChars(), value),
  sharesCreatureTypeWithSource(ctx, card, _seat, value, state) {
    // RW4: the source as it is now on the battlefield (a chosen type counts), else as it was.
    // A1L: a spell's cost reduction (an override of the spell's characteristics) also reads the source on the battlefield (Mistform Warchief).
    const source = sourceOnBattlefield(ctx)
    const snapshot = source ? { ...source, type_line: characteristicsFor(ctx, source).typeLine ?? source.type_line } : ctx.stackObject?.cardSnapshot
    return Boolean(snapshot && sharesCreatureType(snapshot, source ? { ...card, type_line: state.getChars().typeLine ?? card.type_line } : card)) === value
  },
  hasKeyword: (_ctx, _card, _seat, value, state) => {
    if (!value) return true
    const chars = state.getChars()
    if (hasKeyword(chars, value)) return true
    // CR 702.11e: any effect that looks for a card with hexproof finds a card with "hexproof from [quality]".
    if (String(value).toLocaleLowerCase('en') === 'hexproof') {
      return (chars.keywords ?? []).some((kw) => typeof kw === 'string' && /^hexproof from\b/i.test(kw.trim()))
        || Array.isArray(chars.hexproofFrom) && chars.hexproofFrom.length > 0
    }
    return false
  },
  lacksKeyword: (_ctx, _card, _seat, value, state) => {
    if (!value) return true
    const chars = state.getChars()
    if (hasKeyword(chars, value)) return false
    if (String(value).toLocaleLowerCase('en') === 'hexproof') {
      const hasVariant = (chars.keywords ?? []).some((kw) => typeof kw === 'string' && /^hexproof from\b/i.test(kw.trim()))
        || Array.isArray(chars.hexproofFrom) && chars.hexproofFrom.length > 0
      if (hasVariant) return false
    }
    return true
  },
  hasColor: (_ctx, _card, _seat, value, state) => !value || (state.getChars().colors ?? []).some((color) => String(color).toLocaleUpperCase('en') === value),
  hasColorFrom(ctx, _card, _seat, value, state) {
    if (!value) return true
    const raw = ctx.bindings?.[value]
    const chosen = typeof raw === 'string' ? raw : raw?.value
    const letter = COLOR_LETTERS[chosen] ?? COLOR_LETTERS[String(chosen ?? '').toLowerCase()]
    return Boolean(letter) && (state.getChars().colors ?? []).some((color) => String(color).toLocaleUpperCase('en') === letter)
  },
  power(_ctx, _card, _seat, value, state) {
    if (!value) return true
    const characteristics = state.getChars()
    return Number.isSafeInteger(characteristics.power) && compareNumber(characteristics.power, value)
  },
  toughness(_ctx, _card, _seat, value, state) {
    if (!value) return true
    const characteristics = state.getChars()
    return Number.isSafeInteger(characteristics.toughness) && compareNumber(characteristics.toughness, value)
  },
  toughnessGreaterThanPower(_ctx, _card, _seat, value, state) {
    if (!value) return true
    const characteristics = state.getChars()
    return Number.isSafeInteger(characteristics.power) && Number.isSafeInteger(characteristics.toughness)
      && characteristics.toughness > characteristics.power
  },
  powerNotEqualToughness(_ctx, _card, _seat, value, state) {
    if (!value) return true
    const characteristics = state.getChars()
    return Number.isSafeInteger(characteristics.power) && Number.isSafeInteger(characteristics.toughness)
      && characteristics.toughness !== characteristics.power
  },
  powerGreaterThanBase(_ctx, _card, _seat, value, state) {
    if (!value) return true
    const characteristics = state.getChars()
    return Number.isSafeInteger(Number(characteristics.power)) && Number.isSafeInteger(Number(characteristics.basePower))
      && characteristics.power !== null && characteristics.basePower !== null && Number(characteristics.power) > Number(characteristics.basePower)
  },
  powerDiffersFromBase(_ctx, _card, _seat, value, state) {
    if (!value) return true
    const characteristics = state.getChars()
    return Number.isSafeInteger(Number(characteristics.power)) && Number.isSafeInteger(Number(characteristics.basePower))
      && characteristics.power !== null && characteristics.basePower !== null && Number(characteristics.power) !== Number(characteristics.basePower)
  },
  basePowerOrToughnessAtMost(_ctx, _card, _seat, value, state) {
    const characteristics = state.getChars()
    return [characteristics.basePower, characteristics.baseToughness]
      .some((v) => v !== null && v !== undefined && Number.isSafeInteger(Number(v)) && Number(v) <= value)
  },
  basePowerToughness(_ctx, _card, _seat, value, state) {
    if (!value) return true
    const characteristics = state.getChars()
    return characteristics.basePower === value.power && characteristics.baseToughness === value.toughness
  },
  toughnessIsBound(ctx, _card, _seat, value, state) {
    const bound = ctx.bindings?.[value]?.value
    return Number.isSafeInteger(bound) && Number(state.getChars().toughness) === bound
  },
  notPhasedOutBySource(ctx, card, _seat, value) {
    if (value !== true) return true
    const srcId = ctx.stackObject?.sourceCardId
    if (!srcId) return true
    for (const s of ctx.seats ?? []) {
      const src = (s.battlefieldCards ?? []).find((c) => c.id === srcId)
      if (src) {
        return !(Array.isArray(src.ferrisWheelPhasedCardIds) && src.ferrisWheelPhasedCardIds.includes(card.id))
      }
    }
    return true
  },
  powerGreaterThanBound(ctx, _card, _seat, value, state) {
    const bound = ctx.bindings?.[value]?.value
    const characteristics = state.getChars()
    return Number.isSafeInteger(bound) && Number.isSafeInteger(characteristics.power) && characteristics.power > bound
  },
  greatestPowerAmong(ctx, _card, _seat, value, state) {
    if (!value) return true
    const power = state.getChars().power
    return Number.isSafeInteger(power) && !collectBattlefield(ctx, value)
      .some(({ card: other }) => Number(characteristicsFor(ctx, other).power) > power)
  },
  powerLessThanSource(ctx, _card, _seat, value, state) {
    if (value !== true) return true
    const power = state.getChars().power
    const sourcePower = sourcePowerOf(ctx)
    return Number.isSafeInteger(power) && Number.isSafeInteger(sourcePower) && power < sourcePower
  },
  powerGreaterThanSource(ctx, _card, _seat, value, state) {
    if (value !== true) return true
    const power = state.getChars().power
    const sourcePower = sourcePowerOf(ctx)
    return Number.isSafeInteger(power) && Number.isSafeInteger(sourcePower) && power > sourcePower
  },
  greatestManaValueAmong(ctx, card, _seat, value) {
    if (!value) return true
    const manaValue = (entry) => isFaceDownPermanent(entry) ? 0 : Number(entry.cmc ?? entry.mana_value ?? 0)
    return !collectBattlefield(ctx, value)
      .some(({ card: other }) => manaValue(other) > manaValue(card))
  },
  stickered(_ctx, card, _seat, value) {
    return isCardStickered(card) === value
  },
  hasStickerKind(_ctx, card, _seat, value) {
    return isCardStickered(card, value)
  },
  minNameWords(_ctx, card, _seat, value, state) {
    const name = state.getChars()?.name ?? currentName(card) ?? ''
    return splitNameWords(name).length >= value
  },
}
