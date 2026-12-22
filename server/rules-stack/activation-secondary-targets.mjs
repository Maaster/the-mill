import { isExiledWithEarlierObject } from '../engine/exile-and-escape-helpers.mjs'
import { manaBundleCount } from '../engine/quantities.mjs'
import { deriveCardCharacteristics, isCreature } from '../rules-characteristics.mjs'
import { getLandManaOptionsForGame } from '../rules-mana.mjs'
import { getCounterAmount, getCounterProperty, getPermanentCounterTypes } from '../rules-state/rules-counters.mjs'
import { isLegalTarget } from '../rules-targeting.mjs'
import { getChoiceCreatureCandidates } from '../rules-triggers/queue.mjs'
import { shareCreatureType } from './target-enumeration.mjs'

export function validateSecondaryTargetsAndManaChoices({
  ability,
  actorSeatId,
  card,
  chosenManaColor: initialChosenManaColor,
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
  xValue: initialXValue,
}) {
  let xValue = initialXValue
  let chosenManaColor = initialChosenManaColor

  if (ability.target.secondFilter) {
    const characteristics = secondTarget
      ? deriveCardCharacteristics(secondTarget.card, turnState.continuousEffects ?? [], seats, turnState)
      : null
    const firstTargetCharacteristics = target
      ? deriveCardCharacteristics(target.card, turnState.continuousEffects ?? [], seats, turnState)
      : null
    const secondTypeLine = characteristics?.typeLine ?? ''
    const secondTargetMatches = Boolean(secondTarget && (ability.target.secondFilter === 'exileCreatureWithMemory'
      ? /\bCreature\b/i.test(secondTypeLine) && getCounterAmount(secondTarget.card, 'memory') > 0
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
          && !isLegalTarget(seats, turnState, { cardId: secondTarget.card.id, requireLand: true }, actorSeatId, card)
        || ability.target.mustBeBlocking && ability.target.secondController === 'opponent'
          && target?.seat.id !== secondTarget.seat.id
        || ability.target.secondIsCost !== true && !isLegalTarget(seats, turnState, {
          cardId: secondTarget.card.id,
          ...(ability.target.secondFilter === 'exileCreatureWithMemory'
            ? { zone: 'exile', requireCreature: true, requireMemoryCounterAtLeast: 1 }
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
  if (ability.target.opponentChoosesCreature === true) {
    const opponentCreatureCandidates = getChoiceCreatureCandidates(seats, targetSeat.id, turnState, {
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
      const opponentFightCandidates = seats.flatMap((s) => (s.battlefieldCards ?? []).flatMap((permanent) => {
        const characteristics = deriveCardCharacteristics(permanent, turnState.continuousEffects ?? [], seats, turnState)
        return isCreature(permanent, characteristics)
          && isLegalTarget(seats, turnState, { cardId: permanent.id, requireCreature: true }, actorSeatId, card)
          ? [{ id: permanent.id, name: permanent.name, seatId: s.id }] : []
      }))
      if (opponentFightCandidates.length === 0) {
        return { ok: false, error: 'There is no legal creature for an opponent to choose.' }
      }
    } else {
      const opponentFightCandidates = (opponentChoiceChooserSeat?.battlefieldCards ?? []).flatMap((permanent) => {
        const characteristics = deriveCardCharacteristics(permanent, turnState.continuousEffects ?? [], seats, turnState)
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
    const opponentRedirectCandidates = (targetSeat?.battlefieldCards ?? []).flatMap((permanent) => {
      const characteristics = deriveCardCharacteristics(permanent, turnState.continuousEffects ?? [], seats, turnState)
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
    && !isCreature(card, deriveCardCharacteristics(card, turnState.continuousEffects ?? [], seats, turnState))) {
    return { ok: false, error: 'That ability is available only while this land is a creature.' }
  }
  if (ability.restrictions.noncreatureSource === true
    && isCreature(card, deriveCardCharacteristics(card, turnState.continuousEffects ?? [], seats, turnState))) {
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

  const manaChoiceColors = ability.mana.choiceColors ?? ['white', 'blue', 'black', 'red', 'green']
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
      const characteristics = deriveCardCharacteristics(permanent, turnState.continuousEffects ?? [], seats, turnState)
      const [types = ''] = characteristics.typeLine.split(/\s+[—-]\s+/, 2)
      if (!/\bLegendary\b/i.test(types) || !/\bCreature\b|\bPlaneswalker\b/i.test(types)) return []
      return characteristics.colors.flatMap((color) => ({
        W: 'white', U: 'blue', B: 'black', R: 'red', G: 'green',
        white: 'white', blue: 'blue', black: 'black', red: 'red', green: 'green',
      }[color] ?? []))
    }))]
  const graveyardManaChoiceColors = [...new Set((seat.graveyardCards ?? []).flatMap((graveyardCard) => {
    const colors = graveyardCard.colors ?? []
    return colors.flatMap((color) => ({
      W: 'white', U: 'blue', B: 'black', R: 'red', G: 'green',
      white: 'white', blue: 'blue', black: 'black', red: 'red', green: 'green',
    }[color] ?? []))
  }))]
  const opponentLandManaChoiceColors = [...new Set(seats
    .filter((opponent) => opponent.id !== actorSeatId && opponent.isEliminated !== true)
    .flatMap((opponent) => (opponent.battlefieldCards ?? [])
      .filter((permanent) => /\bLand\b/i.test((permanent.type_line ?? '').split(/\s+[—-]/, 1)[0]))
      .flatMap((land) => getLandManaOptionsForGame(land, seats, turnState))
      .filter((color) => ['white', 'blue', 'black', 'red', 'green'].includes(color))))]
  const basicLandManaChoiceColors = [...new Set((seat.battlefieldCards ?? [])
    .filter((land) => {
      const typeLine = deriveCardCharacteristics(land, turnState.continuousEffects ?? [], seats, turnState).typeLine
      return /\bBasic\b/i.test(typeLine.split(/\s+[—-]\s+/, 1)[0])
        && /\bLand\b/i.test(typeLine.split(/\s+[—-]\s+/, 1)[0])
    })
    .flatMap((land) => getLandManaOptionsForGame(land, seats, turnState))
    .filter((color) => ['white', 'blue', 'black', 'red', 'green'].includes(color)))]
  const controlledLandManaTypes = [...new Set((seat.battlefieldCards ?? [])
    .filter((land) => {
      const typeLine = deriveCardCharacteristics(land, turnState.continuousEffects ?? [], seats, turnState).typeLine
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
    if (!commanderManaChoiceColors.includes(chosenManaColor) || chosenManaColors !== undefined) {
      return { ok: false, error: 'Choose a color in your commander’s color identity.' }
    }
  } else if (ability.mana.choice === 'legendaryPermanentColor') {
    if (!legendaryPermanentManaChoiceColors.includes(chosenManaColor) || chosenManaColors !== undefined) {
      return { ok: false, error: 'Choose a color among legendary creatures and planeswalkers you control.' }
    }
  } else if (ability.mana.choice === 'graveyardColor') {
    if (!graveyardManaChoiceColors.includes(chosenManaColor) || chosenManaColors !== undefined) {
      return { ok: false, error: 'Choose a color among cards in your graveyard.' }
    }
  } else if (ability.mana.choice === 'opponentLandColor') {
    if (!opponentLandManaChoiceColors.includes(chosenManaColor) || chosenManaColors !== undefined) {
      return { ok: false, error: 'Choose a color a land an opponent controls could produce.' }
    }
  } else if (ability.mana.choice === 'basicLandColor') {
    if (!basicLandManaChoiceColors.includes(chosenManaColor) || chosenManaColors !== undefined) {
      return { ok: false, error: 'Choose a color that a basic land you control could produce.' }
    }
  } else if (ability.mana.choice === 'controlledLandColor') {
    if (!controlledLandManaColors.includes(chosenManaColor) || chosenManaColors !== undefined) {
      return { ok: false, error: 'Choose a color that a land you control could produce.' }
    }
  } else if (ability.mana.choice === 'controlledLandType') {
    if (!controlledLandManaTypes.includes(chosenManaColor) || chosenManaColors !== undefined) {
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
    const count = manaBundleCount(seats, turnState, actorSeatId, card, ability.mana.choiceCount, xValue)
    const allowedColors = ability.mana.choiceColors ?? ['white', 'blue', 'black', 'red', 'green']
    if (!Number.isSafeInteger(count) || count < 0 || count > 999
      || !Array.isArray(chosenManaColors) || chosenManaColors.length !== count
      || chosenManaColors.some((color) => !allowedColors.includes(color))
      || chosenManaColor !== undefined) {
      return { ok: false, error: `Choose exactly ${count} valid colors for that mana ability.` }
    }
  } else if (ability.mana.choice === 'colorBundle') {
    const basicTypes = new Set()
    for (const permanent of seat.battlefieldCards ?? []) {
      const characteristics = deriveCardCharacteristics(permanent, turnState.continuousEffects ?? [], seats, turnState)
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
    exileLandCost,
    hasRemoveAnyCountersCost,
    hasRemoveAllCountersCost,
    secondTargetCounterRemovals,
  }
}
