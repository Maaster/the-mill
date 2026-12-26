import { attackedThisTurn } from '../../shared/attacked-key.ts'
import { deriveCardCharacteristics, findBattlefieldCard, hasLostAllAbilities, isCreature } from '../rules-characteristics.mjs'
import { ruleOfActive } from '../engine/card-definition.mjs'
import { clearCardAttachments, countBattlefieldExit, exilePermanentForRules, sacrificePermanentForRules } from '../rules-state.mjs'
import { spendManaPayment } from '../rules-mana.mjs'
import { getAdditionalPlusOneCounters } from '../rules-state/counter-replacements.mjs'
import { adaptProgram, craftProgram, craftReturnProgram, levelUpProgram, monstrosityProgram } from '../engine/spell-cast-helpers.mjs'

import { morphCostPartsPayment } from '../engine/costs.mjs'
import { drawProgram, plusOneCountersProgram, regenerateProgram, searchLibraryProgram } from '../engine/common-programs.mjs'
import { cardHasRule, getCardRuleDefinition, getCardSpell, getPlayerStatics, getSpecializeFaceIndex, refreshBattlefieldRuleEffects } from '../card-rules.mjs'
import { selectCraftMaterials } from '../engine/craft.mjs'
import { isValidRuleInstruction } from '../rules-instructions.mjs'
import { evaluateQuantity } from '../engine/quantities.mjs'
import { putObjectOnStack, queueTriggeredAbilities, resolveInstructionTemplate } from '../rules-stack.mjs'
import { exhaustReusable, powerUpActivationCost, powerUpAvailable, recordExhaustActivated, recordPowerUpUse, reducedExhaustCost } from '../engine/keyword-action-costs.mjs'
import { hasStationUsingToughness } from '../engine/domains/combat-statics.mjs'
import { applyManaGenericReduction, countBlackManaSymbols, getBoastCostReduction } from '../engine/domains/ability-grants-and-emblems.mjs'
import { applyTurnedFaceUpCounters } from '../engine/divided-and-entry-counters.mjs'
import { inferTargetsFromInstructions, isLegalTarget } from '../rules-targeting.mjs'
import {
  applyCommonKeywordCostModifiers,
  discardHandCardWithMadness,
  finalizeStackActivation,
  payableHybridCost,
  rejectUnexpectedTargetAndX,
  resolveManaPayment,
  resolveSingleDeclaredTarget,
  validateBaseAbilityAccess,
} from './shared.mjs'

function getPowerUpActivationCost(abilityCost, permanentCost) {
  const cost = { ...abilityCost, ...(Array.isArray(abilityCost.hybrid) ? { hybrid: abilityCost.hybrid.map((pair) => [...pair]) } : {}) }
  let genericReduction = permanentCost.generic ?? 0
  for (const pair of Array.isArray(permanentCost.hybrid) ? permanentCost.hybrid : []) {
    const same = (cost.hybrid ?? []).findIndex((symbol) => [...symbol].sort().join() === [...pair].sort().join())
    const color = pair.find((item) => (cost[item] ?? 0) > 0)
    if (same >= 0) cost.hybrid.splice(same, 1)
    else if (color) cost[color] -= 1
    else genericReduction += 1
  }
  if (Array.isArray(cost.hybrid) && cost.hybrid.length === 0) delete cost.hybrid
  for (const color of ['white', 'blue', 'black', 'red', 'green', 'colorless']) {
    const reduction = permanentCost[color] ?? 0
    const matchingCost = cost[color] ?? 0
    const applied = Math.min(reduction, matchingCost)
    cost[color] = matchingCost - applied
    genericReduction += reduction - applied
  }
  cost.generic = Math.max(0, (cost.generic ?? 0) - genericReduction)
  return cost
}

function getSpecializeColors(card) {
  const colorNamesByCode = new Map([['W', 'white'], ['U', 'blue'], ['B', 'black'], ['R', 'red'], ['G', 'green']])
  const colors = new Set((card.colors ?? []).flatMap((color) => {
    const normalized = typeof color === 'string' ? color.toLocaleUpperCase('en') : ''
    if (colorNamesByCode.has(normalized)) return [colorNamesByCode.get(normalized)]
    return ['white', 'blue', 'black', 'red', 'green'].includes(color) ? [color] : []
  }))
  const subtypeLine = card.type_line?.split(/\s+[—-]\s+/, 2)[1] ?? ''
  for (const [landType, color] of [['Plains', 'white'], ['Island', 'blue'], ['Swamp', 'black'], ['Mountain', 'red'], ['Forest', 'green']]) {
    if (new RegExp(`\\b${landType}\\b`, 'i').test(subtypeLine)) colors.add(color)
  }
  return [...colors]
}

function activateSimpleSelfKeyword(ctx) {
  const { seats, turnState, actorSeatId, seat, card, keywordAbilities, abilityName, keywordCostIndex, discardCardId } = ctx
  let ability = keywordAbilities?.[abilityName]
  const baseErr = validateBaseAbilityAccess(ctx, ability, {
    allowKeywordCostIndex: abilityName === 'regenerate' && Array.isArray(ability?.manaCosts),
  })
  if (baseErr) return baseErr
  if (abilityName === 'regenerate' && Array.isArray(ability.manaCosts)) {
    if (keywordCostIndex === undefined && ability.manaCosts.length === 1) {
      ability = { ...ability, manaCost: ability.manaCosts[0] }
    } else if (!Number.isSafeInteger(keywordCostIndex) || keywordCostIndex < 0 || keywordCostIndex >= ability.manaCosts.length) {
      return { ok: false, error: 'Choose a valid Regenerate cost.' }
    } else {
      ability = { ...ability, manaCost: ability.manaCosts[keywordCostIndex] }
    }
  }
  if (['adapt', 'monstrosity', 'outlast'].includes(abilityName)
    && (!Number.isSafeInteger(ability.amount) || ability.amount < 0 || ability.amount > 999)) {
    return { ok: false, error: `${card.name} needs a structured ${ability.keyword} value.` }
  }
  if (!ability.manaCost) return { ok: false, error: `${card.name} needs a structured ${ability.keyword} cost.` }
  if (abilityName === 'transfigure' && (!Number.isSafeInteger(card.cmc) || card.cmc < 0)) {
    return { ok: false, error: `${card.name} needs a structured mana value for ${ability.keyword}.` }
  }
  const extraErr = rejectUnexpectedTargetAndX(ctx, ability)
  if (extraErr) return extraErr
  let bloodDiscardCard
  if (abilityName === 'blood') {
    bloodDiscardCard = seat.handCards?.find((candidate) => candidate.id === discardCardId)
    if (!bloodDiscardCard) return { ok: false, error: 'Choose a card in your hand to discard for the Blood ability.' }
  }
  const { activationCost, usedFirstReductions } = applyCommonKeywordCostModifiers(ctx, ability, payableHybridCost(ctx, ability.manaCost))
  const { payment, error } = resolveManaPayment(ctx, ability, activationCost)
  if (error) return error
  const instructions = abilityName === 'levelUp' ? [levelUpProgram(card.id)]
    : abilityName === 'regenerate' ? [regenerateProgram(card.id)]
    : abilityName === 'adapt' ? [adaptProgram(card.id, ability.amount)]
    : abilityName === 'monstrosity' ? [monstrosityProgram(card.id, ability.amount)]
    : abilityName === 'clue' || abilityName === 'blood' ? [drawProgram(actorSeatId, 1)]
    : abilityName === 'transfigure'
      ? [searchLibraryProgram({
        seatId: actorSeatId,
        searchKind: 'creature-mana-value',
        searchValue: String(card.cmc + 1),
        searchLabel: `a creature with mana value ${card.cmc + 1}`,
        keyword: 'Transfigure',
      })]
    : [plusOneCountersProgram(card.id, ability.amount, { toTarget: false })]
  return finalizeStackActivation(ctx, ability, {
    instructions,
    payment,
    usedFirstReductions,
    onPlaced: () => {
      if (abilityName === 'clue') {
        const sacrificed = sacrificePermanentForRules(seats, turnState, card.id)
        if (!sacrificed) return { ok: false, error: 'The Clue token is no longer on the battlefield.' }
        return { additionalCostMove: { source: 'battlefield', destination: sacrificed.destination }, events: [sacrificed.event] }
      }
      if (abilityName === 'blood') {
        const { hasMadness, discardEvent } = discardHandCardWithMadness(seats, turnState, seat, bloodDiscardCard)
        const sacrificed = sacrificePermanentForRules(seats, turnState, card.id)
        if (!sacrificed) return { ok: false, error: 'The Blood token is no longer on the battlefield.' }
        return {
          additionalCostMoves: [
            { source: 'hand', destination: hasMadness ? 'exile' : 'graveyard' },
            { source: 'battlefield', destination: sacrificed.destination },
          ],
          events: [discardEvent, sacrificed.event],
        }
      }
      if (abilityName === 'transfigure') {
        const sacrificed = sacrificePermanentForRules(seats, turnState, card.id)
        if (!sacrificed) return { ok: false, error: 'The Transfigure source is no longer on the battlefield.' }
        return { additionalCostMove: { source: 'battlefield', destination: sacrificed.destination }, events: [sacrificed.event] }
      }
      return null
    },
  })
}

function activateSpecialize(ctx) {
  const { seats, turnState, seat, card, keywordAbilities, discardCardId, specializeColor } = ctx
  if (Number.isSafeInteger(card.specializeFaceIndex) || card.specializePending === true) {
    return { ok: false, error: 'This permanent has already specialized or has a pending Specialize ability.' }
  }
  const ability = keywordAbilities?.specialize
  const baseErr = validateBaseAbilityAccess(ctx, ability)
  if (baseErr) return baseErr
  if (!ability.manaCost) return { ok: false, error: `${card.name} needs a structured ${ability.keyword} cost.` }
  const extraErr = rejectUnexpectedTargetAndX(ctx, ability)
  if (extraErr) return extraErr
  const specializeDiscardCard = seat.handCards?.find((candidate) => candidate.id === discardCardId)
  const availableColors = specializeDiscardCard ? getSpecializeColors(specializeDiscardCard) : []
  if (!specializeDiscardCard || !availableColors.includes(specializeColor)) {
    return { ok: false, error: 'Specialize requires discarding a card and choosing one of its colors or basic land types.' }
  }
  const specializeFaceIndex = getSpecializeFaceIndex(card, specializeColor)
  if (specializeFaceIndex === null) {
    return { ok: false, error: `${card.name} needs a supported ${specializeColor} specialize face.` }
  }
  const { activationCost, usedFirstReductions } = applyCommonKeywordCostModifiers(ctx, ability, payableHybridCost(ctx, ability.manaCost))
  const { payment, error } = resolveManaPayment(ctx, ability, activationCost)
  if (error) return error
  return finalizeStackActivation(ctx, ability, {
    instructions: [{ type: 'effectProgram', program: [{ op: 'mark', mark: 'specialized', card: card.id,
      data: { faceIndex: specializeFaceIndex, color: specializeColor } }] }],
    payment,
    usedFirstReductions,
    onPlaced: () => {
      card.specializePending = true
      const { destination, discardEvent } = discardHandCardWithMadness(seats, turnState, seat, specializeDiscardCard)
      return { additionalCostMove: { source: 'hand', destination }, events: [discardEvent] }
    },
  })
}

function activateStation(ctx) {
  const { seats, turnState, actorSeatId, card, keywordAbilities, targetCardId } = ctx
  const ability = keywordAbilities?.station
  const baseErr = validateBaseAbilityAccess(ctx, ability)
  if (baseErr) return baseErr
  if (ability.amount != null && (!Number.isSafeInteger(ability.amount) || ability.amount < 0 || ability.amount > 999)) {
    return { ok: false, error: `${card.name} needs a structured Station value.` }
  }
  if (ability.amount != null && (!Number.isSafeInteger(ability.amount) || ability.amount < 1)) {
    return { ok: false, error: `${card.name} needs a positive Station value.` }
  }
  const xErr = rejectUnexpectedTargetAndX(ctx, ability, { allowTarget: true })
  if (xErr) return xErr
  if (typeof targetCardId !== 'string' || targetCardId.length === 0 || targetCardId.length > 64) {
    return { ok: false, error: `Choose a creature to target with ${ability.keyword}.` }
  }
  const target = findBattlefieldCard(seats, targetCardId)
  const characteristics = target ? deriveCardCharacteristics(target.card, turnState.continuousEffects ?? [], seats, turnState) : null
  if (!target || target.seat.id !== actorSeatId || target.card.id === card.id
    || (target.card.rotation ?? 0) !== 0 || !isCreature(target.card, characteristics)
    || !Number.isSafeInteger(characteristics.power) || characteristics.power < 0 || characteristics.power > 999) {
    return { ok: false, error: 'Station requires another untapped creature you control with known power.' }
  }
  const { activationCost, usedFirstReductions } = applyCommonKeywordCostModifiers(ctx, ability, payableHybridCost(ctx, ability.manaCost ?? {}))
  const { payment, error } = resolveManaPayment(ctx, ability, activationCost, { allowZeroWithoutMana: true })
  if (error) return error
  const stChars = deriveCardCharacteristics(target.card, turnState.continuousEffects ?? [], seats, turnState)
  const stationChanges = (stChars.tapPowerValues ?? []).filter((change) => change.abilities.includes('station'))
  const useToughness = (stationChanges.some((change) => change.toughness === true)
    || hasStationUsingToughness(seats, turnState, actorSeatId, cardHasRule, hasLostAllAbilities))
    && Number.isSafeInteger(stChars.toughness) && Number.isSafeInteger(stChars.power)
    && stChars.toughness > stChars.power
  const baseVal = useToughness ? stChars.toughness : stChars.power
  const multiplier = stationChanges.reduce((product, change) => product * (Number.isSafeInteger(change.multiplier) ? change.multiplier : 1), 1)
  const bonus = stationChanges.reduce((sum, change) => sum + (change.bonus ?? 0), 0)
  return finalizeStackActivation(ctx, ability, {
    instructions: [{ type: 'effectProgram', program: [{ op: 'addCounters', objects: { card: card.id }, counterType: 'charge', amount: Math.max(0, baseVal * multiplier + bonus) }] }],
    payment,
    usedFirstReductions,
    onPlaced: () => {
      target.card.rotation = 90
      return null
    },
  })
}

function activateBoast(ctx) {
  const { seats, turnState, actorSeatId, seat, card, keywordAbilities, costCardIds } = ctx
  const ability = keywordAbilities?.boast
  const baseErr = validateBaseAbilityAccess(ctx, ability)
  if (baseErr) return baseErr
  if (turnState.activeSeatId !== actorSeatId) {
    return { ok: false, error: 'Boast can only be activated during your turn.' }
  }
  if (!attackedThisTurn(turnState, card)) {
    return { ok: false, error: 'Boast can only be activated if this creature attacked this turn.' }
  }
  const maxBoasts = getPlayerStatics(seats, turnState, actorSeatId).canBoastTwice === true ? 2 : 1
  const boastCount = (turnState.boastedCardIdsThisTurn ?? []).filter((id) => id === card.id).length
  if (boastCount >= maxBoasts) {
    return { ok: false, error: 'This creature has already boasted this turn.' }
  }
  if (!ability.manaCost) return { ok: false, error: `${card.name} needs a structured ${ability.keyword} cost.` }
  if (ability.instructions !== undefined
    && (!Array.isArray(ability.instructions) || ability.instructions.length === 0
      || ability.instructions.length > 32 || !ability.instructions.every(isValidRuleInstruction))) {
    return { ok: false, error: `${card.name} needs a supported Boast effect definition.` }
  }
  const declaredTargets = Array.isArray(ability.instructions) ? inferTargetsFromInstructions(ability.instructions) : []
  const declaredResult = resolveSingleDeclaredTarget(ctx, ability, declaredTargets)
  if (declaredResult.error) return declaredResult.error
  const { targetCardId, targetSeatId, boastTarget } = declaredResult
  const extraErr = rejectUnexpectedTargetAndX({ ...ctx, targetCardId }, ability, { allowTarget: Boolean(boastTarget) })
  if (extraErr) return extraErr
  const zemoExileCards = []
  if ((getCardSpell(card)?.boastCustomCost ?? getCardRuleDefinition(card)?.boastCustomCost) === 'baronHelmutZemo') {
    if (!Array.isArray(costCardIds) || costCardIds.length === 0) {
      return { ok: false, error: 'Exile black cards from your graveyard with fifteen or more black mana symbols among their mana costs.' }
    }
    let totalBlackSymbols = 0
    for (const id of costCardIds) {
      const gyCard = (seat.graveyardCards ?? []).find((c) => c.id === id)
      if (!gyCard || !(gyCard.colors ?? []).includes('B')) {
        return { ok: false, error: 'Each card exiled for Baron Helmut Zemo\'s boast cost must be a black card in your graveyard.' }
      }
      totalBlackSymbols += countBlackManaSymbols(gyCard.mana_cost)
      zemoExileCards.push(gyCard)
    }
    if (totalBlackSymbols < 15) {
      return { ok: false, error: `The chosen cards have only ${totalBlackSymbols} black mana symbols; at least 15 are required.` }
    }
  }
  let { activationCost, usedFirstReductions } = applyCommonKeywordCostModifiers(ctx, ability, payableHybridCost(ctx, ability.manaCost), { targetCardId })
  if (activationCost && typeof activationCost === 'object') {
    const boastReduction = getBoastCostReduction(seats, turnState, actorSeatId, { cardHasRule, hasLostAllAbilities, deriveCharacteristics: deriveCardCharacteristics })
    if (boastReduction > 0) activationCost = applyManaGenericReduction(activationCost, boastReduction)
  }
  const { payment, error } = resolveManaPayment(ctx, ability, activationCost, { allowZeroWithoutMana: zemoExileCards.length > 0 })
  if (error) return error
  const instructions = Array.isArray(ability.instructions)
    ? ability.instructions.map((instruction) =>
      resolveInstructionTemplate(instruction, actorSeatId, undefined, { cardId: card.id }, targetCardId, targetSeatId, card.id))
    : [plusOneCountersProgram(card.id, ability.amount, { toTarget: false })]
  return finalizeStackActivation(ctx, ability, {
    targets: boastTarget ? [boastTarget] : [],
    instructions,
    payment,
    usedFirstReductions,
    onPlaced: (stackObject) => {
      const boastedCardIds = turnState.boastedCardIdsThisTurn ??= []
      boastedCardIds.push(card.id)
      if (zemoExileCards.length > 0 && stackObject) {
        seat.exileCards ??= []
        const exiledIds = []
        for (const gyCard of zemoExileCards) {
          const gyIdx = seat.graveyardCards.findIndex((c) => c.id === gyCard.id)
          if (gyIdx >= 0) {
            const [moved] = seat.graveyardCards.splice(gyIdx, 1)
            seat.exileCards.push(moved)
            exiledIds.push(moved.id)
          }
        }
        seat.graveyardCount = seat.graveyardCards.length
        seat.exileCount = seat.exileCards.length
        stackObject.boastExiledCardIds = exiledIds
      }
      return {
        events: [{
          type: 'activated-ability-activated', cardId: card.id, sourceCardId: card.id, seatId: actorSeatId,
          sourceControllerSeatId: actorSeatId, isManaAbility: false, isLoyaltyAbility: false, isBoastAbility: true, hasTapCost: false,
        }],
      }
    },
  })
}

function activateExhaust(ctx) {
  const { seats, turnState, actorSeatId, card, keywordAbilities, exhaustAbilityIndex, costCardIds, exhaustXValue, targetCardId, targetSeatId, targetSeatIds } = ctx
  const exhaustIndex = exhaustAbilityIndex ?? 0
  if (!Number.isSafeInteger(exhaustIndex) || exhaustIndex < 0 || exhaustIndex >= 16) {
    return { ok: false, error: 'Choose a valid Exhaust ability.' }
  }
  const ability = keywordAbilities?.exhaust?.find((candidate) => candidate.abilityIndex === exhaustIndex)
  const baseErr = validateBaseAbilityAccess(ctx, ability)
  if (baseErr) return baseErr
  if (!ability.manaCost) return { ok: false, error: `${card.name} needs a structured ${ability.keyword} cost.` }
  if (!Array.isArray(ability.instructions) || ability.instructions.length === 0 || ability.instructions.length > 32) {
    return { ok: false, error: `${card.name} needs a supported Exhaust effect definition.` }
  }
  if ((card.exhaustUsedAbilityIndexes ?? []).includes(exhaustIndex)
    && !exhaustReusable(seats, turnState, actorSeatId, ruleOfActive(seats, turnState, 'keywordActionCostRules'))) {
    return { ok: false, error: 'This Exhaust ability has already been activated.' }
  }
  const targetsAnyDamage = ability.targetFilter === 'anyDamageTarget'
  const targetsAnyNumberPlayers = ability.targetPlayerChoice === 'anyNumber'
  const hasTarget = targetsAnyDamage || targetsAnyNumberPlayers
  if (targetsAnyNumberPlayers && targetSeatIds !== undefined && targetSeatId !== undefined) {
    return { ok: false, error: 'Choose player targets using either the list or single-target field.' }
  }
  const selectedTargetSeatIds = targetsAnyNumberPlayers
    ? targetSeatIds ?? (Number.isSafeInteger(targetSeatId) ? [targetSeatId] : [])
    : []
  const extraErr = rejectUnexpectedTargetAndX(ctx, ability, { allowTarget: hasTarget, allowX: ability.manaCostX === true })
  if (extraErr) return extraErr
  if (targetsAnyNumberPlayers) {
    if (!Array.isArray(selectedTargetSeatIds) || selectedTargetSeatIds.length > 8
      || new Set(selectedTargetSeatIds).size !== selectedTargetSeatIds.length
      || selectedTargetSeatIds.some((seatId) => !Number.isSafeInteger(seatId)
        || !seats.some((item) => item.id === seatId && item.resumeToken && !item.isEliminated)
        || !isLegalTarget(seats, turnState, { seatId }, actorSeatId, card))) {
      return { ok: false, error: 'Choose any number of legal players for that Exhaust ability.' }
    }
  } else if (targetsAnyDamage) {
    const hasCardTarget = typeof targetCardId === 'string'
    const hasSeatTarget = Number.isSafeInteger(targetSeatId)
    if (hasCardTarget === hasSeatTarget) {
      return { ok: false, error: 'Choose exactly one legal permanent or player as the target.' }
    }
    if (hasCardTarget) {
      const target = findBattlefieldCard(seats, targetCardId)
      if (!target || !isLegalTarget(seats, turnState, { cardId: targetCardId, requirePermanent: true, requireAnyDamageTarget: true }, actorSeatId, card)) {
        return { ok: false, error: 'Choose a legal any-target permanent.' }
      }
    } else if (!seats.some((item) => item.id === targetSeatId && item.resumeToken && !item.isEliminated)) {
      return { ok: false, error: 'Choose a player who is still in the game.' }
    }
  }
  let exhaustPermanentCostCards = []
  if (ability.additionalPermanentCost) {
    const { action, filter, count } = ability.additionalPermanentCost
    const isWaterbendCost = count === 'waterbend'
    const maximumWaterbendCount = ability.waterbendManaDiscount
    if (action !== 'tap'
      || (isWaterbendCost
        ? filter !== 'artifactOrCreature' || !Number.isSafeInteger(maximumWaterbendCount) || maximumWaterbendCount < 1 || maximumWaterbendCount > 3
          || !Array.isArray(costCardIds) || costCardIds.length > maximumWaterbendCount
        : filter !== 'mountOrVehicle' || count !== 1 || !Array.isArray(costCardIds) || costCardIds.length !== 1)) {
      return { ok: false, error: 'Choose one untapped Mount or Vehicle you control to pay this Exhaust cost.' }
    }
    exhaustPermanentCostCards = costCardIds.map((id) => findBattlefieldCard(seats, id))
    if (exhaustPermanentCostCards.some((found) => {
      if (!found || found.seat.id !== actorSeatId
        || (found.card.id === card.id && ability.allowSourceAdditionalCost !== true)
        || (found.card.rotation ?? 0) !== 0) return true
      const typeLine = deriveCardCharacteristics(found.card, turnState.continuousEffects ?? [], seats, turnState).typeLine
      const [types = '', subtypes = ''] = typeLine.split(/\s+[—-]\s+/, 2)
      return isWaterbendCost
        ? !(/\bArtifact\b/i.test(types) || /\bCreature\b/i.test(types))
        : !(/\bVehicle\b/i.test(subtypes) || (/\bMount\b/i.test(subtypes) && /\bCreature\b/i.test(types)))
    })) {
      return { ok: false, error: 'The chosen permanent cannot pay this Exhaust cost.' }
    }
  } else if (costCardIds.length > 0) {
    return { ok: false, error: 'That Exhaust ability has no additional permanent cost.' }
  }
  let activationCost = payableHybridCost(ctx, ability.manaCost)
  if (ability.manaCostX === true) {
    const xValue = exhaustXValue ?? 0
    if (!Number.isSafeInteger(xValue) || xValue < 0 || xValue > 999) {
      return { ok: false, error: 'Choose a valid whole-number value for X.' }
    }
    activationCost = { ...activationCost, generic: (activationCost.generic ?? 0) + xValue }
  }
  if (ability.additionalPermanentCost?.count === 'waterbend') {
    activationCost = {
      ...activationCost,
      generic: Math.max(0, (activationCost.generic ?? 0) - Math.min(exhaustPermanentCostCards.length, ability.waterbendManaDiscount ?? 0)),
    }
  }
  let usedFirstReductions
  ;({ activationCost, usedFirstReductions } = applyCommonKeywordCostModifiers(ctx, ability, activationCost))
  activationCost = reducedExhaustCost(seats, actorSeatId, card, activationCost, ruleOfActive(seats, turnState, 'keywordActionCostRules'))
  const { payment, error } = resolveManaPayment(ctx, ability, activationCost)
  if (error) return error
  const instructions = ability.instructions.map((instruction) => {
    const resolved = resolveInstructionTemplate(instruction, actorSeatId, undefined, { cardId: card.id }, targetCardId, targetSeatId, card.id)
    if (targetsAnyNumberPlayers && instruction.targetSeatIds === 'targetSeats') {
      return { ...resolved, targetSeatIds: selectedTargetSeatIds }
    }
    return instruction.amount === 'x' ? { ...resolved, amount: exhaustXValue ?? 0 } : resolved
  })
  if (!instructions.every(isValidRuleInstruction)) {
    return { ok: false, error: `${card.name} has an invalid Exhaust effect definition.` }
  }
  const targets = targetsAnyNumberPlayers
    ? selectedTargetSeatIds.map((seatId) => ({ seatId }))
    : targetsAnyDamage
      ? [typeof targetCardId === 'string' ? { cardId: targetCardId, requirePermanent: true, requireAnyDamageTarget: true } : { seatId: targetSeatId }]
      : []
  return finalizeStackActivation(ctx, ability, {
    targets,
    instructions,
    payment,
    usedFirstReductions,
    onPlaced: (stackObject) => {
      recordExhaustActivated(turnState, actorSeatId)
      card.exhaustUsedAbilityIndexes = [...new Set([...(card.exhaustUsedAbilityIndexes ?? []), exhaustIndex])]
      for (const found of exhaustPermanentCostCards) found.card.rotation = 90
      return {
        events: [
          { type: 'exhaust-activated', cardId: card.id, seatId: actorSeatId },
          ...(targetsAnyNumberPlayers
            ? selectedTargetSeatIds.map((id) => ({ type: 'ability-targeted', cardId: card.id, seatId: actorSeatId, targetSeatId: id, stackObjectId: stackObject.id }))
            : targetsAnyDamage
              ? [{ type: 'ability-targeted', cardId: card.id, seatId: actorSeatId, targetCardId, ...(Number.isSafeInteger(targetSeatId) ? { targetSeatId } : {}), stackObjectId: stackObject.id }]
              : []),
        ],
      }
    },
  })
}

function activatePowerUp(ctx) {
  const { seats, turnState, actorSeatId, card, keywordAbilities, exhaustXValue } = ctx
  if (!powerUpAvailable(seats, actorSeatId, card, ruleOfActive(seats, turnState, 'keywordActionCostRules'), turnState)) {
    return { ok: false, error: 'This permanent has already activated Power-up.' }
  }
  const ability = keywordAbilities?.powerUp
  const baseErr = validateBaseAbilityAccess(ctx, ability)
  if (baseErr) return baseErr
  if (!ability.manaCost) return { ok: false, error: `${card.name} needs a structured ${ability.keyword} cost.` }
  if (!Array.isArray(ability.instructions) || ability.instructions.length === 0
    || ability.instructions.length > 32 || !ability.instructions.every(isValidRuleInstruction)) {
    return { ok: false, error: `${card.name} needs a supported Power-up effect definition.` }
  }
  const declaredTargets = inferTargetsFromInstructions(ability.instructions)
  const declaredResult = resolveSingleDeclaredTarget(ctx, ability, declaredTargets)
  if (declaredResult.error) return declaredResult.error
  const { targetCardId, targetSeatId, boastTarget, powerUpDividedEntries, isDividedPowerUp } = declaredResult
  const extraErr = rejectUnexpectedTargetAndX({ ...ctx, targetCardId }, ability, {
    allowTarget: Boolean(boastTarget) || isDividedPowerUp,
    allowX: ability.manaCostX === true,
  })
  if (extraErr) return extraErr
  let activationCost = ability.manaCost
  if (ability.manaCostX === true) {
    const xValue = exhaustXValue ?? 0
    if (!Number.isSafeInteger(xValue) || xValue < 0 || xValue > 999) {
      return { ok: false, error: 'Choose a valid whole-number value for X.' }
    }
    activationCost = { ...activationCost, generic: (activationCost.generic ?? 0) + xValue }
  }
  let usedFirstReductions
  ;({ activationCost, usedFirstReductions } = applyCommonKeywordCostModifiers(ctx, ability, activationCost, { targetCardId }))
  if (card.enteredTurnNumber === turnState.turnNumber) {
    const permanentSpellCost = getCardSpell(card)?.cost
    const permanentCost = permanentSpellCost?.mana && (Array.isArray(permanentSpellCost.hybridMana)
      ? { ...permanentSpellCost.mana, hybrid: permanentSpellCost.hybridMana.map((symbol) => symbol.options) } : permanentSpellCost?.mana)
    if (!permanentCost) {
      return { ok: false, error: `${card.name} needs a structured mana cost for Power-up's reduction.` }
    }
    activationCost = getPowerUpActivationCost(ability.manaCost, permanentCost)
  }
  activationCost = payableHybridCost(ctx, powerUpActivationCost(seats, turnState, actorSeatId, card, activationCost, ruleOfActive(seats, turnState, 'keywordActionCostRules'),
    isCreature(card, deriveCardCharacteristics(card, turnState.continuousEffects ?? [], seats, turnState))))
  const { payment, error } = resolveManaPayment(ctx, ability, activationCost)
  if (error) return error
  const instructions = ability.instructions.map((instruction) => {
    const resolved = resolveInstructionTemplate(instruction, actorSeatId, undefined, { cardId: card.id }, targetCardId, targetSeatId, card.id)
    if (isDividedPowerUp && resolved?.type === 'effectProgram' && resolved.targets?.some((d) => Number.isSafeInteger(d.divideAmount))) {
      const { targets: _t, targetCardId: _c, targetSeatId: _s, ...rest } = resolved
      const damageSteps = (powerUpDividedEntries ?? []).map((entry) => ({
        op: 'dealDamage',
        ...(entry.cardId ? { targetCardId: entry.cardId } : { targetSeatId: entry.seatId }),
        amount: entry.amount,
      }))
      const nonDamageSteps = (resolved.program ?? []).filter((step) => step.op !== 'dealDamage')
      return { ...rest, program: [...damageSteps, ...nonDamageSteps] }
    }
    if (resolved?.type === 'effectProgram' && resolved.targets?.some((declared) => declared.maxTargets !== undefined)) {
      const { targets: dt, targetCardId: _slot, targetSeatId: _seatSlot, ...rest } = resolved
      return boastTarget ? { ...rest, ...(boastTarget.cardId ? { targetCardId: boastTarget.cardId } : { targetSeatId: boastTarget.seatId }),
        targets: dt.map(({ minTargets: _min, maxTargets: _max, ...declared }) => declared) }
        : { ...rest, ...(instruction.targetCardId === 'targetCard' ? { targetCardId: 'targetCard' } : {}) }
    }
    return resolved
  })
  return finalizeStackActivation(ctx, ability, {
    targets: isDividedPowerUp ? (powerUpDividedEntries ?? []).map(({ amount: _a, ...t }) => t) : boastTarget ? [boastTarget] : [],
    instructions,
    extraStackFields: ability.manaCostX === true ? { xValue: exhaustXValue ?? 0 } : {},
    payment,
    usedFirstReductions,
    onPlaced: () => {
      recordPowerUpUse(turnState, actorSeatId, card)
      return {
        events: [{
          type: 'activated-ability-activated', cardId: card.id, sourceCardId: card.id, seatId: actorSeatId,
          sourceControllerSeatId: actorSeatId, isManaAbility: false, isLoyaltyAbility: false, isPowerUpAbility: true, hasTapCost: false,
        }],
      }
    },
  })
}

function activateMorphOrDisguise(ctx) {
  const { seats, turnState, actorSeatId, seat, card, keywordAbilities, abilityName, costCardIds, exhaustXValue, triggerDefinitions } = ctx
  const ability = keywordAbilities?.[abilityName]
    ?? (abilityName === 'disguise' ? keywordAbilities?.turnFaceUp : undefined)
  const baseErr = validateBaseAbilityAccess(ctx, ability, { allowFaceDown: true })
  if (baseErr) return baseErr
  if (!ability.manaCost) return { ok: false, error: `${card.name} needs a structured ${ability.keyword} cost.` }
  const hasPrintedMorph = (card.keywords ?? []).some((kw) => typeof kw === 'string' && /^(?:morph|megamorph)$/i.test(kw))
  const hasPrintedDisguise = (card.keywords ?? []).some((kw) => typeof kw === 'string' && kw.toLocaleLowerCase('en') === 'disguise')
  const canTurnViaMorph = card.isMorphedFaceDown === true
    || ((card.isManifestedFaceDown === true || card.isCloakedFaceDown === true || card.isDisguisedFaceDown === true) && hasPrintedMorph)
  const canTurnViaDisguise = card.isDisguisedFaceDown === true || card.isCloakedFaceDown === true
    || card.isManifestedFaceDown === true || (card.isMorphedFaceDown === true && hasPrintedDisguise)
  const canTurnViaManifestOrCloak = card.isCloakedFaceDown === true || card.isManifestedFaceDown === true
  if (card.isFlipped === true && ((abilityName === 'morph' && !canTurnViaMorph)
    || (abilityName === 'disguise' && !canTurnViaDisguise)
    || (abilityName === 'turnFaceUp' && !canTurnViaManifestOrCloak))) {
    return { ok: false, error: 'A face-down creature cannot activate this keyword ability.' }
  }
  if (card.isIllusionaryMaskFaceDown === true) {
    return { ok: false, error: 'Illusionary Mask only turns this creature face up when its effect requires it.' }
  }
  if (abilityName === 'morph' && !canTurnViaMorph) {
    return { ok: false, error: 'Morph can only turn a face-down creature face up.' }
  }
  if ((abilityName === 'disguise' && !canTurnViaDisguise) || (abilityName === 'turnFaceUp' && !canTurnViaManifestOrCloak)) {
    return { ok: false, error: 'Turn face up can only be used on a face-down creature.' }
  }
  if (deriveCardCharacteristics(card, turnState.continuousEffects ?? [], seats, turnState).cantTurnFaceUp === true) {
    return { ok: false, error: 'That permanent can\'t be turned face up.' }
  }
  const extraErr = rejectUnexpectedTargetAndX(ctx, ability, { allowX: ability.x === true })
  if (extraErr) return extraErr
  let activationCost = payableHybridCost(ctx, ability.manaCost)
  let morphXValue
  if (ability.x === true) {
    const xValue = exhaustXValue ?? 0
    if (!Number.isSafeInteger(xValue) || xValue < 0 || xValue > 99) {
      return { ok: false, error: 'Choose a valid whole-number value for X.' }
    }
    morphXValue = xValue
    activationCost = { ...activationCost, generic: (activationCost.generic ?? 0) + xValue * (ability.xMultiplier ?? 1) }
  }
  if (abilityName === 'morph') {
    const morphIncreaseCount = seats.reduce((total, tableSeat) => total + (tableSeat.battlefieldCards ?? []).filter((permanent) =>
      permanent.isFlipped !== true && cardHasRule(permanent, 'morphCostsCost2More') === true).length, 0)
    if (morphIncreaseCount > 0) {
      activationCost = { ...activationCost, generic: (activationCost.generic ?? 0) + morphIncreaseCount * 2 }
    }
  }
  if (abilityName === 'disguise' && ability.costReduction !== undefined) {
    const reduction = Math.max(0, evaluateQuantity({
      seats, turnState, events: [], bindings: {}, subject: null,
      stackObject: { controllerSeatId: actorSeatId, sourceCardId: card.id },
    }, ability.costReduction))
    if (reduction > 0) activationCost = { ...activationCost, generic: Math.max(0, (activationCost.generic ?? 0) - reduction) }
  }
  ;({ activationCost } = applyCommonKeywordCostModifiers(ctx, ability, activationCost, { isSpecialAction: true }))
  const { payment, error } = resolveManaPayment(ctx, ability, activationCost)
  if (error) return error
  const costParts = abilityName === 'morph' ? morphCostPartsPayment(seats, turnState, actorSeatId, card, ability.costParts, costCardIds) : null
  if (costParts?.error) return { ok: false, error: costParts.error }
  seat.manaCounters ??= { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const costPartEvents = costParts ? costParts.pay() : []
  spendManaPayment(seat, payment)
  if (abilityName === 'morph' && card.isMegamorphFaceDown === true) {
    card.plusOneCounters = Math.min(999, (Number.isSafeInteger(card.plusOneCounters) ? Math.max(0, card.plusOneCounters) : 0)
      + 1 + getAdditionalPlusOneCounters(seat, card, 1, seats, turnState))
    card.showPlusOneCounters = true
  }
  card.isFlipped = false
  delete card.isMorphedFaceDown
  delete card.isDisguisedFaceDown
  delete card.isCloakedFaceDown
  delete card.isManifestedFaceDown
  delete card.isMegamorphFaceDown
  delete card.isCybershipCybermanFaceDown
  delete card.isHorrorFaceDown
  delete card.isForestLandFaceDown
  delete card.isMagarFaceDown
  delete card.magarNotedName
  delete card.magarNotedCardSnapshot
  card.turnedFaceUpTurnNumber = turnState.turnNumber
  refreshBattlefieldRuleEffects(seats, turnState)
  const faceUpCounterEvents = applyTurnedFaceUpCounters(seats, turnState, seat, card, getCardSpell(card)?.permanent?.turnedFaceUpCounters)
  const queuedTriggerCount = queueTriggeredAbilities(seats, turnState, [{
    type: 'permanent-turned-face-up',
    cardId: card.id,
    seatId: actorSeatId,
    ...(morphXValue !== undefined ? { xValue: morphXValue } : {}),
  }, ...costPartEvents, ...faceUpCounterEvents], triggerDefinitions)
  turnState.passedPrioritySeatIds = []
  return {
    ok: true,
    cardName: card.name,
    ability: ability.keyword,
    faceUp: true,
    ...(queuedTriggerCount > 0 ? { queuedTriggerCount } : {}),
  }
}

function activateCraft(ctx) {
  const { seats, turnState, actorSeatId, seat, card, keywordAbilities, costCardIds, triggerDefinitions } = ctx
  const ability = keywordAbilities?.craft
  const baseErr = validateBaseAbilityAccess(ctx, ability)
  if (baseErr) return baseErr
  if (ability.exileSource !== true
    && (!Array.isArray(costCardIds) || costCardIds.length > 200 || new Set(costCardIds).size !== costCardIds.length
      || !Array.isArray(ability.materialTypes) || ability.materialTypes.length === 0
      || !Number.isSafeInteger(ability.materialCount) || ability.materialCount < 1)) {
    return { ok: false, error: `${card.name} needs a valid Craft material selection.` }
  }
  if (card.isTransformed === true || ((card.card_faces?.length ?? 0) < 2 && typeof card.backImageUrl !== 'string')) {
    return { ok: false, error: `${card.name} needs an available untransformed Craft face.` }
  }
  if (!ability.manaCost) return { ok: false, error: `${card.name} needs a structured ${ability.keyword} cost.` }
  const extraErr = rejectUnexpectedTargetAndX(ctx, ability)
  if (extraErr) return extraErr
  const { activationCost } = applyCommonKeywordCostModifiers(ctx, ability, payableHybridCost(ctx, ability.manaCost))
  const { payment, error } = resolveManaPayment(ctx, ability, activationCost)
  if (error) return error
  if (ability.exileSource === true) {
    const selection = selectCraftMaterials(seats, turnState, seat, card, ability, costCardIds)
    if (!selection.ok) return selection
    const response = putObjectOnStack(seats, turnState, actorSeatId, {
      kind: 'activatedAbility', sourceZone: 'battlefield', controllerSeatId: actorSeatId, ownerSeatId: actorSeatId,
      sourceCardId: card.id, cardSnapshot: card, label: `${card.name}'s Craft`,
      instructions: [craftReturnProgram(card.id, selection.selected.map((entry) => entry.card.id))],
    })
    if (!response.ok) return response
    seat.manaCounters ??= { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
    spendManaPayment(seat, payment)
    const additionalCostMoves = []
    const additionalCostEvents = []
    for (const selected of [{ card, source: 'battlefield' }, ...selection.selected]) {
      const material = selected.card
      if (selected.source === 'battlefield') {
        const exiled = exilePermanentForRules(seats, turnState, material.id)
        if (!exiled) continue
        additionalCostEvents.push({ ...exiled.event, fromCraftActivation: true, craftControllerSeatId: actorSeatId })
        if (material.isToken !== true) additionalCostMoves.push({ cardName: material.name, source: 'battlefield', destination: 'exile' })
      } else {
        const owner = seats.find((item) => item.id === (material.ownerSeatId ?? actorSeatId)) ?? seat
        seat.graveyardCards.splice(seat.graveyardCards.indexOf(material), 1)
        seat.graveyardCount = seat.graveyardCards.length
        owner.exileCards ??= []
        owner.exileCards.push(material)
        owner.exileCount = owner.exileCards.length
        additionalCostMoves.push({ cardName: material.name, source: 'graveyard', destination: 'exile' })
        additionalCostEvents.push({ type: 'card-exiled', seatId: owner.id, cardId: material.id, cardName: material.name, sourceZone: 'graveyard', fromZone: 'graveyard' })
      }
    }
    const queuedTriggerCount = additionalCostEvents.length > 0 ? queueTriggeredAbilities(seats, turnState, additionalCostEvents, triggerDefinitions) : 0
    turnState.passedPrioritySeatIds = []
    return { ok: true, stackObject: response.stackObject, cardName: card.name, ability: ability.keyword, additionalCostMoves, events: additionalCostEvents, queuedTriggerCount }
  }
  const craftCandidates = [
    ...seat.battlefieldCards
      .filter((candidate) => candidate.id !== card.id
        && ability.materialTypes.some((type) => new RegExp(`\\b${type}\\b`, 'i').test(candidate.type_line ?? '')))
      .map((candidate) => ({ card: candidate, source: 'battlefield' })),
    ...(ability.materialsMayBeExiledFromGraveyard
      ? (seat.graveyardCards ?? [])
        .filter((candidate) => ability.materialTypes.some((type) => new RegExp(`\\b${type}\\b`, 'i').test(candidate.type_line ?? '')))
        .map((candidate) => ({ card: candidate, source: 'graveyard' }))
      : []),
  ]
  const selectedMaterials = costCardIds.map((selectedId) => craftCandidates.find((candidate) => candidate.card.id === selectedId))
  if (selectedMaterials.length < ability.materialCount
    || (!ability.anyNumber && selectedMaterials.length !== ability.materialCount)
    || !selectedMaterials.every(Boolean)) {
    return { ok: false, error: `${ability.keyword} requires ${ability.anyNumber ? 'at least ' : ''}${ability.materialCount} eligible material${ability.materialCount === 1 ? '' : 's'}.` }
  }
  const response = putObjectOnStack(seats, turnState, actorSeatId, {
    kind: 'activatedAbility', sourceZone: 'battlefield', controllerSeatId: actorSeatId, ownerSeatId: actorSeatId,
    sourceCardId: card.id, cardSnapshot: card, label: `${card.name}'s Craft`, instructions: [craftProgram(card.id)],
  })
  if (!response.ok) return response
  seat.manaCounters ??= { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  spendManaPayment(seat, payment)
  const additionalCostMoves = []
  const additionalCostEvents = []
  for (const selected of selectedMaterials) {
    const material = selected.card
    const owner = seats.find((item) => item.id === (material.ownerSeatId ?? actorSeatId)) ?? seat
    if (selected.source === 'battlefield') {
      clearCardAttachments(seats, material.id)
      seat.battlefieldCards.splice(seat.battlefieldCards.indexOf(material), 1)
      countBattlefieldExit(material)
      turnState.continuousEffects = (turnState.continuousEffects ?? []).filter((effect) => effect.targetCardId !== material.id)
      turnState.replacementEffects = (turnState.replacementEffects ?? []).filter((effect) => effect.targetCardId !== material.id)
      turnState.attackers = (turnState.attackers ?? []).filter((attack) => attack.cardId !== material.id)
      turnState.blockers = (turnState.blockers ?? []).filter((blocker) => blocker.cardId !== material.id && blocker.attackerId !== material.id)
      additionalCostEvents.push({
        type: /\bCreature\b/i.test((material.type_line ?? '').split('//', 1)[0]) ? 'creature-exiled' : 'permanent-exiled',
        seatId: seat.id, cardId: material.id, cardName: material.name, fromCraftActivation: true, craftControllerSeatId: actorSeatId,
      })
    } else {
      const graveyardIndex = seat.graveyardCards.findIndex((candidate) => candidate.id === material.id)
      seat.graveyardCards.splice(graveyardIndex, 1)
      seat.graveyardCount = seat.graveyardCards.length
      additionalCostEvents.push({ type: 'card-exiled', seatId: owner.id, cardId: material.id, cardName: material.name, sourceZone: 'graveyard', fromZone: 'graveyard' })
    }
    owner.exileCards ??= []
    owner.exileCards.push(material)
    owner.exileCount = owner.exileCards.length
    additionalCostMoves.push({ cardName: material.name, source: selected.source, destination: 'exile' })
  }
  const queuedTriggerCount = additionalCostEvents.length > 0 ? queueTriggeredAbilities(seats, turnState, additionalCostEvents, triggerDefinitions) : 0
  turnState.passedPrioritySeatIds = []
  return { ok: true, stackObject: response.stackObject, cardName: card.name, ability: ability.keyword, additionalCostMoves, events: additionalCostEvents, queuedTriggerCount }
}

export const BATTLEFIELD_COUNTER_AND_FORM_HANDLERS = {
  adapt: activateSimpleSelfKeyword,
  monstrosity: activateSimpleSelfKeyword,
  outlast: activateSimpleSelfKeyword,
  levelUp: activateSimpleSelfKeyword,
  regenerate: activateSimpleSelfKeyword,
  clue: activateSimpleSelfKeyword,
  blood: activateSimpleSelfKeyword,
  transfigure: activateSimpleSelfKeyword,
  specialize: activateSpecialize,
  station: activateStation,
  boast: activateBoast,
  exhaust: activateExhaust,
  powerUp: activatePowerUp,
  morph: activateMorphOrDisguise,
  disguise: activateMorphOrDisguise,
  turnFaceUp: activateMorphOrDisguise,
  craft: activateCraft,
}
