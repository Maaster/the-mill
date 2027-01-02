import {
  getChosenTypeManaRestriction,
  isValidManaRestriction,
} from '../rules-mana/mana-restrictions.mjs'
import { landHasRule, normalizeLand } from '../engine/card-definition.mjs'
import { getCircledManaColorNames } from '../engine/domains/layers-and-text.mjs'
import { abilityLoss, deriveCardCharacteristics } from './derive.mjs'
import {
  INTRINSIC_LAND_MANA_COLORS,
  LAND_MANA_COLORS,
  findBattlefieldCard,
  getActiveCardFace,
  getBasicLandManaColor,
  getLandRulesDefinition,
  getSeatCommanders,
  isCreature,
  state,
} from './shared.mjs'

function getIntrinsicLandManaColors(card, seats, turnState) {
  const derived = deriveCardCharacteristics(
    card,
    turnState?.continuousEffects ?? [],
    seats,
    turnState ?? {},
  )
  const [, subtypeLine = ''] = derived.typeLine.split(/\s+[—-]\s+/, 2)
  return [...INTRINSIC_LAND_MANA_COLORS]
    .filter(([landType]) => new RegExp(`\\b${landType}\\b`, 'i').test(subtypeLine))
    .map(([, color]) => color)
}

function hasActiveAnyColorLandGrant(card, seats, turnState) {
  if (!Array.isArray(seats) || !card?.id) return false
  const controller = seats.find((seat) =>
    seat.battlefieldCards?.some((permanent) => permanent.id === card.id))
  if (!controller) return false
  const lands = controller.battlefieldCards.filter((permanent) =>
    !permanent.isPhasedOut
    && /\bLand\b/i.test(deriveCardCharacteristics(permanent, turnState?.continuousEffects ?? [], seats, turnState ?? {}).typeLine.split(/\s+[—-]\s+/, 2)[0] ?? ''))
  const sourceGrantsAnyColor = controller.battlefieldCards.some((permanent) =>
    !permanent.isFlipped
    && !permanent.isPhasedOut
    && (permanent.oracle_text ?? '').includes(
      'Lands you control have "{T}: Add one mana of any color."',
    )
    && abilityLoss(permanent, seats, turnState) === null)
  return sourceGrantsAnyColor || lands.length >= 6 && lands.some((permanent) =>
    landHasRule(getLandRulesDefinition(permanent), 'grantsAnyColorManaToControlledLandsAtSix')
    && abilityLoss(permanent, seats, turnState) === null)
}

function hasActiveResonatingLuteGrant(card, seats, turnState) {
  if (!Array.isArray(seats) || !card?.id) return false
  const controller = seats.find((seat) =>
    seat.battlefieldCards?.some((permanent) => permanent.id === card.id))
  return controller?.battlefieldCards.some((permanent) =>
    !permanent.isFlipped
    && !permanent.isPhasedOut
    && (permanent.oracle_text ?? '').includes(
      'Lands you control have "{T}: Add two mana of any one color. Spend this mana only to cast instant and sorcery spells."',
    )
    && abilityLoss(permanent, seats, turnState) === null) ?? false
}

function landPlayConditionSatisfied(card, seats, turnState, condition) {
  if (!condition || !turnState) return true
  const controller = seats.find((seat) =>
    seat.battlefieldCards?.some((permanent) => permanent.id === card.id))
  if (!controller) return true
  const landWasPlayed = turnState.landPlayedSeatIdsThisTurn?.includes(controller.id) === true
  return condition === 'played' ? landWasPlayed : !landWasPlayed
}

function landManaActivationConditionSatisfied(card, condition) {
  if (!condition) return true
  return condition.type === 'chargeCountersAtLeast'
    && Number.isSafeInteger(condition.minimum)
    && condition.minimum > 0
    && (Number.isSafeInteger(card.chargeCounters) ? card.chargeCounters : 0) >= condition.minimum
}

function hasActiveChosenNameColorlessGrant(card, seats) {
  if (!card?.id || !Array.isArray(seats)
    || !/\bLand\b/i.test(getActiveCardFace(card)?.type_line ?? card.type_line ?? '')) return false
  return seats.some((seat) => (seat.battlefieldCards ?? []).some((source) => {
    const definition = getLandRulesDefinition(source)
    return landHasRule(definition, 'grantsColorlessManaToChosenNameLands')
      && typeof source.chosenLandName === 'string'
      && source.chosenLandName.toLocaleLowerCase('en') === card.name?.toLocaleLowerCase('en')
  }))
}

export function isNonManaAbilityProhibitedByChosenLandName(seats, sourceCard) {
  if (!sourceCard || typeof sourceCard.name !== 'string' || !Array.isArray(seats)) return false
  return seats.some((seat) => (seat.battlefieldCards ?? []).some((source) => {
    const definition = getLandRulesDefinition(source)
    return landHasRule(definition, 'prohibitsChosenNameNonManaAbilityActivation')
      && typeof source.chosenLandName === 'string'
      && source.chosenLandName.toLocaleLowerCase('en')
        === sourceCard.name.toLocaleLowerCase('en')
  }))
}

export function getStaticAbilityActivationRestriction(seats, sourceCard, isManaAbility = false, turnState = {},
  actorSeatId = undefined, { skipAbilityLoss = false, skipRulesTextAbilityLoss = false, isLoyaltyAbility = false } = {}) {
  if (!sourceCard || !Array.isArray(seats)) return null
  const source = deriveCardCharacteristics(sourceCard, turnState.continuousEffects ?? [], seats, turnState)
  // A battlefield permanent that lost all its abilities has none to activate,
  // mana abilities included, except abilities granted by later effects in layer 6.
  // CR 305.7: `rulesTextAbilitiesRemoved` only removes printed rules-text abilities, not abilities granted by other effects (e.g. Urza's Saga chapters).
  if (!skipAbilityLoss
    && (source.abilitiesRemoved === true || (source.rulesTextAbilitiesRemoved === true && !isManaAbility && !skipRulesTextAbilityLoss))
    && findBattlefieldCard(seats, sourceCard.id)) {
    return 'That permanent has lost all its abilities.'
  }
  // SX3: "its activated abilities can't be activated [unless they're mana
  // abilities]", optionally only for the static's controller's opponents.
  const onBattlefield = Array.isArray(source.activationProhibitions) ? findBattlefieldCard(seats, sourceCard.id) : null
  if (onBattlefield) {
    const activator = Number.isSafeInteger(actorSeatId) ? actorSeatId : onBattlefield.seat.id
    if (source.activationProhibitions.some((prohibition) => !(prohibition.exceptMana && isManaAbility)
      && (prohibition.opponentsOfSeatId === undefined || prohibition.opponentsOfSeatId !== activator))) {
      return "That permanent's activated abilities can't be activated."
    }
  }
  // S3F: "activated abilities of sources with <a quality> can't be activated" (a static of a permanent; mana abilities included).
  const activator = Number.isSafeInteger(actorSeatId) ? actorSeatId : findBattlefieldCard(seats, sourceCard.id)?.seat.id
  const activationLock = Number.isSafeInteger(activator) ? state.activationLockOf?.(seats, turnState, activator, sourceCard, isManaAbility, isLoyaltyAbility) : undefined
  if (activationLock) return `${activationLock.name} prevents activating ${activationLock.exceptMana ? (activationLock.exceptLoyalty ? 'abilities that aren\'t mana abilities or loyalty abilities' : 'abilities that aren\'t mana abilities') : 'abilities of sources with the chosen name'}.`
  const isCreatureSource = isCreature(sourceCard, source)
  const isArtifactSource = /\bArtifact\b/i.test(source.typeLine.split(/\s+[—-]\s+/, 1)[0])
  const permanents = seats.flatMap((seat) => seat.battlefieldCards ?? [])
  const hasActiveRule = (card, rule) =>
    state.cardHasRuleLookup?.(card, rule) === true && abilityLoss(card, seats, turnState) === null
  if (isCreatureSource && permanents.some((card) => hasActiveRule(card, 'prohibitsActivatedAbilitiesOfCreatures'))) {
    return 'Cursed Totem prevents activated abilities of creatures from being activated.'
  }
  if (!isManaAbility && (isCreatureSource || isArtifactSource)
    && permanents.some((card) => hasActiveRule(card, 'prohibitsNonManaActivatedAbilitiesOfArtifactsAndCreatures'))) {
    return 'Damping Matrix prevents non-mana activated abilities of artifacts and creatures.'
  }
  if (isArtifactSource && permanents.some((card) => hasActiveRule(card, 'prohibitsActivatedAbilitiesOfArtifacts'))) {
    return 'Null Rod prevents activated abilities of artifacts from being activated.'
  }
  if (!isManaAbility && permanents.some((card) =>
    hasActiveRule(card, 'prohibitsNonManaActivatedAbilitiesOfChosenName')
      && typeof card.chosenCardName === 'string'
      && card.chosenCardName.toLocaleLowerCase('en') === sourceCard.name?.toLocaleLowerCase('en'))) {
    return 'A permanent with the chosen name prevents non-mana activated abilities of that source.'
  }
  return null
}

function getControlledPermanentManaColors(card, seats, turnState) {
  const controller = seats.find((seat) =>
    seat.battlefieldCards?.some((permanent) => permanent.id === card.id))
  return new Set((controller?.battlefieldCards ?? []).flatMap((permanent) =>
    permanent.isFlipped ? [] : deriveCardCharacteristics(
      permanent,
      turnState?.continuousEffects ?? [],
      seats,
      turnState,
    ).colors.map((symbol) => LAND_MANA_COLORS.get(symbol)).filter(Boolean)))
}

function hasUrzaTronPartners(card, seats) {
  const requiredByLand = {
    "Urza's Mine": ['Power-Plant', 'Tower'],
    "Urza's Power Plant": ['Mine', 'Tower'],
    "Urza's Tower": ['Mine', 'Power-Plant'],
  }
  const required = requiredByLand[card?.name]
  if (!required) return false
  const controller = seats.find((seat) =>
    seat.battlefieldCards?.some((permanent) => permanent.id === card.id))
  if (!controller) return false
  const subtypes = new Set((controller.battlefieldCards ?? [])
    .filter((permanent) => permanent.id !== card.id)
    .flatMap((permanent) =>
      (getActiveCardFace(permanent)?.type_line?.split(/\s+[—-]\s+/, 2)[1] ?? '')
        .toLocaleLowerCase('en').split(/\s+/)))
  return required.every((subtype) => subtypes.has(subtype.toLocaleLowerCase('en')))
}

function getActiveRiftstonePortalManaGrant(card, seats) {
  if (!card?.id || !Array.isArray(seats)) return []
  const controller = seats.find((seat) =>
    seat.battlefieldCards?.some((permanent) => permanent.id === card.id))
  if (!controller) return []
  return seats.flatMap((seat) => (seat.graveyardCards ?? [])
    .filter((graveyardCard) =>
      Array.isArray(getLandRulesDefinition(graveyardCard)?.grantsManaFromOwnerGraveyard)
      && (graveyardCard.ownerSeatId ?? seat.id) === controller.id)
    .flatMap((graveyardCard) =>
      getLandRulesDefinition(graveyardCard).grantsManaFromOwnerGraveyard))
}

function hasActiveCaveManaGrant(card, seats) {
  const hasCaveType = landHasRule(getLandRulesDefinition(card), 'everyNonbasicLandType')
    || /\bCave\b/i.test(getActiveCardFace(card)?.type_line?.split(/\s+[—-]\s+/, 2)[1] ?? '')
  if (!hasCaveType || !Array.isArray(seats) || !card?.id) return false
  const controller = seats.find((seat) =>
    seat.battlefieldCards?.some((permanent) => permanent.id === card.id))
  return Boolean(controller?.battlefieldCards?.some((permanent) =>
    permanent.id !== card.id
      && landHasRule(getLandRulesDefinition(permanent), 'grantsAnyColorManaToOtherCavesAtLifeCost')))
}

export function getLandManaOptions(card, seats = [], turnState, includeResonatingLuteGrant = true) {
  const loss = abilityLoss(card, seats, turnState)
  if (loss === 'all') return []
  if (card?.isForestLandFaceDown === true) return ['green']
  if (loss === 'rulesText') {
    const intrinsic = getIntrinsicLandManaColors(card, seats, turnState)
    const anyColorGrant = hasActiveAnyColorLandGrant(card, seats, turnState)
    const resonatingLuteGrant = includeResonatingLuteGrant && hasActiveResonatingLuteGrant(card, seats, turnState)
    const graveyardManaGrant = getActiveRiftstonePortalManaGrant(card, seats).map((s) => LAND_MANA_COLORS.get(s)).filter(Boolean)
    const sagaColorless = card?.sagaGrantedLandAbilities?.includes('mana') ? ['colorless'] : []
    const chosenNameColorless = hasActiveChosenNameColorlessGrant(card, seats) ? ['colorless'] : []
    return [...new Set([
      ...intrinsic,
      ...sagaColorless,
      ...graveyardManaGrant,
      ...chosenNameColorless,
      ...(anyColorGrant || resonatingLuteGrant ? ['white', 'blue', 'black', 'red', 'green'] : []),
    ])]
  }
  const face = getActiveCardFace(card)
  if (typeof face?.type_line !== 'string' || card.isFlipped === true
    || !/\bLand\b/i.test(face.type_line.split(/\s+[—-]\s+/, 2)[0])) return []
  const definition = normalizeLand(getLandRulesDefinition(card))
  if (definition?.requiresSagaGrant
    && !card.sagaGrantedLandAbilities?.includes(definition.requiresSagaGrant)) return []
  if (definition?.producesCircledColors === true) {
    const circled = getCircledManaColorNames(card)
    const anyColorGrant = hasActiveAnyColorLandGrant(card, seats, turnState)
    const resonatingLuteGrant = includeResonatingLuteGrant && hasActiveResonatingLuteGrant(card, seats, turnState)
    const graveyardManaGrant = getActiveRiftstonePortalManaGrant(card, seats).map((s) => LAND_MANA_COLORS.get(s)).filter(Boolean)
    const intrinsicColors = getIntrinsicLandManaColors(card, seats, turnState)
    return [...new Set([...circled, ...graveyardManaGrant, ...intrinsicColors, ...(anyColorGrant || resonatingLuteGrant ? ['white', 'blue', 'black', 'red', 'green'] : [])])]
  }
  const anyColorGrant = hasActiveAnyColorLandGrant(card, seats, turnState)
  const resonatingLuteGrant = includeResonatingLuteGrant
    && hasActiveResonatingLuteGrant(card, seats, turnState)
  const graveyardManaGrant = getActiveRiftstonePortalManaGrant(card, seats)
  const parsedMana = definition?.productions?.flatMap((production) =>
    landPlayConditionSatisfied(card, seats, turnState, production.landPlayCondition)
      && landManaActivationConditionSatisfied(card, production.activationCondition)
      ? production.produces : [])
  const producedMana = definition?.productions
    ? [...new Set([...parsedMana, ...graveyardManaGrant])]
    : face.produced_mana?.length
      ? [...new Set([...face.produced_mana, ...graveyardManaGrant])]
      : [...new Set([...(card.produced_mana ?? []), ...graveyardManaGrant])]
  const intrinsicColors = getIntrinsicLandManaColors(card, seats, turnState)
  const additionalColors = intrinsicColors.filter((color) =>
    !producedMana.some((symbol) => LAND_MANA_COLORS.get(symbol) === color))
  const controlledPermanentColorChoice =
    definition?.productions?.some((production) => production.choice === 'controlledPermanentColor') === true
  const controlledPermanentColors = controlledPermanentColorChoice
    ? getControlledPermanentManaColors(card, seats, turnState)
    : undefined
  if (controlledPermanentColors) return [...controlledPermanentColors]
  if (Array.isArray(producedMana) && producedMana.length > 0) {
    if (producedMana.some((symbol) => !LAND_MANA_COLORS.has(symbol))) return []
    const colors = producedMana.map((symbol) => LAND_MANA_COLORS.get(symbol))
    const options = [...new Set([
      ...colors,
      ...additionalColors,
      ...(anyColorGrant || resonatingLuteGrant
        ? ['white', 'blue', 'black', 'red', 'green']
        : []),
    ])]
    const eligibleOptions = controlledPermanentColors
      ? options.filter((color) => controlledPermanentColors.has(color))
      : options
    return definition?.producesChosenColor === true
      && typeof card.chosenManaColor === 'string'
      ? eligibleOptions.filter((color) =>
        color === card.chosenManaColor
        || color === definition.chosenColorFixedColor)
      : eligibleOptions
  }
  const basicLandManaColor = getBasicLandManaColor({ ...card, type_line: face.type_line })
  const options = [
    ...(basicLandManaColor ? [basicLandManaColor] : []),
    ...intrinsicColors,
    ...(anyColorGrant || resonatingLuteGrant
      ? ['white', 'blue', 'black', 'red', 'green']
      : []),
  ].filter((color, index, colors) => colors.indexOf(color) === index)
  const eligibleOptions = controlledPermanentColors
    ? options.filter((color) => controlledPermanentColors.has(color))
    : options
  return definition?.producesChosenColor === true
    && typeof card.chosenManaColor === 'string'
    ? eligibleOptions.filter((color) =>
      color === card.chosenManaColor
      || color === definition.chosenColorFixedColor)
    : eligibleOptions
}

export function getLandManaAbilityOptions(card, seats = [], turnState) {
  const loss = abilityLoss(card, seats, turnState)
  if (loss === 'all') return []
  if (card?.isForestLandFaceDown === true) return [{ colors: ['green'] }]
  if (loss === 'rulesText') {
    const baseColors = [...new Set([
      ...getIntrinsicLandManaColors(card, seats, turnState),
      ...(card?.sagaGrantedLandAbilities?.includes('mana') ? ['colorless'] : []),
      ...getActiveRiftstonePortalManaGrant(card, seats).map((s) => LAND_MANA_COLORS.get(s)).filter(Boolean),
      ...(hasActiveChosenNameColorlessGrant(card, seats) ? ['colorless'] : []),
      ...(hasActiveAnyColorLandGrant(card, seats, turnState) ? ['white', 'blue', 'black', 'red', 'green'] : []),
    ])]
    const opts = baseColors.map((color) => ({ colors: [color] }))
    if (hasActiveResonatingLuteGrant(card, seats, turnState)) {
      opts.push({
        colors: ['white', 'blue', 'black', 'red', 'green'],
        manaChoice: 'color',
        amount: 2,
        spellRestriction: 'instant-or-sorcery',
      })
    }
    return opts
  }
  const definition = normalizeLand(getLandRulesDefinition(card))
  if (!definition) {
    const face = getActiveCardFace(card)
    const printedIsLand = typeof face?.type_line === 'string'
      && card?.isFlipped !== true
      && /\bLand\b/i.test(face.type_line.split(/\s+[—-]\s+/, 2)[0])
    if (!printedIsLand) {
      const derived = deriveCardCharacteristics(card, turnState?.continuousEffects ?? [], seats, turnState ?? {})
      if (!/\bLand\b/i.test((derived.typeLine ?? '').split(/\s+[—-]\s+/, 2)[0])) return []
    }
  }
  if (definition?.requiresSagaGrant
    && !card.sagaGrantedLandAbilities?.includes(definition.requiresSagaGrant)) return []
  if (definition?.producesCircledColors === true) {
    const circled = getCircledManaColorNames(card)
    const anyColorGrant = hasActiveAnyColorLandGrant(card, seats, turnState)
    const resonatingLuteGrant = hasActiveResonatingLuteGrant(card, seats, turnState)
    const graveyardManaGrant = getActiveRiftstonePortalManaGrant(card, seats).map((s) => LAND_MANA_COLORS.get(s)).filter(Boolean)
    const intrinsicColors = getIntrinsicLandManaColors(card, seats, turnState)
    const allColors = [...new Set([...circled, ...graveyardManaGrant, ...intrinsicColors, ...(anyColorGrant || resonatingLuteGrant ? ['white', 'blue', 'black', 'red', 'green'] : [])])]
    return allColors.map((color) => ({ colors: [color] }))
  }
  const productions = definition?.productions
  let options
  if (productions?.length > 0) {
    if (definition.invalidProductions) return []
    const exiledCardIds = new Set(Array.isArray(card.pitOfOfferingsExiledCardIds)
      ? card.pitOfOfferingsExiledCardIds
      : [])
    const exiledCardColors = new Set((seats ?? []).flatMap((seat) => seat.exileCards ?? [])
      .filter((exiledCard) => exiledCardIds.has(exiledCard.id))
      .flatMap((exiledCard) => exiledCard.colors ?? [])
      .map((color) => String(color).toUpperCase()))
    const controller = (seats ?? []).find((seat) =>
      (seat.battlefieldCards ?? []).some((permanent) => permanent.id === card.id))
    const legendaryPermanentColors = new Set((controller?.battlefieldCards ?? []).flatMap((permanent) => {
      const characteristics = deriveCardCharacteristics(
        permanent,
        turnState?.continuousEffects ?? [],
        seats,
        turnState,
      )
      return /\bLegendary\b/i.test(characteristics.typeLine)
        ? characteristics.colors.map((color) => ({
          white: 'W',
          blue: 'U',
          black: 'B',
          red: 'R',
          green: 'G',
        }[String(color).toLocaleLowerCase('en')] ?? String(color).toUpperCase()))
        : []
    }))
    const commanderColors = new Set(getSeatCommanders(controller, seats).flatMap((commander) => {
      if (Array.isArray(commander?.color_identity)) {
        return commander.color_identity.filter((color) =>
          typeof color === 'string' && /^[WUBRG]$/.test(color))
      }
      const symbols = commander?.mana_cost?.match(/\{([^}]+)\}/g) ?? []
      return symbols.flatMap((symbol) =>
        [...new Set(symbol.slice(1, -1).toUpperCase().match(/[WUBRG]/g) ?? [])])
    }))
    options = []
    for (const production of productions) {
      if (!Array.isArray(production.produces) || production.produces.length === 0) return []
      const anyColorAmongExiledCards =
        production.anyColorAmongExiledCards ?? false
      const linkedExileCardCondition =
        production.linkedExileCardCondition ?? undefined
      if (linkedExileCardCondition !== undefined) {
        if (!['absent', 'present'].includes(linkedExileCardCondition)) return []
        const hasLinkedCard = (seats ?? []).some((seat) =>
          (seat.exileCards ?? []).some((exiledCard) =>
            exiledCard.exiledWithCardId === card.id))
        if (hasLinkedCard !== (linkedExileCardCondition === 'present')) continue
      }
      const anyColorAmongLegendaryPermanents =
        production.anyColorAmongLegendaryPermanents ?? false
      const commanderColorIdentity =
        production.commanderColorIdentity ?? false
      const colors = []
      for (const symbol of production.produces) {
        const color = LAND_MANA_COLORS.get(symbol)
        if (!color) return []
        if (anyColorAmongExiledCards && !exiledCardColors.has(symbol)) continue
        if (anyColorAmongLegendaryPermanents && !legendaryPermanentColors.has(symbol)) continue
        if (commanderColorIdentity && !commanderColors.has(symbol)) continue
        colors.push(color)
      }
      if (colors.length === 0) continue
      const manaChoice = production.choice ?? undefined
      if (manaChoice !== undefined
        && !['controlledPermanentColor', 'color', 'colorBundle', 'creatureType'].includes(manaChoice)) return []
      if (manaChoice === 'controlledPermanentColor') {
        const currentController = (seats ?? []).find((seat) =>
          seat.battlefieldCards?.some((permanent) => permanent.id === card.id))
        const availableColors = new Set((currentController?.battlefieldCards ?? []).flatMap((permanent) =>
          permanent.isFlipped ? [] : deriveCardCharacteristics(
            permanent,
            turnState?.continuousEffects ?? [],
            seats,
            turnState,
          ).colors.map((color) => LAND_MANA_COLORS.get(color)).filter(Boolean)))
        colors.splice(0, colors.length,
          ...['white', 'blue', 'black', 'red', 'green'].filter((color) =>
            availableColors.has(color)))
        if (colors.length === 0) continue
      } else if (manaChoice && manaChoice !== 'colorBundle') {
        colors.splice(0, colors.length, 'white', 'blue', 'black', 'red', 'green')
      }
      const rhysticPayment = production.rhysticPayment ?? undefined
      if (rhysticPayment !== undefined
        && (!Number.isSafeInteger(rhysticPayment) || rhysticPayment < 1 || rhysticPayment > 999)) return []
      const requiresEmptyManaPool =
        production.requiresEmptyManaPool ?? false
      const manaCost = production.cost
      if (manaCost !== undefined && manaCost !== null) {
        const costEntries = Object.entries(manaCost)
        if (costEntries.length === 0 || costEntries.some(([color, amount]) =>
          !['generic', 'white', 'blue', 'black', 'red', 'green', 'colorless'].includes(color)
          || !Number.isSafeInteger(amount) || amount <= 0 || amount > 999)) return []
      }
      const manaCostAlternatives = production.costAlternatives ?? undefined
      if (manaCostAlternatives !== undefined
        && (manaCost !== undefined && manaCost !== null
          || !Array.isArray(manaCostAlternatives) || manaCostAlternatives.length === 0
          || manaCostAlternatives.some((alternative) => {
            if (!alternative || typeof alternative !== 'object') return true
            const entries = Object.entries(alternative)
            return entries.length === 0 || entries.some(([color, amount]) =>
              !['generic', 'white', 'blue', 'black', 'red', 'green', 'colorless'].includes(color)
              || !Number.isSafeInteger(amount) || amount <= 0 || amount > 999)
          }))) return []
      const lifeCost = production.lifeCost ?? 0
      const damage = production.damage ?? 0
      const damageIfNoSubtype =
        production.damageIfNoSubtype ?? undefined
      const nextBirdGetsCounter =
        production.nextBirdGetsCounter ?? false
      if (![lifeCost, damage].every((amount) =>
        Number.isSafeInteger(amount) && amount >= 0 && amount <= 999)) return []
      if (damageIfNoSubtype !== undefined && typeof damageIfNoSubtype !== 'string') return []
      const requiresSubtypes = production.requiresSubtypes ?? undefined
      if (requiresSubtypes !== undefined
        && (!Array.isArray(requiresSubtypes) || requiresSubtypes.length === 0
          || requiresSubtypes.some((subtype) => typeof subtype !== 'string'))) return []
      const requiresLandCount = production.requiresLandCount ?? undefined
      const requiresArtifactCount =
        production.requiresArtifactCount ?? undefined
      const requiresEntryTurnOrBasic =
        production.requiresEntryTurnOrBasic ?? false
      const requiresEntryTurn =
        production.requiresEntryTurn ?? false
      const removeChargeCounter =
        production.removeChargeCounter ?? false
      const removeDepletionCounter =
        production.removeDepletionCounter ?? false
      const sacrificeWhenNoDepletionCounters =
        production.sacrificeWhenNoDepletionCounters ?? false
      const removeMiningCounter =
        production.removeMiningCounter ?? false
      const sacrificeWhenNoMiningCounters =
        production.sacrificeWhenNoMiningCounters ?? false
      const addDepletionCounter = production.addDepletionCounter ?? false
      const addHatchlingCounter =
        production.addHatchlingCounter ?? false
      const tapCreatureForMana = production.tapCreatureForMana ?? false
      const anyColorFromOpponentLand =
        production.anyColorFromOpponentLand ?? false
      const anyColorAmongLegendaryCreatureCardsInGraveyard =
        production.anyColorAmongLegendaryCreatureCardsInGraveyard ?? false
      const anyColorAmongControlledGates =
        production.anyColorAmongControlledGates ?? false
      const anyTypeAmongControlledGates =
        production.anyTypeAmongControlledGates ?? false
      const definedSpellRestriction =
        production.spellRestriction ?? undefined
      const isChosenTypeRestriction = ['creature-chosen-type-spell',
        'creature-chosen-type-spell-uncounterable',
        'creature-chosen-type-spell-or-creature-ability',
        'chosen-type-spell-or-ability'].includes(definedSpellRestriction)
      const spellRestriction = isChosenTypeRestriction
        ? getChosenTypeManaRestriction(definedSpellRestriction, card.chosenCreatureType)
        : definedSpellRestriction
      if (isChosenTypeRestriction && !spellRestriction) return []
      const perLandSubtype = production.perLandSubtype ?? undefined
      const scaling = production.scaling ?? undefined
      const spendEffect = production.spendEffect ?? undefined
      const sacrificeXSubtype = production.sacrificeXSubtype ?? undefined
      const requiresLuckCounter = production.requiresLuckCounter ?? false
      const requiresNoLuckCounter =
        production.requiresNoLuckCounter ?? false
      const urzaTronOutputCount = production.urzaTronOutputCount ?? undefined
      const opponentLifeGain =
        production.opponentLifeGain ?? 0
      const requiresNoSummoningSickness =
        production.requiresNoSummoningSickness ?? false
      const sacrificeCreatureForMana =
        production.sacrificeCreatureForMana ?? false
      const sacrificeSubtypeForMana =
        production.sacrificeSubtypeForMana ?? undefined
      const exileGraveyardCardCount =
        production.exileGraveyardCardCount ?? undefined
      const energyCost = production.energyCost ?? undefined
      const requiresMaxSpeed = production.requiresMaxSpeed ?? false
      const landPlayCondition = production.landPlayCondition ?? undefined
      if (landPlayCondition !== undefined
        && !['played', 'notPlayed'].includes(landPlayCondition)) return []
      if (landPlayCondition
        && !landPlayConditionSatisfied(card, seats, turnState, landPlayCondition)) continue
      const activationCondition =
        production.activationCondition ?? undefined
      if (activationCondition !== undefined
        && (!activationCondition || activationCondition.type !== 'chargeCountersAtLeast'
          || !Number.isSafeInteger(activationCondition.minimum)
          || activationCondition.minimum <= 0 || activationCondition.minimum > 999)) return []
      if (!landManaActivationConditionSatisfied(card, activationCondition)) continue
      if (requiresMaxSpeed
        && turnState
        && (seats.find((seat) =>
          seat.battlefieldCards?.some((permanent) => permanent.id === card.id))?.speed ?? 0) < 4) {
        continue
      }
      if (![opponentLifeGain].every((amount) =>
        Number.isSafeInteger(amount) && amount >= 0 && amount <= 999)) return []
      if (sacrificeSubtypeForMana !== undefined
        && (typeof sacrificeSubtypeForMana !== 'string' || !sacrificeSubtypeForMana)) return []
      if (requiresLandCount !== undefined
        && (!Number.isSafeInteger(requiresLandCount) || requiresLandCount <= 0 || requiresLandCount > 999)) return []
      if (requiresArtifactCount !== undefined
        && (!Number.isSafeInteger(requiresArtifactCount)
          || requiresArtifactCount <= 0 || requiresArtifactCount > 999)) return []
      if (urzaTronOutputCount !== undefined
        && ![2, 3].includes(urzaTronOutputCount)) return []
      if (typeof requiresEntryTurnOrBasic !== 'boolean'
        || typeof requiresEntryTurn !== 'boolean'
        || typeof nextBirdGetsCounter !== 'boolean'
        || typeof removeChargeCounter !== 'boolean'
        || typeof removeDepletionCounter !== 'boolean'
        || typeof sacrificeWhenNoDepletionCounters !== 'boolean'
        || typeof removeMiningCounter !== 'boolean'
        || typeof sacrificeWhenNoMiningCounters !== 'boolean'
        || typeof addDepletionCounter !== 'boolean'
        || typeof addHatchlingCounter !== 'boolean'
        || typeof tapCreatureForMana !== 'boolean'
        || typeof anyColorFromOpponentLand !== 'boolean'
        || typeof anyColorAmongLegendaryCreatureCardsInGraveyard !== 'boolean'
        || typeof anyColorAmongExiledCards !== 'boolean'
        || typeof anyColorAmongControlledGates !== 'boolean'
        || typeof anyColorAmongLegendaryPermanents !== 'boolean'
        || typeof commanderColorIdentity !== 'boolean'
        || typeof anyTypeAmongControlledGates !== 'boolean'
        || typeof requiresLuckCounter !== 'boolean'
        || typeof requiresNoLuckCounter !== 'boolean'
        || typeof requiresNoSummoningSickness !== 'boolean'
        || typeof sacrificeCreatureForMana !== 'boolean'
        || typeof requiresEmptyManaPool !== 'boolean'
        || typeof requiresMaxSpeed !== 'boolean') return []
      const luckCounters = Number.isSafeInteger(card.luckCounters) && card.luckCounters > 0
        ? card.luckCounters
        : 0
      const chargeCounters = Number.isSafeInteger(card.chargeCounters) && card.chargeCounters > 0
        ? card.chargeCounters
        : 0
      if ((requiresLuckCounter && luckCounters === 0)
        || (requiresNoLuckCounter && luckCounters > 0)) continue
      if (removeChargeCounter && chargeCounters === 0) continue
      const miningCounters = Number.isSafeInteger(card.miningCounters) && card.miningCounters > 0
        ? card.miningCounters
        : 0
      if (removeMiningCounter && miningCounters === 0) continue
      if (spellRestriction !== undefined
        && !isValidManaRestriction(spellRestriction)) return []
      if (perLandSubtype !== undefined
        && (typeof perLandSubtype !== 'string' || perLandSubtype.length === 0
          || colors.length !== 1)) return []
      if (scaling !== undefined
        && (!scaling || typeof scaling !== 'object'
          || !['subtype', 'cardType', 'graveyardCard', 'removedCounters', 'currentCounters',
            'otherSubtype', 'devotion', 'monocoloredPermanents', 'creatureType',
            'distinctMonocoloredColors', 'lifeTotal', 'permanentCardsInGraveyard']
            .includes(scaling.kind))) return []
      if (spendEffect !== undefined
        && (!spendEffect || typeof spendEffect !== 'object'
          || !['uncounterable', 'hasteControlledCreaturesUntilEndOfTurn', 'hasteSpellCreature',
            'hasteSpellCreatureUntilEndOfTurn',
            'plusOneCounterOnCreature', 'commanderCastCounters', 'creatureSpellScry', 'commanderCastScry',
            'experienceCounter', 'landCounter', 'createDeepDishPizza',
            'copySpellOrAbility'].includes(spendEffect.type))) return []
      if (exileGraveyardCardCount !== undefined
        && (!Number.isSafeInteger(exileGraveyardCardCount)
          || exileGraveyardCardCount < 1 || exileGraveyardCardCount > 100)) return []
      if (energyCost !== undefined
        && (!Number.isSafeInteger(energyCost) || energyCost < 1 || energyCost > 999)) return []
      if (sacrificeXSubtype !== undefined
        && (typeof sacrificeXSubtype !== 'string' || sacrificeXSubtype.length === 0)) return []
      const outputCount = urzaTronOutputCount !== undefined
        && hasUrzaTronPartners(card, seats)
        ? urzaTronOutputCount
        : 1
      options.push({
        colors: urzaTronOutputCount !== undefined && colors.length === 1
          ? Array(outputCount).fill(colors[0])
          : colors,
        ...(manaChoice ? { manaChoice } : {}),
        ...(rhysticPayment ? { rhysticPayment } : {}),
        ...(requiresEmptyManaPool ? { requiresEmptyManaPool: true } : {}),
        ...(activationCondition ? { activationCondition: { ...activationCondition } } : {}),
        ...(manaCost ? { manaCost: { ...manaCost } } : {}),
        ...(manaCostAlternatives
          ? { manaCostAlternatives: manaCostAlternatives.map((cost) => ({ ...cost })) }
          : {}),
        ...(lifeCost > 0 ? { lifeCost } : {}),
        ...(damage > 0 ? { damage } : {}),
        ...(damageIfNoSubtype ? { damageIfNoSubtype } : {}),
        ...(nextBirdGetsCounter ? { nextBirdGetsCounter: true } : {}),
        ...(opponentLifeGain > 0 ? { opponentLifeGain } : {}),
        ...(requiresNoSummoningSickness ? { requiresNoSummoningSickness: true } : {}),
        ...(sacrificeCreatureForMana ? { sacrificeCreatureForMana: true } : {}),
        ...(sacrificeSubtypeForMana ? { sacrificeSubtypeForMana } : {}),
        ...(exileGraveyardCardCount !== undefined ? { exileGraveyardCardCount } : {}),
        ...(energyCost !== undefined ? { energyCost } : {}),
        ...(production.sacrificeSource === true
          ? { sacrificeSource: true }
          : {}),
        ...(removeChargeCounter ? { removeChargeCounter: true } : {}),
        ...(removeDepletionCounter ? { removeDepletionCounter: true } : {}),
        ...(removeMiningCounter ? { removeMiningCounter: true } : {}),
        ...(sacrificeWhenNoDepletionCounters
          ? { sacrificeWhenNoDepletionCounters: true }
          : {}),
        ...(sacrificeWhenNoMiningCounters
          ? { sacrificeWhenNoMiningCounters: true }
          : {}),
        ...(addDepletionCounter ? { addDepletionCounter: true } : {}),
        ...(production.skipNextUntap === true
          ? { skipNextUntap: true }
          : {}),
        ...(production.excludeSourceLand === true
          ? { excludeSourceLand: true }
          : {}),
        ...(production.tapCost === false ? { tapCost: false } : {}),
        ...(requiresSubtypes ? { requiresSubtypes: [...requiresSubtypes] } : {}),
        ...(requiresLandCount !== undefined ? { requiresLandCount } : {}),
        ...(requiresArtifactCount !== undefined ? { requiresArtifactCount } : {}),
        ...(requiresEntryTurnOrBasic ? { requiresEntryTurnOrBasic: true } : {}),
        ...(requiresEntryTurn ? { requiresEntryTurn: true } : {}),
        ...(addHatchlingCounter ? { addHatchlingCounter: true } : {}),
        ...(tapCreatureForMana ? { tapCreatureForMana: true } : {}),
        ...(perLandSubtype ? { perLandSubtype } : {}),
        ...(scaling ? { scaling: { ...scaling } } : {}),
        ...(spendEffect ? { spendEffect: { ...spendEffect } } : {}),
        ...(sacrificeXSubtype ? { sacrificeXSubtype } : {}),
        ...(production.amountX === true ? { amountX: true } : {}),
        ...(production.exertSource === true ? { exertSource: true } : {}),
        ...(production.removeStorageCountersX === true
          ? { removeStorageCountersX: true }
          : {}),
        ...(production.lifeGainX === true ? { lifeGainX: true } : {}),
        ...(spellRestriction ? { spellRestriction } : {}),
        ...(production.anyTypeFromControlledLand === true
          ? { anyTypeFromControlledLand: true }
          : {}),
        ...(anyColorFromOpponentLand ? { anyColorFromOpponentLand: true } : {}),
        ...(anyColorAmongLegendaryCreatureCardsInGraveyard
          ? { anyColorAmongLegendaryCreatureCardsInGraveyard: true }
          : {}),
        ...(anyColorAmongExiledCards ? { anyColorAmongExiledCards: true } : {}),
        ...(anyColorAmongControlledGates ? { anyColorAmongControlledGates: true } : {}),
        ...(anyColorAmongLegendaryPermanents
          ? { anyColorAmongLegendaryPermanents: true }
          : {}),
        ...(commanderColorIdentity ? { commanderColorIdentity: true } : {}),
        ...(anyTypeAmongControlledGates ? { anyTypeAmongControlledGates: true } : {}),
        ...(requiresLuckCounter ? { requiresLuckCounter: true } : {}),
        ...(requiresNoLuckCounter ? { requiresNoLuckCounter: true } : {}),
      })
    }
  } else {
    options = getLandManaOptions(card, seats, turnState, false)
      .map((color) => ({ colors: [color] }))
  }
  const grantedOptions = hasActiveAnyColorLandGrant(card, seats, turnState)
    ? ['white', 'blue', 'black', 'red', 'green']
      .filter((color) => !options.some((option) =>
        option.colors.length === 1 && option.colors[0] === color))
      .map((color) => ({ colors: [color] }))
    : []
  const caveColorOptions = hasActiveCaveManaGrant(card, seats)
    ? ['white', 'blue', 'black', 'red', 'green']
      .map((color) => ({ colors: [color], lifeCost: 1 }))
    : []
  const graveyardManaOptions = getActiveRiftstonePortalManaGrant(card, seats)
    .map((symbol) => ({ colors: [LAND_MANA_COLORS.get(symbol)] }))
  const intrinsicOptions = getIntrinsicLandManaColors(card, seats, turnState)
    .filter((color) => !options.some((option) =>
      option.colors.length === 1
      && option.colors[0] === color
      && Object.keys(option).every((key) => key === 'colors')))
    .map((color) => ({ colors: [color] }))
  const chosenNameColorlessOptions = hasActiveChosenNameColorlessGrant(card, seats)
    && !options.some((option) =>
      option.colors.length === 1 && option.colors[0] === 'colorless'
        && Object.keys(option).every((key) => key === 'colors'))
    ? [{ colors: ['colorless'] }]
    : []
  const allOptions = [
    ...options,
    ...grantedOptions,
    ...caveColorOptions,
    ...graveyardManaOptions,
    ...intrinsicOptions,
    ...(hasActiveResonatingLuteGrant(card, seats, turnState)
      ? [{
        colors: ['white', 'blue', 'black', 'red', 'green'],
        manaChoice: 'color',
        amount: 2,
        spellRestriction: 'instant-or-sorcery',
      }]
      : []),
  ]
  const chosenColorOptions = definition?.producesChosenColor === true
    && typeof card.chosenManaColor === 'string'
    ? allOptions.filter((option) =>
      option.scaling?.kind === 'distinctMonocoloredColors'
      || option.colors.length > 0
        && (option.colors.every((color) => color === card.chosenManaColor)
          || option.colors.every((color) =>
            color === definition.chosenColorFixedColor)))
    : allOptions
  const availableOptions = [...chosenColorOptions, ...chosenNameColorlessOptions]
  const additionalLifeCost = definition?.additionalManaAbilityLifeCost ?? 0
  return additionalLifeCost > 0
    ? availableOptions.map((option) => ({
      ...option,
      lifeCost: (option.lifeCost ?? 0) + additionalLifeCost,
    }))
    : availableOptions
}
