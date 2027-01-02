import { payCostParts } from '../engine/costs.mjs'
import { cardHasEffectiveMadness, controlsArtifactManaSplitSecond, exileCardForMadness } from '../engine/domains/casting-and-spells.mjs'
import { isModifiedPermanentForSeat, markAuguryCardTypeUsed } from '../engine/domains/choices-and-players.mjs'
import { evidenceCollectedEvents } from '../engine/exile-and-escape-helpers.mjs'
import { endEffectsUntilCastFromExile } from '../engine/mana-ability-helpers.mjs'
import { isFaceDownPermanent } from '../engine/object-characteristics.mjs'
import { removeSeatSideboardCard } from '../engine/sideboard.mjs'
import { useGraveyardCastStatic } from './graveyard-cast-statics.mjs'
import { isPermanentCard } from '../rules-state/graveyard-entries.mjs'
import { putCardIntoGraveyard } from '../rules-state/graveyard-moves.mjs'
import { shuffleCards } from '../table/library-actions.mjs'
import { recordProvenanceManaSpent } from '../rules-mana/mana-restrictions.mjs'
import { consumePlayerEffects } from '../rules-state/player-effects.mjs'
import { deriveCardCharacteristics, findBattlefieldCard, isSeatCommanderCard } from '../rules-characteristics.mjs'
import { spendManaPayment } from '../rules-mana.mjs'
import { putObjectOnStack } from '../rules-stack.mjs'
import {
  countBattlefieldExit,
  markCardDiscardedThisTurn,
  markSeatLostLifeThisTurn,
  sacrificePermanentForRules,
} from '../rules-state.mjs'
import { movePermanentForRules } from '../rules-state/rules-zone-moves.mjs'
import { OFFER_ZONE_COUNT_FIELDS } from './shared.mjs'
import { consumeCastPermissionsAndRecordSpellCast } from './cast-permissions.mjs'
import { buildCastSpellInstructions } from './spell-instructions.mjs'
import { buildCastSpellStackRequest } from './spell-stack-object.mjs'

export function placeSpellOnStackAndPayCosts(ctx) {
  const { actorSeatId, additionalSacrifice, additionalSacrificeCardId, anyKickerPaid, assistContributions,
    auguryAvailableTypes, auguryGroupId, bargainSacrifice, bargainSacrificeCardId, beamMeUpReturnCardId,
    beamMeUpReturned, blitzed, bolasCitadelLifePayment, borderpostLand, card, cardId, castZone,
    casualtySacrifice, casualtySacrificeCardId, chainerGraveyardEffect, choices, chosenAlternativeCost,
    cleaved, conspireCreatures, costChoices, costParts, darksteelMonolithSource, definition, delveCardIds,
    discardCardId, effectCastOffer, emergeSacrifice, emergeSacrificeCardId, emerged, escapeCardIds,
    exileIndex, explorationBroodshipLand, explorationBroodshipSacrificeLandCardId,
    explorationBroodshipSource, freerunning, giftPromised, graveyardIndex, graveyardOwner, handIndex,
    handOwner, harmonizeTapped, isGraveyardCast, isPanglacialCast, landImpulseExileLocation, libraryTopIndex,
    lifeCostParts, offerIsCommand, offerOwner, offerZoneCards, offerZoneIndex, offeringSacrifice,
    offeringSacrificeCardId, opponentLibraryTopOwner, paidCostObjectCount, paidOptionalCosts, payment,
    phyrexianLifePayment, prowled, seat, seats, sideboardPlayerEffect, sneakAttack, sneakReturnCardId,
    sneaked, solarArraySunburst, sourceZone, spectacled, spellCast, staticSideboardCast, surged,
    tappedCards, taxLifePayment, teamworkTappedCards, turnState, webSlinging } = ctx

  const builtInstructions = buildCastSpellInstructions(ctx)
  if (!builtInstructions.ok) return builtInstructions

  const stackRequest = buildCastSpellStackRequest(ctx, builtInstructions)
  const response = putObjectOnStack(
    seats,
    turnState,
    actorSeatId,
    stackRequest,
    sourceZone === 'madness',
    sourceZone === 'cascade',
    Boolean(effectCastOffer),
    sourceZone === 'discover',
  )
  if (!response.ok) return response

  const {
    exiledWithCardIdBeforeCast,
    exiledWithLinkBeforeCast,
    priorSpellCastCount,
  } = consumeCastPermissionsAndRecordSpellCast(ctx, response)
  const additionalCostEvents = []
  const additionalCostMoves = []
  if (effectCastOffer) {
    if (offerIsCommand && offerOwner) {
      card.isCommander = true
      if (offerOwner.commanderCard?.id === card.id) offerOwner.commanderCard = null
      else if (offerOwner.partnerCommanderCard?.id === card.id) offerOwner.partnerCommanderCard = null
      offerOwner.commanderIds = [...new Set([...(offerOwner.commanderIds ?? []), card.id])]
      if (response.stackObject?.cardSnapshot) response.stackObject.cardSnapshot.isCommander = true
    } else if (effectCastOffer.zone === 'sideboard' && offerOwner) {
      removeSeatSideboardCard(offerOwner, card.id)
    } else if (offerZoneIndex >= 0) {
      offerZoneCards.splice(offerZoneIndex, 1)
      const countField = OFFER_ZONE_COUNT_FIELDS[effectCastOffer.zone]
      if (countField) offerOwner[countField] = offerZoneCards.length
    }
  } else if (sourceZone === 'sideboard') {
    removeSeatSideboardCard(seat, card.id)
    if (sideboardPlayerEffect) consumePlayerEffects(turnState, 'playFromOutsideGame', actorSeatId, 1)
    else if (staticSideboardCast) useGraveyardCastStatic(turnState, staticSideboardCast)
  } else if (sourceZone === 'hand') {
    handOwner.handCards.splice(handIndex, 1)
    handOwner.handCount = handOwner.handCards.length
  } else if (sourceZone === 'commander') {
    card.isCommander = true
    if (seat.commanderCard?.id === card.id) seat.commanderCard = null
    else if (seat.partnerCommanderCard?.id === card.id) seat.partnerCommanderCard = null
    seat.commanderIds = [...new Set([...(seat.commanderIds ?? []), card.id])]
    if (response.stackObject?.cardSnapshot) response.stackObject.cardSnapshot.isCommander = true
  } else if (isGraveyardCast) {
    graveyardOwner.graveyardCards.splice(graveyardIndex, 1)
    graveyardOwner.graveyardCount = graveyardOwner.graveyardCards.length
  } else if (sourceZone === 'exile' || sourceZone === 'foretell') {
    seat.exileCards.splice(exileIndex, 1)
    seat.exileCount = seat.exileCards.length
  } else if (sourceZone === 'warp') {
    seat.exileCards.splice(exileIndex, 1)
    seat.exileCount = seat.exileCards.length
    delete card.warpReadyTurnNumber
    delete response.stackObject.cardSnapshot.warpReadyTurnNumber
  } else if (sourceZone === 'ubaMask') {
    seat.exileCards.splice(exileIndex, 1)
    seat.exileCount = seat.exileCards.length
    delete card.ubaMaskPermissionTurnNumber
    delete response.stackObject.cardSnapshot.ubaMaskPermissionTurnNumber
    delete card.faceUp
    delete response.stackObject.cardSnapshot.faceUp
  } else if (sourceZone === 'landImpulse') {
    const exileOwner = landImpulseExileLocation?.owner ?? seat
    const cardIndex = landImpulseExileLocation?.index ?? exileIndex
    exileOwner.exileCards.splice(cardIndex, 1)
    exileOwner.exileCount = exileOwner.exileCards.length
  } else if (sourceZone === 'airbend') {
    seat.exileCards.splice(exileIndex, 1)
    seat.exileCount = seat.exileCards.length
    delete card.airbendCastPermission
    delete response.stackObject.cardSnapshot.airbendCastPermission
  } else if (sourceZone === 'libraryTop' || isPanglacialCast) {
    if (opponentLibraryTopOwner) {
      opponentLibraryTopOwner.mainDeck.pop()
      opponentLibraryTopOwner.deckCount = opponentLibraryTopOwner.mainDeck.length
    } else {
      seat.mainDeck.splice(libraryTopIndex, 1)
      seat.deckCount = seat.mainDeck.length
    }
    if (seat.planetariumTopCardPermission?.cardId === card.id) {
      delete seat.planetariumTopCardPermission
    }
    if (seat.temporalAperturePermission?.cardId === card.id) {
      delete seat.temporalAperturePermission
    }
  } else if (sourceZone === 'madness') {
    const additionalCards = seat.pendingMadness?.additionalCards ?? []
    seat.pendingMadness = additionalCards.length > 0
      ? { card: additionalCards[0], additionalCards: additionalCards.slice(1) }
      : null
  } else if (sourceZone === 'discover') {
    seat.pendingDiscover = null
  } else if (sourceZone === 'cascade') {
    const pending = seat.pendingCascade
    const nextMatchIndex = pending.keywordRipple
      ? pending.exiledCards.findIndex((revealedCard) =>
        revealedCard.name?.toLocaleLowerCase('en') === pending.card.name?.toLocaleLowerCase('en'))
      : -1
    if (nextMatchIndex >= 0) {
      const [nextCard] = pending.exiledCards.splice(nextMatchIndex, 1)
      pending.card = nextCard
      pending.exiledCount -= 1
    } else {
      seat.pendingCascade = null
      shuffleCards(pending.exiledCards)
      seat.mainDeck.unshift(...pending.exiledCards)
      seat.deckCount = seat.mainDeck.length
    }
  }
  let delveInstantSorceryCount = 0
  for (const delveCardId of delveCardIds) {
    const exiledIndex = seat.graveyardCards.findIndex((graveyardCard) => graveyardCard.id === delveCardId)
    const [exiledCard] = seat.graveyardCards.splice(exiledIndex, 1)
    if (/\b(?:Instant|Sorcery)\b/i.test(String(exiledCard?.type_line ?? ''))) delveInstantSorceryCount += 1
    if (definition.traits?.delveLinked === true) {
      exiledCard.exiledWithCardId = card.id
      exiledCard.exiledWithLink = { cardId: card.id, exits: card.battlefieldExits ?? 0 }
      exiledCard.delveExiled = true
    }
    seat.exileCards ??= []
    seat.exileCards.push(exiledCard)
  }
  if (delveInstantSorceryCount > 0 && (definition.permanent?.delveInstantSorceryCounters === true || definition.delveInstantSorceryCounters === true || definition.traits?.delveInstantSorceryCounters === true)) {
    response.stackObject.selfCastEntryCounters = [
      ...(response.stackObject.selfCastEntryCounters ?? []),
      { counterType: '+1/+1', amount: delveInstantSorceryCount },
    ]
  }
  const entryCountersIfCast = definition.permanent?.entryCountersIfCast ?? definition.entryCountersIfCast ?? definition.traits?.entryCountersIfCast
  if (entryCountersIfCast && typeof entryCountersIfCast.type === 'string'
    && Number.isSafeInteger(entryCountersIfCast.amount) && entryCountersIfCast.amount > 0) {
    response.stackObject.selfCastEntryCounters = [
      ...(response.stackObject.selfCastEntryCounters ?? []),
      { counterType: entryCountersIfCast.type, amount: entryCountersIfCast.amount },
    ]
  }
  if (delveCardIds.length > 0) {
    additionalCostMoves.push(...delveCardIds.map((id) => ({
      cardName: seat.exileCards.find((item) => item.id === id)?.name,
      source: 'graveyard',
      destination: 'exile',
    })))
  }
  for (const escapedCardId of escapeCardIds) {
    const escapedIndex = seat.graveyardCards.findIndex((graveyardCard) => graveyardCard.id === escapedCardId)
    const [escapedCard] = seat.graveyardCards.splice(escapedIndex, 1)
    if (definition.traits?.escapeLinkedExile === true) {
      escapedCard.exiledWithCardId = card.id
      escapedCard.exiledWithLink = { cardId: card.id, exits: card.battlefieldExits ?? 0 }
    }
    seat.exileCards ??= []
    seat.exileCards.push(escapedCard)
    additionalCostMoves.push({
      cardName: escapedCard.name,
      source: 'graveyard',
      destination: 'exile',
    })
  }
  if (delveCardIds.length > 0 || escapeCardIds.length > 0) {
    seat.graveyardCount = seat.graveyardCards.length
    seat.exileCount = seat.exileCards.length
  }
  if (blitzed && (definition.castOptions.blitzLifePayment ?? 0) > 0) {
    seat.lifeTotal -= definition.castOptions.blitzLifePayment
    markSeatLostLifeThisTurn(turnState, actorSeatId, seats, definition.castOptions.blitzLifePayment)
  }
  if (sneakAttack) {
    const returned = findBattlefieldCard(seats, sneakReturnCardId)
    if (returned) {
      const error = movePermanentForRules(seats, turnState, { controllerSeatId: actorSeatId, sourceCardId: card.id }, returned,
        deriveCardCharacteristics(returned.card, turnState.continuousEffects ?? [], seats, turnState), 'returnCreature', {},
        additionalCostEvents)
      if (error) return { ok: false, error }
      turnState.attackers = (turnState.attackers ?? []).filter((attack) => attack.cardId !== sneakReturnCardId)
    }
  }
  if (sourceZone === 'beamMeUp' && beamMeUpReturned) {
    const error = movePermanentForRules(seats, turnState, { controllerSeatId: actorSeatId, sourceCardId: card.id }, beamMeUpReturned,
      deriveCardCharacteristics(beamMeUpReturned.card, turnState.continuousEffects ?? [], seats, turnState), 'returnCreature', {},
      additionalCostEvents)
    if (error) return { ok: false, error }
    turnState.attackers = (turnState.attackers ?? []).filter((attack) => attack.cardId !== beamMeUpReturnCardId)
  }
  if (emerged && emergeSacrifice) {
    const sacrificed = sacrificePermanentForRules(seats, turnState, emergeSacrificeCardId)
    if (sacrificed) {
      additionalCostEvents.push(sacrificed.event)
      additionalCostEvents.push({
        type: 'sacrificed-for-emerge',
        cardId: emergeSacrificeCardId,
        seatId: actorSeatId,
        cardSnapshot: sacrificed.event?.cardSnapshot,
      })
      additionalCostMoves.push(sacrificed)
    }
  }
  for (const [cond, sacrificeId] of [
    [bargainSacrifice, bargainSacrificeCardId],
    [additionalSacrifice, additionalSacrificeCardId],
    [offeringSacrifice, offeringSacrificeCardId],
    [casualtySacrifice, casualtySacrificeCardId],
  ]) {
    if (cond) {
      const sacrificed = sacrificePermanentForRules(seats, turnState, sacrificeId)
      if (sacrificed) {
        additionalCostEvents.push(sacrificed.event)
        additionalCostMoves.push(sacrificed)
      }
    }
  }
  if (explorationBroodshipLand) {
    const sacrificed = sacrificePermanentForRules(seats, turnState, explorationBroodshipSacrificeLandCardId)
    if (sacrificed) {
      additionalCostEvents.push(sacrificed.event)
      additionalCostMoves.push(sacrificed)
      explorationBroodshipSource.explorationBroodshipCastTurnNumber = turnState.turnNumber
    }
  }
  if (sourceZone === 'jumpStart' || sourceZone === 'retrace') {
    const discardIndex = seat.handCards.findIndex((handCard) => handCard.id === discardCardId)
    const [discardedCard] = seat.handCards.splice(discardIndex, 1)
    markCardDiscardedThisTurn(turnState, discardedCard.id)
    seat.handCount = seat.handCards.length
    const discardedForMadness = cardHasEffectiveMadness(seats, turnState, seat, discardedCard)
    const madnessExile = discardedForMadness ? exileCardForMadness(seats, seat, discardedCard) : null
    if (!discardedForMadness) {
      putCardIntoGraveyard(seat, discardedCard, { from: 'hand', seats, turnState })
    }
    additionalCostEvents.push({
      type: 'card-discarded',
      seatId: actorSeatId,
      cardId: discardedCard.id,
      cardName: discardedCard.name,
      ...(madnessExile?.madnessEventFields ?? {}),
    })
    additionalCostMoves.push({
      cardName: discardedCard.name,
      source: 'hand',
      destination: discardedForMadness ? 'exile' : 'graveyard',
    })
  }
  if (response.stackObject) {
    for (const holder of [response.stackObject, response.stackObject.cardSnapshot].filter(Boolean)) {
      const paidIds = [...paidOptionalCosts.map((cost) => cost.id), ...(chosenAlternativeCost?.id ? [chosenAlternativeCost.id] : []),
        ...(bargainSacrifice ? ['bargain'] : []), ...(giftPromised ? ['gift'] : []), ...(teamworkTappedCards.length ? ['teamwork'] : []),
        ...(holder === response.stackObject || isPermanentCard(card) ? [...(surged ? ['surge'] : []), ...(prowled ? ['prowl'] : []), ...(spectacled ? ['spectacle'] : []),
          ...(sourceZone === 'madness' ? ['madness'] : []), ...(emerged ? ['emerge'] : []), ...(sneaked ? ['sneak'] : []), ...(freerunning ? ['freerunning'] : []), ...(cleaved ? ['cleave'] : [])] : [])]
      if (paidIds.some((id) => /^kicker[A-Z]$/.test(id))) paidIds.push('kicker')
      if (paidIds.length) holder.paidOptionalCosts = paidIds
      else delete holder.paidOptionalCosts
    }
    if (definition.permanent?.entryFlyingAndCountersFromDiscardedKickerMv === true && anyKickerPaid) {
      const discardedId = (costChoices.payments ?? []).flatMap((p) => Array.isArray(p?.cardIds) ? p.cardIds : (typeof p?.cardId === 'string' ? [p.cardId] : []))[0]
      const discardedCard = discardedId
        ? ((seat.handCards ?? []).find((c) => c.id === discardedId) ?? (seat.graveyardCards ?? []).find((c) => c.id === discardedId))
        : null
      if (discardedCard && Number.isFinite(discardedCard.cmc)) {
        response.stackObject.kickerDiscardedMv = Math.max(0, Math.floor(discardedCard.cmc))
      }
    }
    if (paidCostObjectCount > 0) response.stackObject.paidCostObjectCount = paidCostObjectCount
    if (webSlinging === true || chosenAlternativeCost?.id === 'webSlinging') response.stackObject.webSlinging = true
    if (chainerGraveyardEffect) chainerGraveyardEffect.remaining = Math.max(0, (chainerGraveyardEffect.remaining ?? 1) - 1)
    if (definition.permanent?.additionalChooseCreatureTypeCost === true && typeof choices.chosenCreatureType === 'string') {
      const chosenType = choices.chosenCreatureType.trim()
      response.stackObject.chosenCreatureType = chosenType
      if (response.stackObject.cardSnapshot) response.stackObject.cardSnapshot.chosenCreatureType = chosenType
    }
    if (definition.traits?.additionalChooseNumberCost && Number.isSafeInteger(choices.chosenCostNumber)) {
      response.stackObject.chosenCostNumber = choices.chosenCostNumber
    }
  }
  if (lifeCostParts.length) additionalCostEvents.push(...payCostParts(seats, turnState, actorSeatId, cardId, lifeCostParts).events)
  if (auguryGroupId && auguryAvailableTypes?.length) {
    const pickedType = typeof choices.auguryCardType === 'string' && auguryAvailableTypes.includes(choices.auguryCardType)
      ? choices.auguryCardType : auguryAvailableTypes[0]
    markAuguryCardTypeUsed(turnState, auguryGroupId, pickedType)
  }
  if (costParts.length) {
    let sacrificedModified = false
    for (let pi = 0; pi < costParts.length; pi += 1) {
      if (!costParts[pi]?.sacrifice) continue
      const pEntry = (costChoices.payments ?? [])[pi]
      const pIds = Array.isArray(pEntry?.cardIds) ? pEntry.cardIds : (typeof pEntry?.cardId === 'string' ? [pEntry.cardId] : [])
      for (const cid of pIds) {
        const foundSac = findBattlefieldCard(seats, cid)
        if (foundSac && isModifiedPermanentForSeat(seats, foundSac.card, actorSeatId)) {
          sacrificedModified = true
        }
      }
    }
    const costPayment = payCostParts(seats, turnState, actorSeatId, cardId, costParts, costChoices.payments ?? [])
    if (sacrificedModified && response.stackObject) {
      response.stackObject.sacrificedModifiedCreature = true
    }
    additionalCostEvents.push(...costPayment.events)
    additionalCostEvents.push(...evidenceCollectedEvents(costParts, costPayment.paid, actorSeatId))
    additionalCostMoves.push(...costPayment.moves)
    if (response.stackObject) {
      response.stackObject.paidCosts = costPayment.paid.map((entry) => ({ kind: entry.kind,
        ...(entry.amount !== undefined ? { amount: entry.amount } : {}),
        ...(entry.cards ? { cards: entry.cards.map((paidCard) => ({ id: paidCard.id, name: paidCard.name,
          power: paidCard.power, toughness: paidCard.toughness, manaValue: isFaceDownPermanent(paidCard) ? 0 : paidCard.cmc,
          ...(Array.isArray(paidCard.colors) ? { colors: [...paidCard.colors] } : {}),
          ...(typeof paidCard.type_line === 'string' ? { type_line: paidCard.type_line } : {}),
          ...(Array.isArray(paidCard.keywords) ? { keywords: [...paidCard.keywords] } : {}),
          ...(typeof paidCard.oracle_text === 'string' ? { oracle_text: paidCard.oracle_text } : {}),
          ...(paidCard.allCreatureTypes === true ? { allCreatureTypes: true } : {}),
          ...(paidCard.creatureTypesReplaced === true ? { creatureTypesReplaced: true } : {}) })) } : {}) }))
    }
  }
  for (const tapped of [...tappedCards, ...conspireCreatures, ...teamworkTappedCards.map((item) => item.card),
    ...(harmonizeTapped ? [harmonizeTapped.card] : [])]) {
    tapped.rotation = 90
    additionalCostEvents.push({ type: 'permanent-became-tapped', cardId: tapped.id, seatId: actorSeatId, name: tapped.name, typeLine: tapped.type_line })
  }
  for (const item of teamworkTappedCards) {
    additionalCostEvents.push({ type: 'tapped-for-teamwork', cardId: item.card.id, seatId: actorSeatId, name: item.card.name })
  }
  seat.manaCounters ??= { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const spentLandMana = spendManaPayment(seat, payment)
  turnState.spellCastNamesBySeatThisTurn ??= {}
  turnState.spellCastNamesBySeatThisTurn[actorSeatId] ??= []
  if (typeof card.name === 'string' && stackRequest.morphCast !== true && stackRequest.disguiseCast !== true) {
    turnState.spellCastNamesBySeatThisTurn[actorSeatId].push(card.name)
    turnState.spellCastNamesBySeatThisTurn[actorSeatId] =
      turnState.spellCastNamesBySeatThisTurn[actorSeatId].slice(-100)
  }
  if ((castZone === 'exile' || sourceZone === 'exile' || sourceZone === 'landImpulse') && Array.isArray(turnState.continuousEffects)) {
    endEffectsUntilCastFromExile(turnState, cardId)
  }
  if ((castZone === 'exile' || sourceZone === 'exile' || sourceZone === 'foretell' || sourceZone === 'warp' || sourceZone === 'landImpulse' || sourceZone === 'ubaMask')
    && Object.isExtensible(turnState)) {
    const prev = turnState.playedFromExileThisTurn
      && turnState.playedFromExileThisTurn.turnNumber === turnState.turnNumber
      ? (turnState.playedFromExileThisTurn.seatIds ?? []) : []
    turnState.playedFromExileThisTurn = { turnNumber: turnState.turnNumber, seatIds: prev.includes(actorSeatId) ? prev : [...prev, actorSeatId] }
  }
  if (darksteelMonolithSource) {
    darksteelMonolithSource.darksteelMonolithFreeCastTurnNumber = turnState.turnNumber
  }
  if (bolasCitadelLifePayment > 0) {
    seat.lifeTotal -= bolasCitadelLifePayment
    markSeatLostLifeThisTurn(turnState, actorSeatId, seats, bolasCitadelLifePayment)
  }
  const forgerFoundryMana = spentLandMana.find((source) =>
    source.effect?.type === 'forgerFoundryReplacement')
  if (choices.forgerFoundryExile === true && forgerFoundryMana
    && response.stackObject?.cardSnapshot
    && /\b(?:Instant|Sorcery)\b/i.test(spellCast.type_line ?? '')
    && !/\bLand\b/i.test(spellCast.type_line ?? '')
    && Number.isFinite(spellCast.cmc) && spellCast.cmc <= 3) {
    response.stackObject.exileOnResolve = true
    response.stackObject.cardSnapshot.exiledWithCardId = forgerFoundryMana.sourceCardId
  }
  if (solarArraySunburst) {
    consumePlayerEffects(turnState, 'nextArtifactSunburst', actorSeatId)
  }
  for (const contribution of assistContributions) {
    spentLandMana.push(...spendManaPayment(contribution.seat, contribution.payment))
  }
  const assistSeatIds = assistContributions
    .filter((c) => Object.values(c.payment ?? {}).some((v) => Number.isSafeInteger(v) && v > 0))
    .map((c) => c.seat.id)
  if (assistSeatIds.length > 0 && response.stackObject) {
    response.stackObject.assistSeatIds = assistSeatIds
    response.stackObject.assistSeatId = assistSeatIds[0]
  }
  const artifactManaSpent = spentLandMana.filter((source) =>
    source.manaSourceType === 'artifact').length
  const treasureManaSpent = spentLandMana.filter((source) =>
    source.fromTreasure === true).length
  const jadeOrbDragonManaCount = spentLandMana.filter((source) =>
    source.artifactManaEffect === 'jadeOrbDragon').length
  const jadeOrbDragonManaSpent = jadeOrbDragonManaCount > 0
  if (treasureManaSpent > 0) {
    const cappedTreasure = Math.min(999, treasureManaSpent)
    if (response.stackObject) {
      response.stackObject.castManaSpent = { ...(response.stackObject.castManaSpent ?? {}), treasure: cappedTreasure }
    }
    const castHistoryEntry = (turnState.spellsCastThisTurn ?? []).findLast((entry) => entry.cardId === card.id)
    if (castHistoryEntry) {
      castHistoryEntry.manaSpent = { ...(castHistoryEntry.manaSpent ?? {}), treasure: cappedTreasure }
    }
  }
  recordProvenanceManaSpent(response.stackObject, (turnState.spellsCastThisTurn ?? []).findLast((entry) => entry.cardId === card.id), spentLandMana)
  if (response.stackObject?.cardSnapshot) {
    if (artifactManaSpent > 0) {
      response.stackObject.cardSnapshot.artifactManaSpent = artifactManaSpent
      if (controlsArtifactManaSplitSecond(seats, turnState, actorSeatId)) {
        response.stackObject.splitSecond = true
      }
    }
    if (jadeOrbDragonManaSpent) {
      response.stackObject.cardSnapshot.jadeOrbDragonManaSpent = true
      response.stackObject.cardSnapshot.jadeOrbDragonManaCount = jadeOrbDragonManaCount
    }
  }
  if (borderpostLand) {
    const landIndex = borderpostLand.seat.battlefieldCards
      .findIndex((permanent) => permanent.id === borderpostLand.card.id)
    if (landIndex < 0) {
      return { ok: false, error: 'The chosen basic land is no longer on the battlefield.' }
    }
    borderpostLand.seat.battlefieldCards.splice(landIndex, 1)
    countBattlefieldExit(borderpostLand.card)
    borderpostLand.seat.battlefieldCount = borderpostLand.seat.battlefieldCards.length
    const owner = seats.find((item) => item.id === borderpostLand.card.ownerSeatId) ?? seat
    owner.handCards ??= []
    owner.handCards.push(borderpostLand.card)
    owner.handCount = owner.handCards.length
    additionalCostMoves.push({
      cardName: borderpostLand.card.name,
      source: 'battlefield',
      destination: 'hand',
    })
  }
  if ((sourceZone === 'commander' || effectCastOffer?.zone === 'command') && isSeatCommanderCard(seat, card)) {
    seat.commanderCastCounts ??= {}
    seat.commanderCastCounts[card.id] = Math.min(999, (seat.commanderCastCounts[card.id] ?? 0) + 1)
  }
  if (phyrexianLifePayment > 0) {
    seat.lifeTotal -= phyrexianLifePayment
    markSeatLostLifeThisTurn(turnState, actorSeatId, seats, phyrexianLifePayment)
    additionalCostEvents.push({
      type: 'life-lost',
      seatId: actorSeatId,
      amount: phyrexianLifePayment,
      sourceCardId: card.id,
      reason: 'phyrexian-mana',
    })
  }
  if (taxLifePayment > 0) {
    seat.lifeTotal -= taxLifePayment
    markSeatLostLifeThisTurn(turnState, actorSeatId, seats, taxLifePayment)
    additionalCostEvents.push({
      type: 'life-lost',
      seatId: actorSeatId,
      amount: taxLifePayment,
      sourceCardId: card.id,
      reason: 'additional-cost',
    })
  }
  Object.assign(ctx, { additionalCostEvents, additionalCostMoves, artifactManaSpent, assistSeatIds,
    exiledWithCardIdBeforeCast, exiledWithLinkBeforeCast, priorSpellCastCount, response, spentLandMana,
    treasureManaSpent })
}
