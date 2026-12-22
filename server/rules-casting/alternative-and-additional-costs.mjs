import { cardHasRule, hasBolasCitadelLibraryPermission } from '../card-rules.mjs'
import { isCostPaymentProhibited } from '../engine/domains/casting-and-spells.mjs'
import { findNextSpellPayLifeForManaValue } from '../engine/domains/mana-rules.mjs'
import {
  deriveCardCharacteristics,
  evaluateSourceCondition,
  findBattlefieldCard,
  hasCreatureSubtype,
  isCreature,
} from '../rules-characteristics.mjs'
import { resolveAlternativeKeywordAndXChoices } from './alternative-keyword-costs.mjs'

export function parseAlternativeAndAdditionalCostChoices(ctx) {
  const { activeFreeCastStatic, actorSeatId, awakened, bestowing, borderpostAlternate, card,
    cardGraveyardCastPermission, cardHasKeyword, cardId, casualtySacrificeCardId, choices, cleaved,
    conspireCardIds, controllerPermanents, definition, disguised, effectCastOffer, effectiveCasualty,
    freerunning, grantedBeamMeUp, grantedJumpStartPermission, grantedRetracePermission, impendingPaid,
    landImpulsePermission, morphed, overloaded, prowled, seat, seats, sneaked, sourceZone, spellColors,
    staticGraveyardCast, topOfLibraryCastGrant, turnState, warped, webSlinging, wishingWellFreeCast } = ctx
  const keywordChoices = resolveAlternativeKeywordAndXChoices(ctx)
  if (!keywordChoices.ok) return keywordChoices
  const {
    escalateCount,
    replicateCount,
    effectiveReplicateCost,
    multikickerCount,
    offspringPaid,
    effectiveOffspringCost,
    prototyped,
    spellXValue,
    ravenousXValue,
    kickerXValue,
    foretellXValue,
    altCostXValue,
    offerCostX,
    evoked,
    emergeSacrificeCardId,
    emerged,
    blitzed,
    effectiveBlitzCost,
    dashed,
    spectacled,
    surged,
    boughtBack,
    effectiveEvokeCost,
    effectiveEmergeCost,
    staticGrantedSpellKeywords,
    convokeCardIds,
    assistPayments,
    delveCardIds,
    improviseCardIds,
    escapeCardIds,
    usesConfessionDialEscapeCost,
    usesGrimCaptainEscapeCost,
    selectedEscapeCost,
    selectedEscapeExileCount,
  } = keywordChoices.state

  const discardCardId = choices.discardCardId
  if (discardCardId !== undefined && (typeof discardCardId !== 'string'
    || discardCardId.length === 0 || discardCardId.length > 64)) {
    return { ok: false, error: 'Choose a card to discard as an additional cost.' }
  }
  const bargainSacrificeCardId = choices.bargainSacrificeCardId
  if (bargainSacrificeCardId !== undefined && (typeof bargainSacrificeCardId !== 'string'
    || bargainSacrificeCardId.length === 0 || bargainSacrificeCardId.length > 64)) {
    return { ok: false, error: 'Choose a permanent to sacrifice for Bargain.' }
  }
  const additionalSacrificeCardId = choices.additionalSacrificeCardId
  if (additionalSacrificeCardId !== undefined
    && (typeof additionalSacrificeCardId !== 'string'
      || additionalSacrificeCardId.length === 0 || additionalSacrificeCardId.length > 64)) {
    return { ok: false, error: 'Choose a permanent to sacrifice as an additional cost.' }
  }
  const additionalSacrificeCost = definition.cost.additionalSacrifice
  if (additionalSacrificeCost !== undefined
    && (additionalSacrificeCost.filter !== 'artifactOrCreature'
      || typeof additionalSacrificeCardId !== 'string')) {
    return { ok: false, error: 'Choose an artifact or creature you control to sacrifice as an additional cost.' }
  }
  if (additionalSacrificeCost === undefined && additionalSacrificeCardId !== undefined) {
    return { ok: false, error: 'This spell does not have that additional sacrifice cost.' }
  }
  const explorationBroodshipSacrificeLandCardId = choices.explorationBroodshipSacrificeLandCardId
  if (sourceZone === 'explorationBroodship'
    && (typeof explorationBroodshipSacrificeLandCardId !== 'string'
      || explorationBroodshipSacrificeLandCardId.length === 0
      || explorationBroodshipSacrificeLandCardId.length > 64)) {
    return { ok: false, error: 'Choose a land you control to sacrifice for Exploration Broodship.' }
  }
  const offeringSacrificeCardId = choices.offeringSacrificeCardId
  if (offeringSacrificeCardId !== undefined && (typeof offeringSacrificeCardId !== 'string'
    || offeringSacrificeCardId.length === 0 || offeringSacrificeCardId.length > 64)) {
    return { ok: false, error: 'Choose a creature to sacrifice for Offering.' }
  }
  const offered = offeringSacrificeCardId !== undefined
  if (offered && (!['hand', 'commander'].includes(sourceZone) || !cardHasKeyword('Offering')
    || typeof definition.offeringSubtype !== 'string' || !definition.offeringSubtype)) {
    return { ok: false, error: 'This spell has no supported Offering cost.' }
  }
  if (sourceZone === 'escape' && (!selectedEscapeCost
    || !Number.isSafeInteger(selectedEscapeExileCount)
    || selectedEscapeExileCount < 0 || selectedEscapeExileCount > 200)) {
    return { ok: false, error: 'This card has no supported Escape cost.' }
  }
  if (usesConfessionDialEscapeCost && card.confessionDialEscapePermission === true
    && card.confessionDialEscapeGrantedTurnNumber !== turnState.turnNumber) {
    return { ok: false, error: 'Confession Dial’s Escape permission has expired.' }
  }
  if (usesGrimCaptainEscapeCost && (card.grimCaptainEscapePermission !== true
    || card.grimCaptainEscapeGrantedTurnNumber !== turnState.turnNumber)) {
    return { ok: false, error: 'The Grim Captain’s Locker Escape permission has expired.' }
  }
  if (sourceZone === 'jumpStart' && !(
    definition.castOptions.jumpStart && cardHasKeyword('Jump-start')
    || card.jumpStartUntilTurnNumber === turnState.turnNumber
    || grantedJumpStartPermission
  )) {
    return { ok: false, error: 'This card has no supported Jump-start cost.' }
  }
  if (sourceZone === 'retrace' && !grantedRetracePermission && (!definition.castOptions.retrace || !cardHasKeyword('Retrace'))) {
    return { ok: false, error: 'This card has no supported Retrace cost.' }
  }
  if (sourceZone === 'escape') {
    const uniqueEscapeIds = new Set(escapeCardIds)
    if (escapeCardIds.length !== selectedEscapeExileCount
      || uniqueEscapeIds.size !== escapeCardIds.length
      || escapeCardIds.some((exiledCardId) => exiledCardId === card.id
        || !seat.graveyardCards?.some((graveyardCard) => graveyardCard.id === exiledCardId))) {
      return {
        ok: false,
        error: `Choose exactly ${selectedEscapeExileCount} other cards from your graveyard for Escape.`,
      }
    }
  } else if (escapeCardIds.length > 0) {
    return { ok: false, error: 'This cast does not use Escape.' }
  }
  if (sourceZone === 'jumpStart' || sourceZone === 'retrace') {
    const discardCard = seat.handCards.find((handCard) => handCard.id === discardCardId)
    if (!discardCard || (sourceZone === 'retrace' && !/\bLand\b/i.test(discardCard.type_line ?? ''))) {
      return {
        ok: false,
        error: sourceZone === 'retrace'
          ? 'Retrace requires discarding a land card from your hand.'
          : 'Jump-start requires discarding a card from your hand.',
      }
    }
  } else if (discardCardId !== undefined) {
    return { ok: false, error: 'This cast does not require a discard.' }
  }
  const harmonizeTapCardId = choices.harmonizeTapCardId
  let harmonizeTapped = null
  if (harmonizeTapCardId !== undefined) {
    if (sourceZone !== 'harmonize' || typeof harmonizeTapCardId !== 'string') {
      return { ok: false, error: 'Only a spell cast with Harmonize can tap a creature to reduce its cost.' }
    }
    harmonizeTapped = findBattlefieldCard(seats, harmonizeTapCardId)
    if (!harmonizeTapped || harmonizeTapped.seat.id !== actorSeatId || (harmonizeTapped.card.rotation ?? 0) !== 0
      || !isCreature(harmonizeTapped.card, deriveCardCharacteristics(harmonizeTapped.card, turnState.continuousEffects ?? [], seats, turnState))
      || [...convokeCardIds, ...improviseCardIds, ...(choices.conspireCardIds ?? []), ...(choices.teamworkCardIds ?? [])]
        .includes(harmonizeTapCardId)) {
      return { ok: false, error: 'Tap an untapped creature you control for Harmonize.' }
    }
  }
  const beamMeUpReturnCardId = choices.beamMeUpReturnCardId
  let beamMeUpReturned = null
  if (sourceZone === 'beamMeUp') {
    if (typeof beamMeUpReturnCardId !== 'string' || !beamMeUpReturnCardId) {
      return { ok: false, error: 'Choose a creature you control to return to its owner’s hand for Beam me up.' }
    }
    beamMeUpReturned = findBattlefieldCard(seats, beamMeUpReturnCardId)
    const beamMeUpCh = beamMeUpReturned
      ? deriveCardCharacteristics(beamMeUpReturned.card, turnState.continuousEffects ?? [], seats, turnState)
      : null
    if (!beamMeUpReturned || beamMeUpReturned.seat.id !== actorSeatId
      || !isCreature(beamMeUpReturned.card, beamMeUpCh)) {
      return { ok: false, error: 'Return a creature you control to its owner’s hand for Beam me up.' }
    }
    if (grantedBeamMeUp?.excludeCardIds?.includes(beamMeUpReturnCardId) || beamMeUpCh?.cantBeBeamedUp === true) {
      return { ok: false, error: 'That creature can’t be beamed up to cast this spell.' }
    }
  } else if (beamMeUpReturnCardId !== undefined) {
    return { ok: false, error: 'Choose a creature to return only when casting with Beam me up.' }
  }
  let emergeSacrifice = null
  let emergeSacrificedToughness = null
  if (emerged) {
    emergeSacrifice = findBattlefieldCard(seats, emergeSacrificeCardId)
    const emergeCh = emergeSacrifice
      ? deriveCardCharacteristics(emergeSacrifice.card, turnState.continuousEffects ?? [], seats, turnState)
      : null
    const emergeFromArtifact = definition.castOptions?.emergeFrom === 'artifact'
    const validType = emergeFromArtifact
      ? /\bArtifact\b/i.test(emergeCh?.typeLine ?? '')
      : isCreature(emergeSacrifice?.card, emergeCh)
    if (!emergeSacrifice || emergeSacrifice.seat.id !== seat.id || !validType) {
      return { ok: false, error: emergeFromArtifact
        ? 'Emerge from artifact requires sacrificing an artifact you control.'
        : 'Emerge requires sacrificing a creature you control.' }
    }
    if (emergeSacrifice.card.isFlipped === true) {
      return { ok: false, error: 'A face-down permanent cannot be sacrificed for Emerge.' }
    }
    if (isCostPaymentProhibited(seats, turnState, 'sacrifice', emergeSacrifice.card, emergeCh)) {
      return { ok: false, error: 'Players cannot sacrifice nonland permanents to cast spells right now.' }
    }
    if (Number.isSafeInteger(emergeCh?.toughness)) emergeSacrificedToughness = emergeCh.toughness
  }
  let bargainSacrifice = null
  if (bargainSacrificeCardId !== undefined) {
    if (!cardHasKeyword('Bargain')) {
      return { ok: false, error: 'This spell does not have Bargain.' }
    }
    bargainSacrifice = findBattlefieldCard(seats, bargainSacrificeCardId)
    const characteristics = bargainSacrifice
      ? deriveCardCharacteristics(bargainSacrifice.card, turnState.continuousEffects ?? [], seats, turnState)
      : null
    if (!bargainSacrifice || bargainSacrifice.seat.id !== seat.id
      || bargainSacrifice.card.isFlipped === true
      || (bargainSacrifice.card.isToken !== true
        && !/\bArtifact\b|\bEnchantment\b/i.test(characteristics?.typeLine ?? ''))) {
      return { ok: false, error: 'Bargain requires sacrificing an artifact, enchantment, or token you control.' }
    }
    if (isCostPaymentProhibited(seats, turnState, 'sacrifice', bargainSacrifice.card, characteristics)) {
      return { ok: false, error: 'Players cannot sacrifice nonland permanents to cast spells right now.' }
    }
    if (emergeSacrifice?.card.id === bargainSacrificeCardId) {
      return { ok: false, error: 'A permanent sacrificed for Emerge cannot also pay Bargain.' }
    }
    if ([convokeCardIds, improviseCardIds].some((cardIds) =>
      Array.isArray(cardIds) && cardIds.includes(bargainSacrificeCardId))) {
      return { ok: false, error: 'A permanent sacrificed for Bargain cannot also pay another cost.' }
    }
  }
  let additionalSacrifice = null
  if (additionalSacrificeCost) {
    additionalSacrifice = findBattlefieldCard(seats, additionalSacrificeCardId)
    const characteristics = additionalSacrifice
      ? deriveCardCharacteristics(additionalSacrifice.card, turnState.continuousEffects ?? [], seats, turnState)
      : null
    const isArtifactOrCreature = /\bArtifact\b/i.test(characteristics?.typeLine ?? '')
      || isCreature(additionalSacrifice?.card, characteristics)
    if (!additionalSacrifice || additionalSacrifice.seat.id !== seat.id
      || additionalSacrifice.card.isFlipped === true || !isArtifactOrCreature) {
      return { ok: false, error: 'The additional cost requires an artifact or creature you control.' }
    }
    if ([emergeSacrificeCardId, bargainSacrificeCardId, offeringSacrificeCardId,
      casualtySacrificeCardId].includes(additionalSacrificeCardId)
      || [convokeCardIds, improviseCardIds].some((cardIds) =>
        Array.isArray(cardIds) && cardIds.includes(additionalSacrificeCardId))) {
      return { ok: false, error: 'The permanent chosen for the additional cost cannot pay another cost.' }
    }
  }
  let offeringSacrifice = null
  if (offered) {
    offeringSacrifice = findBattlefieldCard(seats, offeringSacrificeCardId)
    const characteristics = offeringSacrifice
      ? deriveCardCharacteristics(offeringSacrifice.card, turnState.continuousEffects ?? [], seats, turnState)
      : null
    if (!offeringSacrifice || offeringSacrifice.seat.id !== seat.id
      || offeringSacrifice.card.isFlipped === true
      || (definition.offeringSubtype === 'Artifact'
        ? !/\bArtifact\b/i.test(characteristics?.typeLine ?? '')
        : (!isCreature(offeringSacrifice.card, characteristics)
          || !hasCreatureSubtype(offeringSacrifice.card, definition.offeringSubtype, characteristics)))) {
      return {
        ok: false,
        error: `Offering requires sacrificing a ${definition.offeringSubtype} you control.`,
      }
    }
    if (isCostPaymentProhibited(seats, turnState, 'sacrifice', offeringSacrifice.card, characteristics)) {
      return { ok: false, error: 'Players cannot sacrifice nonland permanents to cast spells right now.' }
    }
    if ([emergeSacrifice?.card.id, bargainSacrificeCardId].includes(offeringSacrificeCardId)
      || [convokeCardIds, improviseCardIds].some((cardIds) =>
        Array.isArray(cardIds) && cardIds.includes(offeringSacrificeCardId))) {
      return { ok: false, error: 'A creature sacrificed for Offering cannot also pay another cost.' }
    }
  }
  let explorationBroodshipLand = null
  let casualtySacrifice = null
  let casualtyXPower = null
  if (casualtySacrificeCardId !== undefined) {
    casualtySacrifice = findBattlefieldCard(seats, casualtySacrificeCardId)
    const characteristics = casualtySacrifice
      ? deriveCardCharacteristics(casualtySacrifice.card, turnState.continuousEffects ?? [], seats, turnState)
      : null
    const minCasualtyPower = effectiveCasualty === 'X' ? 0 : effectiveCasualty
    if (!casualtySacrifice || casualtySacrifice.seat.id !== seat.id
      || casualtySacrifice.card.isFlipped === true
      || !isCreature(casualtySacrifice.card, characteristics)
      || !Number.isSafeInteger(characteristics.power)
      || characteristics.power < minCasualtyPower) {
      return { ok: false, error: `Casualty requires sacrificing a creature you control with power ${minCasualtyPower} or greater.` }
    }
    if (isCostPaymentProhibited(seats, turnState, 'sacrifice', casualtySacrifice.card, characteristics)) {
      return { ok: false, error: 'Players cannot sacrifice nonland permanents to cast spells right now.' }
    }
    if (definition.casualty === 'X') casualtyXPower = Math.max(0, characteristics.power)
    if ([emergeSacrificeCardId, bargainSacrificeCardId, offeringSacrificeCardId].includes(casualtySacrificeCardId)
      || [convokeCardIds, improviseCardIds].some((cardIds) =>
        Array.isArray(cardIds) && cardIds.includes(casualtySacrificeCardId))) {
      return { ok: false, error: 'A creature sacrificed for Casualty cannot also pay another cost.' }
    }
  }
  if (sourceZone === 'explorationBroodship') {
    explorationBroodshipLand = findBattlefieldCard(seats, explorationBroodshipSacrificeLandCardId)
    if (!explorationBroodshipLand || explorationBroodshipLand.seat.id !== seat.id
      || !/\bLand\b/i.test(deriveCardCharacteristics(
        explorationBroodshipLand.card, turnState.continuousEffects ?? [], seats, turnState,
      ).typeLine)
      || [
        emergeSacrificeCardId,
        bargainSacrificeCardId,
        additionalSacrificeCardId,
        offeringSacrificeCardId,
        casualtySacrificeCardId,
      ].includes(explorationBroodshipSacrificeLandCardId)
      || [convokeCardIds, improviseCardIds].some((cardIds) =>
        Array.isArray(cardIds)
          && cardIds.includes(explorationBroodshipSacrificeLandCardId))) {
      return { ok: false, error: 'Exploration Broodship requires sacrificing a different land you control.' }
    }
  }
  const conspireCreatures = []
  let borderpostLand = null
  if (conspireCardIds.length > 0) {
    const allowedColors = new Set((card.colors ?? []).map((color) => color.toLocaleLowerCase('en')))
    for (const conspireCardId of conspireCardIds) {
      const found = findBattlefieldCard(seats, conspireCardId)
      const characteristics = found
        ? deriveCardCharacteristics(found.card, turnState.continuousEffects ?? [], seats, turnState)
        : null
      if (!found || found.seat.id !== seat.id
        || found.card.isFlipped === true
        || (found.card.rotation ?? 0) !== 0
        || !isCreature(found.card, characteristics)
        || !characteristics.colors.some((color) => allowedColors.has(color.toLocaleLowerCase('en')))) {
        return { ok: false, error: 'Conspire requires two untapped creatures you control that share a color with the spell.' }
      }
      if ([emergeSacrificeCardId, bargainSacrificeCardId, offeringSacrificeCardId, casualtySacrificeCardId]
        .includes(conspireCardId)
        || [convokeCardIds, improviseCardIds].some((cardIds) =>
          Array.isArray(cardIds) && cardIds.includes(conspireCardId))) {
        return { ok: false, error: 'A creature tapped for Conspire cannot pay another cost.' }
      }
      conspireCreatures.push(found.card)
    }
  }
  if (borderpostAlternate) {
    borderpostLand = typeof choices.returnLandCardId === 'string'
      ? findBattlefieldCard(seats, choices.returnLandCardId)
      : null
    const characteristics = borderpostLand
      ? deriveCardCharacteristics(borderpostLand.card, turnState.continuousEffects ?? [], seats, turnState)
      : null
    if (!borderpostLand || borderpostLand.seat.id !== actorSeatId
      || !/\bBasic\b/i.test(characteristics?.typeLine.split(/\s+[—-]\s+/, 1)[0] ?? '')
      || !/\bLand\b/i.test(characteristics?.typeLine.split(/\s+[—-]\s+/, 1)[0] ?? '')) {
      return { ok: false, error: 'Choose a basic land you control to return for the Borderpost alternate cost.' }
    }
  }
  if ([freerunning, prowled, offered, sneaked, impendingPaid, webSlinging, borderpostAlternate].filter(Boolean).length > 1
    || ([freerunning, prowled, offered, sneaked, impendingPaid, webSlinging, borderpostAlternate].some(Boolean)
      && [evoked, blitzed, dashed, emerged, spectacled, surged, prototyped, cleaved, warped, overloaded, morphed, disguised]
        .some(Boolean))) {
    return { ok: false, error: 'Choose only one alternate cost.' }
  }
  if (awakened && (warped || cleaved || overloaded || morphed || disguised || prototyped || impendingPaid
    || evoked || blitzed || dashed || spectacled || surged || emerged
    || freerunning || prowled || sneaked || webSlinging)) {
    return { ok: false, error: 'Awaken cannot be combined with another alternative cost.' }
  }
  if (bestowing && (awakened || warped || cleaved || overloaded || morphed || disguised || impendingPaid
    || prototyped || evoked || blitzed || dashed || spectacled || surged || emerged
    || freerunning || prowled || sneaked || webSlinging)) {
    return { ok: false, error: 'Bestow cannot be combined with another alternative cost.' }
  }
  const squadCount = choices.squadCount ?? 0
  if (!Number.isSafeInteger(squadCount) || squadCount < 0 || squadCount > 20) {
    return { ok: false, error: 'Choose a Squad count from 0 to 20.' }
  }
  if (squadCount > 0 && (!cardHasKeyword('Squad')
    || (!definition.castOptions.squad && !(Array.isArray(definition.castOptions.squadCostParts) && definition.castOptions.squadCostParts.length > 0))
    || !['creature', 'enchantment', 'artifact'].includes(definition.permanent.type))) {
    return { ok: false, error: 'This permanent has no supported Squad cost.' }
  }
  const bolasCitadelFreeCast = sourceZone === 'libraryTop' && !topOfLibraryCastGrant?.additionalCostParts?.length
    && hasBolasCitadelLibraryPermission(seat, turnState)
  const nextSpellLifeEff = choices.payLifeForManaValue === true ? findNextSpellPayLifeForManaValue(turnState, actorSeatId) : null
  if (choices.payLifeForManaValue === true && !nextSpellLifeEff) {
    return { ok: false, error: 'You do not have an active effect allowing you to pay life instead of mana.' }
  }
  const nashiLifeCast = (sourceZone === 'landImpulse' && landImpulsePermission?.payLifeEqualToManaValue === true
    && landImpulsePermission?.controllerSeatId === actorSeatId)
    || (sourceZone === 'graveyardPermission' && staticGraveyardCast?.payLifeEqualToManaValue === true)
  const revealHandFreeSpec = definition.traits?.revealHandFreeCondition
  const revealHandFreeCast = choices.revealHandAlternative === true && Boolean(revealHandFreeSpec)
    && evaluateSourceCondition(revealHandFreeSpec, seats, turnState, actorSeatId, cardId)
  if (choices.revealHandAlternative === true && !revealHandFreeCast) {
    return { ok: false, error: 'The reveal-hand alternative cost condition is not met.' }
  }
  const planetariumFreeCast = sourceZone === 'libraryTop'
    && seat.planetariumTopCardPermission?.turnNumber === turnState.turnNumber
    && seat.planetariumTopCardPermission?.cardId === card.id
  const temporalApertureFreeCast = sourceZone === 'libraryTop'
    && seat.temporalAperturePermission?.turnNumber === turnState.turnNumber
    && seat.temporalAperturePermission?.cardId === card.id
  const darksteelMonolithFreeCast = choices.darksteelMonolithFreeCast === true
  const darksteelMonolithSource = darksteelMonolithFreeCast
    ? controllerPermanents.find((permanent) =>
      cardHasRule(permanent, 'mayCastColorlessSpellsFromHandWithoutManaOnceEachTurn') === true
      && permanent.darksteelMonolithFreeCastTurnNumber !== turnState.turnNumber)
    : null
  if (darksteelMonolithFreeCast
    && (sourceZone !== 'hand' || spellColors.length > 0 || !darksteelMonolithSource)) {
    return { ok: false, error: 'Darksteel Monolith can only cast a colorless spell from your hand once each turn.' }
  }
  if (darksteelMonolithFreeCast
    && (awakened || warped || cleaved || overloaded || morphed || disguised
      || prototyped || impendingPaid || evoked || blitzed || dashed || spectacled
      || surged || emerged || freerunning || prowled || sneaked || webSlinging
      || borderpostAlternate)) {
    return { ok: false, error: 'Darksteel Monolith cannot be combined with another alternate cost.' }
  }
  const castWithoutPayingManaCost = choices.castWithoutPayingManaCost === true || effectCastOffer?.free === true
    || bolasCitadelFreeCast || Boolean(nextSpellLifeEff) || nashiLifeCast || revealHandFreeCast
    || planetariumFreeCast || temporalApertureFreeCast
    || wishingWellFreeCast || darksteelMonolithFreeCast || Boolean(activeFreeCastStatic && !activeFreeCastStatic.manaCost)
    || sourceZone === 'graveyardPermission' && cardGraveyardCastPermission && card.graveyardCastPermission?.free === true
  return {
    ok: true,
    state: {
      escalateCount,
      replicateCount,
      effectiveReplicateCost,
      multikickerCount,
      offspringPaid,
      effectiveOffspringCost,
      prototyped,
      spellXValue,
      ravenousXValue,
      kickerXValue,
      foretellXValue,
      altCostXValue,
      offerCostX,
      evoked,
      emergeSacrificeCardId,
      emerged,
      blitzed,
      effectiveBlitzCost,
      dashed,
      spectacled,
      surged,
      boughtBack,
      effectiveEvokeCost,
      effectiveEmergeCost,
      staticGrantedSpellKeywords,
      convokeCardIds,
      assistPayments,
      delveCardIds,
      improviseCardIds,
      escapeCardIds,
      selectedEscapeCost,
      discardCardId,
      bargainSacrificeCardId,
      additionalSacrificeCardId,
      explorationBroodshipSacrificeLandCardId,
      offeringSacrificeCardId,
      offered,
      harmonizeTapped,
      beamMeUpReturnCardId,
      beamMeUpReturned,
      emergeSacrifice,
      emergeSacrificedToughness,
      bargainSacrifice,
      additionalSacrifice,
      offeringSacrifice,
      explorationBroodshipLand,
      casualtySacrifice,
      casualtyXPower,
      conspireCreatures,
      borderpostLand,
      squadCount,
      bolasCitadelFreeCast,
      nextSpellLifeEff,
      nashiLifeCast,
      revealHandFreeCast,
      darksteelMonolithSource,
      castWithoutPayingManaCost,
    },
  }
}
