import { matchesLandGraveyardFilter } from './activation-eligibility.mjs'
import { deriveCardCharacteristics, findBattlefieldCard, hasKeyword, isCreature } from '../rules-characteristics.mjs'
import { getLandManaOptionsForGame, hasSubtype } from '../rules-mana.mjs'
import { isLegalTarget } from '../rules-targeting.mjs'
import { getCounterAmount, getCounterProperty, getPermanentCounterTypes } from '../rules-state/rules-counters.mjs'
import { manaBundleCount } from '../engine/quantities.mjs'
import { isExiledWithEarlierObject } from '../engine/exile-and-escape-helpers.mjs'
import { getChoiceCreatureCandidates } from '../rules-triggers/queue.mjs'
import { resolveActivationTargetSelections, shareCreatureType, validatePrimaryActivationTargets } from './target-enumeration.mjs'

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
  let { xValue, chosenManaColor } = request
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
    ? [...damageSourceCandidates, ...stackDamageSourceCandidates]
      .find((item) => item.id === targetCardId)
    : ability.chooseDamageSourceSeparately === true
      && typeof chosenDamageSourceCardId === 'string'
      ? [...damageSourceCandidates, ...stackDamageSourceCandidates]
        .find((item) => item.id === chosenDamageSourceCardId)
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
          && (item.targets ?? []).some((target) =>
            target.seatId === actorSeatId || target.targetSeatId === actorSeatId))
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
  const secondTarget = ['creature', 'permanent', 'land', 'exileCreatureWithMemory']
    .concat('artifactOrCreature')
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
    return {
      ok: false,
      error: 'That land ability does not use that card choice.',
    }
  }
  if (ability.target.secondFilter) {
    if (!secondTarget && ability.target.secondOptional !== true) {
      return {
        ok: false,
        error: `Choose a legal second ${ability.target.secondFilter} target for that land ability.`,
      }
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
        ? seats.filter((targetSeat) => targetSeat.id !== actorSeatId && !targetSeat.isEliminated)
        : [seat])
      .flatMap((targetSeat) => targetSeat.graveyardCards ?? [])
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
        (total, permanent) => total + (Number.isSafeInteger(permanent.card.cmc)
          ? permanent.card.cmc
          : 0),
        0,
      )
      if (!Number.isSafeInteger(graveyardTarget?.cmc)
        || graveyardTarget.cmc > maximumManaValue) {
        return { ok: false, error: 'Choose an artifact card with mana value no greater than the exiled artifacts total.' }
      }
    }
  } else if (graveyardCardId !== undefined) {
    return { ok: false, error: 'That land ability does not target a card in your graveyard.' }
  }
  let graveyardCostCards = []
  if (ability.cost.graveyardCount !== undefined
    || ability.cost.graveyardTotalManaValue !== undefined) {
    const ids = Array.isArray(graveyardCostCardIds) ? graveyardCostCardIds : []
    const fixedCount = ability.cost.graveyardCount
    const minimumManaValue = ability.cost.graveyardTotalManaValue
    if (fixedCount !== undefined
        && (!Number.isSafeInteger(fixedCount) || fixedCount < 1 || ids.length !== fixedCount)
      || minimumManaValue !== undefined
        && (!Number.isSafeInteger(minimumManaValue) || minimumManaValue < 1 || ids.length < 1)
      || ids.length > 20
      || new Set(ids).size !== ids.length) {
      return { ok: false, error: fixedCount !== undefined
        ? `Choose exactly ${fixedCount} different graveyard cards to exile.`
        : `Choose cards with total mana value of at least ${minimumManaValue} to exile.` }
    }
    graveyardCostCards = ids.map((id) =>
      seat.graveyardCards?.find((graveyardCard) => graveyardCard.id === id))
    if (graveyardCostCards.some((graveyardCard) =>
      !matchesLandGraveyardFilter(graveyardCard, ability.cost.graveyardFilter ?? 'any'))
      || graveyardCostCards.includes(undefined)
      || graveyardTarget && graveyardCostCards.includes(graveyardTarget)
      || minimumManaValue !== undefined
        && graveyardCostCards.reduce((total, graveyardCard) => total
          + (Number.isSafeInteger(graveyardCard.cmc) ? graveyardCard.cmc : 0), 0)
          < minimumManaValue) {
      return { ok: false, error: 'Choose legal graveyard cards that are not the targeted card.' }
    }
  } else if (graveyardCostCardIds !== undefined) {
    return { ok: false, error: 'That land ability does not exile cards from your graveyard as a cost.' }
  }
  if (ability.cost.sacrificeDesert === true) {
    const desert = sacrificeLandCardId
      ? findBattlefieldCard(seats, sacrificeLandCardId)
      : null
    if (!desert || desert.seat.id !== actorSeatId
      || !hasSubtype(desert.card, 'Desert', seats, turnState)) {
      return { ok: false, error: 'Choose a Desert you control to sacrifice for that land ability.' }
    }
    sacrificedLand = desert
  }
  if (ability.cost.removeTimeCounters !== undefined
    && (!Number.isSafeInteger(ability.cost.removeTimeCounters)
      || ability.cost.removeTimeCounters < 1
      || (Number.isSafeInteger(card.timeCounters) ? card.timeCounters : 0)
        < ability.cost.removeTimeCounters)) {
    return { ok: false, error: `That ability requires ${ability.cost.removeTimeCounters} time counters on ${card.name}.` }
  }
  // KC4: "Remove a counter (two counters) from this creature": counters of
  // any kinds on the source, chosen as the cost is paid (602.2b, 601.2h). The
  // choice is `sourceCounterRemovals` ({ <type>: n }); with one kind of
  // counter on the source there is nothing to choose.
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
    if (!property || !Number.isSafeInteger(amount)
      || amount < 0 || amount > 999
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
    ? seats.find((item) => item.id === damageTargetSeatId
      && item.resumeToken && !item.isEliminated)
    : null
  if (targetSeatId !== undefined && !Number.isSafeInteger(targetSeatId)) {
    return { ok: false, error: 'Choose a player for that land ability.' }
  }
  if (ability.target.seatController === 'opponent'
    && (!targetSeat || targetSeat.id === actorSeatId)) {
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
            /\b(?:Instant|Sorcery)\b/i.test(item.type_line ?? '')
            && Number(item.cmc ?? 0) === xValue)
          : ability.choiceCardZone === 'phoenixDownMode'
            ? [
              ...(seat.graveyardCards ?? []).filter((item) =>
                /\bCreature\b/i.test(item.type_line ?? '') && Number(item.cmc ?? 0) <= 4),
              ...seats.flatMap((owner) => (owner.battlefieldCards ?? []).filter((item) =>
                /\b(?:Skeleton|Spirit|Zombie)\b/i.test(item.type_line ?? ''))),
            ]
            : ability.choiceCardZone === 'linkedExile'
              ? seats.flatMap((owner) => owner.exileCards ?? [])
                .filter((item) => item.exiledWithCardId === card.id)
                : ability.choiceCardZone === 'controllerOwnedLinkedExile'
                  ? seats.flatMap((owner) => owner.exileCards ?? [])
                    .filter((item) => item.exiledWithCardId === card.id
                      && (item.ownerSeatId ?? owner.id) === actorSeatId)
                : []
  if (ability.choiceCardTargetFilter === 'creature') {
    choiceCandidates = choiceCandidates.filter((candidate) =>
      /\bCreature\b/i.test(candidate.type_line ?? ''))
  }
  const choiceCard = typeof targetCardId === 'string'
    ? choiceCandidates.find((item) => item.id === targetCardId)
    : null
  if (ability.choiceCardTarget === true && !choiceCard
    && ability.optionalChoiceCard !== true) {
    return { ok: false, error: 'Choose a legal card for that ability.' }
  }
  if (ability.choiceCardZone !== undefined
    && !['targetGraveyard', 'targetHand', 'controllerHand',
      'controllerHandInstantOrSorceryMatchingX', 'phoenixDownMode', 'linkedExile',
      'controllerOwnedLinkedExile']
      .includes(ability.choiceCardZone)) {
    return { ok: false, error: 'That ability has an invalid card choice.' }
  }
  if (targetCardId !== undefined && ability.choiceCardZone !== undefined && !choiceCard) {
    return { ok: false, error: 'Choose an eligible card for that ability.' }
  }
  if (ability.choiceCardZone !== undefined
    && ['targetGraveyard', 'targetHand', 'controllerHand', 'linkedExile',
      'controllerOwnedLinkedExile', 'phoenixDownMode'].includes(ability.choiceCardZone)
    && choiceCandidates.length > 0 && !choiceCard
    && ability.optionalChoiceCard !== true) {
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
  if (ability.target.secondFilter) {
    const characteristics = secondTarget
      ? deriveCardCharacteristics(secondTarget.card, turnState.continuousEffects ?? [], seats, turnState)
      : null
    const firstTargetCharacteristics = target
      ? deriveCardCharacteristics(target.card, turnState.continuousEffects ?? [], seats, turnState)
      : null
    const secondTypeLine = characteristics?.typeLine ?? ''
    const secondTargetMatches = Boolean(secondTarget && (ability.target.secondFilter === 'exileCreatureWithMemory'
      ? /\bCreature\b/i.test(secondTypeLine)
        && getCounterAmount(secondTarget.card, 'memory') > 0
      : ability.target.secondFilter === 'creature'
      ? isCreature(secondTarget.card, characteristics)
      : ability.target.secondFilter === 'artifactOrCreature'
        ? /\bArtifact\b/i.test(secondTypeLine) || isCreature(secondTarget.card, characteristics)
      : ability.target.secondFilter === 'land'
        ? /\bLand\b/i.test(secondTypeLine)
        : /\b(?:Artifact|Battle|Creature|Enchantment|Land|Planeswalker)\b/i.test(secondTypeLine)))
    if (!secondTarget && ability.target.secondOptional !== true
      || secondTarget && (ability.target.secondCanMatchTarget !== true
        && secondTarget.card.id === target?.card.id
        || !secondTargetMatches
        || ability.target.shareCreatureType
          && !shareCreatureType(firstTargetCharacteristics, characteristics)
        || ability.target.sharePermanentType === true
          && !['Artifact', 'Creature', 'Land'].some((type) =>
            new RegExp(`\\b${type}\\b`, 'i').test(firstTargetCharacteristics?.typeLine ?? '')
            && new RegExp(`\\b${type}\\b`, 'i').test(secondTypeLine))
        || ability.target.secondController === 'controller' && secondTarget.seat.id !== actorSeatId
        || ability.target.secondController === 'opponent' && secondTarget.seat.id === actorSeatId
        || ability.target.secondMustBeBlocking
          && !(turnState.blockers ?? []).some((blocker) => blocker.cardId === secondTarget.card.id)
        || ability.target.secondFilter === 'land'
          && !isLegalTarget(seats, turnState, {
            cardId: secondTarget.card.id,
            requireLand: true,
          }, actorSeatId, card)
        || ability.target.mustBeBlocking && ability.target.secondController === 'opponent'
          && target?.seat.id !== secondTarget.seat.id
        || ability.target.secondIsCost !== true && !isLegalTarget(seats, turnState, {
          cardId: secondTarget.card.id,
          ...(ability.target.secondFilter === 'exileCreatureWithMemory'
            ? {
              zone: 'exile',
              requireCreature: true,
              requireMemoryCounterAtLeast: 1,
            }
            : ability.target.secondFilter === 'creature'
            ? { requireCreature: true }
            : { requirePermanent: true }),
          ...(ability.target.secondMustBeBlocking ? { requireBlocking: true } : {}),
          ...(ability.target.secondController === 'controller' ? { requireController: true } : {}),
          ...(ability.target.secondController === 'opponent' ? { requireOpponentControlled: true } : {}),
        }, actorSeatId, card))) {
      return {
        ok: false,
        error: `Choose a legal second ${ability.target.secondFilter} target for that land ability.`,
      }
    }
  }
  let opponentFightCandidates = []
  let opponentCreatureCandidates = []
  let opponentRedirectCandidates = []
  if (ability.target.opponentChoosesCreature === true) {
    opponentCreatureCandidates = getChoiceCreatureCandidates(seats, targetSeat.id, turnState, {
      seatId: targetSeat.id,
    }).filter((candidate) => isLegalTarget(seats, turnState, {
      cardId: candidate.id, requireCreature: true, requireOpponentControlled: true,
    }, actorSeatId, card))
    if (opponentCreatureCandidates.length === 0) {
      return { ok: false, error: 'That opponent controls no legal creature to choose.' }
    }
  }
  if (ability.target.opponentChooses === true) {
    if (oppChoiceFilter === 'anyDamageTarget') {
      const anyLegal = seats.some((s) => !s.isEliminated && (
        isLegalTarget(seats, turnState, { seatId: s.id, requirePlayer: true }, actorSeatId, card)
        || (s.battlefieldCards ?? []).some((p) => isLegalTarget(seats, turnState, { cardId: p.id, requirePermanent: true, requireAnyDamageTarget: true }, actorSeatId, card))
      ))
      if (!anyLegal) return { ok: false, error: 'There is no legal target for an opponent to choose.' }
    } else if (oppChoiceFilter === 'anyCreature') {
      opponentFightCandidates = seats.flatMap((s) => (s.battlefieldCards ?? []).flatMap((permanent) => {
        const characteristics = deriveCardCharacteristics(permanent, turnState.continuousEffects ?? [], seats, turnState)
        return isCreature(permanent, characteristics)
          && isLegalTarget(seats, turnState, { cardId: permanent.id, requireCreature: true }, actorSeatId, card)
          ? [{ id: permanent.id, name: permanent.name, seatId: s.id }] : []
      }))
      if (opponentFightCandidates.length === 0) {
        return { ok: false, error: 'There is no legal creature for an opponent to choose.' }
      }
    } else {
      opponentFightCandidates = (opponentChoiceChooserSeat?.battlefieldCards ?? []).flatMap((permanent) => {
        const characteristics = deriveCardCharacteristics(
          permanent,
          turnState.continuousEffects ?? [],
          seats,
          turnState,
        )
        return isCreature(permanent, characteristics)
          && isLegalTarget(seats, turnState, {
            cardId: permanent.id,
            requireCreature: true,
            requireOpponentControlled: true,
          }, actorSeatId, card)
          ? [{ id: permanent.id, name: permanent.name, seatId: opponentChoiceChooserSeat.id }]
          : []
      })
      if (opponentFightCandidates.length === 0) {
        return { ok: false, error: 'That opponent controls no legal creature to choose.' }
      }
    }
  }
  if (ability.target.opponentChoosesRedirect === true) {
    opponentRedirectCandidates = (targetSeat?.battlefieldCards ?? []).flatMap((permanent) => {
      const characteristics = deriveCardCharacteristics(
        permanent, turnState.continuousEffects ?? [], seats, turnState,
      )
      return isCreature(permanent, characteristics)
        && isLegalTarget(seats, turnState, {
          cardId: permanent.id, requireCreature: true, requireOpponentControlled: true,
        }, actorSeatId, card)
        ? [{ id: permanent.id, name: permanent.name, seatId: targetSeat.id }]
        : []
    })
    if (opponentRedirectCandidates.length === 0) {
      return { ok: false, error: 'That opponent controls no legal creature to choose.' }
    }
  }
  if (ability.restrictions.creatureSource === true
    && !isCreature(card, deriveCardCharacteristics(
      card,
      turnState.continuousEffects ?? [],
      seats,
      turnState,
    ))) {
    return { ok: false, error: 'That ability is available only while this land is a creature.' }
  }
  if (ability.restrictions.noncreatureSource === true
    && isCreature(card, deriveCardCharacteristics(
      card,
      turnState.continuousEffects ?? [],
      seats,
      turnState,
    ))) {
    return { ok: false, error: 'That ability is available only while this land is not a creature.' }
  }
  const exileLandCost = ability.cost.exileLandCard
    ? seat.graveyardCards?.find((graveyardCard) => graveyardCard.id === targetCardId)
    : null
  if (ability.cost.exileLandCard
    && (!exileLandCost || !/\bLand\b/i.test(exileLandCost.type_line ?? ''))) {
    return { ok: false, error: 'Choose a land card in your graveyard to exile for that ability.' }
  }
  const hasXAdditionalPermanentCost = ability.cost.additionalPermanent?.count === 'x'
  const hasRemoveAnyCountersCost = ability.cost.removeAnyCounters !== undefined
  const hasRemoveCounterCostX = ability.cost.removeCounter?.amount === 'x'
    || ability.cost.removeCountersFromSecondTarget?.amount === 'x'
  const hasRemoveAllCountersCost = ability.cost.removeAllCounters !== undefined
  if (ability.cost.addCounter !== undefined) {
    const { counterType, amount } = ability.cost.addCounter
    if (typeof counterType !== 'string' || !Number.isSafeInteger(amount) || amount <= 0
      || getCounterAmount(card, counterType) + amount > 999) {
      return { ok: false, error: 'That ability has an invalid counter-addition cost.' }
    }
  }
  if (hasRemoveAllCountersCost) {
    if (xValue !== undefined) return { ok: false, error: 'That ability does not use X.' }
    xValue = getCounterAmount(card, ability.cost.removeAllCounters.counterType)
    if (xValue <= 0 && ability.cost.removeAllCounters.allowZero !== true) {
      return { ok: false, error: `That ability requires at least one ${ability.cost.removeAllCounters.counterType} counter.` }
    }
  }
  // P6.4E: Elite Arcanist — X is the mana value of the linked exiled card.
  if (ability.activationXFromLinkedExiledMv === true) {
    const exits = card.battlefieldExits ?? 0
    const linkedExiled = seats.flatMap((s) => s.exileCards ?? []).find((c) =>
      c.exiledWithCardId === card.id && !isExiledWithEarlierObject(c, card.id, exits))
    if (!linkedExiled) {
      return { ok: false, error: `${card.name} has no exiled card to copy.` }
    }
    const linkedMv = Number.isFinite(linkedExiled.cmc) ? Math.max(0, Math.floor(linkedExiled.cmc)) : 0
    if (xValue === undefined) xValue = linkedMv
    if (xValue !== linkedMv) {
      return { ok: false, error: `X must be ${linkedMv} (the mana value of ${linkedExiled.name}).` }
    }
  }
  // "−X" loyalty cost: `loyalty: 0` with `loyaltyX`; X is at most the loyalty (606.4).
  if (ability.cost.manaX === true || ability.cost.energyX === true || ability.cost.loyaltyX === true
    || hasXAdditionalPermanentCost || hasRemoveAnyCountersCost || hasRemoveCounterCostX) {
    const maximumX = ability.cost.loyaltyX === true
      ? (Number.isSafeInteger(card.numberCounter) ? card.numberCounter : getCounterAmount(card, 'loyalty'))
      : ability.cost.removeCountersFromSecondTarget?.amount === 'x'
      ? getPermanentCounterTypes(secondTarget?.card).reduce(
        (total, counterType) => total + getCounterAmount(secondTarget?.card, counterType), 0,
      )
      : hasRemoveAnyCountersCost || ability.cost.removeCounter?.amount === 'x'
      ? getCounterAmount(card, hasRemoveAnyCountersCost
        ? ability.cost.removeAnyCounters.counterType : ability.cost.removeCounter.counterType)
      : hasXAdditionalPermanentCost
      ? 10
      : ability.tokenCountX === true
        ? Math.floor(999 / (ability.cost.xMultiplier ?? 1))
        : 999
    if (!Number.isSafeInteger(xValue) || xValue < (ability.cost.minimumX ?? 0) || xValue > maximumX) {
      return {
        ok: false,
        error: `Choose a whole-number value for X from ${ability.cost.minimumX ?? 0} to ${maximumX}.`,
      }
    }
    if (ability.target.stackManaValueXMultiplier !== undefined) {
      const multiplier = ability.target.stackManaValueXMultiplier
      const baseManaValue = targetStackObject?.cardSnapshot?.cmc
      const spellXValue = targetStackObject?.xValue ?? 0
      const manaValue = baseManaValue + spellXValue
      const requiredX = manaValue * multiplier
      if (!Number.isSafeInteger(multiplier) || multiplier < 1 || multiplier > 10
        || !Number.isSafeInteger(baseManaValue) || baseManaValue < 0
        || !Number.isSafeInteger(spellXValue) || spellXValue < 0
        || !Number.isSafeInteger(manaValue)
        || !Number.isSafeInteger(requiredX) || xValue !== requiredX) {
        return { ok: false, error: 'X must match the configured multiple of the targeted spell’s mana value.' }
      }
    }
    if (ability.xEqualsSourceCounterCount !== undefined
      && xValue !== getCounterAmount(card, ability.xEqualsSourceCounterCount)) {
      return {
        ok: false,
        error: `X must equal the number of ${ability.xEqualsSourceCounterCount} counters on this artifact.`,
      }
    }
  } else if (xValue !== undefined && !hasRemoveAllCountersCost) {
    return { ok: false, error: 'That land ability does not use X.' }
  }
  const secondTargetCounterCostAmount = ability.cost.removeCountersFromSecondTarget?.amount === 'x'
    ? xValue
    : ability.cost.removeCountersFromSecondTarget?.amount
      ?? (ability.cost.removeCounterFromSecondTarget === true ? 1 : 0)
  let secondTargetCounterRemovals = []
  if (secondTargetCounterCostAmount > 0) {
    if (!secondTarget
      || !secondTargetCounterRemovalsInput
      || typeof secondTargetCounterRemovalsInput !== 'object'
      || Array.isArray(secondTargetCounterRemovalsInput)) {
      return { ok: false, error: 'Choose which counters to remove from the selected permanent.' }
    }
    secondTargetCounterRemovals = Object.entries(secondTargetCounterRemovalsInput)
      .map(([counterType, amount]) => ({ counterType, amount }))
    const availableCounterTypes = new Set(getPermanentCounterTypes(secondTarget.card))
    if (secondTargetCounterRemovals.length === 0
      || secondTargetCounterRemovals.some(({ counterType, amount }) =>
        !availableCounterTypes.has(counterType)
        || !getCounterProperty(counterType)
        || !Number.isSafeInteger(amount) || amount <= 0
        || amount > getCounterAmount(secondTarget.card, counterType))
      || secondTargetCounterRemovals.reduce((total, entry) => total + entry.amount, 0)
        !== secondTargetCounterCostAmount) {
      return { ok: false, error: 'Choose exactly the required number of counters on that permanent.' }
    }
  } else if (secondTargetCounterRemovalsInput !== undefined
    && ability.cost.removeCounterFromSecondTarget !== true
    && ability.cost.removeCountersFromSecondTarget === undefined) {
    return { ok: false, error: 'That ability does not remove counters from a second permanent.' }
  }
  const manaChoiceColors = ability.mana.choiceColors
    ?? ['white', 'blue', 'black', 'red', 'green']
  const commanderCardsForMana = [seat.commanderCard, seat.partnerCommanderCard]
    .filter((commander) => commander && typeof commander === 'object')
  const commanderManaChoiceColors = [...new Set(commanderCardsForMana.flatMap((commander) => {
    if (Array.isArray(commander.color_identity)) {
      return commander.color_identity.flatMap((color) => ({
        W: 'white', U: 'blue', B: 'black', R: 'red', G: 'green',
      }[color] ?? []))
    }
    const symbols = commander.mana_cost?.match(/\{([^}]+)\}/g) ?? []
    return symbols.flatMap((symbol) => [...new Set(symbol.slice(1, -1).toUpperCase()
      .match(/[WUBRG]/g) ?? [])].map((color) => ({
      W: 'white', U: 'blue', B: 'black', R: 'red', G: 'green',
    }[color])))
  }))]
  const legendaryPermanentManaChoiceColors = [...new Set((seat.battlefieldCards ?? [])
    .flatMap((permanent) => {
      const characteristics = deriveCardCharacteristics(
        permanent,
        turnState.continuousEffects ?? [],
        seats,
        turnState,
      )
      const [types = ''] = characteristics.typeLine.split(/\s+[—-]\s+/, 2)
      if (!/\bLegendary\b/i.test(types)
        || !/\bCreature\b|\bPlaneswalker\b/i.test(types)) return []
      return characteristics.colors.flatMap((color) => ({
        W: 'white', U: 'blue', B: 'black', R: 'red', G: 'green',
        white: 'white', blue: 'blue', black: 'black', red: 'red', green: 'green',
      }[color] ?? []))
    }))]
  const graveyardManaChoiceColors = [...new Set((seat.graveyardCards ?? []).flatMap((graveyardCard) => {
    const colors = graveyardCard.colors ?? []
    return colors.flatMap((color) => ({
      W: 'white',
      U: 'blue',
      B: 'black',
      R: 'red',
      G: 'green',
      white: 'white',
      blue: 'blue',
      black: 'black',
      red: 'red',
      green: 'green',
    }[color] ?? []))
  }))]
  const opponentLandManaChoiceColors = [...new Set(seats
    .filter((opponent) => opponent.id !== actorSeatId && opponent.isEliminated !== true)
    .flatMap((opponent) => (opponent.battlefieldCards ?? [])
      .filter((permanent) => /\bLand\b/i.test(
        (permanent.type_line ?? '').split(/\s+[—-]/, 1)[0],
      ))
      .flatMap((land) => getLandManaOptionsForGame(land, seats, turnState))
      .filter((color) => ['white', 'blue', 'black', 'red', 'green'].includes(color))))]
  const basicLandManaChoiceColors = [...new Set((seat.battlefieldCards ?? [])
    .filter((land) => {
      const typeLine = deriveCardCharacteristics(
        land,
        turnState.continuousEffects ?? [],
        seats,
        turnState,
      ).typeLine
      return /\bBasic\b/i.test(typeLine.split(/\s+[—-]\s+/, 1)[0])
        && /\bLand\b/i.test(typeLine.split(/\s+[—-]\s+/, 1)[0])
    })
    .flatMap((land) => getLandManaOptionsForGame(land, seats, turnState))
    .filter((color) => ['white', 'blue', 'black', 'red', 'green'].includes(color)))]
  const controlledLandManaTypes = [...new Set((seat.battlefieldCards ?? [])
    .filter((land) => {
      const typeLine = deriveCardCharacteristics(
        land,
        turnState.continuousEffects ?? [],
        seats,
        turnState,
      ).typeLine
      return /\bLand\b/i.test(typeLine.split(/\s+[—-]\s+/, 1)[0])
    })
    .flatMap((land) => getLandManaOptionsForGame(land, seats, turnState))
    .filter((color) => ['white', 'blue', 'black', 'red', 'green', 'colorless'].includes(color)))]
  const controlledLandManaColors = controlledLandManaTypes.filter((color) => color !== 'colorless')
  if (ability.mana.choice === 'sourceChosenColor') {
    if (!['white', 'blue', 'black', 'red', 'green'].includes(card.chosenManaColor)
      || chosenManaColor !== undefined || chosenManaColors !== undefined) {
      return { ok: false, error: 'This artifact needs a valid color choice from when it entered.' }
    }
    chosenManaColor = card.chosenManaColor
  } else if (['color', 'colors'].includes(ability.mana.choice)) {
    const allowedColors = ability.mana.choice === 'color'
      ? ['white', 'blue', 'black', 'red', 'green']
      : manaChoiceColors
    if (!allowedColors.includes(chosenManaColor) || chosenManaColors !== undefined) {
      return { ok: false, error: 'Choose one valid color for that mana ability.' }
    }
  } else if (ability.mana.choice === 'commanderColor') {
    if (!commanderManaChoiceColors.includes(chosenManaColor)
      || chosenManaColors !== undefined) {
      return { ok: false, error: 'Choose a color in your commander’s color identity.' }
    }
  } else if (ability.mana.choice === 'legendaryPermanentColor') {
    if (!legendaryPermanentManaChoiceColors.includes(chosenManaColor)
      || chosenManaColors !== undefined) {
      return {
        ok: false,
        error: 'Choose a color among legendary creatures and planeswalkers you control.',
      }
    }
  } else if (ability.mana.choice === 'graveyardColor') {
    if (!graveyardManaChoiceColors.includes(chosenManaColor)
      || chosenManaColors !== undefined) {
      return { ok: false, error: 'Choose a color among cards in your graveyard.' }
    }
  } else if (ability.mana.choice === 'opponentLandColor') {
    if (!opponentLandManaChoiceColors.includes(chosenManaColor)
      || chosenManaColors !== undefined) {
      return { ok: false, error: 'Choose a color a land an opponent controls could produce.' }
    }
  } else if (ability.mana.choice === 'basicLandColor') {
    if (!basicLandManaChoiceColors.includes(chosenManaColor)
      || chosenManaColors !== undefined) {
      return { ok: false, error: 'Choose a color that a basic land you control could produce.' }
    }
  } else if (ability.mana.choice === 'controlledLandColor') {
    if (!controlledLandManaColors.includes(chosenManaColor)
      || chosenManaColors !== undefined) {
      return { ok: false, error: 'Choose a color that a land you control could produce.' }
    }
  } else if (ability.mana.choice === 'controlledLandType') {
    if (!controlledLandManaTypes.includes(chosenManaColor)
      || chosenManaColors !== undefined) {
      return { ok: false, error: 'Choose a mana type that a land you control could produce.' }
    }
  } else if (['colorPair', 'anyColorPair'].includes(ability.mana.choice)) {
    if (!Array.isArray(chosenManaColors) || chosenManaColors.length !== 2
      || chosenManaColors.some((color) => !['white', 'blue', 'black', 'red', 'green'].includes(color))
      || (ability.mana.choice === 'colorPair' && new Set(chosenManaColors).size !== 2)
      || chosenManaColor !== undefined) {
      return {
        ok: false,
        error: ability.mana.choice === 'colorPair'
          ? 'Choose two different colors for that mana ability.'
          : 'Choose two valid colors for that mana ability.',
      }
    }
  } else if (ability.mana.choice === 'targetPlayerColor') {
    if (!targetSeat
      || !['white', 'blue', 'black', 'red', 'green'].includes(chosenManaColor)
      || chosenManaColors !== undefined) {
      return { ok: false, error: 'Choose a color for the selected player to add.' }
    }
  } else if (ability.mana.choice === 'manaBundle') {
    // B4: a quantity count too (engine/mana-bundle.mjs).
    const count = manaBundleCount(seats, turnState, actorSeatId, card, ability.mana.choiceCount, xValue)
    const allowedColors = ability.mana.choiceColors ?? ['white', 'blue', 'black', 'red', 'green']
    if (!Number.isSafeInteger(count) || count < 0 || count > 999
      || !Array.isArray(chosenManaColors) || chosenManaColors.length !== count
      || chosenManaColors.some((color) => !allowedColors.includes(color))
      || chosenManaColor !== undefined) {
      return {
        ok: false,
        error: `Choose exactly ${count} valid colors for that mana ability.`,
      }
    }
  } else if (ability.mana.choice === 'colorBundle') {
    const basicTypes = new Set()
    for (const permanent of seat.battlefieldCards ?? []) {
      const characteristics = deriveCardCharacteristics(
        permanent,
        turnState.continuousEffects ?? [],
        seats,
        turnState,
      )
      if (!/\bLand\b/i.test(characteristics.typeLine.split(/\s+[—-]\s+/, 1)[0])) continue
      const landSubtypes = characteristics.typeLine.split(/\s+[—-]\s+/, 2)[1] ?? ''
      for (const type of ['Plains', 'Island', 'Swamp', 'Mountain', 'Forest']) {
        if (landSubtypes.split(/\s+/).some((subtype) =>
          subtype.toLocaleLowerCase('en') === type.toLocaleLowerCase('en'))) basicTypes.add(type)
      }
    }
    const domain = basicTypes.size
    if (!Array.isArray(chosenManaColors)
      || chosenManaColors.length !== domain
      || chosenManaColors.some((color) => !['white', 'blue', 'black', 'red', 'green'].includes(color))
      || chosenManaColor !== undefined) {
      return { ok: false, error: `Choose exactly ${domain} valid colors for that mana ability.` }
    }
  } else if (chosenManaColor !== undefined || chosenManaColors !== undefined) {
    return { ok: false, error: 'That land ability does not ask you to choose mana colors.' }
  }
  return {
    ok: true,
    xValue,
    chosenManaColor,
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
    exileLandCost,
    hasRemoveAnyCountersCost,
    hasRemoveAllCountersCost,
    secondTargetCounterRemovals,
  }
}

