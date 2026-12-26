// Cycling offers, cycling activation, and madness discard/resolution —
// extracted from server/rules-stack.mjs.

import { cyclingCostVariant, cyclingOffer, freeCyclingApplies, grantedCyclingAbilities, noteCardCycled } from '../engine/cycling-and-designations.mjs'
import { hybridCostCombinations, payHybridKeywordCost } from '../engine/mana-ability-helpers.mjs'
import { putCardIntoGraveyard } from '../rules-state/graveyard-moves.mjs'
import { drawProgram, searchLibraryProgram } from '../engine/common-programs.mjs'
import { matchesObject } from '../engine/filters.mjs'
import { payableLife } from '../engine/spell-cast-helpers.mjs'
import { activeRuleList } from '../engine/card-definition.mjs'
import { applyActivationCostChanges, recordFirstActivationReductions } from '../engine/activation-cost-helpers.mjs'
import { deriveCardCharacteristics, evaluateSourceCondition, getKeywordValue, hasLostAllAbilities } from '../rules-characteristics.mjs'
import { markCardDiscardedThisTurn, markSeatLostLifeThisTurn, canSacrificePermanentForRules, sacrificePermanentForRules } from '../rules-state.mjs'
import { getActivatedAbilityManaRestrictions, getManaPayment, spendManaPayment } from '../rules-mana.mjs'
import { cardHasRule, getCardRuleDefinition, getCardKeywordAbilitySummary } from '../card-rules.mjs'
import { hasUnpredictableCycloneReplacement } from '../engine/domains/zone-and-target-rules.mjs'
import { putObjectOnStack } from './core.mjs'
import { queueTriggeredAbilities } from '../rules-triggers/queue.mjs'
import { cardHasEffectiveMadness, exileCardForMadness, hasSplitSecondOnStack, isCostPaymentProhibited } from '../engine/domains/casting-and-spells.mjs'
import { getBlockingPendingInteractionError, hasPendingInteraction } from '../rules-state/pending-interaction.mjs'

const activeRuleOf = (seats, turnState) => (permanent) => (hasLostAllAbilities(permanent, seats, turnState) ? null : getCardRuleDefinition(permanent))

// RV43: the catalog gives a card with only typecycling ("Basic landcycling {1}") the keyword Cycling too.
function hasPlainCycling(card) {
  const text = String(card?.oracle_text ?? '')
  return !/[a-z]cycling\b/i.test(text) || /\bCycling\b/i.test(text)
}

// RV43: what the client shows for a hand card's cycling beyond its printed mana cost (engine/b20-mechanics.mjs cyclingOffer).
export function getCyclingOffer(seats, turnState, seat, card) {
  return cyclingOffer(seats, turnState, seat, card, {
    printed: (card?.keywords ?? []).some((keyword) => typeof keyword === 'string' && keyword.toLocaleLowerCase('en') === 'cycling') && hasPlainCycling(card),
    hasSearch: Object.values(getCardKeywordAbilitySummary(card, seats) ?? {}).some((ability) => ability?.sourceZone === 'hand' && ability.searchKind),
    ruleOf: activeRuleOf(seats, turnState), matches: matchesObject,
    holds: (condition, controllerSeatId, sourceCardId) => evaluateSourceCondition(condition, seats, turnState, controllerSeatId, sourceCardId),
  })
}

export function cycleCard(seats, turnState, actorSeatId, cardId, triggerDefinitions = [], requestedAbility, xValue = 0, costChoices = {}) {
  if (!turnState.rulesEnabled || turnState.gameOver) return { ok: false, error: 'Cycling is unavailable right now.' }
  const prePriorityError = getBlockingPendingInteractionError(turnState, seats, 'taking another action', {
    onlyKinds: ['keywordChoice', 'discover', 'landcycling', 'wardPayment', 'rhysticCavePayment'],
  })
  if (prePriorityError) return { ok: false, error: prePriorityError }
  if (turnState.prioritySeatId !== actorSeatId) return { ok: false, error: 'Only the player with priority can cycle a card.' }
  const madnessError = getBlockingPendingInteractionError(turnState, seats, 'taking another action', {
    onlyKinds: ['madness'],
  })
  if (madnessError) return { ok: false, error: madnessError }
  const seat = seats.find((item) => item.id === actorSeatId && item.resumeToken && !item.isEliminated)
  if (!seat) return { ok: false, error: 'Only a player still in the game can cycle a card.' }
  if (seats.some((controller) => (controller.battlefieldCards ?? []).some((permanent) =>
    cardHasRule(permanent, 'prohibitsCycling', seats, turnState) === true))) {
    return { ok: false, error: 'Players cannot cycle cards while Stabilizer is on the battlefield.' }
  }
  if (hasPendingInteraction(null, [seat], { onlyKinds: ['inspection', 'discover', 'cascade', 'madness'] })) {
    return { ok: false, error: 'Resolve your current library choice before cycling a card.' }
  }
  const handIndex = seat.handCards.findIndex((card) => card.id === cardId)
  if (handIndex < 0) return { ok: false, error: 'That card is not in your hand.' }
  const card = seat.handCards[handIndex]
  const hasCycling = Array.isArray(card.keywords)
    && card.keywords.some((keyword) =>
      typeof keyword === 'string' && keyword.toLocaleLowerCase('en') === 'cycling')
  const keywordAbilities = getCardKeywordAbilitySummary(card, seats) ?? {}
  // B20: cycling and typecycling that statics grant to the card in hand (engine/b20-mechanics.mjs).
  const ruleOf = activeRuleOf(seats, turnState)
  const grantedCycling = grantedCyclingAbilities(seats, turnState, seat, card, ruleOf, matchesObject)
  for (const granted of grantedCycling) {
    if (!granted.search) continue
    const name = granted.search.keyword.toLocaleLowerCase('en').replace(/\s+/g, '')
    keywordAbilities[name] ??= { keyword: granted.search.keyword, sourceZone: 'hand', manaCost: { ...granted.cost },
      searchKind: granted.search.searchKind, searchValue: granted.search.searchValue, searchLabel: granted.search.searchLabel }
  }
  // RV43: beside its own cycling the card may use the granted one ('granted-cycling'); typecycling alone isn't plain cycling.
  const ownPlainCycling = hasCycling && hasPlainCycling(card)
  const grantedPlainCycling = requestedAbility === 'granted-cycling' || !ownPlainCycling && (requestedAbility === undefined || requestedAbility === 'cycling')
    ? grantedCycling.find((granted) => !granted.search) : undefined
  if (requestedAbility === 'granted-cycling') {
    if (!grantedPlainCycling) return { ok: false, error: 'That card has no granted Cycling ability.' }
    requestedAbility = 'cycling'
  }
  const cyclingSearchAbilities = Object.entries(keywordAbilities)
    .filter(([, ability]) => ability.sourceZone === 'hand' && ability.searchKind)
  const selectedCyclingSearch = requestedAbility && requestedAbility !== 'cycling'
    ? cyclingSearchAbilities.find(([name]) => name === requestedAbility)
    : !hasCycling && !grantedPlainCycling ? cyclingSearchAbilities[0] : undefined
  if (requestedAbility && requestedAbility !== 'cycling' && !selectedCyclingSearch) {
    return { ok: false, error: 'That card does not have that supported typecycling ability.' }
  }
  if (requestedAbility === 'cycling' && !hasCycling && !grantedPlainCycling) {
    return { ok: false, error: 'That card does not have Cycling.' }
  }
  if (!hasCycling && !grantedPlainCycling && !selectedCyclingSearch) {
    return { ok: false, error: 'That card has no supported Cycling or typecycling ability.' }
  }
  const abilitySummary = selectedCyclingSearch?.[1]
  const keyword = abilitySummary?.keyword ?? 'Cycling'
  const searchLabel = abilitySummary?.searchLabel
  let cyclingCost = card.keywordCosts?.Cycling && Object.keys(card.keywordCosts.Cycling).length > 0
    ? { ...card.keywordCosts.Cycling }
    : { generic: getKeywordValue(card, 'Cycling') }
  const cyclingMatch = /\bCycling\s+((?:\{[^}]+\})+)/i.exec(card.oracle_text ?? '')
  const cyclingTokens = cyclingMatch ? [...cyclingMatch[1].matchAll(/\{([^}]+)\}/g)].map((m) => m[1].toUpperCase()) : []
  const xTokens = cyclingTokens.filter((token) => token === 'X').length
  const hasCyclingX = xTokens > 0
  if (hasCyclingX) {
    if (!Number.isSafeInteger(xValue) || xValue < 0 || xValue > 99) {
      return { ok: false, error: 'Choose a valid X value for Cycling.' }
    }
    const baseCost = { generic: xValue * xTokens }
    const colorLetters = { W: 'white', U: 'blue', B: 'black', R: 'red', G: 'green', C: 'colorless' }
    for (const token of cyclingTokens) {
      if (token === 'X') continue
      if (/^\d+$/.test(token)) baseCost.generic += Number(token)
      else if (colorLetters[token]) baseCost[colorLetters[token]] = (baseCost[colorLetters[token]] ?? 0) + 1
    }
    cyclingCost = baseCost
  }
  if (grantedPlainCycling && !selectedCyclingSearch) cyclingCost = { ...grantedPlainCycling.cost }
  // B20: "you may pay {0} rather than pay cycling costs" (a static `cycling.free`; the player may still pay with costChoices.payCyclingCost).
  const freeCycling = costChoices?.payCyclingCost !== true && freeCyclingApplies(seats, turnState, seat, ruleOf,
    (condition, controllerSeatId, sourceCardId) => evaluateSourceCondition(condition, seats, turnState, controllerSeatId, sourceCardId))
  // B20: a hybrid, life or sacrifice cycling cost printed on the card (engine/b20-mechanics.mjs).
  const costVariant = !selectedCyclingSearch && !hasCyclingX && !grantedPlainCycling && !freeCycling ? cyclingCostVariant(card) : null
  if (costVariant?.mana) cyclingCost = costVariant.mana
  if (costVariant?.life !== undefined && isCostPaymentProhibited(seats, turnState, 'payLife')) {
    return { ok: false, error: 'Players cannot pay life to activate abilities right now.' }
  }
  if (costVariant?.life !== undefined && !(payableLife(seats, turnState, seat) >= costVariant.life)) {
    return { ok: false, error: `You need ${costVariant.life} life to pay this Cycling cost.` }
  }
  const costSacrifice = costVariant?.sacrifice
    ? seat.battlefieldCards.find((permanent) => permanent.id === costChoices?.sacrificeCardId) : undefined
  if (costSacrifice && isCostPaymentProhibited(seats, turnState, 'sacrifice', costSacrifice,
    deriveCardCharacteristics(costSacrifice, turnState.continuousEffects ?? [], seats, turnState))) {
    return { ok: false, error: 'Players cannot sacrifice nonland permanents to activate abilities right now.' }
  }
  if (costVariant?.sacrifice && (!costSacrifice || !new RegExp(`\\b${costVariant.sacrifice}\\b`, 'i').test(
    deriveCardCharacteristics(costSacrifice, turnState.continuousEffects ?? [], seats, turnState).typeLine ?? costSacrifice.type_line ?? '')
    || !canSacrificePermanentForRules(seats, costSacrifice.id))) {
    return { ok: false, error: `Choose a ${costVariant.sacrifice.toLocaleLowerCase('en')} you control to sacrifice for this Cycling cost.` }
  }
  if (costVariant && !costVariant.mana) cyclingCost = { generic: 0 }
  if (!selectedCyclingSearch) {
    const cyclingReduction = seat.battlefieldCards.reduce((total, permanent) => total
      + activeRuleList(seats, turnState, permanent, 'alternateCostReductions')
        .filter((reduction) => reduction.costType === 'cycling')
        .reduce((amount, reduction) => amount + (reduction.generic ?? 0), 0), 0)
    if (Number.isSafeInteger(cyclingCost.generic)) {
      cyclingCost.generic = Math.max(0, cyclingCost.generic - cyclingReduction)
    }
  }
  if (freeCycling) cyclingCost = { generic: 0 }
  // T2-B4: Cycling is an activated ability, so activation cost increases/reductions (e.g. Suppression Field) apply (601.2f).
  const effectiveCyclingCost = selectedCyclingSearch && !freeCycling
    ? { ...abilitySummary.manaCost }
    : { ...cyclingCost }
  const cyclingCostChange = applyActivationCostChanges({
    seats,
    turnState,
    actorSeatId,
    card,
    sourceZone: 'hand',
    ability: { kind: 'cycling' },
    targetCardIds: [],
    isManaAbility: false,
    manaCost: effectiveCyclingCost,
    getCardRuleDefinition,
  })
  const cyclingCostValues = Object.values(costVariant?.mana && !selectedCyclingSearch && !freeCycling
    ? hybridCostCombinations(effectiveCyclingCost)[0]
    : effectiveCyclingCost)
  if (cyclingCostValues.length === 0 || !cyclingCostValues.every((value) =>
    Number.isSafeInteger(value) && value >= 0 && value <= 999)) {
    return {
      ok: false,
      error: selectedCyclingSearch
        ? `${card.name} needs a supported ${keyword} cost.`
        : `${card.name} needs a supported generic Cycling cost.`,
    }
  }
  if (hasSplitSecondOnStack(seats, turnState)) {
    return { ok: false, error: 'A card cannot be cycled while a spell with split second is on the stack.' }
  }
  const payCycling = (cost) => getManaPayment(
    seat,
    cost,
    getActivatedAbilityManaRestrictions(card, deriveCardCharacteristics(
      card,
      turnState.continuousEffects ?? [],
      seats,
      turnState,
    ), seat),
    false,
    false,
    seats,
  )
  const payment = costVariant?.mana && !selectedCyclingSearch && !freeCycling
    ? payHybridKeywordCost(effectiveCyclingCost, payCycling)?.payment
    : payCycling(effectiveCyclingCost)
  if (!payment) return { ok: false, error: `You do not have enough mana to pay this ${keyword} cost.` }
  if (cyclingCostChange.usedFirstReductions?.length) {
    recordFirstActivationReductions(turnState, cyclingCostChange.usedFirstReductions)
  }
  const response = putObjectOnStack(seats, turnState, actorSeatId, {
    kind: 'activatedAbility',
    sourceZone: 'hand',
    controllerSeatId: actorSeatId,
    ownerSeatId: actorSeatId,
    sourceCardId: card.id,
    cardSnapshot: card,
    label: `${card.name}'s ${selectedCyclingSearch ? keyword : 'cycling'} ability`,
    instructions: [selectedCyclingSearch
      ? searchLibraryProgram({
        seatId: actorSeatId,
        searchKind: abilitySummary.searchKind,
        searchValue: abilitySummary.searchValue,
        searchLabel,
        keyword,
      })
      : (hasUnpredictableCycloneReplacement(seats, turnState, actorSeatId, card.id, card.type_line, cardHasRule, hasLostAllAbilities)
        ? {
          type: 'effectProgram',
          label: "Unpredictable Cyclone's cycling replacement",
          program: [{ op: 'p64eUnpredictableCyclone', cycledTypeLine: String(card.type_line ?? '') }],
        }
        : drawProgram(actorSeatId, 1))],
  })
  if (!response.ok) return response

  seat.handCards.splice(handIndex, 1)
  markCardDiscardedThisTurn(turnState, card.id)
  seat.handCount = seat.handCards.length
  seat.manaCounters ??= { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  spendManaPayment(seat, payment)
  noteCardCycled(turnState, actorSeatId, seat, card.name)
  const variantEvents = []
  if (costVariant?.life > 0) {
    seat.lifeTotal -= costVariant.life
    markSeatLostLifeThisTurn(turnState, actorSeatId, seats, costVariant.life)
    variantEvents.push({ type: 'life-changed', seatId: actorSeatId, delta: -costVariant.life })
  }
  if (costSacrifice) {
    const sacrificed = sacrificePermanentForRules(seats, turnState, costSacrifice.id)
    if (sacrificed?.event) variantEvents.push(sacrificed.event)
  }
  const hasMadness = cardHasEffectiveMadness(seats, turnState, seat, card)
  const madnessExile = hasMadness ? exileCardForMadness(seats, seat, card) : null
  if (!hasMadness) {
    putCardIntoGraveyard(seat, card, { from: 'hand', seats, turnState })
  }
  // Cycling discards the card as a cost (702.29a): "whenever you discard a
  // card" triggers see it, then the cycling triggers.
  const queuedTriggerCount = queueTriggeredAbilities(seats, turnState, [...variantEvents, {
    type: 'card-discarded',
    cardId: card.id,
    cardName: card.name,
    seatId: actorSeatId,
    cycled: true,
    ...(madnessExile?.madnessEventFields ?? {}),
  }, {
    type: 'card-cycled',
    cardId: card.id,
    seatId: actorSeatId,
    ...(hasCyclingX ? { xValue } : {}),
    stackObjectId: response.stackObject.id,
  }], triggerDefinitions)
  return {
    ok: true,
    cardName: card.name,
    ability: keyword,
    stackObject: response.stackObject,
    queuedTriggerCount,
    ...(hasMadness ? { exiledForMadness: true } : {}),
    ...(seat.pendingMadness ? { pendingMadness: seat.pendingMadness } : {}),
  }
}

export function resolveMadness(seat, choice) {
  if (!seat?.pendingMadness || choice !== 'graveyard') {
    return { ok: false, error: 'There is no valid Madness choice to resolve.' }
  }
  putCardIntoGraveyard(seat, seat.pendingMadness.card, { from: 'exile' })
  const additionalCards = seat.pendingMadness.additionalCards ?? []
  seat.pendingMadness = additionalCards.length > 0
    ? { card: additionalCards[0], additionalCards: additionalCards.slice(1) }
    : null
  return { ok: true, destination: 'graveyard' }
}

export function discardMadnessCard(seat, cardId, turnState, seats = null) {
  if (hasPendingInteraction(null, seat ? [seat] : [], { onlyKinds: ['madness', 'discover', 'cascade', 'inspection'] })) {
    return { ok: false, error: 'Resolve your current choice before discarding another card.' }
  }
  const handIndex = seat?.handCards?.findIndex((card) => card.id === cardId) ?? -1
  if (handIndex < 0) return { ok: false, error: 'That card is not in your hand.' }
  const card = seat.handCards[handIndex]
  const hasMadness = cardHasEffectiveMadness(seats ?? [seat], turnState, seat, card)
  const hasMayhem = card.keywords?.some((keyword) =>
    typeof keyword === 'string' && keyword.toLocaleLowerCase('en') === 'mayhem')
  if (!hasMadness && !hasMayhem) {
    return { ok: false, error: 'This discard action is only supported for cards with Madness or Mayhem.' }
  }
  seat.handCards.splice(handIndex, 1)
  if (turnState) markCardDiscardedThisTurn(turnState, card.id)
  seat.handCount = seat.handCards.length
  if (hasMadness) {
    seat.pendingMadness = { card }
    return { ok: true, cardName: card.name, pendingMadness: seat.pendingMadness }
  }
  putCardIntoGraveyard(seat, card, { from: 'hand', turnState })
  return { ok: true, cardName: card.name, destination: 'graveyard' }
}

