import { getChaosMoonModesThisTurn } from '../engine/domains/zone-and-target-rules.mjs'
import { deriveCardCharacteristics, findBattlefieldCard, getBasicLandManaColor, getLandRulesDefinition, hasCreatureSubtype, hasLostAllAbilities, isCreature, getStaticAbilityActivationRestriction } from '../rules-characteristics.mjs'
import { landHasRule } from '../engine/card-definition.mjs'
import { hasEnchantedTapAbilityLock, isSenTripletsLockedPlayer } from '../engine/domains/choices-and-players.mjs'
import { payableLife } from '../engine/spell-cast-helpers.mjs'
import { printedManaCost } from '../engine/object-characteristics.mjs'

import { damageCausesNoLifeLoss } from '../engine/damage-replacements.mjs'
import { addTriggeredManaWhenTapped, additionsWhenTapped, isSnowSource } from './triggered-mana.mjs'
import { addPlayerEffect, hasPlayerEffect } from '../rules-state/player-effects.mjs'
import { hasColoredManaToWhiteReplacement } from '../engine/domains/layers-and-text.mjs'
import { canTapOpponentLandsForMana, isBasicLandCard } from '../engine/domains/mana-rules.mjs'
import { getTapPermanentManaMultiplier } from '../engine/domains/tokens-and-counters.mjs'
import { manaActivation } from '../engine/mana-spend-programs.mjs'
import { normalizeCreatureType } from './mana-restrictions.mjs'
import { applyReplacementEffects, canSacrificePermanentForRules, markEnergyPaidOrLostThisTurn, markSeatDamagedThisTurn, changeLifeTotalForRules, markSeatLostLifeThisTurn, performStateBasedActions, recordSourceDamageThisTurn, sacrificePermanentForRules } from '../rules-state.mjs'
import { cardHasRule, getCardRuleDefinition, getPlayerStatics } from '../card-rules.mjs'
import { replaceTappedLandMana } from '../engine/mana-and-layer-rules.mjs'
import { basicLandManaMultiplier } from '../engine/domains/multiface-and-rooms.mjs'
import { MANA_COLORS, MANA_COLOR_SYMBOLS, getActivatedAbilityManaRestrictions, getLandManaOptionsForGame, getLandManaAbilityOptionsForGame, getManaPayment, spendManaPayment, getCardTypes, isBasicLand, hasSubtype, controlledLands } from './mana-payment.mjs'
import { getBlockingPendingInteractionError } from '../rules-state/pending-interaction.mjs'

function getManaScalingCount(
  seats,
  seat,
  card,
  scaling,
  requestedAmount,
  turnState,
  chosenColor,
  chosenCreatureType,
) {
  if (!scaling || typeof scaling !== 'object') return 0
  if (scaling.kind === 'removedCounters') return requestedAmount ?? 0
  if (scaling.kind === 'lifeTotal') {
    return Number.isSafeInteger(seat.lifeTotal) ? Math.max(0, seat.lifeTotal) : 0
  }
  if (scaling.kind === 'permanentCardsInGraveyard') {
    const permanentTypes = /\b(?:Artifact|Battle|Creature|Enchantment|Land|Planeswalker)\b/i
    return (seat.graveyardCards ?? []).filter((graveyardCard) => {
      const frontFaceTypeLine = graveyardCard.card_faces?.[0]?.type_line
      const typeLine = typeof frontFaceTypeLine === 'string'
        ? frontFaceTypeLine
        : graveyardCard.type_line ?? ''
      return permanentTypes.test(typeLine.split('//', 1)[0])
    }).length
  }
  if (scaling.kind === 'currentCounters') {
    return Number.isSafeInteger(card.storageCounters) ? card.storageCounters : 0
  }
  if (scaling.kind === 'devotion') {
    const symbol = MANA_COLOR_SYMBOLS[chosenColor]
    if (!symbol) return 0
    const printedDevotion = (seat.battlefieldCards ?? []).reduce((count, permanent) => {
      if (permanent.isFlipped) return count
      const symbols = printedManaCost(permanent).match(/\{([^}]+)\}/g) ?? []
      return count + symbols.filter((entry) =>
        entry.slice(1, -1).split('/').some((part) => part.toUpperCase() === symbol)
        || entry.slice(1, -1).toUpperCase() === `H${symbol}`).length
    }, 0)
    return printedDevotion + (seat.battlefieldCards ?? []).filter((permanent) =>
      cardHasRule(permanent, 'increasesDevotionByOne', seats, turnState) === true).length
  }
  if (scaling.kind === 'monocoloredPermanents') {
    return (seat.battlefieldCards ?? []).filter((permanent) => {
      if (permanent.isFlipped) return false
      const colors = deriveCardCharacteristics(
        permanent,
        turnState.continuousEffects ?? [],
        seats,
        turnState,
      ).colors
      return colors.length === 1 && colors[0] === MANA_COLOR_SYMBOLS[chosenColor]
    }).length
  }
  if (scaling.kind === 'distinctMonocoloredColors') {
    return getDistinctMonocoloredColors(seats, seat, turnState).length
  }
  if (scaling.kind === 'creatureType') {
    if (!chosenCreatureType) return 0
    return (seat.battlefieldCards ?? []).filter((permanent) => {
      if (permanent.isFlipped) return false
      const characteristics = deriveCardCharacteristics(
        permanent,
        turnState.continuousEffects ?? [],
        seats,
        turnState,
      )
      return isCreature(permanent, characteristics)
        && hasCreatureSubtype(permanent, chosenCreatureType, characteristics)
    }).length
  }
  if (scaling.kind === 'subtype' || scaling.kind === 'otherSubtype') {
    const candidates = scaling.scope === 'allBattlefields'
      ? seats.flatMap((owner) => owner.battlefieldCards ?? [])
      : controlledLands(seat)
    return candidates.filter((permanent) =>
      (!scaling.basicOnly || isBasicLand(permanent))
      && (scaling.kind !== 'otherSubtype' || permanent.id !== card.id)
      && hasSubtype(permanent, scaling.subtype, seats, turnState)).length
  }
  if (scaling.kind === 'cardType') {
    return (seat.battlefieldCards ?? []).filter((permanent) =>
      !permanent.isFlipped && new RegExp(`\\b${scaling.cardType}\\b`, 'i').test(getCardTypes(permanent)[0] ?? '')).length
  }
  if (scaling.kind === 'graveyardCard') {
    return (seat.graveyardCards ?? []).filter((graveyardCard) =>
      new RegExp(`\\b${scaling.cardType}\\b`, 'i').test(getCardTypes(graveyardCard)[0] ?? '')
      && (!scaling.color || (graveyardCard.colors ?? []).some((color) =>
        color.toLocaleLowerCase('en') === scaling.color.toLocaleLowerCase('en')
        || color.toLocaleLowerCase('en') === { white: 'w', blue: 'u', black: 'b', red: 'r', green: 'g' }[scaling.color.toLocaleLowerCase('en')]))).length
  }
  return 0
}

function getDistinctMonocoloredColors(seats, seat, turnState) {
  return [...new Set((seat.battlefieldCards ?? []).flatMap((permanent) => {
    if (permanent.isFlipped) return []
    const colors = deriveCardCharacteristics(
      permanent,
      turnState.continuousEffects ?? [],
      seats,
      turnState,
    ).colors
    return colors.length === 1
      ? [Object.entries(MANA_COLOR_SYMBOLS).find(([, symbol]) => symbol === colors[0])?.[0]]
        .filter(Boolean)
      : []
  }))]
}


function getUnrestrictedManaPayment(seat, manaCost) {
  const restrictedMana = Object.fromEntries(MANA_COLORS.map((color) => [
    color,
    Object.values(seat.restrictedManaCounters ?? {}).reduce(
      (total, pool) => total + (pool?.[color] ?? 0),
      0,
    ),
  ]))
  const manaCounters = Object.fromEntries(MANA_COLORS.map((color) => [
    color,
    Math.max(0, (seat.manaCounters?.[color] ?? 0) - restrictedMana[color]),
  ]))
  const snowManaCounters = Object.fromEntries(MANA_COLORS.map((color) => [
    color,
    Math.min(manaCounters[color], seat.snowManaCounters?.[color] ?? 0),
  ]))
  return getManaPayment({ ...seat, manaCounters, snowManaCounters, restrictedManaCounters: {} }, manaCost)
}


function buildRhysticCavePendingChoice(seats, paymentState) {
  const payer = seats.find((item) => item.id === paymentState.payerSeatId && !item.isEliminated)
  const canPay = Boolean(payer && getUnrestrictedManaPayment(payer, { generic: paymentState.amount }))
  return {
    kind: 'effect-decision',
    chooserSeatId: paymentState.payerSeatId,
    procedureId: 'rhystic-cave-payment',
    sourceCardId: paymentState.sourceCardId,
    sourceCardName: paymentState.sourceCardName,
    instructionIndex: -1,
    rhysticCavePayment: paymentState,
    decision: {
      type: 'payCost',
      chooserSeatId: paymentState.payerSeatId,
      prompt: `Pay {${paymentState.amount}} from your mana pool to prevent ${paymentState.sourceCardName} from producing mana?`,
      mana: { generic: paymentState.amount },
      canPay,
      payLabel: `Pay {${paymentState.amount}}`,
      declineLabel: 'Decline',
    },
  }
}

function isAskingPlayerForManaPayment(turnState, actorSeatId) {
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

// `options.deferPostManaEffects`: when true (used by `activateManaAbility`),
// post-mana damage and life-gain effects (triggered-mana damage, lifeGainX,
// opponentLifeGain, self-damage) are returned in `postManaEffects` instead of
// running synchronously so `activateManaAbility` can execute them resumably
// through the effect engine (CR 605.3b, CR 616.1).
export function tapBasicLandForMana(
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
  options = {},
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
  if (!card || (card.isFlipped && card.isForestLandFaceDown !== true)) return { ok: false, error: 'That land is not on your battlefield.' }
  if (Number.isSafeInteger(card.activatedAbilitiesDisabledTurnNumber)
    && card.activatedAbilitiesDisabledTurnNumber === turnState.turnNumber) {
    return { ok: false, error: 'That permanent cannot activate abilities this turn.' }
  }
  // P6.5D (Sen Triplets): locked opponent can't activate abilities (including mana abilities) this turn.
  if (isSenTripletsLockedPlayer(actorSeatId, turnState)) {
    return { ok: false, error: 'Sen Triplets prevents you from activating abilities this turn.' }
  }
  // P6.5D (Serra Bestiary): enchanted creature's activated abilities with {T} in their cost can't be activated.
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
  const colorOptionIndex = typeof requestedManaColor === 'string'
    ? manaAbilityOptions.findIndex((option) =>
      option.colors.includes(requestedManaColor))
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
    && colorOptionIndex !== requestedManaOptionIndex) {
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
  if (manaOption.requiresNoSummoningSickness === true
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
  if (manaOption.anyColorAmongControlledGates === true) {
    const gateColors = new Set(controlledLands(seat)
      .filter((land) => land.id !== card.id && hasSubtype(land, 'Gate', seats, turnState))
      .flatMap((land) => getLandManaAbilityOptionsForGame(land, seats, turnState)
        .filter((option) => option.anyColorAmongControlledGates !== true
          && option.anyTypeAmongControlledGates !== true)
        .flatMap((option) => option.colors)))
    if (manaOption.colors.some((color) => !gateColors.has(color))) {
      return {
        ok: false,
        error: 'That land can produce only a mana color a Gate you control could produce.',
      }
    }
  }
  if (manaOption.anyTypeAmongControlledGates === true) {
    const gateTypes = new Set(controlledLands(seat)
      .filter((land) => land.id !== card.id && hasSubtype(land, 'Gate', seats, turnState))
      .flatMap((land) => getLandManaAbilityOptionsForGame(land, seats, turnState)
        .filter((option) => option.anyColorAmongControlledGates !== true
          && option.anyTypeAmongControlledGates !== true)
        .flatMap((option) => option.colors)))
    if (manaOption.colors.some((type) => !gateTypes.has(type))) {
      return {
        ok: false,
        error: 'That land can produce only a mana type a Gate you control could produce.',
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
    ? Array(controlledLands(seat).filter((land) =>
      (!manaOption.excludeSourceLand || land.id !== card.id)
        && hasSubtype(land, manaOption.perLandSubtype, seats, turnState)).length).fill(manaOption.colors[0])
      .length
    : undefined
  if (manaOption.manaChoice === 'colorBundle'
    && requestedManaColors.length !== scalingCount) {
    return {
      ok: false,
      error: `Choose exactly ${scalingCount} mana colors for that ability.`,
    }
  }
  // B29: a land mana replacement changes what the land produces (engine/b29-mana-layers-keywords.mjs).
  const manaColors = replaceTappedLandMana(card, seats, turnState, manaOption.scaling
    ? manaOption.scaling.kind === 'creatureType'
      ? manaOption.manaChoice === 'creatureType'
        ? requestedManaColors
        : Array(scalingCount).fill(requestedManaColor)
      : manaOption.manaChoice === 'colorBundle'
        ? requestedManaColors
      : manaOption.manaChoice === 'color'
        ? Array(scalingCount).fill(requestedManaColor)
      : ['devotion', 'monocoloredPermanents'].includes(manaOption.scaling.kind)
        ? Array(scalingCount).fill(requestedManaColor)
        : manaOption.scaling.kind === 'distinctMonocoloredColors'
          ? getDistinctMonocoloredColors(seats, seat, turnState)
        : Array(scalingCount).fill(manaOption.colors[0])
    : manaOption.perLandSubtype
      ? Array(scalingCount).fill(manaOption.colors[0])
      : manaOption.amountX
        ? manaOption.manaChoice === 'colorBundle'
          ? requestedManaColors
          : Array(requestedManaAmount).fill(manaOption.colors[0])
        : manaOption.manaChoice === 'controlledPermanentColor'
          || manaOption.manaChoice === 'color'
          ? Array(manaOption.amount ?? 1).fill(requestedManaColor)
            : manaOption.colors, requestedManaColor, manaOption)
  const basicMultiplier = basicLandManaMultiplier(seats, turnState, card, seat, getCardRuleDefinition)
  if (basicMultiplier > 1 && Array.isArray(manaColors) && manaColors.length > 0) {
    const baseColors = [...manaColors]
    for (let copy = 1; copy < basicMultiplier; copy += 1) manaColors.push(...baseColors)
  }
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
    if (manaOption.requiresEntryTurn === true
      && card.enteredTurnNumber !== turnState.turnNumber) {
      return {
        ok: false,
        error: 'That mana ability requires this land to have entered this turn.',
      }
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
  const depletionCounters = Number.isSafeInteger(card.depletionCounters)
    ? card.depletionCounters
    : 0
  if (manaOption.removeDepletionCounter === true && depletionCounters < 1) {
    return { ok: false, error: 'That land needs a depletion counter to pay for its mana ability.' }
  }
  const miningCounters = Number.isSafeInteger(card.miningCounters)
    ? card.miningCounters
    : 0
  if (manaOption.removeMiningCounter === true && miningCounters < 1) {
    return { ok: false, error: 'That land needs a mining counter to pay for its mana ability.' }
  }
  if (manaOption.addDepletionCounter === true
    && (depletionCounters < 0 || depletionCounters >= 999)) {
    return { ok: false, error: 'That land cannot receive another depletion counter.' }
  }
  const hatchlingCounters = Number.isSafeInteger(card.hatchlingCounters)
    ? card.hatchlingCounters
    : 0
  if (manaOption.addHatchlingCounter === true
    && (hatchlingCounters < 0 || hatchlingCounters >= 999)) {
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
  const manaRestrictions = getActivatedAbilityManaRestrictions(card, deriveCardCharacteristics(
      card,
      turnState.continuousEffects ?? [],
      seats,
      turnState,
    ), seat)
  const payment = (manaOption.manaCostAlternatives ?? [manaOption.manaCost ?? {}])
    .map((cost) => getManaPayment(seat, cost, manaRestrictions, false, false, seats))
    .find(Boolean)
  if (!payment) {
    return { ok: false, error: 'You do not have enough mana to pay for that land ability.' }
  }

  seat.manaCounters ??= Object.fromEntries(MANA_COLORS.map((color) => [color, 0]))
  seat.snowManaCounters ??= Object.fromEntries(MANA_COLORS.map((color) => [color, 0]))
  const manaAdditions = Object.fromEntries(MANA_COLORS.map((color) => [color, 0]))
  for (const color of manaColors) manaAdditions[color] += 1
  const fromSnowSource = isSnowSource(seats, turnState, card)
  const tapAdditions = additionsWhenTapped(seats, turnState, card)
  for (const color of MANA_COLORS) {
    const addition = manaAdditions[color]
    const currentMana = seat.manaCounters[color] ?? 0
    const currentSnowMana = seat.snowManaCounters[color] ?? 0
    if (!Number.isSafeInteger(currentMana) || currentMana < 0
      || !Number.isSafeInteger(currentMana + addition)) {
      return { ok: false, error: 'That mana pool cannot accept another mana.' }
    }
    if (!Number.isSafeInteger(currentSnowMana) || currentSnowMana < 0 || currentSnowMana > currentMana
      || (addition > 0 && fromSnowSource && !Number.isSafeInteger(currentSnowMana + addition))) {
      return { ok: false, error: 'That snow mana pool cannot accept another mana.' }
    }
  }
  spendManaPayment(seat, payment)
  if (energyCost > 0) {
    seat.energyCounters -= energyCost
    markEnergyPaidOrLostThisTurn(turnState, seat.id, energyCost)
  }
  if (manaOption.removeChargeCounter === true) card.chargeCounters -= 1
  if (manaOption.addDepletionCounter === true) {
    card.depletionCounters = depletionCounters + 1
  }
  if (manaOption.skipNextUntap === true) card.doesNotUntapNextTurn = true
  if (landHasRule(getLandRulesDefinition(card), 'returnDuringNextUntap')) {
    card.returnAtNextUntap = true
  }
  const events = []
  if (manaOption.removeDepletionCounter === true) {
    card.depletionCounters = depletionCounters - 1
    if (card.depletionCounters === 0) delete card.depletionCounters
    events.push({
      type: 'counter-removed',
      cardId: card.id,
      seatId: actorSeatId,
      counterType: 'depletion',
      amount: 1,
    })
  }
  if (manaOption.removeMiningCounter === true) {
    card.miningCounters = miningCounters - 1
    if (card.miningCounters === 0) delete card.miningCounters
    events.push({
      type: 'counter-removed',
      cardId: card.id,
      seatId: actorSeatId,
      counterType: 'Mining',
      amount: 1,
    })
  }
  let sacrificedCost
  if (graveyardExileCandidates?.length) {
    seat.exileCards ??= []
    seat.exileCount ??= 0
    const exiledIds = new Set(graveyardExileCandidates.map((item) => item.id))
    const exiledCards = seat.graveyardCards.filter((item) => exiledIds.has(item.id))
    seat.graveyardCards = seat.graveyardCards.filter((item) => !exiledIds.has(item.id))
    seat.graveyardCount = Math.max(0, (seat.graveyardCount ?? 0) - exiledCards.length)
    seat.exileCards.push(...exiledCards)
    seat.exileCount += exiledCards.length
  }
  if (sacrificeCostCandidate) {
    sacrificedCost = sacrificePermanentForRules(seats, turnState, sacrificeCostCandidate.id)
    if (!sacrificedCost) {
      return { ok: false, error: 'The selected permanent could not be sacrificed for that mana ability.' }
    }
    events.push(sacrificedCost.event)
  }
  if (tappedCreature) {
    tappedCreature.rotation = 90
    events.push({
      type: 'permanent-became-tapped',
      cardId: tappedCreature.id,
      seatId: actorSeatId,
      ownerSeatId: Number.isSafeInteger(tappedCreature.ownerSeatId)
        ? tappedCreature.ownerSeatId
        : actorSeatId,
      name: tappedCreature.name,
      typeLine: tappedCreature.type_line,
      keywords: tappedCreature.keywords ?? [],
    })
  }
  if (manaOption.addDepletionCounter === true) {
    events.push({
      type: 'counter-added',
      cardId: card.id,
      seatId: actorSeatId,
      counterType: 'depletion',
      amount: 1,
    })
  }
  if (manaOption.addTimeCounter === true) {
    card.timeCounters = (Number.isSafeInteger(card.timeCounters) && card.timeCounters >= 0
      ? card.timeCounters
      : 0) + 1
    events.push({
      type: 'counter-added',
      cardId: card.id,
      seatId: actorSeatId,
      counterType: 'Time',
      amount: 1,
    })
  }
  if (manaOption.addHatchlingCounter === true) {
    card.hatchlingCounters = hatchlingCounters + 1
    events.push({
      type: 'counter-added',
      cardId: card.id,
      seatId: actorSeatId,
      counterType: 'hatchling',
      amount: 1,
    })
  }
  if (lifeCost > 0) {
    seat.lifeTotal -= lifeCost
    markSeatLostLifeThisTurn(turnState, actorSeatId, seats, lifeCost)
    events.push({ type: 'life-changed', seatId: actorSeatId, delta: -lifeCost })
  }
  if (manaOption.sacrificeSource === true && !canSacrificePermanentForRules(seats, card.id, turnState)) {
    return { ok: false, error: 'That permanent cannot be sacrificed to pay for its mana ability.' }
  }
  if (manaOption.tapCost !== false) {
    card.rotation = 90
    if (manaOption.exertSource === true) card.doesNotUntapNextTurn = true
    if (landHasRule(getLandRulesDefinition(card), 'rainbowValeEndStepTransfer')) {
      card.rainbowValeControlTransferAtEndStep = true
      card.rainbowValeControlTransferControllerSeatId = actorSeatId
    }
    events.push({
      type: 'permanent-became-tapped',
      cardId: card.id,
      seatId: actorSeatId,
      ownerSeatId: Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : actorSeatId,
      name: card.name,
      typeLine: card.type_line,
      keywords: card.keywords ?? [],
    })
  }
  let sacrifice
  if (manaOption.sacrificeSource === true) {
    sacrifice = sacrificePermanentForRules(seats, turnState, card.id)
    if (!sacrifice) return { ok: false, error: 'That land could not be sacrificed to pay for its mana ability.' }
    events.push(sacrifice.event)
  }
  const xSacrificed = []
  for (const permanent of xSubtypeCandidates.slice(0, requestedManaAmount ?? 0)) {
    const result = sacrificePermanentForRules(seats, turnState, permanent.id)
    if (!result) return { ok: false, error: 'A chosen creature could not be sacrificed to pay X.' }
    xSacrificed.push(result)
    events.push(result.event)
  }
  if (manaOption.removeStorageCountersX === true) {
    card.storageCounters -= requestedManaAmount
    if (card.storageCounters === 0) delete card.storageCounters
  }
  if (manaOption.rhysticPayment !== undefined) {
    const activeIndex = seats.findIndex((item) => item.id === turnState.activeSeatId)
    const startIndex = activeIndex >= 0 ? activeIndex : seats.findIndex((item) => item.id === actorSeatId)
    const payerOrder = [
      ...seats.slice(startIndex),
      ...seats.slice(0, startIndex),
    ].filter((item) => !item.isEliminated)
    if (payerOrder.length > 0) {
      const [payer, ...remainingPayers] = payerOrder
      turnState.pendingKeywordChoice = buildRhysticCavePendingChoice(seats, {
        sourceCardId: card.id,
        sourceCardName: card.name,
        activatingSeatId: actorSeatId,
        payerSeatId: payer.id,
        color: manaColors[0],
        amount: manaOption.rhysticPayment,
        remainingPayerSeatIds: remainingPayers.map((item) => item.id),
      })
      turnState.prioritySeatId = payer.id
      turnState.passedPrioritySeatIds = []
      return {
        ok: true,
        cardName: card.name,
        pendingPayment: true,
        pendingKeywordChoice: true,
        ...(events.length > 0 ? { events } : {}),
      }
    }
  }
  const falseDawnWhite = hasColoredManaToWhiteReplacement(seats, turnState, actorSeatId, hasPlayerEffect)
  const chaosMoonEvenColorless = manaOption.tapCost !== false
    && getChaosMoonModesThisTurn(turnState).includes('even')
    && /\bMountain\b/i.test(String(deriveCardCharacteristics(card, turnState.continuousEffects ?? [], seats, turnState).typeLine ?? card.type_line ?? ''))
  const tapManaMultiplier = manaOption.tapCost !== false
    ? getTapPermanentManaMultiplier(seats, turnState, actorSeatId, cardHasRule, hasLostAllAbilities)
    : 1
  const effectiveSpellRestriction = manaOption.spellRestriction ?? (tappedOpponentLandByPiracy ? 'spell' : undefined)
  for (const color of MANA_COLORS) {
    const addition = Math.min(999, (manaAdditions[color] ?? 0) * tapManaMultiplier)
    const targetColor = chaosMoonEvenColorless ? 'colorless'
      : (falseDawnWhite && color !== 'colorless' ? 'white' : color)
    if (effectiveSpellRestriction) {
      seat.restrictedManaCounters ??= {}
      seat.restrictedManaCounters[effectiveSpellRestriction] ??=
        Object.fromEntries(MANA_COLORS.map((manaColor) => [manaColor, 0]))
      seat.restrictedManaCounters[effectiveSpellRestriction][targetColor] =
        (seat.restrictedManaCounters[effectiveSpellRestriction][targetColor] ?? 0) + addition
    } else {
      seat.manaCounters[targetColor] = (seat.manaCounters[targetColor] ?? 0) + addition
    }
    if (fromSnowSource && !effectiveSpellRestriction) {
      seat.snowManaCounters[targetColor] = (seat.snowManaCounters[targetColor] ?? 0) + addition
    }
  }
  if (manaOption.nextBirdGetsCounter === true) {
    addPlayerEffect(turnState, { kind: 'nextSubtypeCreatureEntersWithCounter', seatId: actorSeatId,
      expires: 'endOfTurnOrUse', subtype: 'Bird' })
  }

  if (manaOption.sacrificeWhenNoDepletionCounters === true
    && !Number.isSafeInteger(card.depletionCounters)) {
    sacrifice = sacrificePermanentForRules(seats, turnState, card.id)
    if (!sacrifice) {
      return { ok: false, error: 'That land could not be sacrificed after its last depletion counter was removed.' }
    }
    events.push(sacrifice.event)
  }
  if (manaOption.sacrificeWhenNoMiningCounters === true
    && !Number.isSafeInteger(card.miningCounters)) {
    sacrifice = sacrificePermanentForRules(seats, turnState, card.id)
    if (!sacrifice) {
      return { ok: false, error: 'That land could not be sacrificed after its last mining counter was removed.' }
    }
    events.push(sacrifice.event)
  }
  const deferPostManaEffects = options.deferPostManaEffects === true
  const postManaEffects = []
  if (manaColors.length > 0) {
    events.push({
      type: 'mana-produced',
      cardId: card.id,
      sourceCardId: card.id,
      seatId: actorSeatId,
      manaColors: [...manaColors],
      typeLine: card.type_line ?? '',
      isBasicLand: /\bBasic\b/i.test((card.type_line ?? '').split('—', 1)[0]),
      isLandAbility: true,
      isPermanentTappedForMana: manaOption.tapCost !== false,
    })
    // A4E: mana abilities are activated abilities too (Avalanche of Sector 7).
    events.push({
      type: 'activated-ability-activated',
      cardId: card.id,
      sourceCardId: card.id,
      seatId: actorSeatId,
      sourceControllerSeatId: seat.id,
      isManaAbility: true,
      isLoyaltyAbility: false,
      hasTapCost: manaOption.tapCost !== false,
    })
    // SN7: triggered mana abilities watching the tapped land (605.1b).
    if (manaOption.tapCost !== false) {
      const deferredDamages = deferPostManaEffects ? [] : undefined
      events.push(...addTriggeredManaWhenTapped(
        seats, turnState, card, seat, manaColors, tapAdditions,
        deferredDamages ? { deferredDamages } : {},
      ))
      if (deferredDamages?.length) {
        for (const d of deferredDamages) {
          postManaEffects.push({
            kind: 'dealDamage',
            sourceCardId: d.sourceCardId,
            sourceControllerSeatId: d.sourceControllerSeatId,
            cardSnapshot: d.cardSnapshot,
            targetSeatId: d.targetSeatId,
            amount: d.amount,
          })
        }
      }
    }
  }
  const isTreasureSource = /\bTreasure\b/i.test((card.type_line ?? '').split(/\s+[—-]\s+/, 2)[1] ?? '')
  // B4: mana from a Cave (Bat Colony), as mana from a Treasure is.
  const isCaveSource = /\bCave\b/i.test(deriveCardCharacteristics(card, turnState.continuousEffects ?? [], seats, turnState)
    .typeLine.split(/\s+[—-]\s+/, 2)[1] ?? '')
  // B29: mana from a Desert (Cataclysmic Prospecting), recorded as mana from a Cave is.
  const isDesertSource = /\bDesert\b/i.test(deriveCardCharacteristics(card, turnState.continuousEffects ?? [], seats, turnState)
    .typeLine.split(/\s+[—-]\s+/, 2)[1] ?? '')
  // P6.3F: mana from a Basic Land (Imperiosaur: "Spend only mana produced by basic lands to cast this spell").
  const isBasicLandSource = isBasicLandCard(card, deriveCardCharacteristics(card, turnState.continuousEffects ?? [], seats, turnState).typeLine)
  if (manaOption.spendEffect || isTreasureSource || isCaveSource || isDesertSource || isBasicLandSource) {
    seat.landManaProvenance ??= []
    const activation = manaOption.spendEffect ? manaActivation(seat, {}) : undefined
    for (const color of manaColors) {
      seat.landManaProvenance.push({
        color,
        sourceCardId: card.id,
        sourceCardName: card.name,
        sourceSeatId: actorSeatId,
        ...(isTreasureSource ? { fromTreasure: true } : {}),
        ...(isCaveSource ? { fromCave: true } : {}),
        ...(isDesertSource ? { fromDesert: true } : {}),
        ...(isBasicLandSource ? { fromBasicLand: true } : {}),
        ...(effectiveSpellRestriction
          ? { spellRestriction: effectiveSpellRestriction }
          : {}),
        ...(manaOption.spendEffect ? { effect: { ...manaOption.spendEffect }, activation } : {}),
      })
    }
  }

  const damageAmount = manaOption.damage ?? 0
  let damageDealtToActor = 0
  const damageConditionMet = !manaOption.damageIfNoSubtype
    || !(seat.battlefieldCards ?? []).some((permanent) =>
      hasSubtype(permanent, manaOption.damageIfNoSubtype, seats, turnState))
  if (deferPostManaEffects) {
    if (manaOption.lifeGainX === true && requestedManaAmount > 0) {
      postManaEffects.push({ kind: 'gainLife', seatId: actorSeatId, amount: requestedManaAmount })
    }
    for (const opponent of opponentsToGainLife) {
      postManaEffects.push({ kind: 'gainLife', seatId: opponent.id, amount: manaOption.opponentLifeGain })
    }
    if (damageAmount > 0 && damageConditionMet) {
      postManaEffects.push({
        kind: 'dealDamage',
        sourceCardId: card.id,
        sourceControllerSeatId: actorSeatId,
        cardSnapshot: structuredClone(card),
        targetSeatId: actorSeatId,
        amount: damageAmount,
      })
    }
    if (postManaEffects.length > 0) {
      return {
        ok: true,
        cardName: card.name,
        sourceCardId: card.id,
        ...(manaColors.length === 1 ? { manaColor: manaColors[0] } : { manaColors }),
        ...(lifeCost > 0 ? { lifePaid: lifeCost } : {}),
        ...(sacrifice ? {
          sacrificed: card.name,
          event: sacrifice.event,
        } : {}),
        ...(xSacrificed.length > 0 ? {
          sacrificedCards: xSacrificed.map((result) => result.event.cardName),
        } : {}),
        ...(tappedCreature ? { tappedCreatureName: tappedCreature.name } : {}),
        ...(graveyardExileCandidates?.length
          ? { exiledGraveyardCards: graveyardExileCandidates.map((item) => item.name) }
          : {}),
        ...(sacrificedCost ? { sacrificedCards: [sacrificeCostCandidate.name] } : {}),
        ...(events.length > 0 ? { events } : {}),
        hasLifeCost: lifeCost > 0,
        postManaEffects,
      }
    }
  } else {
    if (manaOption.lifeGainX === true && requestedManaAmount > 0) {
      changeLifeTotalForRules(seats, turnState, actorSeatId, requestedManaAmount, events)
    }
    // RV46R: a life gain like any other, with its prohibitions and replacements (119.7, 614.1a).
    for (const opponent of opponentsToGainLife) changeLifeTotalForRules(seats, turnState, opponent.id, manaOption.opponentLifeGain, events)
    if (damageAmount > 0 && damageConditionMet) {
      const replaced = applyReplacementEffects(seats, turnState, {
        type: 'damage',
        sourceCardId: card.id,
        targetSeatId: actorSeatId,
        amount: damageAmount,
      })
      const actualDamage = replaced.event.amount ?? 0
      const damagedSeat = seats.find((item) => item.id === replaced.event.targetSeatId && !item.isEliminated)
      if (actualDamage > 0 && damagedSeat) {
        // O23G / A6H / A6I: damage that would reduce the life total to less than floor reduces it to floor instead.
        const lifeFloor = getPlayerStatics(seats, turnState, damagedSeat.id).damageLifeFloor
        // A16: "damage doesn't cause you to lose life" (Archon of Coronation).
        const lifeLost = damageCausesNoLifeLoss(seats, turnState, damagedSeat.id) ? 0
          : Number.isSafeInteger(lifeFloor) && damagedSeat.lifeTotal - actualDamage < lifeFloor
            ? Math.max(0, damagedSeat.lifeTotal - lifeFloor) : actualDamage
        damagedSeat.lifeTotal -= lifeLost
        if (lifeLost > 0) markSeatLostLifeThisTurn(turnState, damagedSeat.id, seats, lifeLost)
        markSeatDamagedThisTurn(turnState, damagedSeat.id, actualDamage)
        recordSourceDamageThisTurn(turnState, replaced.event.sourceCardId, damagedSeat.id, actualDamage)
        if (actualDamage > 0 && turnState && Object.isExtensible(turnState)) {
          const prev = turnState.noncombatDamagedSeatsThisTurn
            && turnState.noncombatDamagedSeatsThisTurn.turnNumber === turnState.turnNumber
            ? (turnState.noncombatDamagedSeatsThisTurn.seatIds ?? []) : []
          turnState.noncombatDamagedSeatsThisTurn = { turnNumber: turnState.turnNumber,
            seatIds: prev.includes(damagedSeat.id) ? prev : [...prev, damagedSeat.id] }
        }
        if (damagedSeat.id === actorSeatId) damageDealtToActor = actualDamage
        events.push(
          { type: 'life-changed', seatId: damagedSeat.id, delta: -lifeLost },
          { ...replaced.event, type: 'damage-dealt', amount: actualDamage },
        )
      }
    }
  }
  const stateBasedActions = lifeCost > 0 || damageAmount > 0
    ? performStateBasedActions(seats, turnState)
    : undefined
  if (stateBasedActions) events.push(...stateBasedActions.events)
  if (!turnState.pendingKeywordChoice) turnState.passedPrioritySeatIds = []
  return {
    ok: true,
    cardName: card.name,
    ...(manaColors.length === 1 ? { manaColor: manaColors[0] } : { manaColors }),
    ...(lifeCost > 0 ? { lifePaid: lifeCost } : {}),
    ...(damageDealtToActor > 0 ? { damageAmount: damageDealtToActor } : {}),
    ...(sacrifice ? {
      sacrificed: card.name,
      event: sacrifice.event,
    } : {}),
    ...(xSacrificed.length > 0 ? {
      sacrificedCards: xSacrificed.map((result) => result.event.cardName),
    } : {}),
    ...(manaOption.lifeGainX === true && requestedManaAmount > 0
      ? { lifeGained: requestedManaAmount }
      : {}),
    ...(tappedCreature ? { tappedCreatureName: tappedCreature.name } : {}),
    ...(graveyardExileCandidates?.length
      ? { exiledGraveyardCards: graveyardExileCandidates.map((item) => item.name) }
      : {}),
    ...(sacrificedCost ? { sacrificedCards: [sacrificeCostCandidate.name] } : {}),
    ...(events.length > 0 ? { events } : {}),
    ...(stateBasedActions ? { stateBasedActions } : {}),
  }
}

export function resolveRhysticCavePayment(seats, turnState, actorSeatId, pay) {
  const pending = turnState.pendingKeywordChoice?.rhysticCavePayment
  if (!pending) return { ok: false, error: 'There is no Rhystic Cave payment choice to resolve.' }
  if (pending.payerSeatId !== actorSeatId) {
    return { ok: false, error: 'Only the current Rhystic Cave payer can resolve this choice.' }
  }
  if (typeof pay !== 'boolean') {
    return { ok: false, error: 'Choose whether to pay {1} for Rhystic Cave.' }
  }
  const payer = seats.find((item) => item.id === actorSeatId && !item.isEliminated)
  if (!payer) return { ok: false, error: 'The Rhystic Cave payer is no longer in the game.' }
  const clearPending = () => {
    if (turnState.pendingKeywordChoice?.rhysticCavePayment) turnState.pendingKeywordChoice = null
  }
  if (pay) {
    const payment = getUnrestrictedManaPayment(payer, { generic: pending.amount })
    if (!payment) return { ok: false, error: 'You do not have enough mana to pay {1}.' }
    payer.manaCounters ??= Object.fromEntries(MANA_COLORS.map((color) => [color, 0]))
    spendManaPayment(payer, payment)
    clearPending()
    turnState.prioritySeatId = pending.activatingSeatId
    turnState.passedPrioritySeatIds = []
    return {
      ok: true,
      paid: true,
      manaProduced: false,
      rhysticCaveResolved: true,
      sourceCardName: pending.sourceCardName,
      turnState,
    }
  }
  const remainingPayers = pending.remainingPayerSeatIds
    .filter((seatId) => seats.some((item) => item.id === seatId && !item.isEliminated))
  if (remainingPayers.length > 0) {
    const nextPending = {
      ...pending,
      payerSeatId: remainingPayers[0],
      remainingPayerSeatIds: remainingPayers.slice(1),
    }
    turnState.pendingKeywordChoice = buildRhysticCavePendingChoice(seats, nextPending)
    turnState.prioritySeatId = nextPending.payerSeatId
    turnState.passedPrioritySeatIds = []
    return { ok: true, paid: false, pendingPayment: true, waitingForChoice: true, turnState }
  }
  const producer = seats.find((item) => item.id === pending.activatingSeatId && !item.isEliminated)
  if (!producer) {
    clearPending()
    return { ok: false, error: 'The Rhystic Cave controller is no longer in the game.' }
  }
  producer.manaCounters ??= Object.fromEntries(MANA_COLORS.map((color) => [color, 0]))
  if (!Number.isSafeInteger(producer.manaCounters[pending.color])
    || producer.manaCounters[pending.color] >= Number.MAX_SAFE_INTEGER) {
    return { ok: false, error: 'That mana pool cannot accept another mana.' }
  }
  producer.manaCounters[pending.color] += 1
  clearPending()
  turnState.prioritySeatId = pending.activatingSeatId
  turnState.passedPrioritySeatIds = []
  return {
    ok: true,
    paid: false,
    manaProduced: true,
    rhysticCaveResolved: true,
    cardName: pending.sourceCardName,
    sourceCardName: pending.sourceCardName,
    manaColor: pending.color,
    turnState,
  }
}

