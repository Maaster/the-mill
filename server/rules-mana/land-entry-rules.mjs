import { deriveCardCharacteristics, getBasicLandManaColor, getLandRulesDefinition } from '../rules-characteristics.mjs'
import { landHasRule } from '../engine/card-definition.mjs'
import { enteringPermanentLostEntryAbilities } from '../engine/entering-characteristics.mjs'
import { entersUntappedByStatic } from '../engine/land-entries.mjs'
import { applyShelteredValleyEntryReplacement, sacrificePermanentForRules } from '../rules-state.mjs'
import { adjustPermanentCounter, getCounterProperty } from '../rules-state/rules-counters.mjs'
import { getAdditionalPlusOneCounters, replacedCounterAmount, replacedPlayerCounterAmount } from '../rules-state/counter-replacements.mjs'
import { controlledLands, getActiveCardFace, getCardTypes, hasSubtype, isBasicLand, isLand } from './mana-payment.mjs'

function getLandCopiableCharacteristics(card) {
  const face = getActiveCardFace(card)
  return face && face !== card
    ? { ...card, ...face, name: face.name ?? card.name }
    : card
}

function hasControlledType(seat, type) {
  return (seat.battlefieldCards ?? []).some((card) => {
    const [types] = getCardTypes(card)
    return !card.isFlipped && new RegExp(`\\b${type}\\b`, 'i').test(types ?? '')
  })
}

export function evaluateLandEntryCondition(seats, actorSeatId, condition, turnState) {
  const controller = seats.find((seat) => seat.id === actorSeatId)
  if (!controller || !condition || typeof condition !== 'object') return false
  const lands = controlledLands(controller)
  if (condition.type === 'controlBasicLand') {
    return lands.some(isBasicLand)
  }
  if (condition.type === 'controlLegendaryCreature') {
    return (controller.battlefieldCards ?? []).some((card) => {
      const typeLine = deriveCardCharacteristics(
        card,
        turnState.continuousEffects ?? [],
        seats,
        turnState,
      ).typeLine
      return /\bLegendary\b/i.test(typeLine.split(/\s+[—-]\s+/, 1)[0])
        && /\bCreature\b/i.test(typeLine.split(/\s+[—-]\s+/, 1)[0])
    })
  }
  if (condition.type === 'controlLegendaryGreenCreature') {
    return (controller.battlefieldCards ?? []).some((card) => {
      const characteristics = deriveCardCharacteristics(
        card,
        turnState.continuousEffects ?? [],
        seats,
        turnState,
      )
      const [types] = characteristics.typeLine.split(/\s+[—-]\s+/, 1)
      return /\bLegendary\b/i.test(types)
        && /\bCreature\b/i.test(types)
        && characteristics.colors.includes('G')
    })
  }
  if (condition.type === 'controlLandCount') {
    const count = lands.filter((card) => !condition.basicOnly || isBasicLand(card)).length
    return condition.comparison === 'atMost'
      ? count <= condition.count
      : count >= condition.count
  }
  if (condition.type === 'controlLandSubtypeCount') {
    return lands.filter((card) =>
      hasSubtype(card, condition.subtype, seats, turnState)).length >= condition.count
  }
  if (condition.type === 'gameTurnAtMost') {
    return Number.isSafeInteger(turnState.turnNumber)
      && turnState.turnNumber <= condition.turn
  }
  if (condition.type === 'controlType') {
    return condition.types.some((type) =>
      type === 'Mount'
        ? (controller.battlefieldCards ?? []).some((card) =>
          !card.isFlipped && hasSubtype(card, type, seats, turnState))
        : hasControlledType(controller, type))
  }
  if (condition.type === 'controlSubtype') {
    return condition.subtypes.some((subtype) =>
      (controller.battlefieldCards ?? []).some((card) =>
        !card.isFlipped && hasSubtype(card, subtype, seats, turnState)))
  }
  if (condition.type === 'anyPlayerLifeAtMost') {
    return seats.some((seat) => seat.resumeToken && !seat.isEliminated
      && Number.isSafeInteger(seat.lifeTotal) && seat.lifeTotal <= condition.life)
  }
  const opponents = seats.filter((seat) =>
    seat.id !== actorSeatId && seat.resumeToken && !seat.isEliminated)
  if (condition.type === 'opponentCountAtLeast') return opponents.length >= condition.count
  if (condition.type === 'opponentsLandCountAtLeast') {
    return opponents.reduce((count, seat) => count + controlledLands(seat).length, 0) >= condition.count
  }
  return false
}

export function getLandEntryTapped(
  seats,
  actorSeatId,
  card,
  payLifeForUntapped,
  revealCardId,
  beholdControlledSubtype,
  copyLandCardId,
  enterTappedForRadCounters,
  turnState,
) {
  const definition = getLandRulesDefinition(card)
    ?? (getBasicLandManaColor(card) ? { entry: { kind: 'untapped' } } : null)
  if (!definition || !isLand(card)) return null
  // CR 614.12 & CR 305.7: pre-existing continuous effects (Blood Moon, Harbinger of the Seas,
  // Magus of the Moon, Blood Sun, Alpine Moon) remove a land's printed ETB replacement effects.
  if (turnState && enteringPermanentLostEntryAbilities(seats, turnState, card, actorSeatId)) {
    return false
  }
  const entry = definition.entry
  if (entry?.kind === 'mayEnterTappedForRadCounters') {
    return enterTappedForRadCounters === true
      ? true
      : enterTappedForRadCounters === false ? false : null
  }
  const controller = seats.find((seat) => seat.id === actorSeatId)
  if (hasSubtype(card, 'Gate', seats, turnState)
    && controller?.battlefieldCards?.some((permanent) =>
      landHasRule(getLandRulesDefinition(permanent), 'gatesEnterUntapped'))) {
    return false
  }
  if (turnState && entersUntappedByStatic(seats, turnState, card, new Set([card.id]), actorSeatId)) {
    return false
  }
  if (entry?.kind === 'untapped') return false
  if (entry?.kind === 'tapped') return true
  if (entry?.kind === 'tappedUnless') {
    return !evaluateLandEntryCondition(seats, actorSeatId, entry.condition, turnState)
  }
  if (entry?.kind === 'payLifeOrTapped') {
    return payLifeForUntapped === true ? false
      : payLifeForUntapped === false ? true
        : null
  }
  if (entry?.kind === 'revealOrTapped') {
    const seat = seats.find((item) => item.id === actorSeatId)
    const controlsSubtype = entry.controlSubtype
      && (seat?.battlefieldCards ?? []).some((permanent) =>
        !permanent.isFlipped && hasSubtype(permanent, entry.controlSubtype, seats, turnState))
    if (entry.optionalBehold === true) {
      const eligibleCards = (seat?.handCards ?? []).filter((handCard) =>
        handCard.id !== card.id && entry.subtypes.some((subtype) =>
          hasSubtype(handCard, subtype, seats, turnState)))
      if (beholdControlledSubtype === true) return controlsSubtype ? false : null
      if (revealCardId === null) return true
      if (typeof revealCardId === 'string') {
        return eligibleCards.some((handCard) => handCard.id === revealCardId) ? false : null
      }
      return eligibleCards.length === 0 ? true : null
    }
    if (controlsSubtype) {
      return false
    }
    const eligibleCards = (seat?.handCards ?? []).filter((handCard) =>
      handCard.id !== card.id && entry.subtypes.some((subtype) =>
        hasSubtype(handCard, subtype, seats, turnState)))
    if (revealCardId === null) return true
    if (typeof revealCardId === 'string') {
      return eligibleCards.some((handCard) => handCard.id === revealCardId) ? false : null
    }
    return eligibleCards.length === 0 ? true : null
  }
  if (entry?.kind === 'copyLandFromGraveyard') {
    const candidates = seats.flatMap((item) => item.graveyardCards ?? [])
      .filter((graveyardCard) => graveyardCard.id !== card.id && isLand(graveyardCard))
    if (copyLandCardId === null) return false
    if (typeof copyLandCardId === 'string') {
      return candidates.some((graveyardCard) => graveyardCard.id === copyLandCardId) ? true : null
    }
    return candidates.length === 0 ? false : null
  }
  if (entry?.kind === 'copyLandFromBattlefield') {
    const candidates = seats.flatMap((item) => item.battlefieldCards ?? [])
      .filter((permanent) => permanent.id !== card.id && isLand(permanent))
    if (copyLandCardId === null) return false
    if (typeof copyLandCardId === 'string') {
      return candidates.some((permanent) => permanent.id === copyLandCardId) ? true : null
    }
    return candidates.length === 0 ? false : null
  }
  return null
}

export function applyLandCopyCharacteristics(enteredCard, copyLandCard, isGraveyardCopy) {
  const copyableLand = getLandCopiableCharacteristics(copyLandCard)
  const originalCharacteristics = {}
  const copiedFields = [
    'name', 'type_line', 'mana_cost', 'oracle_text', 'produced_mana',
    'keywords', 'keywordValues', 'keywordCosts', 'power', 'toughness',
    'colors', 'tokens', 'cmc', 'landRulesDefinition', 'landRulesDefinitions',
  ]
  for (const field of copiedFields) {
    if (enteredCard[field] !== undefined) {
      originalCharacteristics[field] = structuredClone(enteredCard[field])
    }
    if (copyableLand[field] === undefined) delete enteredCard[field]
    else enteredCard[field] = structuredClone(copyableLand[field])
  }
  if (isGraveyardCopy) {
    enteredCard.echoingDeepsOriginalCharacteristics = originalCharacteristics
    const [typeLine, subtypeLine = ''] = (enteredCard.type_line ?? '').split('—', 2)
    const subtypes = subtypeLine.trim().split(/\s+/).filter(Boolean)
    if (!subtypes.some((subtype) => subtype.toLocaleLowerCase('en') === 'cave')) {
      subtypes.push('Cave')
    }
    enteredCard.type_line = `${typeLine.trim()} — ${subtypes.join(' ')}`
  } else {
    enteredCard.vesuvaOriginalCharacteristics = originalCharacteristics
  }
  const copyDefinition = getLandRulesDefinition(copyLandCard)
  if (copyDefinition) enteredCard.landRulesDefinition = structuredClone(copyDefinition)
  else delete enteredCard.landRulesDefinition
  delete enteredCard.landRulesDefinitions
}

const LAND_ENTRY_SACRIFICE_RULES = [
  {
    key: 'sacrificeTwoUntappedLands',
    count: 2,
    untappedOnly: true,
    subtype: null,
    promptError: (cardName) => `Choose two untapped lands to sacrifice for ${cardName}.`,
    invalidError: () => 'Lotus Vale requires exactly two untapped lands you control.',
    failedError: () => 'A selected land could not be sacrificed for Lotus Vale.',
  },
  {
    key: 'sacrificeSwamp',
    count: 1,
    untappedOnly: false,
    subtype: 'Swamp',
    promptError: () => 'Choose a Swamp to sacrifice for Lake of the Dead.',
    invalidError: () => 'Lake of the Dead requires you to sacrifice a Swamp you control.',
    failedError: () => 'The selected Swamp could not be sacrificed for Lake of the Dead.',
  },
  {
    key: 'sacrificeForest',
    count: 1,
    untappedOnly: false,
    subtype: 'Forest',
    promptError: () => 'Choose a Forest to sacrifice for Heart of Yavimaya.',
    invalidError: () => 'Heart of Yavimaya requires you to sacrifice a Forest you control.',
    failedError: () => 'The selected Forest could not be sacrificed for Heart of Yavimaya.',
  },
  {
    key: 'sacrificePlains',
    count: 1,
    untappedOnly: false,
    subtype: 'Plains',
    promptError: (cardName) => `Choose a Plains to sacrifice for ${cardName}.`,
    invalidError: (cardName) => `${cardName} requires you to sacrifice a Plains you control.`,
    failedError: (cardName) => `The selected Plains could not be sacrificed for ${cardName}.`,
  },
  {
    key: 'sacrificeUntappedIsland',
    count: 1,
    untappedOnly: true,
    subtype: 'Island',
    promptError: () => 'Choose an untapped Island to sacrifice for Soldevi Excavations.',
    invalidError: () => 'Soldevi Excavations requires you to sacrifice an untapped Island you control.',
    failedError: () => 'The selected Island could not be sacrificed for Soldevi Excavations.',
  },
  {
    key: 'sacrificeUntappedMountain',
    count: 1,
    untappedOnly: true,
    subtype: 'Mountain',
    promptError: () => 'Choose an untapped Mountain to sacrifice for Balduvian Trading Post.',
    invalidError: () => 'Balduvian Trading Post requires an untapped Mountain you control.',
    failedError: () => 'The selected Mountain could not be sacrificed for Balduvian Trading Post.',
  },
]

export function resolveLandEntrySacrifices(seats, turnState, seat, actorSeatId, card, landDefinition, selectedIds) {
  const replacementSacrifices = []
  let replacementSendsLandToGraveyard = false
  if (turnState && enteringPermanentLostEntryAbilities(seats, turnState, card, actorSeatId)) {
    return { ok: true, replacementSacrifices, replacementSendsLandToGraveyard }
  }
  const shelteredValleyReplacement = applyShelteredValleyEntryReplacement(seats, turnState, actorSeatId, card)
  if (!shelteredValleyReplacement.ok) return shelteredValleyReplacement
  replacementSacrifices.push(...shelteredValleyReplacement.sacrifices)

  for (const rule of LAND_ENTRY_SACRIFICE_RULES) {
    if (landDefinition?.onEntry?.[rule.key] !== true) continue
    const eligible = seat.battlefieldCards.filter((permanent) =>
      permanent.id !== card.id
      && !permanent.isFlipped
      && (!rule.untappedOnly || (permanent.rotation ?? 0) === 0)
      && (rule.subtype ? hasSubtype(permanent, rule.subtype, seats, turnState) : isLand(permanent)))
    if (selectedIds === undefined) {
      if (eligible.length >= rule.count) {
        return { ok: false, error: rule.promptError(card.name) }
      }
      replacementSendsLandToGraveyard = true
    } else if (selectedIds.length === 0) {
      // CR 614.1a & CR 609.3: mandatory sacrifice-replacement lands cannot be declined when enough eligible lands exist.
      if (eligible.length >= rule.count) {
        return { ok: false, error: rule.promptError(card.name) }
      }
      replacementSendsLandToGraveyard = true
    } else if (selectedIds.length !== rule.count
      || new Set(selectedIds).size !== rule.count
      || selectedIds.some((id) => !eligible.some((permanent) => permanent.id === id))) {
      return { ok: false, error: rule.invalidError(card.name) }
    } else {
      for (const sacrificeId of selectedIds) {
        const sacrifice = sacrificePermanentForRules(seats, turnState, sacrificeId)
        if (!sacrifice) {
          return { ok: false, error: rule.failedError(card.name) }
        }
        replacementSacrifices.push(sacrifice)
      }
    }
  }
  return { ok: true, replacementSacrifices, replacementSendsLandToGraveyard }
}

export function applyLandEntryCounters(seats, turnState, seat, actorSeatId, enteredCard, landDefinition, position, modularCounters, entryCounterEvents) {
  if (turnState && enteringPermanentLostEntryAbilities(seats, turnState, enteredCard, actorSeatId)) {
    return
  }
  if (landDefinition?.entry?.kind === 'mayEnterTappedForRadCounters'
    && position.enterTappedForRadCounters === true) {
    const radAmount = replacedPlayerCounterAmount(seats, turnState, seat, 'rad', landDefinition.entry.amount)
    if (radAmount > 0) seat.radCounters = (seat.radCounters ?? 0) + radAmount
  }
  const entry = getLandRulesDefinition(enteredCard)?.entry
  const fixedCounters = [
    ['chargeCounters', 'Charge', entry?.chargeCounters],
    ['depletionCounters', 'depletion', entry?.depletionCounters],
    ['miningCounters', 'Mining', entry?.miningCounters],
    ['shieldCounters', 'shield', entry?.shieldCounters],
  ]
  for (const [prop, eventType, rawAmount] of fixedCounters) {
    if (!Number.isSafeInteger(rawAmount) || rawAmount <= 0 || rawAmount > 999) continue
    const placed = replacedCounterAmount(seats, turnState, seat, enteredCard, eventType, rawAmount).amount
    if (placed > 0) {
      enteredCard[prop] = placed
      entryCounterEvents.push({
        type: 'counter-added',
        cardId: enteredCard.id,
        seatId: actorSeatId,
        counterType: eventType,
        amount: placed,
      })
    }
  }
  const entryNamedCounters = entry?.counters ?? {}
  for (const [counterType, amount] of Object.entries(entryNamedCounters)) {
    if (!getCounterProperty(counterType)
      || !Number.isSafeInteger(amount) || amount < 1 || amount > 999) continue
    const placed = replacedCounterAmount(seats, turnState, seat, enteredCard, counterType, amount).amount
    if (placed > 0) {
      adjustPermanentCounter(enteredCard, counterType, placed)
      entryCounterEvents.push({
        type: 'counter-added',
        cardId: enteredCard.id,
        seatId: actorSeatId,
        counterType,
        amount: placed,
      })
    }
  }
  if (modularCounters > 0) {
    const placedModular = Math.min(
      999,
      Math.max(0, modularCounters + getAdditionalPlusOneCounters(seat, enteredCard, modularCounters, seats, turnState)),
    )
    if (placedModular > 0) {
      enteredCard.plusOneCounters = placedModular
      enteredCard.showPlusOneCounters = true
      entryCounterEvents.push({
        type: 'counter-added',
        cardId: enteredCard.id,
        seatId: actorSeatId,
        counterType: '+1/+1',
        amount: placedModular,
      })
    }
  }
}
