import {
  cardHasRule,
  doesBattlefieldProhibitLifePaymentForCosts,
  getCardRuleDefinition,
} from '../card-rules.mjs'
import { getPayLifeForColorMap } from '../engine/activation-cost-helpers.mjs'
import { activeRuleList, ruleOfActive } from '../engine/card-definition.mjs'
import { costPartsMana } from '../engine/costs.mjs'
import { getSelfStackTargetTax, isCostPaymentProhibited } from '../engine/domains/casting-and-spells.mjs'
import { getCallapheOpponentTargetingTax } from '../engine/domains/combat-and-damage-shields.mjs'
import { withBiotransferenceTypeLine } from '../engine/domains/cost-and-static-modifiers.mjs'
import { addRepeatableManaCosts, validateRepeatableCostCounts } from '../engine/domains/mana-rules.mjs'
import { withAddedPermanentSpellTypes } from '../engine/domains/multiface-and-rooms.mjs'
import { getOpponentTargetedFlyingTax } from '../engine/domains/zone-and-target-rules.mjs'
import { matchesObject } from '../engine/filters.mjs'
import { payableLife } from '../engine/spell-cast-helpers.mjs'
import { chosenTargetCount, perTargetLifeCost, perTargetSpellCostChange } from '../engine/regeneration-and-cost-rules.mjs'
import { spellCostChanges } from '../rules-state/player-effects.mjs'
import {
  deriveCardCharacteristics,
  evaluateSourceQuantity,
  hasLostAllAbilities,
} from '../rules-characteristics.mjs'
import { manaValueOf } from '../faces/spell-faces.mjs'
import { applyCalculatedSpellCostReductions } from './cost-reductions.mjs'
import { declaredTargetCardIds, spellTargetsMatch } from './shared.mjs'
import { planSpellManaPayment } from './spell-mana-payment.mjs'

export function calculateAndPlanSpellPayment(ctx) {
  const { activeFreeCastStatic, actorSeatId, awakenTarget, boughtBack, card, cardId, castFace,
    castManaCostText, castingStatics, choices, commanderTaxLifeCost, costChoices, costParts,
    countedTargetIds, countedTargetList, definition, delveCardIds, disguised, effectCastOffer,
    effectiveOffspringCost, effectiveReplicateCost, escapeCardIds, fromExileZone, fromGraveyardZone,
    hybridPhyrexianLifeSymbolsPaid, kicked, landImpulsePermission, manaCost, manaValueAsCast,
    modeTargetList, morphed, multikickerCount, offspringPaid, pairedTargetList, paysFlashCost,
    replicateCount, seat, seats, selfCastZonePermission, sourceZone, spellCharacteristics, staticExilePlay,
    targetCardId, targetGroupList, targetSeatId, targets, turnState, usingPrintedManaCost, warped } = ctx

  if (kicked) {
    const kickerCost = definition.castOptions.kicker ?? { generic: 1 }
    for (const [color, amount] of Object.entries(kickerCost)) {
      manaCost[color] = (manaCost[color] ?? 0) + amount
    }
  }
  if (paysFlashCost) {
    for (const [color, amount] of Object.entries(definition.traits.flashCost)) {
      manaCost[color] = (manaCost[color] ?? 0) + amount
    }
  }
  for (const [color, amount] of Object.entries(costPartsMana(costParts, costChoices.payments ?? []))) {
    manaCost[color] = (manaCost[color] ?? 0) + amount
  }
  const repeatableCheck = validateRepeatableCostCounts(definition.traits?.additionalRepeatableCosts, choices.repeatableCostCounts)
  if (!repeatableCheck.ok) return repeatableCheck
  if (repeatableCheck.totalTimes > 0) {
    const withRepeatable = addRepeatableManaCosts(manaCost, definition.traits.additionalRepeatableCosts, repeatableCheck.normalized)
    for (const [k, v] of Object.entries(withRepeatable)) manaCost[k] = v
  }
  for (const [keyword, count] of [['Replicate', replicateCount], ['Multikicker', multikickerCount]]) {
    const cost = keyword === 'Replicate' ? effectiveReplicateCost : card.keywordCosts?.[keyword]
    if (count > 0 && (!cost || !Object.values(cost).every((amount) =>
      Number.isSafeInteger(amount) && amount >= 0 && amount <= 999))) {
      return { ok: false, error: `${card.name} needs a supported ${keyword} cost.` }
    }
    if (count > 0) {
      for (const [color, amount] of Object.entries(cost)) {
        manaCost[color] = (manaCost[color] ?? 0) + amount * count
      }
    }
  }
  if (offspringPaid) {
    for (const [color, amount] of Object.entries(effectiveOffspringCost)) {
      manaCost[color] = (manaCost[color] ?? 0) + amount
    }
  }
  if (boughtBack) {
    for (const [color, amount] of Object.entries(definition.castOptions.buyback)) {
      manaCost[color] = (manaCost[color] ?? 0) + amount
    }
  }

  const rawSpellTypeLine = spellCharacteristics.typeLine ?? ''
  const spellTypeLineBase = castingStatics.permanentSpellsAddTypes?.length > 0 && definition.face.adventure !== true
    ? (withAddedPermanentSpellTypes({ type_line: rawSpellTypeLine }, castingStatics.permanentSpellsAddTypes).type_line ?? rawSpellTypeLine)
    : rawSpellTypeLine
  const spellTypeLine = definition.face.adventure !== true
    ? withBiotransferenceTypeLine(spellTypeLineBase, actorSeatId, seats, turnState, cardHasRule, hasLostAllAbilities)
    : spellTypeLineBase
  if (spellTypeLine !== rawSpellTypeLine) spellCharacteristics.typeLine = spellTypeLine

  const combinedCostIncreases = [...(definition.cost.increases ?? []), ...(selfCastZonePermission?.additionalCostIncreases ?? [])]
  const effectSpellMatches = (filter) => matchesObject({ seats, turnState, bindings: {}, subject: null,
    stackObject: { controllerSeatId: actorSeatId },
    characteristicsOverride: { cardId: card.id, characteristics: spellCharacteristics } },
  (morphed || disguised) ? { ...card, faceDown: true } : manaValueAsCast, seat, filter)

  // CR 601.2f Step 1: Cost increases (battlefield/planar statics, target taxes, stack taxes, resolved-effect taxes).
  const spellTypeHead = spellTypeLine.split(/\s+[—-]\s+/, 1)[0]
  const flashbackCast = sourceZone === 'graveyard' && definition.castOptions.flashback !== undefined
  const activePlaneCostSources = turnState?.planechaseEnabled === true && Array.isArray(turnState.activePlanes)
    ? turnState.activePlanes
      .filter((plane) => plane && typeof plane.id === 'string')
      .map((plane) => ({
        id: Number.isSafeInteger(turnState.planarControllerSeatId)
          ? turnState.planarControllerSeatId
          : (turnState.activeSeatId ?? seats[0]?.id ?? 0),
        card: plane,
      }))
    : []
  const costIncreases = [
    ...seats.flatMap((owner) => (owner.battlefieldCards ?? []).map((permanent) => ({ id: owner.id, card: permanent }))),
    ...activePlaneCostSources,
  ].flatMap(({ id: ownerId, card: permanent }) =>
    activeRuleList(seats, turnState, permanent, 'spellCostIncreases').map((increase) => ({
      ...increase, sourcePermanent: permanent, controllerSeatId: ownerId,
    })))
  let taxLifePayment = 0
  const a16TargetCount = chosenTargetCount([countedTargetList, targetGroupList?.flatMap((group) => group.targets), modeTargetList, pairedTargetList,
    [awakenTarget, { cardId: targetCardId }, { seatId: targetSeatId }, { stackObjectId: targets.stackObjectId }, { seatId: targets.targetSeatId },
      { cardId: targets.secondTargetCardId }, { seatId: targets.secondTargetSeatId }, { cardId: targets.thirdTargetCardId }, { seatId: targets.thirdTargetSeatId }]])
  taxLifePayment += perTargetLifeCost(combinedCostIncreases, a16TargetCount)
  for (const increase of costIncreases) {
    const appliesToController = increase.scope === 'all'
      || increase.scope === 'opponents' && increase.controllerSeatId !== actorSeatId
      || increase.scope === 'you' && increase.controllerSeatId === actorSeatId
      || increase.scope === 'notActivePlayerTurn' && turnState.activeSeatId !== actorSeatId
      || increase.scope === 'caster'
      || increase.scope === 'enchantedPlayer' && increase.sourcePermanent.attachedToSeatId === actorSeatId
    const matchesSpellType = increase.spellType === 'any'
      || increase.spellType === 'flashback' && flashbackCast
      || increase.spellType === 'creature' && /\bCreature\b/i.test(spellTypeHead)
      || increase.spellType === 'noncreature' && !/\bCreature\b/i.test(spellTypeHead)
      || increase.spellType === 'sorcery' && /\bSorcery\b/i.test(spellTypeHead)
      || increase.spellType === 'named' && increase.chosenCardName === true
        && increase.sourcePermanent.chosenCardName?.toLocaleLowerCase('en') === card.name.toLocaleLowerCase('en')
    if (!appliesToController || !matchesSpellType) continue
    if (increase.castFrom === 'graveyardOrExile' && !fromGraveyardZone && !fromExileZone) continue
    if (increase.duringYourTurn === true && turnState.activeSeatId !== increase.controllerSeatId) continue
    if (increase.color !== undefined && !spellCharacteristics.colors.includes(({ white: 'W', blue: 'U', black: 'B', red: 'R', green: 'G' })[increase.color])) continue
    if (increase.spellFilter !== undefined && !matchesObject({ seats, turnState, bindings: {}, subject: null,
      stackObject: { controllerSeatId: actorSeatId, sourceCardId: increase.sourcePermanent?.id },
      characteristicsOverride: { cardId: card.id, characteristics: spellCharacteristics } }, card, seat, increase.spellFilter)) continue
    if (increase.addColor !== undefined) {
      manaCost[increase.addColor] = (manaCost[increase.addColor] ?? 0) + 1
      continue
    }
    if (increase.targetsSource === true && !declaredTargetCardIds(targets).has(increase.sourcePermanent.id)) continue
    if (!spellTargetsMatch(increase, increase.controllerSeatId, targets, seats, turnState)) continue
    if (increase.sourceChose !== undefined && increase.sourcePermanent.chosenOption !== increase.sourceChose) continue
    if (increase.chosenCardType === true) {
      const chosenType = increase.sourcePermanent?.chosenOption ?? increase.sourcePermanent?.chosenCardType
      if (!chosenType || !new RegExp(`\\b${chosenType}\\b`, 'i').test(spellCharacteristics.typeLine ?? card.type_line ?? '')) continue
    }
    if (Number.isSafeInteger(increase.life) && increase.life > 0) {
      taxLifePayment += increase.life
      continue
    }
    const amount = Number.isSafeInteger(increase.genericPerOtherSpellThisTurn)
      ? increase.genericPerOtherSpellThisTurn * (turnState.spellCastCountsBySeatThisTurn?.[actorSeatId] ?? 0)
      : increase.genericCount !== undefined
        ? evaluateSourceQuantity(increase.genericCount, seats, turnState, actorSeatId, increase.sourcePermanent?.id)
        : increase.generic ?? 0
    manaCost.generic = Math.min(999, (manaCost.generic ?? 0) + amount)
  }
  const targetStackObjectIds = [
    ...(typeof targets.stackObjectId === 'string' ? [targets.stackObjectId] : []),
    ...(Array.isArray(targetGroupList) ? targetGroupList.flatMap((g) => g.targets.map((t) => t.stackObjectId).filter(Boolean)) : []),
  ]
  const selfStackTax = getSelfStackTargetTax(seats, turnState, targetStackObjectIds)
  if (selfStackTax > 0) manaCost.generic = Math.min(999, (manaCost.generic ?? 0) + selfStackTax)
  const madnessLifePayment = sourceZone === 'madness' && Number.isSafeInteger(definition.castOptions?.madnessLifePayment)
    ? definition.castOptions.madnessLifePayment : 0
  if (madnessLifePayment > 0) taxLifePayment += madnessLifePayment
  const warpLifeCost = definition.traits?.warpLifeCost ?? definition.permanent?.warpLifeCost
  const warpLifePayment = warped && Number.isSafeInteger(warpLifeCost) ? warpLifeCost : 0
  if (warpLifePayment > 0) taxLifePayment += warpLifePayment
  if (commanderTaxLifeCost > 0) taxLifePayment += commanderTaxLifeCost
  if (definition.traits?.perExtraTargetManaCost && a16TargetCount > 1) {
    manaCost.generic = Math.min(999, (manaCost.generic ?? 0) + (a16TargetCount - 1) * (definition.traits.perExtraTargetManaCost.generic ?? 1))
  }
  manaCost.generic = perTargetSpellCostChange(seats, turnState, actorSeatId, a16TargetCount, manaCost.generic ?? 0, getCardRuleDefinition)
  const allTargetedCardIds = [...new Set([
    ...(typeof targetCardId === 'string' ? [targetCardId] : []),
    ...(typeof targets.secondTargetCardId === 'string' ? [targets.secondTargetCardId] : []),
    ...(typeof targets.thirdTargetCardId === 'string' ? [targets.thirdTargetCardId] : []),
    ...countedTargetIds,
    ...(targetGroupList ?? []).flatMap((g) => g.targets.map((t) => t.cardId).filter((id) => typeof id === 'string')),
    ...(choices.modeTargets && typeof choices.modeTargets === 'object'
      ? Object.values(choices.modeTargets).flatMap((mt) => [
        ...(typeof mt?.targetCardId === 'string' ? [mt.targetCardId] : []),
        ...(typeof mt?.cardId === 'string' ? [mt.cardId] : []),
        ...(Array.isArray(mt?.targetCardIds) ? mt.targetCardIds.filter((id) => typeof id === 'string') : []),
      ]) : []),
  ])]
  // Jubilant Skybonder (+{2} per opponent-controlled flying creature targeted) & Callaphe (+{1} per opponent-controlled creature/enchantment targeted).
  const skybonderTax = getOpponentTargetedFlyingTax(
    seats, turnState, actorSeatId, allTargetedCardIds, deriveCardCharacteristics, cardHasRule, hasLostAllAbilities,
  )
  if (skybonderTax > 0) manaCost.generic = Math.min(999, (manaCost.generic ?? 0) + skybonderTax)
  const callapheTax = getCallapheOpponentTargetingTax(
    seats, turnState, actorSeatId, allTargetedCardIds, cardHasRule, hasLostAllAbilities, deriveCardCharacteristics,
  )
  if (callapheTax > 0) manaCost.generic = Math.min(999, (manaCost.generic ?? 0) + callapheTax)
  const effectCostIncreases = spellCostChanges(turnState, 'spellCostIncrease', actorSeatId, effectSpellMatches)
  manaCost.generic = Math.min(999, (manaCost.generic ?? 0) + effectCostIncreases.amount)

  // CR 601.2f Step 2: Cost reductions (Affinity, own reductions, static reductions, Thaumaturge, Myth Unbound, Blaster Hulk, Aang).
  const reductionsResult = applyCalculatedSpellCostReductions(ctx, {
    allTargetedCardIds,
    combinedCostIncreases,
    effectSpellMatches,
    spellTypeLine,
  })
  if (!reductionsResult.ok) return reductionsResult
  const { artifactSpellCostReductions, effectCostReductions, lifeCostParts, solarArraySunburst } = reductionsResult

  const phyrexianSymbols = definition.cost.phyrexianMana ?? {}
  const payLifeForColorMap = getPayLifeForColorMap(seats, actorSeatId, ruleOfActive(seats, turnState, 'payLifeForColors'))
  const phyrexianLifePayments = choices.phyrexianLifePayments ?? {}
  if (!phyrexianLifePayments || typeof phyrexianLifePayments !== 'object'
    || Array.isArray(phyrexianLifePayments)
    || Object.keys(phyrexianLifePayments)
      .some((color) => !['white', 'blue', 'black', 'red', 'green'].includes(color))) {
    return { ok: false, error: 'The Phyrexian mana life-payment selection is invalid.' }
  }
  let phyrexianLifeSymbolsPaid = hybridPhyrexianLifeSymbolsPaid
  let phyrexianLifePayment = hybridPhyrexianLifeSymbolsPaid * 2
  for (const color of ['white', 'blue', 'black', 'red', 'green']) {
    const count = phyrexianLifePayments[color] ?? 0
    const lifePerColor = payLifeForColorMap[color]
    const available = lifePerColor !== undefined ? (manaCost[color] ?? 0) : (phyrexianSymbols[color] ?? 0)
    if (!Number.isSafeInteger(count) || count < 0 || count > available) {
      return { ok: false, error: 'Choose a valid number of Phyrexian mana symbols to pay with life.' }
    }
    if (count > 0 && !usingPrintedManaCost && lifePerColor === undefined) {
      return { ok: false, error: 'Phyrexian mana can only replace symbols in the printed mana cost.' }
    }
    if (count > (manaCost[color] ?? 0)) {
      return { ok: false, error: 'The selected Phyrexian symbols do not match this spell cost.' }
    }
    manaCost[color] = (manaCost[color] ?? 0) - count
    phyrexianLifeSymbolsPaid += count
    phyrexianLifePayment += count * (lifePerColor ?? 2)
  }
  if (phyrexianLifePayment > 0 && (doesBattlefieldProhibitLifePaymentForCosts(seats) || isCostPaymentProhibited(seats, turnState, 'payLife') || payableLife(seats, turnState, seat) === 0)) {
    return { ok: false, error: 'A battlefield restriction prevents paying life to cast this spell.' }
  }
  if (seat.lifeTotal < phyrexianLifePayment && phyrexianLifePayment > 0) {
    return { ok: false, error: 'You must have more life than the Phyrexian life payment.' }
  }
  const offeredManaValue = definition.face.adventure === true || castFace ? manaValueOf(castManaCostText) : card.cmc ?? 0
  const offerLifeCost = effectCastOffer?.manaValueCost === 'life' || sourceZone === 'landImpulse' && landImpulsePermission?.manaValueCost === 'life'
    && landImpulsePermission?.controllerSeatId === actorSeatId
    || activeFreeCastStatic?.payLifeEqualToManaValue === true
    || staticExilePlay?.payLifeEqualToManaValue === true ? offeredManaValue : effectCastOffer?.lifeCost
  const offerEnergyCost = effectCastOffer?.manaValueCost === 'energy' ? offeredManaValue : effectCastOffer?.energyCost
  if (Number.isSafeInteger(offerLifeCost) && offerLifeCost > 0) taxLifePayment += offerLifeCost
  if (Number.isSafeInteger(offerEnergyCost) && offerEnergyCost > (Number.isSafeInteger(seat.energyCounters) ? seat.energyCounters : 0)) {
    return { ok: false, error: 'You do not have enough energy to cast this spell this way.' }
  }
  if (taxLifePayment > 0 && (doesBattlefieldProhibitLifePaymentForCosts(seats) || payableLife(seats, turnState, seat) === 0)) {
    return { ok: false, error: 'A battlefield restriction prevents paying life to cast this spell.' }
  }
  if (taxLifePayment > 0 && seat.lifeTotal < phyrexianLifePayment + taxLifePayment) {
    return { ok: false, error: 'You do not have enough life to pay the additional life cost to cast this spell.' }
  }

  // CR 601.2f Step 3: Clamp generic cost to >= 0, then apply Trinisphere minimum-cost effects.
  manaCost.generic = Math.max(0, manaCost.generic ?? 0)
  const minimumSpellCosts = seats.flatMap((owner) => (owner.battlefieldCards ?? []).flatMap((permanent) =>
    activeRuleList(seats, turnState, permanent, 'spellCostIncreases')
      .filter((increase) => increase.minimumTotalMana === 3
        && increase.sourceUntapped === true && (permanent.rotation ?? 0) === 0)
      .map((increase) => increase.minimumTotalMana)))
  const totalSpellManaCost = Object.values(manaCost).reduce((total, amount) => total + amount, 0)
  if (minimumSpellCosts.length > 0 && totalSpellManaCost < Math.max(...minimumSpellCosts)) {
    manaCost.generic = (manaCost.generic ?? 0) + Math.max(...minimumSpellCosts) - totalSpellManaCost
  }

  // CR 601.2h / 702.66b: Delve pays generic mana of the finalized total cost (after taxes and minimums).
  if (!Array.isArray(delveCardIds)) {
    return { ok: false, error: 'The Delve card selection is invalid.' }
  }
  const uniqueDelveIds = new Set(delveCardIds)
  if (uniqueDelveIds.size !== delveCardIds.length
    || delveCardIds.length > (manaCost.generic ?? 0)
    || delveCardIds.some((exiledCardId) => exiledCardId === card.id
      || !seat.graveyardCards?.some((graveyardCard) => graveyardCard.id === exiledCardId))) {
    return { ok: false, error: 'Choose distinct cards from your graveyard to pay Delve.' }
  }
  if (escapeCardIds.some((exiledCardId) => uniqueDelveIds.has(exiledCardId))) {
    return { ok: false, error: 'A graveyard card cannot be exiled for both Escape and Delve.' }
  }
  manaCost.generic = (manaCost.generic ?? 0) - delveCardIds.length

  const manaPaymentResult = planSpellManaPayment(ctx)
  if (!manaPaymentResult.ok) return manaPaymentResult
  const {
    anyKickerPaid,
    assistContributions,
    convokeTappedCards,
    payment,
    soulBurnBlackSpentOnX,
    spellCast,
    spellCastCharacteristics,
    tappedCards,
  } = manaPaymentResult

  Object.assign(ctx, { anyKickerPaid, artifactSpellCostReductions, assistContributions, convokeTappedCards,
    effectCostIncreases, effectCostReductions, lifeCostParts, offerEnergyCost, payment, phyrexianLifePayment,
    phyrexianLifeSymbolsPaid, repeatableCheck, solarArraySunburst, soulBurnBlackSpentOnX, spellCast,
    spellCastCharacteristics, tappedCards, taxLifePayment })
}
