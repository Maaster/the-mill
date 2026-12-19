import { honeCounterPower } from '../engine/duration-cleanups.mjs'
import { paidCardTypes } from '../engine/object-characteristics.mjs'
import { getCounterAmount } from '../rules-state/rules-counters.mjs'
import {
  engineStaticContext,
  evaluateSourceQuantity,
  findBattlefieldCard,
  hasCreatureSubtype,
  isCreature,
  numericValue,
  state,
} from './shared.mjs'

export function applyPowerToughnessEffect(ctx, effect, operation) {
  const { card, continuousEffects, seats, turnState, options, derived, deriveCardCharacteristics } = ctx
  if (operation.type === 'setPowerToughnessToManaValue') {
    // B22 (layer 7b): the object's own mana value (a token copy's is the copied card's; a token's otherwise 0).
    const manaValue = Number.isSafeInteger(card.cmc) ? card.cmc : 0
    derived.power = manaValue; derived.basePower = manaValue
    derived.toughness = manaValue; derived.baseToughness = manaValue
    return true
  }
  if (operation.type === 'setPowerToughnessToLoyalty') {
    // P6.2B (layer 7b): power and toughness each equal to loyalty counters on the permanent (Spark Rupture).
    const loyalty = Number.isSafeInteger(card.numberCounter)
      ? card.numberCounter
      : (typeof card.loyalty === 'string' && /^\d+$/.test(card.loyalty) ? Number(card.loyalty) : 0)
    derived.power = loyalty; derived.basePower = loyalty
    derived.toughness = loyalty; derived.baseToughness = loyalty
    return true
  }
  if (operation.type === 'setPowerToughnessToQuantity' && options.skipDynamicPowerToughness !== true && !state.evaluatingBasePtQuantity) {
    // P6.2D (layer 7b): base power and toughness each equal to a dynamic quantity (Porcelain Gallery).
    state.evaluatingBasePtQuantity = true
    let value
    try {
      value = evaluateSourceQuantity(operation.quantity, seats, turnState, effect.controllerSeatId, effect.sourceCardId)
    } finally {
      state.evaluatingBasePtQuantity = false
    }
    if (Number.isSafeInteger(value)) {
      derived.power = value; derived.basePower = value
      derived.toughness = value; derived.baseToughness = value
    }
    return true
  }
  if (operation.type === 'setBasePtToManaValue') {
    const mv = Number.isSafeInteger(card.cmc) ? card.cmc : 0
    derived.power = mv
    derived.toughness = mv
    derived.basePower = mv
    derived.baseToughness = mv
    return true
  }
  if (operation.type === 'setPowerToughness') {
    if (Number.isSafeInteger(operation.power)) { derived.power = operation.power; derived.basePower = operation.power }
    if (Number.isSafeInteger(operation.toughness)) { derived.toughness = operation.toughness; derived.baseToughness = operation.toughness }
    return true
  }
  if (operation.type === 'setPowerToGreatestControlledCreatureManaValue'
    && options.skipDynamicPowerToughness !== true) {
    const controller = seats.find((seat) => seat.id === effect.controllerSeatId)
    const greatestManaValue = Math.max(0, ...(controller?.battlefieldCards ?? []).filter((candidate) => {
      const characteristics = deriveCardCharacteristics(candidate, continuousEffects, seats, turnState,
        { skipDynamicPowerToughness: true })
      return /\bCreature\b/i.test(characteristics.typeLine)
    }).map((candidate) => Number.isSafeInteger(candidate.cmc) ? candidate.cmc : 0))
    derived.power = greatestManaValue
    return true
  }
  if (operation.type === 'setPowerToughnessToLinkedExileCount') {
    const sourceCard = findBattlefieldCard(seats, effect.sourceCardId)?.card ?? card
    const linkedCount = Array.isArray(sourceCard.hearseExiledCardIds)
      ? sourceCard.hearseExiledCardIds.length
      : 0
    derived.power = linkedCount
    derived.toughness = linkedCount
    return true
  }
  if (operation.type === 'modifyPowerToughness') {
    if (derived.power !== null && Number.isSafeInteger(operation.power)) derived.power += operation.power
    if (derived.toughness !== null && Number.isSafeInteger(operation.toughness)) derived.toughness += operation.toughness
    return true
  }
  if (operation.type === 'setPowerToughnessBy'
    && options.skipDynamicPowerToughness !== true && state.cdaEvaluating.size === 0) {
    // ED7: "This creature's power and toughness are each equal to ..." (604.3, 613.4a).
    // Counting objects derives their characteristics, this one's too: while a
    // value is evaluated, nested derivations skip defining abilities.
    const ownController = effect.youAreItsController === true ? findBattlefieldCard(seats, card.id)?.seat.id : undefined
    const staticCtx = engineStaticContext(ownController === undefined ? effect : { ...effect, controllerSeatId: ownController },
      continuousEffects, seats, turnState)
    const evaluate = state.engineStatics.evaluateQuantity
    state.cdaEvaluating.add(card.id)
    try {
      // CD2: the player's own changes to the card's numbers stay on top.
      // RV44 (707.9d): not where a copy effect set the value itself ("except it's 1/1").
      const own = effect.isCardRuleEffect === true && effect.sourceCardId === card.id ? card.copyDefinedStats : undefined
      if (operation.power !== undefined && evaluate && own?.power !== true) derived.power = Math.max(0, evaluate(staticCtx, operation.power)) + (numericValue(card.powerModifier) ?? 0) + (numericValue(card.enlistPowerBonus) ?? 0)
      if (operation.toughness !== undefined && evaluate && own?.toughness !== true) derived.toughness = Math.max(0, evaluate(staticCtx, operation.toughness)) + (numericValue(card.toughnessModifier) ?? 0)
    } finally {
      state.cdaEvaluating.delete(card.id)
    }
    return true
  }
  if (operation.type === 'modifyPowerToughnessBy'
    && options.skipDynamicPowerToughness !== true) {
    const staticCtx = { ...engineStaticContext(effect, continuousEffects, seats, turnState), subject: { card } }
    const evaluate = state.engineStatics.evaluateQuantity
    const power = operation.power === undefined || !evaluate ? 0 : evaluate(staticCtx, operation.power)
    const toughness = operation.toughness === undefined || !evaluate ? 0 : evaluate(staticCtx, operation.toughness)
    if (derived.power !== null && Number.isSafeInteger(power)) derived.power += power
    if (derived.toughness !== null && Number.isSafeInteger(toughness)) derived.toughness += toughness
    return true
  }
  if (operation.type === 'modifyPowerToughnessPerArtifactYouControl'
    && options.skipDynamicPowerToughness !== true) {
    const controller = seats.find((seat) => seat.id === effect.controllerSeatId)
    const artifactCount = controller?.battlefieldCards.filter((candidate) =>
      /\bArtifact\b/i.test(deriveCardCharacteristics(
        candidate,
        continuousEffects,
        seats,
        turnState,
        { skipDynamicPowerToughness: true },
      ).typeLine.split(/\s+[—-]\s+/, 1)[0])).length ?? 0
    if (derived.power !== null) derived.power += artifactCount
    if (derived.toughness !== null) derived.toughness += artifactCount
    return true
  }
  if (operation.type === 'modifyPowerToughnessPerOtherLegendaryCreatureYouControl'
    && options.skipDynamicPowerToughness !== true) {
    const controller = seats.find((seat) => seat.id === effect.controllerSeatId)
    const otherLegendaryCreatureCount = controller?.battlefieldCards.filter((candidate) => {
      if (candidate.id === card.id) return false
      const characteristics = deriveCardCharacteristics(candidate, continuousEffects, seats, turnState,
        { skipDynamicPowerToughness: true })
      return isCreature(candidate, characteristics)
        && /\bLegendary\b/i.test(characteristics.typeLine.split(/\s+[—-]/, 1)[0])
    }).length ?? 0
    if (derived.power !== null) derived.power += otherLegendaryCreatureCount
    if (derived.toughness !== null) derived.toughness += otherLegendaryCreatureCount
    return true
  }
  if (operation.type === 'modifyPowerPerArtifactYouControl'
    && options.skipDynamicPowerToughness !== true) {
    const controller = seats.find((seat) => seat.id === effect.controllerSeatId)
    const artifactCount = controller?.battlefieldCards.filter((candidate) =>
      /\bArtifact\b/i.test(deriveCardCharacteristics(
        candidate,
        continuousEffects,
        seats,
        turnState,
        { skipDynamicPowerToughness: true },
      ).typeLine.split(/\s+[—-]\s+/, 1)[0])).length ?? 0
    if (derived.power !== null) derived.power += artifactCount
    return true
  }
  if (operation.type === 'modifyPowerToughnessPerArtifactSubtypeYouControl'
    && typeof operation.subtype === 'string'
    && options.skipDynamicPowerToughness !== true) {
    const controller = seats.find((seat) => seat.id === effect.controllerSeatId)
    const subtypeCount = controller?.battlefieldCards.filter((candidate) => {
      const characteristics = deriveCardCharacteristics(candidate, continuousEffects, seats, turnState,
        { skipDynamicPowerToughness: true })
      return hasCreatureSubtype(candidate, operation.subtype, characteristics)
    }).length ?? 0
    if (derived.power !== null) derived.power += subtypeCount
    if (derived.toughness !== null) derived.toughness += subtypeCount
    return true
  }
  if (operation.type === 'modifyPowerToughnessPerAttackingCreature'
    && options.skipDynamicPowerToughness !== true) {
    const attackingCreatureCount = (turnState.attackers ?? []).filter((attacker) => {
      const found = findBattlefieldCard(seats, attacker.cardId)
      return found && isCreature(found.card, deriveCardCharacteristics(
        found.card,
        continuousEffects,
        seats,
        turnState,
        { skipDynamicPowerToughness: true },
      ))
    }).length
    if (derived.power !== null) derived.power += attackingCreatureCount
    if (derived.toughness !== null) derived.toughness += attackingCreatureCount
    return true
  }
  if (operation.type === 'modifyPowerToughnessPerSourceCounter'
    && options.skipDynamicPowerToughness !== true) {
    const source = findBattlefieldCard(seats, effect.sourceCardId)?.card
    const count = source ? getCounterAmount(source, operation.counterType) : 0
    const power = Number.isSafeInteger(operation.powerPerCounter) ? operation.powerPerCounter : 1
    const toughness = Number.isSafeInteger(operation.toughnessPerCounter) ? operation.toughnessPerCounter : 1
    if (derived.power !== null) derived.power += count * power
    if (derived.toughness !== null) derived.toughness += count * toughness
    return true
  }
  if (operation.type === 'modifyPowerToughnessBySharedCreatureTypeCount'
    && options.skipDynamicPowerToughness !== true) {
    const targetSubtypes = derived.typeLine.split(/\s+[—-]\s+/, 2)[1]
      ?.split(/\s+/).filter(Boolean) ?? []
    const count = seats.flatMap((seat) => seat.battlefieldCards ?? [])
      .filter((other) => {
        if (other.id === card.id) return false
        const otherCharacteristics = deriveCardCharacteristics(
          other,
          continuousEffects,
          seats,
          turnState,
          { skipDynamicPowerToughness: true },
        )
        return isCreature(other, otherCharacteristics)
          && (derived.allCreatureTypes === true
            || otherCharacteristics.allCreatureTypes === true
            || targetSubtypes.some((subtype) =>
              hasCreatureSubtype(other, subtype, otherCharacteristics)))
      }).length
    if (derived.power !== null) derived.power += count
    if (derived.toughness !== null) derived.toughness += count
    return true
  }
  if (operation.type === 'modifyPowerToughnessBySameNameCreatureCount'
    && options.skipDynamicPowerToughness !== true) {
    const controller = seats.find((seat) => seat.id === effect.controllerSeatId)
    const count = (controller?.battlefieldCards ?? []).filter((other) => {
      if (other.id === card.id || other.name !== card.name) return false
      const otherCharacteristics = deriveCardCharacteristics(
        other,
        continuousEffects,
        seats,
        turnState,
        { skipDynamicPowerToughness: true },
      )
      return isCreature(other, otherCharacteristics)
    }).length
    if (derived.power !== null) derived.power += count
    if (derived.toughness !== null) derived.toughness += count
    return true
  }
  if (operation.type === 'modifyPowerToughnessByDistinctGraveyardCardTypes'
    && options.skipDynamicPowerToughness !== true) {
    const cardTypes = new Set((seats ?? []).flatMap((seat) =>
      (seat.graveyardCards ?? []).filter((graveyardCard) => graveyardCard.isToken !== true)
        .flatMap((graveyardCard) => paidCardTypes(graveyardCard))))
    if (derived.power !== null) derived.power += cardTypes.size
    if (derived.toughness !== null) derived.toughness += cardTypes.size
    return true
  }
  if (operation.type === 'modifyPowerToughnessByControllerLifeTotal'
    && options.skipDynamicPowerToughness !== true) {
    const controller = seats.find((seat) => seat.id === effect.controllerSeatId)
    const lifeTotal = Number.isSafeInteger(controller?.lifeTotal) ? controller.lifeTotal : 0
    if (derived.power !== null) derived.power -= lifeTotal
    if (derived.toughness !== null) derived.toughness -= lifeTotal
    return true
  }
  if (operation.type === 'switchPowerToughness'
    && derived.power !== null && derived.toughness !== null) {
    ;[derived.power, derived.toughness] = [derived.toughness, derived.power]
    return true
  }
  return false
}

// CR 613.4c / 613.4d: P/T counters apply in Layer 7c (after static/spell P/T
// modifications in 7c, and strictly BEFORE Layer 7d power/toughness switching).
export function applyPtCounters(ctx) {
  const { card, seats, derived, counterModifier } = ctx
  if (derived.power !== null) derived.power += counterModifier
  if (derived.toughness !== null) derived.toughness += counterModifier
  // A14: hone counters on the Equipment attached to it, +1/+0 each.
  if (derived.power !== null) derived.power += honeCounterPower(card, seats)
  if (derived.toughness !== null) derived.toughness += getCounterAmount(card, '+0/+1')
  // S1H: a +1/+2 counter gives +1/+2 and a -0/-1 counter gives -0/-1 (613.4c).
  if (derived.power !== null) derived.power += getCounterAmount(card, '+1/+2')
  if (derived.toughness !== null) derived.toughness += 2 * getCounterAmount(card, '+1/+2') - getCounterAmount(card, '-0/-1')
  // A1B/P6.4C: a +1/+0 counter gives +1/+0, a -1/-0 counter gives -1/-0, and a -0/-2 counter gives -0/-2 (613.4c).
  if (derived.power !== null) derived.power += getCounterAmount(card, '+1/+0') - getCounterAmount(card, '-1/-0')
  if (derived.toughness !== null) derived.toughness -= 2 * getCounterAmount(card, '-0/-2')
  // S3G: each -2/-1 counter gives -2/-1 (613.4c).
  const minusTwoOneCounters = getCounterAmount(card, '-2/-1')
  if (derived.power !== null) derived.power -= 2 * minusTwoOneCounters
  if (derived.toughness !== null) derived.toughness -= minusTwoOneCounters
  // A6I: each -2/-2 counter gives -2/-2 (613.4c; Ebon Praetor).
  const minusTwoCounters = getCounterAmount(card, '-2/-2')
  if (derived.power !== null) derived.power -= 2 * minusTwoCounters
  if (derived.toughness !== null) derived.toughness -= 2 * minusTwoCounters
  // LT3: each +2/+2 counter gives +2/+2 (613.4c).
  const plusTwoCounters = getCounterAmount(card, '+2/+2')
  if (derived.power !== null) derived.power += 2 * plusTwoCounters
  if (derived.toughness !== null) derived.toughness += 2 * plusTwoCounters
  // P6.3E: +2/+0 and +0/+2 counters (Frankenstein's Monster, 613.4c).
  if (derived.power !== null) derived.power += 2 * getCounterAmount(card, '+2/+0')
  if (derived.toughness !== null) derived.toughness += 2 * getCounterAmount(card, '+0/+2')
  // #407 (Solaflora, Intergalactic Icon): +1/+1 and -1/-1 counters on Solaflora affect other creatures you control.
  if (ctx.battlefieldController && isCreature(card, derived) && typeof state.cardHasRuleLookup === 'function') {
    for (const perm of ctx.battlefieldController.battlefieldCards ?? []) {
      if (perm.id !== card.id && (perm.plusOneCounters || perm.minusOneCounters || perm.counters) && state.cardHasRuleLookup(perm, 'shareAttachmentsCountersStickers', ctx.seats, ctx.turnState) === true) {
        const sharedMod = getCounterAmount(perm, '+1/+1') - getCounterAmount(perm, '-1/-1')
        if (derived.power !== null) derived.power += sharedMod
        if (derived.toughness !== null) derived.toughness += sharedMod
      }
    }
  }
}
