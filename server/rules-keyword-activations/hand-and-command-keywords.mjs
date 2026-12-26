import { movePermanentForRules } from '../rules-state/rules-zone-moves.mjs'
import { deriveCardCharacteristics, findBattlefieldCard, hasCreatureSubtype, hasLostAllAbilities, isCreature } from '../rules-characteristics.mjs'
import { activeRuleList, ruleOfActive } from '../engine/card-definition.mjs'
import { getManaPayment, spendManaPayment } from '../rules-mana.mjs'
import { destroyLandAndSearchProgram, plusOneCountersProgram, searchLibraryProgram } from '../engine/common-programs.mjs'
import { cardHasRule, getCardSpell, getPlayerStatics } from '../card-rules.mjs'
import { isValidRuleInstruction } from '../rules-instructions.mjs'
import { handForetellGrant, preferredCost, reducedSpecialActionCost, specialActionStatics, wholeCardManaCost } from '../engine/exile-and-escape-helpers.mjs'
import { putObjectOnStack, queueTriggeredAbilities, resolveInstructionTemplate } from '../rules-stack.mjs'
import { reducedNinjutsuCost } from '../engine/keyword-action-costs.mjs'
import { isFirstForetellFree, markForetoldThisTurn } from '../engine/domains/mana-rules.mjs'
import { payCostParts, validateCostPayment } from '../engine/costs.mjs'
import { inferTargetsFromInstructions, isLegalTarget } from '../rules-targeting.mjs'
import {
  applyCommonKeywordCostModifiers,
  discardHandCardWithMadness,
  finalizeStackActivation,
  keywordManaRestrictions,
  payableHybridCost,
  rejectUnexpectedTargetAndX,
  resolveManaPayment,
  resolveSingleDeclaredTarget,
  validateBaseAbilityAccess,
  validateTargetProtections,
} from './shared.mjs'

function activateReinforce(ctx) {
  const { seats, turnState, actorSeatId, seat, card, keywordAbilities, targetCardId } = ctx
  const ability = keywordAbilities?.reinforce
  const baseErr = validateBaseAbilityAccess(ctx, ability)
  if (baseErr) return baseErr
  if (!Number.isSafeInteger(ability.amount) || ability.amount < 0 || ability.amount > 999) {
    return { ok: false, error: `${card.name} needs a structured ${ability.keyword} value.` }
  }
  if (!ability.manaCost) return { ok: false, error: `${card.name} needs a structured ${ability.keyword} cost.` }
  const xErr = rejectUnexpectedTargetAndX(ctx, ability, { allowTarget: true })
  if (xErr) return xErr
  if (typeof targetCardId !== 'string' || targetCardId.length === 0 || targetCardId.length > 64) {
    return { ok: false, error: `Choose a creature to target with ${ability.keyword}.` }
  }
  const target = findBattlefieldCard(seats, targetCardId)
  const characteristics = target ? deriveCardCharacteristics(target.card, turnState.continuousEffects ?? [], seats, turnState) : null
  if (!target || !isCreature(target.card, characteristics)) {
    return { ok: false, error: 'The target must be a creature on the battlefield.' }
  }
  const protErr = validateTargetProtections(ctx, target, characteristics)
  if (protErr) return protErr
  const { activationCost, usedFirstReductions } = applyCommonKeywordCostModifiers(ctx, ability, payableHybridCost(ctx, ability.manaCost))
  const { payment, error } = resolveManaPayment(ctx, ability, activationCost)
  if (error) return error
  return finalizeStackActivation(ctx, ability, {
    targets: [{ cardId: targetCardId }],
    instructions: [plusOneCountersProgram(targetCardId, ability.amount, { toTarget: true })],
    payment,
    usedFirstReductions,
    onPlaced: (stackObject) => {
      const { destination, discardEvent } = discardHandCardWithMadness(seats, turnState, seat, card)
      return {
        additionalCostMove: { source: 'hand', destination },
        events: [discardEvent, { type: 'ability-targeted', cardId: card.id, seatId: actorSeatId, targetCardId, stackObjectId: stackObject.id }],
      }
    },
  })
}

function activateTransmute(ctx) {
  const { seats, turnState, actorSeatId, seat, card, keywordAbilities } = ctx
  const ability = keywordAbilities?.transmute
  const baseErr = validateBaseAbilityAccess(ctx, ability)
  if (baseErr) return baseErr
  if (!ability.manaCost) return { ok: false, error: `${card.name} needs a structured ${ability.keyword} cost.` }
  if (!Number.isSafeInteger(card.cmc) || card.cmc < 0) {
    return { ok: false, error: `${card.name} needs a structured mana value for ${ability.keyword}.` }
  }
  const extraErr = rejectUnexpectedTargetAndX(ctx, ability)
  if (extraErr) return extraErr
  const { activationCost, usedFirstReductions } = applyCommonKeywordCostModifiers(ctx, ability, payableHybridCost(ctx, ability.manaCost))
  const { payment, error } = resolveManaPayment(ctx, ability, activationCost)
  if (error) return error
  return finalizeStackActivation(ctx, ability, {
    instructions: [searchLibraryProgram({
      seatId: actorSeatId,
      searchKind: 'mana-value',
      searchValue: String(card.cmc),
      searchLabel: `a card with mana value ${card.cmc}`,
      keyword: 'Transmute',
      reveal: true,
    })],
    payment,
    usedFirstReductions,
    onPlaced: () => {
      const { destination, discardEvent } = discardHandCardWithMadness(seats, turnState, seat, card)
      return { additionalCostMove: { source: 'hand', destination }, events: [discardEvent] }
    },
  })
}

function activateChannel(ctx) {
  const { seats, turnState, actorSeatId, seat, card, keywordAbilities, targetCardId } = ctx
  const ability = keywordAbilities?.channel
  const baseErr = validateBaseAbilityAccess(ctx, ability)
  if (baseErr) return baseErr
  if (!ability.manaCost) return { ok: false, error: `${card.name} needs a structured ${ability.keyword} cost.` }
  const targetsChannelPermanent = typeof ability.targetFilter === 'string'
  const extraErr = rejectUnexpectedTargetAndX(ctx, ability, { allowTarget: targetsChannelPermanent })
  if (extraErr) return extraErr
  if (targetsChannelPermanent) {
    if (typeof targetCardId !== 'string' || targetCardId.length === 0 || targetCardId.length > 64) {
      return { ok: false, error: `Choose a creature to target with ${ability.keyword}.` }
    }
    const target = findBattlefieldCard(seats, targetCardId)
    const characteristics = target ? deriveCardCharacteristics(target.card, turnState.continuousEffects ?? [], seats, turnState) : null
    const channelTargetLegal = isLegalTarget(seats, turnState, {
      cardId: targetCardId,
      requirePermanent: true,
      ...(ability.targetController === 'opponent' ? { requireOpponentControlled: true } : {}),
      ...(ability.targetFilter === 'artifactOrEnchantmentOrNonbasicLand' ? { requireArtifactOrEnchantmentOrNonbasicLand: true } : {}),
      ...(ability.targetFilter === 'attackingOrBlockingCreature' ? { requireCreature: true, requireAttackingOrBlocking: true } : {}),
      ...(ability.targetFilter === 'artifactCreatureEnchantmentPlaneswalker' ? { requireArtifactCreatureEnchantmentPlaneswalker: true } : {}),
    }, actorSeatId, card)
    if (!target || !channelTargetLegal) {
      return {
        ok: false,
        error: ability.targetFilter === 'attackingOrBlockingCreature'
          ? 'Choose an attacking or blocking creature.'
          : ability.targetFilter === 'artifactCreatureEnchantmentPlaneswalker'
            ? 'Choose an artifact, creature, enchantment, or planeswalker.'
            : 'Choose an artifact, enchantment, or nonbasic land an opponent controls.',
      }
    }
    const protErr = validateTargetProtections(ctx, target, characteristics)
    if (protErr) return protErr
  }
  const { activationCost, usedFirstReductions } = applyCommonKeywordCostModifiers(ctx, ability, payableHybridCost(ctx, ability.manaCost))
  const { payment, error } = resolveManaPayment(ctx, ability, activationCost)
  if (error) return error
  const instructions = Array.isArray(ability.instructions)
    ? ability.instructions.map((instruction) => resolveInstructionTemplate(instruction, actorSeatId, undefined, {}, targetCardId))
    : [destroyLandAndSearchProgram({
      targetCardId,
      targetFilter: ability.targetFilter,
      searchKind: ability.channelSearchKind,
      searchValue: ability.channelSearchValue,
      searchLabel: ability.channelSearchLabel,
      destination: ability.channelDestination,
    })]
  if (!instructions.every(isValidRuleInstruction)) {
    return { ok: false, error: `${card.name} has an invalid Channel effect definition.` }
  }
  const targets = targetsChannelPermanent ? [{
    cardId: targetCardId,
    requirePermanent: true,
    ...(ability.targetController === 'opponent' ? { requireOpponentControlled: true } : {}),
    ...(ability.targetFilter === 'artifactOrEnchantmentOrNonbasicLand' ? { requireArtifactOrEnchantmentOrNonbasicLand: true } : {}),
    ...(ability.targetFilter === 'attackingOrBlockingCreature' ? { requireCreature: true, requireAttackingOrBlocking: true } : {}),
    ...(ability.targetFilter === 'artifactCreatureEnchantmentPlaneswalker' ? { requireArtifactCreatureEnchantmentPlaneswalker: true } : {}),
  }] : []
  return finalizeStackActivation(ctx, ability, {
    targets,
    instructions,
    payment,
    usedFirstReductions,
    onPlaced: (stackObject) => {
      const { destination, discardEvent } = discardHandCardWithMadness(seats, turnState, seat, card)
      return {
        additionalCostMove: { source: 'hand', destination },
        events: [
          discardEvent,
          ...(targetsChannelPermanent
            ? [{ type: 'ability-targeted', cardId: card.id, seatId: actorSeatId, targetCardId, stackObjectId: stackObject.id }]
            : []),
        ],
      }
    },
  })
}

function activateNinjutsu(ctx) {
  const { seats, turnState, actorSeatId, seat, card, keywordAbilities, abilityName, targetCardId, triggerDefinitions } = ctx
  const ability = keywordAbilities?.[abilityName]
  const baseErr = validateBaseAbilityAccess(ctx, ability)
  if (baseErr) return baseErr
  if (!ability.manaCost) return { ok: false, error: `${card.name} needs a structured ${ability.keyword} cost.` }
  const xErr = rejectUnexpectedTargetAndX(ctx, ability, { allowTarget: true })
  if (xErr) return xErr
  if (typeof targetCardId !== 'string' || targetCardId.length === 0 || targetCardId.length > 64) {
    return { ok: false, error: `Choose a creature to target with ${ability.keyword}.` }
  }
  const target = findBattlefieldCard(seats, targetCardId)
  const characteristics = target ? deriveCardCharacteristics(target.card, turnState.continuousEffects ?? [], seats, turnState) : null
  if (!target || !isCreature(target.card, characteristics)) {
    return { ok: false, error: 'The target must be a creature on the battlefield.' }
  }
  const attack = (turnState.attackers ?? []).find((item) => item.cardId === target.card.id)
  const isBlocked = (turnState.blockers ?? []).some((item) => item.attackerId === target.card.id) || attack?.remainsBlocked === true
  const combatStep = ['declareBlockers', 'firstStrikeDamage', 'combatDamage', 'endOfCombat'].includes(turnState.step)
  if (!combatStep || turnState.attackersFinalized !== true
    || (turnState.step === 'declareBlockers' && turnState.blockersFinalized !== true)
    || !attack || isBlocked || target.seat.id !== actorSeatId) {
    return { ok: false, error: 'Ninjutsu requires an unblocked creature you control during combat.' }
  }
  if (typeof ability.returnSubtype === 'string' && ability.returnSubtype.length > 0
    && !hasCreatureSubtype(target.card, ability.returnSubtype, characteristics)) {
    return { ok: false, error: `${card.name} requires returning an unblocked attacking ${ability.returnSubtype} you control.` }
  }
  let { activationCost } = applyCommonKeywordCostModifiers(ctx, ability, payableHybridCost(ctx, ability.manaCost))
  const costs = [activationCost, ...(abilityName === 'ninjutsu' ? ability.otherManaCosts ?? [] : [])]
    .map((cost) => reducedNinjutsuCost(seats, actorSeatId, cost, ruleOfActive(seats, turnState, 'keywordActionCostRules')))
  activationCost = costs.find((cost) => getManaPayment(seat, cost,
    keywordManaRestrictions(ctx, deriveCardCharacteristics(card, turnState.continuousEffects ?? [], seats, turnState)), false, false, seats)) ?? costs[0]
  const { payment, error } = resolveManaPayment(ctx, ability, activationCost)
  if (error) return error
  const ownerSeatId = Number.isSafeInteger(target.card.ownerSeatId) ? target.card.ownerSeatId : target.seat.id
  const owner = seats.find((item) => item.id === ownerSeatId)
  const isCommanderZoneNinjutsu = abilityName === 'commanderNinjutsu'
    && (seat.commanderCard?.id === card.id || seat.partnerCommanderCard?.id === card.id)
  if ((!seat.handCards.some((item) => item.id === card.id) && !isCommanderZoneNinjutsu)
    || !owner || !attack) {
    return { ok: false, error: 'The Ninjutsu card or unblocked attacker is no longer available.' }
  }
  const response = putObjectOnStack(seats, turnState, actorSeatId, {
    kind: 'activatedAbility',
    sourceZone: abilityName === 'commanderNinjutsu' && !seat.handCards.some((item) => item.id === card.id) ? 'command' : 'hand',
    controllerSeatId: actorSeatId,
    ownerSeatId: actorSeatId,
    sourceCardId: card.id,
    cardSnapshot: card,
    label: `${card.name}'s ${ability.abilityLabel ?? ability.keyword}`,
    instructions: [{ type: 'effectProgram', program: [{ op: 'mark', mark: 'ninjutsuCreatureEntered', card: card.id,
      data: { defenderSeatId: attack.defenderSeatId, ...(attack.defenderCardId ? { defenderCardId: attack.defenderCardId } : {}),
        x: target.card.x, y: target.card.y,
        ...(abilityName === 'commanderNinjutsu' ? { fromCommander: true } : {}) } }] }],
  })
  if (!response.ok) return response
  spendManaPayment(seat, payment)
  const returnEvents = []
  const returnError = movePermanentForRules(seats, turnState, { controllerSeatId: actorSeatId, sourceCardId: card.id }, target,
    deriveCardCharacteristics(target.card, turnState.continuousEffects ?? [], seats, turnState), 'returnCreature', { reportDestination: true }, returnEvents)
  if (returnError) return { ok: false, error: returnError }
  turnState.attackers = (turnState.attackers ?? []).filter((item) => item.cardId !== target.card.id)
  turnState.blockers = (turnState.blockers ?? []).filter((item) => item.attackerId !== target.card.id)
  turnState.passedPrioritySeatIds = []
  queueTriggeredAbilities(seats, turnState, [...returnEvents, { type: 'activated-ability-activated', cardId: card.id, sourceCardId: card.id, seatId: actorSeatId,
    sourceControllerSeatId: actorSeatId, isManaAbility: false, isLoyaltyAbility: false, isNinjutsuAbility: true, hasTapCost: false }], triggerDefinitions)
  return {
    ok: true,
    cardName: card.name,
    ability: ability.keyword,
    stackObject: response.stackObject,
    additionalCostMoves: [{ cardName: target.card.name, source: 'battlefield', destination: 'hand' }],
  }
}

function activateForetell(ctx) {
  const { seats, turnState, actorSeatId, seat, card, keywordAbilities, triggerDefinitions } = ctx
  let ability = keywordAbilities?.foretell
  const grantedForetell = !ability && seat.handCards?.some((item) => item.id === card.id)
    ? handForetellGrant(getPlayerStatics(seats, turnState, actorSeatId), card) : null
  if (grantedForetell) ability = { keyword: 'Foretell', sourceZone: 'hand', manaCost: { generic: 2 } }
  const baseErr = validateBaseAbilityAccess(ctx, ability)
  if (baseErr) return baseErr
  if (turnState.activeSeatId !== actorSeatId
    && !specialActionStatics(getPlayerStatics(seats, turnState, actorSeatId), 'foretell').some((entry) => entry.anyTurn === true)) {
    return { ok: false, error: 'Foretell can only be used during your turn.' }
  }
  if (!ability.manaCost) return { ok: false, error: `${card.name} needs a structured ${ability.keyword} cost.` }
  const extraErr = rejectUnexpectedTargetAndX(ctx, ability)
  if (extraErr) return extraErr
  let { activationCost } = applyCommonKeywordCostModifiers(ctx, ability, payableHybridCost(ctx, ability.manaCost), { isSpecialAction: true })
  activationCost = reducedSpecialActionCost(activationCost, specialActionStatics(getPlayerStatics(seats, turnState, actorSeatId), 'foretell'))
  if (isFirstForetellFree(seats, turnState, actorSeatId, cardHasRule, hasLostAllAbilities)) {
    activationCost = { generic: 0 }
  }
  const { payment, error } = resolveManaPayment(ctx, ability, activationCost)
  if (error) return error
  const handIndex = seat.handCards.findIndex((item) => item.id === card.id)
  if (handIndex < 0) return { ok: false, error: 'The Foretell card is no longer in your hand.' }
  spendManaPayment(seat, payment)
  seat.handCards.splice(handIndex, 1)
  seat.handCount = seat.handCards.length
  card.isForetoldFaceDown = true
  card.foretoldTurnNumber = turnState.turnNumber
  card.foretoldBySeatId = actorSeatId
  if (grantedForetell) card.foretoldCostReduction = grantedForetell.costReduction
  seat.exileCards ??= []
  seat.exileCards.push(card)
  seat.exileCount = seat.exileCards.length
  turnState.passedPrioritySeatIds = []
  markForetoldThisTurn(turnState, actorSeatId)
  const queuedTriggerCount = queueTriggeredAbilities(seats, turnState, [
    { type: 'card-foretold', cardId: card.id, seatId: actorSeatId },
    { type: 'card-exiled', cardId: card.id, cardName: card.name, seatId: actorSeatId, from: 'hand' },
  ], triggerDefinitions)
  return {
    ok: true,
    cardName: card.name,
    ability: ability.keyword,
    additionalCostMove: { source: 'hand', destination: 'exile' },
    ...(queuedTriggerCount > 0 ? { queuedTriggerCount } : {}),
  }
}

function activatePlot(ctx) {
  const { seats, turnState, actorSeatId, seat, card, keywordAbilities, sourceZone, triggerDefinitions } = ctx
  let ability = keywordAbilities?.plot
  const plotFromLibraryTop = seat.mainDeck?.at(-1)?.id === card.id
  if (plotFromLibraryTop) {
    const printedCost = wholeCardManaCost([getCardSpell(card)?.cost, getCardSpell(card, 1)?.cost])
    const plotCosts = [...(printedCost ? [{ manaCost: printedCost }] : []),
      ...(ability?.manaCost ? [{ manaCost: ability.manaCost }] : [])]
    if (plotCosts.length === 0) return { ok: false, error: `${card.name} has no mana cost and can't be plotted.` }
    ability = { keyword: 'Plot', sourceZone, sorcerySpeed: true,
      manaCost: preferredCost(plotCosts, (cost) => Boolean(getManaPayment(seat, cost, undefined, false, false, seats))).manaCost }
  }
  const baseErr = validateBaseAbilityAccess(ctx, ability)
  if (baseErr) return baseErr
  if (!ability.manaCost) return { ok: false, error: `${card.name} needs a structured ${ability.keyword} cost.` }
  const extraErr = rejectUnexpectedTargetAndX(ctx, ability)
  if (extraErr) return extraErr
  let { activationCost } = applyCommonKeywordCostModifiers(ctx, ability, payableHybridCost(ctx, ability.manaCost), { isSpecialAction: true })
  if (!plotFromLibraryTop) {
    activationCost = reducedSpecialActionCost(activationCost, specialActionStatics(getPlayerStatics(seats, turnState, actorSeatId), 'plot'))
  }
  const { payment, error } = resolveManaPayment(ctx, ability, activationCost)
  if (error) return error
  const handIndex = seat.handCards.findIndex((item) => item.id === card.id)
  if (handIndex < 0 && !plotFromLibraryTop) return { ok: false, error: 'The Plot card is no longer in your hand.' }
  spendManaPayment(seat, payment)
  if (plotFromLibraryTop) {
    seat.mainDeck.pop()
    seat.deckCount = seat.mainDeck.length
  } else {
    seat.handCards.splice(handIndex, 1)
    seat.handCount = seat.handCards.length
  }
  card.landImpulsePermission = { controllerSeatId: actorSeatId, sourceCardId: card.id, kind: 'castNonland', duration: 'game', free: true,
    plotted: true, grantedAtTurnNumber: turnState.turnNumber }
  seat.exileCards ??= []
  seat.exileCards.push(card)
  seat.exileCount = seat.exileCards.length
  turnState.passedPrioritySeatIds = []
  const queuedTriggerCount = queueTriggeredAbilities(seats, turnState, [{ type: 'card-plotted', cardId: card.id, seatId: actorSeatId }], triggerDefinitions)
  return {
    ok: true,
    cardName: card.name,
    ability: ability.keyword,
    additionalCostMove: { source: 'hand', destination: 'exile' },
    ...(queuedTriggerCount > 0 ? { queuedTriggerCount } : {}),
  }
}

function activateSuspend(ctx) {
  const { turnState, actorSeatId, seat, card, keywordAbilities, exhaustXValue } = ctx
  const ability = keywordAbilities?.suspend
  const baseErr = validateBaseAbilityAccess(ctx, ability)
  if (baseErr) return baseErr
  if (!getCardSpell(card)
    || (ability.amountX !== true && (!Number.isSafeInteger(ability.amount) || ability.amount < 1 || ability.amount > 999))) {
    return { ok: false, error: `${card.name} needs a supported Suspend definition.` }
  }
  if (!ability.manaCost) return { ok: false, error: `${card.name} needs a structured ${ability.keyword} cost.` }
  const extraErr = rejectUnexpectedTargetAndX(ctx, ability, { allowX: ability.amountX === true })
  if (extraErr) return extraErr
  let activationCost = payableHybridCost(ctx, ability.manaCost)
  let suspendAmount = ability.amount
  if (ability.amountX === true) {
    if (!Number.isSafeInteger(exhaustXValue) || exhaustXValue < 1 || exhaustXValue > 99) {
      return { ok: false, error: 'Choose X for Suspend X (X can\'t be 0).' }
    }
    suspendAmount = exhaustXValue
    activationCost = { ...activationCost, generic: (activationCost.generic ?? 0) + exhaustXValue }
  }
  ;({ activationCost } = applyCommonKeywordCostModifiers(ctx, ability, activationCost, { isSpecialAction: true }))
  const { payment, error } = resolveManaPayment(ctx, ability, activationCost)
  if (error) return error
  const handIndex = seat.handCards.findIndex((item) => item.id === card.id)
  if (handIndex < 0) return { ok: false, error: 'The Suspend card is no longer in your hand.' }
  spendManaPayment(seat, payment)
  seat.handCards.splice(handIndex, 1)
  seat.handCount = seat.handCards.length
  card.suspendInExile = true
  card.suspendControllerSeatId = actorSeatId
  card.suspendReadyToCast = false
  card.timeCounters = suspendAmount
  seat.exileCards ??= []
  seat.exileCards.push(card)
  seat.exileCount = seat.exileCards.length
  turnState.passedPrioritySeatIds = []
  return {
    ok: true,
    cardName: card.name,
    ability: ability.keyword,
    additionalCostMove: { source: 'hand', destination: 'exile' },
  }
}

function activateAugment(ctx) {
  const { seats, turnState, actorSeatId, seat, card, keywordAbilities, sourceZone, targetCardId, triggerDefinitions } = ctx
  const ability = keywordAbilities?.augment
  const baseErr = validateBaseAbilityAccess(ctx, ability)
  if (baseErr) return baseErr
  if (!ability.manaCost) return { ok: false, error: `${card.name} needs a structured ${ability.keyword} cost.` }
  const xErr = rejectUnexpectedTargetAndX(ctx, ability, { allowTarget: true })
  if (xErr) return xErr
  if (typeof targetCardId !== 'string' || targetCardId.length === 0 || targetCardId.length > 64) {
    return { ok: false, error: `Choose a creature to target with ${ability.keyword}.` }
  }
  const target = findBattlefieldCard(seats, targetCardId)
  const characteristics = target ? deriveCardCharacteristics(target.card, turnState.continuousEffects ?? [], seats, turnState) : null
  if (!target || !isCreature(target.card, characteristics)) {
    return { ok: false, error: 'The target must be a creature on the battlefield.' }
  }
  if (target.seat.id !== actorSeatId || !hasCreatureSubtype(target.card, 'Host', characteristics)) {
    return { ok: false, error: 'Augment must target a Host creature you control.' }
  }
  const protErr = validateTargetProtections(ctx, target, characteristics)
  if (protErr) return protErr
  const { activationCost } = applyCommonKeywordCostModifiers(ctx, ability, payableHybridCost(ctx, ability.manaCost))
  const { payment, error } = resolveManaPayment(ctx, ability, activationCost)
  if (error) return error
  const response = putObjectOnStack(seats, turnState, actorSeatId, {
    kind: 'activatedAbility',
    sourceZone: 'hand',
    controllerSeatId: actorSeatId,
    ownerSeatId: actorSeatId,
    sourceCardId: card.id,
    cardSnapshot: card,
    augmentFromHand: true,
    label: `${card.name}'s Augment`,
    targets: [{ cardId: targetCardId, requireHost: true }],
    instructions: [{ type: 'effectProgram', targetCardId, targets: [{ cardId: 'targetCard', requireHost: true }],
      program: [{ op: 'mark', mark: 'augmentedHost', card: { slot: 'targetCardId' } }] }],
  })
  if (!response.ok) return response
  spendManaPayment(seat, payment)
  const handIndex = seat.handCards.findIndex((item) => item.id === card.id)
  seat.handCards.splice(handIndex, 1)
  seat.handCount = seat.handCards.length
  const queuedTriggerCount = queueTriggeredAbilities(seats, turnState, [{
    type: 'ability-targeted',
    cardId: card.id,
    seatId: actorSeatId,
    targetCardId,
    stackObjectId: response.stackObject.id,
  }], triggerDefinitions)
  turnState.passedPrioritySeatIds = []
  return {
    ok: true,
    stackObject: response.stackObject,
    cardName: card.name,
    ability: ability.keyword,
    sourceZone,
    queuedTriggerCount,
  }
}

function activateForecast(ctx) {
  const { seats, turnState, actorSeatId, card, keywordAbilities, costCardIds } = ctx
  if (card.forecastUsedTurnNumber === turnState.turnNumber) {
    return { ok: false, error: 'This card has already used Forecast this turn.' }
  }
  const ability = keywordAbilities?.forecast
  const baseErr = validateBaseAbilityAccess(ctx, ability)
  if (baseErr) return baseErr
  if (turnState.activeSeatId !== actorSeatId || turnState.step !== 'upkeep') {
    return { ok: false, error: 'Forecast can only be activated during your upkeep.' }
  }
  if (!Array.isArray(ability.instructions) || ability.instructions.length === 0
    || ability.instructions.length > 32
    || !ability.instructions.every(isValidRuleInstruction)
    || ![undefined, 'creature'].includes(ability.targetKind)
    || (ability.requiresUntappedTarget !== undefined
      && (ability.requiresUntappedTarget !== true || ability.targetKind !== 'creature'))) {
    return { ok: false, error: `${card.name} needs a supported Forecast effect definition.` }
  }
  if (!ability.manaCost) return { ok: false, error: `${card.name} needs a structured ${ability.keyword} cost.` }
  const declaredTargets = ability.targetKind === undefined ? inferTargetsFromInstructions(ability.instructions) : []
  const declaredResult = resolveSingleDeclaredTarget(ctx, ability, declaredTargets)
  if (declaredResult.error) return declaredResult.error
  const { targetCardId, targetSeatId, boastTarget } = declaredResult
  const targetsCreature = ability.targetKind === 'creature'
  const extraErr = rejectUnexpectedTargetAndX({ ...ctx, targetCardId }, ability, { allowTarget: targetsCreature || Boolean(boastTarget) })
  if (extraErr) return extraErr
  if (targetsCreature) {
    if (typeof targetCardId !== 'string' || targetCardId.length === 0 || targetCardId.length > 64) {
      return { ok: false, error: `Choose a creature to target with ${ability.keyword}.` }
    }
    const target = findBattlefieldCard(seats, targetCardId)
    const characteristics = target ? deriveCardCharacteristics(target.card, turnState.continuousEffects ?? [], seats, turnState) : null
    if (!target || !isCreature(target.card, characteristics)) {
      return { ok: false, error: 'The target must be a creature on the battlefield.' }
    }
    if (ability.requiresUntappedTarget === true && (target.card.rotation ?? 0) !== 0) {
      return { ok: false, error: `${ability.keyword} requires an untapped creature target.` }
    }
    const protErr = validateTargetProtections(ctx, target, characteristics)
    if (protErr) return protErr
  }
  const forecastCostParts = Array.isArray(ability.costParts) ? ability.costParts : []
  const forecastPayments = forecastCostParts.length > 0 && Array.isArray(costCardIds) && costCardIds.length > 0
    ? (typeof costCardIds[0] === 'string' ? [{ cardIds: costCardIds }] : costCardIds)
    : []
  if (forecastCostParts.length > 0) {
    const fcErr = validateCostPayment(seats, turnState, actorSeatId, card.id, forecastCostParts, forecastPayments)
    if (fcErr) return { ok: false, error: fcErr }
  }
  const { activationCost, usedFirstReductions } = applyCommonKeywordCostModifiers(ctx, ability, payableHybridCost(ctx, ability.manaCost), { targetCardId })
  const { payment, error } = resolveManaPayment(ctx, ability, activationCost, { allowZeroWithoutMana: forecastCostParts.length > 0 })
  if (error) return error
  const instructions = ability.instructions.map((instruction) =>
    resolveInstructionTemplate(instruction, actorSeatId, undefined, { cardId: card.id }, targetCardId, undefined))
  if (!instructions.every(isValidRuleInstruction)) {
    return { ok: false, error: `${card.name} has an invalid Forecast effect definition.` }
  }
  const inferredTargets = inferTargetsFromInstructions(instructions)
  if (ability.targetKind === 'creature' || boastTarget
    ? inferredTargets.length !== 1 || inferredTargets[0].cardId !== targetCardId
    : inferredTargets.length > 0) {
    return { ok: false, error: `${card.name} has an invalid Forecast target definition.` }
  }
  const targets = targetsCreature
    ? [{ cardId: targetCardId, ...(ability.requiresUntappedTarget === true ? { requireUntapped: true } : {}) }]
    : boastTarget ? [boastTarget] : []
  return finalizeStackActivation(ctx, ability, {
    targets,
    instructions,
    payment,
    usedFirstReductions,
    onPlaced: (stackObject) => {
      card.forecastUsedTurnNumber = turnState.turnNumber
      const events = []
      if (forecastCostParts.length > 0) {
        const paid = payCostParts(seats, turnState, actorSeatId, card.id, forecastCostParts, forecastPayments)
        events.push(...paid.events)
      }
      if (targetsCreature) {
        events.push({
          type: 'ability-targeted',
          cardId: card.id,
          seatId: actorSeatId,
          targetCardId,
          ...(Number.isSafeInteger(targetSeatId) ? { targetSeatId } : {}),
          stackObjectId: stackObject.id,
        })
      }
      return { events }
    },
  })
}

export const HAND_AND_COMMAND_KEYWORD_HANDLERS = {
  reinforce: activateReinforce,
  transmute: activateTransmute,
  channel: activateChannel,
  ninjutsu: activateNinjutsu,
  commanderNinjutsu: activateNinjutsu,
  foretell: activateForetell,
  plot: activatePlot,
  suspend: activateSuspend,
  augment: activateAugment,
  forecast: activateForecast,
}
