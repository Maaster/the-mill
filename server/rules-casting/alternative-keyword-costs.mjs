import { cardHasRule, getCardRuleDefinition, getCardSpell } from '../card-rules.mjs'
import {
  applyManaGenericReduction,
  getBlitzCostReduction,
  getGrantedBlitzCost,
  getGrantedReplicateCost,
} from '../engine/domains/ability-grants-and-emblems.mjs'
import { getGrantedAltKeywordCost } from '../engine/domains/casting-and-spells.mjs'
import { getZinniaGrantedOffspringCost } from '../engine/domains/combat-and-damage-shields.mjs'
import { hasFirstHistoricSpellConvoke } from '../engine/domains/layers-and-text.mjs'
import { getGrantedReplicateCostP65a } from '../engine/domains/trigger-and-counter-statics.mjs'
import { getNonartifactSpellsCastThisTurn } from '../engine/domains/turn-event-tracking.mjs'
import { matchesObject } from '../engine/filters.mjs'
import { payableLife } from '../engine/spell-cast-helpers.mjs'
import { evaluateQuantity } from '../engine/quantities.mjs'
import { deriveCardCharacteristics, hasLostAllAbilities } from '../rules-characteristics.mjs'

export function resolveAlternativeKeywordAndXChoices(ctx) {
  const { actorSeatId, awakened, bestowing, canUseAltCostZone, card, cardHasKeyword, cardId, castSpellView,
    castZone, castingSeat, castingStatics, choices, chosenAlternativeCost, chosenModeIndexes, cleaved,
    definition, effectCastOffer, entwined, freerunning, fused, graveyardBlitzPermission, hasEffectiveKeyword,
    hasGrantedReplicate, hasModeCountEqualsX, hasSpree, hasTiered, isCastFromExile, isPawprintSpell,
    modeCount, modes, nextSpellConvokePermission, nextSpellImprovisePermission, paidOptionalCosts, seat,
    seats, sourceZone, turnState } = ctx
  const hasEscalate = cardHasKeyword('Escalate')
  if (modes.length > 0 && chosenModeIndexes.length === 0 && !modeCount && !isPawprintSpell) {
    return { ok: false, error: 'Choose at least one spell mode.' }
  }
  if (hasTiered && chosenModeIndexes.length !== 1) {
    return { ok: false, error: 'Tiered requires choosing exactly one mode.' }
  }
  if (hasEscalate && modes.length > 0 && chosenModeIndexes.length > 1
    && !definition.castOptions.escalate && !definition.castOptions.escalateCostParts) {
    return { ok: false, error: 'This spell has no supported Escalate cost.' }
  }
  if (!hasEscalate && !entwined && !hasSpree && !modeCount && !isPawprintSpell && !hasModeCountEqualsX && chosenModeIndexes.length > 1) {
    return { ok: false, error: 'Choose only one mode unless you pay Entwine or Escalate.' }
  }
  const escalateCount = hasEscalate ? Math.max(0, chosenModeIndexes.length - 1) : 0
  if ([entwined, cleaved, fused].filter(Boolean).length > 1
    || (escalateCount > 0 && [entwined, cleaved, fused].some(Boolean))) {
    return { ok: false, error: 'Choose only one alternate mode.' }
  }
  if ((cleaved || fused) && sourceZone !== 'hand') {
    return { ok: false, error: 'These spell modes can only be chosen when casting from your hand.' }
  }
  if (fused && !card.type_line?.includes('//')) {
    return { ok: false, error: 'Fuse is only available on split cards.' }
  }
  const replicateCount = choices.replicateCount ?? 0
  if (!Number.isSafeInteger(replicateCount) || replicateCount < 0 || replicateCount > 20) {
    return { ok: false, error: 'Choose a Replicate count from 0 to 20.' }
  }
  const p63dGrantedReplicateCost = getGrantedReplicateCost(seats, turnState, actorSeatId, card, { cardHasRule, hasLostAllAbilities, getCardSpell })
    ?? getGrantedReplicateCostP65a(seats, turnState, actorSeatId, card, { cardHasRule, hasLostAllAbilities, getCardSpell, getCardRuleDefinition })
  const effectiveReplicateCost = card.keywordCosts?.Replicate
    ?? (definition.castOptions?.replicateCostParts ? { generic: 0 } : undefined)
    ?? p63dGrantedReplicateCost
    ?? (hasGrantedReplicate ? { generic: 3 } : undefined)
  if (replicateCount > 0 && ((!hasEffectiveKeyword('Replicate') && !p63dGrantedReplicateCost) || !effectiveReplicateCost)) {
    return { ok: false, error: 'This spell has no supported Replicate cost.' }
  }
  const multikickerCount = choices.multikickerCount ?? 0
  if (!Number.isSafeInteger(multikickerCount) || multikickerCount < 0 || multikickerCount > 20) {
    return { ok: false, error: 'Choose a Multikicker count from 0 to 20.' }
  }
  if (multikickerCount > 0 && (!cardHasKeyword('Multikicker')
    || !card.keywordCosts?.Multikicker
    || !Array.isArray(definition.effects.multikicker)
      && !definition.permanent.entryCounterPerMultikicker)) {
    return { ok: false, error: 'This spell has no supported Multikicker cost and effect definition.' }
  }
  if (choices.offspring !== undefined && typeof choices.offspring !== 'boolean') {
    return { ok: false, error: 'Choose whether to pay the Offspring cost.' }
  }
  const offspringPaid = choices.offspring === true
  const zinniaGrantedOffspring = getZinniaGrantedOffspringCost(seats, turnState, actorSeatId, card.type_line ?? '', cardHasRule, hasLostAllAbilities)
  const effectiveOffspringCost = definition.castOptions.offspring ?? zinniaGrantedOffspring
  if (offspringPaid && (!effectiveOffspringCost || definition.permanent.type !== 'creature'
    || (!definition.castOptions.offspring && !zinniaGrantedOffspring)
    || (definition.castOptions.offspring && !cardHasKeyword('Offspring') && !zinniaGrantedOffspring))) {
    return { ok: false, error: 'This creature spell has no supported Offspring cost.' }
  }
  if (choices.prototype !== undefined && typeof choices.prototype !== 'boolean') {
    return { ok: false, error: 'Choose whether to cast this creature with Prototype.' }
  }
  const prototyped = choices.prototype === true
  if (prototyped && (sourceZone !== 'hand' || !cardHasKeyword('Prototype') || !definition.castOptions.prototype
    || !Number.isSafeInteger(definition.permanent.prototypePower)
    || !Number.isSafeInteger(definition.permanent.prototypeToughness)
    || definition.permanent.type !== 'creature')) {
    return { ok: false, error: 'This creature has no supported Prototype cost and characteristics.' }
  }
  if (choices.xValue !== undefined && (!Number.isSafeInteger(choices.xValue)
    || choices.xValue < 0 || choices.xValue > 999)) {
    return { ok: false, error: 'Choose an X value from 0 to 999.' }
  }
  let spellXValue = definition.cost.x === true
    ? (effectCastOffer?.free === true ? 0 : choices.xValue ?? 0) : null
  if (definition.traits?.definedX === 'opponentGraveyardArtifactOrCreature') {
    const opps = seats.filter((s) => s.id !== actorSeatId && s.resumeToken && !s.isEliminated)
    const chosenOpp = Number.isSafeInteger(choices.definedXOpponentSeatId)
      ? opps.find((o) => o.id === choices.definedXOpponentSeatId)
      : opps[0]
    if (!chosenOpp) return { ok: false, error: 'Choose a valid opponent for X.' }
    const count = (chosenOpp.graveyardCards ?? []).filter((c) => /\b(?:Artifact|Creature)\b/i.test((c.type_line ?? '').split('//', 1)[0])).length
    if (choices.xValue !== undefined && choices.xValue !== count) {
      return { ok: false, error: `X must equal ${count} (the number of artifact and/or creature cards in that opponent's graveyard).` }
    }
    spellXValue = count
  }
  if (definition.traits?.xMaxSnowLands === true && spellXValue !== null) {
    const snowLands = (seat.battlefieldCards ?? []).filter((p) => {
      const ch = deriveCardCharacteristics(p, turnState.continuousEffects ?? [], seats, turnState)
      const head = String(ch.typeLine ?? p.type_line ?? '').split(/\s+[—-]\s+/, 1)[0]
      return /\bSnow\b/i.test(head) && /\bLand\b/i.test(head)
    }).length
    if (spellXValue > snowLands) {
      return { ok: false, error: `X cannot be greater than the number of snow lands you control (${snowLands}).` }
    }
  }
  if (spellXValue !== null && (definition.traits.xMin !== undefined || definition.traits.xMax !== undefined)) {
    const xBoundCtx = { seats, turnState, stackObject: { controllerSeatId: actorSeatId, sourceCardId: cardId }, bindings: {}, subject: null }
    if (definition.traits.xMin !== undefined && spellXValue < evaluateQuantity(xBoundCtx, definition.traits.xMin)) {
      return { ok: false, error: 'The chosen value of X is below the allowed minimum.' }
    }
    if (definition.traits.xMax !== undefined && spellXValue > evaluateQuantity(xBoundCtx, definition.traits.xMax)) {
      return { ok: false, error: 'The chosen value of X is above the allowed maximum.' }
    }
  }
  if (sourceZone === 'libraryTop' && definition.cost.x === true
    && seat.temporalAperturePermission?.turnNumber === turnState.turnNumber
    && seat.temporalAperturePermission?.cardId === card.id
    && spellXValue !== 0) {
    return { ok: false, error: 'Temporal Aperture casts spells with X as zero.' }
  }
  const ravenousXValue = cardHasKeyword('Ravenous') ? spellXValue : null
  const kickerXValue = definition.cost.x !== true && definition.traits.kickerX
    && paidOptionalCosts.some((cost) => /^kicker/i.test(cost.id)) ? choices.xValue ?? 0 : null
  if (kickerXValue !== null && Number.isSafeInteger(definition.traits.kickerX?.xMin) && kickerXValue < definition.traits.kickerX.xMin) {
    return { ok: false, error: 'The chosen value of X is below the allowed minimum.' }
  }
  const foretellXValue = sourceZone === 'foretell' && definition.castOptions?.foretellX === true
    ? (effectCastOffer?.free === true ? 0 : choices.xValue ?? 0) : null
  const altCostXValue = (sourceZone === 'madness' && definition.castOptions?.madnessX === true)
    || ((cleaved || chosenAlternativeCost?.id === 'cleave') && definition.castOptions?.cleaveX === true)
    || (freerunning && definition.castOptions?.freerunningX === true)
    || (bestowing && definition.castOptions?.bestowX === true)
    ? (effectCastOffer?.free === true ? 0 : choices.xValue ?? 0) : null
  const offerCostX = effectCastOffer?.manaCostX === true ? choices.xValue ?? 0 : null
  if (offerCostX === 0 && effectCastOffer?.allowZeroX !== true) return { ok: false, error: 'Choose X for Suspend X (X can\'t be 0).' }
  if (choices.xValue !== undefined && !definition.cost.x && kickerXValue === null && offerCostX === null && foretellXValue === null && altCostXValue === null) {
    return { ok: false, error: 'This spell does not have a supported X cost.' }
  }
  if (choices.evoke !== undefined && typeof choices.evoke !== 'boolean') {
    return { ok: false, error: 'Choose whether to pay the Evoke cost.' }
  }
  const evoked = choices.evoke === true
  const emergeSacrificeCardId = choices.emergeSacrificeCardId
  if (emergeSacrificeCardId !== undefined && (typeof emergeSacrificeCardId !== 'string'
    || emergeSacrificeCardId.length === 0 || emergeSacrificeCardId.length > 64)) {
    return { ok: false, error: 'Choose a creature to sacrifice for Emerge.' }
  }
  const emerged = typeof emergeSacrificeCardId === 'string'
  if (choices.blitz !== undefined && typeof choices.blitz !== 'boolean') {
    return { ok: false, error: 'Choose whether to cast this creature with Blitz.' }
  }
  const blitzed = choices.blitz === true
  const grantedBlitzCost = blitzed && (!cardHasKeyword('Blitz') || !definition.castOptions.blitz)
    ? getGrantedBlitzCost(seats, turnState, actorSeatId, card, { cardHasRule, hasLostAllAbilities, getCardSpell })
    : null
  const rawBlitzCost = definition.castOptions.blitz ?? grantedBlitzCost
  const blitzCostReduction = blitzed ? getBlitzCostReduction(seats, turnState, actorSeatId, { cardHasRule, hasLostAllAbilities }) : 0
  const effectiveBlitzCost = rawBlitzCost ? applyManaGenericReduction(rawBlitzCost, blitzCostReduction) : null
  if (blitzed && (!(canUseAltCostZone || graveyardBlitzPermission)
    || (!cardHasKeyword('Blitz') && !grantedBlitzCost)
    || !effectiveBlitzCost
    || definition.permanent.type !== 'creature')) {
    return { ok: false, error: 'This creature has no supported Blitz cost.' }
  }
  if (blitzed && (evoked || emerged)) {
    return { ok: false, error: 'Choose only one alternative creature cost.' }
  }
  if (blitzed && (definition.castOptions.blitzLifePayment !== undefined
    && (!Number.isSafeInteger(definition.castOptions.blitzLifePayment)
      || definition.castOptions.blitzLifePayment < 0
      || payableLife(seats, turnState, seat) < definition.castOptions.blitzLifePayment))) {
    return { ok: false, error: 'You do not have enough life to pay the Blitz cost.' }
  }
  if (choices.dash !== undefined && typeof choices.dash !== 'boolean') {
    return { ok: false, error: 'Choose whether to cast this creature with Dash.' }
  }
  const dashed = choices.dash === true
  if (dashed && (!canUseAltCostZone
    || !cardHasKeyword('Dash')
    || !definition.castOptions.dash
    || definition.permanent.type !== 'creature')) {
    return { ok: false, error: 'This creature has no supported Dash cost.' }
  }
  if (dashed && (blitzed || evoked || emerged)) {
    return { ok: false, error: 'Choose only one alternative creature cost.' }
  }
  if (choices.spectacle !== undefined && typeof choices.spectacle !== 'boolean') {
    return { ok: false, error: 'Choose whether to pay the Spectacle cost.' }
  }
  const spectacled = choices.spectacle === true
  if (spectacled && (sourceZone !== 'hand'
    || !cardHasKeyword('Spectacle')
    || !definition.castOptions.spectacle)) {
    return { ok: false, error: 'This spell has no supported Spectacle cost.' }
  }
  if (spectacled && !(turnState.lifeLostSeatIdsThisTurn ?? [])
    .some((lostSeatId) => lostSeatId !== actorSeatId)) {
    return { ok: false, error: 'Spectacle is available only if an opponent has lost life this turn.' }
  }
  if (choices.surge !== undefined && typeof choices.surge !== 'boolean') {
    return { ok: false, error: 'Choose whether to pay the Surge cost.' }
  }
  const surged = choices.surge === true
  if (surged && (sourceZone !== 'hand' || !cardHasKeyword('Surge') || !definition.castOptions.surge)) {
    return { ok: false, error: 'This spell has no supported Surge cost.' }
  }
  if (surged && !(turnState.spellCastSeatIdsThisTurn ?? []).includes(actorSeatId)) {
    return { ok: false, error: 'Surge is available only if you have cast another spell this turn.' }
  }
  if ([evoked, blitzed, dashed, emerged, spectacled, surged, prototyped, cleaved, awakened].filter(Boolean).length > 1) {
    return { ok: false, error: 'Choose only one alternative cost.' }
  }
  if (spectacled && surged) {
    return { ok: false, error: 'Choose only one alternate spell cost.' }
  }
  if ((dashed && (spectacled || surged)) || (blitzed && (spectacled || surged))) {
    return { ok: false, error: 'Choose only one alternative cost.' }
  }
  if (choices.buyback !== undefined && typeof choices.buyback !== 'boolean') {
    return { ok: false, error: 'Choose whether to pay the Buyback cost.' }
  }
  const boughtBack = choices.buyback === true
  if (boughtBack && (!cardHasKeyword('Buyback') || !definition.castOptions.buyback)) {
    return { ok: false, error: 'This spell has no supported Buyback cost.' }
  }
  if (evoked && emerged) return { ok: false, error: 'Choose only one alternative creature cost.' }
  if ((evoked || emerged) && !canUseAltCostZone) {
    return { ok: false, error: 'Evoke and Emerge cannot be combined with another alternative casting zone.' }
  }
  const grantedEvoke = evoked && !definition.castOptions.evoke
    ? getGrantedAltKeywordCost(seats, turnState, actorSeatId, card, 'evoke', { zone: castZone, spell: definition })
    : null
  const effectiveEvokeCost = definition.castOptions.evoke ?? grantedEvoke?.manaCost
  if (evoked && ((!cardHasKeyword('Evoke') && !grantedEvoke) || !effectiveEvokeCost)) {
    return { ok: false, error: 'This spell has no supported Evoke cost.' }
  }
  const grantedEmerge = emerged && !definition.castOptions.emerge
    ? getGrantedAltKeywordCost(seats, turnState, actorSeatId, card, 'emerge', { zone: castZone, spell: definition })
    : null
  const effectiveEmergeCost = definition.castOptions.emerge ?? grantedEmerge?.manaCost
  if (emerged && ((!cardHasKeyword('Emerge') && !grantedEmerge) || !effectiveEmergeCost)) {
    return { ok: false, error: 'This spell has no supported Emerge cost.' }
  }
  const staticGrantedSpellKeywords = castingStatics.grantedSpellKeywords
    .filter(({ spells, fromHand, fromExile, firstThisTurn, controllerSeatId, sourceCardId }) =>
      (!fromHand || castZone === 'hand')
      && (!fromExile || isCastFromExile)
      && (!firstThisTurn || !(turnState.spellsCastThisTurn ?? []).some((item) => item.seatId === actorSeatId))
      && matchesObject({ seats, turnState, bindings: {}, subject: null, stackObject: { controllerSeatId, sourceCardId } },
        castSpellView, castingSeat, spells))
    .flatMap(({ keywords }) => keywords)
  const convokeCardIds = choices.convokeCardIds ?? []
  const firstHistoricConvoke = hasFirstHistoricSpellConvoke(seats, turnState, actorSeatId, castSpellView, cardHasRule, hasLostAllAbilities)
  if (convokeCardIds.length > 0
    && !cardHasKeyword('Convoke') && !nextSpellConvokePermission && !staticGrantedSpellKeywords.includes('Convoke') && !firstHistoricConvoke) {
    return { ok: false, error: 'This spell does not have Convoke.' }
  }
  const assistPayments = choices.assistPayments ?? []
  if (!Array.isArray(assistPayments) || assistPayments.length > 8
    || (assistPayments.length > 0 && !cardHasKeyword('Assist') && !staticGrantedSpellKeywords.includes('Assist'))) {
    return { ok: false, error: 'Assist contributions are only valid for spells with Assist.' }
  }
  const delveCardIds = choices.delveCardIds ?? []
  if (delveCardIds.length > 0 && !cardHasKeyword('Delve') && !staticGrantedSpellKeywords.includes('Delve')) {
    return { ok: false, error: 'This spell does not have Delve.' }
  }
  const improviseCardIds = choices.improviseCardIds ?? []
  const firstNonartifactImprovise = !/\bArtifact\b/i.test(String(castSpellView.type_line ?? card.type_line ?? ''))
    && getNonartifactSpellsCastThisTurn(turnState, actorSeatId) === 0
    && (seat.battlefieldCards ?? []).some((p) => cardHasRule(p, 'firstNonartifactSpellHasImprovise', seats, turnState) === true)
  if (improviseCardIds.length > 0
    && !cardHasKeyword('Improvise')
    && !nextSpellImprovisePermission
    && !staticGrantedSpellKeywords.includes('Improvise')
    && !firstNonartifactImprovise) {
    return { ok: false, error: 'This spell does not have Improvise.' }
  }
  if (emerged && [convokeCardIds, improviseCardIds].some((cardIds) =>
    Array.isArray(cardIds) && cardIds.includes(emergeSacrificeCardId))) {
    return { ok: false, error: 'A creature sacrificed for Emerge cannot also pay another cost.' }
  }
  const escapeCardIds = choices.escapeCardIds ?? []
  if (!Array.isArray(escapeCardIds) || escapeCardIds.length > 200) {
    return { ok: false, error: 'The Escape card selection is invalid.' }
  }
  if (choices.escapeCostChoice !== undefined
    && (sourceZone !== 'escape' || choices.escapeCostChoice !== 'printed'
      && choices.escapeCostChoice !== 'confessionDial'
      && choices.escapeCostChoice !== 'grimCaptain'
      || choices.escapeCostChoice === 'confessionDial'
        && !definition.castOptions.confessionDialEscape
      || choices.escapeCostChoice === 'grimCaptain'
        && !definition.castOptions.grimCaptainEscape)) {
    return { ok: false, error: 'Choose a valid Escape cost for this card.' }
  }
  const usesConfessionDialEscapeCost = sourceZone === 'escape'
    && choices.escapeCostChoice === 'confessionDial'
  const usesGrimCaptainEscapeCost = sourceZone === 'escape'
    && choices.escapeCostChoice === 'grimCaptain'
  const selectedEscapeCost = usesGrimCaptainEscapeCost
    ? definition.castOptions.grimCaptainEscape
    : usesConfessionDialEscapeCost ? definition.castOptions.confessionDialEscape : definition.castOptions.escape
  const selectedEscapeExileCount = usesGrimCaptainEscapeCost
    ? definition.castOptions.grimCaptainEscapeExileCount
    : usesConfessionDialEscapeCost ? definition.castOptions.confessionDialEscapeExileCount : definition.castOptions.escapeExileCount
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
      usesConfessionDialEscapeCost,
      usesGrimCaptainEscapeCost,
      selectedEscapeCost,
      selectedEscapeExileCount,
    },
  }
}
