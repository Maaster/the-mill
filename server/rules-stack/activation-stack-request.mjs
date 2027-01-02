import {
  isDealDamageToEachOpponentInstruction,
  isLoseLifeInstruction,
  isSearchLibraryInstruction,
  programHasOp,
} from '../../shared/program-inspect.ts'
import { deriveCardCharacteristics } from '../rules-characteristics.mjs'

export function buildActivationStackTargets({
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
}) {
  return [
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
}

export function buildActivatedAbilityStackRequest({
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
    ...(ability.choiceCardName === true && typeof chosenCardName === 'string' && chosenCardName.trim().length > 0
      ? { chosenCardName: chosenCardName.trim() }
      : {}),
    ...(Number.isSafeInteger(xValue) ? { xValue } : {}),
    ...(grantedEquipment ? {
      grantedByEquipmentCardId: grantedEquipment.card.id,
      grantedByEquipmentExits: grantedEquipment.card.battlefieldExits ?? 0,
    } : {}),
    activatedAbilityIndex: abilityIndex,
    ...(ability.restrictions.exhaust === true ? { exhaustAbility: true } : {}),
    ...(ability.target.multiple === true && typeof ability.target.kind === 'string'
      ? { targetKind: ability.target.kind }
      : {}),
    ...(ability.target.multiple === true && Number.isSafeInteger(ability.target.max)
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
