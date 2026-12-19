import {
  cardHasRule,
  getCardRuleDefinition,
  getCardSpell,
  getCardTriggers,
  hasBolasCitadelLibraryPermission,
} from '../card-rules.mjs'
import { anyNumberCostObjectCount, costPartsForX, validateCostPayment } from '../engine/costs.mjs'
import {
  applyManaGenericReduction,
  getBlitzCostReduction,
  getGrantedBlitzCost,
  getGrantedReplicateCost,
} from '../engine/domains/ability-grants-and-emblems.mjs'
import { getGrantedAltKeywordCost, isCostPaymentProhibited } from '../engine/domains/casting-and-spells.mjs'
import { getZinniaGrantedOffspringCost } from '../engine/domains/combat-and-damage-shields.mjs'
import { countManaSymbolsOfColor, getDroughtSwampSacrificeCount } from '../engine/domains/cost-and-static-modifiers.mjs'
import { hasFirstHistoricSpellConvoke } from '../engine/domains/layers-and-text.mjs'
import { findNextSpellPayLifeForManaValue } from '../engine/domains/mana-rules.mjs'
import { getGrantedReplicateCostP65a } from '../engine/domains/trigger-and-counter-statics.mjs'
import { getNonartifactSpellsCastThisTurn } from '../engine/domains/turn-event-tracking.mjs'
import { matchesObject } from '../engine/filters.mjs'
import { payableLife } from '../engine/spell-cast-helpers.mjs'
import { evaluateQuantity } from '../engine/quantities.mjs'
import {
  deriveCardCharacteristics,
  evaluateSourceCondition,
  findBattlefieldCard,
  getKeywordValue,
  hasCreatureSubtype,
  hasLostAllAbilities,
  isCreature,
} from '../rules-characteristics.mjs'
import { MAX_STACK_DEPTH } from '../rules-stack.mjs'

export function wardCostUnknown(card) {
  return getKeywordValue(card, 'Ward') === null && !getCardTriggers(card).some((trigger) => trigger.wardTrigger === true)
}

// CC1: whether the cost that a spell's `kickedTargets` depends on is paid (announced before targets, 601.2b-c): kicker, a
// promised gift, bargain, teamwork, the cleave cost, or an optional additional cost.
export function targetCostPaid(definition, choices) {
  const optional = choices.costs?.optional
  return Array.isArray(optional) && optional.some((id) => id === 'kicker' || id === 'additional') || choices.giftPromised === true
    || choices.bargainSacrificeCardId !== undefined || Array.isArray(choices.teamworkCardIds) && choices.teamworkCardIds.length > 0
    || definition?.cost?.alternatives?.[choices.costs?.alternative]?.id === 'cleave'
}

export function prepareAdditionalCostParts(ctx) {
  const { activeFreeCastStatic, actorSeatId, additionalCostChoices, card, cardHasKeyword, cardId, castFace,
    choices, chosenAlternativeCost, costChoices, definition, effectCastOffer, freerunning,
    landImpulsePermission, osteomancerGraveyardCast, overloaded, paidOptionalCosts, paysFlashCostParts,
    seats, selfCastZonePermission, sourceZone, spliceCards, staticExilePlay, staticGraveyardCast,
    targetGroupList, targetKind, topOfLibraryCastGrant, turnState } = ctx
  // P6.5B (Drought): spells cost an additional "Sacrifice a Swamp" for each black mana symbol in their mana costs.
  const droughtSpellSwamps = getDroughtSwampSacrificeCount(
    seats, turnState, countManaSymbolsOfColor(castFace?.mana_cost ?? card.mana_cost ?? '', 'B'), cardHasRule, hasLostAllAbilities,
  )
  // XC1 / B1: assemble and validate all non-mana / additional / zone / flash cost parts.
  const costParts = costPartsForX([...(definition?.cost?.additional ?? []),
    ...(droughtSpellSwamps > 0 ? [{ sacrifice: { filter: { subtype: 'Swamp' }, count: droughtSpellSwamps } }] : []),
    ...(Array.isArray(additionalCostChoices) ? additionalCostChoices[costChoices.additionalChoice] : []),
    ...(chosenAlternativeCost?.parts ?? []).filter((part) => part.mana === undefined),
    ...paidOptionalCosts.flatMap((cost) => cost.parts),
    // NK1: "Flashback—{1}{U}, Pay 3 life".
    ...(!selfCastZonePermission && sourceZone === 'graveyard' && definition?.castOptions?.flashback !== undefined ? definition.castOptions.flashbackParts ?? [] : []),
    // B1: self-cast-from-zones cost parts, static castFromGraveyard additional costs, and flashCostParts.
    ...(selfCastZonePermission?.additionalCostParts ?? []),
    ...(selfCastZonePermission?.alternativeCost?.parts ?? []),
    ...(staticGraveyardCast?.additionalCostParts ?? []),
    ...(staticExilePlay?.additionalCostParts ?? []),
    ...(sourceZone === 'libraryTop' ? (topOfLibraryCastGrant?.additionalCostParts ?? []) : []),
    // B24: "You may collect evidence 10 rather than pay the mana cost for spells you cast" (a static alternative cost's parts).
    ...(activeFreeCastStatic?.costParts ?? []),
    ...(paysFlashCostParts ? definition.traits.flashCostParts : []),
    // P6.3A: non-mana splice cost parts (#29-#33) and freerunning cost parts (#62 Escape Detection).
    ...spliceCards.flatMap((entry) => entry.parts ?? []),
    ...(freerunning && Array.isArray(definition?.castOptions?.freerunningParts) ? definition.castOptions.freerunningParts : []),
    // P6.3E: Hama, the Bloodbender — cast by waterbending {X} where X is mana value instead of paying mana cost.
    ...(sourceZone === 'landImpulse' && landImpulsePermission?.waterbendManaValueCost === true
      && landImpulsePermission?.controllerSeatId === actorSeatId && (card.cmc ?? 0) > 0
      ? [{ waterbend: { count: Math.max(0, Math.min(99, card.cmc ?? 0)) } }] : []),
    // P6.4B: Osteomancer Adept forage cost part & Cruelclaw offerCast cost parts.
    ...(osteomancerGraveyardCast ? [{ forage: true }] : []),
    ...(Array.isArray(effectCastOffer?.costParts) ? effectCastOffer.costParts : []),
    // P6.3E: Urgent Necropsy — collect evidence X where X is total mana value of targeted permanents (CR 601.2f).
    ...(definition.traits?.collectEvidenceFromTargets === true && Array.isArray(targetGroupList) ? (() => {
      const totalMv = targetGroupList.flatMap((g) => g.targets)
        .filter((t) => typeof t.cardId === 'string')
        .reduce((sum, t) => {
          const found = findBattlefieldCard(seats, t.cardId)
          return sum + (Number.isSafeInteger(found?.card?.cmc) ? found.card.cmc : 0)
        }, 0)
      return totalMv > 0 ? [{ exileFromGraveyard: { anyNumber: true, totalAtLeast: { stat: 'manaValue', amount: totalMv } } }] : []
    })() : []),
    // P6.3F: non-mana cost parts for Bestow (#35), Blitz (#51), Replicate (#15/#16), Escalate (#46), Squad (#56).
    ...(choices.bestow === true && Array.isArray(definition?.castOptions?.bestowCostParts) ? definition.castOptions.bestowCostParts : []),
    ...(choices.blitz === true && Array.isArray(definition?.castOptions?.blitzCostParts) ? definition.castOptions.blitzCostParts : []),
    ...(Number.isSafeInteger(choices.replicateCount) && choices.replicateCount > 0 && Array.isArray(definition?.castOptions?.replicateCostParts)
      ? Array.from({ length: Math.min(20, choices.replicateCount) }, () => definition.castOptions.replicateCostParts).flat() : []),
    ...(Array.isArray(choices.modeIndexes) && choices.modeIndexes.length > 1 && Array.isArray(definition?.castOptions?.escalateCostParts)
      ? Array.from({ length: choices.modeIndexes.length - 1 }, () => definition.castOptions.escalateCostParts).flat() : []),
    ...(Number.isSafeInteger(choices.squadCount) && choices.squadCount > 0 && Array.isArray(definition?.castOptions?.squadCostParts)
      ? Array.from({ length: Math.min(20, choices.squadCount) }, () => definition.castOptions.squadCostParts).flat() : [])], choices.xValue)
  const costError = costParts.length || costChoices.payments !== undefined
    ? validateCostPayment(seats, turnState, actorSeatId, cardId, costParts, costChoices.payments ?? [])
    : null
  if (costError) return { ok: false, error: costError }
  // PZ5: the objects paying "any number of" additional cost parts.
  const paidCostObjectCount = anyNumberCostObjectCount(costParts, costChoices.payments ?? [])
  if ((turnState.stack ?? []).length >= MAX_STACK_DEPTH) return { ok: false, error: 'The stack is full.' }
  if (choices.morph !== undefined && typeof choices.morph !== 'boolean') {
    return { ok: false, error: 'Choose whether to cast this creature face down with Morph.' }
  }
  const morphed = choices.morph === true
  if (choices.disguise !== undefined && typeof choices.disguise !== 'boolean') {
    return { ok: false, error: 'Choose whether to cast this creature face down with Disguise.' }
  }
  const disguised = choices.disguise === true
  if (definition.castOptions.castOnlyFaceDown === true && !disguised) {
    return { ok: false, error: 'This land can only be cast face down with Disguise.' }
  }
  if (morphed && (sourceZone !== 'hand'
    || (!cardHasKeyword('Morph') && !cardHasKeyword('Megamorph'))
    || !definition.castOptions.morph
    || targetKind !== undefined)) {
    return { ok: false, error: 'This creature has no supported Morph cost.' }
  }
  if (disguised && (sourceZone !== 'hand'
    || !cardHasKeyword('Disguise')
    || !definition.castOptions.disguise
    || targetKind !== undefined)) {
    return { ok: false, error: 'This card has no supported Disguise cost.' }
  }
  if (definition.epic === true
    && (definition.speed !== 'sorcery' || definition.permanent.type !== undefined)) {
    return { ok: false, error: 'Epic is only supported on sorcery spells.' }
  }
  if (definition.paradigm === true
    && (definition.speed !== 'sorcery' || definition.permanent.type !== undefined)) {
    return { ok: false, error: 'Paradigm is only supported on sorcery spells.' }
  }
  if (morphed && disguised) return { ok: false, error: 'Morph and Disguise cannot be combined.' }
  if (morphed && (overloaded || choices.prototype === true || choices.evoke === true || choices.blitz === true
    || choices.dash === true || choices.spectacle === true || choices.surge === true
    || choices.offspring === true || choices.kicker === true || choices.buyback === true)) {
    return { ok: false, error: 'Morph cannot be combined with another optional cost.' }
  }
  if (disguised && (overloaded || choices.prototype === true || choices.evoke === true || choices.blitz === true
    || choices.dash === true || choices.spectacle === true || choices.surge === true
    || choices.offspring === true || choices.kicker === true || choices.buyback === true)) {
    return { ok: false, error: 'Disguise cannot be combined with another optional cost.' }
  }
  if (overloaded && (choices.morph === true || choices.prototype === true || choices.evoke === true
    || choices.blitz === true || choices.dash === true || choices.spectacle === true
    || choices.surge === true || choices.sneak === true || choices.offspring === true || choices.kicker === true
    || choices.buyback === true)) {
    return { ok: false, error: 'Overload cannot be combined with another optional cost.' }
  }
  if (choices.kicker !== undefined && typeof choices.kicker !== 'boolean') {
    return { ok: false, error: 'Choose whether to pay the Kicker cost.' }
  }
  const kicked = choices.kicker === true
  const hasNativeKicker = cardHasKeyword('Kicker') && Boolean(definition.castOptions.kicker)
  const hasStickerKicker = ctx.castingStatics?.stickerKickerCreatures === true
    && /\bCreature\b/i.test(ctx.castSpellView?.typeLine ?? ctx.castSpellView?.type_line ?? card?.type_line ?? '')
  if (kicked && !hasNativeKicker && !hasStickerKicker) {
    return { ok: false, error: 'This spell has no supported Kicker cost.' }
  }
  if (choices.entwine !== undefined && typeof choices.entwine !== 'boolean') {
    return { ok: false, error: 'Choose whether to pay the Entwine cost.' }
  }
  for (const [choice, keyword, cost, instructions] of [
    ['cleave', 'Cleave', definition.castOptions.cleave, definition.effects.cleave],
    ['fuse', 'Fuse', definition.castOptions.fuse, definition.effects.fuse],
  ]) {
    if (choices[choice] !== undefined && typeof choices[choice] !== 'boolean') {
      return { ok: false, error: `Choose whether to use ${keyword}.` }
    }
    if (choices[choice] === true
      && (!cardHasKeyword(keyword) || !cost || !Array.isArray(instructions))) {
      return { ok: false, error: `This spell has no supported ${keyword} definition.` }
    }
  }
  const entwined = choices.entwine === true
  const cleaved = choices.cleave === true
  const fused = choices.fuse === true
  const modes = Array.isArray(definition.modes) ? definition.modes : []
  const hasSpree = cardHasKeyword('Spree') && definition.spree === true
  const hasTiered = cardHasKeyword('Tiered') && definition.tiered === true
  const teamworkCardIds = choices.teamworkCardIds ?? []
  if (!Array.isArray(teamworkCardIds) || teamworkCardIds.length > 200
    || new Set(teamworkCardIds).size !== teamworkCardIds.length
    || teamworkCardIds.some((id) => typeof id !== 'string' || id.length === 0 || id.length > 64)) {
    return { ok: false, error: 'Choose a valid Teamwork creature selection.' }
  }
  let teamworkTappedCards = []
  if (teamworkCardIds.length > 0) {
    const teamworkAmount = getKeywordValue(card, 'Teamwork')
    if (!cardHasKeyword('Teamwork') || !Number.isSafeInteger(teamworkAmount) || teamworkAmount < 1) {
      return { ok: false, error: 'This spell has no supported Teamwork value.' }
    }
    const otherCostCardIds = [
      ...(Array.isArray(choices.convokeCardIds) ? choices.convokeCardIds : []),
      ...(Array.isArray(choices.improviseCardIds) ? choices.improviseCardIds : []),
      ...(Array.isArray(choices.conspireCardIds) ? choices.conspireCardIds : []),
      choices.emergeSacrificeCardId,
      choices.bargainSacrificeCardId,
      choices.offeringSacrificeCardId,
      choices.casualtySacrificeCardId,
    ].filter((id) => typeof id === 'string')
    if (teamworkCardIds.some((id) => otherCostCardIds.includes(id))) {
      return { ok: false, error: 'A creature can only pay one additional casting cost.' }
    }
    teamworkTappedCards = teamworkCardIds.map((id) => findBattlefieldCard(seats, id))
    if (teamworkTappedCards.some((found) => !found || found.seat.id !== actorSeatId
      || found.card.isFlipped === true || (found.card.rotation ?? 0) !== 0)) {
      return { ok: false, error: 'Teamwork can only tap your untapped creatures.' }
    }
    const teamworkPower = teamworkTappedCards.reduce((total, found) => {
      const characteristics = deriveCardCharacteristics(
        found.card,
        turnState.continuousEffects ?? [],
        seats,
        turnState,
      )
      return total + (isCreature(found.card, characteristics)
        && Number.isSafeInteger(characteristics.power)
        ? characteristics.power
        : 0)
    }, 0)
    if (teamworkTappedCards.some((found) => !isCreature(
      found.card,
      deriveCardCharacteristics(found.card, turnState.continuousEffects ?? [], seats, turnState),
    )) || teamworkPower < teamworkAmount) {
      return { ok: false, error: `Teamwork requires creatures with total power of at least ${teamworkAmount}.` }
    }
  }
  Object.assign(ctx, { cleaved, costParts, disguised, entwined, fused, hasSpree, hasTiered, kicked, modes,
    morphed, paidCostObjectCount, teamworkCardIds, teamworkTappedCards })
}


export function parseAlternativeAndAdditionalCostChoices(ctx) {
  const { abandonedSarcophagusPermission, activeFreeCastStatic, actorSeatId, awakened, bestowing,
    borderpostAlternate, canUseAltCostZone, card, cardGraveyardCastPermission, cardHasKeyword, cardId,
    castForZoneOrKeywordCost, castSpellView, castZone, castingSeat, castingStatics, casualtySacrificeCardId,
    choices, chosenAlternativeCost, chosenModeIndexes, cleaved, conditionalHybridSpec, conspireCardIds,
    controllerPermanents, costSetX, countedTarget, countedTargetList, definition, disguised, effectCastOffer,
    effectiveCasualty, effectiveFreerunningCost, effectiveProwlCost, effectiveSneakCost, effectiveWarpCost,
    entwined, fistOfSunsAlternativeCost, freeLandPermissionCast, freerunning, fused, grantedBeamMeUp,
    grantedGraveyardSneak, grantedHarmonizeCost, grantedJumpStartPermission, grantedMayhem,
    grantedRetracePermission, graveyardBlitzPermission, hasEffectiveKeyword, hasGrantedReplicate,
    hasModeCountEqualsX, hasSpree, hasTiered, impendingPaid, indomitableGraveyardCastPermission,
    isCastFromExile, isPawprintSpell, landImpulsePermission, modalBackFace, modeCount, modes,
    moreThanMeetsTheEye, morphed, mutating, nextSpellConvokePermission, nextSpellImprovisePermission,
    overloaded, paidOptionalCosts, prowled, seat, seats, selfCastZonePermission, sneaked, sourceZone,
    spellColors, spliceCards, staticGraveyardCast, targetCardId, targets, topOfLibraryCastGrant, turnState,
    undeadSprinterGraveyardPermission, usesConditionalHybridAlt, vengeanceSpellFace, warped, webSlinging,
    wishingWellFreeCast } = ctx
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
  // RV45: Entwine and Escalate are additional costs, paid from any zone (702.42a, 702.120a); fusing needs the hand (702.102a).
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
  // P6.3F (#43 Spoils of War): "X is the number of artifact and/or creature cards in an opponent's graveyard as you cast this spell."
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
  // P6.3F (#73 Winter's Chill): "X can't be greater than the number of snow lands you control."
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
  // A8A: "X can't be 0" / "X can't be greater than the number of players in the game".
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
  // A12: "Kicker {X}" / "Kicker {X}{2}" (`kickerX`): X is announced only when the kicker (an optional cost named kicker...) is paid;
  // it adds {X} to the cost, is the X the spell's enter triggers read, and isn't part of its mana value (202.3).
  const kickerXValue = definition.cost.x !== true && definition.traits.kickerX
    && paidOptionalCosts.some((cost) => /^kicker/i.test(cost.id)) ? choices.xValue ?? 0 : null
  if (kickerXValue !== null && Number.isSafeInteger(definition.traits.kickerX?.xMin) && kickerXValue < definition.traits.kickerX.xMin) {
    return { ok: false, error: 'The chosen value of X is below the allowed minimum.' }
  }
  // P6.2F: "Foretell {X}{X}{W}" (`foretellX`): X is announced when cast via foretell; adds X * multiplier generic mana.
  const foretellXValue = sourceZone === 'foretell' && definition.castOptions?.foretellX === true
    ? (effectCastOffer?.free === true ? 0 : choices.xValue ?? 0) : null
  // P6.3A: Madness {X}, Cleave {X}, Freerunning {X}.
  const altCostXValue = (sourceZone === 'madness' && definition.castOptions?.madnessX === true)
    || ((cleaved || chosenAlternativeCost?.id === 'cleave') && definition.castOptions?.cleaveX === true)
    || (freerunning && definition.castOptions?.freerunningX === true)
    || (bestowing && definition.castOptions?.bestowX === true)
    ? (effectCastOffer?.free === true ? 0 : choices.xValue ?? 0) : null
  // RV44S: the X of a suspend or miracle cost paid rather than the mana cost; Suspend X can't be 0 (702.62a), Miracle X can.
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
      // B24: "the first spell you cast each turn": none cast by this player yet this turn.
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
  const explorationBroodshipSacrificeLandCardId =
    choices.explorationBroodshipSacrificeLandCardId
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
  // ED3: Harmonize (702.180): "You may tap an untapped creature you control to
  // reduce that cost by {X}, where X is its power" (a cost tap, not a {T} ability,
  // so summoning sickness doesn't matter; only generic mana is reduced).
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
  // TRK (CR 702.196): Beam me up requires returning a creature you control to its owner's hand.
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
      ? deriveCardCharacteristics(
        bargainSacrifice.card,
        turnState.continuousEffects ?? [],
        seats,
        turnState,
      )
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
      ? deriveCardCharacteristics(
        additionalSacrifice.card,
        turnState.continuousEffects ?? [],
        seats,
        turnState,
      )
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
      ? deriveCardCharacteristics(
        offeringSacrifice.card,
        turnState.continuousEffects ?? [],
        seats,
        turnState,
      )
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
      ? deriveCardCharacteristics(
        casualtySacrifice.card,
        turnState.continuousEffects ?? [],
        seats,
        turnState,
      )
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
    explorationBroodshipLand = findBattlefieldCard(
      seats,
      explorationBroodshipSacrificeLandCardId,
    )
    if (!explorationBroodshipLand || explorationBroodshipLand.seat.id !== seat.id
      || !/\bLand\b/i.test(deriveCardCharacteristics(
        explorationBroodshipLand.card,
        turnState.continuousEffects ?? [],
        seats,
        turnState,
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
    const spellColors = new Set((card.colors ?? []).map((color) => color.toLocaleLowerCase('en')))
    for (const conspireCardId of conspireCardIds) {
      const found = findBattlefieldCard(seats, conspireCardId)
      const characteristics = found
        ? deriveCardCharacteristics(found.card, turnState.continuousEffects ?? [], seats, turnState)
        : null
      if (!found || found.seat.id !== seat.id
        || found.card.isFlipped === true
        || (found.card.rotation ?? 0) !== 0
        || !isCreature(found.card, characteristics)
        || !characteristics.colors.some((color) => spellColors.has(color.toLocaleLowerCase('en')))) {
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
      ? deriveCardCharacteristics(
        borderpostLand.card,
        turnState.continuousEffects ?? [],
        seats,
        turnState,
      )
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
  // RV47: a spell whose player paid another permission's additional cost isn't cast with Bolas's Citadel.
  const bolasCitadelFreeCast = sourceZone === 'libraryTop' && !topOfLibraryCastGrant?.additionalCostParts?.length
    && hasBolasCitadelLibraryPermission(seat, turnState)
  // P6.4B: Marshland Bloodcaster (optional pay life = MV for next spell) & Nashi (landImpulse pay life = MV) & Land Grant (reveal hand with 0 lands).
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
    // B14A: a graveyard cast permission granted "without paying its mana cost" (Sins of the Past).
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
