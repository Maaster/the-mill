import { deriveCardCharacteristics, getLandRulesDefinition, getLandManaAbilityOptions as getPrintedLandManaAbilityOptions, getLandManaOptions as getPrintedLandManaOptions, hasCreatureSubtype, isCreature } from '../rules-characteristics.mjs'
import { landHasRule } from '../engine/card-definition.mjs'
import { COLORED_COSTS_ONLY, abilitySpendKinds, reduceManaAbilityCosts } from '../engine/mana-ability-helpers.mjs'
import { hasPlayerEffect } from '../rules-state/player-effects.mjs'
import { hasSpendOtherManaOnlyAsColorless, hasSpendWhiteAsAnyColor } from '../engine/domains/layers-and-text.mjs'
import { parseChosenTypeManaRestriction, typeLineHasSubtype, anyOfRestrictionParts } from './mana-restrictions.mjs'
import { cardHasRule, getCardRuleDefinition } from '../card-rules.mjs'
import { replaceLandManaAbilityOptions } from '../engine/mana-and-layer-rules.mjs'
import { MANA_COLORS, MANA_SYMBOL_BY_COLOR as MANA_COLOR_SYMBOLS } from '../../shared/mana-cost.ts'

export { MANA_COLORS, MANA_COLOR_SYMBOLS }
const GENERIC_MANA_PAYMENT_ORDER = ['colorless', ...MANA_COLORS.filter((color) => color !== 'colorless')]

export function getLandManaOptionsForGame(card, seats = [], turnState) {
  const options = getPrintedLandManaOptions(card, seats, turnState)
  // B29: "if a land is tapped for mana, it produces ... instead" (engine/b29-mana-layers-keywords.mjs).
  const replacedOptions = replaceLandManaAbilityOptions(
    card, options.map((color) => ({ colors: [color] })), seats, turnState,
  )
  return [...new Set(replacedOptions.flatMap((option) => option.colors))]
}

export function getLandManaAbilityOptionsForGame(card, seats = [], turnState) {
  const options = getPrintedLandManaAbilityOptions(card, seats, turnState)
  // Cost reductions first: the replacements remember each option object they return.
  const reduced = reduceManaAbilityCosts(card, options, seats, turnState, getCardRuleDefinition)
  return replaceLandManaAbilityOptions(card, reduced, seats, turnState)
}

function getManaPaymentAsAnyColor(
  seat,
  manaCost,
  spellRestrictions,
  allowAnyColor = false,
  allowAnyType = false,
  allowedColorSubstitutions = {},
  onlyColorlessForNonWhite = false,
  allowSnowAsAnyColor = false,
) {
  const colors = MANA_COLORS
  const sources = []
  for (const color of colors) {
    const total = seat.manaCounters?.[color] ?? 0
    const snow = seat.snowManaCounters?.[color] ?? 0
    if (!Number.isSafeInteger(total) || total < 0
      || !Number.isSafeInteger(snow) || snow < 0 || snow > total) return null
    if (total > snow) sources.push({ color, remaining: total - snow })
    if (snow > 0) sources.push({ color, snow: true, remaining: snow })
  }
  const restrictedPools = Object.fromEntries(spellRestrictions.map((restriction) => [
    restriction,
    seat.restrictedManaCounters?.[restriction] ?? {},
  ]))
  for (const restriction of spellRestrictions) {
    for (const color of colors) {
      const amount = restrictedPools[restriction][color] ?? 0
      if (!Number.isSafeInteger(amount) || amount < 0) return null
      if (amount > 0) sources.push({ color, restriction, remaining: amount })
    }
  }
  const payment = Object.fromEntries(colors.map((color) => [color, 0]))
  const snowPayment = Object.fromEntries(colors.map((color) => [color, 0]))
  const restrictedPaymentByKind = Object.fromEntries(spellRestrictions.map((restriction) => [
    restriction,
    Object.fromEntries(colors.map((color) => [color, 0])),
  ]))
  const take = (source, amount) => {
    const spent = Math.min(source.remaining, amount)
    source.remaining -= spent
    payment[source.color] += spent
    if (source.snow) snowPayment[source.color] += spent
    if (source.restriction) {
      restrictedPaymentByKind[source.restriction][source.color] += spent
    }
    return spent
  }
  const takeFor = (amount, predicate, order) => {
    let remaining = amount
    for (const source of order) {
      if (remaining === 0) break
      if (source.remaining === 0 || !predicate(source)) continue
      remaining -= take(source, remaining)
    }
    return remaining
  }
  for (const color of colors) {
    const amount = manaCost[color] ?? 0
    if (!Number.isSafeInteger(amount) || amount < 0) return null
    const exactSources = sources.filter((source) =>
      source.color === color && source.remaining > 0)
    const remaining = takeFor(amount, (source) => {
      if (onlyColorlessForNonWhite && source.color !== 'white') {
        return color === 'colorless'
      }
      return source.color === color
        || allowedColorSubstitutions[color]?.includes(source.color)
        || allowAnyType
        || allowAnyColor && color !== 'colorless'
        || allowSnowAsAnyColor && source.snow === true && color !== 'colorless'
    }, [
      ...exactSources,
      ...sources.filter((source) => source.color !== color && source.remaining > 0),
    ])
    if (remaining > 0) return null
  }
  const snowCost = manaCost.snow ?? 0
  const genericCost = manaCost.generic ?? 0
  if (![snowCost, genericCost].every((amount) =>
    Number.isSafeInteger(amount) && amount >= 0)) return null
  const snowRemaining = takeFor(
    snowCost,
    (source) => source.snow === true,
    sources.filter((source) => source.snow === true),
  )
  if (snowRemaining > 0) return null
  let genericRemaining = genericCost
  // B4: mana that can't pay generic costs (engine/mana-spend-kinds.mjs).
  genericRemaining = takeFor(genericRemaining, (source) => source.restriction !== COLORED_COSTS_ONLY, sources)
  if (genericRemaining > 0) return null
  Object.defineProperty(payment, 'snowManaByColor', { value: snowPayment })
  const restrictedPayment = Object.fromEntries(colors.map((color) => [
    color,
    Object.values(restrictedPaymentByKind).reduce(
      (total, kindPayment) => total + kindPayment[color],
      0,
    ),
  ]))
  Object.defineProperty(payment, 'restrictedManaByColor', { value: restrictedPayment })
  Object.defineProperty(payment, 'restrictedManaByKind', { value: restrictedPaymentByKind })
  return payment
}

export function getActivatedAbilityManaRestrictions(sourceCard, characteristics, seat, ability = null) {
  const typeLine = characteristics?.typeLine ?? sourceCard?.type_line ?? ''
  const [, subtypeLine = ''] = typeLine.split(/\s+[—-]\s+/, 2)
  const subtypes = new Set(subtypeLine.split(/\s+/).map((subtype) =>
    subtype.toLocaleLowerCase('en')))
  const isLandSource = /\bLand\b/i.test(typeLine.split('—', 1)[0])
  const isArtifactSource = /\bArtifact\b/i.test(typeLine.split('—', 1)[0])
  const isCreatureSource = isCreature(sourceCard, characteristics)
  const colors = characteristics?.colors ?? sourceCard?.colors ?? []
  const matchesTypedRestriction = (restriction) => {
      const parsed = parseChosenTypeManaRestriction(restriction)
      if (!parsed) return false
      const matchesType = typeLineHasSubtype(typeLine, parsed.creatureType)
        || (isCreatureSource
          && hasCreatureSubtype(sourceCard, parsed.creatureType, characteristics))
      return matchesType
        && (parsed.kind === 'chosen-type'
          || isCreatureSource && parsed.kind === 'creature-type')
  }
  const chosenTypeRestrictions = Object.keys(seat?.restrictedManaCounters ?? {}).filter(matchesTypedRestriction)
  const unlocksRoomDoor = Boolean([
    ...(Array.isArray(ability?.instructions) ? ability.instructions : []),
    ...(Array.isArray(ability?.effect) ? ability.effect : []),
  ].some((instruction) =>
    instruction?.type === 'effectProgram' && instruction.program?.some((step) => step?.op === 'unlockDoor')))
  const kinds = [
    'activated-abilities-only',
    'powerstone',
    ...(unlocksRoomDoor ? ['unlock-door'] : []),
    ...(isLandSource ? ['land-source'] : []),
    ...(isArtifactSource ? ['artifact', 'artifact-ability'] : []),
    ...(isCreatureSource ? ['creature'] : []),
    ...(['Cleric', 'Rogue', 'Warrior', 'Wizard'].some((subtype) =>
      typeLineHasSubtype(typeLine, subtype))
      ? ['cleric-rogue-warrior-wizard']
      : []),
    ...(subtypes.has('assassin') ? ['assassin-or-freerunning'] : []),
    ...(subtypes.has('dragon') ? ['dragon-spell-or-ability'] : []),
    ...(subtypes.has('dragon') && isCreatureSource ? ['dragon-creature'] : []),
    ...(subtypes.has('hero') ? ['hero'] : []),
    ...(subtypes.has('mount') ? ['mount'] : []),
    ...(subtypes.has('myr') ? ['myr'] : []),
    ...(subtypes.has('ally') ? ['subtype-spell:ally'] : []),
    ...(subtypes.has('villain') ? ['villain'] : []),
    ...(subtypes.has('eldrazi') && colors.length === 0 ? ['colorless-eldrazi'] : []),
    ...(colors.length === 0 ? ['colorless'] : []),
    ...((ability?.cost?.mana?.colorless ?? ability?.manaCost?.colorless ?? 0) > 0 ? ['cost-with-colorless-mana'] : []),
    ...(subtypes.has('time') && subtypes.has('lord') || subtypes.has('alien')
      ? ['time-lord-or-alien']
      : []),
    ...chosenTypeRestrictions,
    // B4: engine/mana-spend-kinds.mjs.
    ...abilitySpendKinds({ creatureSource: isCreatureSource, equip: ability?.keywordAbility === 'equip', typeLine,
      // A14: the foretell special action's payment.
      foretell: ability?.keywordAbility === 'foretell', powerUp: ability?.keywordAbility === 'powerUp',
      classLevel: [...(ability?.effect ?? []), ...(ability?.instructions ?? [])].some((e) =>
        Array.isArray(e?.program) && e.program.some((s) => s?.op === 'gainClassLevel')) }),
  ]
  // MX1: composite restrictions with one of these parts.
  return [...kinds, ...Object.keys(seat?.restrictedManaCounters ?? {}).filter((restriction) =>
    (anyOfRestrictionParts(restriction) ?? []).some((part) => kinds.includes(part) || matchesTypedRestriction(part)))]
}

export function getManaPayment(
  seat,
  manaCost,
  spellRestriction,
  allowAnyColor = false,
  allowAnyType = false,
  tableSeats = [],
  extraSubstitutionsOrSnow = null,
  allowSnowAsAnyColorArg = false,
) {
  const allowSnowAsAnyColor = typeof extraSubstitutionsOrSnow === 'boolean' ? extraSubstitutionsOrSnow : allowSnowAsAnyColorArg
  const extraSubstitutions = extraSubstitutionsOrSnow && typeof extraSubstitutionsOrSnow === 'object' ? extraSubstitutionsOrSnow : null
  if (!manaCost || typeof manaCost !== 'object') return null
  const spellRestrictions = Array.isArray(spellRestriction)
    ? [...new Set(spellRestriction)]
    : spellRestriction ? [spellRestriction] : []
  const sourceAllowsAnyColor = (seat.battlefieldCards ?? []).some((card) =>
    (card.oracle_text ?? '').split(/\r?\n/).some((line) =>
      line.trim() === 'You may spend mana as though it were mana of any color.'))
  const tableAllowsAnyColor = tableSeats.some((tableSeat) =>
    (tableSeat.battlefieldCards ?? []).some((card) =>
      cardHasRule(card, 'allowsAnyColorManaForAllPlayers') === true))
  const seatAllowsWhiteAsRed = (seat.battlefieldCards ?? []).some((card) =>
    cardHasRule(card, 'allowsWhiteManaAsRedForController') === true)
  const seatScope = tableSeats.length > 0 ? tableSeats : [seat]
  const seatOtherManaOnlyColorless = hasSpendOtherManaOnlyAsColorless(seatScope, null, seat.id, cardHasRule)
  const seatAllowsWhiteAsAny = seatOtherManaOnlyColorless
    || seat.spendWhiteAsAnyColorTurnNumber !== undefined
    || hasSpendWhiteAsAnyColor(seatScope, null, seat.id, cardHasRule, hasPlayerEffect)
  const hasExtraSubs = extraSubstitutions && typeof extraSubstitutions === 'object' && Object.keys(extraSubstitutions).length > 0
  if (allowAnyColor || allowAnyType || allowSnowAsAnyColor || sourceAllowsAnyColor || tableAllowsAnyColor
    || seatAllowsWhiteAsRed || seatAllowsWhiteAsAny || seatOtherManaOnlyColorless || hasExtraSubs) {
    const baseSubs = seatAllowsWhiteAsAny
      ? { blue: ['white'], black: ['white'], red: ['white'], green: ['white'] }
      : seatAllowsWhiteAsRed ? { red: ['white'] } : {}
    const substitutions = hasExtraSubs ? { ...baseSubs } : baseSubs
    if (hasExtraSubs) {
      for (const [k, vals] of Object.entries(extraSubstitutions)) {
        substitutions[k] = [...new Set([...(substitutions[k] ?? []), ...vals])]
      }
    }
    return getManaPaymentAsAnyColor(
      seat,
      manaCost,
      spellRestrictions,
      allowAnyColor || sourceAllowsAnyColor || tableAllowsAnyColor,
      allowAnyType,
      substitutions,
      seatOtherManaOnlyColorless,
      allowSnowAsAnyColor,
    )
  }
  const payment = {}
  const snowPayment = Object.fromEntries(MANA_COLORS.map((color) => [color, 0]))
  const manaPool = {}
  const snowPool = {}
  const restrictedPayment = Object.fromEntries(MANA_COLORS.map((color) => [color, 0]))
  const restrictedPools = Object.fromEntries(spellRestrictions.map((restriction) => [
    restriction,
    seat.restrictedManaCounters?.[restriction] ?? {},
  ]))
  for (const restriction of spellRestrictions) {
    for (const color of MANA_COLORS) {
      const amount = restrictedPools[restriction][color] ?? 0
      if (!Number.isSafeInteger(amount) || amount < 0) return null
    }
  }
  const restrictedPaymentByKind = Object.fromEntries(spellRestrictions.map((restriction) => [
    restriction,
    Object.fromEntries(MANA_COLORS.map((color) => [color, 0])),
  ]))
  const restrictedPoolByColor = Object.fromEntries(MANA_COLORS.map((color) => [
    color,
    spellRestrictions.reduce((total, restriction) =>
      total + (restrictedPools[restriction][color] ?? 0), 0),
  ]))
  const payRestricted = (color, amount) => {
    let remaining = amount
    for (const restriction of spellRestrictions) {
      const available = (restrictedPools[restriction][color] ?? 0)
        - restrictedPaymentByKind[restriction][color]
      const spent = Math.min(remaining, available)
      restrictedPaymentByKind[restriction][color] += spent
      restrictedPayment[color] += spent
      remaining -= spent
    }
    return remaining === 0
  }
  for (const color of MANA_COLORS) {
    const amount = manaCost[color] ?? 0
    const available = seat.manaCounters?.[color] ?? 0
    const snowAvailable = seat.snowManaCounters?.[color] ?? 0
    if (!Number.isSafeInteger(amount) || amount < 0
      || !Number.isSafeInteger(available) || available < 0
      || !Number.isSafeInteger(snowAvailable) || snowAvailable < 0
      || snowAvailable > available) return null
    // B4: mana that can pay only colored symbols goes to them first (it can't pay the generic part).
    const coloredOnly = spellRestrictions.includes(COLORED_COSTS_ONLY)
      ? Math.max(0, Math.min(amount, restrictedPools[COLORED_COSTS_ONLY][color] ?? 0)) : 0
    if (coloredOnly > 0) {
      restrictedPaymentByKind[COLORED_COSTS_ONLY][color] += coloredOnly
      restrictedPayment[color] += coloredOnly
    }
    const normalNeed = Math.min(amount - coloredOnly, available)
    const ordinaryUsed = Math.min(normalNeed, available - snowAvailable)
    const snowUsed = normalNeed - ordinaryUsed
    const restrictedUsed = amount - coloredOnly - normalNeed
    const restrictedAvailable = restrictedPoolByColor[color] - coloredOnly
    if (!Number.isSafeInteger(restrictedAvailable) || restrictedAvailable < 0
      || restrictedUsed > restrictedAvailable
      || !payRestricted(color, restrictedUsed)) return null
    manaPool[color] = available
    snowPool[color] = snowAvailable
    payment[color] = amount
    snowPayment[color] = snowUsed
  }
  const generic = manaCost.generic ?? 0
  const snow = manaCost.snow ?? 0
  if (!Number.isSafeInteger(generic) || generic < 0
    || !Number.isSafeInteger(snow) || snow < 0) return null
  let snowRemaining = snow
  for (const color of GENERIC_MANA_PAYMENT_ORDER) {
    const availableSnow = snowPool[color] - snowPayment[color]
    const spent = Math.min(snowRemaining, availableSnow)
    payment[color] += spent
    snowPayment[color] += spent
    snowRemaining -= spent
  }
  if (snowRemaining > 0) return null
  let genericRemaining = generic
  for (const color of GENERIC_MANA_PAYMENT_ORDER) {
    // B4: restricted mana already paid for a colored symbol isn't ordinary mana.
    const ordinaryAvailable = Math.max(
      0,
      manaPool[color] - snowPool[color] - (payment[color] - snowPayment[color] - restrictedPayment[color]),
    )
    const spent = Math.min(genericRemaining, ordinaryAvailable)
    payment[color] += spent
    genericRemaining -= spent
  }
  for (const color of GENERIC_MANA_PAYMENT_ORDER) {
    const availableSnow = snowPool[color] - snowPayment[color]
    const spent = Math.min(genericRemaining, availableSnow)
    payment[color] += spent
    snowPayment[color] += spent
    genericRemaining -= spent
  }
  for (const restriction of spellRestrictions) {
    // B4: mana that can't pay generic costs (engine/mana-spend-kinds.mjs).
    if (restriction === COLORED_COSTS_ONLY) continue
    for (const color of GENERIC_MANA_PAYMENT_ORDER) {
      const availableRestricted = (restrictedPools[restriction][color] ?? 0)
        - restrictedPaymentByKind[restriction][color]
      const spent = Math.min(genericRemaining, availableRestricted)
      payment[color] += spent
      restrictedPaymentByKind[restriction][color] += spent
      restrictedPayment[color] += spent
      genericRemaining -= spent
    }
  }
  if (genericRemaining > 0) return null
  for (const color of MANA_COLORS) {
    let restrictedRemaining = Math.max(0, payment[color] - snowPayment[color])
    restrictedPayment[color] = 0
    for (const restriction of spellRestrictions) {
      const allocated = Math.min(
        restrictedRemaining,
        restrictedPaymentByKind[restriction][color],
      )
      restrictedPaymentByKind[restriction][color] = allocated
      restrictedPayment[color] += allocated
      restrictedRemaining -= allocated
    }
  }
  Object.defineProperty(payment, 'snowManaByColor', { value: snowPayment })
  Object.defineProperty(payment, 'restrictedManaByColor', { value: restrictedPayment })
  Object.defineProperty(payment, 'restrictedManaByKind', { value: restrictedPaymentByKind })
  return payment
}

export function spendManaPayment(seat, payment) {
  const spentLandManaProvenance = []
  for (const color of MANA_COLORS) {
    const amount = payment[color] ?? 0
    const currentMana = seat.manaCounters[color] ?? 0
    const restrictedKinds = payment.restrictedManaByKind
      ?? (payment.restrictedManaKind
        ? { [payment.restrictedManaKind]: payment.restrictedManaByColor ?? {} }
        : {})
    const restrictedUsed = Object.values(restrictedKinds)
      .reduce((total, kindPayment) => total + (kindPayment?.[color] ?? 0), 0)
    const normalUsed = amount - restrictedUsed
    const eotBefore = seat.endOfTurnManaCounters && Number.isSafeInteger(seat.endOfTurnManaCounters[color])
      ? Math.max(0, seat.endOfTurnManaCounters[color])
      : 0
    const fbBefore = color === 'red' && seat.firebendingManaCounters && Number.isSafeInteger(seat.firebendingManaCounters.red)
      ? Math.max(0, seat.firebendingManaCounters.red)
      : 0
    const ordinaryBefore = Math.max(0, currentMana - eotBefore - fbBefore)
    const fromOrdinary = Math.min(normalUsed, ordinaryBefore)
    const fromFirebending = Math.min(normalUsed - fromOrdinary, fbBefore)
    const fromEndOfTurn = Math.min(normalUsed - fromOrdinary - fromFirebending, eotBefore)
    seat.manaCounters[color] -= normalUsed
    if (seat.endOfTurnManaCounters
      && Number.isSafeInteger(seat.endOfTurnManaCounters[color])) {
      seat.endOfTurnManaCounters[color] = Math.max(
        0,
        eotBefore - fromEndOfTurn,
      )
    }
    for (const [restriction, kindPayment] of Object.entries(restrictedKinds)) {
      const kindUsed = kindPayment?.[color] ?? 0
      const restricted = seat.restrictedManaCounters?.[restriction]
      if (kindUsed > 0 && restricted && Number.isSafeInteger(restricted[color])) {
        restricted[color] = Math.max(0, restricted[color] - kindUsed)
      }
    }
    if (seat.snowManaCounters && Number.isSafeInteger(seat.snowManaCounters[color])) {
      const snowUsed = payment.snowManaByColor?.[color]
      const fallbackSnowUsed = Math.max(0, normalUsed - (currentMana - seat.snowManaCounters[color]))
      seat.snowManaCounters[color] = Math.max(
        0,
        seat.snowManaCounters[color] - (Number.isSafeInteger(snowUsed) ? snowUsed : fallbackSnowUsed),
      )
    }
    if (color === 'red' && seat.firebendingManaCounters && Number.isSafeInteger(seat.firebendingManaCounters.red)) {
      seat.firebendingManaCounters.red = Math.max(0, fbBefore - fromFirebending)
    }
    const provenance = seat.landManaProvenance ?? []
    const consumeProvenance = (amountToConsume, restriction) => {
      let remainingToConsume = amountToConsume
      for (let index = provenance.length - 1; index >= 0 && remainingToConsume > 0; index -= 1) {
        const entryRestriction = provenance[index].spellRestriction
        if (provenance[index].color !== color
          || (restriction === undefined
            ? entryRestriction !== undefined
            : entryRestriction !== restriction)) continue
        spentLandManaProvenance.push(provenance[index])
        provenance.splice(index, 1)
        remainingToConsume -= 1
      }
    }
    consumeProvenance(normalUsed)
    for (const [restriction, kindPayment] of Object.entries(restrictedKinds)) {
      consumeProvenance(kindPayment?.[color] ?? 0, restriction)
    }
  }
  return spentLandManaProvenance
}


export function getActiveCardFace(card) {
  if (!Array.isArray(card?.card_faces) || card.card_faces.length === 0) return card
  return card.card_faces[card.isTransformed === true ? 1 : 0] ?? null
}


export function getCardTypes(card) {
  return getActiveCardFace(card)?.type_line?.split(/\s+[—-]\s+/, 2) ?? []
}

export function isLand(card) {
  return card?.isForestLandFaceDown === true || (!card?.isFlipped && /\bLand\b/i.test(getCardTypes(card)[0] ?? ''))
}

export function isBasicLand(card) {
  const [types] = getCardTypes(card)
  return /\bBasic\b/i.test(types ?? '') && /\bLand\b/i.test(types ?? '')
}

export function hasSubtype(card, subtype, seats = [], turnState = {}) {
  if (landHasRule(getLandRulesDefinition(card), 'everyNonbasicLandType')
    && ['Cave', 'Desert', 'Gate', 'Lair', 'Locus', 'Mine', 'Power-Plant', 'Sphere', 'Tower', "Urza's"]
      .some((candidate) => candidate.toLocaleLowerCase('en') === subtype.toLocaleLowerCase('en'))) {
    return true
  }
  const [, subtypes = ''] = deriveCardCharacteristics(
    card,
    turnState?.continuousEffects ?? [],
    seats,
    turnState,
  ).typeLine.split(/\s+[—-]\s+/, 2)
  const basicOnly = /^basic\s+/i.test(subtype)
  const requiredSubtype = subtype.replace(/^basic\s+/i, '')
  const actualSubtypes = subtypes.match(/[A-Za-z]+(?:['-][A-Za-z]+)*/g) ?? []
  return (!basicOnly || isBasicLand(card))
    && actualSubtypes.some((actualSubtype) =>
      actualSubtype.toLocaleLowerCase('en') === requiredSubtype.toLocaleLowerCase('en'))
}


export function controlledLands(seat) {
  return (seat.battlefieldCards ?? []).filter((card) => isLand(card) && !card.isFlipped)
}

