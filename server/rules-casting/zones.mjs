import { cardHasRule, getCardEquipAbility, getCardSpell, getPlayerStatics, isOriginallyPrintedInArabianNights } from '../card-rules.mjs'
import { activeRuleList, normalizeSpell } from '../engine/card-definition.mjs'
import { castOrigin, libraryTopCastPermissions, paysForPermission, halfColoredCard, xSetByAlternativeCost } from '../engine/spell-cast-helpers.mjs'
import { getGrantedWebSlingingCost, isGraveyardAbilitiesRemoved } from '../engine/domains/ability-grants-and-emblems.mjs'
import { cardHasEffectiveMadness, getGrantedAltKeywordCost } from '../engine/domains/casting-and-spells.mjs'
import { auguryUnusedCardTypes, canPlayFromSenTripletsHand, isCorneredMarketProhibited } from '../engine/domains/choices-and-players.mjs'
import { didNonZombieCreatureDieThisTurn, getAngelicArbiterCastError, hasTimelineCullerWarpFromGraveyard } from '../engine/domains/combat-and-damage-shields.mjs'
import { canUseMoreThanMeetsTheEye, isGraveyardCastPermissionActive } from '../engine/domains/multiface-and-rooms.mjs'
import { getGrantedHarmonizeCost } from '../engine/domains/trigger-and-counter-statics.mjs'
import { hasCantPlayLandsOrCastFromHand, isAbeyanceLocked } from '../engine/domains/zone-statics-and-locks.mjs'
import { escapeCostOptions, preferredCost } from '../engine/exile-and-escape-helpers.mjs'
import { exilePlayStatic } from '../engine/exile-play-statics.mjs'
import { matchesObject } from '../engine/filters.mjs'
import { withEntwineCostParts } from '../engine/keyword-action-costs.mjs'
import { evaluateCondition } from '../engine/quantities.mjs'
import { castOnlyFromOwnZonesError } from '../engine/regeneration-and-cost-rules.mjs'
import { getSeatSideboardCards } from '../engine/sideboard.mjs'
import { getGrantedBeamMeUp } from '../engine/damage-history.mjs'
import { graveyardCastStatic, sideboardPlayStatic } from './graveyard-cast-statics.mjs'
import { isModalPermanentBack, modalBackCost, modalBackView } from '../faces/modal-faces.mjs'
import { findPlayerEffects, hasPlayerEffect } from '../rules-state/player-effects.mjs'
import { getBlockingPendingInteractionError, hasPendingInteraction } from '../rules-state/pending-interaction.mjs'
import { isPrepared } from '../faces/prepared.mjs'
import { getRoomDoorFaces } from '../faces/room-rules.mjs'
import { deriveCardCharacteristics, effectSourceEntry, findBattlefieldCard, hasCreatureSubtype,
  hasLostAllAbilities, isCreature } from '../rules-characteristics.mjs'
import { getCounterAmount } from '../rules-state/rules-counters.mjs'
import { getManaPayment } from '../rules-mana.mjs'
import { graveyardKeywordGrants, matchingSelfCastFromZone } from './cast-permissions.mjs'
import { spellFaceKind, spellFaceView } from '../faces/spell-faces.mjs'
import { transformedFaceSpell } from '../faces/face-transitions.mjs'
import { getCardFaceTypeLine, OFFER_ZONE_FIELDS } from './shared.mjs'

// B2: the back face's own permanent spell (its stored back surfaces), with the front's cast options.
function modalBackFaceSpell(card, definition) {
  const back = getCardSpell(modalBackView(card))
  return back ? { ...back, castOptions: { ...back.castOptions, ...definition.castOptions } } : definition
}

// The open effect engine cast offer that lets this player cast this card from
// this source zone (see engine/index.mjs), or null.
function engineCastOffer(turnState, actorSeatId, sourceZone, cardId) {
  const pending = turnState.pendingKeywordChoice
  const decision = pending?.kind === 'effect-decision' ? pending.decision : null
  if (decision?.type !== 'castOffer' || decision.chooserSeatId !== actorSeatId || decision.sourceZone !== sourceZone) return null
  return decision.options.find((option) => option.id === cardId) ?? null
}

export function resolveCastSourceAndPermissions(ctx) {
  const { actorSeatId, cardId, seats, turnState } = ctx
  let { choices, definition } = ctx
  definition = normalizeSpell(definition)
  // B27: Entwine paid with a cost that isn't mana (an optional cost `entwine`).
  choices = withEntwineCostParts(definition, choices)
  if (!turnState.rulesEnabled || turnState.gameOver) return { ok: false, error: 'Spells cannot be cast right now.' }
  if (turnState.epicLockedSeatIds?.includes(actorSeatId)) {
    return { ok: false, error: 'Epic prevents you from casting spells for the rest of the game.' }
  }
  // NC1: an effect with a spell filter is checked with the other "can't cast" rules below.
  if (findPlayerEffects(turnState, 'cantCastSpells', actorSeatId).some((effect) => effect.spells === undefined)) {
    return { ok: false, error: 'An effect prevents you from casting spells right now.' }
  }
  const angelicArbiterCastErr = getAngelicArbiterCastError(seats, turnState, actorSeatId, cardHasRule, hasLostAllAbilities)
  if (angelicArbiterCastErr) return { ok: false, error: angelicArbiterCastErr }
  const sourceZone = choices.sourceZone ?? 'hand'
  // A spell an effect offers while it resolves (source zone 'effect'): the
  // offer says where the card is, or that it is a copy, and how it is cast.
  const effectCastOffer = sourceZone === 'effect'
    ? engineCastOffer(turnState, actorSeatId, sourceZone, cardId) : null
  if (sourceZone === 'effect' && !effectCastOffer) {
    return { ok: false, error: 'That spell is not offered to cast right now.' }
  }
  const offerOwner = effectCastOffer && effectCastOffer.copy !== true
    ? seats.find((item) => item.id === effectCastOffer.seatId) : null
  const offerIsCommand = effectCastOffer?.zone === 'command' && effectCastOffer.copy !== true
  const offerCommandCard = offerIsCommand
    ? (offerOwner?.commanderCard?.id === cardId ? offerOwner.commanderCard
      : offerOwner?.partnerCommanderCard?.id === cardId ? offerOwner.partnerCommanderCard : undefined)
    : undefined
  const offerZoneCards = offerOwner && !offerIsCommand
    ? (effectCastOffer.zone === 'sideboard'
      ? getSeatSideboardCards(offerOwner)
      : offerOwner[OFFER_ZONE_FIELDS[effectCastOffer.zone]])
    : null
  const offerZoneIndex = Array.isArray(offerZoneCards) ? offerZoneCards.findIndex((item) => item.id === cardId) : -1
  // The zone the spell is cast from, for the rules that depend on it.
  const castZone = effectCastOffer ? (effectCastOffer.copy === true ? 'copy' : effectCastOffer.zone) : sourceZone
  const explorationBroodshipSource = sourceZone === 'explorationBroodship'
    ? seats.find((seat) => seat.id === actorSeatId)?.battlefieldCards?.find((permanent) =>
      cardHasRule(permanent, 'grantsPermanentSpellCastFromGraveyard', seats, turnState) === true
      && permanent.explorationBroodshipCastTurnNumber !== turnState.turnNumber)
    : null
  // A16: "You may cast this card from your graveyard, but not from anywhere else" (engine/a16-additive.mjs).
  const onlyZonesError = castOnlyFromOwnZonesError(seats, definition, cardId, actorSeatId)
  if (onlyZonesError) return { ok: false, error: onlyZonesError }
  if (castZone === 'hand'
    && seats.find((seat) => seat.id === actorSeatId)?.memoryVesselRestriction) {
    return { ok: false, error: 'Memory Vessel prevents casting spells from your hand until your next turn.' }
  }
  const whispersteelPermission = sourceZone === 'whispersteelDagger'
    ? (turnState.spellCastingPermissions ?? []).find((permission) =>
      permission.controllerSeatId === actorSeatId
      && permission.scope === 'creatureSpells'
      && Number.isSafeInteger(permission.graveyardSeatId)
      && seats.some((graveyardOwner) =>
        graveyardOwner.id === permission.graveyardSeatId
        && (graveyardOwner.graveyardCards ?? []).some((card) => card.id === cardId))
      && (permission.duration === 'game'
        || permission.duration === 'endOfCurrentTurn'
          && permission.grantedAtTurnNumber === turnState.turnNumber))
    : null
  if (choices.borderpostAlternate !== undefined
    && typeof choices.borderpostAlternate !== 'boolean') {
    return { ok: false, error: 'Choose whether to pay the Borderpost alternate cost.' }
  }
  if (choices.forgerFoundryExile !== undefined
    && typeof choices.forgerFoundryExile !== 'boolean') {
    return { ok: false, error: 'Choose whether to exile the spell with Forger’s Foundry.' }
  }
  const borderpostAlternate = choices.borderpostAlternate === true
  if (borderpostAlternate && (!definition?.castOptions?.borderpost
    || definition.castOptions.borderpostReturnBasicLand !== true || sourceZone !== 'hand')) {
    return { ok: false, error: 'This card has no supported Borderpost alternate cost.' }
  }
  if (!borderpostAlternate && choices.returnLandCardId !== undefined) {
    return { ok: false, error: 'Choose a land only when paying the Borderpost alternate cost.' }
  }
  const isPanglacialCast = sourceZone === 'library'
    && (definition?.castWhileSearching === true || definition?.traits?.castWhileSearching === true)
    && seats.some((item) => item.id === actorSeatId && item.pendingLandcycling)
  const prePriorityError = getBlockingPendingInteractionError(turnState, seats, 'taking another action', {
    onlyKinds: ['keywordChoice', 'rhysticCavePayment', 'landcycling'],
    excludeKinds: [
      ...(effectCastOffer ? ['keywordChoice'] : []),
      ...(isPanglacialCast ? ['landcycling'] : []),
    ],
  })
  if (prePriorityError) return { ok: false, error: prePriorityError }
  const graveyardCastZones = new Set([
    'graveyard',
    'wishingWell',
    'bosiumStrip',
    'whispersteelDagger',
    'aftermath',
    'escape',
    'jumpStart',
    'retrace',
    'mayhem',
    'harmonize',
    'beamMeUp',
    'disturb',
    'tabletDiscovery',
    'explorationBroodship',
    'graveyardPermission',
  ])
  const isGraveyardCast = graveyardCastZones.has(sourceZone)
  const hasPendingPermission = (sourceZone === 'madness'
    && seats.some((item) => item.id === actorSeatId && item.pendingMadness))
    || (sourceZone === 'cascade'
      && seats.some((item) => item.id === actorSeatId && item.pendingCascade?.keywordCascade))
    || (sourceZone === 'discover'
      && seats.some((item) => item.id === actorSeatId
        && item.pendingDiscover?.card?.id === cardId))
    || (sourceZone === 'ubaMask'
      && turnState.activeSeatId === actorSeatId
      && seats.some((item) => item.id === actorSeatId
        && item.exileCards?.some((card) => card.id === cardId
          && card.ubaMaskPermissionTurnNumber === turnState.turnNumber)))
    || (sourceZone === 'wishingWell'
      && seats.some((owner) => (owner.graveyardCards ?? []).some((card) =>
        card.id === cardId
        && card.wishingWellCastPermission?.controllerSeatId === actorSeatId
        && card.wishingWellCastPermission?.grantedAtTurnNumber === turnState.turnNumber)))
    || Boolean(effectCastOffer)
  if (turnState.prioritySeatId !== actorSeatId && !hasPendingPermission) {
    return { ok: false, error: 'Only the player with priority can cast a spell.' }
  }
  const seat = seats.find((item) => item.id === actorSeatId && item.resumeToken && !item.isEliminated)
  if (!seat) return { ok: false, error: 'Only a player still in the game can cast a spell.' }
  const postPriorityError = getBlockingPendingInteractionError(turnState, seats, 'taking another action', {
    onlyKinds: ['wardPayment', 'rhysticCavePayment', 'madness', 'cascade', 'discover'],
    onlyKeywordCascade: true,
    allowPredicate: (entry) => (
      (entry.kind === 'madness' && entry.seatId === actorSeatId && sourceZone === 'madness')
      || (entry.kind === 'cascade' && entry.seatId === actorSeatId && sourceZone === 'cascade')
      || (entry.kind === 'discover' && entry.seatId === actorSeatId && sourceZone === 'discover'
        && entry.payload?.card?.id === cardId)
    ),
  })
  if (postPriorityError) return { ok: false, error: postPriorityError }
  if (hasPendingInteraction(null, [seat], {
    onlyKinds: ['inspection', 'discover', 'cascade'],
    allowPredicate: (entry) => (
      (entry.kind === 'discover' && sourceZone === 'discover')
      || (entry.kind === 'cascade' && sourceZone === 'cascade')
    ),
  })) {
    return { ok: false, error: 'Resolve your current library choice before casting a spell.' }
  }
  const ownHandIndex = seat.handCards.findIndex((card) => card.id === cardId)
  // P6.5D (Sen Triplets): may cast spells from target opponent's hand this turn.
  const senTripletsHandOwner = sourceZone === 'hand' && ownHandIndex < 0
    ? seats.find((opp) => opp.id !== actorSeatId && !opp.isEliminated
      && canPlayFromSenTripletsHand(actorSeatId, opp.id, turnState)
      && (opp.handCards ?? []).some((c) => c.id === cardId)) ?? null
    : null
  const handOwner = senTripletsHandOwner ?? seat
  const handIndex = senTripletsHandOwner
    ? senTripletsHandOwner.handCards.findIndex((card) => card.id === cardId)
    : ownHandIndex
  const graveyardOwner = sourceZone === 'whispersteelDagger'
    ? seats.find((item) => item.id === whispersteelPermission?.graveyardSeatId)
    : sourceZone === 'wishingWell'
      ? seats.find((item) => (item.graveyardCards ?? []).some((card) =>
        card.id === cardId
        && card.wishingWellCastPermission?.controllerSeatId === actorSeatId
        && card.wishingWellCastPermission?.grantedAtTurnNumber === turnState.turnNumber))
    : sourceZone === 'graveyardPermission'
      ? ((seat.graveyardCards ?? []).some((card) => card.id === cardId)
        ? seat
        : seats.find((item) => (item.graveyardCards ?? []).some((card) => card.id === cardId)) ?? seat)
    : seat
  const graveyardIndex = (graveyardOwner?.graveyardCards ?? [])
    .findIndex((card) => card.id === cardId)
  const exileIndex = (seat.exileCards ?? []).findIndex((card) => card.id === cardId)
  const landImpulseExileLocation = sourceZone === 'landImpulse'
    ? seats.map((owner) => ({
      owner,
      index: (owner.exileCards ?? []).findIndex((card) =>
        card.id === cardId
        && ((card.landImpulsePermission?.controllerSeatId === actorSeatId
          && (card.landImpulsePermission.whileYouControl === undefined
            || (seat.battlefieldCards ?? []).some((perm) => matchesObject(
              { seats, turnState, bindings: {}, subject: null, stackObject: { controllerSeatId: actorSeatId, sourceCardId: card.landImpulsePermission.sourceCardId ?? '' } },
              perm, seat, card.landImpulsePermission.whileYouControl,
            ))))
          || exilePlayStatic(seats, turnState, card, actorSeatId, false) !== null)),
    })).find((entry) => entry.index >= 0)
    : null
  const libraryTopIndex = (sourceZone === 'libraryTop' || isPanglacialCast)
    ? (seat.mainDeck ?? []).findIndex((card) => card.id === cardId)
    : -1
  // P6.4F (Xanathar): may play top card of target opponent's library until end of turn.
  const opponentLibraryTopOwner = sourceZone === 'libraryTop' && libraryTopIndex < 0
    ? seats.find((opp) => opp.id !== actorSeatId && !opp.isEliminated
      && opp.mainDeck?.at(-1)?.id === cardId
      && findPlayerEffects(turnState, 'playOpponentLibraryTop', actorSeatId).some((e) => e.targetSeatId === opp.id)) ?? null
    : null
  const sideboardCard = sourceZone === 'sideboard'
    ? getSeatSideboardCards(seat).find((card) => card.id === cardId)
    : undefined
  const zoneCard = effectCastOffer
    ? effectCastOffer.copy === true ? effectCastOffer.spellCard : offerIsCommand ? offerCommandCard : offerZoneCards?.[offerZoneIndex]
    : sourceZone === 'hand'
    ? handOwner.handCards[handIndex]
    : isGraveyardCast
      ? graveyardOwner?.graveyardCards?.[graveyardIndex]
        : sourceZone === 'exile'
          ? seat.exileCards?.[exileIndex]
        : sourceZone === 'foretell'
          ? seat.exileCards?.[exileIndex]
          : sourceZone === 'warp'
            ? seat.exileCards?.[exileIndex]
          : sourceZone === 'ubaMask'
            ? seat.exileCards?.[exileIndex]
            : sourceZone === 'landImpulse'
                ? landImpulseExileLocation?.owner.exileCards?.[landImpulseExileLocation.index]
              : sourceZone === 'airbend'
                ? seat.exileCards?.[exileIndex]
          : sourceZone === 'madness'
        ? seat.pendingMadness?.card
        : sourceZone === 'cascade' && seat.pendingCascade?.keywordCascade
          ? seat.pendingCascade.card
          : sourceZone === 'discover'
            ? seat.pendingDiscover?.card
          : sourceZone === 'libraryTop' || isPanglacialCast
            ? (opponentLibraryTopOwner ? opponentLibraryTopOwner.mainDeck.at(-1) : seat.mainDeck?.[libraryTopIndex])
          : sourceZone === 'sideboard'
            ? sideboardCard
          : sourceZone === 'commander'
            ? (seat.commanderCard?.id === cardId
              ? seat.commanderCard
              : seat.partnerCommanderCard?.id === cardId
                ? seat.partnerCommanderCard
                : undefined)
          : undefined
  // MF1: an Adventure or Omen face is cast with its own characteristics only (715.3a).
  // MF3: so is a prepare spell, from its copy only.
  const castsPrepareCopy = definition?.face?.adventure === true && Boolean(zoneCard?.prepareCopy) && choices.adventureFaceIndex === 1
  const castsSpellFace = castsPrepareCopy
    || definition?.face?.adventure === true && spellFaceKind(zoneCard, choices.adventureFaceIndex) !== null
  const spellFaceSubKind = castsSpellFace && !castsPrepareCopy ? spellFaceKind(zoneCard, choices.adventureFaceIndex) : null
  const modalSpellFace = spellFaceSubKind === 'modal'
  const vengeanceSpellFace = spellFaceSubKind === 'vengeance'
  if (zoneCard?.prepareCopy && !(castsPrepareCopy && isPrepared(turnState, zoneCard.prepareCopy.sourceCardId))) {
    return { ok: false, error: 'Only a prepared permanent\u2019s spell can be cast from its copy.' }
  }
  if (vengeanceSpellFace && sourceZone !== 'graveyard' && sourceZone !== 'aftermath') {
    return { ok: false, error: 'Cast this Vengeance spell only from your graveyard.' }
  }
  if (!vengeanceSpellFace && sourceZone === 'aftermath' && spellFaceKind(zoneCard, 1) === 'vengeance') {
    return { ok: false, error: 'Choose the Vengeance face to cast this card from your graveyard.' }
  }
  // RV47: a half of a split card and a door of a Room are cast with their own colors (a fused spell has both halves').
  const castHalf = definition?.face?.split === true && choices.fuse !== true ? definition.face.splitIndex
    : definition?.face?.room === true ? definition.face.roomDoor : undefined
  const card = castsSpellFace ? spellFaceView(zoneCard, choices.adventureFaceIndex, definition)
    : Number.isSafeInteger(castHalf) ? halfColoredCard(zoneCard, castHalf) : zoneCard
  // R1A: the zone the card is cast from (server/engine/cast-origin.mjs).
  const spellCastOrigin = castOrigin(seats, zoneCard, sourceZone, castZone)
  if (!card || card.id !== cardId) {
    return { ok: false, error: isGraveyardCast
      ? sourceZone === 'whispersteelDagger'
        ? 'That creature spell is not available in a damaged player’s graveyard.'
        : 'That card is not in your graveyard.'
      : sourceZone === 'madness'
        ? 'That card is not awaiting a Madness choice.'
        : sourceZone === 'cascade'
          ? 'That card is not available from Cascade.'
            : sourceZone === 'warp'
              ? 'That card is not available to cast after Warp.'
            : sourceZone === 'foretell'
              ? 'That card is not available to cast with Foretell.'
              : sourceZone === 'landImpulse'
                ? 'That card is not available to cast with the land permission.'
              : sourceZone === 'airbend'
                ? 'That card is not available to cast with Airbend.'
              : sourceZone === 'discover'
                ? 'That card is not available to cast with Discover.'
                : sourceZone === 'effect'
                  ? 'That spell is no longer available to cast.'
              : 'That card is not in your hand.' }
  }
  if (sourceZone === 'explorationBroodship') {
    const typeLine = (card.type_line ?? '').split(/\s+[—-]/, 1)[0]
    if (!explorationBroodshipSource
      || !/\b(?:Artifact|Battle|Creature|Enchantment|Planeswalker)\b/i.test(typeLine)) {
      return { ok: false, error: 'Exploration Broodship only permits casting a permanent spell from your graveyard once during each of your turns.' }
    }
  } else if (choices.explorationBroodshipSacrificeLandCardId !== undefined) {
    return { ok: false, error: 'Choose a land sacrifice only when casting with Exploration Broodship.' }
  }
  const wishingWellPermission = sourceZone === 'wishingWell'
    ? card.wishingWellCastPermission
    : null
  if (sourceZone === 'wishingWell') {
    const source = findBattlefieldCard(seats, wishingWellPermission?.sourceCardId)?.card
    if (!source || wishingWellPermission?.controllerSeatId !== actorSeatId
      || wishingWellPermission?.grantedAtTurnNumber !== turnState.turnNumber
      || Number(card.cmc ?? card.mana_value ?? 0) !== wishingWellPermission.manaValue
      || getCounterAmount(source, 'coin') !== wishingWellPermission.manaValue
      || !/\b(?:Instant|Sorcery)\b/i.test(
        (card.type_line ?? '').split(/\s+[—-]/, 1)[0])) {
      return { ok: false, error: 'That card is not available to cast with Wishing Well.' }
    }
  }
  const battlefieldArtifacts = seats.flatMap((owner) => owner.battlefieldCards ?? [])
  const fromGraveyardZone = isGraveyardCast || castZone === 'graveyard'
  const fromLibraryZone = sourceZone === 'libraryTop' || castZone === 'library'
  const fromExileZone = castZone === 'exile' || ['exile', 'airbend', 'cascade', 'discover', 'foretell', 'landImpulse', 'madness', 'ubaMask', 'warp'].includes(sourceZone)
  if ((fromGraveyardZone || fromLibraryZone)
    && battlefieldArtifacts.some((permanent) =>
      cardHasRule(permanent, 'prohibitsCastingFromGraveyardsAndLibraries', seats, turnState) === true)) {
    return { ok: false, error: "Grafdigger's Cage prevents casting spells from graveyards and libraries." }
  }
  const cardTypeHeadForZoneLock = (card.type_line ?? '').split(/\s+[—-]\s+/, 1)[0]
  const isCreatureSpellForZoneLock = /\bCreature\b/i.test(cardTypeHeadForZoneLock)
  const fromCommandZone = sourceZone === 'commander' || castZone === 'command'
  const zoneCastBlocker = seats.flatMap((owner) => (owner.battlefieldCards ?? []).map((permanent) => ({ owner, permanent }))).find(({ owner, permanent }) =>
    activeRuleList(seats, turnState, permanent, 'cantCastFromZones').some((rule) =>
      (rule.opponentsOnly !== true || owner.id !== actorSeatId)
      && (rule.noncreatureOnly !== true || !isCreatureSpellForZoneLock)
      && (fromGraveyardZone && rule.zones.includes('graveyard')
        || fromExileZone && rule.zones.includes('exile')
        || fromLibraryZone && rule.zones.includes('library')
        || fromCommandZone && rule.zones.includes('command'))))?.permanent
  if (zoneCastBlocker) {
    return { ok: false, error: `${zoneCastBlocker.name} prevents casting that spell from that zone.` }
  }
  // P6.5E (Experimental Frenzy): You can't cast spells from your hand.
  if (castZone === 'hand' && hasCantPlayLandsOrCastFromHand(seats, turnState, actorSeatId, { cardHasRule, hasLostAllAbilities })) {
    return { ok: false, error: "Experimental Frenzy prevents casting spells from your hand." }
  }
  // P6.5E (Abeyance): target player can't cast instant or sorcery spells this turn.
  if (/\b(?:Instant|Sorcery)\b/i.test((card.type_line ?? '').split(/\s+[—-]\s+/, 1)[0])
    && isAbeyanceLocked(turnState, actorSeatId)) {
    return { ok: false, error: "Abeyance prevents you from casting instant or sorcery spells this turn." }
  }
  if (isOriginallyPrintedInArabianNights(card)
    && battlefieldArtifacts.some((permanent) =>
      cardHasRule(permanent, 'prohibitsArabianNightsSpellsAndLandPlays') === true)) {
    return { ok: false, error: 'City in a Bottle prevents casting cards originally printed in Arabian Nights.' }
  }
  if (isCorneredMarketProhibited(seats, turnState, card, false, cardHasRule)) {
    return { ok: false, error: `Cornered Market prevents casting ${card.name} because a nontoken permanent with that name is on the battlefield.` }
  }
  const cardTypeHead = (card.type_line ?? '').split(/\s+[—-]\s+/, 1)[0]
  const isCreatureCard = /\bCreature\b/i.test(cardTypeHead)
  const isArtifactCard = /\bArtifact\b/i.test(cardTypeHead)
  const isEnchantmentCard = /\bEnchantment\b/i.test(cardTypeHead)
  const wardOfBones = battlefieldArtifacts.some((permanent) => {
    if (!cardHasRule(permanent, 'restrictsOpponentSpellsAndLandPlaysByPermanentCounts')) return false
    const controller = seats.find((owner) => owner.battlefieldCards?.some((card) => card.id === permanent.id))
    if (controller?.id === actorSeatId) return false
    const actor = seats.find((owner) => owner.id === actorSeatId)
    const countType = (seat, type) => seat?.battlefieldCards?.filter((item) =>
      new RegExp(`\\b${type}\\b`, 'i').test((item.type_line ?? '').split(/\s+[—-]/, 1)[0])).length ?? 0
    return isCreatureCard && countType(actor, 'Creature') > countType(controller, 'Creature')
      || isArtifactCard && countType(actor, 'Artifact') > countType(controller, 'Artifact')
      || isEnchantmentCard && countType(actor, 'Enchantment') > countType(controller, 'Enchantment')
  })
  if (wardOfBones) return { ok: false, error: 'Ward of Bones prevents casting that spell.' }
  if (sourceZone === 'whispersteelDagger'
    && (!whispersteelPermission || !isCreature(
      card,
      deriveCardCharacteristics(card, turnState.continuousEffects ?? [], seats, turnState),
    ))) {
    return { ok: false, error: 'Whispersteel Dagger only permits casting creature spells from the damaged player’s graveyard.' }
  }
  const airbendPermission = sourceZone === 'airbend'
    ? card.airbendCastPermission
    : null
  const airbendCast = airbendPermission?.ownerSeatId === actorSeatId
    && typeof airbendPermission.sourceCardId === 'string'
  if (sourceZone === 'airbend' && !airbendCast) {
    return { ok: false, error: 'That card is not available to cast with Airbend.' }
  }
  if (sourceZone !== 'airbend'
    && (seat.exileCards ?? []).some((exiledCard) =>
      exiledCard.id === cardId
      && exiledCard.airbendCastPermission?.ownerSeatId === actorSeatId)) {
    return { ok: false, error: 'That card must be cast through its Airbend permission.' }
  }
  const godsendRestriction = seats.some((owner) =>
    (owner.battlefieldCards ?? []).some((permanent) => {
      if (owner.id === actorSeatId
        || cardHasRule(permanent, 'preventsCastingNamesExiledWithSource') !== true) {
        return false
      }
      const cardName = card.name?.toLocaleLowerCase('en')
      return (cardName?.length ?? 0) > 0
        && seats.some((exileOwner) =>
          (exileOwner.exileCards ?? []).some((exiledCard) =>
            exiledCard.exiledWithCardId === permanent.id
            && exiledCard.name?.toLocaleLowerCase('en') === cardName))
    }))
  if (godsendRestriction) {
    return { ok: false, error: 'An opponent controls Godsend with a card of that name exiled with it.' }
  }
  if (actorSeatId !== turnState.activeSeatId) {
    const activeSeat = seats.find((item) => item.id === turnState.activeSeatId)
    const flailRestrictsCasting = (activeSeat?.battlefieldCards ?? []).some((equipment) => {
      if (getCardEquipAbility(equipment)?.attached.preventsOpponentsCastingDuringControllerTurn !== true
        || typeof equipment.attachedToCardId !== 'string') return false
      const attached = findBattlefieldCard(seats, equipment.attachedToCardId)
      const characteristics = attached
        ? deriveCardCharacteristics(
          attached.card,
          turnState.continuousEffects ?? [],
          seats,
          turnState,
        )
        : null
      return Boolean(attached && isCreature(attached.card, characteristics))
    })
    if (flailRestrictsCasting) {
      return { ok: false, error: 'An opponent’s attached Conqueror’s Flail prevents you from casting spells during its controller’s turn.' }
    }
  }
  if (!definition) {
    return { ok: false, error: 'This card cannot be cast as a spell.' }
  }
  const roomFaces = getRoomDoorFaces(card)
  const adventureFaceIndex = choices.adventureFaceIndex
  const adventureFace = Number.isSafeInteger(adventureFaceIndex)
    ? zoneCard.card_faces?.[adventureFaceIndex]
    : null
  if ((definition.face.adventure === true && !castsSpellFace)
    || (definition.face.adventure !== true && adventureFaceIndex !== undefined)) {
    return { ok: false, error: 'Choose a supported Adventure spell face before casting this card.' }
  }
  if ((roomFaces && (definition.face.room !== true
    || !Number.isSafeInteger(definition.face.roomDoor)
    || definition.face.roomDoor < 0 || definition.face.roomDoor >= roomFaces.length
    || choices.roomDoorIndex !== definition.face.roomDoor))
    || (!roomFaces && (definition.face.room === true || choices.roomDoorIndex !== undefined))) {
    return { ok: false, error: 'Choose a valid Room door before casting this card.' }
  }
  // A split card: the definition is the half the caster chose.
  if ((definition.face.split === true && choices.splitFaceIndex !== definition.face.splitIndex)
    || (definition.face.split !== true && choices.splitFaceIndex !== undefined)) {
    return { ok: false, error: 'Choose a half of this split card to cast.' }
  }
  // EK4: a split card's Aftermath half is cast only from its owner's
  // graveyard (702.127a), and only it is cast that way.
  if (definition.face.split === true && (definition.face.aftermath === true) !== (sourceZone === 'aftermath')) {
    return { ok: false, error: definition.face.aftermath === true
      ? 'Cast this Aftermath half only from your graveyard.' : 'Only the Aftermath half of this card is cast from the graveyard.' }
  }
  if (sourceZone === 'libraryTop' && !opponentLibraryTopOwner
    && libraryTopIndex !== seat.mainDeck.length - 1) {
    return { ok: false, error: 'Only the top card of your library may be cast from there.' }
  }
  // RV47: what lets the player cast the top card (engine/cast-permission-choice.mjs).
  const libraryTopPermissions = sourceZone === 'libraryTop' && !opponentLibraryTopOwner ? libraryTopCastPermissions(seats, turnState, seat, card) : null
  if (libraryTopPermissions && !libraryTopPermissions.unconditional && libraryTopPermissions.grants.length === 0) {
    return { ok: false, error: 'This card has no supported permission to be cast from the top of your library.' }
  }
  const nextSpellImprovisePermission = (turnState.nextSpellImprovisePermissions ?? [])
    .some((permission) =>
      permission.controllerSeatId === actorSeatId
      && permission.grantedAtTurnNumber === turnState.turnNumber)
  const nextSpellConvokePermission = (turnState.nextSpellConvokePermissions ?? [])
    .some((permission) =>
      permission.controllerSeatId === actorSeatId
      && permission.grantedAtTurnNumber === turnState.turnNumber)
  // V3: a permission may be for the next creature spell only ("the next creature spell you cast this turn can't be countered").
  // RV43S: judged by the face being cast (715.3, 709.3).
  const castFaceTypeLine = definition.face.adventure === true ? adventureFace?.type_line ?? ''
    : getCardFaceTypeLine(card, definition.face.split === true ? definition.face.splitIndex : 0) ?? ''
  const nextSpellUncounterablePermission = (turnState.nextSpellUncounterablePermissions ?? [])
    .some((permission) =>
      permission.controllerSeatId === actorSeatId
      && (permission.spellType !== 'Creature' || /\bCreature\b/i.test(castFaceTypeLine))
      // A12: the next instant or sorcery spell.
      && (permission.spellType !== 'InstantOrSorcery' || /\b(?:Instant|Sorcery)\b/i.test(castFaceTypeLine))
      && permission.grantedAtTurnNumber === turnState.turnNumber)
  const nextSpellAnyTypeManaPermission =
    (turnState.nextSpellAnyTypeManaPermissions ?? []).find((permission) =>
      permission.controllerSeatId === actorSeatId
      && permission.grantedAtTurnNumber === turnState.turnNumber)
  const nextSpellAffinityPermission =
    (turnState.nextSpellAffinityPermissions ?? []).find((permission) =>
      permission.controllerSeatId === actorSeatId
      && (permission.spellType !== 'Noncreature' || !/\bCreature\b/i.test(card.type_line ?? ''))
      && permission.grantedAtTurnNumber === turnState.turnNumber)
  if (choices.moreThanMeetsTheEye !== undefined
    && typeof choices.moreThanMeetsTheEye !== 'boolean') {
    return { ok: false, error: 'Choose whether to cast this card with More Than Meets the Eye.' }
  }
  const moreThanMeetsTheEye = choices.moreThanMeetsTheEye === true
  // B2: the back face of a modal double-faced card with two permanent faces (modal-faces.mjs).
  if (choices.modalBackFace !== undefined && typeof choices.modalBackFace !== 'boolean') {
    return { ok: false, error: 'Choose whether to cast the back face.' }
  }
  const modalBackFace = choices.modalBackFace === true
  // RV44S: also as an effect or a permission lets the player cast the card from another zone (712.11).
  if (modalBackFace && (!['hand', 'commander', 'effect', 'landImpulse', 'ubaMask', 'airbend'].includes(sourceZone) || effectCastOffer?.transformed === true
    || !isModalPermanentBack(card) || !modalBackCost(card))) {
    return { ok: false, error: 'That card has no back face that can be cast.' }
  }
  // TF3 (round 29): or an effect's offer to cast it transformed (a defeated Siege).
  const castTransformedFace = sourceZone === 'disturb' || moreThanMeetsTheEye || modalBackFace || effectCastOffer?.transformed === true
  if (moreThanMeetsTheEye && !canUseMoreThanMeetsTheEye(card, definition, sourceZone, choices, effectCastOffer)) {
    return { ok: false, error: 'That card has no supported More Than Meets the Eye face and cost.' }
  }
  if (castTransformedFace) {
    const otherOptionalChoices = [
      choices.morph,
      choices.disguise,
      choices.prototype,
      choices.evoke,
      choices.blitz,
      choices.dash,
      choices.overload,
      choices.awaken,
      choices.bestow,
    ]
    if (otherOptionalChoices.some((choice) => choice === true)) {
      return { ok: false, error: 'A transformed-face cast cannot use another alternate cost.' }
    }
  }
  const grantedMayhem = sourceZone === 'mayhem' && graveyardKeywordGrants(seats, turnState, card, 'mayhem').length > 0
  if (sourceZone === 'mayhem' && (!(turnState.discardedCardIdsThisTurn ?? []).includes(card.id)
    || (!grantedMayhem && (!card.keywords?.some((keyword) =>
      typeof keyword === 'string' && keyword.toLocaleLowerCase('en') === 'mayhem')
      || !definition.castOptions.mayhem))
    || (grantedMayhem && !definition.castOptions.mayhem && definition.cost.noMana === true))) {
    return { ok: false, error: 'That card is not available to cast with Mayhem this turn.' }
  }
  const requiredGraveyardKeyword = {
    graveyard: 'Flashback',
    aftermath: 'Aftermath',
    escape: 'Escape',
    jumpStart: 'Jump-start',
    retrace: 'Retrace',
    harmonize: 'Harmonize',
    beamMeUp: 'Beam me up',
    disturb: 'Disturb',
  }[sourceZone]
  // P6.3D: Yixlid Jailer ("Cards in graveyards lose all abilities") blocks casting via the card's own graveyard abilities.
  if ((requiredGraveyardKeyword || sourceZone === 'mayhem')
    && isGraveyardAbilitiesRemoved(seats, turnState, { cardHasRule, hasLostAllAbilities })) {
    return { ok: false, error: 'Cards in graveyards have lost all abilities.' }
  }
  // P6.3D: Granted Web-slinging (Amazing Spider-Man) — inject as alternativeCost on matching spells.
  const grantedWsCost = getGrantedWebSlingingCost(seats, turnState, actorSeatId, card, { cardHasRule, hasLostAllAbilities })
  if (grantedWsCost && !(definition.alternativeCosts ?? []).some((c) => c.id === 'webSlinging')) {
    definition = {
      ...definition,
      alternativeCosts: [
        ...(definition.alternativeCosts ?? []),
        { id: 'webSlinging', parts: [{ mana: grantedWsCost }, { returnToHand: { filter: { types: ['Creature'], tapped: true }, count: 1 } }] },
      ],
    }
  }
  // P6.3D: Celestial Reunion optional creature type + behold 2 of that type.
  if (definition.chooseCreatureTypeBeholdTwo === true && choices.celestialReunionType !== undefined) {
    const chosenType = typeof choices.celestialReunionType === 'string' ? choices.celestialReunionType.trim() : ''
    const beheldIds = Array.isArray(choices.beheldCardIds) ? choices.beheldCardIds : []
    if (!chosenType || beheldIds.length !== 2 || new Set(beheldIds).size !== 2) {
      return { ok: false, error: 'Choose a creature type and behold two distinct creatures of that type.' }
    }
    const typeRe = new RegExp(`\\b${chosenType.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i')
    for (const id of beheldIds) {
      const bf = (seat.battlefieldCards ?? []).find((c) => c.id === id)
      const hd = !bf ? (seat.handCards ?? []).find((c) => c.id === id && c.id !== card.id) : null
      const candidate = bf ?? hd
      if (!candidate) return { ok: false, error: 'Each beheld creature must be one you control or a card in your hand.' }
      const tl = bf ? deriveCardCharacteristics(bf, turnState.continuousEffects ?? [], seats, turnState).typeLine : (hd.type_line ?? '')
      const isMatch = /\bCreature\b/i.test(tl) && (typeRe.test(tl) || (candidate.keywords ?? []).some((k) => typeof k === 'string' && k.toLowerCase() === 'changeling'))
      if (!isMatch) return { ok: false, error: `Each beheld card must be a ${chosenType} creature.` }
    }
  }
  const indomitableGraveyardCastPermission = sourceZone === 'graveyard'
    && cardHasRule(card, 'mayCastFromGraveyardWithThreeTappedPiratesOrVehicles') === true
    && (seat.battlefieldCards ?? []).filter((permanent) => {
      if ((permanent.rotation ?? 0) === 0) return false
      const characteristics = deriveCardCharacteristics(
        permanent, turnState.continuousEffects ?? [], seats, turnState,
      )
      return hasCreatureSubtype(permanent, 'Pirate', characteristics)
        || /\bVehicle\b/i.test(characteristics.typeLine ?? '')
    }).length >= 3
  const cardHasCyclingAbility = (card.keywords ?? []).some((keyword) =>
    typeof keyword === 'string'
      && keyword.toLocaleLowerCase('en').startsWith('cycling'))
    || /(?:^|\n)[^{\n]*(?:\{[^}\n]+\})?:\s*Cycling(?:\s|$)/i.test(card.oracle_text ?? '')
    || (card.card_faces ?? []).some((face) =>
      /(?:^|\n)[^{\n]*(?:\{[^}\n]+\})?:\s*Cycling(?:\s|$)/i.test(face.oracle_text ?? ''))
  const abandonedSarcophagusPermission = sourceZone === 'graveyard'
    && cardHasCyclingAbility
    && battlefieldArtifacts.some((permanent) =>
      cardHasRule(permanent, 'allowsCastingSpellsWithCyclingFromGraveyard') === true)
  // B1: a card's own permission to cast itself from graveyard or exile (`castFromZones`).
  const selfCastZonePermission = matchingSelfCastFromZone(seats, turnState, card, actorSeatId, sourceZone, definition)
  if (selfCastZonePermission?.mutateOnly === true && choices.mutate !== true) {
    return { ok: false, error: 'You may cast this card from that zone only using its mutate ability.' }
  }
  if (sourceZone === 'exile' && !selfCastZonePermission) {
    return { ok: false, error: 'That card is not available to cast from exile.' }
  }
  const sideboardPlayerEffect = sourceZone === 'sideboard' && hasPlayerEffect(turnState, 'playFromOutsideGame', actorSeatId)
  const staticSideboardCast = sourceZone === 'sideboard' && !sideboardPlayerEffect
    ? sideboardPlayStatic(seats, turnState, card, actorSeatId, false) : null
  if (sourceZone === 'sideboard' && !sideboardPlayerEffect && !staticSideboardCast) {
    return { ok: false, error: 'You do not have permission to play a card from outside the game this turn.' }
  }
  // PZ2 / B1: flashback a permanent or effect grants to the card in your graveyard;
  // uses the grant's explicit manaCost when provided, else the card's mana cost.
  const flashbackGrants = sourceZone === 'graveyard' && !selfCastZonePermission
    ? graveyardKeywordGrants(seats, turnState, card, 'flashback') : []
  const explicitFlashbackGrant = flashbackGrants.findLast((grant) => grant.manaCost !== undefined) ?? null
  const grantedFlashbackPermission = sourceZone === 'graveyard' && !selfCastZonePermission
    && (definition.castOptions.flashback === undefined && flashbackGrants.length > 0 || explicitFlashbackGrant !== null)
  if (grantedFlashbackPermission) {
    const grantedCost = explicitFlashbackGrant?.manaCost ?? (definition.cost.mana ?? { generic: 0 })
    definition = { ...definition, castOptions: { ...definition.castOptions, flashback: { ...grantedCost } } }
  }
  // PZ2: retrace a permanent grants to the card in your graveyard.
  const grantedRetracePermission = sourceZone === 'retrace'
    && !(definition.castOptions.retrace && card.keywords?.some((keyword) => typeof keyword === 'string'
      && keyword.toLocaleLowerCase('en') === 'retrace'))
    && graveyardKeywordGrants(seats, turnState, card, 'retrace').length > 0
  if (grantedRetracePermission) definition = { ...definition, castOptions: { ...definition.castOptions, retrace: true } }
  // P6.3A: jump-start granted to cards in your graveyard (Niv-Mizzet, Supreme).
  const grantedJumpStartPermission = sourceZone === 'jumpStart'
    && !(definition.castOptions.jumpStart && card.keywords?.some((keyword) => typeof keyword === 'string'
      && keyword.toLocaleLowerCase('en') === 'jump-start'))
    && graveyardKeywordGrants(seats, turnState, card, 'jumpStart').length > 0
  if (grantedJumpStartPermission) definition = { ...definition, castOptions: { ...definition.castOptions, jumpStart: true } }
  // P6.3A: graveyard sneak grant (Ninja Teen Level 3).
  const grantedGraveyardSneak = sourceZone === 'graveyard' && choices.sneak === true
    ? getGrantedAltKeywordCost(seats, turnState, actorSeatId, card, 'sneak', { zone: 'graveyard', spell: definition })
    : null
  // P6.3F: cast from graveyard using bestow (Detective's Phoenix) or blitz (Sabin, Master Monk).
  const graveyardBestowPermission = sourceZone === 'graveyard' && choices.bestow === true
    && definition?.castOptions?.castBestowFromGraveyard === true
  const graveyardBlitzPermission = sourceZone === 'graveyard' && choices.blitz === true
    && definition?.castOptions?.castBlitzFromGraveyard === true
  // P6.5F: Timeline Culler (warp from graveyard) & Undead Sprinter (cast from graveyard if non-Zombie creature died this turn).
  const graveyardWarpPermission = sourceZone === 'graveyard' && choices.warp === true
    && (definition?.traits?.warpFromGraveyard === true || definition?.permanent?.warpFromGraveyard === true || hasTimelineCullerWarpFromGraveyard(card, cardHasRule))
  const undeadSprinterGraveyardPermission = sourceZone === 'graveyard'
    && (definition?.traits?.castFromGraveyardIfNonZombieDied === true || definition?.permanent?.castFromGraveyardIfNonZombieDied === true || cardHasRule(card, 'castFromGraveyardIfNonZombieDied') === true)
    && didNonZombieCreatureDieThisTurn(turnState)
  // PZ2: escape a permanent grants ("the escape cost is equal to the card's
  // mana cost plus exile three other cards from your graveyard").
  // B24: an effect's "gains escape until end of turn. The escape cost is equal to its mana cost plus exile N other cards"
  // (`grantEscape`, ops/exile.mjs), on the card in its owner's graveyard.
  // RV44: a card with its own escape has both: the number of cards chosen to exile says which is paid, then the payable one.
  // A card without a mana cost can't be cast for a granted one (118.6).
  const escapeOptions = sourceZone === 'escape' && choices.escapeCostChoice === undefined
    ? escapeCostOptions(seats, turnState, card, definition, graveyardKeywordGrants(seats, turnState, card, 'escape').length > 0) : []
  const matchingEscapes = escapeOptions.filter((entry) => entry.exileCount === (choices.escapeCardIds ?? []).length)
  if (escapeOptions.some((entry) => entry.granted)) {
    const escape = preferredCost(matchingEscapes.length > 0 ? matchingEscapes : escapeOptions, (cost) => Boolean(getManaPayment(seat, cost, undefined, false, false, seats)))
    definition = { ...definition, castOptions: { ...definition.castOptions, escape: { ...escape.manaCost }, escapeExileCount: escape.exileCount } }
  }
  const bosiumStripPermission = sourceZone === 'bosiumStrip'
    && hasPlayerEffect(turnState, 'mayCastTopGraveyardSpell', actorSeatId)
    && seat.graveyardCards?.at(-1)?.id === card.id
    && /\b(?:Instant|Sorcery)\b/i.test(card.type_line ?? '')
  if (sourceZone === 'bosiumStrip' && !bosiumStripPermission) {
    return { ok: false, error: 'That card is not the top instant or sorcery card in your graveyard available through Bösium Strip.' }
  }
  // PZ3: an effect's permission on the card first, else a permanent's static
  // permission ("during each of your turns, you may cast ...") unused this turn.
  const cardGraveyardCastPermission = isGraveyardCastPermissionActive(card.graveyardCastPermission, actorSeatId, turnState)
    && !(card.graveyardCastPermission?.adventureOnly === true && definition.face.adventure !== true)
  const paidForPermission = paysForPermission(definition, choices, getPlayerStatics(seats, turnState, actorSeatId).freeCastStatics)
  const staticGraveyardCast = sourceZone === 'graveyardPermission' && !cardGraveyardCastPermission
    // A7: "a permanent spell of each permanent type": the type it is cast as (`choices.graveyardPermanentType`).
    ? graveyardCastStatic(seats, turnState, card, actorSeatId, typeof choices.graveyardPermanentType === 'string' ? choices.graveyardPermanentType : undefined,
      paidForPermission) : null
  // P6.4B: Osteomancer Adept — until end of turn, cast creature spells from your graveyard by foraging + enters with finality counter.
  const osteomancerGraveyardCast = sourceZone === 'graveyardPermission' && !cardGraveyardCastPermission && !staticGraveyardCast
    && /\bCreature\b/i.test(String(card.type_line ?? '').split('//', 1)[0])
    && (turnState.playerEffects ?? []).some((e) =>
      e?.kind === 'graveyardCreatureCastForageFinality'
      && e.seatId === actorSeatId
      && (e.expiresAtTurnNumber === undefined || e.expiresAtTurnNumber >= (turnState.turnNumber ?? 0)))
  // P6.5B (Chainer, Nightmare Adept): may cast a creature spell from your graveyard this turn (one per activation).
  const chainerGraveyardEffect = sourceZone === 'graveyardPermission' && !cardGraveyardCastPermission && !staticGraveyardCast && !osteomancerGraveyardCast
    && /\bCreature\b/i.test(String(card.type_line ?? '').split('//', 1)[0])
    ? (turnState.playerEffects ?? []).find((e) =>
      e?.kind === 'chainerGraveyardCreatureCast'
      && e.seatId === actorSeatId
      && (e.remaining ?? 0) > 0
      && (e.expiresAtTurnNumber === undefined || e.expiresAtTurnNumber >= (turnState.turnNumber ?? 0)))
    : null
  if (sourceZone === 'graveyardPermission' && !cardGraveyardCastPermission && !staticGraveyardCast && !osteomancerGraveyardCast && !chainerGraveyardEffect) {
    return { ok: false, error: 'That card is not available to cast from your graveyard this turn.' }
  }
  if (sourceZone === 'tabletDiscovery'
    && (card.tabletPlayPermission?.controllerSeatId !== actorSeatId
      || card.tabletPlayPermission?.grantedAtTurnNumber !== turnState.turnNumber)) {
    return { ok: false, error: 'That card is not available to play with Tablet of Discovery.' }
  }
  const confessionDialEscapePermission = sourceZone === 'escape'
    && card.confessionDialEscapePermission === true
    && card.confessionDialEscapeGrantedTurnNumber === turnState.turnNumber
  const grimCaptainEscapePermission = sourceZone === 'escape'
    && card.grimCaptainEscapePermission === true
    && card.grimCaptainEscapeGrantedTurnNumber === turnState.turnNumber
  const grantedBeamMeUp = sourceZone === 'beamMeUp' && !definition.castOptions.beamMeUp
    ? getGrantedBeamMeUp(seats, turnState, actorSeatId, card, { getCardSpell, cardHasRule, hasLostAllAbilities })
    : null
  if (requiredGraveyardKeyword && !indomitableGraveyardCastPermission && !selfCastZonePermission
    && !abandonedSarcophagusPermission && !bosiumStripPermission && !grantedFlashbackPermission && !grantedRetracePermission && !grantedJumpStartPermission && !grantedGraveyardSneak && !graveyardBestowPermission && !graveyardBlitzPermission && !graveyardWarpPermission && !undeadSprinterGraveyardPermission && !escapeOptions.some((entry) => entry.granted)
    && !confessionDialEscapePermission && !grimCaptainEscapePermission
    // EK4: an imported split card's Aftermath half (the catalog has no keyword for it).
    && !(sourceZone === 'aftermath' && definition.face.split === true && definition.face.aftermath === true)
    // Vengeance spell face: cast from your graveyard without requiring Flashback/Aftermath keyword.
    && !(vengeanceSpellFace && (sourceZone === 'graveyard' || sourceZone === 'aftermath'))
    // TRK (CR 702.196): Beam me up (printed or granted by Scotty, Miracle Worker).
    && !(sourceZone === 'beamMeUp' && (definition.castOptions.beamMeUp || grantedBeamMeUp))
    // F1E: a Disturb card whose catalog keywords omit Disturb (Katilda, Dawnhart Martyr).
    && !(sourceZone === 'disturb' && definition.castOptions.disturb)
    // P6.2C: a Flashback card whose catalog keywords omit Flashback (Esper Origins // Summon: Esper Maduin).
    && !(sourceZone === 'graveyard' && definition.castOptions.flashback)
    && !card.keywords?.some((keyword) =>
    typeof keyword === 'string'
      && keyword.toLocaleLowerCase('en') === requiredGraveyardKeyword.toLocaleLowerCase('en'))) {
    return { ok: false, error: `That card does not have ${requiredGraveyardKeyword}.` }
  }
  const grantedHarmonizeCost = sourceZone === 'harmonize' ? getGrantedHarmonizeCost(card, turnState, getCardSpell) : null
  if (sourceZone === 'harmonize' && !definition.castOptions.harmonize && !grantedHarmonizeCost) {
    return { ok: false, error: 'That card is not available to cast with Harmonize.' }
  }
  if (sourceZone === 'beamMeUp' && (!definition.castOptions.beamMeUp && !grantedBeamMeUp
    || !/\b(?:Instant|Sorcery)\b/i.test(String(card.type_line ?? '').split(/\s+[—-]\s+/, 1)[0]))) {
    return { ok: false, error: 'That card is not available to cast with Beam me up.' }
  }
  if (sourceZone === 'disturb'
    && (!definition.castOptions.disturb || (card.card_faces?.length ?? 0) < 2)) {
    return { ok: false, error: 'That card has no supported Disturb face and cost.' }
  }
  // TF2B: cast transformed, an Aura on the back is an Aura spell with its target.
  if (castTransformedFace) definition = modalBackFace ? modalBackFaceSpell(card, definition) : transformedFaceSpell(card, definition)
  if (sourceZone === 'madness' && !cardHasEffectiveMadness(seats, turnState, seat, card)) {
    return { ok: false, error: 'That card does not have Madness.' }
  }
  if (sourceZone === 'aftermath' && !vengeanceSpellFace && (!card.keywords?.some((keyword) =>
    typeof keyword === 'string' && keyword.toLocaleLowerCase('en') === 'aftermath') && definition.face.aftermath !== true
    || !definition.castOptions.aftermath || !Array.isArray(definition.effects.aftermath))) {
    return { ok: false, error: 'This card has no supported Aftermath definition.' }
  }
  if (sourceZone === 'foretell' && (card.isForetoldFaceDown !== true
    || card.foretoldBySeatId !== actorSeatId
    || !Number.isSafeInteger(card.foretoldTurnNumber)
    || turnState.turnNumber <= card.foretoldTurnNumber
    // B24: a card an effect made foretold with "its mana cost reduced by {N}" needs no foretell of its own.
    || !Number.isSafeInteger(card.foretoldCostReduction) && !card.keywords?.some((keyword) =>
      typeof keyword === 'string' && keyword.toLocaleLowerCase('en') === 'foretell'))) {
    return { ok: false, error: 'That card is not available to cast with Foretell on a later turn.' }
  }
  if (sourceZone === 'warp' && ((!card.keywords?.some((keyword) =>
    typeof keyword === 'string' && keyword.toLocaleLowerCase('en') === 'warp') && card.warpedGranted !== true)
    || card.ownerSeatId !== actorSeatId
    || !Number.isSafeInteger(card.warpReadyTurnNumber)
    || turnState.turnNumber < card.warpReadyTurnNumber)) {
    return { ok: false, error: 'That card is not available to cast after Warp on a later turn.' }
  }
  const landImpulsePermission = sourceZone === 'landImpulse'
    ? card.landImpulsePermission
    : null
  // P6.4F (Aminatou's Augury): one free spell of each nonland card type from this exile group.
  const auguryGroupId = landImpulsePermission?.onePerCardTypeGroupId
  const auguryAvailableTypes = auguryGroupId ? auguryUnusedCardTypes(turnState, card, auguryGroupId) : null
  if (auguryGroupId && (!auguryAvailableTypes || auguryAvailableTypes.length === 0)) {
    return { ok: false, error: `You have already cast a spell of each of ${card.name}'s card types from this effect this turn.` }
  }
  const staticExilePlay = sourceZone === 'landImpulse' && !landImpulsePermission
    ? exilePlayStatic(seats, turnState, card, actorSeatId, false, paidForPermission)
    : null
  const courtFreeExilePlay = sourceZone === 'landImpulse' && landImpulsePermission && choices.payManaForCourt !== true
    ? (() => {
      const candidate = exilePlayStatic(seats, turnState, card, actorSeatId, false, paidForPermission)
      return candidate?.courtOfLocthwainFreeCast === true ? candidate : null
    })()
    : null
  const landImpulseFreeIfMatched = landImpulsePermission?.freeIf !== undefined
    && landImpulsePermission?.controllerSeatId === actorSeatId
    && matchesObject({ seats, turnState, bindings: {}, subject: null,
      stackObject: { controllerSeatId: landImpulsePermission.controllerSeatId, sourceCardId: landImpulsePermission.sourceCardId } },
    card, seat, landImpulsePermission.freeIf)
  const explicitFreePlayPermission = (landImpulsePermission?.free === true || landImpulseFreeIfMatched)
    && ['play', 'castNonland', 'castNoncreature'].includes(landImpulsePermission?.kind)
    && landImpulsePermission?.controllerSeatId === actorSeatId
    || staticExilePlay?.free === true
    || courtFreeExilePlay?.free === true
    || (sourceZone === 'landImpulse' && landImpulsePermission?.waterbendManaValueCost === true && landImpulsePermission?.controllerSeatId === actorSeatId)
  const wishingWellFreeCast = sourceZone === 'wishingWell' && wishingWellPermission !== null
  const freeLandPermissionCast = explicitFreePlayPermission
  // RV44S: cast without paying its mana cost, or for another cost without an {X}, its X is 0 (107.3b), also for what it may target.
  if (definition?.cost.x === true && choices.xValue > 0 && (effectCastOffer?.free === true
    || effectCastOffer?.manaCost && !effectCastOffer.manaCost.x && effectCastOffer.manaCostX !== true || ['cascade', 'discover', 'airbend'].includes(sourceZone)
    || freeLandPermissionCast || wishingWellFreeCast || choices.useFreeCastStatic !== undefined && choices.useFreeCastStatic !== false)) {
    choices = { ...choices, xValue: 0 }
  }
  // RV46S: the card exiled for the alternative cost sets X (the Shoals).
  const costSetX = definition?.cost.x === true ? xSetByAlternativeCost(seat, definition.cost, choices.costs) : null
  if (costSetX !== null) choices = { ...choices, xValue: costSetX }
  const unboundedPlayPermission = landImpulsePermission?.kind === 'play'
    && landImpulsePermission?.duration === 'game'
    && (landImpulsePermission?.anyColorMana === true
      || landImpulsePermission?.anyTypeMana === true
      || landImpulsePermission?.allowNormalMana === true)
    && landImpulsePermission?.controllerSeatId === actorSeatId
  // A permission granted with `castGroup` counts its casts among the cards that one effect exiled.
  const landImpulseCastCountKey = typeof landImpulsePermission?.castGroup === 'string'
    ? `${actorSeatId}:group:${landImpulsePermission.castGroup}`
    : typeof landImpulsePermission?.sourceCardId === 'string'
    ? `${actorSeatId}:${landImpulsePermission.sourceCardId}`
    : null
  const landImpulseCastCount = landImpulseCastCountKey
    ? (turnState.landImpulseCastCounts ?? {})[landImpulseCastCountKey] ?? 0
    : 0
  if (sourceZone === 'landImpulse' && !staticExilePlay) {
    const permission = landImpulsePermission
    const faceTypeLine = card.card_faces?.[modalBackFace ? 1 : 0]?.type_line ?? card.type_line ?? ''
    const isInstantOrSorcery = /\b(?:Instant|Sorcery)\b/i.test(faceTypeLine)
      && !/\bLand\b/i.test(faceTypeLine)
    const isCreature = /\bCreature\b/i.test(faceTypeLine)
    const permissionExpired = permission?.duration === 'beginningOfNextTurn'
      && turnState.activeSeatId === actorSeatId
      && turnState.turnNumber > permission.grantedAtTurnNumber
      || permission?.duration === 'endOfCurrentTurn'
        && turnState.turnNumber > permission.grantedAtTurnNumber
      // MP2: "for as long as you control <source>".
      || permission?.duration === 'whileYouControlSource'
        && effectSourceEntry(seats, permission)?.seat.id !== permission.controllerSeatId
      // A5B: "for as long as <source> remains on the battlefield".
      || permission?.duration === 'whileSourceOnBattlefield'
        && !effectSourceEntry(seats, permission)
      // B1: "During your next turn, you may play that card" (Galvanic Relay).
      || permission?.duration === 'duringYourNextTurn'
        && (turnState.activeSeatId !== actorSeatId || turnState.turnNumber <= permission.grantedAtTurnNumber)
    const permissionConditionFailed = permission?.condition !== undefined && evaluateCondition({
      seats, turnState, bindings: {}, subject: null,
      stackObject: { controllerSeatId: permission.controllerSeatId, sourceCardId: permission.sourceCardId },
    }, permission.condition) !== true
    const permissionCardFilterFailed = permission?.cardFilter !== undefined && !matchesObject({
      seats, turnState, bindings: {}, subject: null,
      stackObject: { controllerSeatId: permission.controllerSeatId, sourceCardId: permission.sourceCardId },
    }, modalBackFace ? modalBackView(card) : card, seat, permission.cardFilter)
    // PO1: a plotted card, on a later turn, as a sorcery (702.170d).
    if (permission?.plotted === true && (turnState.turnNumber <= permission.grantedAtTurnNumber
      || turnState.activeSeatId !== actorSeatId || !['precombatMain', 'postcombatMain'].includes(turnState.step)
      || (turnState.stack ?? []).length > 0)) {
      return { ok: false, error: 'A plotted card can be cast on a later turn, during your main phase while the stack is empty.' }
    }
    const permissionOutsideTurn = permission?.ownTurnOnly === true
      && turnState.activeSeatId !== actorSeatId
    if (!permission
      || permission.controllerSeatId !== actorSeatId
      || permissionExpired
      || permissionOutsideTurn
      || permissionConditionFailed
      || permissionCardFilterFailed
      || permission?.maxCasts !== undefined
        && (!Number.isSafeInteger(permission.maxCasts) || permission.maxCasts < 1
          || landImpulseCastCount >= permission.maxCasts)
      || (permission.duration === 'game'
        && !freeLandPermissionCast && !unboundedPlayPermission
        // MP2 / B1: "you may cast it for as long as it remains exiled" (castNonland / castNoncreature).
        && !(['castNonland', 'castNoncreature'].includes(permission.kind)
          && (permission.allowNormalMana === true || permission.anyColorMana === true || permission.anyTypeMana === true)))
      || (permission.kind === 'castInstantSorcery' && !isInstantOrSorcery)
      || (permission.kind === 'castNoncreature' && (isCreature || /\bLand\b/i.test(faceTypeLine)))
      || (permission.creatureOnly === true && !isCreature)
      // MF1: "you may cast the creature later from exile", not the Adventure (715.3d).
      || (permission.fromAdventure === true && castsSpellFace)
      || (!['play', 'castInstantSorcery', 'castNonland', 'castNoncreature'].includes(permission.kind))) {
      return { ok: false, error: 'That card is not available to cast with the land permission.' }
    }
  }
  const noManaCostError = definition?.cost.noMana === true && sourceZone !== 'discover'
    && sourceZone !== 'airbend'
    && !(effectCastOffer && (effectCastOffer.free === true || effectCastOffer.manaCost))
    && !freeLandPermissionCast
    && choices.darksteelMonolithFreeCast !== true
    && choices.fistOfSunsAlternativeCost !== true
    ? `${card.name} has no mana cost and can only be cast through Suspend.` : null
  // RV45S (118.6a): a static's alternative cost ("without paying its mana cost") works for it too; which static applies is found below.
  if (noManaCostError && !definition.traits?.conditionalHybridAltCost && (choices.useFreeCastStatic === false || !getPlayerStatics(seats, turnState, actorSeatId).freeCastStatics?.length)) {
    return { ok: false, error: noManaCostError }
  }
  Object.assign(ctx, { abandonedSarcophagusPermission, adventureFace, adventureFaceIndex,
    auguryAvailableTypes, auguryGroupId, battlefieldArtifacts, borderpostAlternate, card,
    cardGraveyardCastPermission, castFaceTypeLine, castTransformedFace, castZone, castsPrepareCopy,
    chainerGraveyardEffect, choices, costSetX, courtFreeExilePlay, definition, effectCastOffer, exileIndex,
    explorationBroodshipSource, freeLandPermissionCast, fromExileZone, fromGraveyardZone, grantedBeamMeUp,
    grantedGraveyardSneak, grantedHarmonizeCost, grantedJumpStartPermission, grantedMayhem,
    grantedRetracePermission, graveyardBestowPermission, graveyardBlitzPermission, graveyardCastZones,
    graveyardIndex, graveyardOwner, graveyardWarpPermission, handIndex, handOwner,
    indomitableGraveyardCastPermission, isGraveyardCast, isPanglacialCast, landImpulseCastCount,
    landImpulseCastCountKey, landImpulseExileLocation, landImpulsePermission, libraryTopIndex,
    libraryTopPermissions, modalBackFace, modalSpellFace, moreThanMeetsTheEye, nextSpellAffinityPermission,
    nextSpellAnyTypeManaPermission, nextSpellConvokePermission, nextSpellImprovisePermission,
    nextSpellUncounterablePermission, noManaCostError, offerIsCommand, offerOwner, offerZoneCards,
    offerZoneIndex, opponentLibraryTopOwner, osteomancerGraveyardCast, paidForPermission, seat,
    selfCastZonePermission, sideboardPlayerEffect, sourceZone, spellCastOrigin, staticExilePlay,
    staticGraveyardCast, staticSideboardCast, undeadSprinterGraveyardPermission, vengeanceSpellFace,
    whispersteelPermission, wishingWellFreeCast, zoneCard })
}
