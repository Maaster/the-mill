// What the table server takes from a client that casts a spell or activates a keyword ability, where it finds the card, and the casting
// options it shows the client beside a card's own (RV44). `castSpell` and `activateKeywordAbility` check everything again.

import { cardHasRule, getCardKeywordAbilitySummary, getCardRuleDefinition, getCardSpell, getCardSpellSummary, getPlayerStatics } from '../card-rules.mjs'
import { findBattlefieldCard, hasLostAllAbilities } from '../rules-characteristics.mjs'
import { KEYWORD_ABILITY_SOURCE_ZONES } from '../rules-casting.mjs'
import { getEffectCastOfferCard } from '../rules-engine.mjs'
import { escapeCostOptions, handForetellGrant, plotLibraryTopCard, reducedSpecialActionCost, specialActionStatics, wholeCardManaCost } from '../engine/exile-and-escape-helpers.mjs'
import { describeCostPart } from '../engine/cost-labels.mjs'
import { freeCastStaticUsed, libraryTopCastPermissions, libraryTopGrant } from '../engine/spell-cast-helpers.mjs'
import { isGraveyardCastPermissionActive } from '../engine/domains/multiface-and-rooms.mjs'
import { exilePlayStatic } from '../engine/exile-play-statics.mjs'
import { matchesObject } from '../engine/filters.mjs'
import { graveyardCastStatic, sideboardPlayStatic } from './graveyard-cast-statics.mjs'
import { graveyardKeywordGrants, matchingSelfCastFromZone } from './cast-permissions.mjs'
import { getSeatSideboardCards } from '../engine/sideboard.mjs'
import { augmentP63aZoneSpellSummary } from '../engine/domains/casting-and-spells.mjs'
import { hasReadAheadGrantForSagas } from '../engine/domains/combat-statics.mjs'
import { getZinniaGrantedOffspringCost, canCastUndeadSprinterFromGraveyard, hasTimelineCullerWarpFromGraveyard } from '../engine/domains/combat-and-damage-shields.mjs'

// The choices a client may send with `cast-rule-spell` (SpellCastOptions in src/features/table-controller.ts). Options only the rules may
// set, such as `castWithoutPayingManaCost` and `ignoreTiming`, are not among them.
export const CLIENT_CAST_OPTIONS = Object.freeze(['costs', 'useFreeCastStatic', 'darksteelMonolithFreeCast', 'fistOfSunsAlternativeCost',
  'borderpostAlternate', 'returnLandCardId', 'roomDoorIndex', 'adventureFaceIndex', 'splitFaceIndex', 'modalBackFace', 'kicker',
  'replicateCount', 'multikickerCount', 'offspring', 'squadCount', 'bestow', 'assistPayments', 'mutate', 'mutateTop', 'spliceCardIds',
  'prototype', 'morph', 'moreThanMeetsTheEye', 'disguise', 'overload', 'xValue', 'giftPromised', 'giftTargetSeatId', 'evoke', 'blitz',
  'dash', 'spectacle', 'surge', 'freerunning', 'prowl', 'sneak', 'sneakReturnCardId', 'readAheadChapter', 'entwine', 'fuse', 'cleave',
  'modeIndexes', 'modeTargets', 'modeChooserSeatId', 'teamworkCardIds', 'buyback', 'emergeSacrificeCardId', 'bargainSacrificeCardId',
  'offeringSacrificeCardId', 'convokeCardIds', 'delveCardIds', 'improviseCardIds', 'escapeCardIds', 'escapeCostChoice', 'discardCardId',
  'awaken', 'awakenTargetCardId', 'harmonizeTapCardId', 'beamMeUpReturnCardId', 'casualtySacrificeCardId', 'conspireCardIds', 'warp', 'impending', 'webSlinging',
  'phyrexianLifePayments', 'hybridManaPayments', 'forgerFoundryExile', 'askTargetGroups', 'treasureOnlyAlternative'])

export const CLIENT_CAST_TARGETS = Object.freeze(['stackObjectId', 'targetCardId', 'targetSeatId', 'secondTargetCardId', 'secondTargetSeatId',
  'thirdTargetCardId', 'thirdTargetSeatId', 'targetCardIds', 'targetSeatIds', 'secondTargetCardIds', 'divisions', 'targetGroups'])

const pick = (payload, names) => Object.fromEntries(names.filter((name) => payload?.[name] !== undefined && payload[name] !== null)
  .map((name) => [name, payload[name]]))
export const clientCastOptions = (payload) => pick(payload, CLIENT_CAST_OPTIONS)
export const clientCastTargets = (payload) => pick(payload, CLIENT_CAST_TARGETS)

const GRAVEYARD_SOURCES = new Set(['graveyard', 'aftermath', 'escape', 'jumpStart', 'retrace', 'mayhem', 'harmonize', 'beamMeUp', 'disturb',
  'tabletDiscovery', 'graveyardPermission', 'whispersteelDagger', 'wishingWell', 'bosiumStrip', 'explorationBroodship'])
const EXILE_SOURCES = new Set(['exile', 'foretell', 'warp', 'landImpulse', 'ubaMask', 'airbend', 'forgerFoundry'])

// The zone, for the log and the zone counts, a client's source zone is.
export function castSourceLabel(sourceZone) {
  if (sourceZone === 'commander') return 'commander'
  if (sourceZone === 'sideboard') return 'sideboard'
  if (GRAVEYARD_SOURCES.has(sourceZone)) return 'graveyard'
  if (EXILE_SOURCES.has(sourceZone) || sourceZone === 'madness' || sourceZone === 'cascade') return 'exile'
  return sourceZone === 'discover' || sourceZone === 'libraryTop' ? 'library' : 'hand'
}

// The card of a cast request: the player's own zone first, then another player's graveyard or exile (a permission may reach there).
export function findCastCard(seats, turnState, seat, sourceZone, cardId) {
  const offered = getEffectCastOfferCard(seats, turnState, seat.id, sourceZone, cardId)
  if (offered) return offered
  if (sourceZone === 'commander') {
    return seat.commanderCard?.id === cardId ? seat.commanderCard
      : seat.partnerCommanderCard?.id === cardId ? seat.partnerCommanderCard : null
  }
  if (sourceZone === 'sideboard') {
    return getSeatSideboardCards(seat).find((item) => item.id === cardId) ?? null
  }
  const field = GRAVEYARD_SOURCES.has(sourceZone) ? 'graveyardCards' : EXILE_SOURCES.has(sourceZone) ? 'exileCards' : null
  if (field) return [seat, ...seats.filter((other) => other !== seat)].flatMap((owner) => owner[field] ?? []).find((card) => card.id === cardId) ?? null
  const card = sourceZone === 'libraryTop' ? seat.mainDeck?.at(-1)
    : sourceZone === 'discover' ? seat.pendingDiscover?.card
      : sourceZone === 'madness' ? seat.pendingMadness?.card
        : sourceZone === 'cascade' ? seat.pendingCascade?.card
          : seat.handCards?.find((item) => item.id === cardId)
  return card?.id === cardId ? card : null
}

// The card whose keyword ability a client activates, in the zone that ability works from.
export function findKeywordAbilityCard(seats, turnState, seat, abilityName, cardId) {
  const zone = Object.hasOwn(KEYWORD_ABILITY_SOURCE_ZONES, abilityName ?? '') ? KEYWORD_ABILITY_SOURCE_ZONES[abilityName] : 'battlefield'
  const cards = zone === 'battlefield' ? seat.battlefieldCards : zone === 'graveyard' ? seat.graveyardCards
    : zone === 'commander' ? [seat.commanderCard, seat.partnerCommanderCard].filter(Boolean) : seat.handCards
  const card = (cards ?? []).find((item) => item.id === cardId)
    ?? (abilityName === 'plot' ? plotLibraryTopCard(getPlayerStatics(seats, turnState, seat.id), seat, cardId) : null)
  return { zone, card: card ?? null }
}

// The players a static lets play this exiled card ("you may play cards exiled with this Class"): cast it (`false`) or play it as a land (`true`).
export function exilePlaySeatIds(seats, turnState, card, uses = [false, true]) {
  return seats.filter((seat) => !seat.isEliminated
    && uses.some((forLand) => exilePlayStatic(seats, turnState, card, seat.id, forLand) !== null)).map((seat) => seat.id)
}

// "You may cast <spells> without paying their mana costs" / "by paying {E}" / "you may collect evidence 10 rather than pay the mana
// cost": the static alternative costs this player may choose for the card now.
function staticCastOffers(card, seats, turnState, seat) {
  const statics = getPlayerStatics(seats, turnState, seat.id).freeCastStatics ?? []
  if (statics.length === 0) return []
  return statics.filter((entry) => !(entry.oncePerTurn && freeCastStaticUsed(turnState, entry))
    && !(entry.yourTurnOnly === true && turnState.activeSeatId !== seat.id)
    && (!Number.isSafeInteger(entry.energy) || (seat.energyCounters ?? 0) >= entry.energy)
    && matchesObject({ seats, turnState, bindings: {}, subject: null, stackObject: { controllerSeatId: entry.controllerSeatId, sourceCardId: entry.sourceCardId } },
      card, seat, entry.cards))
    .map((entry) => ({ sourceCardId: entry.sourceCardId, sourceName: findBattlefieldCard(seats, entry.sourceCardId)?.card.name ?? '',
      ...(entry.fromHand ? { fromZones: ['hand'] } : Array.isArray(entry.fromZones) ? { fromZones: [...entry.fromZones] } : {}),
      ...(entry.oncePerTurn ? { oncePerTurn: true } : {}),
      ...(entry.manaCost ? { manaCost: { ...entry.manaCost } } : {}),
      ...(Number.isSafeInteger(entry.energy) ? { energy: entry.energy } : {}),
      ...(entry.payLifeEqualToManaValue === true ? { payLifeEqualToManaValue: true } : {}),
      ...(entry.costParts?.length ? { costs: entry.costParts.map(describeCostPart) } : {}) }))
}

// RV47: the additional costs of the permanent's permission castSpell casts this card under, by the source zone the client sends with the
// cast ("by sacrificing a nonland permanent in addition to paying their other costs"); null when it casts under another permission.
function permissionCastCosts(card, seats, turnState, seat, zone) {
  const [sourceZone, grant] = zone === 'libraryTop'
    ? [zone, libraryTopGrant(libraryTopCastPermissions(seats, turnState, seat, card))]
    : zone === 'graveyard' && !isGraveyardCastPermissionActive(card.graveyardCastPermission, seat.id, turnState)
      ? ['graveyardPermission', graveyardCastStatic(seats, turnState, card, seat.id)]
      : zone === 'exile' && !card.landImpulsePermission ? ['landImpulse', exilePlayStatic(seats, turnState, card, seat.id)] : [zone, null]
  return grant?.additionalCostParts?.length ? { [sourceZone]: grant.additionalCostParts.map(describeCostPart) } : null
}

// A card's spell summary with what its zone and the player's statics add.
export function getZoneSpellSummary(card, seats, turnState, seat, zone) {
  const summary = getCardSpellSummary(card, seats, turnState, seat.id)
  if (!summary) return summary
  const offers = staticCastOffers(card, seats, turnState, seat)
  const spell = zone === 'graveyard' || zone === 'exile' ? getCardSpell(card) : null
  const selfCast = spell ? matchingSelfCastFromZone(seats, turnState, card, seat.id, zone, spell) : null
  const escapes = zone === 'graveyard' && spell
    ? escapeCostOptions(seats, turnState, card, spell, graveyardKeywordGrants(seats, turnState, card, 'escape').length > 0) : []
  const grantedMayhemCost = zone === 'graveyard' && spell && !summary.mayhemCost && spell.cost?.noMana !== true
    && graveyardKeywordGrants(seats, turnState, card, 'mayhem').length > 0
    ? { ...spell.cost.mana } : null
  const selfCastCosts = [...(selfCast?.additionalCostParts ?? []), ...(selfCast?.alternativeCost?.parts ?? [])]
  const permissionCosts = permissionCastCosts(card, seats, turnState, seat, zone)
  const grantedReadAhead = /\bSaga\b/i.test(card?.type_line ?? '')
    && hasReadAheadGrantForSagas(seats, turnState, seat.id, cardHasRule, hasLostAllAbilities)
  const zinniaOffspring = getZinniaGrantedOffspringCost(seats, turnState, seat.id, card?.type_line ?? '', cardHasRule, hasLostAllAbilities)
  const timelineGraveyardWarp = zone === 'graveyard' && hasTimelineCullerWarpFromGraveyard(card, cardHasRule)
  const undeadSprinterGraveyard = zone === 'graveyard' && canCastUndeadSprinterFromGraveyard(turnState, card, cardHasRule)
  const sideboardCastPermitted = zone === 'sideboard' && sideboardPlayStatic(seats, turnState, card, seat.id, false) !== null
  const augmented = { ...summary,
    ...(sideboardCastPermitted ? { sideboardCastPermitted: true } : {}),
    ...(zinniaOffspring && !summary.offspringCost ? { offspringCost: { ...zinniaOffspring } } : {}),
    ...(timelineGraveyardWarp ? { warpFromGraveyard: true } : {}),
    ...(undeadSprinterGraveyard ? { selfCastZone: 'graveyard' } : {}),
    ...(grantedReadAhead && !summary.readAhead ? { readAhead: true, readAheadFinalChapter: getCardRuleDefinition(card)?.sagaFinalChapter ?? 3 } : {}),
    ...(grantedMayhemCost ? { mayhemCost: grantedMayhemCost, mayhem: true } : {}),
    ...(permissionCosts ? { permissionCosts } : {}),
    ...(offers.length > 0 ? { staticCastOffers: offers } : {}),
    ...(selfCast ? { selfCastZone: zone, ...(selfCast.alternativeCost?.mana ? { selfCastCost: { ...selfCast.alternativeCost.mana } } : {}),
      ...(selfCastCosts.length > 0 ? { selfCastCosts: selfCastCosts.map(describeCostPart) } : {}) } : {}),
    ...(escapes.some((entry) => entry.granted) ? { escapeCost: { ...escapes[0].manaCost }, escapeExileCount: escapes[0].exileCount,
      ...(escapes.length > 1 ? { escapeOptions: escapes.map((entry) => ({ manaCost: { ...entry.manaCost }, exileCount: entry.exileCount })) } : {}) } : {}) }
  return augmentP63aZoneSpellSummary(augmented, card, seats, turnState, seat, zone, spell)
}

// A card's keyword abilities in the hand or on top of the library, with a granted foretell or plot and the costs statics reduce.
export function getZoneKeywordSummary(card, seats, turnState, seat, zone) {
  const summary = getCardKeywordAbilitySummary(card, seats, turnState)
  const statics = getPlayerStatics(seats, turnState, seat.id)
  const added = {}
  const foretell = zone !== 'hand' ? null : summary?.foretell
    ?? (handForetellGrant(statics, card) ? { keyword: 'Foretell', sourceZone: 'hand', manaCost: { generic: 2 } } : null)
  if (foretell) {
    const entries = specialActionStatics(statics, 'foretell')
    added.foretell = { ...foretell, manaCost: reducedSpecialActionCost(foretell.manaCost, entries), ...(entries.some((entry) => entry.anyTurn === true) ? { anyTurn: true } : {}) }
  }
  const printed = wholeCardManaCost([getCardSpell(card)?.cost, getCardSpell(card, 1)?.cost])
  const plot = zone === 'hand' ? summary?.plot
    : plotLibraryTopCard(statics, seat, card.id) && (summary?.plot || printed)
      ? { keyword: 'Plot', sourceZone: 'hand', sorcerySpeed: true, manaCost: { ...(printed ?? summary.plot.manaCost) } } : null
  if (plot) added.plot = { ...plot, manaCost: reducedSpecialActionCost(plot.manaCost, zone === 'hand' ? specialActionStatics(statics, 'plot') : []) }
  if (zone === 'libraryTop') return Object.keys(added).length > 0 ? added : null
  return summary || Object.keys(added).length > 0 ? { ...summary, ...added } : summary
}
