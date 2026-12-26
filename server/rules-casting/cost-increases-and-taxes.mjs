import { cardHasRule } from '../card-rules.mjs'
import { costPartsMana } from '../engine/costs.mjs'
import { getGrantedMadnessCost, isCostPaymentProhibited } from '../engine/domains/casting-and-spells.mjs'
import { anySeatControlsRuleStatic, controlsRuleStatic, getDashCostGenericReduction } from '../engine/domains/mana-rules.mjs'
import { getAcolyteOfBahamutReduction } from '../engine/domains/trigger-and-counter-statics.mjs'
import { foretoldReducedCost, preferredCost } from '../engine/exile-and-escape-helpers.mjs'
import { hybridCostCombinations, isHybridKeywordCost, payHybridKeywordCost, addXMana } from '../engine/mana-ability-helpers.mjs'
import { payableLife } from '../engine/spell-cast-helpers.mjs'
import { modalBackCost } from '../faces/transform.mjs'
import { hasLostAllAbilities } from '../rules-characteristics.mjs'
import { getManaPayment } from '../rules-mana.mjs'
import { parseAlternativeAndAdditionalCostChoices } from './alternative-and-additional-costs.mjs'
import { applySpellCostReductions } from './cost-reductions.mjs'

export function calculateSpellCostModifiers(ctx) {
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
  const parsed = parseAlternativeAndAdditionalCostChoices(ctx)
  if (!parsed.ok) return parsed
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
  } = parsed.state
  // PO1: overload is an alternative cost (118.9a).
  if (overloaded && (castWithoutPayingManaCost || sourceZone === 'landImpulse' && freeLandPermissionCast)) {
    return { ok: false, error: 'Overload cannot be combined with casting the spell without paying its mana cost.' }
  }
  const usesZoneAlternativeCost = Boolean(selfCastZonePermission?.alternativeCost)
    || Boolean(effectCastOffer?.free || effectCastOffer?.manaCost)
    || Boolean(wishingWellFreeCast)
    || (sourceZone === 'landImpulse' && Boolean(freeLandPermissionCast))
    || (sourceZone === 'graveyardPermission' && Boolean(cardGraveyardCastPermission) && card.graveyardCastPermission?.free === true)
    || (sourceZone === 'graveyard' && !vengeanceSpellFace && !selfCastZonePermission
      && !indomitableGraveyardCastPermission && !abandonedSarcophagusPermission && !undeadSprinterGraveyardPermission)
    || ['foretell', 'escape', 'madness', 'harmonize', 'beamMeUp', 'disturb', 'aftermath', 'mayhem', 'airbend', 'cascade', 'discover'].includes(sourceZone)
  if (fistOfSunsAlternativeCost && (castWithoutPayingManaCost
    || usesZoneAlternativeCost
    || awakened || warped || cleaved || overloaded || morphed || disguised
    || prototyped || impendingPaid || evoked || blitzed || dashed || spectacled
    || surged || emerged || freerunning || prowled || sneaked || webSlinging
    || borderpostAlternate || bestowing || mutating || offered
    || moreThanMeetsTheEye)) {
    return { ok: false, error: 'Fist of Suns cannot be combined with another alternate cost.' }
  }
  const bolasCitadelLifePayment = (bolasCitadelFreeCast || Boolean(nextSpellLifeEff) || nashiLifeCast) ? (card.cmc ?? 0) : 0
  if ((bolasCitadelFreeCast || Boolean(nextSpellLifeEff) || nashiLifeCast)
    && (!Number.isSafeInteger(bolasCitadelLifePayment) || bolasCitadelLifePayment < 0
      || payableLife(seats, turnState, seat) < bolasCitadelLifePayment
      || (bolasCitadelLifePayment > 0 && isCostPaymentProhibited(seats, turnState, 'payLife')))) {
    return { ok: false, error: 'You do not have enough life to cast this spell by paying life.' }
  }
  // P6.3F: Kentaro (#33) Samurai generic MV alt cost & Dream Halls (#68) discard-shared-color alt cost & Chorus (#36) additional X mana.
  const kentaroAltCost = choices.kentaroAltCost === true
    && /\bSamurai\b/i.test(card.type_line ?? '')
    && controlsRuleStatic(seats, turnState, actorSeatId, 'samuraiGenericManaValueAltCost', cardHasRule)
  if (choices.kentaroAltCost === true && !kentaroAltCost) {
    return { ok: false, error: 'Kentaro\'s alternative cost is only available for Samurai spells you cast while you control Kentaro.' }
  }
  let dreamHallsDiscardCard = null
  if (typeof choices.dreamHallsDiscardCardId === 'string') {
    if (!anySeatControlsRuleStatic(seats, turnState, 'dreamHallsAltCost', cardHasRule)) {
      return { ok: false, error: 'Dream Halls is not on the battlefield.' }
    }
    const discardCandidate = (seat.handCards ?? []).find((c) => c.id === choices.dreamHallsDiscardCardId && c.id !== card.id)
    const spellColors = card.colors ?? []
    const discardColors = discardCandidate?.colors ?? []
    if (!discardCandidate || !spellColors.some((col) => discardColors.includes(col))) {
      return { ok: false, error: 'Dream Halls requires discarding a card from your hand that shares a color with this spell.' }
    }
    dreamHallsDiscardCard = discardCandidate
  }
  const chorusExtraMana = Number.isSafeInteger(choices.chorusExtraMana) && choices.chorusExtraMana > 0
    ? choices.chorusExtraMana : 0
  if (chorusExtraMana > 0 && (!/\bCreature\b/i.test(card.type_line ?? '')
    || !controlsRuleStatic(seats, turnState, actorSeatId, 'creatureSpellsAdditionalXManaForCounters', cardHasRule))) {
    return { ok: false, error: 'Additional mana for +1/+1 counters is only available for creature spells with Chorus of the Conclave.' }
  }
  const treasureOnlyAlt = choices.treasureOnlyAlternative === true && Boolean(definition?.traits?.treasureOnlyAlternativeMana)
  const alternateCost = castWithoutPayingManaCost
    ? { generic: 0 }
    : usesConditionalHybridAlt
    ? (() => {
      const sym = conditionalHybridSpec.hybrid[0]
      const chosen = Array.isArray(choices.hybridManaPayments) ? choices.hybridManaPayments[0] : sym?.[0]
      return sym?.includes(chosen) ? { [chosen]: 1 } : null
    })()
    : dreamHallsDiscardCard
    ? { generic: 0 }
    : kentaroAltCost
    ? { generic: Math.max(0, Number.isSafeInteger(card.cmc) ? card.cmc : 0) }
    : treasureOnlyAlt
    ? definition.traits.treasureOnlyAlternativeMana
    // A8A: a static alternative mana cost for matching spells ("you may pay {1} rather than pay the mana cost for Rune spells").
    : activeFreeCastStatic?.manaCost
    ? activeFreeCastStatic.manaCost
    : fistOfSunsAlternativeCost
    ? { white: 1, blue: 1, black: 1, red: 1, green: 1 }
    : sourceZone === 'airbend'
    ? { generic: 2 }
    : effectCastOffer?.manaCost
    ? { ...effectCastOffer.manaCost, ...(offerCostX ? { generic: (effectCastOffer.manaCost.generic ?? 0) + offerCostX * (effectCastOffer.xMultiplier ?? 1) } : {}) }
    : impendingPaid
    ? definition.castOptions.impending
    : webSlinging
      ? definition.castOptions.webSlinging
    : sourceZone === 'landImpulse' && freeLandPermissionCast
      ? { generic: 0 }
    : awakened
      ? definition.castOptions.awaken
    : bestowing
      ? definition.castOptions.bestow
    : mutating
      ? definition.castOptions?.mutate ?? card.keywordCosts.Mutate
    : sourceZone === 'harmonize'
      ? (definition.castOptions.harmonize ?? grantedHarmonizeCost)
    : sourceZone === 'beamMeUp'
      ? (definition.castOptions.beamMeUp ?? grantedBeamMeUp?.manaCost)
    : sourceZone === 'disturb'
      ? definition.castOptions.disturb
    : moreThanMeetsTheEye
      ? definition.castOptions.moreThanMeetsTheEye
    : modalBackFace
      ? modalBackCost(card)
    : warped
      ? effectiveWarpCost
    : sourceZone === 'foretell'
    // RV44: a card with its own foretell that an effect foretold has both costs.
    ? (Number.isSafeInteger(card.foretoldCostReduction)
      ? preferredCost([...(definition.cost.noMana === true ? [] : [{ manaCost: foretoldReducedCost(definition, card.foretoldCostReduction) }]),
        ...(definition.castOptions.foretell ? [{ manaCost: definition.castOptions.foretell }] : [])],
      (cost) => Boolean(getManaPayment(seat, cost, undefined, false, false, seats)))?.manaCost
      : definition.castOptions.foretell)
    : cleaved
      ? definition.castOptions.cleave
    : overloaded
    ? definition.castOptions.overload
    // CW6: a face-down spell (Morph, Disguise) costs {3} to cast (702.37c,
    // 702.168a); its morph or disguise cost is what turns it face up.
    : morphed || disguised
    ? { generic: 3 }
    : prototyped
    ? definition.castOptions.prototype
    : evoked
    ? effectiveEvokeCost
    : blitzed
      ? effectiveBlitzCost
    : dashed
      ? definition.castOptions.dash
      : spectacled
        ? definition.castOptions.spectacle
        : surged
          ? definition.castOptions.surge
    : emerged
      ? effectiveEmergeCost
      : sourceZone === 'aftermath'
        ? (vengeanceSpellFace ? (definition.cost.mana ?? { generic: 0 }) : definition.castOptions.aftermath)
      : sourceZone === 'graveyard'
        ? (vengeanceSpellFace
          ? (definition.cost.mana ?? { generic: 0 })
          : grantedGraveyardSneak
          ? effectiveSneakCost
          : selfCastZonePermission
          ? (selfCastZonePermission.alternativeCost
            ? (selfCastZonePermission.alternativeCost.mana ?? { generic: 0 })
            : (definition.cost.mana ?? { generic: 0 }))
          : definition.castOptions.flashback
            ?? (indomitableGraveyardCastPermission || abandonedSarcophagusPermission || undeadSprinterGraveyardPermission
              ? definition.cost.mana ?? { generic: 0 } : null))
        : sourceZone === 'exile'
          ? (selfCastZonePermission
            ? (selfCastZonePermission.alternativeCost
              ? (selfCastZonePermission.alternativeCost.mana ?? { generic: 0 })
              : (definition.cost.mana ?? { generic: 0 }))
            : null)
        : sourceZone === 'escape'
          ? selectedEscapeCost
          : sourceZone === 'madness'
            ? (definition.castOptions.madness ?? getGrantedMadnessCost(seats, turnState, seat, card, definition)?.manaCost)
            : sourceZone === 'mayhem'
              ? definition.castOptions.mayhem ?? (grantedMayhem ? definition.cost.mana : null)
                : freerunning
                  ? effectiveFreerunningCost
                  : prowled
                    ? effectiveProwlCost
                    : sneaked
                      ? effectiveSneakCost
            : sourceZone === 'cascade'
              ? { generic: 0 }
                    : sourceZone === 'discover'
                      ? { generic: 0 }
                      : borderpostAlternate
                        ? definition.castOptions.borderpost
                      : definition.cost.mana ?? { generic: 0 }
  if (!alternateCost) {
    return { ok: false, error: sourceZone === 'graveyard'
      ? 'This card has no supported Flashback cost.'
      : sourceZone === 'escape'
        ? 'This card has no supported Escape cost.'
        : sourceZone === 'madness'
          ? 'This card has no supported Madness cost.'
          : 'This card has no supported alternate cost.' }
  }
  // At most one alternative cost (118.9a): the spell's own alternative not with
  // another one, but from any zone it may be cast from (RV45S).
  if (chosenAlternativeCost && (castForZoneOrKeywordCost || castWithoutPayingManaCost
    || definition.cost.mana !== undefined && alternateCost !== definition.cost.mana)) {
    return { ok: false, error: 'This spell is already cast with another alternative cost.' }
  }
  const manaCost = castWithoutPayingManaCost
    ? { generic: 0 }
    : chosenAlternativeCost ? { generic: 0, ...costPartsMana(chosenAlternativeCost.parts) }
    // PB1C: an alternative cost with hybrid symbols is paid as its first payable combination.
    : isHybridKeywordCost(alternateCost)
      ? { ...(payHybridKeywordCost(alternateCost, (fixed) => getManaPayment(seat, fixed, undefined, false, false, seats))?.cost
        ?? hybridCostCombinations(alternateCost)[0]) }
      : { ...alternateCost }
  const usingPrintedManaCost = alternateCost === definition.cost.mana && !chosenAlternativeCost
  const hybridManaPayments = choices.hybridManaPayments ?? []
  if (!Array.isArray(hybridManaPayments) || hybridManaPayments.length > 20
    || hybridManaPayments.some((choice) => typeof choice !== 'string')) {
    return { ok: false, error: 'The hybrid mana payment selection is invalid.' }
  }
  let hybridPhyrexianLifeSymbolsPaid = 0
  if (usingPrintedManaCost) {
    const hybridManaSymbols = definition.cost.hybridMana ?? []
    if (hybridManaPayments.length !== hybridManaSymbols.length) {
      return { ok: false, error: 'Choose a payment for every hybrid mana symbol.' }
    }
    for (let index = 0; index < hybridManaSymbols.length; index += 1) {
      const symbol = hybridManaSymbols[index]
      const choice = hybridManaPayments[index]
      const validOptions = Array.isArray(symbol?.options)
        && symbol.options.length > 0
        && symbol.options.every((color) =>
          ['white', 'blue', 'black', 'red', 'green', 'colorless'].includes(color))
      const paysGeneric = choice === 'generic'
        && Number.isSafeInteger(symbol?.genericAmount) && symbol.genericAmount > 0
      const paysLife = choice === 'life' && symbol?.phyrexian === true
      if (!validOptions || (!paysGeneric && !paysLife && !symbol.options.includes(choice))) {
        return { ok: false, error: 'Choose a valid payment for each hybrid mana symbol.' }
      }
      if (paysGeneric) {
        manaCost.generic = (manaCost.generic ?? 0) + symbol.genericAmount
      } else if (paysLife) {
        hybridPhyrexianLifeSymbolsPaid += 1
      } else {
        manaCost[choice] = (manaCost[choice] ?? 0) + 1
      }
    }
  }
  // PO1: "This spell costs {cost} more to cast for each target beyond the first" (strive).
  if (definition.castOptions.strive && countedTarget && countedTargetList.length > 1) {
    for (const [color, amount] of Object.entries(definition.castOptions.strive)) {
      manaCost[color] = (manaCost[color] ?? 0) + amount * (countedTargetList.length - 1)
    }
  }
  for (const { cost } of spliceCards) {
    for (const [color, amount] of Object.entries(cost)) {
      manaCost[color] = (manaCost[color] ?? 0) + amount
    }
  }
  if (hasSpree) {
    for (const modeIndex of chosenModeIndexes) {
      for (const [color, amount] of Object.entries(modes[modeIndex].cost)) {
        manaCost[color] = (manaCost[color] ?? 0) + amount
      }
    }
  }
  if (hasTiered) {
    for (const [color, amount] of Object.entries(modes[chosenModeIndexes[0]].cost)) {
      manaCost[color] = (manaCost[color] ?? 0) + amount
    }
  }
  if (squadCount > 0 && definition.castOptions.squad) {
    for (const [color, amount] of Object.entries(definition.castOptions.squad)) {
      manaCost[color] = (manaCost[color] ?? 0) + amount * squadCount
    }
  }
  if (entwined) {
    for (const [color, amount] of Object.entries(definition.castOptions.entwine)) {
      manaCost[color] = (manaCost[color] ?? 0) + amount
    }
  }
  if (fused) {
    for (const [color, amount] of Object.entries(definition.castOptions.fuse)) {
      manaCost[color] = (manaCost[color] ?? 0) + amount
    }
  }
  if (escalateCount > 0 && definition.castOptions.escalate) {
    for (const [color, amount] of Object.entries(definition.castOptions.escalate)) {
      manaCost[color] = (manaCost[color] ?? 0) + amount * escalateCount
    }
  }
  // RV36: a flashback cost that pays X another way ("Flashback—{3}{U}{R}, Exile X cards from your graveyard") adds no {X} of mana (118.8, 107.3).
  const flashbackPaysX = sourceZone === 'graveyard' && definition.castOptions?.flashback !== undefined
    && (definition.castOptions.flashbackParts ?? []).some((part) => Object.values(part ?? {}).some((value) => value?.count === 'X'))
  if (flashbackPaysX) {
    const minFlashbackX = Math.max(0, ...(definition.castOptions.flashbackParts ?? [])
      .map((part) => Number.isSafeInteger(part?.removeCounters?.minX) ? part.removeCounters.minX : 0))
    if (minFlashbackX > 0 && (!Number.isSafeInteger(spellXValue) || spellXValue < minFlashbackX)) {
      return { ok: false, error: `X must be at least ${minFlashbackX} when casting this spell for its flashback cost.` }
    }
  }
  if (dashed) {
    const dashReduction = getDashCostGenericReduction(seats, turnState, actorSeatId, cardHasRule)
    if (dashReduction > 0) manaCost.generic = Math.max(0, (manaCost.generic ?? 0) - dashReduction)
  }
  const acolyteReduction = getAcolyteOfBahamutReduction(seats, turnState, actorSeatId, card, { cardHasRule, hasLostAllAbilities })
  if (acolyteReduction > 0) {
    manaCost.generic = Math.max(0, (manaCost.generic ?? 0) - acolyteReduction)
  }
  if (chorusExtraMana > 0) {
    manaCost.generic = (manaCost.generic ?? 0) + chorusExtraMana
  }
  if (Number.isSafeInteger(spellXValue) && !flashbackPaysX && costSetX === null && offerCostX === null
    && definition.traits?.xSpendOnlyBlackOrRed !== true) {
    // B4 / P6.3A: "Spend only black mana on X"; overload/surge X multipliers.
    const xMult = overloaded && Number.isSafeInteger(definition.castOptions?.overloadXMultiplier)
      ? definition.castOptions.overloadXMultiplier
      : surged && Number.isSafeInteger(definition.castOptions?.surgeXMultiplier)
        ? definition.castOptions.surgeXMultiplier
        : (definition.cost.xMultiplier ?? 1)
    addXMana(manaCost, spellXValue * xMult, definition.cost.xColor)
  }
  if (Number.isSafeInteger(kickerXValue)) addXMana(manaCost, kickerXValue)
  if (Number.isSafeInteger(foretellXValue)) addXMana(manaCost, foretellXValue * (definition.castOptions?.foretellXMultiplier ?? 1))
  if (Number.isSafeInteger(altCostXValue) && !(Number.isSafeInteger(spellXValue) && !flashbackPaysX && costSetX === null && offerCostX === null && definition.traits?.xSpendOnlyBlackOrRed !== true)) {
    addXMana(manaCost, altCostXValue)
  }
  // CR 903.8: commander tax (+{2} for each previous time this commander was cast from the command zone).
  let commanderTaxLifeCost = 0
  if (sourceZone === 'commander' && !effectCastOffer || effectCastOffer?.zone === 'command') {
    const priorCommanderCasts = Number.isSafeInteger(seat.commanderCastCounts?.[card.id])
      ? Math.max(0, seat.commanderCastCounts[card.id])
      : 0
    if (priorCommanderCasts > 0) {
      if (definition.permanent?.commanderTaxPaidWithLife === true) {
        commanderTaxLifeCost = priorCommanderCasts * 2
      } else {
        manaCost.generic = (manaCost.generic ?? 0) + priorCommanderCasts * 2
      }
    }
  }
  // B1: additional mana cost on an effect cast offer (Ogre Battlecaster: "+{R}{R}").
  if (effectCastOffer?.additionalManaCost && typeof effectCastOffer.additionalManaCost === 'object') {
    for (const [color, amount] of Object.entries(effectCastOffer.additionalManaCost)) {
      if (Number.isSafeInteger(amount) && amount > 0) manaCost[color] = (manaCost[color] ?? 0) + amount
    }
  }
  // B14: additional generic cost (Lightstall Inquisitor) and undaunted (Durnan) on landImpulsePermission.
  if (sourceZone === 'landImpulse' && Number.isSafeInteger(landImpulsePermission?.additionalGenericCost)
    && landImpulsePermission.additionalGenericCost > 0) {
    manaCost.generic = (manaCost.generic ?? 0) + landImpulsePermission.additionalGenericCost
  }
  const reduced = applySpellCostReductions({
    seats,
    turnState,
    actorSeatId,
    card,
    sourceZone,
    landImpulsePermission,
    cardGraveyardCastPermission,
    targets,
    targetCardId,
    emerged,
    emergeSacrifice,
    emergeSacrificedToughness,
    harmonizeTapped,
    offeringSacrifice,
    manaCost,
  })
  if (!reduced.ok) return reduced
  Object.assign(ctx, { additionalSacrifice, additionalSacrificeCardId, altCostXValue, assistPayments,
    bargainSacrifice, bargainSacrificeCardId, beamMeUpReturnCardId, beamMeUpReturned, blitzed,
    bolasCitadelLifePayment, borderpostLand, boughtBack, casualtySacrifice, casualtyXPower, chorusExtraMana,
    commanderTaxLifeCost, conspireCreatures, convokeCardIds, darksteelMonolithSource, dashed, delveCardIds,
    discardCardId, dreamHallsDiscardCard, effectiveOffspringCost, effectiveReplicateCost, emergeSacrifice,
    emergeSacrificeCardId, emergeSacrificedToughness, emerged, escapeCardIds, evoked,
    explorationBroodshipLand, explorationBroodshipSacrificeLandCardId, foretellXValue, harmonizeTapped,
    hybridPhyrexianLifeSymbolsPaid, improviseCardIds, kickerXValue, manaCost, multikickerCount,
    nextSpellLifeEff, offeringSacrifice, offeringSacrificeCardId, offspringPaid, prototyped, ravenousXValue,
    replicateCount, revealHandFreeCast, spectacled, spellXValue, squadCount, staticGrantedSpellKeywords,
    surged, treasureOnlyAlt, usingPrintedManaCost })
}
