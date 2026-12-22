import { matchesLandGraveyardFilter } from './activation-eligibility.mjs'
import { deriveCardCharacteristics, findBattlefieldCard, hasKeyword } from '../rules-characteristics.mjs'
import { hasSubtype } from '../rules-mana.mjs'
import { isLegalTarget } from '../rules-targeting.mjs'
import { getCounterAmount, getCounterProperty, getPermanentCounterTypes } from '../rules-state/rules-counters.mjs'
import { validateSecondaryTargetsAndManaChoices } from './activation-secondary-targets.mjs'
import { resolveActivationTargetSelections, validatePrimaryActivationTargets } from './target-enumeration.mjs'

export function resolveActivationTargetsPhase(seats, turnState, request, ctx) {
  const {
    actorSeatId,
    cardId,
    targetCardId,
    targetSeatId,
    graveyardCardId,
    sacrificeLandCardId,
    graveyardCostCardIds,
    secondTargetCardId,
    targetStackObjectId,
    chosenManaColors,
    damageTargetSeatId,
    chosenDamageSourceCardId,
    secondTargetCounterRemovalsInput,
    sourceCounterRemovalsInput,
  } = request
  const { xValue, chosenManaColor } = request
  const {
    seat,
    card,
    ability,
    activationTargetSubtype,
    additionalPermanentCostCards,
  } = ctx
  let { sacrificedLand } = ctx
  const targetSelections = resolveActivationTargetSelections(
    seats, turnState, actorSeatId, seat, card, ability, request,
  )
  if (!targetSelections.ok) return targetSelections
  const {
    isGroupedTargetAbility,
    isMultiPlayerTargetAbility,
    isMultipleTargetAbility,
    multipleTargets,
    selectedTargetCardIds,
    selectedTargetSeatIds,
  } = targetSelections
  const isCardTargetAbility = ability.target.filter !== undefined
    || ability.target.opponentChooses === true
    || ['creature', 'permanent', 'nonlandPermanent', 'playerOrPlaneswalker'].includes(ability.target.kind)
    || ability.target.artifact === true
  const damageSourceCandidates = seats.flatMap((item) => [
    ...(item.mainDeck ?? []),
    ...(item.handCards ?? []),
    ...(item.battlefieldCards ?? []),
    ...(item.graveyardCards ?? []),
    ...(item.exileCards ?? []),
  ])
  const stackDamageSourceCandidates = (turnState.stack ?? [])
    .map((item) => item.cardSnapshot).filter(Boolean)
  const chosenDamageSource = ability.chooseDamageSource === true
    && typeof targetCardId === 'string'
    ? [...damageSourceCandidates, ...stackDamageSourceCandidates].find((item) => item.id === targetCardId)
    : ability.chooseDamageSourceSeparately === true
      && typeof chosenDamageSourceCardId === 'string'
      ? [...damageSourceCandidates, ...stackDamageSourceCandidates].find((item) => item.id === chosenDamageSourceCardId)
      : null
  const target = (isCardTargetAbility || ability.target.additionalDamage === true)
    && typeof targetCardId === 'string'
    ? findBattlefieldCard(seats, targetCardId)
    : null
  if (ability.target.keywordByMode === true) {
    const characteristics = target
      ? deriveCardCharacteristics(target.card, turnState.continuousEffects ?? [], seats, turnState)
      : null
    if (!target || typeof ability.chosenKeyword !== 'string'
      || !hasKeyword(characteristics, ability.chosenKeyword)) {
      return { ok: false, error: 'Choose a creature with the selected ability to target.' }
    }
  }
  if (target && ability.target.excludeSource === true && target.card.id === card.id) {
    return { ok: false, error: 'That ability must target a different artifact.' }
  }
  const targetStackObject = ability.target.kind === 'stackObject'
    && typeof targetStackObjectId === 'string'
    ? (turnState.stack ?? []).find((item) => item.id === targetStackObjectId
      && (ability.target.stackController !== 'controller' || item.controllerSeatId === actorSeatId)
      && (ability.target.stackFilter === 'activatedOrTriggeredAbility'
        ? ['activatedAbility', 'triggeredAbility'].includes(item.kind)
        : ability.target.stackFilter === 'triggeredAbility'
          ? item.kind === 'triggeredAbility'
          : ability.target.stackFilter === 'noncreatureSpell'
            ? item.kind === 'spell' && isLegalTarget(seats, turnState, {
              stackObjectId: item.id,
              requireNoncreatureSpell: true,
            }, actorSeatId, card)
            : ability.target.stackFilter === 'permanentSpell'
              ? item.kind === 'spell' && Boolean(item.permanentType)
              : ability.target.stackFilter === 'instantSorcery'
                ? item.kind === 'spell'
                  && /\b(?:Instant|Sorcery)\b/i.test(item.cardSnapshot?.type_line ?? '')
                : item.kind === 'spell')
      && (ability.target.stackFilter !== 'instantSorceryTargetingController'
        || /\b(?:Instant|Sorcery)\b/i.test(item.cardSnapshot?.type_line ?? '')
          && (item.targets ?? []).some((t) =>
            t.seatId === actorSeatId || t.targetSeatId === actorSeatId))
      && (ability.target.stackFilter !== 'instantOrAuraTargetingControllerPermanent'
        || isLegalTarget(seats, turnState, {
          stackObjectId: item.id,
          requireInstantOrAuraTargetingControllerPermanent: true,
        }, actorSeatId, card))
      && (ability.target.stackFilter !== 'singlePlayerTargetingController'
        || item.kind === 'spell'
          && item.targets?.length === 1
          && (item.targets[0].seatId ?? item.targets[0].targetSeatId) === actorSeatId))
    : null
  const costStackObject = ability.cost.exileSpellYouControl === true
    && typeof targetStackObjectId === 'string'
    ? (turnState.stack ?? []).find((item) => item.id === targetStackObjectId
      && item.kind === 'spell' && item.controllerSeatId === actorSeatId)
    : null
  if (ability.target.kind === 'stackObject' && !targetStackObject) {
    return {
      ok: false,
      error: ability.target.stackFilter === 'activatedOrTriggeredAbility'
        ? 'Choose an activated or triggered ability you control.'
        : ability.target.stackFilter === 'triggeredAbility'
          ? 'Choose a triggered ability you control to copy.'
          : ability.target.stackFilter === 'noncreatureSpell'
            ? 'Choose a noncreature spell to counter.'
            : ability.target.stackFilter === 'permanentSpell'
              ? 'Choose a permanent spell you control.'
              : ability.target.stackFilter === 'singlePlayerTargetingController'
                ? 'Choose a spell with one target that is you.'
                : 'Choose an instant or sorcery spell you control.',
    }
  }
  const secondTarget = ['creature', 'permanent', 'land', 'exileCreatureWithMemory', 'artifactOrCreature']
    .includes(ability.target.secondFilter)
    && typeof secondTargetCardId === 'string'
    ? ability.target.secondFilter === 'exileCreatureWithMemory'
      ? seats.flatMap((item) => (item.exileCards ?? []).map((itemCard) => ({
        seat: item, card: itemCard,
      }))).find((entry) => entry.card.id === secondTargetCardId)
      : findBattlefieldCard(seats, secondTargetCardId)
    : null
  if (targetCardId !== undefined && !isCardTargetAbility
    && ability.target.secondFilter === undefined
    && ability.target.additionalDamage !== true
    && ability.choiceCardZone === undefined
    && ability.cost.exileLandCard !== true && ability.chooseDamageSource !== true) {
    return { ok: false, error: 'That land ability does not use that card choice.' }
  }
  if (ability.target.secondFilter) {
    if (!secondTarget && ability.target.secondOptional !== true) {
      return { ok: false, error: `Choose a legal second ${ability.target.secondFilter} target for that land ability.` }
    }
    if (secondTarget && ability.target.secondController === 'controller'
      && secondTarget?.seat.id !== actorSeatId) {
      return { ok: false, error: 'Choose a creature you control for that land ability.' }
    }
    if (ability.target.secondMustDiffer === true
      && target && secondTarget && target.card.id === secondTarget.card.id) {
      return { ok: false, error: 'Choose another creature as the second target.' }
    }
    if (ability.target.secondFilter === 'creature'
      && ability.target.filter === 'auraAttachedToCreature'
      && secondTarget?.card.id === target?.card.attachedToCardId) {
      return { ok: false, error: 'Choose a different creature to receive the Aura.' }
    }
  } else if (secondTargetCardId !== undefined) {
    return { ok: false, error: 'That land ability does not use a second card target.' }
  }
  if (ability.target.additionalDamage === true && targetCardId !== undefined
    && (!target || !isLegalTarget(seats, turnState, {
      cardId: targetCardId,
      requirePermanent: true,
      requireAnyDamageTarget: true,
    }, actorSeatId, card))) {
    return { ok: false, error: 'Choose a legal permanent for the damage target.' }
  }
  const graveyardTarget = ability.target.graveyardFilter
    && typeof graveyardCardId === 'string'
    ? (ability.target.graveyardController === 'any' ? seats
      : ability.target.graveyardController === 'opponent'
        ? seats.filter((tSeat) => tSeat.id !== actorSeatId && !tSeat.isEliminated)
        : [seat])
      .flatMap((tSeat) => tSeat.graveyardCards ?? [])
      .find((item) => item.id === graveyardCardId)
    : null
  if (ability.target.graveyardFilter) {
    const targetRequired = ability.target.optionalGraveyard !== true
    if (graveyardCardId !== undefined
      && (!graveyardTarget
        || ability.target.graveyardFilter !== 'any'
          && !matchesLandGraveyardFilter(graveyardTarget, ability.target.graveyardFilter)
        || ability.target.secondIsCost !== true && !isLegalTarget(seats, turnState, {
          cardId: graveyardTarget.id,
          zone: 'graveyard',
          ...(ability.target.graveyardController === 'opponent'
            ? { requireOpponentControlled: true }
            : ability.target.graveyardController !== 'any' ? { requireController: true } : {}),
          ...(ability.target.graveyardFilter === 'any'
            ? {} : { requireLandGraveyardFilter: ability.target.graveyardFilter }),
          ...(ability.target.noncreature ? { requireNoncreature: true } : {}),
          ...(Number.isSafeInteger(ability.target.manaValueAtMost)
            ? { requireManaValueAtMost: ability.target.manaValueAtMost } : {}),
        }, actorSeatId, card))) {
      return { ok: false, error: ability.target.graveyardController === 'any'
        ? 'Choose a legal card in a graveyard for that artifact ability.'
        : ability.target.graveyardController === 'opponent'
          ? 'Choose a legal card in an opponent’s graveyard for that artifact ability.'
          : 'Choose a legal card in your graveyard for that land ability.' }
    }
    if (targetRequired && !graveyardTarget) {
      return { ok: false, error: 'Choose a legal card in your graveyard to target.' }
    }
    if (ability.target.secondIfGraveyardCreature === true
      && /\bCreature\b/i.test(graveyardTarget?.type_line ?? '')
      && (!secondTarget || secondTarget.seat.id !== actorSeatId)) {
      return { ok: false, error: 'Choose a creature you control for the creature card target.' }
    }
    if (ability.effect.some((instruction) => instruction.requireTargetManaValueX === true)
      && graveyardTarget?.cmc !== xValue) {
      return { ok: false, error: 'Choose a creature card with mana value equal to X.' }
    }
    if (ability.target.graveyardMaxManaValueFromAdditionalCost === true) {
      const maximumManaValue = additionalPermanentCostCards.reduce(
        (total, permanent) => total + (Number.isSafeInteger(permanent.card.cmc) ? permanent.card.cmc : 0),
        0,
      )
      if (!Number.isSafeInteger(graveyardTarget?.cmc) || graveyardTarget.cmc > maximumManaValue) {
        return { ok: false, error: 'Choose an artifact card with mana value no greater than the exiled artifacts total.' }
      }
    }
  } else if (graveyardCardId !== undefined) {
    return { ok: false, error: 'That land ability does not target a card in your graveyard.' }
  }
  let graveyardCostCards = []
  if (ability.cost.graveyardCount !== undefined || ability.cost.graveyardTotalManaValue !== undefined) {
    const ids = Array.isArray(graveyardCostCardIds) ? graveyardCostCardIds : []
    const fixedCount = ability.cost.graveyardCount
    const minimumManaValue = ability.cost.graveyardTotalManaValue
    if (fixedCount !== undefined && (!Number.isSafeInteger(fixedCount) || fixedCount < 1 || ids.length !== fixedCount)
      || minimumManaValue !== undefined && (!Number.isSafeInteger(minimumManaValue) || minimumManaValue < 1 || ids.length < 1)
      || ids.length > 20
      || new Set(ids).size !== ids.length) {
      return { ok: false, error: fixedCount !== undefined
        ? `Choose exactly ${fixedCount} different graveyard cards to exile.`
        : `Choose cards with total mana value of at least ${minimumManaValue} to exile.` }
    }
    graveyardCostCards = ids.map((id) => seat.graveyardCards?.find((graveyardCard) => graveyardCard.id === id))
    if (graveyardCostCards.some((graveyardCard) =>
      !matchesLandGraveyardFilter(graveyardCard, ability.cost.graveyardFilter ?? 'any'))
      || graveyardCostCards.includes(undefined)
      || graveyardTarget && graveyardCostCards.includes(graveyardTarget)
      || minimumManaValue !== undefined
        && graveyardCostCards.reduce((total, graveyardCard) => total
          + (Number.isSafeInteger(graveyardCard.cmc) ? graveyardCard.cmc : 0), 0) < minimumManaValue) {
      return { ok: false, error: 'Choose legal graveyard cards that are not the targeted card.' }
    }
  } else if (graveyardCostCardIds !== undefined) {
    return { ok: false, error: 'That land ability does not exile cards from your graveyard as a cost.' }
  }
  if (ability.cost.sacrificeDesert === true) {
    const desert = sacrificeLandCardId ? findBattlefieldCard(seats, sacrificeLandCardId) : null
    if (!desert || desert.seat.id !== actorSeatId || !hasSubtype(desert.card, 'Desert', seats, turnState)) {
      return { ok: false, error: 'Choose a Desert you control to sacrifice for that land ability.' }
    }
    sacrificedLand = desert
  }
  if (ability.cost.removeTimeCounters !== undefined
    && (!Number.isSafeInteger(ability.cost.removeTimeCounters)
      || ability.cost.removeTimeCounters < 1
      || (Number.isSafeInteger(card.timeCounters) ? card.timeCounters : 0) < ability.cost.removeTimeCounters)) {
    return { ok: false, error: `That ability requires ${ability.cost.removeTimeCounters} time counters on ${card.name}.` }
  }
  let sourceCounterRemovals = []
  if (ability.cost.removeCounter?.counterType === 'any') {
    const amount = ability.cost.removeCounter.amount
    const available = getPermanentCounterTypes(card)
    const input = sourceCounterRemovalsInput === undefined && available.length === 1
      ? { [available[0]]: amount } : sourceCounterRemovalsInput
    if (!Number.isSafeInteger(amount) || amount < 1
      || available.reduce((total, counterType) => total + getCounterAmount(card, counterType), 0) < amount) {
      return { ok: false, error: `That ability requires ${amount === 1 ? 'a counter' : `${amount} counters`} on ${card.name}.` }
    }
    if (!input || typeof input !== 'object' || Array.isArray(input)) {
      return { ok: false, error: `Choose which counters to remove from ${card.name}.` }
    }
    sourceCounterRemovals = Object.entries(input).map(([counterType, count]) => ({ counterType, amount: count }))
    if (sourceCounterRemovals.some(({ counterType, amount: count }) => !available.includes(counterType)
      || !getCounterProperty(counterType) || !Number.isSafeInteger(count) || count <= 0
      || count > getCounterAmount(card, counterType))
      || sourceCounterRemovals.reduce((total, entry) => total + entry.amount, 0) !== amount) {
      return { ok: false, error: `Choose exactly ${amount === 1 ? 'one counter' : `${amount} counters`} on ${card.name} to remove.` }
    }
  } else if (sourceCounterRemovalsInput !== undefined) {
    return { ok: false, error: 'That ability does not remove counters of your choice from its source.' }
  }
  if (ability.cost.removeCounter !== undefined && ability.cost.removeCounter.counterType !== 'any') {
    const cost = ability.cost.removeCounter
    const property = getCounterProperty(cost?.counterType)
    const amount = cost.amount === 'x' ? (Number.isSafeInteger(xValue) ? xValue : 0) : cost.amount
    if (!property || !Number.isSafeInteger(amount) || amount < 0 || amount > 999
      || getCounterAmount(card, cost.counterType) < amount) {
      return {
        ok: false,
        error: `That ability requires ${cost?.amount === 'x' ? 'the chosen number of' : cost?.amount ?? 'the specified number'} ${cost?.counterType ?? ''} counter${amount === 1 ? '' : 's'} on ${card.name}.`,
      }
    }
  }
  const targetSeat = Number.isSafeInteger(targetSeatId)
    ? seats.find((item) => item.id === targetSeatId && item.resumeToken && !item.isEliminated)
    : null
  const damageTargetSeat = Number.isSafeInteger(damageTargetSeatId)
    ? seats.find((item) => item.id === damageTargetSeatId && item.resumeToken && !item.isEliminated)
    : null
  if (targetSeatId !== undefined && !Number.isSafeInteger(targetSeatId)) {
    return { ok: false, error: 'Choose a player for that land ability.' }
  }
  if (ability.target.seatController === 'opponent' && (!targetSeat || targetSeat.id === actorSeatId)) {
    return { ok: false, error: 'Choose an opponent for that ability.' }
  }
  let choiceCandidates = ability.choiceCardZone === 'targetGraveyard'
    ? targetSeat?.graveyardCards ?? []
    : ability.choiceCardZone === 'targetHand'
      ? targetSeat?.handCards ?? []
      : ability.choiceCardZone === 'controllerHand'
        ? seat.handCards ?? []
        : ability.choiceCardZone === 'controllerHandInstantOrSorceryMatchingX'
          ? (seat.handCards ?? []).filter((item) =>
            /\b(?:Instant|Sorcery)\b/i.test(item.type_line ?? '') && Number(item.cmc ?? 0) === xValue)
          : ability.choiceCardZone === 'phoenixDownMode'
            ? [
              ...(seat.graveyardCards ?? []).filter((item) =>
                /\bCreature\b/i.test(item.type_line ?? '') && Number(item.cmc ?? 0) <= 4),
              ...seats.flatMap((owner) => (owner.battlefieldCards ?? []).filter((item) =>
                /\b(?:Skeleton|Spirit|Zombie)\b/i.test(item.type_line ?? ''))),
            ]
            : ability.choiceCardZone === 'linkedExile'
              ? seats.flatMap((owner) => owner.exileCards ?? []).filter((item) => item.exiledWithCardId === card.id)
              : ability.choiceCardZone === 'controllerOwnedLinkedExile'
                ? seats.flatMap((owner) => owner.exileCards ?? [])
                  .filter((item) => item.exiledWithCardId === card.id && (item.ownerSeatId ?? owner.id) === actorSeatId)
                : []
  if (ability.choiceCardTargetFilter === 'creature') {
    choiceCandidates = choiceCandidates.filter((candidate) => /\bCreature\b/i.test(candidate.type_line ?? ''))
  }
  const choiceCard = typeof targetCardId === 'string'
    ? choiceCandidates.find((item) => item.id === targetCardId)
    : null
  if (ability.choiceCardTarget === true && !choiceCard && ability.optionalChoiceCard !== true) {
    return { ok: false, error: 'Choose a legal card for that ability.' }
  }
  if (ability.choiceCardZone !== undefined
    && !['targetGraveyard', 'targetHand', 'controllerHand',
      'controllerHandInstantOrSorceryMatchingX', 'phoenixDownMode', 'linkedExile',
      'controllerOwnedLinkedExile'].includes(ability.choiceCardZone)) {
    return { ok: false, error: 'That ability has an invalid card choice.' }
  }
  if (targetCardId !== undefined && ability.choiceCardZone !== undefined && !choiceCard) {
    return { ok: false, error: 'Choose an eligible card for that ability.' }
  }
  if (ability.choiceCardZone !== undefined
    && ['targetGraveyard', 'targetHand', 'controllerHand', 'linkedExile',
      'controllerOwnedLinkedExile', 'phoenixDownMode'].includes(ability.choiceCardZone)
    && choiceCandidates.length > 0 && !choiceCard && ability.optionalChoiceCard !== true) {
    return { ok: false, error: 'Choose a card for that ability.' }
  }
  if (ability.choiceCardZone === 'phoenixDownMode' && choiceCandidates.length === 0) {
    return { ok: false, error: 'There is no legal card for either Phoenix Down mode.' }
  }
  if (ability.xMustEqualTargetHandSize === true
    && (!targetSeat || targetSeat.id === actorSeatId || xValue !== (targetSeat.handCards?.length ?? 0))) {
    return { ok: false, error: 'X must equal the number of cards in the targeted opponent’s hand.' }
  }
  if (targetStackObjectId !== undefined
    && ability.target.kind !== 'stackObject'
    && ability.cost.exileSpellYouControl !== true) {
    return { ok: false, error: 'That land ability does not target a spell.' }
  }
  if (ability.cost.exileSpellYouControl === true && !costStackObject) {
    return { ok: false, error: 'Choose a spell you control to exile as a cost.' }
  }
  if (targetSeatId !== undefined
    && !(ability.target.kind === 'player' || ability.target.kind === 'playerChoice'
      || ability.target.kind === 'playerOrPlaneswalker'
      || ['anyNumber', 'exactlyTwo'].includes(ability.target.playerChoice)
      || ability.target.filter === 'anyDamageTarget'
      || ability.target.opponentChooses === true)) {
    return { ok: false, error: 'That land ability does not target a player.' }
  }
  const oppChoiceFilter = ability.target?.opponentChoiceFilter ?? ability.opponentChoiceFilter
  const oppChoiceFromFirst = ability.target?.opponentChoiceFromFirstTargetController === true || ability.opponentChoiceFromFirstTargetController === true
  const opponentChoiceChooserSeat = oppChoiceFromFirst
    ? target?.seat
    : (targetSeat && targetSeat.id !== actorSeatId ? targetSeat
      : (oppChoiceFilter ? seats.find((s) => s.id !== actorSeatId && !s.isEliminated) : targetSeat))
  if (ability.target.opponentChooses === true
    && (!opponentChoiceChooserSeat || opponentChoiceChooserSeat.id === actorSeatId)) {
    return { ok: false, error: 'Choose an opponent to select the creature they control.' }
  }
  if (ability.target.opponentChoosesRedirect === true
    && (!targetSeat || targetSeat.id === actorSeatId)) {
    return { ok: false, error: 'Choose an opponent to select the creature they control.' }
  }
  const primaryCheck = validatePrimaryActivationTargets({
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
  })
  if (!primaryCheck.ok) return primaryCheck
  if (ability.chooseDamageSource === true && !chosenDamageSource) {
    return { ok: false, error: 'Choose a damage source for that land ability.' }
  }
  if (ability.chooseDamageSourceSeparately === true && !chosenDamageSource) {
    return { ok: false, error: 'Choose a damage source for that land ability.' }
  }
  if (chosenDamageSourceCardId !== undefined && ability.chooseDamageSourceSeparately !== true) {
    return { ok: false, error: 'That land ability does not choose a separate damage source.' }
  }
  const secondaryResult = validateSecondaryTargetsAndManaChoices({
    ability,
    actorSeatId,
    card,
    chosenManaColor,
    chosenManaColors,
    oppChoiceFilter,
    opponentChoiceChooserSeat,
    seat,
    seats,
    secondTarget,
    secondTargetCounterRemovalsInput,
    target,
    targetCardId,
    targetSeat,
    targetStackObject,
    turnState,
    xValue,
  })
  if (!secondaryResult.ok) return secondaryResult

  return {
    ok: true,
    xValue: secondaryResult.xValue,
    chosenManaColor: secondaryResult.chosenManaColor,
    sacrificedLand,
    isGroupedTargetAbility,
    isMultiPlayerTargetAbility,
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
    graveyardCostCards,
    sourceCounterRemovals,
    targetSeat,
    damageTargetSeat,
    choiceCard,
    oppChoiceFilter,
    opponentChoiceChooserSeat,
    exileLandCost: secondaryResult.exileLandCost,
    hasRemoveAnyCountersCost: secondaryResult.hasRemoveAnyCountersCost,
    hasRemoveAllCountersCost: secondaryResult.hasRemoveAllCountersCost,
    secondTargetCounterRemovals: secondaryResult.secondTargetCounterRemovals,
  }
}
