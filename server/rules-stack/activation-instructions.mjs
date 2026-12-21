import { validateActivationSacrificeCosts } from './activation-costs.mjs'
import { resolveCostBindings } from './activation-execution.mjs'
import { noEffectProgram } from '../engine/common-programs.mjs'
import { PROGRAM_INSTRUCTION_TYPE } from '../engine/index.mjs'
import {
  isAddCounterInstruction,
  isCounterStackObjectInstruction,
  isCreateTokensInstruction,
  isDealDamageInstruction,
  isDealDamageToEachOpponentInstruction,
  isGainLifeInstruction,
  isLoseLifeInstruction,
  isReturnGraveyardToHandInstruction,
  isSearchLibraryInstruction,
  programHasOp,
  programReadsSlot,
} from '../../shared/program-inspect.ts'
import { COST_PART_ZONES, costPartsForX, validateCostPayment } from '../engine/costs.mjs'
import { countBlackSymbolsInAbilityCost, getDroughtSwampSacrificeCount } from '../engine/domains/cost-and-static-modifiers.mjs'
import { isCostPaymentProhibited } from '../engine/domains/casting-and-spells.mjs'
import { deriveCardCharacteristics, findBattlefieldCard, hasLostAllAbilities } from '../rules-characteristics.mjs'
import { cardHasRule } from '../card-rules.mjs'
import { getCounterAmount, getCounterProperty } from '../rules-state/rules-counters.mjs'

function buildActivatedAbilityStackRequest({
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
}) {
  return {
    kind: 'activatedAbility',
    ...(typeof sourceZone === 'string' ? { sourceZone } : {}),
    controllerSeatId: actorSeatId,
    ownerSeatId: Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : actorSeatId,
    sourceCardId: card.id,
    cardSnapshot: card,
    ...(targetStackObject ? { targetStackObjectId: targetStackObject.id } : {}),
    ...(costStackObject ? {
      costExiledSpellId: costStackObject.id,
      costSpellSnapshot: structuredClone(costStackObject.cardSnapshot),
    } : {}),
    ...(ability.choiceCardTarget === true && choiceCard
      ? { targetCardId: choiceCard.id }
      : {}),
    ...(ability.chooseDamageSourceSeparately === true
      ? { chosenDamageSourceCardId: chosenDamageSource.id }
      : {}),
    ...(ability.cost.additionalPermanent?.action === 'tap'
      && additionalPermanentCostCards.length === 1
      ? {
        costTappedCreatureCardId: additionalPermanentCostCards[0].card.id,
        ...(additionalPermanentCostCards[0].card.battlefieldExits > 0
          ? { costTappedCreatureExits: additionalPermanentCostCards[0].card.battlefieldExits } : {}),
        costTappedCreaturePower: deriveCardCharacteristics(
          additionalPermanentCostCards[0].card,
          turnState.continuousEffects ?? [],
          seats,
          turnState,
        ).power,
      }
      : {}),
    ...(secondTarget ? { secondTargetCardId: secondTarget.card.id } : {}),
    ...(ability.choiceCardName === true
      ? { chosenCardName: chosenCardName.trim() }
      : {}),
    ...(Number.isSafeInteger(xValue) ? { xValue } : {}),
    ...(grantedEquipment ? { grantedByEquipmentCardId: grantedEquipment.card.id } : {}),
    activatedAbilityIndex: abilityIndex,
    // KA6: an exhaust ability ("whenever you activate an exhaust ability").
    ...(ability.restrictions.exhaust === true ? { exhaustAbility: true } : {}),
    ...(ability.target.multiple === true
      && typeof ability.target.kind === 'string'
      ? { targetKind: ability.target.kind }
      : {}),
    ...(ability.target.multiple === true
      && Number.isSafeInteger(ability.target.max)
      ? { maxTargets: ability.target.max }
      : {}),
    ...(ability.target.multiple === true ? { multipleTargets: true } : {}),
    label: `${card.name}'s ${
      ability.effect?.some((instruction) => programHasOp(instruction, 'gainLife'))
        ? 'life gain'
        : ability.effect?.some((instruction) => isDealDamageToEachOpponentInstruction(instruction))
          ? 'damage'
          : ability.effect?.some((instruction) => isLoseLifeInstruction(instruction))
            ? 'life loss'
            : ability.effect?.some((instruction) => isSearchLibraryInstruction(instruction))
              ? 'search'
              : 'activated'
    } ability`,
    ...(stackTargets.length > 0 ? { targets: stackTargets } : {}),
    instructions,
    ...(ability.mana.ability === true
      ? {
        manaAbility: true,
        tappedForMana: ability.cost.tap === true,
      }
      : {}),
  }
}

export function buildActivationInstructionsPhase(seats, turnState, request, ctx) {
  const {
    actorSeatId,
    cardId,
    abilityIndex,
    targetCardId,
    targetSeatId,
    secondTargetCardId,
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
    payment,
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
      if (isSearchLibraryInstruction(instruction)
        && instruction.searchValue === 'activationX') {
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
      // The damage of an any-target clause: X, or the source's counters,
      // counted as it resolves (its last-known counters once it was
      // sacrificed for the cost), as the legacy instruction was.
      const anyTargetDamageAmount = (amount) => amount === 'x' ? xValue
        : amount?.kind === 'sourceCounterCount'
          ? getCounterProperty(amount.counterType) === null ? 0 : { damageSourceCounters: amount.counterType }
          : amount
      // An any-target program: the chosen permanent, or else the chosen player.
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
      if (ability.target.kind === 'playerOrPlaneswalker'
        && instruction.targetCardId === 'targetCard') {
        return targetSeat
          ? { ...instruction, targetCardId: undefined, targetSeatId: targetSeat.id }
          : target
            ? { ...instruction, targetCardId: target.card.id, targetSeatId: undefined }
            : instruction
      }
      if (isAddCounterInstruction(instruction)
        && instruction.amount?.kind === 'targetPermanentManaValue') {
        const amount = Number.isSafeInteger(target?.card.cmc) ? target.card.cmc : 0
        return amount > 0
          ? { ...instruction, amount, targetCardId: target.card.id }
          : noEffectProgram()
      }
      if ((ability.target.additionalDamage === true
        || ability.target.filter === 'anyDamageTarget')
        && isDealDamageInstruction(instruction)) {
        return {
          ...instruction,
          amount: instruction.type === PROGRAM_INSTRUCTION_TYPE && programReadsSlot(instruction, 'amount')
            ? anyTargetDamageAmount(instruction.amount)
            : instruction.amount === 'x' ? xValue : instruction.amount,
          ...(target
            ? { targetCardId: target.card.id }
            : { targetCardId: undefined }),
          targetSeatId: ability.target.filter === 'anyDamageTarget'
            ? targetSeat?.id ?? damageTargetSeat?.id
            : damageTargetSeat?.id,
        }
      }
      if (isMultipleTargetAbility
        && instruction.targetCardId === 'targetCards') {
        return selectedTargetCardIds.map((selectedTargetId) => ({
          ...instruction,
          targetCardId: selectedTargetId,
        }))
      }
      // Every multiple-target ability fills the list placeholder (graveyard
      // and hand card targets included).
      if (isMultipleTargetAbility
        && instruction.targetCardIds === 'targetCards') {
        return { ...instruction, targetCardIds: selectedTargetCardIds }
      }
      if (isMultipleTargetAbility
        && instruction.effect?.targetCardId === 'targetCards') {
        return selectedTargetCardIds.map((selectedTargetId) => ({
          ...instruction,
          effect: {
            ...instruction.effect,
            targetCardId: selectedTargetId,
          },
        }))
      }
      if (isDealDamageInstruction(instruction)
        && instruction.amount?.kind === 'sourceCounterCount') {
        return {
          ...instruction,
          amount: getCounterAmount(card, instruction.amount.counterType),
          ...(instruction.targetSeatId === 'targetSeat'
            ? { targetSeatId: targetSeat?.id }
            : {}),
          ...(instruction.targetCardId === 'secondTargetCard'
            ? { targetCardId: secondTarget?.card.id }
            : {}),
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
        const sacrificedManaValue = Number.isSafeInteger(searchedArtifact?.card.cmc)
          ? searchedArtifact.card.cmc : 0
        return { ...instruction, seatId: actorSeatId,
          ...(instruction.sourceCardId === 'sourceCard' ? { sourceCardId: card.id } : {}),
          ...(instruction.searchValue === 'sacrificedArtifactManaValuePlusOne'
            ? { searchValue: String(sacrificedManaValue + 1) } : {}) }
      }
      // (A compiled clause reading its amount slot is filled the same way.)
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
      // "Add {mana}" (its description is the program's `mana` data).
      if (instruction.type === 'effectProgram' && instruction.mana) {
        const programInstruction = instruction
        instruction = instruction.mana
        const manaProgram = (mana) => ({ ...programInstruction, mana })
        const manaInstructionIndex = ability.effect
          .filter((item) => item.mana !== undefined)
          .indexOf(originalInstruction)
        if (ability.mana.choice === 'colorBundle') {
          return chosenManaColors.map((color) => manaProgram({
            seatId: actorSeatId,
            color,
            amount: 1,
            ...(instruction.spellRestriction
              ? { spellRestriction: instruction.spellRestriction }
              : {}),
          }))
        }
        if (ability.mana.choice === 'manaBundle') {
          return chosenManaColors.map((color) => manaProgram({
            seatId: actorSeatId,
            color,
            amount: 1,
            ...(instruction.spellRestriction
              ? { spellRestriction: instruction.spellRestriction }
              : {}),
          }))
        }
        return manaProgram({
          ...instruction,
          seatId: instruction.seatId === 'targetSeat'
            ? targetSeat?.id ?? 'targetSeat'
            : actorSeatId,
          ...(instruction.color === 'sourceNotedManaType'
            ? { color: card.lastNotedManaType ?? 'colorless' }
            : {}),
          ...(['color', 'colors', 'commanderColor', 'graveyardColor', 'opponentLandColor',
            'basicLandColor', 'controlledLandColor', 'controlledLandType',
            'legendaryPermanentColor', 'targetPlayerColor',
            'sourceChosenColor']
            .includes(ability.mana.choice)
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
      // Fill targeted effect programs from the target selected for this ability.
      if (instruction.type === PROGRAM_INSTRUCTION_TYPE) {
        // FC1: the source's own card slot ("this creature fights target creature").
        if (instruction.sourceCardId === 'sourceCard') instruction = { ...instruction, sourceCardId: card.id }
        if (instruction.targetCardId === 'secondTargetCard' && !secondTarget) return noEffectProgram()
        if (instruction.targetCardId === 'eventCard') return { ...instruction, targetCardId: event.cardId }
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
        && (instruction.tokenDefinition?.power === 'x'
          || instruction.tokenDefinition?.toughness === 'x')) {
        return { ...instruction, tokenDefinition: { ...instruction.tokenDefinition,
          ...(instruction.tokenDefinition.power === 'x' ? { power: xValue } : {}),
          ...(instruction.tokenDefinition.toughness === 'x' ? { toughness: xValue } : {}) } }
      }
      if (isCreateTokensInstruction(instruction)
        && instruction.count === 'sourceChargeCounters') {
        const count = getCounterAmount(card, 'charge')
        if (count === 0) return []
        return {
          ...instruction,
          count,
        }
      }
      if (isCreateTokensInstruction(instruction)
        && instruction.count?.kind === 'sourceCounterCount') {
        const count = getCounterAmount(card, instruction.count.counterType)
        return count > 0
          ? { ...instruction, count }
          : noEffectProgram()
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
      // (A compiled clause reading its effect whole is filled the same way.)
      if (programHasOp(instruction, 'modify') && programReadsSlot(instruction, 'effect')
        && ['sourceCard', 'targetCard', 'secondTargetCard', 'attachedCreature']
          .includes(instruction.effect?.targetCardId)) {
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
              ...(instruction.effect.sourceCardId === 'sourceCard'
                ? { sourceCardId: card.id } : {}) },
          }
        }
        if (instruction.effect.targetCardId === 'attachedCreature') {
          return typeof card.attachedToCardId === 'string'
            ? {
              ...instruction,
              effect: { ...resolvedEffect, targetCardId: card.attachedToCardId },
            }
            : noEffectProgram()
        }
        if (instruction.effect.targetCardId === 'secondTargetCard') {
          return secondTarget
            ? {
              ...instruction,
              effect: { ...resolvedEffect, targetCardId: secondTarget.card.id },
            }
            : noEffectProgram()
        }
        return target
          ? {
            ...instruction,
            effect: { ...resolvedEffect, targetCardId: target.card.id },
          }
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
      if (isCounterStackObjectInstruction(instruction)
        && instruction.stackObjectId === 'targetStackObject') {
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
          ...(instruction.seatId === 'targetSeat'
            ? { seatId: targetSeat?.id ?? 'targetSeat' }
            : {}),
          ...(instruction.seatId === 'targetController'
            ? { seatId: target?.seat.id ?? 'targetController' }
            : {}),
          ...(instruction.targetSeatId === 'targetController'
            ? { targetSeatId: target?.seat.id ?? 'targetController' }
            : {}),
          ...(instruction.amount === 'targetManaValue'
            ? { amount: target?.card.cmc ?? 'targetManaValue' }
            : {}),
          ...(instruction.targetSeatId === 'targetSeat'
            ? { targetSeatId: targetSeat?.id ?? 'targetSeat' }
            : {}),
          ...(instruction.targetCardId === 'targetCard'
            ? (target ? { targetCardId: target.card.id }
              : (instruction.targetSeatId === 'targetSeat' && targetSeat ? { targetCardId: undefined } : { targetCardId: 'targetCard' }))
            : {}),
          ...(instruction.targetCardId === 'secondTargetCard'
            ? { targetCardId: secondTarget?.card.id ?? 'secondTargetCard' }
            : {}),
          ...(instruction.targetCardId === 'sourceCard'
            ? { targetCardId: card.id }
            : {}),
          ...(instruction.sourceCardId === 'sourceCard'
            ? { sourceCardId: card.id }
            : {}),
          ...(instruction.secondTargetCardId === 'secondTargetCard'
            ? { secondTargetCardId: secondTarget?.card.id ?? 'secondTargetCard' }
            : {}),
        }
      }
      return instruction
    })
  instructions = instructions.map((instruction) => {
    if (instruction.type === 'effectProgram' && ability.choiceCardZone !== undefined) {
      return {
        ...instruction,
        ...(instruction.targetSeatId === 'targetSeat' && targetSeat
          ? { targetSeatId: targetSeat.id } : {}),
        ...(choiceCard ? { choiceCardId: choiceCard.id } : {}),
      }
    }
    // The source's counters as it was sacrificed (Time Bomb).
    if (instruction.type === 'effectProgram'
      && instruction.amount?.kind === 'sourceCounterCount') {
      return { ...instruction, amount: getCounterAmount(card, instruction.amount.counterType) }
    }
    return instruction
  })
  const stackTargets = [
    ...(['player', 'playerOrPlaneswalker'].includes(ability.target.kind) && targetSeat
      ? [{ seatId: targetSeat.id }]
      : []),
    ...(ability.target.seatController === 'opponent' && targetSeat
      ? [{ seatId: targetSeat.id }]
      : []),
    ...(ability.target.opponentChooses === true && oppChoiceFilter === 'anyDamageTarget'
      && targetSeat && !target
      ? [{ seatId: targetSeat.id }]
      : []),
    ...selectedTargetSeatIds.map((seatId) => ({ seatId })),
    ...(isMultipleTargetAbility
      && !['graveyardCard', 'handCard'].includes(ability.target.kind)
      ? multipleTargets.map((item) => ({
      cardId: item.card.id,
      requirePermanent: true,
      ...(ability.target.count === 'x' && ability.target.filter === 'land'
        ? { requireLand: true }
        : { requireCreature: true }),
      ...(ability.target.count === 'x' && ability.target.filter !== 'land'
        ? { requirePowerAtMost: ability.target.power } : {}),
      ...(ability.target.count === 'x' ? {} : { requireController: true }),
    })) : []),
    ...(isGroupedTargetAbility ? multipleTargets.flatMap((item, index) => item ? [{
      cardId: item.card.id,
      requirePermanent: true,
      ...(ability.target.groups[index] === 'artifact' ? { requireArtifact: true } : {}),
      ...(ability.target.groups[index] === 'creature' ? { requireCreature: true } : {}),
      ...(ability.target.groups[index] === 'land' ? { requireLand: true } : {}),
    }] : []) : []),
    ...(target ? [{
      cardId: target.card.id,
      ...(ability.target.kind === 'playerOrPlaneswalker'
        ? { requirePermanent: true, requirePlaneswalker: true }
        : {}),
      ...(ability.target.additionalDamage === true || ability.target.filter === 'anyDamageTarget'
        ? { requirePermanent: true, requireAnyDamageTarget: true }
        : {}),
      ...(ability.target.filter === 'land' || ability.target.filter === 'nonbasic-land'
        ? { requireLand: true } : {}),
      ...(ability.target.mustBeSnow ? { requireSnow: true } : {}),
      ...(ability.target.mustBeNonSnow ? { requireNonSnow: true } : {}),
      ...(ability.target.mustBeBasic ? { requireBasic: true } : {}),
      ...(ability.target.filter === 'auraAttachedToCreature'
        ? { requirePermanent: true, requireAuraAttachedToCreature: true }
        : {}),
      ...(ability.target.filter === 'permanent' ? { requirePermanent: true } : {}),
      ...(ability.target.kind === 'permanent' ? { requirePermanent: true } : {}),
      ...(ability.target.kind === 'creature' ? { requirePermanent: true, requireCreature: true } : {}),
      ...(ability.target.filter === 'room'
        ? { requirePermanent: true, requireEnchantment: true, requireSubtype: 'Room' }
        : {}),
      ...(ability.target.filter === 'artifactOrEnchantment'
        ? { requirePermanent: true, requireArtifactOrEnchantment: true }
        : {}),
      ...(ability.target.filter === 'artifactOrCreature'
        ? { requirePermanent: true, requireArtifactOrCreature: true }
        : {}),
      ...(ability.target.filter === 'artifactCreatureOrLand'
        ? { requirePermanent: true, requireArtifactCreatureOrLand: true }
        : {}),
      ...(ability.target.filter === 'creatureOrEnchantment'
        ? { requirePermanent: true, requireCreatureOrEnchantment: true }
        : {}),
      ...(ability.target.filter === 'nonbasic-land' ? { requireNonbasicLand: true } : {}),
      ...(ability.target.filter === 'nonlandPermanent'
        ? { requirePermanent: true, requireNonlandPermanent: true }
        : {}),
      ...(ability.target.filter === 'vehicle'
        ? { requirePermanent: true, requireVehicle: true }
        : {}),
      ...(ability.target.filter === 'mount'
        ? { requirePermanent: true, requireSubtype: 'Mount' }
        : {}),
      ...(ability.target.filter === 'creatureOrVehicle'
        ? { requirePermanent: true, requireCreatureOrVehicle: true }
        : {}),
      ...(ability.target.filter === 'creatureOrPlaneswalker'
        ? { requirePermanent: true, requireCreatureOrPlaneswalker: true }
        : {}),
      ...(ability.target.filter === 'mountOrVehicle'
        ? { requirePermanent: true, requireMountOrVehicle: true }
        : {}),
      ...(ability.target.filter === 'creature' ? { requireCreature: true } : {}),
      ...(ability.target.kind === 'permanent' ? { requirePermanent: true } : {}),
      ...(ability.target.kind === 'creature' ? { requirePermanent: true, requireCreature: true } : {}),
      ...(ability.target.filter === 'artifact' ? { requirePermanent: true, requireArtifact: true } : {}),
      ...(ability.target.mustHaveActivatedTapAbility === true
        ? { requireActivatedAbilityWithTapCost: true }
        : {}),
      ...(ability.target.filter === 'artifactCreature'
        ? { requirePermanent: true, requireArtifact: true, requireCreature: true }
        : {}),
      ...(ability.target.filter === 'noncreatureArtifact'
        ? { requirePermanent: true, requireArtifact: true, requireNoncreature: true }
        : {}),
      ...(ability.target.controller === 'controller' ? { requireController: true } : {}),
      ...(ability.target.controller === 'opponent' && ![ability.target.filter, ability.target.kind].includes('playerOrPlaneswalker')
        ? { requireOpponentControlled: true } : {}),
      ...(ability.target.artifact ? { requireArtifact: true } : {}),
      ...(ability.target.nonToken ? { requireNonToken: true } : {}),
      ...(ability.target.nonblack ? { requireNonblack: true } : {}),
      ...(ability.target.manaValueEqualsX ? { requireManaValue: xValue } : {}),
      ...(ability.target.powerAtMostX ? { requirePowerAtMost: xValue } : {}),
      ...(ability.target.powerEqualsX === true
        ? { requirePowerAtLeast: xValue, requirePowerAtMost: xValue }
        : {}),
      ...(ability.target.powerAtMostIslandCount
        ? { requirePowerAtMostIslandCount: true }
        : {}),
      ...(ability.target.owner === 'controller' ? { requireOwner: true } : {}),
      ...(ability.target.mustBeAttacking ? { requireAttacking: true } : {}),
      ...(ability.target.attackedThisTurn ? { requireAttackedThisTurn: true } : {}),
      ...(ability.target.mustBeAttackingController
        ? { requireAttackingByDefenderSeat: actorSeatId }
        : {}),
      ...(ability.target.mustBeBlocking ? { requireBlocking: true } : {}),
      ...(ability.target.mustBlockSourceCreature
        ? { requireBlockingAttackerCardId: card.id }
        : {}),
      ...(activationTargetSubtype ? { requireSubtype: activationTargetSubtype } : {}),
      ...(ability.target.subtypes ? { requireAnySubtype: ability.target.subtypes } : {}),
      ...(ability.target.excludedSubtype
        ? { requireNotSubtype: ability.target.excludedSubtype }
        : {}),
      ...(ability.target.enteredThisTurn ? { requireEnteredThisTurn: true } : {}),
      ...(ability.target.flying ? { requireFlying: true } : {}),
      ...(ability.target.mustNotHaveFlying ? { requireNonFlying: true } : {}),
      ...(ability.target.mustBeAttackingOrBlocking
        ? { requireAttackingOrBlocking: true }
        : {}),
      ...(ability.target.keyword ? { requireKeyword: ability.target.keyword } : {}),
      ...(ability.target.powerMax !== undefined
        ? { requirePowerAtMost: ability.target.powerMax }
        : {}),
      ...(ability.target.power !== undefined
        ? {
          requirePowerAtLeast: ability.target.power,
          requirePowerAtMost: ability.target.power,
        }
        : {}),
      ...(ability.target.toughness !== undefined
        ? {
          requireToughnessAtLeast: ability.target.toughness,
          requireToughnessAtMost: ability.target.toughness,
        }
        : {}),
      ...(ability.target.legendary ? { requireLegendary: true } : {}),
      ...(ability.target.commander ? { requireCommander: true } : {}),
      ...(ability.target.colorless ? { requireColorless: true } : {}),
      ...(ability.target.hasAnyCounter ? { requireAnyCounter: true } : {}),
    }] : []),
    ...(damageTargetSeat && ability.target.additionalDamage === true
      ? [{ seatId: damageTargetSeat.id }]
      : []),
    ...(targetStackObject ? [{
      stackObjectId: targetStackObject.id,
      ...(ability.target.stackFilter === 'instantOrAuraTargetingControllerPermanent'
        ? { requireInstantOrAuraTargetingControllerPermanent: true }
        : ability.target.stackFilter === 'instantSorceryTargetingController'
          ? { requireInstantOrSorcery: true }
        : ability.target.stackFilter === 'activatedOrTriggeredAbility'
          ? { requireActivatedOrTriggeredAbility: true }
        : ability.target.stackFilter === 'triggeredAbility'
          ? { requireController: true, requireTriggeredAbility: true }
        : ability.target.stackFilter === 'noncreatureSpell'
          ? { requireNoncreatureSpell: true }
        : ability.target.stackFilter === 'permanentSpell'
          ? { requirePermanentSpell: true }
        : ability.target.stackFilter === 'instantSorcery'
          ? {
            requireInstantOrSorcery: true,
            ...(ability.target.stackController === 'controller' ? { requireController: true } : {}),
          }
        : ability.target.stackFilter === 'singlePlayerTargetingController'
          ? { requireSinglePlayerTargetingController: true }
        : {
          ...(ability.target.stackController === 'controller' ? { requireController: true } : {}),
        }),
    }] : []),
    ...(secondTarget ? [{
      cardId: secondTarget.card.id,
      ...(ability.target.secondFilter === 'exileCreatureWithMemory'
        ? {
          zone: 'exile',
          requireCreature: true,
          requireMemoryCounterAtLeast: 1,
        }
        : ability.target.secondFilter === 'creature'
        ? { requireCreature: true }
        : ability.target.secondFilter === 'land'
          ? { requireLand: true }
          : { requirePermanent: true }),
      ...(ability.target.secondMustBeBlocking ? { requireBlocking: true } : {}),
      ...(ability.target.secondController === 'controller' ? { requireController: true } : {}),
      ...(ability.target.secondController === 'opponent' ? { requireOpponentControlled: true } : {}),
    }] : []),
    ...(targetSeat && ability.target.opponentChooses !== true
      && ability.target.opponentChoosesRedirect !== true && !target
      && !['player', 'playerChoice'].includes(ability.target.kind)
      ? [{ seatId: targetSeat.id }]
      : []),
    ...(graveyardTarget ? [{
      cardId: graveyardTarget.id,
      zone: 'graveyard',
      ...(ability.target.graveyardController === 'opponent'
        ? { requireOpponentControlled: true }
        : ability.target.graveyardController !== 'any' ? { requireController: true } : {}),
      ...(ability.target.graveyardFilter === 'any'
        ? {} : { requireLandGraveyardFilter: ability.target.graveyardFilter ?? 'permanent' }),
    }] : []),
    ...(ability.choiceCardTarget === true && choiceCard ? [{
      cardId: choiceCard.id,
      zone: 'exile',
      requireCreature: ability.choiceCardTargetFilter === 'creature',
      requireExiledWithSourceCard: true,
    }] : []),
  ]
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
  const sacrificeCostCardIds = [
    ...(ability.cost.additionalPermanent?.action === 'sacrifice'
      ? additionalPermanentCostCards.map((permanent) => permanent.card.id)
      : []),
    ...(sacrificedLand ? [sacrificedLand.card.id] : []),
    ...(sacrificedCreature ? [sacrificedCreature.card.id] : []),
    ...(sourceZone === 'battlefield' && ability.cost.exileSource !== true
      && ability.cost.sacrificeSource !== false && ability.cost.unattachSource !== true
      ? [card.id]
      : []),
    ...(sourceZone === 'battlefield' && ability.cost.sacrificeGrantedEquipment === true
      && grantedEquipment
      ? [grantedEquipment.card.id]
      : []),
  ]
  if (sacrificeCostCardIds.some((id) => {
    const f = findBattlefieldCard(seats, id)
    return f && isCostPaymentProhibited(seats, turnState, 'sacrifice', f.card,
      deriveCardCharacteristics(f.card, turnState.continuousEffects ?? [], seats, turnState))
  })) {
    return { ok: false, error: 'Players cannot sacrifice nonland permanents to activate abilities right now.' }
  }
  const sourceHasSeparateDepartureCost = sourceZone === 'battlefield'
    && (ability.cost.exileSource === true
      || (ability.cost.sacrificeSource !== false && ability.cost.unattachSource !== true)
      || ability.cost.returnSourceToHand === true
    || ability.cost.putSourceOnLibraryBottom === true)
  const additionalCostAlsoRemovesSource = ['sacrifice', 'exile', 'returnToHand']
    .includes(ability.cost.additionalPermanent?.action)
    && additionalPermanentCostCards.some((permanent) => permanent.card.id === card.id)
  if (sourceHasSeparateDepartureCost && additionalCostAlsoRemovesSource) {
    return { ok: false, error: 'The source cannot pay multiple zone-changing costs.' }
  }
  const additionalDepartureCardIds = ['sacrifice', 'exile', 'returnToHand']
    .includes(ability.cost.additionalPermanent?.action)
    ? additionalPermanentCostCards.map((permanent) => permanent.card.id)
    : []
  const otherDepartureCardIds = [
    ...(sacrificedLand ? [sacrificedLand.card.id] : []),
    ...(sacrificedCreature ? [sacrificedCreature.card.id] : []),
    ...(sourceHasSeparateDepartureCost ? [card.id] : []),
  ]
  if (new Set([...additionalDepartureCardIds, ...otherDepartureCardIds]).size
    !== additionalDepartureCardIds.length + otherDepartureCardIds.length) {
    return { ok: false, error: 'A permanent cannot pay more than one zone-changing cost.' }
  }
  const sacrificeCostValidation = validateActivationSacrificeCosts(seats, sacrificeCostCardIds)
  if (!sacrificeCostValidation.ok) return sacrificeCostValidation
  // Shared cost parts (imported abilities, server/engine/costs.mjs), chosen as
  // `costPayments`. The source may pay one ("Sacrifice a Goblin" on a Goblin)
  // unless another cost already takes it or {T} taps it.
  // XC1: "sacrifice X lands": the X announced for the ability.
  const droughtSwamps = getDroughtSwampSacrificeCount(seats, turnState, countBlackSymbolsInAbilityCost(ability.cost), cardHasRule, hasLostAllAbilities)
  const costParts = [
    ...costPartsForX(ability.cost.parts ?? [], xValue),
    ...(activationCostChangeResult.additionalParts ?? []),
    ...(droughtSwamps > 0 ? [{ sacrifice: { filter: { subtype: 'Swamp' }, count: droughtSwamps } }] : []),
  ]
  const sourceLeavesByCost = sourceHasSeparateDepartureCost || ability.cost.discardSource === true
    || ability.cost.exileSource === true || ability.cost.putSourceOnLibraryBottom === true
  const costPartOptions = { payer: 'this ability',
    sourceMayPay: (kind) => !sourceLeavesByCost && COST_PART_ZONES[kind] === sourceZone
      && !(['tapUntapped', 'waterbend'].includes(kind) && ability.cost.tap === true)
      // RV45: {Q} already untaps it.
      && !(kind === 'untapTapped' && ability.cost.untapSource === true) }
  if (costParts.length) {
    const costPartError = validateCostPayment(seats, turnState, actorSeatId, card.id, costParts, costPayments ?? [],
      costPartOptions)
    if (costPartError) return { ok: false, error: costPartError }
    const otherCostCardIds = new Set([...additionalPermanentCostCards.map((permanent) => permanent.card.id),
      sacrificedLand?.card.id, sacrificedCreature?.card.id, ...discardCostCards.map((discarded) => discarded?.id)])
    if ((costPayments ?? []).some((payment) => (payment?.cardIds ?? []).some((id) => otherCostCardIds.has(id)))) {
      return { ok: false, error: 'An object cannot pay more than one cost.' }
    }
  } else if (costPayments !== undefined) {
    return { ok: false, error: 'That ability has no costs to choose objects for.' }
  }
  const counterRequirementsByCard = new Map()
  const addCounterRequirement = (targetCard, counterType, amount) => {
    if (typeof targetCard?.id !== 'string'
      || typeof counterType !== 'string' || !Number.isSafeInteger(amount) || amount <= 0) return
    let requirement = counterRequirementsByCard.get(targetCard.id)
    if (!requirement) {
      requirement = { card: targetCard, byType: new Map() }
      counterRequirementsByCard.set(targetCard.id, requirement)
    }
    requirement.byType.set(
      counterType,
      (requirement.byType.get(counterType) ?? 0) + amount,
    )
  }
  if (ability.cost.removeTimeCounters !== undefined) {
    addCounterRequirement(card, 'time', ability.cost.removeTimeCounters)
  }
  if (ability.cost.removeCounter !== undefined && ability.cost.removeCounter.counterType !== 'any') {
    addCounterRequirement(
      card,
      ability.cost.removeCounter.counterType,
      ability.cost.removeCounter.amount === 'x' ? xValue : ability.cost.removeCounter.amount,
    )
  }
  for (const { counterType, amount } of sourceCounterRemovals) addCounterRequirement(card, counterType, amount)
  if (ability.cost.sourceCounter !== undefined) {
    addCounterRequirement(
      card,
      ability.cost.sourceCounter.counterType,
      ability.cost.sourceCounter.amount,
    )
  }
  if (hasRemoveAnyCountersCost) {
    addCounterRequirement(card, ability.cost.removeAnyCounters.counterType, xValue)
  }
  if (hasRemoveAllCountersCost) {
    addCounterRequirement(card, ability.cost.removeAllCounters.counterType, xValue)
  }
  if (ability.cost.additionalPermanent?.action === 'removeCounters') {
    let remainingCounterCost = ability.cost.additionalPermanent.amount
    const counterType = ability.cost.additionalPermanent.counterType
    for (const permanent of additionalPermanentCostCards) {
      const removed = Math.min(remainingCounterCost, getCounterAmount(permanent.card, counterType))
      addCounterRequirement(permanent.card, counterType, removed)
      remainingCounterCost -= removed
      if (remainingCounterCost <= 0) break
    }
  }
  if (secondTarget) {
    for (const { counterType, amount } of secondTargetCounterRemovals) {
      addCounterRequirement(secondTarget.card, counterType, amount)
    }
  }
  if (ability.removeAllCountersFromGrantedEquipment !== undefined && grantedEquipment) {
    addCounterRequirement(
      grantedEquipment.card,
      ability.removeAllCountersFromGrantedEquipment,
      grantedEquipmentCounterCost,
    )
  }
  for (const { card: counterCard, byType } of counterRequirementsByCard.values()) {
    for (const [counterType, amount] of byType) {
      if (getCounterAmount(counterCard, counterType) >= amount) continue
      return { ok: false, error: counterCard.id === card.id
        ? 'The source does not have enough counters to pay the combined ability costs.'
        : 'The selected permanent does not have enough counters to pay the combined ability costs.' }
    }
  }
  // The permanents sacrificed as an additional cost, as they last existed on
  // the battlefield ("the sacrificed creature's power"; SP1).
  const additionalSacrificeSnapshots = ability.cost.additionalPermanent?.action === 'sacrifice'
    ? additionalPermanentCostCards.filter((permanent) => permanent?.card).map((permanent) => {
      const characteristics = deriveCardCharacteristics(permanent.card, turnState.continuousEffects ?? [], seats, turnState)
      return { id: permanent.card.id, name: permanent.card.name, power: characteristics.power,
        toughness: characteristics.toughness, manaValue: permanent.card.cmc }
    })
    : []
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
    costParts,
    costPartOptions,
    additionalSacrificeSnapshots,
  }
}
