import { cardHasRule, getCardEquipAbility, getCardSpell, isOriginallyPrintedInArabianNights } from '../card-rules.mjs'
import { activeRuleList } from '../engine/card-definition.mjs'
import { castOrigin, halfColoredCard } from '../engine/spell-cast-helpers.mjs'
import { canPlayFromSenTripletsHand, isCorneredMarketProhibited } from '../engine/domains/choices-and-players.mjs'
import { getAngelicArbiterCastError } from '../engine/domains/combat-and-damage-shields.mjs'
import { hasCantPlayLandsOrCastFromHand, isAbeyanceLocked } from '../engine/domains/zone-statics-and-locks.mjs'
import { exilePlayStatic } from '../engine/exile-play-statics.mjs'
import { matchesObject } from '../engine/filters.mjs'
import { castOnlyFromOwnZonesError } from '../engine/regeneration-and-cost-rules.mjs'
import { getSeatSideboardCards } from '../engine/sideboard.mjs'
import { modalBackView } from '../faces/transform.mjs'
import { findPlayerEffects } from '../rules-state/player-effects.mjs'
import { getBlockingPendingInteractionError, hasPendingInteraction } from '../rules-state/pending-interaction.mjs'
import { isPrepared } from '../faces/prepared.mjs'
import { getRoomDoorFaces } from '../faces/room-rules.mjs'
import { deriveCardCharacteristics, findBattlefieldCard, hasLostAllAbilities, isCreature } from '../rules-characteristics.mjs'
import { getCounterAmount } from '../rules-state/rules-counters.mjs'
import { spellFaceKind, spellFaceView } from '../faces/spell-faces.mjs'
import { OFFER_ZONE_FIELDS } from './shared.mjs'

// B2: the back face's own permanent spell (its stored back surfaces), with the front's cast options.
export function modalBackFaceSpell(card, definition) {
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

export function resolveCastZoneCardAndRestrictions(ctx, definition, choices) {
  const { actorSeatId, cardId, seats, turnState } = ctx
  if (!turnState.rulesEnabled || turnState.gameOver) return { ok: false, error: 'Spells cannot be cast right now.' }
  if (turnState.epicLockedSeatIds?.includes(actorSeatId)) {
    return { ok: false, error: 'Epic prevents you from casting spells for the rest of the game.' }
  }
  if (findPlayerEffects(turnState, 'cantCastSpells', actorSeatId).some((effect) => effect.spells === undefined)) {
    return { ok: false, error: 'An effect prevents you from casting spells right now.' }
  }
  const angelicArbiterCastErr = getAngelicArbiterCastError(seats, turnState, actorSeatId, cardHasRule, hasLostAllAbilities)
  if (angelicArbiterCastErr) return { ok: false, error: angelicArbiterCastErr }
  const sourceZone = choices.sourceZone ?? 'hand'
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
  const castZone = effectCastOffer ? (effectCastOffer.copy === true ? 'copy' : effectCastOffer.zone) : sourceZone
  const explorationBroodshipSource = sourceZone === 'explorationBroodship'
    ? seats.find((seat) => seat.id === actorSeatId)?.battlefieldCards?.find((permanent) =>
      cardHasRule(permanent, 'grantsPermanentSpellCastFromGraveyard', seats, turnState) === true
      && permanent.explorationBroodshipCastTurnNumber !== turnState.turnNumber)
    : null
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
    'graveyard', 'wishingWell', 'bosiumStrip', 'whispersteelDagger', 'aftermath', 'escape', 'jumpStart',
    'retrace', 'mayhem', 'harmonize', 'beamMeUp', 'disturb', 'tabletDiscovery', 'explorationBroodship',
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
  const graveyardIndex = (graveyardOwner?.graveyardCards ?? []).findIndex((card) => card.id === cardId)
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
      : ['exile', 'foretell', 'warp', 'ubaMask', 'airbend'].includes(sourceZone)
        ? seat.exileCards?.[exileIndex]
        : sourceZone === 'landImpulse'
          ? landImpulseExileLocation?.owner.exileCards?.[landImpulseExileLocation.index]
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
  const castHalf = definition?.face?.split === true && choices.fuse !== true ? definition.face.splitIndex
    : definition?.face?.room === true ? definition.face.roomDoor : undefined
  const card = castsSpellFace ? spellFaceView(zoneCard, choices.adventureFaceIndex, definition)
    : Number.isSafeInteger(castHalf) ? halfColoredCard(zoneCard, castHalf) : zoneCard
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
  const wishingWellPermission = sourceZone === 'wishingWell' ? card.wishingWellCastPermission : null
  if (sourceZone === 'wishingWell') {
    const source = findBattlefieldCard(seats, wishingWellPermission?.sourceCardId)?.card
    if (!source || wishingWellPermission?.controllerSeatId !== actorSeatId
      || wishingWellPermission?.grantedAtTurnNumber !== turnState.turnNumber
      || Number(card.cmc ?? card.mana_value ?? 0) !== wishingWellPermission.manaValue
      || getCounterAmount(source, 'coin') !== wishingWellPermission.manaValue
      || !/\b(?:Instant|Sorcery)\b/i.test((card.type_line ?? '').split(/\s+[—-]/, 1)[0])) {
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
  if (castZone === 'hand' && hasCantPlayLandsOrCastFromHand(seats, turnState, actorSeatId, { cardHasRule, hasLostAllAbilities })) {
    return { ok: false, error: 'Experimental Frenzy prevents casting spells from your hand.' }
  }
  if (/\b(?:Instant|Sorcery)\b/i.test((card.type_line ?? '').split(/\s+[—-]\s+/, 1)[0])
    && isAbeyanceLocked(turnState, actorSeatId)) {
    return { ok: false, error: 'Abeyance prevents you from casting instant or sorcery spells this turn.' }
  }
  if (isOriginallyPrintedInArabianNights(card)
    && seats.some((owner) => (owner.battlefieldCards ?? []).some((permanent) =>
      cardHasRule(permanent, 'prohibitsArabianNightsSpellsAndLandPlays', seats, turnState) === true))) {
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
    const controller = seats.find((owner) => owner.battlefieldCards?.some((c) => c.id === permanent.id))
    if (controller?.id === actorSeatId) return false
    const actor = seats.find((owner) => owner.id === actorSeatId)
    const countType = (s, type) => s?.battlefieldCards?.filter((item) =>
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
  const airbendPermission = sourceZone === 'airbend' ? card.airbendCastPermission : null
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
        ? deriveCardCharacteristics(attached.card, turnState.continuousEffects ?? [], seats, turnState)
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
  if ((definition.face.split === true && choices.splitFaceIndex !== definition.face.splitIndex)
    || (definition.face.split !== true && choices.splitFaceIndex !== undefined)) {
    return { ok: false, error: 'Choose a half of this split card to cast.' }
  }
  if (definition.face.split === true && (definition.face.aftermath === true) !== (sourceZone === 'aftermath')) {
    return { ok: false, error: definition.face.aftermath === true
      ? 'Cast this Aftermath half only from your graveyard.' : 'Only the Aftermath half of this card is cast from the graveyard.' }
  }
  if (sourceZone === 'libraryTop' && !opponentLibraryTopOwner
    && libraryTopIndex !== seat.mainDeck.length - 1) {
    return { ok: false, error: 'Only the top card of your library may be cast from there.' }
  }
  return {
    ok: true,
    adventureFace,
    adventureFaceIndex,
    battlefieldArtifacts,
    borderpostAlternate,
    card,
    castZone,
    castsPrepareCopy,
    castsSpellFace,
    effectCastOffer,
    exileIndex,
    explorationBroodshipSource,
    fromExileZone,
    fromGraveyardZone,
    graveyardCastZones,
    graveyardIndex,
    graveyardOwner,
    handIndex,
    handOwner,
    isGraveyardCast,
    isPanglacialCast,
    landImpulseExileLocation,
    libraryTopIndex,
    modalSpellFace,
    offerIsCommand,
    offerOwner,
    offerZoneCards,
    offerZoneIndex,
    opponentLibraryTopOwner,
    seat,
    sourceZone,
    spellCastOrigin,
    vengeanceSpellFace,
    whispersteelPermission,
    wishingWellPermission,
    zoneCard,
  }
}
