import { cardHasRule } from './surfaces.mjs'
import { isPermanentActiveFaceUp } from '../faces/face-down-identity.mjs'
import { hasLostAllAbilities } from '../rules-characteristics.mjs'
import { scalingBonusContinuousEffects } from '../rules-characteristics/shared.mjs'
import { getCounterAmount } from '../rules-state/rules-counters.mjs'

export function hasTappedAbilitySuppressor(card, seats) {
  return (card?.abilitiesSuppressedWhileSourceTappedCardIds ?? []).some((sourceCardId) =>
    seats.some((seat) => (seat.battlefieldCards ?? []).some((source) =>
      source.id === sourceCardId && source.rotation === 90)))
}

export function collectBattlefieldContinuousEffects(
  seats,
  getCardRuleDefinition,
  isAbilitySuppressed = hasTappedAbilitySuppressor,
  turnState = null,
) {
  const planeEffects = []
  if (turnState?.planechaseEnabled === true && Array.isArray(turnState.activePlanes) && turnState.activePlanes.length > 0) {
    const planarControllerSeatId = Number.isSafeInteger(turnState.planarControllerSeatId)
      ? turnState.planarControllerSeatId
      : (turnState.activeSeatId ?? seats[0]?.id ?? null)
    if (planarControllerSeatId !== null) {
      for (const plane of turnState.activePlanes) {
        if (!plane || typeof plane.id !== 'string') continue
        const definition = getCardRuleDefinition(plane)
        const effects = Array.isArray(definition?.continuousEffects)
          ? definition.continuousEffects.map((effect) => structuredClone(effect))
          : []
        for (let index = 0; index < effects.length; index += 1) {
          const effect = effects[index]
          planeEffects.push({
            ...effect,
            id: `plane:${plane.id}:${effect.id ?? index}`,
            sourceCardId: plane.id,
            controllerSeatId: planarControllerSeatId,
            duration: 'whilePlaneActive',
            timestamp: effect.timestamp ?? 0,
            isCardRuleEffect: true,
            isPlaneEffect: true,
          })
        }
      }
    }
  }
  return seats.flatMap((seat) => (seat.battlefieldCards ?? []).flatMap((card) => {
    if (!isPermanentActiveFaceUp(card) || isAbilitySuppressed(card, seats)) return []
    const definition = getCardRuleDefinition(card)
    const effects = [
      ...(Array.isArray(definition?.continuousEffects) ? definition.continuousEffects.map((effect) => structuredClone(effect)) : []),
      ...scalingBonusContinuousEffects(card, definition),
      ...(cardHasRule(card, 'addsChosenCreatureTypeToCreatureCardsInGraveyard')
        && typeof card.chosenCreatureType === 'string'
        ? [{
          targetSelector: 'creatureCardsInYourGraveyard',
          layer: 'type',
          operation: { type: 'addSubtype', subtype: card.chosenCreatureType },
        }]
        : []),
      ...(Array.isArray(definition?.grantedKeywordsToControlledCreatures)
        ? definition.grantedKeywordsToControlledCreatures.map((keyword) => ({
          targetSelector: 'creaturesYouControl',
          layer: 'ability',
          operation: { type: 'addKeyword', keyword },
        }))
        : []),
    ]
    if (effects.length === 0) return []
    // RV44 (613.6): "all creatures lose all abilities and have base power and toughness 1/1" is one ability: its later pieces still
    // apply once the first began to, though the source loses the ability itself (Humility with Opalescence). Definitions stored
    // without an `ability` key: the pieces that affect the same objects as the one that removes the abilities share one.
    const affectedKey = (effect) => JSON.stringify([effect.targetSelector ?? null, effect.affected ?? null, effect.when ?? null])
    const removal = effects.find((effect) => effect.ability === undefined && effect.operation?.type === 'removeAllAbilities')
    const sharedAbility = (effect) => (removal && effect.ability === undefined && affectedKey(effect) === affectedKey(removal)
      ? { ability: 'losesAllAbilities' } : {})
    return effects.filter((effect) => effect.duration !== 'whileSourceInGraveyard'
      && (effect.requiredSourceCounterAtLeast === undefined
        || getCounterAmount(card, effect.requiredSourceCounterType)
          >= effect.requiredSourceCounterAtLeast)).map((effect, index) => ({
      ...effect,
      ...sharedAbility(effect),
      id: `card:${card.id}:${effect.id ?? index}`,
      sourceCardId: card.id,
      controllerSeatId: seat.id,
      duration: effect.duration ?? 'whileSourceOnBattlefield',
      // CR 613.7d: a static ability's continuous effect gets the timestamp of the
      // object entering the battlefield, preserving ordering against other statics and spells.
      timestamp: Number.isSafeInteger(card.battlefieldTimestamp)
        ? card.battlefieldTimestamp
        : (effect.timestamp ?? 0),
      isCardRuleEffect: true,
    }))
  })).concat(seats.flatMap((seat) => (seat.graveyardCards ?? []).flatMap((card) => {
    const definition = getCardRuleDefinition(card)
    const effects = (Array.isArray(definition?.continuousEffects) ? definition.continuousEffects : [])
      .filter((effect) => effect.duration === 'whileSourceInGraveyard')
      .map((effect) => structuredClone(effect))
    if (effects.length === 0) return []
    return effects.map((effect, index) => ({
      ...effect,
      id: `card:gy:${card.id}:${effect.id ?? index}`,
      sourceCardId: card.id,
      controllerSeatId: seat.id,
      duration: 'whileSourceInGraveyard',
      timestamp: effect.timestamp ?? 0,
      isCardRuleEffect: true,
    }))
  }))).concat(planeEffects)
}

export function collectBattlefieldReplacementEffects(
  seats,
  getCardRuleDefinition,
  isAbilitySuppressed = hasTappedAbilitySuppressor,
  turnState = null,
) {
  const planeReplacements = []
  if (turnState?.planechaseEnabled === true && Array.isArray(turnState.activePlanes) && turnState.activePlanes.length > 0) {
    const planarControllerSeatId = Number.isSafeInteger(turnState.planarControllerSeatId)
      ? turnState.planarControllerSeatId
      : (turnState.activeSeatId ?? seats[0]?.id ?? null)
    if (planarControllerSeatId !== null) {
      for (const plane of turnState.activePlanes) {
        if (!plane || typeof plane.id !== 'string') continue
        const effects = getCardRuleDefinition(plane)?.replacementEffects
        if (!Array.isArray(effects)) continue
        for (let index = 0; index < effects.length; index += 1) {
          const effect = effects[index]
          planeReplacements.push({
            ...structuredClone(effect),
            id: `plane:${plane.id}:${effect.id ?? index}`,
            sourceCardId: plane.id,
            controllerSeatId: planarControllerSeatId,
            targetSeatId: effect.targetSelector === 'sourceController' ? planarControllerSeatId : effect.targetSeatId,
            duration: 'whilePlaneActive',
            isCardRuleEffect: true,
            isPlaneEffect: true,
          })
        }
      }
    }
  }
  return seats.flatMap((seat) => (seat.battlefieldCards ?? []).flatMap((card) => {
    if (!isPermanentActiveFaceUp(card) || isAbilitySuppressed(card, seats)) return []
    const effects = getCardRuleDefinition(card)?.replacementEffects
    if (!Array.isArray(effects)) return []
    return effects.map((effect, index) => ({
      ...structuredClone(effect),
      id: `card:${card.id}:${effect.id ?? index}`,
      sourceCardId: card.id,
      controllerSeatId: seat.id,
      targetSeatId: effect.targetSelector === 'sourceController' ? seat.id : effect.targetSeatId,
      duration: effect.duration ?? 'whileSourceOnBattlefield',
      isCardRuleEffect: true,
    }))
  })).concat(planeReplacements)
}

export function isBattlefieldEntryProhibitedFromZone(seats, card, zone, getCardRuleDefinition, turnState) {
  if (!card || (zone !== 'graveyard' && zone !== 'library')) return false
  const typeLine = (card.type_line ?? card.typeLine ?? '').split('//', 1)[0]
  const types = typeLine.split(/\s+[—-]\s+/, 1)[0]
  const isCreature = /\bCreature\b/i.test(types)
  const isLand = /\bLand\b/i.test(types)
  const isPermanent = /\b(?:Artifact|Battle|Creature|Enchantment|Land|Planeswalker)\b/i.test(types)
  return seats.some((seat) => (seat.battlefieldCards ?? []).some((permanent) => {
    if (!isPermanentActiveFaceUp(permanent)) return false
    if (turnState && hasLostAllAbilities(permanent, seats, turnState)) return false
    const def = typeof getCardRuleDefinition === 'function' ? getCardRuleDefinition(permanent) : null
    if (zone === 'graveyard' && (def?.cantEnterFromGraveyard === 'creatures' && isCreature
      || def?.cantEnterFromGraveyard === 'permanents' && isPermanent)) return true
    return cardHasRule(permanent, 'preventsCreatureCardsEnteringFromGraveyardsAndLibraries', seats, turnState) && isCreature
      || cardHasRule(permanent, 'preventsNonlandPermanentsEnteringFromGraveyardsAndLibraries', seats, turnState)
        && isPermanent && !isLand
  }))
}

export function getMillReplacementBonus(seats, millingSeatId, getReplacementEffects) {
  return getReplacementEffects(seats).reduce((bonus, effect) =>
    effect.eventType === 'mill'
      && effect.filterEventController === 'opponent'
      && effect.controllerSeatId !== millingSeatId
      ? bonus + (Number.isSafeInteger(effect.addAmount) ? effect.addAmount : 0)
      : bonus, 0)
}

export function doesBattlefieldProhibitLifePaymentForCosts(seats, getCardRuleDefinition) {
  return seats.some((seat) => (seat.battlefieldCards ?? []).some((card) => {
    if (!isPermanentActiveFaceUp(card)) return false
    const def = getCardRuleDefinition(card)
    return def?.prohibitsLifeOrNonlandSacrificeCost === true
      || cardHasRule(card, 'prohibitsLifeOrNonlandSacrificeCost')
      || def?.prohibitions?.some((prohibition) =>
        prohibition.type === 'lifePaymentForSpellOrNonManaAbilityCosts')
  }))
}

export function refreshBattlefieldRuleEffects(
  seats,
  turnState,
  getContinuousEffects,
  getReplacementEffects,
) {
  turnState.continuousEffects = [
    ...(turnState.continuousEffects ?? []).filter((effect) => effect.isCardRuleEffect !== true),
    ...getContinuousEffects(seats, turnState),
  ]
  turnState.replacementEffects = [
    ...(turnState.replacementEffects ?? []).filter((effect) => effect.isCardRuleEffect !== true),
    ...getReplacementEffects(seats, turnState),
  ]
}
