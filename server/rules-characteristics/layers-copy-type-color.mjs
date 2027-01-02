import { craftMaterialsOf } from '../engine/craft.mjs'
import { landHasRule } from '../engine/card-definition.mjs'
import {
  collectCraftedKeywordsAndProtections,
  collectGraveyardSharedKeywords,
  computeCraftedTotalPower,
} from '../engine/domains/combat-statics.mjs'
import { applyShapeshifterCda } from '../engine/domains/choices-and-players.mjs'
import {
  activeTextChangeEffects,
  applyTextChangesToKeywords,
  applyTextChangesToTypeLine,
  getActiveTextBoxExchange,
} from '../engine/domains/layers-and-text.mjs'
import { getBellBorcaNotedPower } from '../engine/domains/turn-event-tracking.mjs'
import { getTopGraveyardCreatureForShapeshifter } from '../engine/domains/zone-and-target-rules.mjs'
import {
  ALL_LAND_TYPE_SET,
  applyAllLandTypes,
  applyBasicLandSubtypes,
  applyLoseAllLandTypes,
  applySupertypeChange,
} from '../engine/layer-helpers.mjs'
import { NONCREATURE_SUBTYPES, noncreatureSubtypeFitsCardTypes, printedColors, subtypeFamilyOf } from '../engine/object-characteristics.mjs'
import { hasPlayerEffect } from '../rules-state/player-effects.mjs'
import { ringBearerSeatId } from '../rules-state/ring-tempts.mjs'
import { getCounterAmount } from '../rules-state/rules-counters.mjs'
import { withOwnProtections, withoutCatalogHexproofOfHexproofFrom } from './layer-abilities.mjs'
import {
  characteristicDefiningEffects,
  engineStaticContext,
  findBattlefieldCard,
  getLandRulesDefinition,
  hasCreatureSubtype,
  isCreature,
  numericValue,
  offBattlefieldSeatId,
  state,
} from './shared.mjs'

function getLevelState(card) {
  const oracleText = typeof card.oracle_text === 'string' ? card.oracle_text : ''
  const sections = []
  let current
  for (const line of oracleText.split(/\r?\n/)) {
    const match = line.match(/^\s*LEVEL\s+(\d+)(?:\s*-\s*(\d+)|\s*\+)\s*$/i)
    if (match) {
      current = {
        minimum: Number(match[1]),
        maximum: match[2] ? Number(match[2]) : null,
        lines: [],
      }
      sections.push(current)
    } else if (current) {
      current.lines.push(line)
    }
  }
  if (sections.length === 0) return null
  const counterCount = Number.isSafeInteger(card.levelCounters) && card.levelCounters >= 0
    ? card.levelCounters
    : 0
  const activeSection = sections.find((section) =>
    counterCount >= section.minimum
    && (section.maximum === null || counterCount <= section.maximum))
  const getStats = (section) => section?.lines
    .map((line) => line.match(/^\s*(-?\d+)\s*\/\s*(-?\d+)\s*$/))
    .find(Boolean)
  const stats = getStats(activeSection)
  const allLevelText = sections.flatMap((section) => section.lines).join('\n')
  const activeText = activeSection?.lines.join('\n') ?? ''
  const containsKeyword = (text, keyword) =>
    new RegExp(`(^|[^\\p{L}])${keyword.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^\\p{L}])`, 'iu')
      .test(text)
  const keywords = Array.isArray(card.keywords) ? card.keywords : []
  return {
    power: stats ? Number(stats[1]) : null,
    toughness: stats ? Number(stats[2]) : null,
    allKeywords: new Set(keywords
      .filter((keyword) => containsKeyword(allLevelText, keyword))
      .map((keyword) => keyword.toLocaleLowerCase('en'))),
    activeKeywords: new Set(keywords
      .filter((keyword) => containsKeyword(activeText, keyword))
      .map((keyword) => keyword.toLocaleLowerCase('en'))),
  }
}

export function initializeDerivedCharacteristics(ctx) {
  const { card, continuousEffects, seats, turnState, options, deriveCardCharacteristics, getKeywordValue } = ctx
  const faceDownMorph = card.isMorphedFaceDown === true || card.isDisguisedFaceDown === true
    || card.isCloakedFaceDown === true || card.isManifestedFaceDown === true
    || card.isIllusionaryMaskFaceDown === true || card.isArtifactCreature55FaceDown === true
  const faceDownCyberman = faceDownMorph && card.isCybershipCybermanFaceDown === true
  const faceDownHorror = faceDownMorph && card.isHorrorFaceDown === true
  const faceDownForest = faceDownMorph && card.isForestLandFaceDown === true
  const faceDownMagar = faceDownMorph && card.isMagarFaceDown === true
  const faceDownArtifact55 = faceDownMorph && card.isArtifactCreature55FaceDown === true
  const faceIndex = Number.isSafeInteger(card.specializeFaceIndex)
    ? card.specializeFaceIndex
    : card.isTransformed === true ? 1 : 0
  const activeFace = Array.isArray(card.card_faces) && faceIndex >= 0 && faceIndex < card.card_faces.length
    ? card.card_faces[faceIndex]
    : null
  const printedTypeLines = (card.type_line ?? '').split('//').map((value) => value.trim())
  let typeLine = activeFace?.type_line
    ?? printedTypeLines[faceIndex]
    ?? printedTypeLines[0]
    ?? ''
  if (Number.isSafeInteger(card.mireCounters) && card.mireCounters > 0
    && /\bLand\b/i.test(typeLine)) {
    const [cardTypes, subtypeLine = ''] = typeLine.split(/\s+[—-]\s+/, 2)
    const subtypes = subtypeLine.split(/\s+/).filter(Boolean)
    if (!subtypes.some((subtype) => subtype.toLocaleLowerCase('en') === 'swamp')) {
      subtypes.push('Swamp')
    }
    typeLine = `${cardTypes} — ${subtypes.join(' ')}`
  }
  const monumentAnimated = card.monumentToPerfectionAnimated === true
  if (monumentAnimated) typeLine = 'Artifact Creature — Phyrexian Construct'
  const permanentSubtypes = Array.isArray(card.permanentSubtypes)
    ? card.permanentSubtypes.filter((subtype) =>
      typeof subtype === 'string' && /^[A-Za-z][A-Za-z'-]{0,31}$/.test(subtype))
    : []
  if (permanentSubtypes.length > 0) {
    const [cardTypes, subtypeLine = ''] = typeLine.split(/\s+[—-]\s+/, 2)
    const subtypes = subtypeLine.split(/\s+/).filter(Boolean)
    for (const subtype of permanentSubtypes) {
      if (!subtypes.some((item) =>
        item.toLocaleLowerCase('en') === subtype.toLocaleLowerCase('en'))) {
        subtypes.push(subtype)
      }
    }
    typeLine = `${cardTypes} — ${subtypes.join(' ')}`
  }
  if (!faceDownMorph && landHasRule(getLandRulesDefinition(card), 'everyNonbasicLandType')) {
    const [types, subtypeLine = ''] = typeLine.split(/\s+[—-]\s+/, 2)
    const subtypes = new Set(subtypeLine.split(/\s+/).filter(Boolean))
    for (const subtype of [
      'Cave', 'Desert', 'Gate', 'Lair', 'Locus', 'Mine', 'Power-Plant', 'Sphere', 'Tower', "Urza's",
    ]) subtypes.add(subtype)
    typeLine = `${types} — ${[...subtypes].join(' ')}`
  }
  const faceKeywords = withOwnProtections(withoutCatalogHexproofOfHexproofFrom(Array.isArray(activeFace?.keywords)
    ? activeFace.keywords
    : Array.isArray(card.keywords) ? card.keywords : [], activeFace?.oracle_text ?? card.oracle_text),
  activeFace?.oracle_text ?? card.oracle_text, activeFace?.type_line ?? card.type_line)
  const mergedComponents = [
    ...(Array.isArray(card.mutateStack) ? card.mutateStack : []),
    ...(Array.isArray(card.augmentStack) ? card.augmentStack : []),
  ]
  const printedKeywords = monumentAnimated ? ['Indestructible', 'Toxic'] : mergedComponents.length > 0
    ? [...new Set([
      ...faceKeywords,
      ...mergedComponents.flatMap((component) =>
        (Array.isArray(component.keywords) ? component.keywords : [])
          .filter((keyword) => keyword.toLocaleLowerCase('en') !== 'augment')),
    ])]
    : faceKeywords
  const plusOneCounters = Number.isSafeInteger(card.plusOneCounters) ? card.plusOneCounters : 0
  const minusOneCounters = Number.isSafeInteger(card.minusOneCounters) ? card.minusOneCounters : 0
  ctx.counterModifier = plusOneCounters - minusOneCounters
  const levelState = getLevelState(card)
  const power = faceDownForest ? null : faceDownArtifact55 ? 5 : faceDownMagar ? 3 : faceDownMorph ? 2 : levelState?.power
    ?? (/^-?\d+$/.test(activeFace?.power ?? card.power ?? '')
      ? Number(activeFace?.power ?? card.power)
      : null)
  const toughness = faceDownForest ? null : faceDownArtifact55 ? 5 : faceDownMagar ? 3 : faceDownMorph ? 2 : levelState?.toughness
    ?? (/^-?\d+$/.test(activeFace?.toughness ?? card.toughness ?? '')
      ? Number(activeFace?.toughness ?? card.toughness)
      : null)
  // CD2: until its ability sets it (or with its ability lost), * is 0 (613.4a, 208.2a).
  const definingEffects = faceDownMorph ? [] : characteristicDefiningEffects(card, activeFace?.power ?? card.power, activeFace?.toughness ?? card.toughness)
  const augmentPowerBonus = (card.augmentStack ?? []).reduce((total, component) =>
    total + (/^[+-]\d+$/.test(component.power ?? '') ? Number(component.power) : 0), 0)
  const augmentToughnessBonus = (card.augmentStack ?? []).reduce((total, component) =>
    total + (/^[+-]\d+$/.test(component.toughness ?? '') ? Number(component.toughness) : 0), 0)
  const keywords = faceDownMorph
    ? (card.isDisguisedFaceDown === true || card.isCloakedFaceDown === true ? ['Ward'] : [])
    : levelState
      ? printedKeywords.filter((keyword) =>
        !levelState.allKeywords.has(keyword.toLocaleLowerCase('en'))
        || levelState.activeKeywords.has(keyword.toLocaleLowerCase('en')))
      : [...printedKeywords]
  if (landHasRule(getLandRulesDefinition(card), 'cantBeBlocked')
    && !keywords.some((keyword) => keyword.toLocaleLowerCase('en') === "can't be blocked")) {
    keywords.push("Can't be blocked")
  }
  if (Number.isSafeInteger(card.landGrantedFirebendingUntilEndOfTurn)
    && card.landGrantedFirebendingUntilEndOfTurn > 0
    && /\bCreature\b/i.test(typeLine)
    && !keywords.some((keyword) => keyword.toLocaleLowerCase('en') === 'firebending')) {
    keywords.push('Firebending')
  }
  const battlefieldController = ctx.battlefieldIndex
    ? ctx.battlefieldIndex.seatByCardId.get(card.id)
    : seats.find((seat) => (seat.battlefieldCards ?? []).some((permanent) => permanent.id === card.id))
  ctx.battlefieldController = battlefieldController
  // RG1: the Ring emblem's first ability (ring-tempts.mjs).
  if (ringBearerSeatId(seats, turnState, card.id) !== undefined) {
    const [cardTypes, subtypeLine = ''] = typeLine.split(/\s+[—-]\s+/, 2)
    if (!/\bLegendary\b/i.test(cardTypes)) {
      typeLine = `Legendary ${cardTypes} — ${subtypeLine}`.trim()
    }
    if (!keywords.some((keyword) => keyword.toLocaleLowerCase('en') === 'ring-bearer')) {
      keywords.push('Ring-bearer')
    }
  }
  const artifactCountBonus = card.dynamicPowerToughness === 'artifactCount'
    && options.skipDynamicPowerToughness !== true
    ? (battlefieldController?.battlefieldCards ?? []).filter((permanent) =>
      /\bArtifact\b/i.test(deriveCardCharacteristics(
        permanent,
        continuousEffects,
        seats,
        turnState,
        { skipDynamicPowerToughness: true },
      ).typeLine)).length
    : 0
  if (battlefieldController
    && (card.landManaGrantedHasteUntilEndOfTurn === true
      || card.sokenzanHasteUntilTurnEnd === true
      || hasPlayerEffect(turnState, 'controlledCreaturesHaveHaste', battlefieldController.id))
    && isCreature(card, { typeLine })) {
    keywords.push('Haste')
  }
  const activeExchange = !faceDownMorph ? getActiveTextBoxExchange(card, seats) : null
  const activeTextChanges = !faceDownMorph ? activeTextChangeEffects(card, turnState) : []
  const effectiveKeywords = activeExchange && Array.isArray(activeExchange.snapshot?.keywords)
    ? [...activeExchange.snapshot.keywords]
    : keywords
  const textChangedKeywords = activeTextChanges.length > 0
    ? applyTextChangesToKeywords(effectiveKeywords, activeTextChanges)
    : effectiveKeywords
  const textChangedTypeLine = activeTextChanges.length > 0
    ? applyTextChangesToTypeLine(typeLine, activeTextChanges)
    : typeLine
  const derived = {
    name: faceDownMorph ? '' : card.name,
    power: monumentAnimated ? 9 + augmentPowerBonus + (numericValue(card.powerModifier) ?? 0)
      + (numericValue(card.enlistPowerBonus) ?? 0) : power === null ? null : power
      + artifactCountBonus
      + augmentPowerBonus
      + (numericValue(card.powerModifier) ?? 0)
      + (numericValue(card.enlistPowerBonus) ?? 0),
    toughness: monumentAnimated ? 9 + augmentToughnessBonus + (numericValue(card.toughnessModifier) ?? 0)
      : toughness === null ? null : toughness
      + artifactCountBonus
      + augmentToughnessBonus
      + (numericValue(card.toughnessModifier) ?? 0),
    keywords: textChangedKeywords,
    typeLine: faceDownForest ? 'Land — Forest' : faceDownArtifact55 ? 'Artifact Creature' : faceDownCyberman ? 'Artifact Creature — Cyberman' : faceDownHorror ? 'Creature — Horror' : faceDownMorph ? 'Creature' : textChangedTypeLine,
    allCreatureTypes: false,
    doesNotUntap: false,
    colors: printedColors(card, activeFace, { faceDown: faceDownMorph, keywords: textChangedKeywords, seats }),
    canBlockAdditional: false,
  }
  ctx.derived = derived
  // A3B: the base power and toughness (613.4b): the printed numbers until a "has base power and toughness" effect sets them.
  // Not enumerable: it is read by the `basePowerToughness` filter and stays out of copies and snapshots of the characteristics.
  Object.defineProperty(derived, 'basePower', { value: power, writable: true, enumerable: false })
  Object.defineProperty(derived, 'baseToughness', { value: toughness, writable: true, enumerable: false })
  // RV42: each grant of flanking, provoke, myriad or renown is an instance of its own that triggers separately
  // (keyword-counters.mjs keywordInstances): the granted numbers (null without one) by keyword. Not enumerable, as above.
  Object.defineProperty(derived, 'grantedKeywordInstances', { value: {}, writable: true, enumerable: false })
  const cardController = battlefieldController
  ctx.cardController = cardController
  if (definingEffects.length > 0) {
    const starless = (value) => Number(/\d+/.exec(value ?? '')?.[0] ?? 0)
    if (derived.power === null) derived.power = starless(activeFace?.power ?? card.power) + (numericValue(card.powerModifier) ?? 0)
    if (derived.toughness === null) derived.toughness = starless(activeFace?.toughness ?? card.toughness) + (numericValue(card.toughnessModifier) ?? 0)
    const seatId = cardController ? undefined : offBattlefieldSeatId(card, seats, turnState)
    if (!cardController && state.engineStatics.evaluateQuantity && Number.isSafeInteger(seatId)
      && options.skipDynamicPowerToughness !== true && state.cdaEvaluating.size === 0) {
      state.cdaEvaluating.add(card.id)
      try {
        for (const effect of definingEffects) {
          const staticCtx = engineStaticContext({ ...effect, controllerSeatId: seatId, sourceCardId: card.id }, continuousEffects, seats, turnState)
          staticCtx.stackObject.cardSnapshot = card
          if (effect.operation.power !== undefined) derived.power = Math.max(0, state.engineStatics.evaluateQuantity(staticCtx, effect.operation.power))
          if (effect.operation.toughness !== undefined) derived.toughness = Math.max(0, state.engineStatics.evaluateQuantity(staticCtx, effect.operation.toughness))
        }
      } finally {
        state.cdaEvaluating.delete(card.id)
      }
    }
  }
  const cardGraveyardOwner = seats.find((seat) =>
    (seat.graveyardCards ?? []).some((graveyardCard) => graveyardCard.id === card.id))
  ctx.cardGraveyardOwner = cardGraveyardOwner
  const cardHasRuleLookup = state.cardHasRuleLookup
  if (cardHasRuleLookup?.(card, 'powerEqualsControlledArtifactCount') === true && cardController) {
    derived.power = (cardController.battlefieldCards ?? []).filter((permanent) =>
      /\bArtifact\b/i.test((permanent.type_line ?? '').split(/\s+[—-]/, 1)[0])).length
  }
  if (card.power === '*' && cardController && cardHasRuleLookup?.(card, 'bellBorcaNotedPower') === true) {
    derived.power = getBellBorcaNotedPower(card, turnState)
  }
  // P6.4D (Wretched Bonemass): O(1) guard on craftedExits before scanning craft materials.
  if (Number.isSafeInteger(card.craftedExits) && (card.battlefieldExits ?? 0) === card.craftedExits) {
    if (cardHasRuleLookup?.(card, 'craftedTotalPowerCda') === true) {
      const totalP = computeCraftedTotalPower(seats, card, craftMaterialsOf)
      derived.power = totalP
      derived.toughness = totalP
      derived.basePower = totalP
      derived.baseToughness = totalP
    }
    if (cardHasRuleLookup?.(card, 'craftedKeywordSharing') === true) {
      const { keywords: craftedKws, protections } = collectCraftedKeywordsAndProtections(seats, card, craftMaterialsOf)
      for (const kw of craftedKws) {
        if (!derived.keywords.some((k) => String(k).toLowerCase() === kw.toLowerCase())) derived.keywords.push(kw)
      }
      if (protections.length > 0) {
        derived.protections = [...new Set([...(derived.protections ?? []), ...protections])]
      }
    }
  }
  // P6.4D (Cairn Wanderer): O(1) guard — only scans graveyards when this card itself has graveyardKeywordSharing.
  if (cardController && cardHasRuleLookup?.(card, 'graveyardKeywordSharing') === true) {
    const { keywords: gyKws, protections } = collectGraveyardSharedKeywords(seats)
    for (const kw of gyKws) {
      if (!derived.keywords.some((k) => String(k).toLowerCase() === kw.toLowerCase())) derived.keywords.push(kw)
    }
    if (protections.length > 0) {
      derived.protections = [...new Set([...(derived.protections ?? []), ...protections])]
    }
  }
  applyShapeshifterCda(card, derived, cardHasRuleLookup)
  if (cardHasRuleLookup?.(card, 'cantBeBlockedByPowerTwoOrLess') === true) derived.cantBeBlockedByPowerAtMost = 2
  if (cardHasRuleLookup?.(card, 'protectionFromManaValueThreeOrLess') === true) derived.protectionFromManaValueAtMost = 3
  if (cardHasRuleLookup?.(card, 'becomesCreatureWithThreeFireCounters') === true && getCounterAmount(card, 'fire') >= 3
    && !/\bCreature\b/i.test(derived.typeLine)) {
    const [cardTypes, subtypeLine = ''] = derived.typeLine.split(/\s+[—-]\s+/, 2)
    derived.typeLine = `${cardTypes} Creature${subtypeLine ? ` — ${subtypeLine}` : ''}`
  }
  if (card.isBestowed === true && card.attachedToCardId) {
    // BE1: it is an Aura enchantment, not a creature (702.103b); its supertypes stay.
    const supertypes = derived.typeLine.split(/\s+[—-]\s+/, 1)[0].split(/\s+/).filter((type) => ['Legendary', 'Snow'].includes(type))
    derived.typeLine = [...supertypes, 'Enchantment — Aura'].join(' ')
  }
  if (card.attachedToCardId && card.keywords?.some((keyword) =>
    typeof keyword === 'string' && keyword.toLocaleLowerCase('en') === 'reconfigure')) {
    derived.typeLine = derived.typeLine.replace(/\bCreature\b/i, '').replace(/\s{2,}/g, ' ').trim()
  }
  if (card.sokenzanHasteUntilTurnEnd === true
    || card.riotHasteUntilTurnEnd === true
    || card.blitzHasteUntilTurnEnd === true
    || card.dashHasteUntilTurnEnd === true) {
    if (!derived.keywords.some((keyword) => keyword.toLocaleLowerCase('en') === 'haste')) {
      derived.keywords.push('Haste')
    }
  }
  if (turnState.activeSeatId === cardController?.id
    && keywords.some((keyword) => keyword.toLocaleLowerCase('en') === 'living metal')
    && /\bArtifact\b/i.test(derived.typeLine)
    && /\bVehicle\b/i.test(derived.typeLine)
    && !/\bCreature\b/i.test(derived.typeLine)) {
    const [cardTypes, subtypeLine] = derived.typeLine.split(/\s+[—-]\s+/, 2)
    derived.typeLine = `${cardTypes} Creature${subtypeLine ? ` — ${subtypeLine}` : ''}`
  }
  if ((card.isCrewedThisTurn === true || card.isPermanentlyAnimatedVehicle === true)
    && !/\bCreature\b/i.test(derived.typeLine)) {
    const [cardTypes, subtypeLine] = derived.typeLine.split(/\s+[—-]\s+/, 2)
    derived.typeLine = `${cardTypes} Creature${subtypeLine ? ` — ${subtypeLine}` : ''}`
  }
  if (cardHasRuleLookup?.(card, 'becomesCreatureDuringYourTurnWithArmy') === true && cardController
    && turnState.activeSeatId === cardController.id
    && (cardController.battlefieldCards ?? []).some((permanent) => hasCreatureSubtype(permanent, 'Army'))
    && !/\bCreature\b/i.test(derived.typeLine)) {
    const [cardTypes, subtypeLine] = derived.typeLine.split(/\s+[—-]\s+/, 2)
    derived.typeLine = `${cardTypes} Creature${subtypeLine ? ` — ${subtypeLine}` : ''}`
  }
  if (cardHasRuleLookup?.(card, 'becomesCreatureDuringOpponentsTurns') === true && cardController
    && turnState.activeSeatId !== cardController.id
    && !/\bCreature\b/i.test(derived.typeLine)) {
    const [cardTypes, subtypeLine] = derived.typeLine.split(/\s+[—-]\s+/, 2)
    derived.typeLine = `${cardTypes} Creature${subtypeLine ? ` — ${subtypeLine}` : ''}`
  }
  const cardControllerSeatId = battlefieldController?.id
  if (!ctx.battlefieldIndex || ctx.battlefieldIndex.hasLifecraftEngine) {
    for (const engineController of seats) {
      if (engineController.id !== cardControllerSeatId) continue
      for (const lifecraftEngine of engineController.battlefieldCards ?? []) {
        if (cardHasRuleLookup?.(lifecraftEngine, 'vehiclesAreChosenCreatureType') !== true
          || lifecraftEngine.id === card.id
          || typeof lifecraftEngine.chosenCreatureType !== 'string') continue
        const [cardTypes] = derived.typeLine.split(/\s+[—-]\s+/, 2)
        const chosenType = lifecraftEngine.chosenCreatureType
        const currentSubtypeLine = derived.typeLine.split(/\s+[—-]\s+/, 2)[1] ?? ''
        if (/\bVehicle\b/i.test(currentSubtypeLine) && /\bCreature\b/i.test(cardTypes)
          && !currentSubtypeLine.split(/\s+/).some((subtype) =>
            subtype.toLocaleLowerCase('en') === chosenType.toLocaleLowerCase('en'))) {
          derived.typeLine = `${cardTypes} — ${[...currentSubtypeLine.split(/\s+/), chosenType].join(' ')}`
        }
        const derivedSubtypeLine = derived.typeLine.split(/\s+[—-]\s+/, 2)[1] ?? ''
        const chosenSubtype = derivedSubtypeLine.split(/\s+/).some((subtype) =>
          subtype.toLocaleLowerCase('en') === chosenType.toLocaleLowerCase('en'))
        if (chosenSubtype && /\bCreature\b/i.test(cardTypes)) {
          if (Number.isSafeInteger(derived.power)) derived.power += 1
          if (Number.isSafeInteger(derived.toughness)) derived.toughness += 1
        }
      }
    }
  }
  const stationValue = getKeywordValue(card, 'Station', seats, turnState)
  const hasCreatureStationReminder = /\bartifact creature at [1-9]\d*\+/i.test(String(card.oracle_text ?? ''))
  if (/\bSpacecraft\b/i.test(derived.typeLine)
    && (hasCreatureStationReminder || (derived.power !== null && derived.toughness !== null))
    && Number.isSafeInteger(stationValue)
    && stationValue > 0
    && Number.isSafeInteger(card.chargeCounters)
    && card.chargeCounters >= stationValue
    && !/\bCreature\b/i.test(derived.typeLine)) {
    const [cardTypes, subtypeLine] = derived.typeLine.split(/\s+[—-]\s+/, 2)
    derived.typeLine = `${cardTypes} Creature${subtypeLine ? ` — ${subtypeLine}` : ''}`
  }
  if (/\bSpacecraft\b/i.test(derived.typeLine)
    && Number.isSafeInteger(card.chargeCounters)) {
    const thresholdLines = [...String(card.oracle_text ?? '').matchAll(/^\s*([1-9]\d*)\+\s*\|\s*(.+)$/gm)]
    for (const [, thresholdText, abilityText] of thresholdLines) {
      if (card.chargeCounters < Number(thresholdText)
        || !/^[A-Za-z]+(?:\s*,\s*[A-Za-z]+)*$/.test(abilityText)) continue
      for (const keyword of abilityText.split(/\s*,\s*/)) {
        const existing = derived.keywords.find((item) =>
          item.toLocaleLowerCase('en') === keyword.toLocaleLowerCase('en'))
        if (!existing) derived.keywords.push(
          `${keyword[0].toLocaleUpperCase('en')}${keyword.slice(1).toLocaleLowerCase('en')}`)
      }
    }
  }
}

export function applyCopyTextTypeColorEffect(ctx, effect, operation) {
  const { card, seats, derived } = ctx
  if (operation.type === 'probeApplies') {
    Object.defineProperty(derived, 'probeApplied', { value: true, enumerable: false, configurable: true })
    return true
  }
  if (operation.type === 'copyCharacteristics') {
    derived.typeLine = operation.typeLine
    derived.power = operation.power
    derived.toughness = operation.toughness
    derived.basePower = operation.power
    derived.baseToughness = operation.toughness
    derived.colors = [...operation.colors]
    derived.keywords = [...operation.keywords]
    derived.allCreatureTypes = operation.allCreatureTypes === true
    return true
  }
  if (operation.type === 'copiesTopGraveyardCreatureText') {
    const topCreature = getTopGraveyardCreatureForShapeshifter(card, seats)
    if (topCreature) {
      const topFace = Array.isArray(topCreature.card_faces) && topCreature.card_faces.length > 0 ? topCreature.card_faces[0] : topCreature
      derived.name = topFace.name ?? topCreature.name ?? derived.name
      derived.typeLine = topFace.type_line ?? topCreature.type_line ?? derived.typeLine
      derived.colors = printedColors(topFace.colors ?? topCreature.colors, topFace.mana_cost ?? topCreature.mana_cost)
      const p = topFace.power ?? topCreature.power
      const t = topFace.toughness ?? topCreature.toughness
      derived.power = /^-?\d+$/.test(String(p ?? '')) ? Number(p) : 0
      derived.toughness = /^-?\d+$/.test(String(t ?? '')) ? Number(t) : 0
      derived.basePower = derived.power
      derived.baseToughness = derived.toughness
      derived.keywords = Array.isArray(topFace.keywords) ? [...topFace.keywords] : Array.isArray(topCreature.keywords) ? [...topCreature.keywords] : []
    }
    return true
  }
  if (operation.type === 'setName' && typeof operation.name === 'string') {
    // P6.3C: Layer 3 renaming effect ("named Vitu-Ghazi", "named Legitimate Businessperson", "named Mileva, the Stalwart").
    derived.name = operation.name
    return true
  }
  if (operation.type === 'addAllCreatureTypes') {
    derived.allCreatureTypes = true
    return true
  }
  if (operation.type === 'addCardType' && typeof operation.cardType === 'string') {
    const [cardTypes = '', subtypeLine] = derived.typeLine.split(/\s+[—-]\s+/, 2)
    const types = cardTypes.split(/\s+/).filter(Boolean)
    if (!types.some((type) =>
      type.toLocaleLowerCase('en') === operation.cardType.toLocaleLowerCase('en'))) {
      types.push(operation.cardType)
      derived.typeLine = `${types.join(' ')}${subtypeLine ? ` — ${subtypeLine}` : ''}`
    }
    return true
  }
  if (operation.type === 'addSupertype' || operation.type === 'removeSupertype') {
    applySupertypeChange(derived, operation)
    return true
  }
  if (operation.type === 'setBasicLandSubtypes') {
    applyBasicLandSubtypes(derived, operation.subtypes)
    return true
  }
  if (operation.type === 'loseAllLandTypes') {
    applyLoseAllLandTypes(derived)
    return true
  }
  if (operation.type === 'addAllLandTypes') {
    applyAllLandTypes(derived)
    return true
  }
  if (operation.type === 'setTypeLine' && typeof operation.typeLine === 'string') {
    derived.typeLine = operation.typeLine
    return true
  }
  if (operation.type === 'addLandSubtype'
    && typeof operation.subtype === 'string'
    && /\bLand\b/i.test(derived.typeLine)) {
    const [cardTypes, subtypeLine = ''] = derived.typeLine.split(/\s+[—-]\s+/, 2)
    const subtypes = subtypeLine.split(/\s+/).filter(Boolean)
    if (!subtypes.some((subtype) =>
      subtype.toLocaleLowerCase('en') === operation.subtype.toLocaleLowerCase('en'))) {
      subtypes.push(operation.subtype)
      derived.typeLine = `${cardTypes} — ${subtypes.join(' ')}`
    }
    return true
  }
  if (operation.type === 'addSubtype' && typeof operation.subtype === 'string') {
    const [cardTypes, subtypeLine = ''] = derived.typeLine.split(/\s+[—-]\s+/, 2)
    const subtypes = subtypeLine.split(/\s+/).filter(Boolean)
    if (!subtypes.some((subtype) =>
      subtype.toLocaleLowerCase('en') === operation.subtype.toLocaleLowerCase('en'))) {
      subtypes.push(operation.subtype)
      derived.typeLine = `${cardTypes} — ${subtypes.join(' ')}`
    }
    return true
  }
  if (operation.type === 'setBasicLandSubtype'
    && typeof operation.subtype === 'string'
    && /\bLand\b/i.test(derived.typeLine)) {
    const [cardTypes, subtypeLine = ''] = derived.typeLine.split(/\s+[—-]\s+/, 2)
    const subtypes = subtypeLine.split(/\s+/).filter((subtype) =>
      subtype && !ALL_LAND_TYPE_SET.has(subtype.toLocaleLowerCase('en')))
    subtypes.push(operation.subtype.trim())
    derived.typeLine = `${cardTypes} — ${[...new Set(subtypes)].join(' ')}`
    // 305.7: the land loses the abilities from its rules text (its printed
    // keywords among them) and old land types, and has only its land types' mana abilities.
    derived.keywords = []
    derived.rulesTextAbilitiesRemoved = true
    return true
  }
  if (operation.type === 'setBasicLandType' && typeof operation.landType === 'string') {
    applyBasicLandSubtypes(derived, [operation.landType], true)
    derived.losesAllAbilities = true
    if (operation.manaColor) {
      derived.grantedManaColors = [...new Set([...(derived.grantedManaColors ?? []), operation.manaColor])]
    }
    return true
  }
  if (operation.type === 'chosenCreatureTypeToAffected') {
    const source = typeof effect.sourceCardId === 'string' ? findBattlefieldCard(seats, effect.sourceCardId)?.card : null
    const chosen = source?.chosenCreatureType
    if (typeof chosen === 'string' && chosen.length > 0) {
      const [typesPart, subtypePart = ''] = derived.typeLine.split(/\s+[—-]\s+/, 2)
      const subtypes = subtypePart.split(/\s+/).filter(Boolean)
      if (!subtypes.some((s) => s.toLocaleLowerCase('en') === chosen.toLocaleLowerCase('en'))) {
        subtypes.push(chosen)
        derived.typeLine = `${typesPart} — ${subtypes.join(' ')}`
      }
    }
    return true
  }
  if (operation.type === 'replaceCardTypes' && Array.isArray(operation.cardTypes)
    && operation.cardTypes.length > 0) {
    // SX1: "is a blue Frog creature" (it loses all other card types and
    // creature types): its card types and subtypes are replaced (205.1a);
    // supertypes stay (205.1b).
    const [cardTypes = ''] = derived.typeLine.split(/\s+[—-]\s+/, 1)
    const supertypes = cardTypes.split(/\s+/).filter((type) => ['Basic', 'Legendary', 'Snow', 'World', 'Ongoing'].includes(type))
    const named = Array.isArray(operation.subtypes) ? operation.subtypes : []
    // CR 205.1a & CR 205.3d: setting card types retains subtypes correlated with a
    // retained card type unless `operation.subtypes` sets a subtype from that family
    // (or `keepFittingSubtypes: false` explicitly clears all subtypes).
    const replacedFamilies = new Set(named.map((type) => subtypeFamilyOf(type)))
    const kept = operation.keepFittingSubtypes !== false
      ? (derived.typeLine.split(/\s+[—-]\s+/, 2)[1] ?? '').split(/\s+/).filter((subtype) => {
        if (!subtype) return false
        const family = subtypeFamilyOf(subtype)
        if (replacedFamilies.has(family)) return false
        return NONCREATURE_SUBTYPES.has(subtype)
          ? noncreatureSubtypeFitsCardTypes(subtype, operation.cardTypes)
          : operation.cardTypes.includes('Creature') || operation.cardTypes.includes('Kindred') || operation.cardTypes.includes('Tribal')
      })
      : []
    const subtypes = [...new Set([...kept, ...named])]
    derived.typeLine = `${[...supertypes, ...operation.cardTypes].join(' ')}${subtypes.length ? ` — ${subtypes.join(' ')}` : ''}`
    derived.allCreatureTypes = false
    derived.creatureTypesReplaced = true
    return true
  }
  if (operation.type === 'removeCardTypes' && Array.isArray(operation.cardTypes)) {
    // B29: "isn't an artifact" (layer 4): those card types go, with the noncreature subtypes that no longer fit (205.3d);
    // creature types go when it stops being a creature (205.3d).
    const [types = '', subtypeLine = ''] = derived.typeLine.split(/\s+[—-]\s+/, 2)
    const kept = types.split(/\s+/).filter((type) => type && !operation.cardTypes.includes(type))
    const cardTypes = kept.filter((type) => !['Basic', 'Legendary', 'Snow', 'World', 'Ongoing', 'Token'].includes(type))
    const subtypes = subtypeLine.split(/\s+/).filter((subtype) => subtype && (NONCREATURE_SUBTYPES.has(subtype)
      ? noncreatureSubtypeFitsCardTypes(subtype, cardTypes) : cardTypes.includes('Creature') || cardTypes.includes('Kindred') || cardTypes.includes('Tribal')))
    derived.typeLine = `${kept.join(' ')}${subtypes.length ? ` — ${subtypes.join(' ')}` : ''}`
    return true
  }
  if (operation.type === 'removeCreatureTypes') {
    // SX1: "is a Treefolk" (it loses all other creature types; 205.1b):
    // only its creature types go (layer 4).
    const [cardTypes, subtypeLine = ''] = derived.typeLine.split(/\s+[—-]\s+/, 2)
    const subtypes = subtypeLine.split(/\s+/).filter((subtype) => subtype && NONCREATURE_SUBTYPES.has(subtype))
    derived.typeLine = `${cardTypes}${subtypes.length ? ` — ${subtypes.join(' ')}` : ''}`
    derived.allCreatureTypes = false
    derived.creatureTypesReplaced = true
    return true
  }
  if (operation.type === 'replaceCreatureSubtypes' && Array.isArray(operation.subtypes)) {
    const [cardTypes, subtypeLine = ''] = derived.typeLine.split(/\s+[—-]\s+/, 2)
    const nonCreatureSubtypes = subtypeLine.split(/\s+/).filter((subtype) => subtype && NONCREATURE_SUBTYPES.has(subtype))
    const merged = [...nonCreatureSubtypes, ...operation.subtypes.filter((s) => typeof s === 'string' && s)]
    derived.typeLine = `${cardTypes}${merged.length ? ` — ${merged.join(' ')}` : ''}`
    derived.allCreatureTypes = false
    derived.creatureTypesReplaced = true
    return true
  }
  if (operation.type === 'removeSubtypes' && Array.isArray(operation.subtypes)) {
    // A6G: "isn't a Human" (layer 4): remove named subtypes from the type line.
    const toRemove = new Set(operation.subtypes.map((subtype) => String(subtype).toLocaleLowerCase('en')))
    const [cardTypes, subtypeLine = ''] = derived.typeLine.split(/\s+[—-]\s+/, 2)
    const subtypes = subtypeLine.split(/\s+/).filter((subtype) => subtype && !toRemove.has(subtype.toLocaleLowerCase('en')))
    derived.typeLine = `${cardTypes}${subtypes.length ? ` — ${subtypes.join(' ')}` : ''}`
    return true
  }
  if (operation.type === 'setColors' && Array.isArray(operation.colors)) {
    derived.colors = [...operation.colors]
    return true
  }
  if (operation.type === 'addColors' && Array.isArray(operation.colors)) {
    // SX1: "is blue in addition to its other colors" (layer 5).
    derived.colors = [...new Set([...(derived.colors ?? []), ...operation.colors])]
    return true
  }
  return false
}
