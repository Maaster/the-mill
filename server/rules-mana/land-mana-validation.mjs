import {
  deriveCardCharacteristics,
  findBattlefieldCard,
  getBasicLandManaColor,
  getStaticAbilityActivationRestriction,
  hasLostAllAbilities,
  isCreature,
} from '../rules-characteristics.mjs'
import { hasEnchantedTapAbilityLock, isSenTripletsLockedPlayer } from '../engine/domains/choices-and-players.mjs'
import { payableLife } from '../engine/spell-cast-helpers.mjs'
import { canTapOpponentLandsForMana } from '../engine/domains/mana-rules.mjs'
import { normalizeCreatureType } from './mana-restrictions.mjs'
import { canSacrificePermanentForRules } from '../rules-state.mjs'
import { cardHasRule } from '../card-rules.mjs'
import { getBlockingPendingInteractionError } from '../rules-state/pending-interaction.mjs'
import {
  MANA_COLORS,
  MANA_COLOR_SYMBOLS,
  controlledLands,
  getActivatedAbilityManaRestrictions,
  getLandManaAbilityOptionsForGame,
  getLandManaOptionsForGame,
  getManaPayment,
  hasSubtype,
  isBasicLand,
} from './mana-payment.mjs'
import { computeProducedLandManaColors, getManaScalingCount } from './land-mana-scaling.mjs'

export function isAskingPlayerForManaPayment(turnState, actorSeatId) {
  if (!turnState || !Number.isSafeInteger(actorSeatId)) return false
  if (turnState.pendingWardPayment?.payerSeatId === actorSeatId) return true
  const pending = turnState.pendingKeywordChoice
  if (pending?.kind === 'effect-decision'
    && !pending.rhysticCavePayment
    && pending.decision?.type === 'payCost'
    && pending.chooserSeatId === actorSeatId) {
    return true
  }
  return false
}

export function validateLandManaActivation(
  seats,
  turnState,
  actorSeatId,
  cardId,
  requestedManaColor,
  requestedManaOptionIndex,
  requestedManaAmount,
  tappedCreatureCardId,
  sacrificeCardId,
  graveyardCardIds,
  requestedManaColors,
  requestedCreatureType,
) {
  const pendingBlockError = getBlockingPendingInteractionError(
    turnState,
    seats,
    'activating a mana ability',
    { onlyKinds: ['rhysticCavePayment', 'landcycling'] },
  )
  if (pendingBlockError) return { ok: false, error: pendingBlockError }
  if (!turnState.rulesEnabled || turnState.gameOver) {
    return { ok: false, error: 'Mana abilities are unavailable while the rules engine is disabled.' }
  }
  if (turnState.prioritySeatId !== actorSeatId && !isAskingPlayerForManaPayment(turnState, actorSeatId)) {
    return { ok: false, error: 'Only the player with priority can activate a mana ability.' }
  }
  const seat = seats.find((item) => item.id === actorSeatId && item.resumeToken && !item.isEliminated)
  if (!seat) return { ok: false, error: 'Only a player still in the game can activate a mana ability.' }
  const ownCard = seat.battlefieldCards.find((item) => item.id === cardId)
  const opponentFound = !ownCard && canTapOpponentLandsForMana(turnState, actorSeatId)
    ? findBattlefieldCard(seats, cardId)
    : null
  const tappedOpponentLandByPiracy = Boolean(opponentFound && opponentFound.seat.id !== actorSeatId
    && /\bLand\b/i.test(deriveCardCharacteristics(opponentFound.card, turnState.continuousEffects ?? [], seats, turnState).typeLine ?? opponentFound.card.type_line ?? ''))
  const card = ownCard ?? (tappedOpponentLandByPiracy ? opponentFound.card : null)
  if (!card || (card.isFlipped && card.isForestLandFaceDown !== true)) {
    return { ok: false, error: 'That land is not on your battlefield.' }
  }
  if (Number.isSafeInteger(card.activatedAbilitiesDisabledTurnNumber)
    && card.activatedAbilitiesDisabledTurnNumber === turnState.turnNumber) {
    return { ok: false, error: 'That permanent cannot activate abilities this turn.' }
  }
  if (isSenTripletsLockedPlayer(actorSeatId, turnState)) {
    return { ok: false, error: 'Sen Triplets prevents you from activating abilities this turn.' }
  }
  if (hasEnchantedTapAbilityLock(card, seats, turnState, cardHasRule, hasLostAllAbilities)) {
    return { ok: false, error: "This creature's activated abilities with {T} in their costs can't be activated." }
  }
  const staticActivationRestriction = getStaticAbilityActivationRestriction(seats, card, true, turnState, actorSeatId)
  if (staticActivationRestriction) return { ok: false, error: staticActivationRestriction }
  if (requestedManaColor !== undefined && typeof requestedManaColor !== 'string') {
    return { ok: false, error: 'Choose a mana color that land can produce.' }
  }
  const manaOptions = getLandManaOptionsForGame(card, seats, turnState)
  const manaAbilityOptions = getLandManaAbilityOptionsForGame(card, seats, turnState)
  if (manaOptions.length === 0 || manaAbilityOptions.length === 0) {
    return { ok: false, error: 'That land does not have a fully supported mana ability.' }
  }
  if (requestedManaOptionIndex !== undefined
    && (!Number.isSafeInteger(requestedManaOptionIndex)
      || requestedManaOptionIndex < 0 || requestedManaOptionIndex >= manaAbilityOptions.length)) {
    return { ok: false, error: 'Choose a mana option that land can produce.' }
  }
  const hasExtraActivationCost = (option) => Boolean(
    option.lifeCost || option.manaCost || option.manaCostAlternatives || option.energyCost || option.damage
    || option.sacrificeSource || option.sacrificeCreatureForMana || option.sacrificeSubtypeForMana
    || option.tapCreatureForMana || option.exileGraveyardCardCount !== undefined
    || option.removeChargeCounter || option.removeDepletionCounter || option.removeMiningCounter || option.rhysticPayment,
  )
  const freeColorOptionIndex = typeof requestedManaColor === 'string'
    ? manaAbilityOptions.findIndex((option) =>
      option.colors.includes(requestedManaColor) && !hasExtraActivationCost(option))
    : -1
  const colorOptionIndex = typeof requestedManaColor === 'string'
    ? (freeColorOptionIndex >= 0
      ? freeColorOptionIndex
      : manaAbilityOptions.findIndex((option) => option.colors.includes(requestedManaColor)))
    : -1
  if (typeof requestedManaColor === 'string' && colorOptionIndex < 0) {
    return { ok: false, error: 'Choose a mana color that land can produce.' }
  }
  const manaOptionIndex = requestedManaOptionIndex ?? (
    colorOptionIndex >= 0 ? colorOptionIndex : manaAbilityOptions.length === 1 ? 0 : -1
  )
  if (manaOptionIndex < 0) return { ok: false, error: 'Choose a mana option that land can produce.' }
  const manaOption = manaAbilityOptions[manaOptionIndex]
  if (requestedManaColor !== undefined && requestedManaOptionIndex !== undefined
    && !['controlledPermanentColor', 'color'].includes(manaOption.manaChoice)
    && !manaOption.colors.includes(requestedManaColor)) {
    return { ok: false, error: 'Choose one mana option for this land.' }
  }
  if (manaOption.manaChoice === 'controlledPermanentColor') {
    const hasChosenColorPermanent = (seat.battlefieldCards ?? []).some((permanent) => {
      if (permanent.isFlipped) return false
      return deriveCardCharacteristics(
        permanent,
        turnState.continuousEffects ?? [],
        seats,
        turnState,
      ).colors.includes(MANA_COLOR_SYMBOLS[requestedManaColor])
    })
    if (!['white', 'blue', 'black', 'red', 'green'].includes(requestedManaColor)
      || !hasChosenColorPermanent) {
      return { ok: false, error: 'Choose a color of a colored permanent you control.' }
    }
  } else if (manaOption.manaChoice === 'color') {
    if (!['white', 'blue', 'black', 'red', 'green'].includes(requestedManaColor)) {
      return { ok: false, error: 'Choose a color for that mana ability.' }
    }
  } else if (manaOption.manaChoice === 'creatureType') {
    if (typeof requestedCreatureType !== 'string'
      || !normalizeCreatureType(requestedCreatureType)) {
      return { ok: false, error: 'Choose a valid creature type for that mana ability.' }
    }
  } else if (manaOption.manaChoice === 'colorBundle') {
    if (!Array.isArray(requestedManaColors)
      || requestedManaColors.some((color) => !manaOption.colors.includes(color))) {
      return { ok: false, error: 'Choose a valid mana color for each mana that ability produces.' }
    }
  } else if ((requestedManaColor !== undefined
      && !manaOption.colors.includes(requestedManaColor))
    || requestedCreatureType !== undefined) {
    return { ok: false, error: 'That mana ability does not use a color or creature-type choice.' }
  }
  const selectedCreatureType = requestedCreatureType ?? card.chosenCreatureType
  if (manaOption.scaling?.kind === 'creatureType'
    && !normalizeCreatureType(selectedCreatureType)) {
    return { ok: false, error: 'Choose a creature type for that mana ability.' }
  }
  if (manaOption.manaChoice !== 'colorBundle'
    && (manaOption.scaling?.kind === 'creatureType'
      && manaOption.manaChoice === 'creatureType'
      ? (!Array.isArray(requestedManaColors)
        || requestedManaColors.some((color) => !manaOption.colors.includes(color)))
      : requestedManaColors !== undefined)) {
    return { ok: false, error: 'Choose one valid color for each mana that ability produces.' }
  }
  seat.graveyardCards ??= []
  const graveyardCards = seat.graveyardCards
  const graveyardExileCandidates = manaOption.exileGraveyardCardCount !== undefined
    ? Array.isArray(graveyardCardIds)
      && graveyardCardIds.length === manaOption.exileGraveyardCardCount
      && new Set(graveyardCardIds).size === graveyardCardIds.length
      ? graveyardCardIds.map((id) => graveyardCards.find((graveyardCard) =>
        graveyardCard.id === id && graveyardCard.isToken !== true))
      : null
    : undefined
  if (graveyardExileCandidates === null
    || graveyardExileCandidates?.some((graveyardCard) => !graveyardCard)) {
    return {
      ok: false,
      error: `Choose exactly ${manaOption.exileGraveyardCardCount} different non-token cards in your graveyard.`,
    }
  }
  if (manaOption.exileGraveyardCardCount === undefined && graveyardCardIds !== undefined) {
    return { ok: false, error: 'That mana ability does not exile cards from your graveyard.' }
  }
  const cardCharacteristics = deriveCardCharacteristics(
    card,
    turnState.continuousEffects ?? [],
    seats,
    turnState,
  )
  if ((manaOption.requiresNoSummoningSickness === true
    || (manaOption.tapCost !== false && isCreature(card, cardCharacteristics)))
    && card.enteredTurnNumber === turnState.turnNumber
    && !cardCharacteristics.keywords.some((keyword) =>
      typeof keyword === 'string' && keyword.toLocaleLowerCase('en') === 'haste')) {
    return { ok: false, error: 'That creature land cannot activate a tap ability this turn.' }
  }
  if (manaOption.requiresArtifactCount !== undefined) {
    const artifactCount = (seat.battlefieldCards ?? []).filter((permanent) =>
      /\bArtifact\b/i.test(deriveCardCharacteristics(
        permanent,
        turnState.continuousEffects ?? [],
        seats,
        turnState,
      ).typeLine)).length
    if (artifactCount < manaOption.requiresArtifactCount) {
      return {
        ok: false,
        error: `You must control at least ${manaOption.requiresArtifactCount} artifacts to activate that mana ability.`,
      }
    }
  }
  let tappedCreature
  if (manaOption.tapCreatureForMana === true) {
    if (typeof tappedCreatureCardId !== 'string') {
      return { ok: false, error: 'Choose an untapped creature you control to tap for that mana ability.' }
    }
    tappedCreature = seat.battlefieldCards.find((permanent) =>
      permanent.id === tappedCreatureCardId)
    const characteristics = tappedCreature
      ? deriveCardCharacteristics(tappedCreature, turnState.continuousEffects ?? [], seats, turnState)
      : null
    if (!tappedCreature || tappedCreature.id === card.id || tappedCreature.isFlipped
      || (tappedCreature.rotation ?? 0) !== 0 || !isCreature(tappedCreature, characteristics)) {
      return { ok: false, error: 'That mana ability can only tap an untapped creature you control.' }
    }
  } else if (tappedCreatureCardId !== undefined) {
    return { ok: false, error: 'That mana ability does not tap a creature.' }
  }
  const sacrificeCostCandidate = manaOption.sacrificeCreatureForMana === true
    || manaOption.sacrificeSubtypeForMana
    ? seat.battlefieldCards.find((permanent) => permanent.id === sacrificeCardId)
    : undefined
  if (manaOption.sacrificeCreatureForMana === true
    || manaOption.sacrificeSubtypeForMana) {
    const characteristics = sacrificeCostCandidate
      ? deriveCardCharacteristics(
        sacrificeCostCandidate,
        turnState.continuousEffects ?? [],
        seats,
        turnState,
      )
      : null
    if (!sacrificeCostCandidate || sacrificeCostCandidate.isFlipped
      || manaOption.sacrificeCreatureForMana === true
        && !isCreature(sacrificeCostCandidate, characteristics)
      || manaOption.sacrificeSubtypeForMana
        && !hasSubtype(sacrificeCostCandidate, manaOption.sacrificeSubtypeForMana, seats, turnState)) {
      return {
        ok: false,
        error: manaOption.sacrificeSubtypeForMana
          ? `Choose a ${manaOption.sacrificeSubtypeForMana} you control to sacrifice.`
          : 'Choose a creature you control to sacrifice for that mana ability.',
      }
    }
  } else if (sacrificeCardId !== undefined) {
    return { ok: false, error: 'That mana ability does not sacrifice a permanent.' }
  }
  if (manaOption.anyColorFromOpponentLand === true) {
    const opponentColors = new Set(seats
      .filter((opponent) => opponent.id !== actorSeatId && !opponent.isEliminated)
      .flatMap((opponent) => (opponent.battlefieldCards ?? [])
        .flatMap((land) => getLandManaOptionsForGame(land, seats, turnState))))
    if (manaOption.colors.some((color) => !opponentColors.has(color))) {
      return { ok: false, error: 'That land can produce only a mana color an opponent land could produce.' }
    }
  }
  if (manaOption.anyColorAmongLegendaryCreatureCardsInGraveyard === true) {
    const colorSymbols = new Map([
      ['W', 'white'],
      ['U', 'blue'],
      ['B', 'black'],
      ['R', 'red'],
      ['G', 'green'],
    ])
    const graveyardColors = new Set((seat.graveyardCards ?? []).flatMap((graveyardCard) => {
      if (graveyardCard.isToken === true) return []
      const characteristics = deriveCardCharacteristics(
        graveyardCard,
        turnState.continuousEffects ?? [],
        seats,
        turnState,
      )
      if (!/\bLegendary\b/i.test(characteristics.typeLine)
        || !isCreature(graveyardCard, characteristics)) return []
      return characteristics.colors
        .map((color) => colorSymbols.get(color))
        .filter(Boolean)
    }))
    if (manaOption.colors.some((color) => !graveyardColors.has(color))) {
      return {
        ok: false,
        error: 'That land can produce only a mana color among legendary creature cards in your graveyard.',
      }
    }
  }
  if (manaOption.anyColorAmongControlledGates === true || manaOption.anyTypeAmongControlledGates === true) {
    const gateTypes = new Set(controlledLands(seat)
      .filter((land) => land.id !== card.id && hasSubtype(land, 'Gate', seats, turnState))
      .flatMap((land) => getLandManaAbilityOptionsForGame(land, seats, turnState)
        .filter((option) => option.anyColorAmongControlledGates !== true
          && option.anyTypeAmongControlledGates !== true)
        .flatMap((option) => option.colors)))
    if (manaOption.colors.some((type) => !gateTypes.has(type))) {
      return {
        ok: false,
        error: manaOption.anyColorAmongControlledGates === true
          ? 'That land can produce only a mana color a Gate you control could produce.'
          : 'That land can produce only a mana type a Gate you control could produce.',
      }
    }
  }
  if (manaOption.amountX === true
    ? (!Number.isSafeInteger(requestedManaAmount) || requestedManaAmount < 0 || requestedManaAmount > 999)
    : requestedManaAmount !== undefined) {
    return { ok: false, error: 'Choose a valid value for X for that mana ability.' }
  }
  if (manaOption.amount !== undefined
    && (!Number.isSafeInteger(manaOption.amount) || manaOption.amount < 1 || manaOption.amount > 999)) {
    return { ok: false, error: 'That mana ability has an invalid fixed amount.' }
  }
  if (manaOption.anyTypeFromControlledLand === true) {
    const producibleColors = new Set(controlledLands(seat)
      .filter((land) => land.id !== card.id)
      .flatMap((land) => getLandManaOptionsForGame(land, seats, turnState)))
    if (manaOption.colors.some((color) => !producibleColors.has(color))) {
      return { ok: false, error: 'That land can produce only a mana type another land you control could produce.' }
    }
  }
  const scalingCount = manaOption.scaling
    ? getManaScalingCount(
      seats,
      seat,
      card,
      manaOption.scaling,
      requestedManaAmount,
      turnState,
      requestedManaColor,
      selectedCreatureType,
    )
    : manaOption.perLandSubtype
      ? controlledLands(seat).filter((land) =>
        (!manaOption.excludeSourceLand || land.id !== card.id)
        && hasSubtype(land, manaOption.perLandSubtype, seats, turnState)).length
      : undefined
  if (manaOption.manaChoice === 'colorBundle'
    && requestedManaColors.length !== scalingCount) {
    return {
      ok: false,
      error: `Choose exactly ${scalingCount} mana colors for that ability.`,
    }
  }
  const manaColors = computeProducedLandManaColors(
    seats,
    turnState,
    seat,
    card,
    manaOption,
    scalingCount,
    requestedManaColor,
    requestedManaColors,
    requestedManaAmount,
  )
  if (manaOption.scaling?.kind === 'creatureType'
    && manaOption.manaChoice === 'creatureType'
    && requestedManaColors.length !== scalingCount) {
    return { ok: false, error: `Choose exactly ${scalingCount} mana colors for that ability.` }
  }
  if (manaOption.tapCost !== false && (card.rotation ?? 0) !== 0) {
    return {
      ok: false,
      error: getBasicLandManaColor(card) ? 'That basic land is already tapped.' : 'That land is already tapped.',
    }
  }
  if (manaOption.requiresEmptyManaPool === true
    && MANA_COLORS.some((color) => (seat.manaCounters?.[color] ?? 0) > 0)) {
    return { ok: false, error: 'Activate only if you have no mana in your mana pool.' }
  }
  const requiresSubtypes = manaOption.requiresSubtypes ?? []
  if (requiresSubtypes.length > 0
    && !controlledLands(seat).some((land) =>
      requiresSubtypes.some((subtype) => hasSubtype(land, subtype, seats, turnState)))) {
    return {
      ok: false,
      error: `You must control a ${requiresSubtypes.join(' or ')} to activate that mana ability.`,
    }
  }
  if (manaOption.requiresLandCount !== undefined
    && controlledLands(seat).length < manaOption.requiresLandCount) {
    return {
      ok: false,
      error: `You must control at least ${manaOption.requiresLandCount} lands to activate that mana ability.`,
    }
  }
  if (manaOption.requiresEntryTurnOrBasic === true
    && card.enteredTurnNumber !== turnState.turnNumber
    && !(seat.battlefieldCards ?? []).some(isBasicLand)) {
    return {
      ok: false,
      error: 'That mana ability requires this land to have entered this turn or you to control a basic land.',
    }
  }
  if (manaOption.requiresEntryTurn === true
    && card.enteredTurnNumber !== turnState.turnNumber) {
    return {
      ok: false,
      error: 'That mana ability requires this land to have entered this turn.',
    }
  }
  const xSubtypeCandidates = manaOption.sacrificeXSubtype
    ? (seat.battlefieldCards ?? []).filter((permanent) =>
      permanent.id !== card.id && !permanent.isFlipped
      && isCreature(permanent, { typeLine: permanent.type_line ?? '' })
      && hasSubtype(permanent, manaOption.sacrificeXSubtype, seats, turnState))
    : []
  if (manaOption.sacrificeXSubtype && requestedManaAmount > xSubtypeCandidates.length) {
    return { ok: false, error: `You do not control enough ${manaOption.sacrificeXSubtype} creatures to pay X.` }
  }
  if (manaOption.removeStorageCountersX === true
    && requestedManaAmount > (Number.isSafeInteger(card.storageCounters) ? card.storageCounters : 0)) {
    return { ok: false, error: 'That land does not have enough storage counters to pay X.' }
  }
  const lifeGainTotal = manaOption.lifeGainX === true
    ? seat.lifeTotal + requestedManaAmount
    : seat.lifeTotal
  if (manaOption.lifeGainX === true && requestedManaAmount > 0
    && (!Number.isSafeInteger(lifeGainTotal) || lifeGainTotal > 999999)) {
    return { ok: false, error: 'That life gain would exceed the supported life-total limit.' }
  }
  if (manaOption.removeChargeCounter === true
    && (!Number.isSafeInteger(card.chargeCounters) || card.chargeCounters < 1)) {
    return { ok: false, error: 'That land needs a charge counter to pay for its mana ability.' }
  }
  const depletionCounters = Number.isSafeInteger(card.depletionCounters) ? card.depletionCounters : 0
  if (manaOption.removeDepletionCounter === true && depletionCounters < 1) {
    return { ok: false, error: 'That land needs a depletion counter to pay for its mana ability.' }
  }
  const miningCounters = Number.isSafeInteger(card.miningCounters) ? card.miningCounters : 0
  if (manaOption.removeMiningCounter === true && miningCounters < 1) {
    return { ok: false, error: 'That land needs a mining counter to pay for its mana ability.' }
  }
  if (manaOption.addDepletionCounter === true && (depletionCounters < 0 || depletionCounters >= 999)) {
    return { ok: false, error: 'That land cannot receive another depletion counter.' }
  }
  const hatchlingCounters = Number.isSafeInteger(card.hatchlingCounters) ? card.hatchlingCounters : 0
  if (manaOption.addHatchlingCounter === true && (hatchlingCounters < 0 || hatchlingCounters >= 999)) {
    return { ok: false, error: 'That land cannot receive another hatchling counter.' }
  }
  const lifeCost = manaOption.lifeCost ?? 0
  if (!Number.isSafeInteger(seat.lifeTotal) || lifeCost > 0 && payableLife(seats, turnState, seat) < lifeCost) {
    return { ok: false, error: `You need at least ${lifeCost} life to pay that mana ability's cost.` }
  }
  const energyCost = manaOption.energyCost ?? 0
  if (energyCost > 0
    && (!Number.isSafeInteger(seat.energyCounters) || seat.energyCounters < energyCost)) {
    return { ok: false, error: `You need at least ${energyCost} energy to pay that mana ability's cost.` }
  }
  const opponentsToGainLife = manaOption.opponentLifeGain > 0
    ? seats.filter((opponent) => opponent.id !== actorSeatId && !opponent.isEliminated)
    : []
  if (opponentsToGainLife.some((opponent) =>
    !Number.isSafeInteger(opponent.lifeTotal)
    || opponent.lifeTotal > 999999 - manaOption.opponentLifeGain)) {
    return { ok: false, error: 'That life gain would exceed a supported opponent life total.' }
  }
  const manaRestrictions = getActivatedAbilityManaRestrictions(card, cardCharacteristics, seat)
  const payment = (manaOption.manaCostAlternatives ?? [manaOption.manaCost ?? {}])
    .map((cost) => getManaPayment(seat, cost, manaRestrictions, false, false, seats))
    .find(Boolean)
  if (!payment) {
    return { ok: false, error: 'You do not have enough mana to pay for that land ability.' }
  }
  if (manaOption.sacrificeSource === true && !canSacrificePermanentForRules(seats, card.id, turnState)) {
    return { ok: false, error: 'That permanent cannot be sacrificed to pay for its mana ability.' }
  }
  return {
    ok: true,
    seat,
    card,
    tappedOpponentLandByPiracy,
    manaOption,
    manaColors,
    tappedCreature,
    sacrificeCostCandidate,
    graveyardExileCandidates,
    xSubtypeCandidates,
    depletionCounters,
    miningCounters,
    hatchlingCounters,
    lifeCost,
    energyCost,
    opponentsToGainLife,
    payment,
  }
}
