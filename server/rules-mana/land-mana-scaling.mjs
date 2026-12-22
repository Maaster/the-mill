import { deriveCardCharacteristics, hasCreatureSubtype, isCreature } from '../rules-characteristics.mjs'
import { cardHasRule, getCardRuleDefinition } from '../card-rules.mjs'
import { printedManaCost } from '../engine/object-characteristics.mjs'
import { replaceTappedLandMana } from '../engine/mana-and-layer-rules.mjs'
import { basicLandManaMultiplier } from '../engine/domains/multiface-and-rooms.mjs'
import { MANA_COLOR_SYMBOLS, controlledLands, getCardTypes, hasSubtype, isBasicLand } from './mana-payment.mjs'

export function getDistinctMonocoloredColors(seats, seat, turnState) {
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

export function getManaScalingCount(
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

export function computeProducedLandManaColors(
  seats,
  turnState,
  seat,
  card,
  manaOption,
  scalingCount,
  requestedManaColor,
  requestedManaColors,
  requestedManaAmount,
) {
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
  return manaColors
}
