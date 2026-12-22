import { resolveCostBindings } from './activation-cost-bindings.mjs'
import { validatePreCommitActivationCosts } from './activation-cost-precheck.mjs'
import { buildActivatedAbilityStackRequest, buildActivationStackTargets } from './activation-stack-request.mjs'
import { noEffectProgram } from '../engine/common-programs.mjs'
import { PROGRAM_INSTRUCTION_TYPE } from '../engine/index.mjs'
import {
  isAddCounterInstruction,
  isCounterStackObjectInstruction,
  isCreateTokensInstruction,
  isDealDamageInstruction,
  isGainLifeInstruction,
  isLoseLifeInstruction,
  isReturnGraveyardToHandInstruction,
  isSearchLibraryInstruction,
  programHasOp,
  programReadsSlot,
} from '../../shared/program-inspect.ts'
import { deriveCardCharacteristics } from '../rules-characteristics.mjs'
import { cardHasRule } from '../card-rules.mjs'
import { getCounterAmount, getCounterProperty } from '../rules-state/rules-counters.mjs'

export function buildActivationInstructionsPhase(seats, turnState, request, ctx) {
  const {
    actorSeatId,
    abilityIndex,
    targetStackObjectId,
    chosenManaColors,
    chosenCardName,
    costPayments,
  } = request
  const {
    seat,
    card,
    sourceZone,
    ability,
    activationTargetSubtype,
    grantedEquipment,
    grantedEquipmentCounterCost,
    discardCostCards,
    discardCostCard,
    sacrificedCreature,
    sacrificedCreaturePower,
    additionalPermanentCostCards,
    sacrificedCreatureStat,
    sacrificedLand,
    xValue,
    chosenManaColor,
    isGroupedTargetAbility,
    isMultipleTargetAbility,
    multipleTargets,
    selectedTargetCardIds,
    selectedTargetSeatIds,
    chosenDamageSource,
    target,
    targetStackObject,
    costStackObject,
    secondTarget,
    graveyardTarget,
    sourceCounterRemovals,
    targetSeat,
    damageTargetSeat,
    choiceCard,
    oppChoiceFilter,
    hasRemoveAnyCountersCost,
    hasRemoveAllCountersCost,
    secondTargetCounterRemovals,
    activationCostChangeResult,
  } = ctx
  let instructions = (ability.effect ?? []).flatMap((instruction) => {
    if (instruction.amount === 'sacrificedCreaturePower') {
      if (!(sacrificedCreaturePower > 0)) return []
      instruction = { ...instruction, amount: sacrificedCreaturePower }
    }
    if (instruction.amount === 'grantedEquipmentCounterCost') {
      instruction = { ...instruction, amount: grantedEquipmentCounterCost }
    }
    if (instruction.damageSourceEquipment === true && grantedEquipment) {
      instruction = {
        ...instruction,
        sourceCardId: grantedEquipment.card.id,
        sourceCardSnapshot: structuredClone(grantedEquipment.card),
      }
    }
    if (instruction.type === 'effectProgram' && instruction.bindings && typeof instruction.bindings === 'object') {
      instruction = { ...instruction, bindings: resolveCostBindings(instruction.bindings, {
        seats, turnState, sacrificedPermanents: additionalPermanentCostCards, sacrificedLand,
        milledCard: ability.cost.millTopCard === true ? seat.mainDeck?.at(-1) : undefined }) }
    }
    if (instruction.type === 'effectProgram' && instruction.targetSeatIds === 'targetSeats') {
      instruction = { ...instruction, targetSeatIds: selectedTargetSeatIds ?? [] }
    }
    const originalInstruction = instruction
    if (instruction.seatId === 'controller') {
      instruction = { ...instruction, seatId: actorSeatId }
    }
    if (isSearchLibraryInstruction(instruction) && instruction.searchValue === 'activationX') {
      return { ...instruction, searchValue: String(xValue ?? 0) }
    }
    if (isSearchLibraryInstruction(instruction)
      && instruction.searchValue === 'sacrificedCreatureManaValuePlusOne') {
      const sacrificed = additionalPermanentCostCards.find((permanent) => permanent?.card)
      const manaValue = Number.isFinite(sacrificed?.card.cmc) ? sacrificed.card.cmc : null
      return manaValue === null ? [] : { ...instruction, searchValue: String(manaValue + 1) }
    }
    if (isSearchLibraryInstruction(instruction)
      && instruction.searchValue === 'sacrificedCreatureColorCountPlusOne') {
      const sacrificed = additionalPermanentCostCards.find((permanent) => permanent?.card)
      const colorCount = Array.isArray(sacrificed?.card.colors) ? sacrificed.card.colors.length : null
      return colorCount === null ? [] : { ...instruction, searchValue: String(colorCount + 1) }
    }
    if (isSearchLibraryInstruction(instruction)
      && instruction.searchValue === 'sacrificedCreatureProfile') {
      const sacrificed = additionalPermanentCostCards.find((permanent) => permanent?.card)
      const subtypes = (sacrificed?.card.type_line ?? '').split(/\s+[—-]\s+/, 2)[1]
        ?.split(/\s+/).filter(Boolean) ?? []
      const manaValue = sacrificed?.card.cmc
      return subtypes.length > 0 && Number.isSafeInteger(manaValue)
        ? { ...instruction, searchValue: `${subtypes.join('|')}#${manaValue + 1}` }
        : []
    }
    if (ability.dynamicPowerToughnessFromDiscardedCardManaValue === true
      && instruction.type === 'effectProgram') {
      const manaValue = Number.isFinite(discardCostCard?.cmc) ? Math.max(0, discardCostCard.cmc) : 0
      return { ...instruction, amount: manaValue }
    }
    if (isGroupedTargetAbility
      && ['boomBoxArtifactTarget', 'boomBoxCreatureTarget', 'boomBoxLandTarget']
        .includes(instruction.targetCardId)) {
      const targetIndex = {
        boomBoxArtifactTarget: 0,
        boomBoxCreatureTarget: 1,
        boomBoxLandTarget: 2,
      }[instruction.targetCardId]
      const groupedTarget = multipleTargets[targetIndex]
      return groupedTarget
        ? { ...instruction, targetCardId: groupedTarget.card.id }
        : noEffectProgram()
    }
    if (isCreateTokensInstruction(instruction)
      && instruction.tokenDefinition?.typeLine === 'chosenCreatureType') {
      const chosenType = card.chosenCreatureType
      if (typeof chosenType !== 'string' || !card.chosenManaColor) return []
      const chosenColor = ({ white: 'W', blue: 'U', black: 'B', red: 'R', green: 'G' })[
        card.chosenManaColor.toLocaleLowerCase('en')]
      if (!chosenColor) return []
      return { ...instruction, tokenName: chosenType,
        count: instruction.count === 'sourceChargeCounters'
          ? getCounterAmount(card, 'charge') : instruction.count,
        tokenDefinition: { ...instruction.tokenDefinition,
          typeLine: `Token Creature — ${chosenType}`, colors: [chosenColor],
          power: instruction.tokenDefinition.power === 'sourceChargeCounters'
            ? getCounterAmount(card, 'charge') : instruction.tokenDefinition.power,
          toughness: instruction.tokenDefinition.toughness === 'sourceChargeCounters'
            ? getCounterAmount(card, 'charge') : instruction.tokenDefinition.toughness } }
    }
    if (isCreateTokensInstruction(instruction)
      && (instruction.count === 'x'
        || instruction.tokenDefinition?.power === 'x'
        || instruction.tokenDefinition?.toughness === 'x'
        || instruction.tokenDefinition?.power === 'sourceChargeCounters'
        || instruction.tokenDefinition?.toughness === 'sourceChargeCounters'
        || instruction.tokenDefinition?.plusOneCounters === 'x')) {
      if (instruction.count === 'x' && xValue === 0) return []
      return {
        ...instruction,
        ...(instruction.count === 'sourceChargeCounters'
          ? { count: getCounterAmount(card, 'charge') } : {}),
        ...(instruction.count === 'x' ? { count: xValue } : {}),
        ...(instruction.tokenDefinition ? { tokenDefinition: {
          ...instruction.tokenDefinition,
          ...(instruction.tokenDefinition.power === 'x' ? { power: xValue } : {}),
          ...(instruction.tokenDefinition.toughness === 'x' ? { toughness: xValue } : {}),
          ...(instruction.tokenDefinition.power === 'sourceChargeCounters'
            ? { power: getCounterAmount(card, 'charge') } : {}),
          ...(instruction.tokenDefinition.toughness === 'sourceChargeCounters'
            ? { toughness: getCounterAmount(card, 'charge') } : {}),
          ...(instruction.tokenDefinition.plusOneCounters === 'x'
            ? { plusOneCounters: xValue } : {}),
        } } : {}),
      }
    }
    if (isCreateTokensInstruction(instruction)
      && Number.isSafeInteger(ability.tokenCountFromSacrificedCreatureToughness)) {
      return { ...instruction, count: (sacrificedCreatureStat ?? 0)
        >= ability.tokenCountFromSacrificedCreatureToughness ? 2 : 1 }
    }
    const anyTargetDamageAmount = (amount) => amount === 'x' ? xValue
      : amount?.kind === 'sourceCounterCount'
        ? getCounterProperty(amount.counterType) === null ? 0 : { damageSourceCounters: amount.counterType }
        : amount
    if (ability.target.filter === 'anyDamageTarget'
      && instruction.type === PROGRAM_INSTRUCTION_TYPE && instruction.targetSeatId === 'targetSeat') {
      return {
        ...instruction,
        ...(programReadsSlot(instruction, 'amount') ? { amount: anyTargetDamageAmount(instruction.amount) } : {}),
        ...(target
          ? { targetCardId: target.card.id, targetSeatId: undefined }
          : {
            targetCardId: undefined,
            targetSeatId: targetSeat?.id ?? damageTargetSeat?.id,
          }),
      }
    }
    if (ability.target.kind === 'playerOrPlaneswalker' && instruction.targetCardId === 'targetCard') {
      return targetSeat
        ? { ...instruction, targetCardId: undefined, targetSeatId: targetSeat.id }
        : target
          ? { ...instruction, targetCardId: target.card.id, targetSeatId: undefined }
          : instruction
    }
    if (isAddCounterInstruction(instruction) && instruction.amount?.kind === 'targetPermanentManaValue') {
      const amount = Number.isSafeInteger(target?.card.cmc) ? target.card.cmc : 0
      return amount > 0
        ? { ...instruction, amount, targetCardId: target.card.id }
        : noEffectProgram()
    }
    if ((ability.target.additionalDamage === true || ability.target.filter === 'anyDamageTarget')
      && isDealDamageInstruction(instruction)) {
      return {
        ...instruction,
        amount: instruction.type === PROGRAM_INSTRUCTION_TYPE && programReadsSlot(instruction, 'amount')
          ? anyTargetDamageAmount(instruction.amount)
          : instruction.amount === 'x' ? xValue : instruction.amount,
        ...(target ? { targetCardId: target.card.id } : { targetCardId: undefined }),
        targetSeatId: ability.target.filter === 'anyDamageTarget'
          ? targetSeat?.id ?? damageTargetSeat?.id
          : damageTargetSeat?.id,
      }
    }
    if (isMultipleTargetAbility && instruction.targetCardId === 'targetCards') {
      return selectedTargetCardIds.map((selectedTargetId) => ({
        ...instruction,
        targetCardId: selectedTargetId,
      }))
    }
    if (isMultipleTargetAbility && instruction.targetCardIds === 'targetCards') {
      return { ...instruction, targetCardIds: selectedTargetCardIds }
    }
    if (isMultipleTargetAbility && instruction.effect?.targetCardId === 'targetCards') {
      return selectedTargetCardIds.map((selectedTargetId) => ({
        ...instruction,
        effect: {
          ...instruction.effect,
          targetCardId: selectedTargetId,
        },
      }))
    }
    if (isDealDamageInstruction(instruction) && instruction.amount?.kind === 'sourceCounterCount') {
      return {
        ...instruction,
        amount: getCounterAmount(card, instruction.amount.counterType),
        ...(instruction.targetSeatId === 'targetSeat' ? { targetSeatId: targetSeat?.id } : {}),
        ...(instruction.targetCardId === 'secondTargetCard' ? { targetCardId: secondTarget?.card.id } : {}),
        ...(instruction.sourceCardId === 'sourceCard' ? { sourceCardId: card.id } : {}),
      }
    }
    if (isSearchLibraryInstruction(instruction)) {
      const searchedArtifact = instruction.searchValue === 'sacrificedArtifactManaValuePlusOne'
        ? additionalPermanentCostCards.find((permanent) =>
          /\bArtifact\b/i.test(deriveCardCharacteristics(permanent.card,
            turnState.continuousEffects ?? [], seats, turnState).typeLine))
        : null
      if (instruction.searchValue === 'sacrificedArtifactManaValuePlusOne' && !searchedArtifact) {
        return noEffectProgram()
      }
      const sacrificedManaValue = Number.isSafeInteger(searchedArtifact?.card.cmc) ? searchedArtifact.card.cmc : 0
      return { ...instruction, seatId: actorSeatId,
        ...(instruction.sourceCardId === 'sourceCard' ? { sourceCardId: card.id } : {}),
        ...(instruction.searchValue === 'sacrificedArtifactManaValuePlusOne'
          ? { searchValue: String(sacrificedManaValue + 1) } : {}) }
    }
    if ((isGainLifeInstruction(instruction) || isLoseLifeInstruction(instruction))
      && programReadsSlot(instruction, 'amount')) {
      if (isLoseLifeInstruction(instruction)
        && instruction.amount?.kind === 'sourceCounterCount'
        && typeof instruction.amount.counterType === 'string') {
        return { ...instruction,
          ...(instruction.seatId === 'controller' ? { seatId: actorSeatId } : {}),
        }
      }
      const amount = instruction.amount === 'sacrificedCreatureStat'
        ? sacrificedCreatureStat
        : instruction.amount
      if (!Number.isSafeInteger(amount) || amount < 0) return noEffectProgram()
      if (amount === 0) return []
      return {
        ...instruction,
        amount,
        ...(instruction.seatId === 'controller' || instruction.seatId === 'targetSeat'
          ? { seatId: instruction.seatId === 'controller' ? actorSeatId : targetSeat?.id ?? 'targetSeat' }
          : {}),
        ...(instruction.targetSeatId === 'targetSeat'
          ? { targetSeatId: targetSeat?.id ?? 'targetSeat' }
          : {}),
      }
    }
    if (instruction.type === 'effectProgram' && instruction.mana) {
      const programInstruction = instruction
      instruction = instruction.mana
      const manaProgram = (mana) => ({ ...programInstruction, mana })
      const manaInstructionIndex = ability.effect
        .filter((item) => item.mana !== undefined)
        .indexOf(originalInstruction)
      if (ability.mana.choice === 'colorBundle' || ability.mana.choice === 'manaBundle') {
        return chosenManaColors.map((color) => manaProgram({
          seatId: actorSeatId,
          color,
          amount: 1,
          ...(instruction.spellRestriction ? { spellRestriction: instruction.spellRestriction } : {}),
        }))
      }
      return manaProgram({
        ...instruction,
        seatId: instruction.seatId === 'targetSeat' ? targetSeat?.id ?? 'targetSeat' : actorSeatId,
        ...(instruction.color === 'sourceNotedManaType' ? { color: card.lastNotedManaType ?? 'colorless' } : {}),
        ...(['color', 'colors', 'commanderColor', 'graveyardColor', 'opponentLandColor',
          'basicLandColor', 'controlledLandColor', 'controlledLandType',
          'legendaryPermanentColor', 'targetPlayerColor', 'sourceChosenColor'].includes(ability.mana.choice)
          ? { color: chosenManaColor }
          : ['colorPair', 'anyColorPair'].includes(ability.mana.choice)
            ? { color: chosenManaColors[manaInstructionIndex] }
            : {}),
        ...(instruction.amount?.kind === 'removedCounterCountPlusOne'
          ? { amount: xValue + 1 }
          : instruction.amount?.kind === 'sacrificedArtifactCountTimesThree'
            ? { amount: additionalPermanentCostCards.length * 3 }
            : instruction.amount?.kind === 'sourceCounterCount'
            ? {}
            : {}),
        ...(instruction.amount && typeof instruction.amount === 'object'
          && instruction.amount.kind !== 'removedCounterCountPlusOne'
          ? { sourceCardId: card.id }
          : {}),
      })
    }
    if (instruction.damageSourceCardId === 'chosenDamageSource') {
      instruction = {
        ...instruction,
        damageSourceCardId: chosenDamageSource?.id ?? 'chosenDamageSource',
      }
    }
    if (instruction.type === PROGRAM_INSTRUCTION_TYPE) {
      if (instruction.sourceCardId === 'sourceCard') instruction = { ...instruction, sourceCardId: card.id }
      if (instruction.targetCardId === 'secondTargetCard' && !secondTarget) return noEffectProgram()
      if (instruction.targetCardId === 'targetCard') {
        const filledCardId = graveyardTarget?.id ?? target?.card.id
        return {
          ...instruction,
          ...(filledCardId !== undefined
            ? { targetCardId: filledCardId }
            : (instruction.targetSeatId === 'targetSeat' && targetSeat ? { targetCardId: undefined } : { targetCardId: 'targetCard' })),
          ...(instruction.targetSeatId === 'targetSeat' && targetSeat ? { targetSeatId: targetSeat.id } : {}),
          ...(instruction.manaValue === 'x' ? { manaValue: xValue } : {}),
          ...(instruction.secondTargetCardId === 'secondTargetCard'
            ? { secondTargetCardId: secondTarget?.card.id ?? 'secondTargetCard' } : {}),
        }
      }
      if (instruction.targetCardId === 'secondTargetCard') {
        return { ...instruction, targetCardId: secondTarget?.card.id ?? 'secondTargetCard',
          ...(instruction.secondTargetCardId === 'secondTargetCard'
            ? { secondTargetCardId: secondTarget?.card.id ?? 'secondTargetCard' } : {}) }
      }
    }
    if (isCreateTokensInstruction(instruction)
      && cardHasRule(card, 'golemTokenPowerToughnessEqualsChargeCounters', seats, turnState) === true
      && instruction.tokenName === 'Golem') {
      const power = getCounterAmount(card, 'charge')
      return {
        ...instruction,
        count: 1,
        tokenDefinition: {
          ...instruction.tokenDefinition,
          power,
          toughness: power,
        },
      }
    }
    if (isCreateTokensInstruction(instruction)
      && (instruction.tokenDefinition?.power === 'x' || instruction.tokenDefinition?.toughness === 'x')) {
      return { ...instruction, tokenDefinition: { ...instruction.tokenDefinition,
        ...(instruction.tokenDefinition.power === 'x' ? { power: xValue } : {}),
        ...(instruction.tokenDefinition.toughness === 'x' ? { toughness: xValue } : {}) } }
    }
    if (isCreateTokensInstruction(instruction) && instruction.count === 'sourceChargeCounters') {
      const count = getCounterAmount(card, 'charge')
      if (count === 0) return []
      return { ...instruction, count }
    }
    if (isCreateTokensInstruction(instruction) && instruction.count?.kind === 'sourceCounterCount') {
      const count = getCounterAmount(card, instruction.count.counterType)
      return count > 0 ? { ...instruction, count } : noEffectProgram()
    }
    if (instruction.count?.kind === 'sourceCounterCount') {
      return { ...instruction, count: getCounterAmount(card, instruction.count.counterType) }
    }
    if (isReturnGraveyardToHandInstruction(instruction)) {
      return graveyardTarget
        ? { ...instruction, targetCardId: graveyardTarget.id }
        : ability.target.multiple === true && ability.target.kind === 'graveyardCard'
          ? instruction
          : noEffectProgram()
    }
    if (programHasOp(instruction, 'modify') && programReadsSlot(instruction, 'effect')
      && ['sourceCard', 'targetCard', 'secondTargetCard', 'attachedCreature'].includes(instruction.effect?.targetCardId)) {
      const operation = instruction.effect.operation
      const resolvedOperation = operation && {
        ...operation,
        ...(operation.power === '-x' ? { power: -(xValue ?? 0) } : {}),
        ...(operation.toughness === '-x' ? { toughness: -(xValue ?? 0) } : {}),
      }
      const resolvedEffect = resolvedOperation
        ? { ...instruction.effect, operation: resolvedOperation }
        : instruction.effect
      if (instruction.effect.targetCardId === 'sourceCard') {
        return {
          ...instruction,
          effect: { ...resolvedEffect, targetCardId: card.id,
            ...(instruction.effect.sourceCardId === 'sourceCard' ? { sourceCardId: card.id } : {}) },
        }
      }
      if (instruction.effect.targetCardId === 'attachedCreature') {
        return typeof card.attachedToCardId === 'string'
          ? { ...instruction, effect: { ...resolvedEffect, targetCardId: card.attachedToCardId } }
          : noEffectProgram()
      }
      if (instruction.effect.targetCardId === 'secondTargetCard') {
        return secondTarget
          ? { ...instruction, effect: { ...resolvedEffect, targetCardId: secondTarget.card.id } }
          : noEffectProgram()
      }
      return target
        ? { ...instruction, effect: { ...resolvedEffect, targetCardId: target.card.id } }
        : noEffectProgram()
    }
    if (instruction.targetCardId === 'attachedCreature') {
      return typeof card.attachedToCardId === 'string'
        ? { ...instruction, targetCardId: card.attachedToCardId }
        : noEffectProgram()
    }
    if (instruction.targetStackObjectId === 'targetStackObject') {
      return { ...instruction, targetStackObjectId: targetStackObjectId ?? 'targetStackObject' }
    }
    if (isCounterStackObjectInstruction(instruction) && instruction.stackObjectId === 'targetStackObject') {
      return { ...instruction, stackObjectId: targetStackObjectId ?? 'targetStackObject' }
    }
    if (instruction.seatId === 'controller'
      || instruction.seatId === 'targetSeat'
      || instruction.seatId === 'targetController'
      || instruction.targetSeatId === 'targetController'
      || instruction.amount === 'targetManaValue'
      || instruction.targetSeatId === 'targetSeat'
      || instruction.targetCardId === 'targetCard'
      || instruction.targetCardId === 'secondTargetCard'
      || instruction.targetCardId === 'sourceCard'
      || instruction.sourceCardId === 'sourceCard'
      || instruction.secondTargetCardId === 'secondTargetCard') {
      return {
        ...instruction,
        ...(instruction.seatId === 'controller' ? { seatId: actorSeatId } : {}),
        ...(instruction.seatId === 'targetSeat' ? { seatId: targetSeat?.id ?? 'targetSeat' } : {}),
        ...(instruction.seatId === 'targetController' ? { seatId: target?.seat.id ?? 'targetController' } : {}),
        ...(instruction.targetSeatId === 'targetController' ? { targetSeatId: target?.seat.id ?? 'targetController' } : {}),
        ...(instruction.amount === 'targetManaValue' ? { amount: target?.card.cmc ?? 'targetManaValue' } : {}),
        ...(instruction.targetSeatId === 'targetSeat' ? { targetSeatId: targetSeat?.id ?? 'targetSeat' } : {}),
        ...(instruction.targetCardId === 'targetCard'
          ? (target ? { targetCardId: target.card.id }
            : (instruction.targetSeatId === 'targetSeat' && targetSeat ? { targetCardId: undefined } : { targetCardId: 'targetCard' }))
          : {}),
        ...(instruction.targetCardId === 'secondTargetCard' ? { targetCardId: secondTarget?.card.id ?? 'secondTargetCard' } : {}),
        ...(instruction.targetCardId === 'sourceCard' ? { targetCardId: card.id } : {}),
        ...(instruction.sourceCardId === 'sourceCard' ? { sourceCardId: card.id } : {}),
        ...(instruction.secondTargetCardId === 'secondTargetCard' ? { secondTargetCardId: secondTarget?.card.id ?? 'secondTargetCard' } : {}),
      }
    }
    return instruction
  })
  instructions = instructions.map((instruction) => {
    if (instruction.type === 'effectProgram' && ability.choiceCardZone !== undefined) {
      return {
        ...instruction,
        ...(instruction.targetSeatId === 'targetSeat' && targetSeat ? { targetSeatId: targetSeat.id } : {}),
        ...(choiceCard ? { choiceCardId: choiceCard.id } : {}),
      }
    }
    if (instruction.type === 'effectProgram' && instruction.amount?.kind === 'sourceCounterCount') {
      return { ...instruction, amount: getCounterAmount(card, instruction.amount.counterType) }
    }
    return instruction
  })
  const stackTargets = buildActivationStackTargets({
    ability,
    activationTargetSubtype,
    actorSeatId,
    card,
    choiceCard,
    damageTargetSeat,
    graveyardTarget,
    isGroupedTargetAbility,
    isMultipleTargetAbility,
    multipleTargets,
    oppChoiceFilter,
    secondTarget,
    selectedTargetSeatIds,
    target,
    targetSeat,
    targetStackObject,
    xValue,
  })
  if (ability.cost.returnEquipmentToHand === true && grantedEquipment) {
    instructions.push({ type: 'effectProgram',
      program: [{ op: 'move', objects: { card: grantedEquipment.card.id }, to: 'hand' }] })
  }
  if (typeof ability.transferEquipmentToTargetControllerUnlessSourceSubtype === 'string'
    && grantedEquipment && target) {
    instructions.unshift({ type: 'effectProgram', program: [{ op: 'mark',
      mark: 'equipmentToTargetControllerUnlessSourceSubtype', data: { equipmentCardId: grantedEquipment.card.id,
        targetCardId: target.card.id, unlessSubtype: ability.transferEquipmentToTargetControllerUnlessSourceSubtype } }] })
  }
  const precheck = validatePreCommitActivationCosts({
    ability,
    activationCostChangeResult,
    actorSeatId,
    additionalPermanentCostCards,
    card,
    costPayments,
    discardCostCards,
    grantedEquipment,
    grantedEquipmentCounterCost,
    hasRemoveAllCountersCost,
    hasRemoveAnyCountersCost,
    sacrificedCreature,
    sacrificedLand,
    seats,
    secondTarget,
    secondTargetCounterRemovals,
    sourceCounterRemovals,
    sourceZone,
    turnState,
    xValue,
  })
  if (!precheck.ok) return precheck
  const stackRequest = buildActivatedAbilityStackRequest({
    ability,
    abilityIndex,
    actorSeatId,
    card,
    choiceCard,
    chosenCardName,
    chosenDamageSource,
    costStackObject,
    grantedEquipment,
    instructions,
    secondTarget,
    seats,
    sourceZone,
    stackTargets,
    targetStackObject,
    turnState,
    xValue,
    additionalPermanentCostCards,
  })
  return {
    ok: true,
    stackRequest,
    instructions,
    costParts: precheck.costParts,
    costPartOptions: precheck.costPartOptions,
    additionalSacrificeSnapshots: precheck.additionalSacrificeSnapshots,
  }
}
