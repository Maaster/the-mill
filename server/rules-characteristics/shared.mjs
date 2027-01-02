import { restoreSculptingSteelCopy } from '../card-rules/card-copy.mjs'
import { isFaceDownPermanent } from '../faces/face-down-identity.mjs'
import { getCounterAmount } from '../rules-state/rules-counters.mjs'
import { noncreatureSubtypeFitsCardTypes } from '../engine/object-characteristics.mjs'
import { isContinuousEffectStillActiveP64e } from '../engine/domains/zone-and-target-rules.mjs'
import { isAuraStillAttached } from '../engine/domains/trigger-and-counter-statics.mjs'

export const CHARACTERISTIC_LAYERS = Object.freeze({
  copy: 10,
  control: 20,
  text: 30,
  type: 40,
  color: 50,
  ability: 60,
  powerToughnessCda: 70,
  powerToughnessSet: 71,
  powerToughnessModify: 72,
  powerToughnessSwitch: 73,
})

// Single mutable registry / guard state object shared across rules-characteristics sub-modules.
// Registered by server/engine/index.mjs and server/card-rules.mjs, which import rules-characteristics;
// direct imports here would create module-initialization cycles.
export const state = {
  engineStatics: { matchesObject: null, evaluateQuantity: null, evaluateCondition: null },
  // ED7: the cards whose characteristic-defining power/toughness is being evaluated.
  cdaEvaluating: new Set(),
  // CD2: the definition of a card in any zone (card-rules registers its lookup).
  characteristicDefinitionOf: null,
  cardHasRuleLookup: null,
  cardRuleStaticsLookup: null,
  landRulesDefinitionOf: null,
  // S3F: set by card-rules.mjs (the player statics read the battlefield): the static that forbids this source's activation, if any.
  activationLockOf: null,
  evaluatingBasePtQuantity: false,
  hasManaAbilityAskingIds: new Set(),
  probeDepth: 0,
}

export function registerEngineStatics({ matchesObject, evaluateQuantity, evaluateCondition }) {
  state.engineStatics.matchesObject = matchesObject
  state.engineStatics.evaluateQuantity = evaluateQuantity
  state.engineStatics.evaluateCondition = evaluateCondition
}

export function registerCharacteristicDefinitions(lookup) {
  state.characteristicDefinitionOf = lookup
}

export function registerCardHasRuleLookup(lookup) {
  state.cardHasRuleLookup = lookup
}

export function registerCardRuleStaticsLookup(lookup) {
  state.cardRuleStaticsLookup = lookup
}

export function registerLandRulesDefinitionLookup(lookup) {
  state.landRulesDefinitionOf = lookup
}

export function registerActivationLockLookup(lookup) {
  state.activationLockOf = lookup
}

const BASIC_LAND_MANA_COLORS = new Map([
  ['Plains', 'white'],
  ['Island', 'blue'],
  ['Swamp', 'black'],
  ['Mountain', 'red'],
  ['Forest', 'green'],
  ['Wastes', 'colorless'],
])

export const INTRINSIC_LAND_MANA_COLORS = new Map([
  ['Plains', 'white'],
  ['Island', 'blue'],
  ['Swamp', 'black'],
  ['Mountain', 'red'],
  ['Forest', 'green'],
])

export const LAND_MANA_COLORS = new Map([
  ['W', 'white'],
  ['U', 'blue'],
  ['B', 'black'],
  ['R', 'red'],
  ['G', 'green'],
  ['C', 'colorless'],
])

export const NUMERIC_KEYWORDS = new Set([
  'Toxic',
  'Afflict',
  'Bushido',
  'Rampage',
  'Bloodthirst',
  'Renown',
  'Frenzy',
  'Poisonous',
  'Afterlife',
  'Adapt',
  'Monstrosity',
  'Reinforce',
  'Ward',
  'Cycling',
  'Annihilator',
  'Absorb',
  'Graft',
  'Modular',
  'Soulshift',
  'Backup',
  'Fading',
  'Vanishing',
  'Mobilize',
  'Firebending',
  'Dredge',
  'Hideaway',
  'Crew',
  'Station',
  'Saddle',
  'Awaken',
  'Casualty',
  'Impending',
  'Ripple',
  'Max speed',
  'Fabricate',
  'Devour',
  'Amplify',
  'Teamwork',
])

// EY1: an operation that depends on the choice made as its source entered.
const CHOSEN_COLORS = {
  white: ['W', 'white'],
  blue: ['U', 'blue'],
  black: ['B', 'black'],
  red: ['R', 'red'],
  green: ['G', 'green'],
}

// The characteristic each layer changes (613.1). The copy layer changes
// all of them.
export const LAYER_WRITES = {
  10: 'all',
  20: 'control',
  30: 'text',
  40: 'type',
  50: 'color',
  60: 'ability',
  70: 'pt',
  71: 'pt',
  72: 'pt',
  73: 'pt',
}

// Legacy selectors that pick their objects without looking at
// characteristics.
export const FIXED_SELECTORS = new Set([
  'attachedCreature',
  'sourcePermanent',
  'allCards',
  'allPermanents',
  'permanentsOpponentsControl',
])

export const FILTER_READS = {
  controller: 'control',
  controls: 'control',
  ownedByController: 'control',
  types: 'type',
  anyTypes: 'type',
  supertypes: 'type',
  subtype: 'type',
  lacksSubtype: 'type',
  creatureType: 'type',
  typeLineHas: 'type',
  lacksTypeLineHas: 'type',
  sharesCreatureTypeWithSource: 'type',
  colorless: 'color',
  multicolored: 'color',
  hasColor: 'color',
  sourceChosenColor: 'color',
  sourceChosenCreatureType: 'type',
  hasKeyword: 'ability',
  lacksKeyword: 'ability',
  power: 'pt',
  name: 'name',
}

export function getSeatCommanders(seat, seats = []) {
  if (!seat) return []
  const byKey = new Map()
  const add = (candidate) => {
    if (!candidate || typeof candidate !== 'object') return
    const key = typeof candidate.id === 'string' ? candidate.id : candidate
    if (!byKey.has(key)) byKey.set(key, candidate)
  }
  add(seat.commanderCard)
  add(seat.partnerCommanderCard)
  const knownIds = new Set(Array.isArray(seat.commanderIds) ? seat.commanderIds : [])
  const pools = seats.length > 0 ? seats : [seat]
  for (const owner of pools) {
    for (const zone of [owner.battlefieldCards, owner.handCards, owner.graveyardCards, owner.exileCards, owner.mainDeck]) {
      if (!Array.isArray(zone)) continue
      for (const candidate of zone) {
        if (!candidate || typeof candidate.id !== 'string') continue
        const belongsToSeat = (candidate.ownerSeatId ?? owner.id) === seat.id
        if (knownIds.has(candidate.id) || (candidate.isCommander === true && belongsToSeat)) add(candidate)
      }
    }
  }
  return [...byKey.values()]
}

export function isSeatCommanderCard(seat, card) {
  if (!seat || !card) return false
  if (card.isCommander === true && (card.ownerSeatId === undefined || card.ownerSeatId === seat.id)) return true
  if (Array.isArray(seat.commanderIds) && seat.commanderIds.includes(card.id)) return true
  return seat.commanderCard?.id === card.id || seat.partnerCommanderCard?.id === card.id
}

export function isTransformingDoubleFacedCard(card) {
  const front = card?.card_faces?.[0]
  const back = card?.card_faces?.[1]
  return Array.isArray(card?.card_faces)
    && card.card_faces.length === 2
    && /\bLand\b/i.test(back?.type_line ?? '')
    && /\btransform(?:s|ed|ing)?\b/i.test(front?.oracle_text ?? '')
}

export function getCardNameInOtherZones(card, seats = []) {
  if (typeof card?.name !== 'string') return null
  const typeLine = (card.type_line ?? '').split('//', 1)[0]
  if (!/\bCreature\b/i.test(typeLine) || /\bLegendary\b/i.test(typeLine)) {
    return card.name
  }
  const spyKit = seats.flatMap((seat) => seat.battlefieldCards ?? [])
    .find((permanent) => permanent.attachedAllNonlegendaryCreatureCardNames === true)
  const equippedCreature = seats.flatMap((seat) => seat.battlefieldCards ?? [])
    .find((permanent) => permanent.id === spyKit?.attachedToCardId)
  return equippedCreature?.name ?? card.name
}

export function canIgnoreOpponentHexproofForTargeting(
  turnState,
  controllerSeatId,
  targetSeatId,
  targetIsCreature,
  targetIsPlayer = false,
) {
  const operationType = targetIsPlayer === true
    ? 'ignoreOpponentPlayerHexproofForTargeting'
    : 'ignoreOpponentHexproofForTargeting'
  return Number.isSafeInteger(controllerSeatId)
    && targetSeatId !== controllerSeatId
    && (turnState.continuousEffects ?? []).some((effect) =>
      effect.controllerSeatId === controllerSeatId
      && ['untilEndOfTurn', 'whileSourceOnBattlefield'].includes(effect.duration)
      && effect.operation?.type === operationType
      && (targetIsCreature === true || targetIsPlayer === true || effect.operation.includeNoncreature === true))
}

// Colors appear both as letters (catalog cards) and as words (some color-setting
// effects); a required color matches either form.
export function colorsInclude(colors, color) {
  const word = LAND_MANA_COLORS.get(color) ?? color
  return colors.some((item) => (LAND_MANA_COLORS.get(item) ?? item) === word)
}

export function getActiveCardFace(card) {
  if (!Array.isArray(card?.card_faces) || card.card_faces.length === 0) return card
  return card.card_faces[card.isTransformed === true ? 1 : 0] ?? null
}

export function getLandRulesDefinition(card) {
  if (Array.isArray(card?.landRulesDefinitions)) {
    return card.landRulesDefinitions[card.isTransformed === true ? 1 : 0] ?? null
  }
  if (card && Object.prototype.hasOwnProperty.call(card, 'landRulesDefinition')) {
    return card.landRulesDefinition ?? null
  }
  return card ? (state.landRulesDefinitionOf?.(card) ?? null) : null
}

export function numericValue(value) {
  return Number.isSafeInteger(value) ? value : null
}

export function getCardIntensity(card) {
  const value = Number.isSafeInteger(card?.intensity)
    ? card.intensity
    : card?.startingIntensity
  return Number.isSafeInteger(value) && value >= 0 ? value : 0
}

export function findBattlefieldCard(seats, cardId) {
  for (const seat of seats) {
    const card = seat.battlefieldCards.find((item) => item.id === cardId)
    if (card) return { seat, card }
  }
  return null
}

export function hasDayboundOrNightbound(card) {
  const keywords = [
    ...(Array.isArray(card?.keywords) ? card.keywords : []),
    ...(Array.isArray(card?.card_faces)
      ? card.card_faces.flatMap((face) => Array.isArray(face?.keywords) ? face.keywords : [])
      : []),
  ]
  return keywords.some((keyword) =>
    typeof keyword === 'string'
      && ['daybound', 'nightbound'].includes(keyword.toLocaleLowerCase('en')))
}

export function getBasicLandManaColor(card) {
  const face = getActiveCardFace(card)
  if (typeof face?.type_line !== 'string' || card.isFlipped === true) return null
  const [cardTypes, subtypeLine] = face.type_line.split(/\s+[—-]\s+/, 2)
  if (!subtypeLine || !/\bBasic\b/i.test(cardTypes) || !/\bLand\b/i.test(cardTypes)) return null
  const subtypes = new Set(subtypeLine.match(/[A-Za-z]+/g) ?? [])
  const matchingColors = [...BASIC_LAND_MANA_COLORS]
    .filter(([landType]) => subtypes.has(landType))
    .map(([, color]) => color)
  return matchingColors.length === 1 ? matchingColors[0] : null
}

export function isCreature(card, characteristics) {
  if (card.impendingUntilCounterless === true
    && Number.isSafeInteger(card.timeCounters)
    && card.timeCounters > 0) return false
  return /\bCreature\b/i.test(characteristics.typeLine ?? '')
    || (!card.type_line && card.tags?.includes('Creature') === true)
}

export function restoreAwakenedLandCharacteristics(card) {
  // CL1: a permanent that was a copy (Sculpting Steel, engine/ops/become-copy.mjs)
  // is its own card again once it leaves the battlefield.
  restoreSculptingSteelCopy(card)
  delete card.hallsMistAttackedLastTurn
  delete card.hallsMistAttackedControllerSeatId
  delete card.hallsMistAttackedThisTurn
  delete card.earthbendReturnPending
  delete card.isCrewedThisTurn
  delete card.crewedByCardIdsThisTurn
  delete card.crewedByAssassinTurnNumber
  const copiedLandOriginal = card?.echoingDeepsOriginalCharacteristics
    ?? card?.vesuvaOriginalCharacteristics
  if (copiedLandOriginal) {
    for (const field of [
      'name',
      'type_line',
      'mana_cost',
      'oracle_text',
      'produced_mana',
      'keywords',
      'keywordValues',
      'keywordCosts',
      'power',
      'toughness',
      'colors',
      'tokens',
      'cmc',
      'landRulesDefinition',
      'landRulesDefinitions',
    ]) {
      if (copiedLandOriginal[field] === undefined) delete card[field]
      else card[field] = structuredClone(copiedLandOriginal[field])
    }
    delete card.echoingDeepsOriginalCharacteristics
    delete card.vesuvaOriginalCharacteristics
  }
  const earthbentOriginal = card?.earthbentOriginal
  if (earthbentOriginal) {
    card.type_line = earthbentOriginal.typeLine
    if (earthbentOriginal.power === undefined) delete card.power
    else card.power = earthbentOriginal.power
    if (earthbentOriginal.toughness === undefined) delete card.toughness
    else card.toughness = earthbentOriginal.toughness
    if (earthbentOriginal.showPowerToughness === undefined) delete card.showPowerToughness
    else card.showPowerToughness = earthbentOriginal.showPowerToughness
    if (earthbentOriginal.addedHaste) {
      card.keywords = (card.keywords ?? []).filter((keyword) =>
        typeof keyword !== 'string' || keyword.toLocaleLowerCase('en') !== 'haste')
    }
    delete card.earthbentOriginal
  }
  const original = card?.awakenedLandOriginal
  if (original) {
    card.type_line = original.typeLine
    if (original.power === undefined) delete card.power
    else card.power = original.power
    if (original.toughness === undefined) delete card.toughness
    else card.toughness = original.toughness
    if (original.showPowerToughness === undefined) delete card.showPowerToughness
    else card.showPowerToughness = original.showPowerToughness
    if (original.addedHaste) {
      card.keywords = (card.keywords ?? []).filter((keyword) =>
        typeof keyword !== 'string' || keyword.toLocaleLowerCase('en') !== 'haste')
    }
    delete card.awakenedLandOriginal
  }
  // CR 719.4: When a prototyped permanent leaves the battlefield, restore its normal non-prototyped characteristics.
  const protoOrig = card?.prototypeOriginalCharacteristics
  if (protoOrig && typeof protoOrig === 'object') {
    for (const field of ['power', 'toughness', 'colors', 'cmc']) {
      if (protoOrig[field] === undefined) delete card[field]
      else card[field] = Array.isArray(protoOrig[field]) ? [...protoOrig[field]] : protoOrig[field]
    }
    delete card.prototypeOriginalCharacteristics
    delete card.prototypePaid
  } else if (card?.prototypePaid) {
    delete card.prototypePaid
  }
}

function hasChangeling(card) {
  if (isFaceDownPermanent(card)) return false
  return card?.keywords?.some((keyword) =>
    typeof keyword === 'string' && keyword.toLocaleLowerCase('en') === 'changeling') === true
    || /\bis every creature type\b/i.test(card?.oracle_text ?? '')
}

export function getCreatureSubtypes(card, characteristics) {
  if (typeof characteristics?.typeLine === 'string') {
    const [cardTypes, subtypeLine = ''] = characteristics.typeLine.split(/\s+[—-]\s+/, 2)
    if (!/\b(?:Creature|Kindred|Tribal)\b/i.test(cardTypes)) return []
    return subtypeLine.split(/\s+/).filter(Boolean)
  }
  if (isFaceDownPermanent(card)) {
    if (card?.isCybershipCybermanFaceDown === true) return ['Cyberman']
    if (card?.isHorrorFaceDown === true) return ['Horror']
    return []
  }
  const face = card?.card_faces?.[card.isTransformed === true ? 1 : 0]
  const faceLines = typeof card?.type_line === 'string' ? card.type_line.split('//') : []
  const typeLine = face?.type_line ?? faceLines[card.isTransformed === true ? 1 : 0] ?? faceLines[0] ?? ''
  const [cardTypes, subtypeLine = ''] = typeLine.split(/\s+[—-]\s+/, 2)
  if (!/\b(?:Creature|Kindred|Tribal)\b/i.test(cardTypes)) return []
  return subtypeLine.split(/\s+/).filter(Boolean)
}

export function hasCreatureSubtype(card, subtype, characteristics) {
  if (typeof subtype !== 'string' || !subtype) return false
  if (characteristics?.allCreatureTypes === true) return true
  if (hasChangeling(card) && characteristics?.creatureTypesReplaced !== true) return true
  const subtypes = getCreatureSubtypes(card, characteristics)
  if (subtypes.length === 0) return false
  const requestedSubtypes = subtype.trim().split(/\s+/)
  return subtypes.some((item) => item.toLocaleLowerCase('en') === subtype.toLocaleLowerCase('en'))
    || (requestedSubtypes.length > 1
      && subtypes.some((_, startIndex) => requestedSubtypes.every((item, offset) =>
        subtypes[startIndex + offset]?.toLocaleLowerCase('en') === item.toLocaleLowerCase('en'))))
}

// RV45: only its creature types: the Forest of an animated land or the Equipment of an artifact creature is a subtype of its
// other card type (205.3d, 205.3m).
export function getCreatureTypes(card, characteristics) {
  const typeLine = characteristics?.typeLine ?? card?.type_line ?? ''
  const cardTypes = String(typeLine).split(/\s+[—-]\s+/, 1)[0].split(/\s+/)
  return getCreatureSubtypes(card, characteristics).filter((subtype) => !noncreatureSubtypeFitsCardTypes(subtype, cardTypes))
}

// The card has every creature type (changeling, or an effect that says so: `allCreatureTypes` of its characteristics, 702.73a).
// With `characteristics`, a changeling that lost its abilities still has them (layer 4 before layer 6), not one given other types.
export function hasEveryCreatureType(card, characteristics = undefined) {
  if (characteristics) {
    return characteristics.allCreatureTypes === true || (hasChangeling(card) && characteristics.creatureTypesReplaced !== true)
      || (characteristics.keywords ?? []).some((keyword) => /^changeling$/i.test(keyword))
  }
  return card?.allCreatureTypes === true || (hasChangeling(card) && getCreatureSubtypes(card).length > 0)
}

// Each card by its current type line, with `keywords` and `allCreatureTypes` of its characteristics when the caller derived them.
export function sharesCreatureType(firstCard, secondCard) {
  const firstSubtypes = getCreatureTypes(firstCard)
  const secondSubtypes = getCreatureTypes(secondCard)
  const firstHasAll = hasEveryCreatureType(firstCard)
  const secondHasAll = hasEveryCreatureType(secondCard)
  if (firstHasAll || secondHasAll) {
    return (firstHasAll || firstSubtypes.length > 0) && (secondHasAll || secondSubtypes.length > 0)
  }
  const secondTypes = new Set(secondSubtypes.map((subtype) => subtype.toLocaleLowerCase('en')))
  return firstSubtypes.some((subtype) => secondTypes.has(subtype.toLocaleLowerCase('en')))
}

// The permanent an effect's "for as long as <this> ..." is about. A source that left the battlefield and returned is a new object (400.7):
// `sourceExits` is how often it had left when the effect was made.
export function effectSourceEntry(seats, effect) {
  const entry = effect.sourceCardId ? findBattlefieldCard(seats, effect.sourceCardId) : null
  return entry && (effect.sourceExits === undefined || effect.sourceExits === (entry.card.battlefieldExits ?? 0)) ? entry : null
}

export function findEffectSource(seats, effect, turnState = null) {
  if (!isContinuousEffectStillActiveP64e(effect, seats)) return false
  if (effect.duration === 'whilePlaneActive') {
    if (!turnState) return true
    return Boolean(turnState.planechaseEnabled === true
      && Array.isArray(turnState.activePlanes)
      && turnState.activePlanes.some((plane) => plane?.id === effect.sourceCardId))
  }
  if (effect.duration === 'whileSourceAttachedToTarget') {
    return Boolean(effect.sourceCardId && effect.targetCardId
      && effectSourceEntry(seats, effect)?.card.attachedToCardId
        === effect.targetCardId)
  }
  if (effect.duration === 'whileAuraAttached') {
    return isAuraStillAttached(seats, effect.linkedAuraCardId, effect.linkedAuraExits, effect.targetCardId)
  }
  // TX5: an effect with a stated duration lasts that long, whether or not its
  // source is still on the battlefield (611.2a): "until your next turn", "until
  // end of combat" too.
  // RV36: "for as long as it has a counter of that type": judged on the affected permanent, not the source (611.2a).
  if (effect.duration === 'whileTargetHasCounter') {
    const affected = findBattlefieldCard(seats, effect.targetCardId)?.card
    return Boolean(affected && typeof effect.counterType === 'string' && getCounterAmount(affected, effect.counterType) > 0)
  }
  if (!effect.sourceCardId || ['permanent', 'untilEndOfTurn', 'untilControllerNextTurn', 'untilEndOfCombat', 'untilSourceCastFromExile', 'untilYourNextUpkeep', 'untilEndOfYourNextUpkeep'].includes(effect.duration)) return true
  // MY3: "for as long as <this> remains tapped": only while the source is a tapped permanent.
  if (effect.duration === 'whileSourceTapped') return effectSourceEntry(seats, effect)?.card.rotation === 90
  // O21E: "for as long as you control <this>": the source is on the battlefield under the controller the effect was made for.
  if (effect.duration === 'whileYouControlSource') return effectSourceEntry(seats, effect)?.seat.id === effect.sourceControllerSeatId
  // A5B: graveyard-zone static ("as long as this card is in your graveyard").
  if (effect.duration === 'whileSourceInGraveyard') {
    const owner = seats.find((seat) => seat.id === effect.controllerSeatId)
    return Boolean((owner?.graveyardCards ?? []).some((card) => card.id === effect.sourceCardId))
  }
  return Boolean(effectSourceEntry(seats, effect))
}

export function effectLayer(effect) {
  return typeof effect.layer === 'string'
    ? CHARACTERISTIC_LAYERS[effect.layer] ?? Number.POSITIVE_INFINITY
    : Number.isFinite(effect.layer) ? effect.layer : Number.POSITIVE_INFINITY
}

function scalingBonusQuantity(scaling, factor) {
  if (!scaling || typeof scaling !== 'object' || !Number.isSafeInteger(factor) || factor === 0) return undefined
  let base = null
  if (scaling.per === 'land-you-control') {
    base = { count: { types: ['Land'], controller: 'you' } }
  } else if (scaling.per === 'instant-or-sorcery-in-controller-graveyard') {
    base = { graveyardCount: { players: 'you', where: { anyTypes: ['Instant', 'Sorcery'] } } }
  } else if (scaling.per === 'creature-subtype-you-control' && typeof scaling.subtype === 'string') {
    base = { count: { types: ['Creature'], subtype: scaling.subtype, controller: 'you' } }
  } else if (scaling.per === 'artifact-you-control') {
    base = { count: { types: ['Artifact'], controller: 'you' } }
  } else if (scaling.per === 'creature-you-control') {
    base = { count: { types: ['Creature'], controller: 'you' } }
  } else if (scaling.per === 'enchantment-you-control') {
    base = { count: { types: ['Enchantment'], controller: 'you' } }
  }
  if (!base) return undefined
  return factor === 1 ? base : { times: [base, factor] }
}

export function scalingBonusContinuousEffects(card, definition, power = card?.power, toughness = card?.toughness) {
  const scaling = definition?.scalingBonus
  if (!scaling || typeof scaling !== 'object') return []
  if (/\b(?:Equipment|Aura|Fortification)\b/i.test(card?.type_line ?? '')) return []
  if ((definition?.continuousEffects ?? []).some((e) =>
    e?.operation?.type === 'setPowerToughnessBy' || e?.operation?.type === 'modifyPowerToughnessBy')) {
    return []
  }
  const starPower = typeof power === 'string' && power.includes('*')
  const starToughness = typeof toughness === 'string' && toughness.includes('*')
  const powerQty = scalingBonusQuantity(scaling, scaling.power)
  const toughnessQty = scalingBonusQuantity(scaling, scaling.toughness)
  if (starPower || starToughness) {
    if ((starPower && !powerQty) && (starToughness && !toughnessQty)) return []
    return [{
      targetSelector: 'sourcePermanent',
      layer: 'powerToughnessCda',
      operation: {
        type: 'setPowerToughnessBy',
        ...(starPower && powerQty ? { power: powerQty } : {}),
        ...(starToughness && toughnessQty ? { toughness: toughnessQty } : {}),
      },
    }]
  }
  if (!powerQty && !toughnessQty) return []
  return [{
    targetSelector: 'sourcePermanent',
    layer: 'powerToughnessModify',
    operation: {
      type: 'modifyPowerToughnessBy',
      ...(powerQty ? { power: powerQty } : {}),
      ...(toughnessQty ? { toughness: toughnessQty } : {}),
    },
  }]
}

// CD2: the characteristic-defining power and toughness of a card whose printed
// power or toughness has a * (604.3; they work in every zone).
export function characteristicDefiningEffects(card, power, toughness) {
  if (!state.characteristicDefinitionOf || ![power, toughness].some((value) => typeof value === 'string' && value.includes('*'))) return []
  const definition = state.characteristicDefinitionOf(card)
  const explicit = (definition?.continuousEffects ?? []).filter((effect) => effect.operation?.type === 'setPowerToughnessBy')
  if (explicit.length > 0) return explicit
  return scalingBonusContinuousEffects(card, definition, power, toughness)
    .filter((effect) => effect.operation?.type === 'setPowerToughnessBy')
}

// The player a card off the battlefield belongs to: a spell's controller, or the
// player whose zone it is in (604.3: "you" is its owner there).
export function offBattlefieldSeatId(card, seats, turnState) {
  const spell = (turnState.stack ?? []).find((item) => item.sourceCardId === card.id && item.cardSnapshot?.id === card.id)
  if (Number.isSafeInteger(spell?.controllerSeatId) && spell.kind !== 'triggered' && spell.kind !== 'activated') return spell.controllerSeatId
  const holder = seats.find((seat) => ['graveyardCards', 'handCards', 'exileCards', 'mainDeck', 'commandZoneCards']
    .some((zone) => (seat[zone] ?? []).some((item) => item.id === card.id)))
  return holder?.id ?? card.ownerSeatId
}

function isEngineStatic(effect) {
  return Boolean(effect.affected) || Boolean(effect.when) || effect.operation?.type === 'modifyPowerToughnessBy'
}

// CD2: a count reads characteristic-defining sizes (a static counting power sees a
// creature's defined power), and a defining count sees what other statics make of
// the objects below layer 7 (a land that is a Swamp). Defined sizes are not read
// while one is being evaluated (state.cdaEvaluating), so counts can't recurse.
export const isDefiningSize = (effect) => effect.operation?.type === 'setPowerToughnessBy'
const belowPowerToughness = (effect) => ['copy', 'control', 'text', 'type', 'color', 'ability'].includes(effect.layer)
export const readsStaticNonCda = (entry) => !isEngineStatic(entry) || isDefiningSize(entry)
export const readsStaticCda = (entry) => !isEngineStatic(entry) || isDefiningSize(entry) || belowPowerToughness(entry)

export function engineStaticContext(effect, continuousEffects, seats, turnState) {
  const cda = isDefiningSize(effect)
  const cachedTurnState = typeof state.getStaticTurnState === 'function'
    ? state.getStaticTurnState(seats, turnState, continuousEffects, cda)
    : null
  const nextTurnState = cachedTurnState
    ?? { ...turnState, continuousEffects: continuousEffects.filter(cda ? readsStaticCda : readsStaticNonCda) }
  return {
    seats,
    turnState: nextTurnState,
    stackObject: { controllerSeatId: effect.controllerSeatId, sourceCardId: effect.sourceCardId },
    bindings: {},
    subject: null,
  }
}

// SX6: evaluate an engine quantity for a permanent's static ability (a
// counted cost reduction); 0 if the engine is not loaded or the value isn't a
// positive integer.
// `sourceCard`: the source where it isn't on the battlefield yet (entry counters).
export function evaluateSourceQuantity(quantity, seats, turnState, controllerSeatId, sourceCardId, sourceCard) {
  if (!state.engineStatics.evaluateQuantity) return 0
  const value = state.engineStatics.evaluateQuantity({ seats, turnState, stackObject: { controllerSeatId, sourceCardId,
    ...(sourceCard ? { cardSnapshot: sourceCard } : {}) },
    bindings: {}, subject: null }, quantity)
  return Number.isSafeInteger(value) && value > 0 ? value : 0
}

// Evaluate an engine condition for a permanent's ability outside a resolving
// stack object (a trigger's "if" when it fires). False if the engine is not
// loaded.
// `bindings`: values of the triggering event (RW3).
export function evaluateSourceCondition(condition, seats, turnState, controllerSeatId, sourceCardId, bindings = {}) {
  if (!state.engineStatics.evaluateCondition) return false
  return state.engineStatics.evaluateCondition({ seats, turnState, stackObject: { controllerSeatId, sourceCardId },
    bindings, subject: null }, condition) === true
}

export function chosenOperation(effect, seats) {
  const source = findBattlefieldCard(seats, effect.sourceCardId)?.card
  const color = CHOSEN_COLORS[source?.chosenManaColor]
  const { what } = effect.operation
  if (what === 'setColor') return color ? { type: 'setColors', colors: [color[0]] } : null
  if (what === 'protection') return color ? { type: 'addKeywords', keywords: [`Protection from ${color[1]}`] } : null
  // A12: "has landwalk of the chosen type" (a land type chosen as the source entered; combat-legality.mjs landwalkQualities).
  if (what === 'landwalk') return typeof source?.chosenOption === 'string' ? { type: 'addKeywords', keywords: [`${source.chosenOption}walk`] } : null
  const type = what === 'addCreatureType' ? source?.chosenCreatureType : source?.chosenOption
  if (typeof type !== 'string') return null
  return what === 'setBasicLandType' ? { type: 'setBasicLandSubtype', subtype: type } : { type: 'addSubtype', subtype: type }
}

// Effects that remove a permanent's abilities: "loses all abilities"
// (layer 6) and setting a land's basic land type (layer 4, rule 305.7).
export function isAbilityRemoval(effect) {
  return ['removeAllAbilities', 'setBasicLandSubtype'].includes(effect?.operation?.type)
    || effect?.operation?.type === 'fromSourceChoice' && effect.operation.what === 'setBasicLandType'
}

// "Can block an additional creature each combat": each such effect adds one
// (CB2); additionalBlockCount is set only from the second one on.
export function allowAdditionalBlock(derived, count = 1) {
  const add = Number.isSafeInteger(count) && count >= 1 ? count : 1
  if (derived.canBlockAdditional === true) derived.additionalBlockCount = (derived.additionalBlockCount ?? 1) + add
  else {
    derived.canBlockAdditional = true
    if (add > 1) derived.additionalBlockCount = add
  }
}

// How many attackers the creature can block (509.1a, CB2); MZ4: "can block
// any number of creatures".
export function maximumBlockCount(derived) {
  if (derived?.canBlockAnyNumber === true) return Number.POSITIVE_INFINITY
  return derived?.canBlockAdditional === true ? 1 + (derived.additionalBlockCount ?? 1) : 1
}
