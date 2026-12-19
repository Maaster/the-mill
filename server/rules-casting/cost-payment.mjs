import { countsForAffinity, isSupportedAffinity } from './cost-reductions.mjs'
import { computeManaShortfall, mergeUsableRestrictedMana } from '../../shared/auto-tap.ts'
import { cardHasRule, doesBattlefieldProhibitLifePaymentForCosts, getCardLandRulesDefinition,
  getCardRuleDefinition } from '../card-rules.mjs'
import { applyColoredOrGenericReduction, getPayLifeForColorMap, sharedCardTypesWithExiledCount } from '../engine/activation-cost-helpers.mjs'
import { activeRuleList, ruleOfActive } from '../engine/card-definition.mjs'

import { hasPrintedAbilities } from '../engine/object-characteristics.mjs'
import { countSpellsCastThisTurn } from '../engine/cast-history.mjs'
import { costPartsMana, genericCostChange, manaCostReductions, spellLifeCostOffers, validateCostPayment } from '../engine/costs.mjs'
import { getSelfStackTargetTax, getTreasureOnlyManaPayment, isCostPaymentProhibited } from '../engine/domains/casting-and-spells.mjs'
import { getCallapheOpponentTargetingTax } from '../engine/domains/combat-and-damage-shields.mjs'
import { getEminenceCostReductions } from '../engine/domains/combat-statics.mjs'
import { getDoranCostReduction, getNotOfThisWorldReduction, withBiotransferenceTypeLine } from '../engine/domains/cost-and-static-modifiers.mjs'
import { addRepeatableManaCosts, controlsRuleFlag, getBasicLandManaPayment, getCreatureOnlyManaPayment,
  getPerTargetedCreatureCostReduction, getSoulBurnManaPayment, reduceManaCostUnusedColoredToGeneric,
  validateRepeatableCostCounts } from '../engine/domains/mana-rules.mjs'
import { withAddedPermanentSpellTypes } from '../engine/domains/multiface-and-rooms.mjs'
import { canPayDistinctColoredKickerX, getEnergyPaidOrLostThisTurn, getMythUnboundCommanderReduction,
  getOpponentTargetedFlyingTax } from '../engine/domains/zone-and-target-rules.mjs'
import { matchesObject } from '../engine/filters.mjs'
import { spendsManaOfAnyType } from '../engine/mana-and-layer-rules.mjs'
import { spellSpendKinds } from '../engine/mana-ability-helpers.mjs'
import { payableLife, spellAsCast } from '../engine/spell-cast-helpers.mjs'
import { evaluateCondition } from '../engine/quantities.mjs'
import { chosenTargetCount, perTargetLifeCost, perTargetSpellCostChange } from '../engine/regeneration-and-cost-rules.mjs'
import { anyOfRestrictionParts, parseChosenTypeManaRestriction, typeLineHasSubtype } from '../rules-mana/mana-restrictions.mjs'
import { modalBackView } from '../faces/modal-faces.mjs'
import { findPlayerEffects, hasPlayerEffect, spellCostChanges } from '../rules-state/player-effects.mjs'
import { deriveCardCharacteristics, evaluateSourceQuantity, findBattlefieldCard, hasCreatureSubtype,
  hasLostAllAbilities, isCreature, isSeatCommanderCard, sharesCreatureType } from '../rules-characteristics.mjs'
import { getManaPayment } from '../rules-mana.mjs'
import { manaValueOf } from '../faces/spell-faces.mjs'
import { isTransformingCard, transformedView } from '../faces/transform.mjs'
import { declaredTargetCardIds, declaredTargetSeatIds, spellTargetsMatch } from './shared.mjs'

function getConvokePayment(
  seats,
  turnState,
  seat,
  convokeCardIds,
  improviseCardIds,
  manaCost,
  assistPayments = [],
  spellRestriction,
  allowAnyColor = false,
  allowAnyType = false,
  allowSnowAsAnyColor = false,
  extraSubstitutions = null,
) {
  if (!Array.isArray(convokeCardIds) || convokeCardIds.length > 200
    || !Array.isArray(improviseCardIds) || improviseCardIds.length > 200
    || !Array.isArray(assistPayments) || assistPayments.length > 8) {
    return { ok: false, error: 'The Convoke or Improvise selection is invalid.' }
  }
  const seenAssistSeats = new Set()
  const assistContributions = []
  let assistedGeneric = 0
  for (const contribution of assistPayments) {
    const contributor = seats.find((item) => item.id === contribution?.seatId)
    if (!Number.isSafeInteger(contribution?.seatId) || !Number.isSafeInteger(contribution?.amount)
      || contribution.amount <= 0 || seenAssistSeats.has(contribution.seatId)
      || !contributor || contributor.id === seat.id || !contributor.resumeToken || contributor.isEliminated) {
      return { ok: false, error: 'Choose valid, distinct opponents to help pay with Assist.' }
    }
    const assistRestrictions = Array.isArray(spellRestriction)
      ? spellRestriction.filter((restriction) => restriction !== 'second-spell')
      : spellRestriction === 'second-spell' ? undefined : spellRestriction
    const payment = getManaPayment(contributor, { generic: contribution.amount }, assistRestrictions)
    if (!payment) return { ok: false, error: 'An opponent cannot pay the selected Assist contribution.' }
    seenAssistSeats.add(contributor.id)
    assistContributions.push({ seat: contributor, payment })
    assistedGeneric += contribution.amount
  }
  if (assistedGeneric > (manaCost.generic ?? 0)) {
    return { ok: false, error: 'Assist contributions cannot exceed the spell generic cost.' }
  }
  const selectedIds = [...convokeCardIds, ...improviseCardIds]
  if (new Set(selectedIds).size !== selectedIds.length) {
    return { ok: false, error: 'A permanent can only be used once to pay a spell cost.' }
  }
  const remaining = { ...manaCost, generic: (manaCost.generic ?? 0) - assistedGeneric }
  const convokeTappedCards = []
  const improviseTappedCards = []
  const costColors = [
    ['white', 'W'],
    ['blue', 'U'],
    ['black', 'B'],
    ['red', 'R'],
    ['green', 'G'],
  ]
  const totalCost = costColors.reduce((total, [color]) => total + (remaining[color] ?? 0), remaining.generic ?? 0)
    + (remaining.colorless ?? 0)
  if (selectedIds.length > totalCost) {
    return { ok: false, error: 'Too many permanents were selected for Convoke or Improvise.' }
  }
  for (const cardId of convokeCardIds) {
    const found = findBattlefieldCard(seats, cardId)
    const characteristics = found
      ? deriveCardCharacteristics(found.card, turnState.continuousEffects ?? [], seats, turnState)
      : null
    if (!found || found.seat.id !== seat.id || !isCreature(found.card, characteristics)
      || found.card.isFlipped || (found.card.rotation ?? 0) !== 0) {
      return { ok: false, error: 'Convoke can only tap your untapped creatures.' }
    }
    const matchingColor = costColors.find(([color, symbol]) =>
      (remaining[color] ?? 0) > 0 && characteristics.colors.includes(symbol))
    if (matchingColor) {
      remaining[matchingColor[0]] -= 1
    } else if ((remaining.generic ?? 0) > 0) {
      remaining.generic -= 1
    } else {
      return { ok: false, error: 'The selected Convoke creatures cannot pay this spell cost.' }
    }
    convokeTappedCards.push(found.card)
  }
  if (improviseCardIds.length > (remaining.generic ?? 0)) {
    return { ok: false, error: 'Improvise can only pay generic mana in this spell cost.' }
  }
  for (const cardId of improviseCardIds) {
    const found = findBattlefieldCard(seats, cardId)
    const characteristics = found
      ? deriveCardCharacteristics(found.card, turnState.continuousEffects ?? [], seats, turnState)
      : null
    if (!found || found.seat.id !== seat.id
      || !/\bArtifact\b/i.test(characteristics?.typeLine ?? '')
      || found.card.isFlipped || (found.card.rotation ?? 0) !== 0) {
      return { ok: false, error: 'Improvise can only tap your untapped artifacts.' }
    }
    remaining.generic -= 1
    improviseTappedCards.push(found.card)
  }

  const payment = getManaPayment(
    seat,
    remaining,
    spellRestriction,
    allowAnyColor,
    allowAnyType,
    seats,
    allowSnowAsAnyColor,
    extraSubstitutions,
  )
  if (!payment) {
    const usableRestrictedMana = mergeUsableRestrictedMana({}, seat.restrictedManaCounters, spellRestriction)
    const hasUsableRestricted = Object.values(usableRestrictedMana).some((amount) => amount > 0)
    const shortfall = computeManaShortfall(seat.manaCounters, remaining, {
      allowAnyColor,
      allowAnyType,
      snowManaCounters: seat.snowManaCounters,
      ...(hasUsableRestricted ? { usableRestrictedMana } : {}),
    })
    return {
      ok: false,
      error: 'You do not have enough mana to cast this spell.',
      neededManaCost: { ...remaining },
      manaShortfall: shortfall,
      ...(hasUsableRestricted ? { usableRestrictedMana } : {}),
      ...(allowAnyColor ? { allowAnyColor: true } : {}),
      ...(allowAnyType ? { allowAnyType: true } : {}),
    }
  }
  return {
    ok: true,
    payment,
    tappedCards: [...convokeTappedCards, ...improviseTappedCards],
    convokeTappedCards,
    assistContributions,
  }
}

export function calculateAndPlanSpellPayment(ctx) {
  const { activeFreeCastStatic, actorSeatId, assistPayments, awakenTarget, bargainSacrifice, bestowing,
    boughtBack, card, cardHasKeyword, cardId, castFace, castManaCostText, castTransformedFace, castZone,
    castingStatics, choices, commanderTaxLifeCost, convokeCardIds, costChoices, costParts, countedTargetIds,
    countedTargetList, definition, delveCardIds, disguised, effectCastOffer, effectSpellKeywords,
    effectiveOffspringCost, effectiveReplicateCost, escapeCardIds, fromExileZone, fromGraveyardZone, fused,
    graveyardCastZones, hybridPhyrexianLifeSymbolsPaid, improviseCardIds, kicked, kickerXValue,
    landImpulsePermission, manaCost, manaValueAsCast, modalBackFace, modeTargetList, morphed,
    multikickerCount, nextSpellAffinityPermission, nextSpellAnyTypeManaPermission, normalizedCastZone,
    offspringPaid, opponentLibraryTopOwner, paidCostObjectCount, paidOptionalCosts, pairedTargetList,
    paysFlashCost, prototyped, replicateCount, seat, seats, selfCastZonePermission, sourceZone,
    spellCharacteristics, spellXValue, staticExilePlay, targetCardId, targetGroupList, targetSeatId, targets,
    treasureOnlyAlt, turnState, usingPrintedManaCost, warped, whispersteelPermission } = ctx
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
  // Mana among the additional cost parts ("sacrifice a creature or pay {3}{B}").
  for (const [color, amount] of Object.entries(costPartsMana(costParts, costChoices.payments ?? []))) {
    manaCost[color] = (manaCost[color] ?? 0) + amount
  }
  // P6.4B: Primitive Justice & Taste of Paradise repeatable additional mana costs.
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
  const effectiveAffinity = definition.cost.affinityFor
    ?? (sourceZone === 'landImpulse' ? landImpulsePermission?.grantAffinityFor : undefined)
    ?? nextSpellAffinityPermission?.affinityFor
  if (effectiveAffinity) {
    if ((definition.cost.affinityFor && !cardHasKeyword('Affinity')) || !isSupportedAffinity(effectiveAffinity)) {
      return { ok: false, error: 'This spell has an unsupported Affinity cost definition.' }
    }
    // KE1 / B1: each permanent you control of the affinity's kind (702.41a).
    const artifactCount = seat.battlefieldCards.filter((permanent) => countsForAffinity(effectiveAffinity,
      permanent, deriveCardCharacteristics(permanent, turnState.continuousEffects ?? [], seats, turnState))).length
    manaCost.generic = (manaCost.generic ?? 0) - artifactCount
  }
  // "This spell costs {N} less (or more) to cast ...": the spell's own changes
  // of its generic mana (601.2f).
  const combinedCostIncreases = [...(definition.cost.increases ?? []), ...(selfCastZonePermission?.additionalCostIncreases ?? [])]
  if (definition.cost.reductions?.length || combinedCostIncreases.length) {
    // SN8: the optional costs paid, and 'bargain' when the spell is bargained.
    const paidCostIds = [...paidOptionalCosts.map((cost) => cost.id), ...(bargainSacrifice ? ['bargain'] : [])]
    const isFlashback = !selfCastZonePermission && sourceZone === 'graveyard' && definition.castOptions?.flashback !== undefined
    manaCost.generic = (manaCost.generic ?? 0) + genericCostChange(seats, turnState, actorSeatId, cardId,
      { reductions: definition.cost.reductions, increases: combinedCostIncreases, paidCostObjectCount,
        paidOptionalCosts: paidCostIds, isFlashback,
        // CR1: "if it targets a tapped creature": the chosen permanent targets.
        targetCardIds: [targetCardId, targets.secondTargetCardId, targets.thirdTargetCardId, ...(Array.isArray(targets.targetCardIds) ? targets.targetCardIds : [])]
          .filter((id) => typeof id === 'string'),
        targetStackObjectIds: [targets.stackObjectId].filter((id) => typeof id === 'string') })
    // PZ1: reductions with colored mana ("costs {2}{U} less") take off each
    // color's requirement.
    for (const [key, amount] of Object.entries(manaCostReductions(seats, turnState, actorSeatId, cardId,
      { reductions: definition.cost.reductions, paidCostObjectCount, paidOptionalCosts: paidCostIds,
        targetCardIds: [targetCardId, targets.secondTargetCardId, targets.thirdTargetCardId,
          ...(Array.isArray(targets.targetCardIds) ? targets.targetCardIds : [])]
          .filter((id) => typeof id === 'string'),
        targetStackObjectIds: [targets.stackObjectId].filter((id) => typeof id === 'string') }))) {
      if (manaCost[key] !== undefined) manaCost[key] = key === 'generic' ? manaCost[key] - amount : Math.max(0, manaCost[key] - amount)
    }
  }
  // B19: the Defilers' "you may pay 2 life ... those spells cost {U} less" (engine/costs.mjs spellLifeCostOffers).
  const chosenLifeCosts = Array.isArray(costChoices.lifeCosts) ? costChoices.lifeCosts : []
  const lifeCostOffers = chosenLifeCosts.length
    ? spellLifeCostOffers(seats, actorSeatId, spellCharacteristics,
      (permanent) => hasLostAllAbilities(permanent, seats, turnState) ? null : getCardRuleDefinition(permanent)).filter((offer) => chosenLifeCosts.includes(offer.sourceCardId)) : []
  if (chosenLifeCosts.length !== lifeCostOffers.length || new Set(chosenLifeCosts).size !== chosenLifeCosts.length) {
    return { ok: false, error: 'That life payment is not available for this spell.' }
  }
  const lifeCostParts = lifeCostOffers.map((offer) => ({ payLife: offer.life }))
  if (lifeCostParts.length) {
    const lifeError = validateCostPayment(seats, turnState, actorSeatId, cardId, [{ payLife: lifeCostParts.reduce((sum, part) => sum + part.payLife, 0) }])
    if (lifeError) return { ok: false, error: lifeError }
    for (const offer of lifeCostOffers) if (manaCost[offer.color] !== undefined) manaCost[offer.color] = Math.max(0, manaCost[offer.color] - 1)
  }
  // CR 702.125c: multiple instances of undaunted each apply.
  const undauntedInstances = (card.keywords?.filter((candidate) =>
    typeof candidate === 'string' && candidate.toLocaleLowerCase('en') === 'undaunted').length ?? 0)
    + effectSpellKeywords.filter((keyword) => keyword.toLocaleLowerCase('en') === 'undaunted').length
  if (undauntedInstances > 0) {
    const opponentCount = seats.filter((opponent) =>
      opponent.id !== actorSeatId && opponent.resumeToken && !opponent.isEliminated).length
    manaCost.generic = (manaCost.generic ?? 0) - opponentCount * undauntedInstances
  }
  const rawSpellTypeLine = spellCharacteristics.typeLine ?? ''
  const spellTypeLineBase = castingStatics.permanentSpellsAddTypes?.length > 0 && definition.face.adventure !== true
    ? (withAddedPermanentSpellTypes({ type_line: rawSpellTypeLine }, castingStatics.permanentSpellsAddTypes).type_line ?? rawSpellTypeLine)
    : rawSpellTypeLine
  const spellTypeLine = definition.face.adventure !== true
    ? withBiotransferenceTypeLine(spellTypeLineBase, actorSeatId, seats, turnState, cardHasRule, hasLostAllAbilities)
    : spellTypeLineBase
  if (spellTypeLine !== rawSpellTypeLine) spellCharacteristics.typeLine = spellTypeLine
  if (cardHasRule(card, 'costReducedByGreatestCreaturePower') === true) {
    const greatestCreaturePower = Math.max(0, ...(seat.battlefieldCards ?? []).flatMap((permanent) => {
      const characteristics = deriveCardCharacteristics(
        permanent,
        turnState.continuousEffects ?? [],
        seats,
        turnState,
      )
      return isCreature(permanent, characteristics)
        && Number.isSafeInteger(characteristics.power)
        ? [characteristics.power]
        : []
    }))
    manaCost.generic = (manaCost.generic ?? 0) - greatestCreaturePower
  }
  if (definition.cost.reductionPerAttackingCreature !== undefined) {
    const reduction = definition.cost.reductionPerAttackingCreature
    if (!Number.isSafeInteger(reduction) || reduction < 0 || reduction > 999) {
      return { ok: false, error: 'The spell has an invalid attacking-creature cost reduction.' }
    }
    const attackingCreatureCount = (turnState.attackers ?? []).filter((attacker) => {
      const found = findBattlefieldCard(seats, attacker.cardId)
      return found?.seat.id === actorSeatId && isCreature(
        found.card,
        deriveCardCharacteristics(
          found.card,
          turnState.continuousEffects ?? [],
          seats,
          turnState,
        ),
      )
    }).length
    manaCost.generic = (manaCost.generic ?? 0) - reduction * attackingCreatureCount
  }
  if (definition.cost.reductionByHistoricPermanentManaValue === true) {
    const historicManaValue = (seat.battlefieldCards ?? []).reduce((total, permanent) => {
      const characteristics = deriveCardCharacteristics(
        permanent,
        turnState.continuousEffects ?? [],
        seats,
        turnState,
      )
      if (!/\b(?:Artifact|Legendary|Saga)\b/i.test(characteristics.typeLine)) return total
      return total + (Number.isSafeInteger(permanent.cmc) && permanent.cmc > 0
        ? permanent.cmc
        : 0)
    }, 0)
    manaCost.generic = (manaCost.generic ?? 0) - historicManaValue
  }
  if (Number.isSafeInteger(effectCastOffer?.genericReduction)) {
    manaCost.generic = (manaCost.generic ?? 0) - effectCastOffer.genericReduction
  }
  const solarArraySunburst = /\bArtifact\b/i.test(spellTypeLine)
    && hasPlayerEffect(turnState, 'nextArtifactSunburst', actorSeatId)
  const subtypeLine = spellTypeLine.split(/\s+[—-]\s+/, 2)[1] ?? ''
  if (spellCharacteristics.colors.length === 0 && /\bEldrazi\b/i.test(subtypeLine)) {
    const genericReduction = seat.battlefieldCards.reduce((total, permanent) => {
      const landRules = permanent.landRulesDefinition ?? getCardLandRulesDefinition(permanent)
      return total + (landRules?.spellCostReduction?.spellType === 'colorlessEldrazi'
        ? landRules.spellCostReduction.generic
        : 0)
    }, 0)
    manaCost.generic = (manaCost.generic ?? 0) - genericReduction
  }
  const artifactSpell = !morphed && !disguised
    && /\bArtifact\b/i.test(spellTypeLine.split(/\s+[—-]\s+/, 1)[0])
  // P6.4D (The Ur-Dragon / The Ur-Sphinx): Eminence cost reduction from the command zone.
  const eminenceReduction = getEminenceCostReductions(seats, actorSeatId, card, spellTypeLine, getCardRuleDefinition)
  if (eminenceReduction > 0) {
    manaCost.generic = (manaCost.generic ?? 0) - eminenceReduction
  }
  // P6.5B (Doran, Besieged by Time): creature spells you cast with toughness > power cost {1} less.
  const doranReduction = getDoranCostReduction(seats, turnState, actorSeatId, card, spellTypeLine, cardHasRule, hasLostAllAbilities)
  if (doranReduction > 0) {
    manaCost.generic = (manaCost.generic ?? 0) - doranReduction
  }
  // P6.5B (Not of This World): costs {7} less if it targets a spell or ability targeting a creature you control with power >= 7.
  if (definition.traits?.notOfThisWorldReduction === true && typeof targets.stackObjectId === 'string') {
    const targetObj = (turnState.stack ?? []).find((s) => s.id === targets.stackObjectId)
    const notOfThisWorldRed = getNotOfThisWorldReduction(targetObj, actorSeatId, seats, turnState, deriveCardCharacteristics)
    if (notOfThisWorldRed > 0) {
      manaCost.generic = (manaCost.generic ?? 0) - notOfThisWorldRed
    }
  }
  {
    const typeLineHead = spellTypeLine.split(/\s+[—-]\s+/, 1)[0]
    const spellSubtypes = spellTypeLine.split(/\s+[—-]\s+/, 2)[1]?.split(/\s+/) ?? []
    const creatureSpell = /\bCreature\b/i.test(typeLineHead)
    const instantOrSorcery = /\b(?:Instant|Sorcery)\b/i.test(typeLineHead)
    const planarCostSources = turnState?.planechaseEnabled === true && Array.isArray(turnState.activePlanes)
      ? turnState.activePlanes
        .filter((plane) => plane && typeof plane.id === 'string')
        .map((plane) => ({
          id: Number.isSafeInteger(turnState.planarControllerSeatId)
            ? turnState.planarControllerSeatId
            : (turnState.activeSeatId ?? seats[0]?.id ?? 0),
          card: plane,
        }))
      : []
    const staticReductionEntries = [
      ...seats.flatMap((owner) => (owner.battlefieldCards ?? []).map((permanent) => ({ id: owner.id, card: permanent }))),
      ...planarCostSources,
    ].flatMap(({ id: ownerId, card: permanent }) =>
      activeRuleList(seats, turnState, permanent, 'spellCostReductions')
        .filter((reduction) => reduction.scope === 'all'
          || reduction.scope === 'opponents' && ownerId !== actorSeatId
          || reduction.scope === undefined && ownerId === actorSeatId)
        // SX6: "spells [you cast] that target <this permanent> cost {N} less".
        .filter((reduction) => reduction.targetsSource !== true || declaredTargetCardIds(targets).has(permanent.id))
        // B11 / P6.2C: "spells you cast that target enchanted creature / player cost {N} less" (Strong Back, Infectious Curse).
        .filter((reduction) => reduction.targetsAttached !== true
          || (typeof permanent.attachedToCardId === 'string' && declaredTargetCardIds(targets).has(permanent.attachedToCardId))
          || (Number.isSafeInteger(permanent.attachedToSeatId) && declaredTargetSeatIds(targets).has(permanent.attachedToSeatId)))
        .filter((reduction) => spellTargetsMatch(reduction, ownerId, targets, seats, turnState))
        // O6A: "during turns other than yours, spells you cast cost {N} less".
        .filter((reduction) => reduction.duringOtherTurns !== true || turnState.activeSeatId !== ownerId)
        // O21A: a condition on the static's own permanent (a Class's level).
        .filter((reduction) => reduction.condition === undefined || evaluateCondition({ seats, turnState, events: [], bindings: {}, subject: null,
          stackObject: { controllerSeatId: ownerId, sourceCardId: permanent.id } }, reduction.condition) === true)
        // O22: "during each of your turns": the static's controller is the active player.
        .filter((reduction) => reduction.duringYourTurn !== true || turnState.activeSeatId === ownerId)
        .map((reduction) => ({ ...reduction, sourcePermanent: permanent, controllerSeatId: ownerId })))
      .filter((reduction) => (reduction.spellType === 'any'
          || reduction.spellType === 'creature' && creatureSpell
            && (reduction.creatureSubtype !== 'chosen'
              || typeof reduction.sourcePermanent?.chosenCreatureType === 'string'
                && hasCreatureSubtype(card, reduction.sourcePermanent.chosenCreatureType, spellCharacteristics))
          || reduction.spellType === 'instantOrSorcery'
            && instantOrSorcery
          || reduction.spellType === 'arcane'
            && spellSubtypes.some((subtype) => subtype.toLowerCase() === 'arcane')
          || reduction.spellType === 'instantOrEnchantment'
            && (/\bInstant\b/i.test(typeLineHead) || /\bEnchantment\b/i.test(typeLineHead))
          || reduction.spellType === 'instant' && /\bInstant\b/i.test(typeLineHead)
          || reduction.spellType === 'sorcery' && /\bSorcery\b/i.test(typeLineHead)
          || reduction.spellType === 'enchantment' && /\bEnchantment\b/i.test(typeLineHead)
          || reduction.spellType === 'artifact' && /\bArtifact\b/i.test(typeLineHead)
          || reduction.spellType === 'blue' && spellCharacteristics.colors.includes('U')
          || reduction.spellType === 'black' && spellCharacteristics.colors.includes('B')
          || reduction.spellType === 'matchingImprintedCardType'
            && typeof reduction.sourcePermanent?.imprintedCardTypeLine === 'string'
            && reduction.sourcePermanent.imprintedCardTypeLine
              .split(/\s+[—-]/, 1)[0].split(/\s+/)
              .some((type) => typeLineHead.split(/\s+/).includes(type))
          || reduction.spellType === 'multicolored' && spellCharacteristics.colors.length > 1
          || reduction.spellType === 'multicolored' && spellCharacteristics.colors.length > 1
          || reduction.spellType === 'chosenSpellType'
            && typeLineHead.toLowerCase().split(/\s+/).some((type) =>
              type === reduction.sourcePermanent?.chosenSpellType)
          || reduction.spellType === 'faceDownCreature' && (morphed || disguised))
        && (reduction.color === undefined
          || spellCharacteristics.colors.includes(({ white: 'W', blue: 'U', black: 'B', red: 'R', green: 'G' })[reduction.color]))
        // SN1 / D1: "<kind of> spells you cast cost {N} less", read from the spell's characteristics.
        && (reduction.spellFilter === undefined || matchesObject({ seats, turnState, bindings: {}, subject: null,
          stackObject: { controllerSeatId: reduction.controllerSeatId, sourceCardId: reduction.sourcePermanent?.id },
          characteristicsOverride: { cardId: card.id, characteristics: spellCharacteristics } },
        { ...manaValueAsCast,
          ...((kicked || multikickerCount > 0 || (choices.costs?.optional ?? []).some((id) => /^kicker/i.test(id))) ? { isKicked: true } : {}),
          ...((morphed || disguised) ? { faceDown: true } : {}) }, seat, reduction.spellFilter))
        // O19: "the first <kind of> spell you cast each turn": none of that kind was cast by this player yet this turn.
        && (reduction.firstThisTurn !== true || countSpellsCastThisTurn({ seats, turnState, bindings: {}, subject: null,
          stackObject: { controllerSeatId: reduction.controllerSeatId, sourceCardId: reduction.sourcePermanent?.id } },
        { players: { seat: reduction.controllerSeatId }, where: reduction.spellFilter }) === 0)
        // "Spells you cast from your graveyard (or anywhere other than your hand) cost {N} less": the zone the spell is cast from.
        && (reduction.castFrom === undefined
          || (reduction.castFrom === 'graveyard'
            ? (castZone === 'graveyard' || graveyardCastZones.has(castZone))
            // B24: "spells you cast from your graveyard or from exile".
            : reduction.castFrom === 'graveyardOrExile' ? fromGraveyardZone || fromExileZone
            : castZone !== 'hand' && castZone !== 'copy'))
        && (reduction.minimumSpeed === undefined || (seat.speed ?? 0) >= reduction.minimumSpeed)
        // O18: "the second spell you cast each turn costs {N} less": the spell is the Nth its caster casts this turn.
        && (reduction.spellNumberThisTurn === undefined
          || (turnState.spellsCastThisTurn ?? []).filter((item) => item.seatId === actorSeatId).length + 1 === reduction.spellNumberThisTurn)
        && (reduction.requiredSourceChosenCreatureType !== true
          || typeof reduction.sourcePermanent?.chosenCreatureType === 'string'
            && sharesCreatureType(card, {
              type_line: `Creature — ${reduction.sourcePermanent.chosenCreatureType}`,
            }))
        && (Number.isSafeInteger(reduction.generic) && reduction.generic > 0
          // O20B: "reduces only the amount of colored mana you pay".
          || Array.isArray(reduction.coloredLess) && reduction.coloredLess.length > 0
          // B11: colored-or-generic reduction (Eluge) and shared-card-type reduction (Cemetery Prowler).
          || reduction.coloredOrGenericCount !== undefined
          || reduction.genericPerSharedCardTypeWithExiled === true
          // SX6: "cost {1} less for each <counted thing>" (an engine quantity).
          || reduction.genericCount !== undefined
          || Number.isSafeInteger(reduction.genericPerInstantSorceryInGraveyard)
            && reduction.genericPerInstantSorceryInGraveyard > 0
          || Number.isSafeInteger(reduction.genericPerCreatureCardInGraveyard)
            && reduction.genericPerCreatureCardInGraveyard > 0
          || Number.isSafeInteger(reduction.genericPerSameNameInGraveyard)
            && reduction.genericPerSameNameInGraveyard > 0
          || Number.isSafeInteger(reduction.genericPerChosenColor)
            && reduction.genericPerChosenColor > 0
          || reduction.genericPerCreatureSubtype?.amount > 0))
    const staticReductions = staticReductionEntries
      .reduce((total, reduction) => total + (reduction.generic ?? 0)
        + (reduction.genericCount !== undefined ? evaluateSourceQuantity(reduction.genericCount, seats, turnState,
          reduction.controllerSeatId, reduction.sourcePermanent?.id) : 0)
        + (reduction.genericPerSharedCardTypeWithExiled === true
          ? sharedCardTypesWithExiledCount(seats, reduction.sourcePermanent, spellCharacteristics) : 0)
        + (reduction.genericPerInstantSorceryInGraveyard ?? 0)
          * seat.graveyardCards.filter((graveyardCard) =>
            /\b(?:Instant|Sorcery)\b/i.test((graveyardCard.type_line ?? '').split(/\s+[—-]/, 1)[0])).length
        + (reduction.genericPerCreatureCardInGraveyard ?? 0)
          * seat.graveyardCards.filter((graveyardCard) =>
            /\bCreature\b/i.test((graveyardCard.type_line ?? '').split(/\s+[—-]/, 1)[0])).length
        + (reduction.genericPerSameNameInGraveyard ?? 0)
          * seat.graveyardCards.filter((graveyardCard) => graveyardCard.name === card.name).length
        + (reduction.genericPerChosenColor ?? 0)
          * (reduction.sourcePermanent?.chosenColors ?? []).filter((color) =>
            spellCharacteristics.colors.includes(({ white: 'W', blue: 'U', black: 'B', red: 'R', green: 'G' })[color])
            || spellCharacteristics.colors.includes(color)).length
        + (reduction.genericPerCreatureSubtype?.amount ?? 0)
          * (reduction.genericPerCreatureSubtype?.amount > 0
            ? seat.battlefieldCards.filter((permanent) => {
              const characteristics = deriveCardCharacteristics(permanent,
                turnState.continuousEffects ?? [], seats, turnState)
              return isCreature(permanent, characteristics)
                && hasCreatureSubtype(
                  permanent,
                  reduction.genericPerCreatureSubtype.subtype,
                  characteristics,
                )
            }).length
            : 0), 0)
    // O20B: each listed color of the cost is reduced by one ({W}{B} less), never below zero; generic mana is not reduced by it.
    for (const reduction of staticReductionEntries) {
      for (const color of Array.isArray(reduction.coloredLess) ? reduction.coloredLess : []) manaCost[color] = Math.max(0, (manaCost[color] ?? 0) - 1)
      if (reduction.coloredOrGenericCount !== undefined) {
        const count = evaluateSourceQuantity(reduction.coloredOrGenericCount.count, seats, turnState,
          reduction.controllerSeatId, reduction.sourcePermanent?.id)
        applyColoredOrGenericReduction(manaCost, reduction.coloredOrGenericCount.color, count)
      }
    }
    manaCost.generic = (manaCost.generic ?? 0) - staticReductions
  }
  const panopticDiscount = (morphed || disguised)
    ? turnState.nextFaceDownCreatureSpellCostReductions?.[actorSeatId]
    : null
  if (panopticDiscount?.turnNumber === turnState.turnNumber) {
    manaCost.generic = (manaCost.generic ?? 0) - panopticDiscount.amount
  }
  const artifactSpellCostReductions = artifactSpell
    ? (turnState.artifactSpellCostReductionsThisTurn ?? []).filter((reduction) =>
      reduction.controllerSeatId === actorSeatId
      && reduction.grantedAtTurnNumber === turnState.turnNumber
      && Number.isSafeInteger(reduction.amount)
      && reduction.amount > 0)
    : []
  const artifactCostReduction = artifactSpellCostReductions.reduce(
    (total, reduction) => total + reduction.amount,
    0,
  )
  manaCost.generic = (manaCost.generic ?? 0) - artifactCostReduction
  // DC1: "<spells> you cast this turn cost {N} less" and "the next <spell> you
  // cast this turn costs {N} less", from resolved effects (player-effects.mjs).
  const effectSpellMatches = (filter) => matchesObject({ seats, turnState, bindings: {}, subject: null,
    stackObject: { controllerSeatId: actorSeatId },
    characteristicsOverride: { cardId: card.id, characteristics: spellCharacteristics } },
  (morphed || disguised) ? { ...card, faceDown: true } : manaValueAsCast, seat, filter)
  const effectCostReductions = spellCostChanges(turnState, 'spellCostReduction', actorSeatId, effectSpellMatches)
  manaCost.generic = (manaCost.generic ?? 0) - effectCostReductions.amount
  const alternateCostType = sourceZone === 'graveyard' && definition.castOptions.flashback !== undefined
    ? 'flashback'
    : boughtBack ? 'buyback' : null
  if (alternateCostType) {
    const alternateReduction = seat.battlefieldCards.reduce((total, permanent) =>
      total + activeRuleList(seats, turnState, permanent, 'alternateCostReductions')
        .filter((reduction) => reduction.costType === alternateCostType)
        .reduce((amount, reduction) => amount + (reduction.generic ?? 0), 0), 0)
    manaCost.generic = (manaCost.generic ?? 0) - alternateReduction
  }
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
  // A16: the spell's number of targets; "This spell costs N life more to cast for each target" (engine/a16-additive.mjs).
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
      // AP1: the player the source Aura enchants.
      || increase.scope === 'enchantedPlayer' && increase.sourcePermanent.attachedToSeatId === actorSeatId
    const matchesSpellType = increase.spellType === 'any'
      || increase.spellType === 'flashback' && flashbackCast
      || increase.spellType === 'creature' && /\bCreature\b/i.test(spellTypeHead)
      || increase.spellType === 'noncreature' && !/\bCreature\b/i.test(spellTypeHead)
      || increase.spellType === 'sorcery' && /\bSorcery\b/i.test(spellTypeHead)
      || increase.spellType === 'named' && increase.chosenCardName === true
        && increase.sourcePermanent.chosenCardName?.toLocaleLowerCase('en') === card.name.toLocaleLowerCase('en')
    if (!appliesToController || !matchesSpellType) continue
    // B24: "spells your opponents cast from graveyards or from exile cost {N} more".
    if (increase.castFrom === 'graveyardOrExile' && !fromGraveyardZone && !fromExileZone) continue
    if (increase.duringYourTurn === true && turnState.activeSeatId !== increase.controllerSeatId) continue
    if (increase.color !== undefined && !spellCharacteristics.colors.includes(({ white: 'W', blue: 'U', black: 'B', red: 'R', green: 'G' })[increase.color])) continue
    // S3A: "<kind of> spells cost {N} / {C} more", read from the spell's characteristics.
    if (increase.spellFilter !== undefined && !matchesObject({ seats, turnState, bindings: {}, subject: null,
      stackObject: { controllerSeatId: actorSeatId, sourceCardId: increase.sourcePermanent?.id },
      characteristicsOverride: { cardId: card.id, characteristics: spellCharacteristics } }, card, seat, increase.spellFilter)) continue
    if (increase.addColor !== undefined) {
      manaCost[increase.addColor] = (manaCost[increase.addColor] ?? 0) + 1
      continue
    }
    // SX6: "spells your opponents cast that target <this permanent> cost {N} more".
    if (increase.targetsSource === true && !declaredTargetCardIds(targets).has(increase.sourcePermanent.id)) continue
    if (!spellTargetsMatch(increase, increase.controllerSeatId, targets, seats, turnState)) continue
    // O6A: an increase of one mode of "As this enters, choose ...".
    if (increase.sourceChose !== undefined && increase.sourcePermanent.chosenOption !== increase.sourceChose) continue
    // P6.3A: "Spells of the chosen type cost {1} more to cast" (Arachne, Psionic Weaver).
    if (increase.chosenCardType === true) {
      const chosenType = increase.sourcePermanent?.chosenOption ?? increase.sourcePermanent?.chosenCardType
      if (!chosenType || !new RegExp(`\\b${chosenType}\\b`, 'i').test(spellCharacteristics.typeLine ?? card.type_line ?? '')) continue
    }
    // A4G: additional life tax on casting a spell (Terror of the Peaks).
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
  // P6.3A: Kaervek's Torch — spells that target it on the stack cost {2} more.
  const targetStackObjectIds = [
    ...(typeof targets.stackObjectId === 'string' ? [targets.stackObjectId] : []),
    ...(Array.isArray(targetGroupList) ? targetGroupList.flatMap((g) => g.targets.map((t) => t.stackObjectId).filter(Boolean)) : []),
  ]
  const selfStackTax = getSelfStackTargetTax(seats, turnState, targetStackObjectIds)
  if (selfStackTax > 0) manaCost.generic = Math.min(999, (manaCost.generic ?? 0) + selfStackTax)
  // P6.3A: Madness life payment (Shadowgrange Archfiend: "Madness—{2}{B}, Pay 8 life").
  const madnessLifePayment = sourceZone === 'madness' && Number.isSafeInteger(definition.castOptions?.madnessLifePayment)
    ? definition.castOptions.madnessLifePayment : 0
  if (madnessLifePayment > 0) taxLifePayment += madnessLifePayment
  // P6.5F: Timeline Culler — Warp—{B}, Pay 2 life.
  const warpLifeCost = definition.traits?.warpLifeCost ?? definition.permanent?.warpLifeCost
  const warpLifePayment = warped && Number.isSafeInteger(warpLifeCost) ? warpLifeCost : 0
  if (warpLifePayment > 0) taxLifePayment += warpLifePayment
  // P6.3E: Liesa, Shroud of Dusk — pay 2 life per prior commander cast instead of {2}.
  if (commanderTaxLifeCost > 0) taxLifePayment += commanderTaxLifeCost
  // P6.3E: Fireball — costs {1} more to cast for each target beyond the first (CR 601.2f).
  if (definition.traits?.perExtraTargetManaCost && a16TargetCount > 1) {
    manaCost.generic = Math.min(999, (manaCost.generic ?? 0) + (a16TargetCount - 1) * (definition.traits.perExtraTargetManaCost.generic ?? 1))
  }
  // "Spells you cast cost {1} less / your opponents cast cost {1} more to cast for each target" (a static's playerAndPermanentRule
  // `spellCostPerTarget`, engine/a16-additive.mjs): the increases first, then the reductions (601.2f).
  manaCost.generic = perTargetSpellCostChange(seats, turnState, actorSeatId, a16TargetCount, manaCost.generic ?? 0, getCardRuleDefinition)
  // B24: a cast offer paid with life equal to the spell's mana value (rather than its mana cost).
  // RV44S: that of the face cast (X is 0).
  const offeredManaValue = definition.face.adventure === true || castFace ? manaValueOf(castManaCostText) : card.cmc ?? 0
  // A15: or an impulse permission paid that way ("If you cast a spell this way, pay life equal to its mana value").
  const offerLifeCost = effectCastOffer?.manaValueCost === 'life' || sourceZone === 'landImpulse' && landImpulsePermission?.manaValueCost === 'life'
    && landImpulsePermission?.controllerSeatId === actorSeatId
    || activeFreeCastStatic?.payLifeEqualToManaValue === true
    || staticExilePlay?.payLifeEqualToManaValue === true ? offeredManaValue : effectCastOffer?.lifeCost
  const offerEnergyCost = effectCastOffer?.manaValueCost === 'energy' ? offeredManaValue : effectCastOffer?.energyCost
  if (Number.isSafeInteger(offerLifeCost) && offerLifeCost > 0) taxLifePayment += offerLifeCost
  // B24: a cast offer paid with energy equal to the spell's mana value.
  if (Number.isSafeInteger(offerEnergyCost) && offerEnergyCost > (Number.isSafeInteger(seat.energyCounters) ? seat.energyCounters : 0)) {
    return { ok: false, error: 'You do not have enough energy to cast this spell this way.' }
  }
  if (taxLifePayment > 0 && (doesBattlefieldProhibitLifePaymentForCosts(seats) || payableLife(seats, turnState, seat) === 0)) {
    return { ok: false, error: 'A battlefield restriction prevents paying life to cast this spell.' }
  }
  if (taxLifePayment > 0 && seat.lifeTotal < phyrexianLifePayment + taxLifePayment) {
    return { ok: false, error: 'You do not have enough life to pay the additional life cost to cast this spell.' }
  }
  // DC1: "spells your opponents cast cost {N} more", from resolved effects.
  const effectCostIncreases = spellCostChanges(turnState, 'spellCostIncrease', actorSeatId, effectSpellMatches)
  manaCost.generic = Math.min(999, (manaCost.generic ?? 0) + effectCostIncreases.amount)
  // P6.4A (Commander Liara Portyr): spells you cast from exile this turn cost {X} less.
  if (normalizedCastZone === 'exile') {
    const exileReduction = findPlayerEffects(turnState, 'exileCastCostReduction', actorSeatId)
      .reduce((sum, eff) => sum + (Number.isSafeInteger(eff.amount) ? Math.max(0, eff.amount) : 0), 0)
    if (exileReduction > 0) manaCost.generic = (manaCost.generic ?? 0) - exileReduction
  }
  // RV47 (601.2f): the generic reductions above and Hinata's may have taken it below 0; only now, after every increase, is it 0 at least.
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
  // RV47: delve isn't a cost reduction: it pays generic mana of the total cost, increases and minimums included (702.66b, 601.2f).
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
  // RV46R: the spell being paid for (engine/spell-as-cast.mjs): face down, bestowed, or the half being cast.
  const spellCast = spellAsCast(modalBackFace ? modalBackView(card) : castTransformedFace && isTransformingCard(card) ? transformedView(card) : card, {
    bestowed: bestowing, faceDown: morphed || disguised,
    half: fused ? undefined : definition.face.split === true ? definition.face.splitIndex
      : definition.face.room === true ? definition.face.roomDoor : undefined,
    ...(prototyped ? { prototype: { power: String(definition.permanent.prototypePower), toughness: String(definition.permanent.prototypeToughness),
      colors: definition.permanent.prototypeColors ?? card.colors,
      cmc: Object.values(definition.castOptions.prototype).reduce((total, amount) => total + amount, 0) } } : {}),
    extraManaValue: definition.cost.x === true && Number.isSafeInteger(choices.xValue) ? choices.xValue * (definition.cost.xMultiplier ?? 1) : 0,
  })
  const spellCastCharacteristics = deriveCardCharacteristics(spellCast, turnState.continuousEffects ?? [], seats, turnState)
  const spellManaKinds = ((card, spellCharacteristics, spellTypeLine = spellCharacteristics.typeLine ?? '',
    subtypeLine = spellTypeLine.split(/\s+[—-]\s+/, 2)[1] ?? '') => [
    ...(['airbend', 'cascade', 'discover', 'foretell', 'landImpulse', 'madness', 'warp']
      .includes(sourceZone) || castZone === 'exile' ? ['exile'] : []),
    ...(sourceZone === 'graveyard' && definition.castOptions.flashback
      ? ['flashback-from-graveyard']
      : []),
    // SN3: an instant or sorcery spell by its card types (a creature spell's definition has sorcery speed).
    ...(/\b(?:Instant|Sorcery)\b/i.test(spellTypeLine.split(/\s+[—-]\s+/, 1)[0]) ? ['instant-or-sorcery'] : []),
    // XC1: not an X that only an additional cost has (multiplier 0: no {X} in the mana cost).
    ...(definition.cost.x === true && definition.cost.xMultiplier !== 0 ? ['x-cost'] : []),
    ...((turnState.spellCastCountsBySeatThisTurn?.[actorSeatId] ?? 0) === 1
      ? ['second-spell']
      : []),
    ...(kicked ? ['kicked'] : []),
    ...(/\bDragon\b/i.test(subtypeLine) ? ['dragon-spell-or-ability'] : []),
    ...(/\bDragon\b/i.test(subtypeLine) && /\bCreature\b/i.test(spellTypeLine) ? ['dragon-creature'] : []),
    ...(/\bCreature\b/i.test(spellTypeLine) ? ['creature', 'creature-spell'] : []),
    ...(/\bNinja\b|\bTurtle\b/i.test(subtypeLine) ? ['ninja-or-turtle'] : []),
    ...(spellCharacteristics.colors.length > 1 ? ['multicolored'] : []),
    ...(/\bArtifact\b/i.test(spellTypeLine) ? ['artifact', 'powerstone'] : []),
    ...(/\bArtifact\b/i.test(spellTypeLine) ? ['artifact-spell'] : []),
    ...(/\bLegendary\b/i.test(spellTypeLine) ? ['legendary'] : []),
    ...(/\bLegendary\b/i.test(spellTypeLine) && /\bCreature\b/i.test(spellTypeLine) ? ['legendary-creature'] : []),
    ...(/\bHero\b/i.test(subtypeLine) ? ['hero'] : []),
    ...(/\bMount\b/i.test(subtypeLine) ? ['mount'] : []),
    ...(/\bMyr\b/i.test(subtypeLine) ? ['myr'] : []),
    ...(/\bVillain\b/i.test(subtypeLine) ? ['villain'] : []),
    ...(/\bPilot\b|\bVehicle\b/i.test(subtypeLine) ? ['pilot-or-vehicle'] : []),
    ...(/\bDragon\b/i.test(subtypeLine) || /\bOmen\b/i.test(spellTypeLine)
      ? ['dragon-or-omen']
      : []),
    ...(/\bKnight\b/i.test(subtypeLine) || /\bEquipment\b/i.test(spellTypeLine)
      ? ['knight-or-equipment']
      : []),
    ...(/\bAssassin\b/i.test(subtypeLine)
      || spellCharacteristics.keywords.some((keyword) =>
        keyword.toLocaleLowerCase('en') === 'freerunning')
      ? ['assassin-or-freerunning']
      : []),
    ...(spellCharacteristics.keywords.some((keyword) =>
      keyword.toLocaleLowerCase('en') === 'devoid') ? ['devoid'] : []),
    ...(/\bEldrazi\b/i.test(subtypeLine) && spellCharacteristics.colors.length === 0
      ? ['colorless-eldrazi']
      : []),
    ...(/\bTime\s+Lord\b|\bAlien\b/i.test(subtypeLine)
      ? ['time-lord-or-alien']
      : []),
    ...(spellCharacteristics.colors.length === 0 ? ['colorless'] : []),
    ...((manaCost?.colorless ?? 0) > 0 ? ['cost-with-colorless-mana'] : []),
    ...(/\bCreature\b/i.test(spellTypeLine) && /\bPhyrexian\b/i.test(subtypeLine)
      ? ['phyrexian-creature']
      : []),
    ...(/\bLesson\b|\bShrine\b/i.test(subtypeLine) ? ['lesson-or-shrine'] : []),
    ...(/\bPlaneswalker\b/i.test(spellTypeLine) ? ['planeswalker'] : []),
    ...( /\b(?:Instant|Sorcery)\b/i.test(spellTypeLine)
      || /\b(?:Demon|Spirit)\b/i.test(subtypeLine)
      ? ['instant-sorcery-demon-spirit']
      : []),
    ...(['Cleric', 'Rogue', 'Warrior', 'Wizard'].some((subtype) =>
      typeLineHasSubtype(spellTypeLine, subtype))
      ? ['cleric-rogue-warrior-wizard']
      : []),
    // MX1: the kinds without a pool of their own name.
    ...(/\bCreature\b/i.test(spellTypeLine) ? [] : ['noncreature-spell']),
    ...((castZone === 'graveyard' || graveyardCastZones.has(castZone))
      && (!Number.isSafeInteger(card.ownerSeatId) || card.ownerSeatId === actorSeatId) ? ['graveyard-cast'] : []),
    ...(Number.isSafeInteger(card.ownerSeatId) && card.ownerSeatId !== actorSeatId ? ['not-owned-spell'] : []),
    ...(/\bCreature\b/i.test(spellTypeLine) && (definition.cost.x === true && definition.cost.xMultiplier !== 0 || (card.cmc ?? 0) >= 4)
      ? ['creature-4-or-x'] : []),
    // D1: face-down spells and enchantment spells.
    ...(morphed || disguised ? ['face-down-spell', 'face-down-creature-spell'] : []),
    ...(/\bEnchantment\b/i.test(spellTypeLine) ? ['enchantment-spell'] : []),
    // B4: engine/mana-spend-kinds.mjs.
    ...spellSpendKinds({ castZone, manaValue: card.cmc, hasX: definition.cost.x === true && definition.cost.xMultiplier !== 0,
      typeLine: spellTypeLine, isCommander: isSeatCommanderCard(seat, card), keywords: spellCharacteristics.keywords ?? card.keywords ?? [],
      hasNoAbilities: !hasPrintedAbilities(card) && (spellCharacteristics.keywords ?? card.keywords ?? []).length === 0,
      colorCount: (spellCharacteristics.colors ?? card.colors ?? []).length }),
    // P6.4B: Ice Cauldron linked card mana & Lukka creature-or-creature-ability mana.
    ...(typeof card.id === 'string' && card.id ? [`linkedCard:${card.id}`] : []),
    ...(/\bCreature\b/i.test(spellTypeLine) ? ['creature-or-creature-ability'] : []),
  ])(spellCast, spellCastCharacteristics)
  const matchesTypedRestriction = (restriction, card = spellCast, spellCharacteristics = spellCastCharacteristics,
    spellTypeLine = spellCharacteristics.typeLine ?? '') => {
      if (restriction === 'spells') return true
      if (restriction === 'colored-without-x') {
        const hasColor = (spellCharacteristics.colors ?? card?.colors ?? []).length >= 1
        const hasX = /\{X\}/i.test(String(card?.mana_cost ?? ''))
        return hasColor && !hasX
      }
      const chosenColorRestriction = /^monocolored-chosen-color:(white|blue|black|red|green)$/
        .exec(restriction)
      if (chosenColorRestriction) {
        const colorNames = {
          W: 'white', U: 'blue', B: 'black', R: 'red', G: 'green',
          white: 'white', blue: 'blue', black: 'black', red: 'red', green: 'green',
        }
        return spellCharacteristics.colors.length === 1
          && colorNames[spellCharacteristics.colors[0]] === chosenColorRestriction[1]
      }
      const chosenTypeRestriction = parseChosenTypeManaRestriction(restriction)
      if (!chosenTypeRestriction) return false
      const { kind, creatureType } = chosenTypeRestriction
      const isCreatureSpell = isCreature(card, spellCharacteristics)
      const matchesChosenType = typeLineHasSubtype(spellTypeLine, creatureType)
        || (isCreatureSpell && hasCreatureSubtype(card, creatureType, spellCharacteristics))
      return matchesChosenType
        && (kind === 'chosen-type'
          || kind === 'subtype-spell'
          || isCreatureSpell
          && (kind === 'creature-type'
            || kind === 'creature-spell-type'
            || kind === 'creature-spell-type-uncounterable'))
  }
  const applicableSpellRestrictions = [...spellManaKinds,
    ...Object.keys(seat.restrictedManaCounters ?? {}).filter((restriction) =>
      (anyOfRestrictionParts(restriction) ?? [restriction]).some((part) =>
        part !== restriction && spellManaKinds.includes(part) || matchesTypedRestriction(part))),
  ]
  // P6.4B: Battlefield Thaumaturge (instant/sorcery costs {1} less per creature it targets) & Aang, Master of Elements (WUBRG less, unused colored reduces generic).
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
  const targetedCreatureCount = allTargetedCardIds.filter((id) => {
    const f = findBattlefieldCard(seats, id)
    return f && isCreature(f.card, deriveCardCharacteristics(f.card, turnState.continuousEffects ?? [], seats, turnState))
  }).length
  const thaumaturgeReduction = getPerTargetedCreatureCostReduction(seats, turnState, actorSeatId, spellTypeLine, targetedCreatureCount, cardHasRule, hasLostAllAbilities)
  if (thaumaturgeReduction > 0) {
    manaCost.generic = Math.max(0, (manaCost.generic ?? 0) - thaumaturgeReduction)
  }
  // P6.4E: Jubilant Skybonder (+{2} per targeted flying creature controlled by opponent with Skybonder),
  // Myth Unbound (-{1} per commander cast from CZ), Blaster Hulk (-{1} per energy paid/lost this turn).
  const skybonderTax = getOpponentTargetedFlyingTax(seats, turnState, actorSeatId, allTargetedCardIds, deriveCardCharacteristics, cardHasRule, hasLostAllAbilities)
  if (skybonderTax > 0) {
    manaCost.generic = (manaCost.generic ?? 0) + skybonderTax
  }
  // P6.5F: Callaphe, Beloved of the Sea (+{1} per opponent-targeted creature/enchantment).
  const callapheTax = getCallapheOpponentTargetingTax(seats, turnState, actorSeatId, allTargetedCardIds, cardHasRule, hasLostAllAbilities, deriveCardCharacteristics)
  if (callapheTax > 0) {
    manaCost.generic = (manaCost.generic ?? 0) + callapheTax
  }
  const mythUnboundReduction = getMythUnboundCommanderReduction(seats, turnState, actorSeatId, card, isSeatCommanderCard, cardHasRule, hasLostAllAbilities)
  if (mythUnboundReduction > 0) {
    manaCost.generic = Math.max(0, (manaCost.generic ?? 0) - mythUnboundReduction)
  }
  if (definition.permanent?.reduceGenericByEnergyPaidOrLostThisTurn === true) {
    const energyLost = Math.max(
      getEnergyPaidOrLostThisTurn(turnState, actorSeatId),
      Number(turnState.energyPaidOrLostBySeatIdThisTurn?.[actorSeatId] ?? 0),
    )
    if (energyLost > 0) manaCost.generic = Math.max(0, (manaCost.generic ?? 0) - energyLost)
  }
  const aangSources = (seat.battlefieldCards ?? []).filter((p) =>
    cardHasRule(p, 'reduceUnusedColoredToGeneric', seats, turnState) === true && !hasLostAllAbilities(p, seats, turnState)).length
  for (let i = 0; i < aangSources; i += 1) {
    const reduced = reduceManaCostUnusedColoredToGeneric(manaCost, { white: 1, blue: 1, black: 1, red: 1, green: 1 })
    for (const [k, v] of Object.entries(reduced)) manaCost[k] = v
  }
  let soulBurnBlackSpentOnX = null
  const convokePayment = treasureOnlyAlt
    ? (() => {
      const tp = getTreasureOnlyManaPayment(seat, manaCost)
      return tp ? { ok: true, payment: tp, tappedCards: [], convokeTappedCards: [], assistContributions: [] }
        : { ok: false, error: 'You must spend only mana produced by Treasures to cast this spell this way.' }
    })()
    : definition.traits?.spendOnlyCreatureMana === true
    ? (() => {
      const cp = getCreatureOnlyManaPayment(seat, manaCost)
      return cp ? { ok: true, payment: cp, tappedCards: [], convokeTappedCards: [], assistContributions: [] }
        : { ok: false, error: 'Spend only mana produced by creatures to cast this spell.' }
    })()
    : definition.traits?.spendOnlyBasicLandMana === true
    ? (() => {
      const bp = getBasicLandManaPayment(seat, manaCost)
      return bp ? { ok: true, payment: bp, tappedCards: [], convokeTappedCards: [], assistContributions: [] }
        : { ok: false, error: 'Spend only mana produced by basic lands to cast this spell.' }
    })()
    : definition.traits?.xSpendOnlyBlackOrRed === true
    ? (() => {
      const sb = getSoulBurnManaPayment(seat, manaCost, spellXValue ?? 0, choices.blackSpentOnX)
      if (!sb) return { ok: false, error: 'Spend only black and/or red mana on X for Soul Burn.' }
      soulBurnBlackSpentOnX = sb.blackSpentOnX
      return { ok: true, payment: sb.payment, tappedCards: [], convokeTappedCards: [], assistContributions: [] }
    })()
    : getConvokePayment(
    seats,
    turnState,
    seat,
    convokeCardIds,
    improviseCardIds,
    manaCost,
    assistPayments,
    applicableSpellRestrictions.length === 0 ? undefined
      : applicableSpellRestrictions.length === 1
        ? applicableSpellRestrictions[0]
        : applicableSpellRestrictions,
    whispersteelPermission?.anyColorMana === true
      || opponentLibraryTopOwner !== null
      || landImpulsePermission?.anyColorMana === true || staticExilePlay?.anyColorMana === true
      || effectCastOffer?.anyColorMana === true
      || (card.ownerSeatId !== undefined && card.ownerSeatId !== actorSeatId
        && controlsRuleFlag(seats, turnState, actorSeatId, 'anyColorManaForUnowned', cardHasRule, hasLostAllAbilities))
      || (castingStatics.spendAnyColorSpellFilters ?? []).some(({ filter, controllerSeatId, sourceCardId }) =>
        matchesObject({ seats, turnState, bindings: {}, subject: null, stackObject: { controllerSeatId, sourceCardId } }, spellCast, seat, filter)),
    Boolean(nextSpellAnyTypeManaPermission) || landImpulsePermission?.anyTypeMana === true || staticExilePlay?.anyTypeMana === true
      || effectCastOffer?.anyTypeMana === true
      // B29: "you can spend mana of any type to cast creature spells" (engine/b29-mana-layers-keywords.mjs).
      || spendsManaOfAnyType(seats, turnState, actorSeatId, spellCast),
    staticExilePlay?.snowManaAsAnyColor === true,
    landImpulsePermission?.colorlessAsAnyColor === true
      ? { white: ['colorless'], blue: ['colorless'], black: ['colorless'], red: ['colorless'], green: ['colorless'] }
      : null,
  )
  if (!convokePayment.ok) return convokePayment
  const { payment, tappedCards, convokeTappedCards, assistContributions } = convokePayment
  // B29: "You can't spend mana to cast this spell" (Hogaak): its whole cost is paid by convoke and delve (and other non-mana costs).
  if (definition.cantSpendMana === true && Object.values(payment).some((amount) => Number.isSafeInteger(amount) && amount > 0)) {
    return { ok: false, error: "You can't spend mana to cast this spell." }
  }
  const anyKickerPaid = kicked || paidOptionalCosts.some((cost) => /^kicker/i.test(cost.id))
  // P6.4E: Emblazoned Golem — spend only colored mana on kicker X, at most one of each color.
  const emblazonedKickerX = Number.isSafeInteger(kickerXValue) && kickerXValue > 0
    ? kickerXValue
    : (Number.isSafeInteger(choices.xValue) && choices.xValue > 0 ? choices.xValue : 0)
  if (definition.permanent?.kickerXDistinctColoredMana === true && anyKickerPaid && emblazonedKickerX > 0) {
    const baseMana = definition.cost?.mana ?? definition.manaCost
    if (!canPayDistinctColoredKickerX(payment, emblazonedKickerX, baseMana)) {
      const COLORS = ['white', 'blue', 'black', 'red', 'green']
      const availColors = COLORS.filter((c) => Number(seat.manaCounters?.[c] ?? 0) >= 1)
      let reshaped = null
      if (emblazonedKickerX <= 5 && availColors.length >= emblazonedKickerX) {
        const chosenXColors = availColors.slice(0, emblazonedKickerX)
        const tempPool = { ...(seat.manaCounters ?? {}) }
        for (const c of chosenXColors) tempPool[c] = (tempPool[c] ?? 0) - 1
        const remainingCost = { ...manaCost, generic: Math.max(0, (manaCost.generic ?? 0) - emblazonedKickerX) }
        const restPay = getManaPayment({ ...seat, manaCounters: tempPool }, remainingCost)
        if (restPay) {
          reshaped = { ...restPay }
          for (const c of chosenXColors) reshaped[c] = (reshaped[c] ?? 0) + 1
        }
      }
      if (!reshaped) {
        return { ok: false, error: 'Spend only colored mana on X, with no more than one mana of each color.' }
      }
      for (const k of Object.keys(payment)) payment[k] = reshaped[k] ?? 0
      for (const [k, v] of Object.entries(reshaped)) payment[k] = v
    }
  }
  Object.assign(ctx, { anyKickerPaid, artifactSpellCostReductions, assistContributions, convokeTappedCards,
    effectCostIncreases, effectCostReductions, lifeCostParts, offerEnergyCost, payment, phyrexianLifePayment,
    phyrexianLifeSymbolsPaid, repeatableCheck, solarArraySunburst, soulBurnBlackSpentOnX, spellCast,
    spellCastCharacteristics, tappedCards, taxLifePayment })
}
