import { deriveCardCharacteristics, findBattlefieldCard, countLandsWithSubtype, isCreature } from '../rules-characteristics.mjs'
import { hasSubtype } from '../rules-mana.mjs'
import { getCardActivatedAbilities } from '../card-rules.mjs'
import { isLegalTarget } from '../rules-targeting.mjs'
import { isRoomCard } from '../faces/room-rules.mjs'
import { attackedThisTurn } from '../../shared/attacked-key.ts'

export function shareCreatureType(firstCharacteristics, secondCharacteristics) {
  if (!firstCharacteristics || !secondCharacteristics) return false
  const firstTypes = new Set((firstCharacteristics.typeLine.split(/\s+[—-]\s+/, 2)[1] ?? '')
    .split(/\s+/).map((type) => type.toLocaleLowerCase('en')).filter(Boolean))
  return (secondCharacteristics.typeLine.split(/\s+[—-]\s+/, 2)[1] ?? '')
    .split(/\s+/)
    .some((type) => firstTypes.has(type.toLocaleLowerCase('en')))
}

export function resolveActivationTargetSelections(
  seats,
  turnState,
  actorSeatId,
  seat,
  card,
  ability,
  request,
) {
  const { targetCardIds, targetSeatId, selectedTargetSeatIdsInput } = request
  const isMultipleTargetAbility = ability.target.multipleBySubtype === 'Bobblehead'
    || ['x', 'anyNumber'].includes(ability.target.count)
    || ability.target.multiple === true
      && ['graveyardCard', 'handCard'].includes(ability.target.kind)
  const isGroupedTargetAbility = Array.isArray(ability.target.groups)
    && ability.target.groups.length > 0
  if (targetCardIds !== undefined && !isMultipleTargetAbility && !isGroupedTargetAbility) {
    return { ok: false, error: 'That land ability does not use multiple card targets.' }
  }
  const selectedTargetCardIds = isMultipleTargetAbility || isGroupedTargetAbility
    ? (targetCardIds === undefined
      ? isGroupedTargetAbility ? Array(ability.target.groups.length).fill(null) : []
      : targetCardIds)
    : []
  const multipleTargets = (isMultipleTargetAbility || isGroupedTargetAbility)
    && Array.isArray(selectedTargetCardIds)
    ? selectedTargetCardIds.map((id) => {
      if (ability.target.kind === 'graveyardCard') {
        const seatWithCard = seats.find((candidate) =>
          candidate.graveyardCards?.some((item) => item.id === id))
        return seatWithCard
          ? {
            seat: seatWithCard,
            card: seatWithCard.graveyardCards.find((item) => item.id === id),
          }
          : null
      }
      if (ability.target.kind === 'handCard') {
        return seat.handCards?.some((item) => item.id === id)
          ? { seat, card: seat.handCards.find((item) => item.id === id) }
          : null
      }
      return findBattlefieldCard(seats, id)
    })
    : []
  const isMultiPlayerTargetAbility = ['anyNumber', 'exactlyTwo']
    .includes(ability.target.playerChoice)
  if (selectedTargetSeatIdsInput !== undefined && !isMultiPlayerTargetAbility) {
    return { ok: false, error: 'That land ability does not use multiple player targets.' }
  }
  const selectedTargetSeatIds = isMultiPlayerTargetAbility
    ? (selectedTargetSeatIdsInput
      ?? (ability.target.playerChoice === 'anyNumber' && Number.isSafeInteger(targetSeatId)
        ? [targetSeatId] : []))
    : []
  if (isMultiPlayerTargetAbility
    && (!Array.isArray(selectedTargetSeatIds)
      || selectedTargetSeatIds.length > 8
      || ability.target.playerChoice === 'exactlyTwo' && selectedTargetSeatIds.length !== 2
      || new Set(selectedTargetSeatIds).size !== selectedTargetSeatIds.length
      || selectedTargetSeatIds.some((seatId) => !Number.isSafeInteger(seatId)
        || !seats.some((targetSeat) => targetSeat.id === seatId
          && targetSeat.resumeToken && !targetSeat.isEliminated)
        || !isLegalTarget(seats, turnState, { seatId }, actorSeatId, card)))) {
    return {
      ok: false,
      error: ability.target.playerChoice === 'exactlyTwo'
        ? 'Choose exactly two distinct legal players for that ability.'
        : 'Choose any number of legal players for that ability.',
    }
  }
  return {
    ok: true,
    isGroupedTargetAbility,
    isMultiPlayerTargetAbility,
    isMultipleTargetAbility,
    multipleTargets,
    selectedTargetCardIds,
    selectedTargetSeatIds,
  }
}


export function validatePrimaryActivationTargets({
  seats,
  turnState,
  actorSeatId,
  cardId,
  targetCardId,
  targetSeatId,
  graveyardCardId,
  damageTargetSeatId,
  xValue,
  seat,
  card,
  ability,
  activationTargetSubtype,
  isGroupedTargetAbility,
  isMultipleTargetAbility,
  multipleTargets,
  selectedTargetCardIds,
  isCardTargetAbility,
  target,
  targetSeat,
  damageTargetSeat,
  oppChoiceFilter,
}) {
  if (ability.target.kind === 'playerOrPlaneswalker') {
    const hasCardTarget = typeof targetCardId === 'string'
    const hasPlayerTarget = Number.isSafeInteger(targetSeatId)
    const legalPlayer = targetSeat && isLegalTarget(seats, turnState,
      { seatId: targetSeatId }, actorSeatId, card)
      && (ability.target.controller !== 'opponent' || targetSeatId !== actorSeatId)
    const targetCharacteristics = target
      ? deriveCardCharacteristics(target.card, turnState.continuousEffects ?? [], seats, turnState)
      : null
    const legalPlaneswalker = target && targetCharacteristics
      && /\bPlaneswalker\b/i.test(targetCharacteristics.typeLine)
      && isLegalTarget(seats, turnState, { cardId: target.card.id, requirePermanent: true, requirePlaneswalker: true }, actorSeatId, card)
    if (hasCardTarget === hasPlayerTarget || hasCardTarget && !legalPlaneswalker
      || hasPlayerTarget && !legalPlayer) {
      return { ok: false, error: 'Choose a legal opponent or planeswalker target.' }
    }
  } else if (isMultipleTargetAbility) {
    const zoneCardSelection = ['graveyardCard', 'handCard'].includes(ability.target.kind)
    const maximumTargets = zoneCardSelection
      ? ability.target.kind === 'handCard'
        ? (seat.handCards ?? []).length
        : (ability.target.graveyardController === 'controller'
          ? seat.graveyardCards ?? []
          : seats.flatMap((candidate) => candidate.graveyardCards ?? []))
          .filter((candidate) => ability.target.filter !== 'creature'
            || /\bCreature\b/i.test(candidate.type_line ?? '')).length
      : (ability.target.count === 'x' && ability.target.filter === 'land'
        ? seats.flatMap((candidate) => candidate.battlefieldCards ?? [])
        : seat.battlefieldCards ?? []).filter((permanent) => {
      const characteristics = deriveCardCharacteristics(
        permanent,
        turnState.continuousEffects ?? [],
        seats,
        turnState,
      )
      return ability.target.count === 'x'
        ? ability.target.filter === 'land'
          ? /\bLand\b/i.test(characteristics.typeLine)
          : isCreature(permanent, characteristics) && characteristics.power <= ability.target.power
        : ability.target.count === 'anyNumber'
          ? isCreature(permanent, characteristics)
          : /\bArtifact\b/i.test(characteristics.typeLine)
          && hasSubtype(permanent, ability.target.multipleBySubtype, seats, turnState)
    }).length
    const maximumSelectedTargets = ability.target.count === 'x' ? xValue : maximumTargets
    if (targetCardId !== undefined
      || !Array.isArray(selectedTargetCardIds)
      || selectedTargetCardIds.length > maximumSelectedTargets
      || ability.target.count === 'x' && selectedTargetCardIds.length !== xValue
      || selectedTargetCardIds.length > 20
      || new Set(selectedTargetCardIds).size !== selectedTargetCardIds.length
      || multipleTargets.some((item) => !item || (zoneCardSelection
        ? ability.target.kind === 'handCard'
          ? item.seat.id !== actorSeatId
          : ability.target.graveyardController === 'controller'
            ? item.seat.id !== actorSeatId
            : false
        : !isLegalTarget(seats, turnState, {
          cardId: item.card.id,
          ...(ability.target.count === 'x' && ability.target.filter === 'land'
            ? { requireLand: true }
            : { requireCreature: true }),
          ...(ability.target.count === 'anyNumber' ? { requireController: true } : {}),
          ...(ability.target.count === 'x' && ability.target.filter !== 'land'
            ? { requirePowerAtMost: ability.target.power } : {}),
        }, actorSeatId, card)))) {
      return {
        ok: false,
        error: zoneCardSelection
          ? `Choose any number of legal cards in your ${ability.target.kind === 'handCard' ? 'hand' : 'graveyard'}.`
          : ability.target.count === 'x' && ability.target.filter === 'land'
            ? 'Choose exactly X legal lands.'
          : ability.target.count === 'x'
          ? 'Choose exactly X legal creatures with power 2 or less.'
          : ability.target.count === 'anyNumber'
            ? 'Choose any number of creatures you control.'
            : 'Choose up to one legal creature you control for each Bobblehead you control.',
      }
    }
  } else if (isGroupedTargetAbility) {
    if (targetCardId !== undefined || targetSeatId !== undefined
      || !Array.isArray(selectedTargetCardIds)
      || selectedTargetCardIds.length !== ability.target.groups.length
      || new Set(selectedTargetCardIds.filter((id) => typeof id === 'string')).size
        !== selectedTargetCardIds.filter((id) => typeof id === 'string').length
      || selectedTargetCardIds.some((id, index) => {
        if (id === null || id === undefined) return false
        if (typeof id !== 'string') return true
        const found = findBattlefieldCard(seats, id)
        if (!found) return true
        const characteristics = deriveCardCharacteristics(
          found.card, turnState.continuousEffects ?? [], seats, turnState,
        )
        const typeLine = characteristics.typeLine
        const targetKind = ability.target.groups[index]
        const kindMatches = targetKind === 'artifact'
          ? /\bArtifact\b/i.test(typeLine)
          : targetKind === 'creature'
            ? isCreature(found.card, characteristics)
            : targetKind === 'land' ? /\bLand\b/i.test(typeLine) : false
        return !kindMatches || !isLegalTarget(seats, turnState, {
          cardId: found.card.id,
          requirePermanent: true,
          ...(targetKind === 'artifact' ? { requireArtifact: true } : {}),
          ...(targetKind === 'creature' ? { requireCreature: true } : {}),
          ...(targetKind === 'land' ? { requireLand: true } : {}),
        }, actorSeatId, card)
      })) {
      return { ok: false, error: 'Choose up to one legal artifact, creature, and land target in that order.' }
    }
  } else if (ability.target.kind === 'player') {
    if (['anyNumber', 'exactlyTwo'].includes(ability.target.playerChoice)
      ? targetCardId !== undefined || damageTargetSeatId !== undefined
        || graveyardCardId !== undefined
      : !targetSeat
        || targetCardId !== undefined && ability.target.additionalDamage !== true
          && ability.choiceCardZone === undefined
        || damageTargetSeatId !== undefined && ability.target.additionalDamage !== true
        || graveyardCardId !== undefined
        || ability.target.controller === 'opponent' && targetSeat.id === actorSeatId
        || ability.target.seatExcludingSourceOwner === true
          && targetSeat.id === (Number.isSafeInteger(card.ownerSeatId)
            ? card.ownerSeatId : actorSeatId)
        || ability.target.opponentChoosesRedirect !== true
          && !isLegalTarget(seats, turnState, { seatId: targetSeatId }, actorSeatId, card)) {
      return { ok: false, error: 'Choose a player who is still in the game.' }
    }
    if (ability.target.additionalDamage === true) {
      const hasDamageCardTarget = targetCardId !== undefined
      const hasDamagePlayerTarget = damageTargetSeatId !== undefined
      if (hasDamageCardTarget === hasDamagePlayerTarget
        || hasDamagePlayerTarget && (!damageTargetSeat
          || !isLegalTarget(seats, turnState, { seatId: damageTargetSeatId }, actorSeatId, card))
        || hasDamageCardTarget && (!target
          || !isLegalTarget(seats, turnState, {
            cardId: targetCardId,
            requirePermanent: true,
            requireAnyDamageTarget: true,
          }, actorSeatId, card))) {
        return { ok: false, error: 'Choose exactly one legal target for the damage.' }
      }
    }
  } else if (ability.target.kind === 'playerChoice') {
    if (!targetSeat || targetCardId !== undefined
      || ability.target.controller === 'opponent' && targetSeat.id === actorSeatId
      || !isLegalTarget(seats, turnState, { seatId: targetSeatId }, actorSeatId, card)) {
      return { ok: false, error: 'Choose a player who is still in the game.' }
    }
  } else if (ability.target.filter === 'anyDamageTarget') {
    const hasCardTarget = targetCardId !== undefined
    const hasPlayerTarget = targetSeatId !== undefined
    const legalPlayerTarget = targetSeat
      && isLegalTarget(seats, turnState, { seatId: targetSeatId }, actorSeatId, card)
      && (ability.target.controller !== 'opponent'
        || targetSeatId !== actorSeatId)
    const targetCharacteristics = target
      ? deriveCardCharacteristics(target.card, turnState.continuousEffects ?? [], seats, turnState)
      : null
    const legalCardTarget = target
      && isLegalTarget(seats, turnState, {
        cardId: target.card.id,
        requirePermanent: true,
        requireAnyDamageTarget: true,
        ...(ability.target.controller === 'opponent'
          ? { requireOpponentControlled: true }
          : {}),
      }, actorSeatId, card)
      && targetCharacteristics !== null
    if (hasCardTarget === hasPlayerTarget || !legalCardTarget && !legalPlayerTarget) {
      return { ok: false, error: 'Choose exactly one legal target for that ability.' }
    }
  } else if (isCardTargetAbility) {
    const targetCharacteristics = target
      ? deriveCardCharacteristics(target.card, turnState.continuousEffects ?? [], seats, turnState)
      : null
    const targetTypeLine = targetCharacteristics?.typeLine ?? ''
    const isLandTarget = ability.target.filter === 'land' || ability.target.filter === 'nonbasic-land'
    const isNonlandPermanentTarget = ability.target.filter === 'nonlandPermanent'
      && /\b(?:Artifact|Battle|Creature|Enchantment|Planeswalker)\b/i.test(targetTypeLine)
    const targetLegal = ability.target.optional === true && targetCardId === undefined
      ? true
      : target && (
      ability.target.filter === 'artifactToken'
        ? target.card.isToken === true && /\bArtifact\b/i.test(targetTypeLine)
        :
      isLandTarget
        ? /\bLand\b/i.test(targetTypeLine)
          && (ability.target.filter !== 'nonbasic-land'
            || !/\bBasic\b/i.test(targetTypeLine.split('—', 1)[0]))
        : ability.target.filter === 'auraAttachedToCreature'
          ? /\bAura\b/i.test(targetTypeLine)
            && typeof target.card.attachedToCardId === 'string'
            && (() => {
              const attached = findBattlefieldCard(seats, target.card.attachedToCardId)
              return attached && isCreature(attached.card, deriveCardCharacteristics(
                attached.card, turnState.continuousEffects ?? [], seats, turnState,
              ))
            })()
        : ability.target.filter === 'room'
          ? isRoomCard(target.card) && target.seat.id === actorSeatId
        : ability.target.filter === 'nonlandPermanent'
          ? isNonlandPermanentTarget
        : ability.target.filter === 'vehicle'
          ? /\bVehicle\b/i.test(targetTypeLine)
        : ability.target.filter === 'mount'
          ? /\bMount\b/i.test(targetTypeLine.split('—', 2)[1] ?? '')
        : ability.target.filter === 'creatureOrVehicle'
          ? /\b(?:Creature|Vehicle)\b/i.test(targetTypeLine)
        : ability.target.filter === 'mountOrVehicle'
          ? /\bVehicle\b/i.test(targetTypeLine)
            || /\bMount\b/i.test(targetTypeLine.split('—', 2)[1] ?? '')
          : ability.target.filter === 'artifactCreatureOrLand'
            ? /\b(?:Artifact|Creature|Land)\b/i.test(targetTypeLine)
          : ability.target.filter === 'artifactCreatureOrPlaneswalker'
            ? /\b(?:Artifact|Creature|Planeswalker)\b/i.test(targetTypeLine)
              : ability.target.filter === 'artifact'
                ? /\bArtifact\b/i.test(targetTypeLine)
              : ability.target.filter === 'creatureOrPlaneswalker'
                ? /\b(?:Creature|Planeswalker)\b/i.test(targetTypeLine)
              : ability.target.filter === 'artifactOrEnchantment'
            ? /\b(?:Artifact|Enchantment)\b/i.test(targetTypeLine)
          : ability.target.filter === 'creatureOrEnchantment'
            ? /\b(?:Creature|Enchantment)\b/i.test(targetTypeLine)
          : ability.target.filter === 'artifactOrCreature'
            ? /\b(?:Artifact|Creature)\b/i.test(targetTypeLine)
          : ability.target.filter === 'permanent'
            ? /\b(?:Artifact|Battle|Creature|Enchantment|Land|Planeswalker)\b/i.test(targetTypeLine)
          : ability.target.kind === 'permanent'
            ? /\b(?:Artifact|Battle|Creature|Enchantment|Land|Planeswalker)\b/i.test(targetTypeLine)
          : ability.target.kind === 'nonlandPermanent'
            ? /\b(?:Artifact|Battle|Creature|Enchantment|Planeswalker)\b/i.test(targetTypeLine)
          : ability.target.filter === 'tappedCreature'
            ? isCreature(target.card, targetCharacteristics) && (target.card.rotation ?? 0) === 90
          : ability.target.filter === 'nonartifactCreature'
            ? isCreature(target.card, targetCharacteristics)
              && !/\bArtifact\b/i.test(targetTypeLine)
          : ability.target.filter === 'artifactCreature'
            ? isCreature(target.card, targetCharacteristics)
              && /\bArtifact\b/i.test(targetTypeLine)
          : ability.target.filter === 'noncreatureArtifact'
            ? /\bArtifact\b/i.test(targetTypeLine)
              && !isCreature(target.card, targetCharacteristics)
          : isCreature(target.card, targetCharacteristics)
    ) && (!activationTargetSubtype || new RegExp(`\\b${activationTargetSubtype}\\b`, 'i').test(
      targetTypeLine.split('—', 2)[1] ?? '',
    )) && (!ability.target.subtypes || ability.target.subtypes.some((subtype) =>
      new RegExp(`\\b${subtype}\\b`, 'i').test(targetTypeLine.split('—', 2)[1] ?? '')))
      && (!ability.target.excludedSubtype
        || !new RegExp(`\\b${ability.target.excludedSubtype}\\b`, 'i').test(
          targetTypeLine.split('—', 2)[1] ?? '',
        ))
      && (ability.target.enteredThisTurn !== true
        || target.card.enteredTurnNumber === turnState.turnNumber)
      && (!ability.target.mustBeAttacking
      || (turnState.attackers ?? []).some((attacker) => attacker.cardId === target.card.id))
    && (!ability.target.attackedThisTurn
      || attackedThisTurn(turnState, target.card))
    && (!ability.target.mustHavePreparedKeyword
      || targetCharacteristics?.keywords.some((keyword) =>
        keyword.toLocaleLowerCase('en') === 'prepared'))
      && (!ability.target.mustBeAttackingController
        || (turnState.attackers ?? []).some((attacker) =>
          attacker.cardId === target.card.id && attacker.defenderSeatId === actorSeatId))
      && (!ability.target.mustBeBlocking
        || (turnState.blockers ?? []).some((blocker) => blocker.cardId === target.card.id))
      && (!ability.target.mustBeAttackingOrBlocking
        || (turnState.attackers ?? []).some((attacker) => attacker.cardId === target.card.id)
        || (turnState.blockers ?? []).some((blocker) => blocker.cardId === target.card.id))
      && (ability.target.controller !== 'activePlayer'
        || target.seat.id === turnState.activeSeatId)
      && (!ability.target.mustBeSnow
        || /\bSnow\b/i.test(targetTypeLine.split(/\s+[—-]/, 1)[0]))
      && (!ability.target.mustBeNonSnow
        || !/\bSnow\b/i.test(targetTypeLine.split(/\s+[—-]/, 1)[0]))
      && (!ability.target.mustBeBasic
        || /\bBasic\b/i.test(targetTypeLine.split(/\s+[—-]/, 1)[0]))
      && (ability.target.controlledSinceTurnStart !== true
        || target.seat.id === turnState.activeSeatId
          && !(turnState.cardsEnteredOrChangedControlThisTurn ?? []).includes(target.card.id))
      && (ability.target.mustHaveDamagedControllerThisTurn !== true
        || (turnState.damageSourceCardIdsBySeatThisTurn?.[actorSeatId] ?? [])
          .includes(target.card.id))
      && (ability.target.powerMax === undefined
        || Number.isFinite(targetCharacteristics?.power)
          && targetCharacteristics.power <= ability.target.powerMax)
      && (ability.target.powerAtLeast === undefined
        || Number.isFinite(targetCharacteristics?.power)
          && targetCharacteristics.power >= ability.target.powerAtLeast)
      && (ability.target.powerEqualsX !== true
        || Number.isFinite(targetCharacteristics?.power)
          && targetCharacteristics.power === xValue)
      && (ability.target.power === undefined
        || targetCharacteristics?.power === ability.target.power)
      && (ability.target.toughness === undefined
        || targetCharacteristics?.toughness === ability.target.toughness)
      && (ability.target.legendary !== true
        || /\bLegendary\b/i.test(targetTypeLine.split('—', 1)[0]))
      && (!ability.target.commander
        || seats.some((item) =>
          [item.commanderCard, item.partnerCommanderCard]
            .some((commander) => commander?.id === target.card.id)))
      && (ability.target.colorless !== true || targetCharacteristics?.colors.length === 0)
      && (ability.target.nonblack !== true || !targetCharacteristics?.colors.includes('B'))
      && (!ability.target.flying
        || targetCharacteristics?.keywords.some((keyword) =>
          keyword.toLocaleLowerCase('en') === 'flying'))
      && (!ability.target.mustNotHaveFlying
        || !targetCharacteristics?.keywords.some((keyword) =>
          keyword.toLocaleLowerCase('en') === 'flying'))
      && (!ability.target.keyword
        || targetCharacteristics?.keywords.some((keyword) =>
          keyword.toLocaleLowerCase('en') === ability.target.keyword.toLocaleLowerCase('en')))
      && (!ability.target.artifact || /\bArtifact\b/i.test(targetTypeLine))
      && (!ability.target.noncreature || !isCreature(target.card, targetCharacteristics))
      && (ability.target.mustHaveActivatedTapAbility !== true
        || getCardActivatedAbilities(target.card, seats, { includeSuppressed: true })
          .some((candidate) => candidate.cost.tap === true))
      && (!ability.target.nonToken || target.card.isToken !== true)
      && (!ability.target.manaValueEqualsX || target.card.cmc === xValue)
      && (ability.target.powerAtMostX !== true
        || Number.isSafeInteger(xValue) && targetCharacteristics?.power <= xValue)
      && (ability.target.powerAtMostIslandCount !== true
        || Number.isSafeInteger(targetCharacteristics?.power)
          && targetCharacteristics.power
            <= countLandsWithSubtype(seats, 'Island', turnState, actorSeatId))
      && (ability.target.notSource !== true || target.card.id !== card.id)
      && isLegalTarget(seats, turnState, {
        cardId: target.card.id,
        ...(isLandTarget ? { requireLand: true } : {}),
        ...(ability.target.mustBeSnow ? { requireSnow: true } : {}),
        ...(ability.target.mustBeNonSnow ? { requireNonSnow: true } : {}),
        ...(ability.target.mustBeBasic ? { requireBasic: true } : {}),
        ...(ability.target.filter === 'permanent' ? { requirePermanent: true } : {}),
        ...(ability.target.filter === 'auraAttachedToCreature'
          ? { requirePermanent: true, requireAuraAttachedToCreature: true }
          : {}),
        ...(ability.target.filter === 'room'
          ? { requirePermanent: true, requireEnchantment: true, requireSubtype: 'Room' }
          : {}),
        ...(ability.target.filter === 'nonbasic-land' ? { requireNonbasicLand: true } : {}),
        ...(ability.target.filter === 'creature' ? { requireCreature: true } : {}),
        ...(ability.target.kind === 'creature' ? { requireCreature: true } : {}),
        ...(ability.target.kind === 'permanent' ? { requirePermanent: true } : {}),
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
        ...(ability.target.filter === 'artifactCreatureOrLand'
          ? { requirePermanent: true, requireArtifactCreatureOrLand: true }
          : {}),
        ...(ability.target.filter === 'artifactOrEnchantment'
          ? { requirePermanent: true, requireArtifactOrEnchantment: true }
          : {}),
        ...(ability.target.filter === 'creatureOrEnchantment'
          ? { requirePermanent: true, requireCreatureOrEnchantment: true }
          : {}),
        ...(ability.target.filter === 'artifactOrCreature'
          ? { requirePermanent: true, requireArtifactOrCreature: true }
          : {}),
        ...(ability.target.filter === 'artifactCreatureOrPlaneswalker'
          ? { requirePermanent: true, requireArtifactCreatureOrPlaneswalker: true }
          : {}),
        ...(ability.target.controller === 'controller' ? { requireController: true } : {}),
        ...(ability.target.controller === 'opponent' && ![ability.target.filter, ability.target.kind].includes('playerOrPlaneswalker')
          ? { requireOpponentControlled: true } : {}),
        ...(ability.target.artifact ? { requireArtifact: true } : {}),
        ...(ability.target.nonToken ? { requireNonToken: true } : {}),
        ...(ability.target.manaValueEqualsX ? { requireManaValue: xValue } : {}),
        ...(ability.target.owner === 'controller' ? { requireOwner: true } : {}),
        ...(activationTargetSubtype ? { requireSubtype: activationTargetSubtype } : {}),
        ...(ability.target.subtypes ? { requireAnySubtype: ability.target.subtypes } : {}),
        ...(ability.target.excludedSubtype
          ? { requireNotSubtype: ability.target.excludedSubtype }
          : {}),
        ...(ability.target.enteredThisTurn ? { requireEnteredThisTurn: true } : {}),
        ...(ability.target.mustBeAttacking ? { requireAttacking: true } : {}),
        ...(ability.target.attackedThisTurn ? { requireAttackedThisTurn: true } : {}),
        ...(ability.target.mustHavePreparedKeyword
          ? { requirePreparedKeyword: true }
          : {}),
        ...(ability.target.mustBeAttackingController
          ? { requireAttackingByDefenderSeat: actorSeatId }
          : {}),
        ...(ability.target.mustBeBlocking ? { requireBlocking: true } : {}),
        ...(ability.target.mustBlockAttachedCreature && card.attachedToCardId
          ? { requireBlockingAttackerCardId: card.attachedToCardId }
          : {}),
        ...(ability.target.mustBeAttackingOrBlocking
          ? { requireAttackingOrBlocking: true }
          : {}),
        ...(ability.target.keyword ? { requireKeyword: ability.target.keyword } : {}),
        ...(ability.target.artifact ? { requireArtifact: true } : {}),
        ...(ability.target.noncreature ? { requireNoncreature: true } : {}),
        ...(ability.target.artifact ? { requireArtifact: true } : {}),
        ...(ability.target.noncreature ? { requireNoncreature: true } : {}),
        ...(ability.target.powerMax !== undefined
          ? { requirePowerAtMost: ability.target.powerMax }
          : {}),
        ...(ability.target.powerAtLeast !== undefined
          ? { requirePowerAtLeast: ability.target.powerAtLeast }
          : {}),
        ...(ability.target.powerEqualsX === true
          ? { requirePowerAtLeast: xValue, requirePowerAtMost: xValue }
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
        ...(ability.target.nonblack ? { requireNonblack: true } : {}),
        ...(ability.target.hasAnyCounter ? { requireAnyCounter: true } : {}),
      }, actorSeatId, card)
    if (!targetLegal && !(ability.target.opponentChooses === true && oppChoiceFilter === 'anyDamageTarget' && targetSeat && !target)) {
      return { ok: false, error: 'Choose a legal target for that land ability.' }
    }
  } else if ((targetCardId !== undefined || targetSeatId !== undefined)
    && ability.cost.exileLandCard !== true
    && !(ability.target.graveyardFilter || ability.target.kind === 'player'
      || ability.target.kind === 'playerChoice'
      || ability.target.opponentChooses === true
      || ability.chooseDamageSource === true
      || ability.choiceCardZone !== undefined)) {
    return { ok: false, error: 'That land ability does not use a target.' }
  }
  return { ok: true }
}
