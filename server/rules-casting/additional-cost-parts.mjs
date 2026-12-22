import { cardHasRule, getCardTriggers } from '../card-rules.mjs'
import { anyNumberCostObjectCount, costPartsForX, validateCostPayment } from '../engine/costs.mjs'
import { countManaSymbolsOfColor, getDroughtSwampSacrificeCount } from '../engine/domains/cost-and-static-modifiers.mjs'
import {
  deriveCardCharacteristics,
  findBattlefieldCard,
  getKeywordValue,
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
