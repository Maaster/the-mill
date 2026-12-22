import { getPlayerStatics } from '../card-rules.mjs'
import { recordSpellCast } from '../engine/cast-history.mjs'
import { consumeNextCreatureSpellEntryGrants } from '../engine/counter-helpers.mjs'
import { noteGlobalNoncreatureSpellCast } from '../engine/domains/combat-and-damage-shields.mjs'
import { consumeNextSpellOfTypeFreeGrant } from '../engine/domains/combat-statics.mjs'
import { expireCreatureCastContinuousEffects } from '../engine/domains/zone-and-target-rules.mjs'
import { clearExileState, linkExiledCard, endOneAmongPlayGroup } from '../engine/exile-and-escape-helpers.mjs'
import { useExilePlayStatic } from '../engine/exile-play-statics.mjs'
import { matchesObject } from '../engine/filters.mjs'
import { noteFreeCastStaticUse } from '../engine/spell-cast-helpers.mjs'
import { recordSpellCastThisGame } from '../engine/damage-history.mjs'
import { evaluateCondition } from '../engine/quantities.mjs'
import { graveyardKeywordGrants, useGraveyardCastStatic } from './graveyard-cast-statics.mjs'
import { putCardIntoGraveyard } from '../rules-state/graveyard-moves.mjs'
import { manaSpentRecord } from '../rules-mana/mana-restrictions.mjs'
import { consumePlayerEffects, findPlayerEffects, useNextSpellEffects } from '../rules-state/player-effects.mjs'
import { setPrepared } from '../faces/prepared.mjs'
import { findBattlefieldCard } from '../rules-characteristics.mjs'
import { markEnergyPaidOrLostThisTurn } from '../rules-state.mjs'

export { graveyardKeywordGrants }

// The first matching self-cast permission on `definition.castOptions.castFromZones`
// for casting `card` from `sourceZone` ('graveyard' or 'exile') by `actorSeatId`,
// or null when none applies.
export function matchingSelfCastFromZone(seats, turnState, card, actorSeatId, sourceZone, definition) {
  if (!['graveyard', 'exile'].includes(sourceZone)) return null
  const permissions = definition?.castOptions?.castFromZones
  if (!Array.isArray(permissions) || permissions.length === 0) return null
  const seat = seats.find((candidate) => candidate.id === actorSeatId)
  if (!seat) return null
  const inZone = sourceZone === 'graveyard'
    ? (seat.graveyardCards ?? []).some((entry) => entry.id === card?.id)
    : (seat.exileCards ?? []).some((entry) => entry.id === card?.id)
  if (!inZone) return null
  const ctx = {
    seats,
    turnState: turnState ?? {},
    bindings: {},
    subject: null,
    stackObject: { controllerSeatId: actorSeatId, sourceCardId: card.id },
  }
  return permissions.find((permission) =>
    Array.isArray(permission?.zones) && permission.zones.includes(sourceZone)
    && (permission.condition === undefined || evaluateCondition(ctx, permission.condition) === true)) ?? null
}

export function consumeCastPermissionsAndRecordSpellCast(ctx, response) {
  const { activeFreeCastStatic, activeInstructions, actorSeatId, additionalSacrifice,
    additionalSacrificeCardId, adventureFaceIndex, altCostXValue, anyKickerPaid, artifactSpellCostReductions,
    assistContributions, auguryAvailableTypes, auguryGroupId, awakenTarget, awakened, bargainSacrifice,
    bargainSacrificeCardId, beamMeUpReturnCardId, beamMeUpReturned, bestowing, blitzed,
    bolasCitadelLifePayment, borderpostLand, boughtBack, card, cardGraveyardCastPermission, cardHasKeyword,
    cardId, castFaceTypeLine, castTimeCreatureType, castTransformedFace, castZone, castsPrepareCopy,
    casualtySacrifice, casualtySacrificeCardId, chainerGraveyardEffect, choices, chorusExtraMana,
    chosenAdditionalCostPower, chosenAlternativeCost, chosenModeIndexes, cleaved, conspireCreatures,
    convokeTappedCards, costChoices, costParts, countedSecondCardTargets, countedSecondSeatTarget,
    countedTarget, countedTargetIds, countedTargetList, countedTargetSeatIds, courtFreeExilePlay,
    darksteelMonolithSource, dashed, declaredStackTarget, definition, delveCardIds, discardCardId, disguised,
    division, dreamHallsDiscardCard, effectCastOffer, effectCostIncreases, effectCostReductions,
    effectSpellKeywordEffects, emergeSacrifice, emergeSacrificeCardId, emergeSacrificedToughness, emerged,
    escapeCardIds, evoked, exileIndex, explorationBroodshipLand, explorationBroodshipSacrificeLandCardId,
    explorationBroodshipSource, flashEffects, foretellXValue, freerunning, frontTypeLine, fused,
    giftPromised, giftTargetSeatId, grantedWarp, graveyardCastZones, graveyardIndex, graveyardOwner,
    handIndex, handOwner, harmonizeTapped, impendingPaid, indomitableGraveyardCastPermission,
    isGraveyardCast, isPanglacialCast, kicked, kickerXValue, landImpulseCastCount, landImpulseCastCountKey,
    landImpulseExileLocation, landImpulsePermission, libraryTopIndex, lifeCostParts, manaValueAsCast,
    modalBackFace, modalSpellFace, modeTargetList, modeTargets, modes, morphed, multikickerCount, mutating,
    nextSpellAffinityPermission, nextSpellAnyTypeManaPermission, nextSpellConvokePermission,
    nextSpellFlashPermission, nextSpellImprovisePermission, nextSpellUncounterablePermission,
    offerEnergyCost, offerIsCommand, offerOwner, offerZoneCards, offerZoneIndex, offeringSacrifice,
    offeringSacrificeCardId, offspringPaid, opponentLibraryTopOwner, opponentModeChooserSeatId,
    osteomancerGraveyardCast, paidCostObjectCount, paidOptionalCosts, pairedTargetList, payment,
    paysFlashCleanupSacrifice, phyrexianLifePayment, phyrexianLifeSymbolsPaid, prototyped, prowled,
    ravenousXValue, readAheadChapter, repeatableCheck, seat, seats, selfCastZonePermission,
    sideboardPlayerEffect, sneakAttack, sneakReturnCardId, sneaked, solarArraySunburst,
    soulBurnBlackSpentOnX, sourceZone, spectacled, spellCast, spellCastCharacteristics, spellCastOrigin,
    spellPermanentType, spellXValue, spliceCards, splitHalfManaValue, squadCount, staticExilePlay,
    staticGrantedSpellKeywords, staticGraveyardCast, staticSideboardCast, surged, tappedCards, targetCardId,
    targetGroupList, targetKind, targetSeatId, targets, taxLifePayment, teamworkTappedCards,
    topOfLibraryCastGrant, turnState, useModeTargets, vengeanceSpellFace, warped, webSlinging, zoneCard } = ctx
  // "Your next [subtype] creature spell this turn enters with an additional
  // +1/+1 counter": the matching effects are used up by this spell.
  const subtypeEffects = spellPermanentType === 'creature'
    ? findPlayerEffects(turnState, 'nextSubtypeCreatureEntersWithCounter', actorSeatId).filter((effect) =>
      ((card.type_line ?? '').split(/\s+[—-]\s+/, 2)[1] ?? '').split(/\s+/)
        .some((subtype) => subtype.toLocaleLowerCase('en') === effect.subtype?.toLocaleLowerCase('en')))
    : []
  if (subtypeEffects.length > 0) {
    const counters = subtypeEffects.length
    if (counters > 0) {
      turnState.playerEffects = turnState.playerEffects.filter((effect) => !subtypeEffects.includes(effect))
      const spellObject = turnState.stack?.at(-1)
      if (spellObject?.sourceCardId === card.id) {
        spellObject.chocoboBirdEntryCounters = counters
      }
    }
  }
  const b13CastSpell = turnState.stack?.at(-1)
  if (b13CastSpell?.sourceCardId === card.id) {
    consumeNextCreatureSpellEntryGrants(seats, turnState, actorSeatId, card, b13CastSpell)
    if (chorusExtraMana > 0) b13CastSpell.chorusAdditionalCounters = chorusExtraMana
    if (chosenAdditionalCostPower !== null) b13CastSpell.chosenAdditionalCostPower = chosenAdditionalCostPower
    if (soulBurnBlackSpentOnX !== null) b13CastSpell.soulBurnBlackSpentOnX = soulBurnBlackSpentOnX
    if (castTimeCreatureType) b13CastSpell.castTimeCreatureType = castTimeCreatureType
  }
  if (dreamHallsDiscardCard) {
    const dhIdx = (seat.handCards ?? []).findIndex((c) => c.id === dreamHallsDiscardCard.id)
    if (dhIdx >= 0) {
      const [discarded] = seat.handCards.splice(dhIdx, 1)
      seat.handCount = seat.handCards.length
      putCardIntoGraveyard(seat, discarded, { from: 'hand', seats, turnState })
    }
  }
  if (nextSpellImprovisePermission) {
    turnState.nextSpellImprovisePermissions =
      (turnState.nextSpellImprovisePermissions ?? []).filter((permission) =>
        permission.controllerSeatId !== actorSeatId
        || permission.grantedAtTurnNumber !== turnState.turnNumber)
  }
  if (nextSpellConvokePermission) {
    turnState.nextSpellConvokePermissions =
      (turnState.nextSpellConvokePermissions ?? []).filter((permission) =>
        permission.controllerSeatId !== actorSeatId
        || permission.grantedAtTurnNumber !== turnState.turnNumber)
  }
  if (nextSpellUncounterablePermission) {
    turnState.nextSpellUncounterablePermissions =
      (turnState.nextSpellUncounterablePermissions ?? []).filter((permission) =>
        permission.controllerSeatId !== actorSeatId
        || (permission.spellType === 'Creature' && !/\bCreature\b/i.test(castFaceTypeLine))
        || (permission.spellType === 'InstantOrSorcery' && !/\b(?:Instant|Sorcery)\b/i.test(castFaceTypeLine))
        || permission.grantedAtTurnNumber !== turnState.turnNumber)
  }
  if (nextSpellAnyTypeManaPermission) {
    turnState.nextSpellAnyTypeManaPermissions =
      (turnState.nextSpellAnyTypeManaPermissions ?? []).filter((permission) =>
        permission !== nextSpellAnyTypeManaPermission)
  }
  if (nextSpellAffinityPermission) {
    turnState.nextSpellAffinityPermissions =
      (turnState.nextSpellAffinityPermissions ?? []).filter((permission) =>
        permission !== nextSpellAffinityPermission)
  }
  useNextSpellEffects(turnState, [...effectCostReductions.effects, ...effectCostIncreases.effects, ...flashEffects,
    ...effectSpellKeywordEffects])
  if (nextSpellFlashPermission) {
    turnState.nextSpellFlashPermissions =
      (turnState.nextSpellFlashPermissions ?? []).filter((permission) =>
        permission !== nextSpellFlashPermission)
  }
  if (artifactSpellCostReductions.length > 0) {
    turnState.artifactSpellCostReductionsThisTurn =
      (turnState.artifactSpellCostReductionsThisTurn ?? []).filter((reduction) =>
        !artifactSpellCostReductions.includes(reduction))
  }
  if (sourceZone === 'mayhem') {
  turnState.discardedCardIdsThisTurn = (turnState.discardedCardIdsThisTurn ?? [])
    .filter((discardedCardId) => discardedCardId !== card.id)
  }
  if (sourceZone === 'foretell') {
    for (const property of ['isForetoldFaceDown', 'foretoldTurnNumber', 'foretoldBySeatId', 'foretoldCostReduction', 'faceDown']) {
      delete card[property]
      delete response.stackObject.cardSnapshot[property]
    }
  }
  // MF3: casting a copy of its spell unprepares the permanent.
  if (castsPrepareCopy) setPrepared(turnState, { id: zoneCard.prepareCopy.sourceCardId }, false)
  // B24: a face-down card cast with a static play permission ("you may play cards exiled with this Class") is turned face up as it is cast.
  if (sourceZone === 'landImpulse' && staticExilePlay && card.faceDown === true) {
    delete card.faceDown
    delete response.stackObject.cardSnapshot.faceDown
  }
  if (sourceZone === 'landImpulse' && !staticExilePlay) {
    delete card.landImpulsePermission
    delete response.stackObject.cardSnapshot.landImpulsePermission
    delete card.isHideawayFaceDown
    delete response.stackObject.cardSnapshot.isHideawayFaceDown
    delete card.faceDown
    delete response.stackObject.cardSnapshot.faceDown
  }
  // P6.2C: remember linked exile source before clearExileState wipes it (Prowl, Voltaic Visionary).
  const exiledWithCardIdBeforeCast = typeof card.exiledWithCardId === 'string' ? card.exiledWithCardId : undefined
  const exiledWithLinkBeforeCast = card.exiledWithLink ? structuredClone(card.exiledWithLink) : undefined
  // A card cast from exile is a new object: it is no longer linked to the
  // card that exiled it.
  // RV44: nor does it keep the counters it had there, or its suspend state.
  if (castZone === 'exile' || ['foretell', 'warp', 'ubaMask', 'landImpulse', 'airbend'].includes(sourceZone)) {
    clearExileState(card)
    clearExileState(response.stackObject.cardSnapshot)
  }
  // RV44: an escape cost granted until end of turn was for the card in the graveyard.
  delete card.graveyardEscapeGrant
  delete response.stackObject.cardSnapshot.graveyardEscapeGrant
  if (effectCastOffer?.bottomOfLibraryOnResolve === true) response.stackObject.bottomOfLibraryOnResolve = true
  if (sourceZone === 'tabletDiscovery') {
    delete card.tabletPlayPermission
    delete response.stackObject.cardSnapshot.tabletPlayPermission
  }
  if (sourceZone === 'graveyardPermission' && staticGraveyardCast) {
    if (typeof staticGraveyardCast.oneShotEffectKind === 'string') {
      consumePlayerEffects(turnState, staticGraveyardCast.oneShotEffectKind, actorSeatId, 1)
    } else {
      useGraveyardCastStatic(turnState, staticGraveyardCast)
    }
  }
  else if (sourceZone === 'graveyardPermission') {
    // A7: "a spell from among those cards": casting one ends the permission of the others.
    const group = card.graveyardCastPermission?.oneAmongGroup
    if (group) {
      for (const other of seats.flatMap((seat) => seat.graveyardCards ?? [])) {
        if (other.graveyardCastPermission?.oneAmongGroup === group) delete other.graveyardCastPermission
      }
    }
    delete card.graveyardCastPermission
    delete response.stackObject.cardSnapshot.graveyardCastPermission
  }
  if (Number.isSafeInteger(offerEnergyCost) && offerEnergyCost > 0) {
    seat.energyCounters = Math.max(0, (Number.isSafeInteger(seat.energyCounters) ? seat.energyCounters : 0) - offerEnergyCost)
    markEnergyPaidOrLostThisTurn(turnState, seat.id, offerEnergyCost)
  }
  // B24: the energy paid in place of the mana cost.
  if (Number.isSafeInteger(activeFreeCastStatic?.energy) && activeFreeCastStatic.energy > 0) {
    seat.energyCounters = Math.max(0, (Number.isSafeInteger(seat.energyCounters) ? seat.energyCounters : 0) - activeFreeCastStatic.energy)
    markEnergyPaidOrLostThisTurn(turnState, seat.id, activeFreeCastStatic.energy)
  }
  if (activeFreeCastStatic?.oncePerTurn === true) {
    noteFreeCastStaticUse(turnState, activeFreeCastStatic)
  }
  if (activeFreeCastStatic?.p64aNextSpellFreeEffect) {
    activeFreeCastStatic.p64aNextSpellFreeEffect.remaining = Math.max(0, (activeFreeCastStatic.p64aNextSpellFreeEffect.remaining ?? 1) - 1)
  }
  if (activeFreeCastStatic?.p64dApexObservatoryGrant) {
    consumeNextSpellOfTypeFreeGrant(turnState, actorSeatId, frontTypeLine)
  }
  if (sourceZone === 'libraryTop' && topOfLibraryCastGrant) useTopOfLibraryPlayPermission(turnState, topOfLibraryCastGrant)
  if (sourceZone === 'wishingWell') {
    delete card.wishingWellCastPermission
    delete response.stackObject.cardSnapshot.wishingWellCastPermission
  }
  if (sourceZone === 'landImpulse' && landImpulseCastCountKey) {
    turnState.landImpulseCastCounts ??= {}
    turnState.landImpulseCastCounts[landImpulseCastCountKey] = landImpulseCastCount + 1
  }
  // B14A: "play one of those cards": the others of the group lose their permission.
  if (sourceZone === 'landImpulse') endOneAmongPlayGroup(seats, landImpulsePermission)
  if (sourceZone === 'landImpulse' && (staticExilePlay || courtFreeExilePlay)) {
    useExilePlayStatic(turnState, staticExilePlay ?? courtFreeExilePlay)
    // P6.4E: Share the Spoils — when a player casts a spell exiled with it, exile top card of their library linked to it.
    const spoSourceId = staticExilePlay?.shareTheSpoilsSourceId
    if (typeof spoSourceId === 'string' && (seat.mainDeck ?? []).length > 0) {
      const spoLive = findBattlefieldCard(seats, spoSourceId)
      if (spoLive) {
        const topCard = seat.mainDeck.pop()
        seat.deckCount = seat.mainDeck.length
        linkExiledCard(topCard, { sourceCardId: spoLive.card.id, cardSnapshot: spoLive.card }, spoLive.card.id)
        seat.exileCards.push(topCard)
        seat.exileCount = seat.exileCards.length
      }
    }
  }
  // P6.4E: Soul Sculptor — casting any creature spell ends "until a player casts a creature spell" effects.
  if (/\bCreature\b/i.test((spellCast.type_line ?? '').split(/\s+[—-]/, 1)[0])) {
    expireCreatureCastContinuousEffects(turnState)
  }
  const spellCastSeatIds = turnState.spellCastSeatIdsThisTurn ??= []
  if (!spellCastSeatIds.includes(actorSeatId)) spellCastSeatIds.push(actorSeatId)
  if (/\b(?:Instant|Sorcery)\b/i.test(spellCast.type_line ?? '')) {
    const instantSorceryCastSeatIds = turnState.instantSorceryCastSeatIdsThisTurn ??= []
    if (!instantSorceryCastSeatIds.includes(actorSeatId)) {
      instantSorceryCastSeatIds.push(actorSeatId)
    }
  }
  // T2-B6: use spellCast's type line so a bestowed spell (Aura on stack, 702.103b) counts as a noncreature spell, not a creature spell.
  if (!/\bCreature\b/i.test((spellCast.type_line ?? '').split(/\s+[—-]/, 1)[0])) {
    const noncreatureSpellCastSeatIds = turnState.noncreatureSpellCastSeatIdsThisTurn ??= []
    if (!noncreatureSpellCastSeatIds.includes(actorSeatId)) noncreatureSpellCastSeatIds.push(actorSeatId)
    const noncreatureSpellCounts = turnState.noncreatureSpellCastCountsBySeatThisTurn ??= {}
    noncreatureSpellCounts[actorSeatId] = Math.min(10000,
      (noncreatureSpellCounts[actorSeatId] ?? 0) + 1)
    noteGlobalNoncreatureSpellCast(turnState, false)
  }
  // PZ1 / D1 / T2-B6: what was cast (including announced X in mana value per 202.3e, and spellCastCharacteristics for Bestow/split/Room).
  const castHistoryCard = Number.isSafeInteger(spellXValue) && spellXValue > 0 && definition.cost.x === true
    ? { ...manaValueAsCast, cmc: Math.min(999, (splitHalfManaValue ?? (Number.isSafeInteger(card.cmc) ? card.cmc : 0)) + spellXValue * (definition.cost.xMultiplier ?? 1)) }
    : manaValueAsCast
  recordSpellCast(turnState, actorSeatId, castHistoryCard, spellCastCharacteristics, manaSpentRecord(payment), spellCastOrigin?.zone ?? castZone,
    kicked || multikickerCount > 0 || (choices.costs?.optional ?? []).some((id) => /^kicker/i.test(id)),
    morphed || disguised)
  recordSpellCastThisGame(turnState, actorSeatId, card.name, response.stackObject?.id)
  const spellCastCountsBySeat = turnState.spellCastCountsBySeatThisTurn ??= {}
  spellCastCountsBySeat[actorSeatId] = Math.min(10000, (spellCastCountsBySeat[actorSeatId] ?? 0) + 1)
  if (warped) turnState.spellWarpedThisTurn = true
  const priorSpellCastCount = turnState.spellCastCountThisTurn ?? 0
  turnState.spellCastCountThisTurn = priorSpellCastCount + 1
  return {
    exiledWithCardIdBeforeCast,
    exiledWithLinkBeforeCast,
    priorSpellCastCount,
  }
}

// --- Static top-of-library play permissions & view (SZ3 / B1) ---
const CARD_TYPES = ['Artifact', 'Battle', 'Creature', 'Enchantment', 'Instant', 'Kindred', 'Land', 'Planeswalker', 'Sorcery']
function cardTypesOf(card) {
  const front = String(card?.card_faces?.[0]?.type_line ?? card?.type_line ?? '').split('//', 1)[0].split(/\s+[—-]\s+/, 1)[0]
  return CARD_TYPES.filter((t) => new RegExp(`\\b${t}\\b`, 'i').test(front))
}

export function matchingTopOfLibraryPlayPermissions(seats, turnState, seatId, card) {
  const seat = seats.find((item) => item.id === seatId)
  if (!seat || !card) return []
  const used = new Set((turnState?.topOfLibraryPlayUses ?? [])
    .filter((use) => use?.turnNumber === turnState?.turnNumber)
    .map((use) => `${use.sourceCardId}\0${use.sourceExits ?? 0}`))
  return getPlayerStatics(seats, turnState ?? {}, seatId).topOfLibraryPlayFilters.filter((entry) => {
    if (entry.oncePerTurn && used.has(`${entry.sourceCardId}\0${entry.sourceExits ?? 0}`)) return false
    if (entry.sharesTypeWithExiledWithSource === true) {
      const types = new Set(cardTypesOf(card))
      const hasMatch = seats.some((s) => (s.exileCards ?? []).some((ex) =>
        ex.exiledWithCardId === entry.sourceCardId && cardTypesOf(ex).some((t) => types.has(t))))
      if (!hasMatch) return false
    }
    return matchesObject({ seats, turnState: turnState ?? {}, bindings: {}, subject: null,
      stackObject: { controllerSeatId: entry.controllerSeatId, sourceCardId: entry.sourceCardId } },
    card, seat, entry.filter)
  })
}

export function hasStaticTopOfLibraryPlayPermission(seats, turnState, seatId, card) {
  return matchingTopOfLibraryPlayPermissions(seats, turnState, seatId, card).length > 0
}

export function useTopOfLibraryPlayPermission(turnState, grant) {
  if (!grant?.oncePerTurn) return
  turnState.topOfLibraryPlayUses = [
    ...(turnState.topOfLibraryPlayUses ?? []).filter((use) => use?.turnNumber === turnState.turnNumber),
    { sourceCardId: grant.sourceCardId, sourceExits: grant.sourceExits ?? 0, turnNumber: turnState.turnNumber },
  ].slice(-100)
}

export function getStaticLibraryTopView(seats, turnState, seat) {
  const top = seat?.mainDeck?.at(-1)
  if (!top) return { revealed: false, lookedAt: false, playable: false }
  const statics = getPlayerStatics(seats, turnState ?? {}, seat.id)
  return {
    revealed: statics.revealTopOfLibrary,
    lookedAt: statics.lookAtTopOfLibrary,
    playable: (statics.revealTopOfLibrary || statics.lookAtTopOfLibrary)
      && hasStaticTopOfLibraryPlayPermission(seats, turnState, seat.id, top),
  }
}
