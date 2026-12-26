import { putCardIntoGraveyard } from '../rules-state/graveyard-moves.mjs'
import {
  deriveCardCharacteristics,
  findBattlefieldCard,
  getKeywordValue,
  hasKeyword,
  hasLostAllAbilities,
  isCreature,
  isNonManaAbilityProhibitedByChosenLandName,
  getStaticAbilityActivationRestriction,
  isProtectedFromCard,
} from '../rules-characteristics.mjs'
import { applyActivationCostChanges, recordFirstActivationReductions } from '../engine/activation-cost-helpers.mjs'
import { anyOfRestrictionParts } from '../rules-mana/mana-restrictions.mjs'
import { markCardDiscardedThisTurn } from '../rules-state.mjs'
import { getActivatedAbilityManaRestrictions, getManaPayment, spendManaPayment } from '../rules-mana.mjs'
import { cardHasRule, getCardRuleDefinition, getCardTriggers } from '../card-rules.mjs'
import { offerDeclaredTargets } from '../engine/target-groups.mjs'
import { putObjectOnStack, queueTriggeredAbilities } from '../rules-stack.mjs'
import { hybridCostCombinations, isHybridKeywordCost, payHybridKeywordCost } from '../engine/mana-ability-helpers.mjs'
import { recordPermanentActivatedThisTurn } from '../engine/domains/planeswalkers-and-loyalty.mjs'
import { cardHasEffectiveMadness, exileCardForMadness } from '../engine/domains/casting-and-spells.mjs'
import { recordActivatedAbilityFromGraveyard } from '../engine/domains/trigger-and-counter-statics.mjs'
import { hasNowhereToRunEffect, hasPerSeatShroudBypass } from '../engine/domains/combat-statics.mjs'
import {
  canIgnoreOpponentHexproofForTargeting,
  isHexproofFromSource,
  isLegalTarget,
  restrictedTargetingSource,
} from '../rules-targeting.mjs'
import { mergeUsableRestrictedMana } from '../../shared/auto-tap.ts'

// NK1: a ward whose cost the engine doesn't know (a ward of another kind is a trigger of the card).
export function wardCostUnknown(card) {
  return getKeywordValue(card, 'Ward') === null && !getCardTriggers(card).some((trigger) => trigger.wardTrigger === true)
}

export function validateBaseAbilityAccess(ctx, ability, { allowKeywordCostIndex = false, allowFaceDown = false, skipSorceryCheck = false } = {}) {
  const { seats, turnState, actorSeatId, card, source, sourceZone, abilityName, keywordCostIndex, targetSeatIds } = ctx
  if (!ability || ability.sourceZone !== sourceZone) {
    return { ok: false, error: `${card.name} has no supported ${abilityName} ability.` }
  }
  const staticActivationRestriction = source
    ? getStaticAbilityActivationRestriction(seats, card, ability.manaAbility === true, turnState, actorSeatId)
    : null
  if (staticActivationRestriction) return { ok: false, error: staticActivationRestriction }
  if (isNonManaAbilityProhibitedByChosenLandName(seats, card)) {
    return { ok: false, error: 'Non-mana activated abilities of sources with the chosen land name cannot be activated.' }
  }
  if (!allowKeywordCostIndex && keywordCostIndex !== undefined) {
    return { ok: false, error: 'A cost choice is only valid for an ability with multiple costs.' }
  }
  if (!skipSorceryCheck && ability.sorcerySpeed
    && (turnState.activeSeatId !== actorSeatId
      || !['precombatMain', 'postcombatMain'].includes(turnState.step)
      || (turnState.stack ?? []).length > 0)) {
    return { ok: false, error: `${ability.keyword} can only be activated as a sorcery.` }
  }
  if (ability.tapSource && (card.isFlipped === true || (card.rotation ?? 0) !== 0)) {
    return { ok: false, error: `${ability.keyword} requires an untapped source.` }
  }
  if (ability.tapSource) {
    const characteristics = deriveCardCharacteristics(card, turnState.continuousEffects ?? [], seats, turnState)
    if (isCreature(card, characteristics)
      && card.enteredTurnNumber === turnState.turnNumber
      && !hasKeyword(characteristics, 'Haste')) {
      return { ok: false, error: `${ability.keyword} can't be activated while this creature has summoning sickness.` }
    }
  }
  if (!allowFaceDown && sourceZone === 'battlefield' && card.isFlipped === true) {
    return { ok: false, error: 'A face-down creature cannot activate this keyword ability.' }
  }
  if (targetSeatIds !== undefined && !(abilityName === 'exhaust' && ability.targetPlayerChoice === 'anyNumber')) {
    return { ok: false, error: 'That Exhaust ability does not use multiple player targets.' }
  }
  return null
}

export function rejectUnexpectedTargetAndX(ctx, ability, { allowTarget = false, allowX = false } = {}) {
  if (!allowTarget && ctx.targetCardId !== undefined) {
    return { ok: false, error: `${ability.keyword} does not target another creature.` }
  }
  if (!allowX && ctx.exhaustXValue !== undefined) {
    return { ok: false, error: 'That ability does not have X in its cost.' }
  }
  return null
}

export function validateTargetProtections(ctx, target, characteristics, { skipTargetingChecks = false } = {}) {
  if (skipTargetingChecks) return null
  const { seats, turnState, actorSeatId, card } = ctx
  if (isCreature(target.card, characteristics)
    && hasKeyword(characteristics, 'Shroud')
    && !hasPerSeatShroudBypass(turnState, target.card, actorSeatId)) {
    return { ok: false, error: "You can't target a creature with shroud." }
  }
  if (hasKeyword(characteristics, 'Ward') && wardCostUnknown(target.card)) {
    return { ok: false, error: `${target.card.name} needs a structured Ward value.` }
  }
  const nowhereBypassKw = isCreature(target.card, characteristics)
    && hasNowhereToRunEffect(seats, turnState, target.seat.id, true, cardHasRule, hasLostAllAbilities)
  if (isCreature(target.card, characteristics)
    && target.seat.id !== actorSeatId && hasKeyword(characteristics, 'Hexproof')
    && !canIgnoreOpponentHexproofForTargeting(turnState, actorSeatId, target.seat.id, true)
    && !nowhereBypassKw) {
    return { ok: false, error: "You can't target an opponent's creature with hexproof." }
  }
  const abilitySourceChars = deriveCardCharacteristics(card, turnState.continuousEffects ?? [], seats, turnState)
  if (isProtectedFromCard(characteristics, card, abilitySourceChars, { seats, turnState, sourceSeatId: actorSeatId, targetSeatId: target.seat.id, sourceKind: 'ability' })) {
    return { ok: false, error: "You can't target a creature with protection from that card." }
  }
  if (target.seat.id !== actorSeatId
    && !canIgnoreOpponentHexproofForTargeting(turnState, actorSeatId, target.seat.id, true)
    && !nowhereBypassKw
    && isHexproofFromSource(target.card, card, abilitySourceChars, characteristics, { seats, turnState, sourceSeatId: actorSeatId, sourceKind: 'ability' })) {
    return { ok: false, error: "You can't target an opponent's creature with hexproof from that source." }
  }
  // "Can't be the target of <color> spells or abilities ..." (ST4 / B12).
  if (restrictedTargetingSource(seats, turnState, characteristics, actorSeatId, card, 'ability')) {
    return { ok: false, error: "You can't target that permanent." }
  }
  return null
}

export function resolveSingleDeclaredTarget(ctx, ability, declaredTargets) {
  const { seats, turnState, actorSeatId, card, abilityName, targetGroups, askTargetGroups } = ctx
  let { targetCardId, targetSeatId } = ctx
  let boastTarget = null
  let powerUpDividedEntries = null
  const isDividedPowerUp = abilityName === 'powerUp' && declaredTargets.length === 1
    && Number.isSafeInteger(declaredTargets[0]?.divideAmount) && declaredTargets[0].divideAmount > 0
  if (isDividedPowerUp) {
    const declared = declaredTargets[0]
    const totalDivide = declared.divideAmount
    const { cardId: _c, seatId: _s, minTargets: _min, maxTargets: _max, divideAmount: _da, divideAmongUpTo, ...reqs } = declared
    if ((askTargetGroups === true || targetGroups !== undefined) && targetCardId === undefined && targetSeatId === undefined) {
      if (askTargetGroups === true && targetGroups === undefined) {
        const offered = offerDeclaredTargets(seats, turnState, [declared], [],
          (entry) => isLegalTarget(seats, turnState, entry, actorSeatId, card), { object: 'ability', divideAmount: totalDivide })
        if (!offered.targets) {
          return { error: { ok: false, error: offered.error ?? 'Choose targets for this Power-up ability.', ...(offered.choice ? { targetGroupChoice: offered.choice } : {}) } }
        }
      }
    }
    const rawGroup = Array.isArray(targetGroups)
      ? (Array.isArray(targetGroups[0]) ? targetGroups[0] : Array.isArray(targetGroups[0]?.targets) ? targetGroups[0].targets : targetGroups)
      : (typeof targetCardId === 'string' ? [{ cardId: targetCardId, amount: totalDivide }]
        : Number.isSafeInteger(targetSeatId) ? [{ seatId: targetSeatId, amount: totalDivide }] : [])
    const entries = rawGroup.filter((e) => e && (typeof e.cardId === 'string' || Number.isSafeInteger(e.seatId)))
    if (entries.length === 0 && divideAmongUpTo !== true) {
      return { error: { ok: false, error: 'Choose at least one legal target for this Power-up ability.' } }
    }
    if (entries.length > (declared.maxTargets ?? totalDivide)) {
      return { error: { ok: false, error: `Choose at most ${declared.maxTargets ?? totalDivide} targets.` } }
    }
    const seenIds = new Set()
    let sum = 0
    const normalized = []
    for (const entry of entries) {
      const key = typeof entry.cardId === 'string' ? `card:${entry.cardId}` : `seat:${entry.seatId}`
      if (seenIds.has(key)) return { error: { ok: false, error: 'Choose distinct targets for this Power-up ability.' } }
      seenIds.add(key)
      const check = { ...reqs, ...(typeof entry.cardId === 'string' ? { cardId: entry.cardId } : { seatId: entry.seatId }) }
      if (!isLegalTarget(seats, turnState, check, actorSeatId, card)) {
        return { error: { ok: false, error: 'Choose legal targets for this Power-up ability.' } }
      }
      const amt = Number.isSafeInteger(entry.amount) ? entry.amount : (entries.length === 1 ? totalDivide : 1)
      if (!Number.isSafeInteger(amt) || amt < 1) return { error: { ok: false, error: 'Each divided target must receive at least 1.' } }
      sum += amt
      normalized.push({ ...check, amount: amt })
    }
    if (normalized.length > 0 && sum !== totalDivide) {
      return { error: { ok: false, error: `Divided amounts must total ${totalDivide}.` } }
    }
    powerUpDividedEntries = normalized
    return { targetCardId, targetSeatId, boastTarget, powerUpDividedEntries, isDividedPowerUp }
  }
  if (declaredTargets.length > 0 && (askTargetGroups === true || targetGroups !== undefined)
    && targetCardId === undefined && targetSeatId === undefined) {
    const offered = offerDeclaredTargets(seats, turnState, declaredTargets.map((declared) =>
      Number.isSafeInteger(declared.maxTargets) ? { ...declared, maxTargets: undefined } : declared), targetGroups ?? [],
    (declared) => isLegalTarget(seats, turnState, declared, actorSeatId, card), { object: 'ability' })
    if (!offered.targets) {
      return { error: { ok: false, error: offered.error ?? 'Choose the target of this ability.', ...(offered.choice ? { targetGroupChoice: offered.choice } : {}) } }
    }
    targetCardId = offered.targets.targetCardId
    targetSeatId = offered.targets.targetSeatId
  }
  if (declaredTargets.length > 0) {
    const [declared] = declaredTargets
    const { cardId: cardSlot, seatId: seatSlot, minTargets: upToMin, maxTargets: upToMax, ...requirements } = declared
    const upToOne = abilityName === 'powerUp' && upToMin === 0 && upToMax === 1
    const hasCard = typeof targetCardId === 'string' && targetCardId.length > 0 && targetCardId.length <= 64
    const hasSeat = Number.isSafeInteger(targetSeatId)
    const chosen = hasCard && !hasSeat && cardSlot === 'targetCard' ? { cardId: targetCardId }
      : hasSeat && !hasCard && seatSlot === 'targetSeat' ? { seatId: targetSeatId } : null
    const noneChosen = upToOne && !hasCard && !hasSeat
    if (!noneChosen && (declaredTargets.length !== 1 || declared.maxTargets !== undefined && !upToOne || !chosen
      || !isLegalTarget(seats, turnState, { ...requirements, ...chosen }, actorSeatId, card))) {
      return { error: { ok: false, error: `Choose a legal target for this ${ability.keyword ?? 'Boast'} ability.` } }
    }
    if (!noneChosen) boastTarget = { ...requirements, ...chosen }
  }
  return { targetCardId, targetSeatId, boastTarget, powerUpDividedEntries, isDividedPowerUp: false }
}

export function keywordManaRestrictions(ctx, characteristics) {
  const { card, seat, abilityName } = ctx
  if (abilityName === 'morph' || abilityName === 'disguise' || abilityName === 'turnFaceUp') {
    const isFaceDownCreature = isCreature(card, characteristics)
    const kinds = [
      'turn-face-up',
      ...(isFaceDownCreature ? ['turn-creature-face-up'] : []),
      ...(abilityName === 'morph' ? ['morph-cost'] : []),
      ...((abilityName === 'disguise' || abilityName === 'turnFaceUp') && card.isManifestedFaceDown === true && isFaceDownCreature
        ? ['turn-manifested-face-up'] : []),
    ]
    return [...kinds, ...Object.keys(seat?.restrictedManaCounters ?? {}).filter((restriction) =>
      (anyOfRestrictionParts(restriction) ?? []).some((part) => kinds.includes(part)))]
  }
  // B4: the keyword ability's name ("activate equip abilities", engine/mana-spend-kinds.mjs).
  return getActivatedAbilityManaRestrictions(card, characteristics, seat, { keywordAbility: abilityName })
}

export function payableHybridCost(ctx, cost) {
  const { seats, turnState, seat, card } = ctx
  return isHybridKeywordCost(cost)
    ? payHybridKeywordCost(cost, (fixed) => getManaPayment(seat, fixed,
      keywordManaRestrictions(ctx, deriveCardCharacteristics(card, turnState.continuousEffects ?? [], seats, turnState)),
      false, false, seats))?.cost ?? hybridCostCombinations(cost)[0]
    : cost
}

export function applyCommonKeywordCostModifiers(ctx, ability, initialCost, { isSpecialAction = false, targetCardId = ctx.targetCardId } = {}) {
  const { seats, turnState, actorSeatId, seat, card, sourceZone, abilityName } = ctx
  let activationCost = initialCost ?? {}
  if (Number.isSafeInteger(ability.genericCostReductionPerLegendary)
    && ability.genericCostReductionPerLegendary > 0) {
    const legendaryCreatures = seat.battlefieldCards.filter((permanent) => {
      const characteristics = deriveCardCharacteristics(permanent, turnState.continuousEffects ?? [], seats, turnState)
      return /\bLegendary\b/i.test(characteristics.typeLine.split('—', 1)[0])
        && isCreature(permanent, characteristics)
    }).length
    activationCost = {
      ...ability.manaCost,
      generic: Math.max(
        abilityName === 'equip' ? -999 : 0,
        (ability.manaCost.generic ?? 0) - legendaryCreatures * ability.genericCostReductionPerLegendary,
      ),
    }
  }
  let usedFirstReductions = []
  if (!isSpecialAction) {
    activationCost = { ...(activationCost ?? { generic: 0 }) }
    const costChangeResult = applyActivationCostChanges({
      seats,
      turnState,
      actorSeatId,
      card,
      sourceZone,
      ability,
      targetCardIds: typeof targetCardId === 'string' ? [targetCardId] : [],
      isManaAbility: false,
      manaCost: activationCost,
      getCardRuleDefinition,
    })
    usedFirstReductions = costChangeResult.usedFirstReductions ?? []
  }
  if (Number.isSafeInteger(ability.genericCostReductionIfHandSizeAtMost?.amount)
    && ability.genericCostReductionIfHandSizeAtMost.amount > 0
    && Number.isSafeInteger(ability.genericCostReductionIfHandSizeAtMost.handSizeAtMost)
    && (seat.handCards?.length ?? 0) <= ability.genericCostReductionIfHandSizeAtMost.handSizeAtMost) {
    activationCost = {
      ...activationCost,
      generic: Math.max(0, (activationCost.generic ?? 0) - ability.genericCostReductionIfHandSizeAtMost.amount),
    }
  }
  if (Number.isSafeInteger(ability.genericCostReductionIfMonarch)
    && ability.genericCostReductionIfMonarch > 0
    && turnState.monarchSeatId === actorSeatId) {
    activationCost = {
      ...activationCost,
      generic: Math.max(0, (activationCost.generic ?? 0) - ability.genericCostReductionIfMonarch),
    }
  }
  return { activationCost, usedFirstReductions }
}

const NEEDED_MANA_KEYS = ['generic', 'white', 'blue', 'black', 'red', 'green', 'colorless', 'snow']

function normalizeNeededManaCost(cost) {
  if (!cost || typeof cost !== 'object') return null
  const needed = {}
  let hasPositive = false
  for (const key of NEEDED_MANA_KEYS) {
    const amount = cost[key]
    if (Number.isSafeInteger(amount) && amount > 0) {
      needed[key] = amount
      hasPositive = true
    }
  }
  return hasPositive ? needed : null
}

export function resolveManaPayment(ctx, ability, activationCost, { allowZeroWithoutMana = false } = {}) {
  const { seats, turnState, seat, card } = ctx
  const hasPositiveManaCost = activationCost && typeof activationCost === 'object'
    && Object.values(activationCost).some((value) => Number.isSafeInteger(value) && value > 0)
  if (allowZeroWithoutMana && !hasPositiveManaCost) return { payment: {} }
  const abilitySourceCharacteristics = deriveCardCharacteristics(card, turnState.continuousEffects ?? [], seats, turnState)
  const abilityRestrictions = keywordManaRestrictions(ctx, abilitySourceCharacteristics)
  const payment = getManaPayment(
    seat,
    activationCost,
    abilityRestrictions,
    false,
    false,
    seats,
  )
  if (!payment) {
    const neededManaCost = normalizeNeededManaCost(activationCost)
    const applicableSpellRestrictions = Array.isArray(abilityRestrictions)
      ? abilityRestrictions.filter((restriction) => typeof restriction === 'string' && restriction.length > 0)
      : (typeof abilityRestrictions === 'string' && abilityRestrictions.length > 0 ? [abilityRestrictions] : [])
    const usableRestrictedMana = mergeUsableRestrictedMana({}, seat.restrictedManaCounters, abilityRestrictions)
    const hasUsableRestricted = Object.values(usableRestrictedMana).some((amount) => amount > 0)
    return {
      error: {
        ok: false,
        error: `You do not have enough mana to activate ${ability.keyword}.`,
        ...(neededManaCost ? { neededManaCost } : {}),
        ...(hasUsableRestricted ? { usableRestrictedMana } : {}),
        ...(applicableSpellRestrictions.length > 0 ? { applicableSpellRestrictions } : {}),
      },
    }
  }
  return { payment }
}

export function discardHandCardWithMadness(seats, turnState, seat, cardToDiscard) {
  const handIndex = seat.handCards.findIndex((item) => item.id === cardToDiscard.id)
  const [discardedCard] = seat.handCards.splice(handIndex, 1)
  seat.handCount = seat.handCards.length
  markCardDiscardedThisTurn(turnState, discardedCard.id)
  const hasMadness = cardHasEffectiveMadness(seats, turnState, seat, discardedCard)
  const madnessExile = hasMadness ? exileCardForMadness(seats, seat, discardedCard) : null
  if (!hasMadness) {
    putCardIntoGraveyard(seat, discardedCard, { from: 'hand', seats, turnState })
  }
  const discardEvent = {
    type: 'card-discarded',
    seatId: seat.id,
    cardId: discardedCard.id,
    cardName: discardedCard.name,
    ...(madnessExile?.madnessEventFields ?? {}),
  }
  return { discardedCard, hasMadness, destination: hasMadness ? 'exile' : 'graveyard', discardEvent }
}

export function exileGraveyardCard(seat, card) {
  const graveyardIndex = seat.graveyardCards.findIndex((item) => item.id === card.id)
  const [exiledCard] = seat.graveyardCards.splice(graveyardIndex, 1)
  seat.graveyardCount = seat.graveyardCards.length
  seat.exileCards ??= []
  seat.exileCards.push(exiledCard)
  seat.exileCount = seat.exileCards.length
  return exiledCard
}

export function finalizeStackActivation(ctx, ability, {
  targets = [],
  instructions,
  extraStackFields = {},
  payment,
  usedFirstReductions = [],
  onPlaced,
  triggerEvents = [],
  additionalCostMove,
  additionalCostMoves,
}) {
  const { seats, turnState, actorSeatId, seat, card, sourceZone, triggerDefinitions } = ctx
  const response = putObjectOnStack(seats, turnState, actorSeatId, {
    kind: 'activatedAbility',
    sourceZone,
    controllerSeatId: actorSeatId,
    ownerSeatId: Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : actorSeatId,
    sourceCardId: card.id,
    cardSnapshot: card,
    label: `${card.name}'s ${ability.keyword}`,
    targets,
    instructions,
    ...extraStackFields,
  })
  if (!response.ok) return response
  if (usedFirstReductions?.length) {
    recordFirstActivationReductions(turnState, usedFirstReductions)
  }
  if (sourceZone === 'battlefield') recordPermanentActivatedThisTurn(turnState, card)
  seat.manaCounters ??= { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  spendManaPayment(seat, payment)
  if (ability.tapSource) card.rotation = 90
  const postResult = onPlaced ? onPlaced(response.stackObject) : null
  if (postResult?.ok === false) return postResult
  const finalEvents = [
    ...triggerEvents,
    ...(postResult?.events ?? []),
  ]
  if (sourceZone === 'graveyard') {
    recordActivatedAbilityFromGraveyard(turnState, actorSeatId)
  }
  const queuedTriggerCount = finalEvents.length > 0
    ? queueTriggeredAbilities(seats, turnState, finalEvents, triggerDefinitions)
    : 0
  const finalMove = postResult?.additionalCostMove ?? additionalCostMove
  const finalMoves = postResult?.additionalCostMoves ?? additionalCostMoves
  return {
    ok: true,
    stackObject: response.stackObject,
    cardName: card.name,
    ability: ability.keyword,
    queuedTriggerCount,
    events: finalEvents,
    ...(finalMove ? { additionalCostMove: finalMove } : {}),
    ...(finalMoves ? { additionalCostMoves: finalMoves } : {}),
    ...(seat.pendingMadness ? { pendingMadness: seat.pendingMadness } : {}),
  }
}
