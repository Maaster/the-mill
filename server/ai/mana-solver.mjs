// Driver-agnostic AI mana solver built directly on server/auto-tap.mjs
// so UI auto-tap and AI mana planning share one source of truth.

import {
  addManaToPool,
  canManaPayCost,
  clonePool,
  collectAutoTapSources,
  computeManaShortfall,
  isSimpleDownsideFreeManaOption,
  planAutoTap,
} from '../../shared/auto-tap.ts'

import {
  ALL_MANA_COLORS,
  COLORED_MANA,
  MANA_COLOR_BY_SYMBOL as SYMBOL_TO_COLOR,
  MANA_SYMBOL_BY_COLOR as COLOR_TO_SYMBOL,
} from '../../shared/mana-cost.ts'
import { hasSummoningSickness } from '../rules-state/serialized-action-helpers.mjs'

export {
  addManaToPool,
  canManaPayCost,
  clonePool,
  COLORED_MANA,
  computeManaShortfall,
  isSimpleDownsideFreeManaOption,
  planAutoTap,
}

function hasCardSubtype(card, subtype) {
  const subtypeLine = (card?.type_line ?? '').split(/\s+[—-]\s+/, 2)[1] ?? ''
  const escaped = subtype.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const isFaceDown = card?.isDisguisedFaceDown === true
    || card?.isMorphedFaceDown === true
    || card?.isCloakedFaceDown === true
    || card?.isManifestedFaceDown === true
  const hasChangeling = !isFaceDown
    && Array.isArray(card?.keywords)
    && card.keywords.some((kw) => String(kw).toLowerCase() === 'changeling')
  return hasChangeling || new RegExp(`\\b${escaped}\\b`, 'i').test(subtypeLine)
}

export function getLandManaAbilityChoices(card) {
  if (Array.isArray(card?.landManaAbilityOptions) && card.landManaAbilityOptions.length > 0) {
    return card.landManaAbilityOptions
  }
  const options = card?.landManaOptions ?? (card?.basicLandManaColor ? [card.basicLandManaColor] : [])
  return options.map((color) => ({ colors: [color] }))
}

export function isLandManaOptionAvailable(seats, cardId, optionData) {
  const owner = seats.find((seat) => seat.battlefieldCards?.some((card) => card.id === cardId))
  if (!owner) return false
  if (optionData?.requiresEmptyManaPool
    && Object.values(owner.manaCounters ?? {}).some((amount) => amount > 0)) {
    return false
  }
  if (optionData?.exileGraveyardCardCount !== undefined) {
    const nonTokens = (owner.graveyardCards ?? []).filter((card) => card.isToken !== true).length
    if (nonTokens < optionData.exileGraveyardCardCount) return false
  }
  if (optionData?.requiresLandCount !== undefined) {
    const landCount = (owner.battlefieldCards ?? []).filter((card) => /\bLand\b/i.test(card.type_line ?? '')).length
    if (landCount < optionData.requiresLandCount) return false
  }
  if (Array.isArray(optionData?.requiresSubtypes) && optionData.requiresSubtypes.length > 0) {
    const hasMatch = (owner.battlefieldCards ?? []).some((card) =>
      optionData.requiresSubtypes.some((subtype) => hasCardSubtype(card, subtype)))
    if (!hasMatch) return false
  }
  if (optionData?.activationCondition?.type === 'chargeCountersAtLeast') {
    const card = owner.battlefieldCards.find((c) => c.id === cardId)
    const charge = card?.counters?.charge ?? card?.counters?.['charge'] ?? 0
    if (charge < optionData.activationCondition.minimum) return false
  }
  if (!optionData?.anyColorFromOpponentLand
    && !optionData?.anyColorAmongLegendaryCreatureCardsInGraveyard
    && !optionData?.anyColorAmongControlledGates
    && !optionData?.anyTypeAmongControlledGates) {
    return true
  }

  const color = optionData.colors?.[0]
  if (!color || optionData.colors.length !== 1) return false

  if (optionData.anyColorFromOpponentLand) {
    return seats
      .filter((seat) => seat.id !== owner.id)
      .some((seat) => (seat.battlefieldCards ?? []).some((land) =>
        (land.landManaOptions ?? (land.basicLandManaColor ? [land.basicLandManaColor] : [])).includes(color)))
  }
  if (optionData.anyColorAmongControlledGates || optionData.anyTypeAmongControlledGates) {
    return (owner.battlefieldCards ?? []).some((land) =>
      hasCardSubtype(land, 'Gate') && (land.landManaOptions ?? []).includes(color))
  }
  const colorSymbol = COLOR_TO_SYMBOL[color]
  return Boolean(colorSymbol && (owner.graveyardCards ?? []).some((graveyardCard) =>
    /\bLegendary\b/i.test(graveyardCard.type_line ?? '')
    && /\bCreature\b/i.test(graveyardCard.type_line ?? '')
    && graveyardCard.colors?.includes(colorSymbol)))
}

function getChoiceColorsForManaOption(seats, seat, option) {
  if (option.manaChoice === 'color' || option.manaChoice === 'colors') {
    return Array.isArray(option.colors) && option.colors.length > 0
      ? option.colors.filter((c) => COLORED_MANA.includes(c))
      : [...COLORED_MANA]
  }
  if (option.manaChoice === 'commanderColor') {
    // Check commander color identity from commander/partner cards or mana_cost/colors
    const commanders = [seat.commanderCard, seat.partnerCommanderCard].filter(Boolean)
    const found = new Set()
    for (const cmd of commanders) {
      for (const sym of cmd.color_identity ?? cmd.colors ?? []) {
        const mapped = SYMBOL_TO_COLOR[sym]
        if (mapped && COLORED_MANA.includes(mapped)) found.add(mapped)
      }
      const manaText = [cmd.mana_cost, cmd.oracle_text, ...(cmd.card_faces ?? []).map((f) => `${f.mana_cost ?? ''} ${f.oracle_text ?? ''}`)].join(' ')
      for (const [sym, col] of Object.entries(SYMBOL_TO_COLOR)) {
        if (col !== 'colorless' && manaText.includes(`{${sym}}`)) found.add(col)
      }
    }
    return found.size > 0 ? [...found] : []
  }
  if (option.manaChoice === 'controlledPermanentColor') {
    const found = new Set()
    for (const card of seat.battlefieldCards ?? []) {
      for (const sym of card.colors ?? []) {
        const mapped = SYMBOL_TO_COLOR[sym]
        if (mapped && COLORED_MANA.includes(mapped)) found.add(mapped)
      }
    }
    return [...found]
  }
  if (option.manaChoice === 'basicLandColor') {
    const found = new Set()
    for (const card of seat.battlefieldCards ?? []) {
      if (!/\bBasic\b/i.test(card.type_line ?? '') || !/\bLand\b/i.test(card.type_line ?? '')) continue
      for (const col of card.landManaOptions ?? (card.basicLandManaColor ? [card.basicLandManaColor] : [])) {
        if (COLORED_MANA.includes(col)) found.add(col)
      }
    }
    return [...found]
  }
  return []
}

function isSimpleAiFallbackManaOption(seats, seat, option, { minLifeBuffer = 2 } = {}) {
  if (option.manaCost || option.manaCostAlternatives) return false
  if ((option.energyCost ?? 0) > 0) return false
  if (option.sacrificeCreatureForMana || option.sacrificeSubtypeForMana || option.sacrificeXSubtype) return false
  if (option.tapCreatureForMana) return false
  if (option.exileGraveyardCardCount !== undefined) return false
  if (option.amountX || option.rhysticPayment) return false
  if (option.addDepletionCounter || option.removeMiningCounter || option.sacrificeWhenNoMiningCounters) return false
  if (option.scaling || option.spellRestriction || option.spendEffect) return false
  if (option.requiresEmptyManaPool) return false
  const lifeCost = option.lifeCost ?? 0
  const damage = typeof option.damage === 'number' ? option.damage : 0
  const lifeHit = lifeCost + damage
  if (minLifeBuffer > 0) {
    if (lifeHit > 0 && (seat.lifeTotal ?? 20) <= lifeHit + minLifeBuffer) return false
  } else if (lifeCost > 0 && (seat.lifeTotal ?? 20) < lifeCost) {
    return false
  }
  if (option.manaChoice) {
    const choices = getChoiceColorsForManaOption(seats, seat, option)
    return choices.length > 0
  }
  return Array.isArray(option.colors) && option.colors.length > 0
}

function expandColors(colors, amount) {
  if (typeof amount === 'number' && amount > 1 && colors.length === 1) {
    return Array.from({ length: amount }, () => colors[0])
  }
  return [...colors]
}

export function collectAiManaSources(seats, seat, { allowDownside = false, turnState = null, minLifeBuffer = 2 } = {}) {
  const isAvailable = (cardId, option) => isLandManaOptionAvailable(seats, cardId, option)
  const getChoices = (card) => {
    if (hasSummoningSickness(card, turnState)) return []
    return getLandManaAbilityChoices(card)
  }

  if (!allowDownside) {
    const sources = collectAutoTapSources(seat, getChoices, isAvailable)
    return { sources, optionMetaByKey: new Map() }
  }

  const sources = []
  const optionMetaByKey = new Map()

  for (const card of seat.battlefieldCards ?? []) {
    if (card.isFlipped) continue
    if ((card.rotation ?? 0) !== 0) continue
    if (hasSummoningSickness(card, turnState)) continue

    const rawOptions = getChoices(card)
    const eligible = []
    const seenBundles = new Set()

    rawOptions.forEach((option, index) => {
      const downsideFree = isSimpleDownsideFreeManaOption(option)
      if (!downsideFree && !isSimpleAiFallbackManaOption(seats, seat, option, { minLifeBuffer })) return
      if (!isAvailable(card.id, option)) return

      const candidateVariants = option.manaChoice
        ? getChoiceColorsForManaOption(seats, seat, option).map((chosenColor) => ({
            colors: expandColors([chosenColor], option.amount),
            manaColor: chosenColor,
          }))
        : [{ colors: expandColors(option.colors, option.amount), manaColor: undefined }]

      for (const variant of candidateVariants) {
        const bundleKey = `${[...variant.colors].sort().join('+')}:${variant.manaColor ?? ''}`
        if (seenBundles.has(bundleKey)) continue
        seenBundles.add(bundleKey)
        const label = variant.colors.map((c) => `{${COLOR_TO_SYMBOL[c]}}`).join('')
        eligible.push({
          manaOptionIndex: index,
          colors: variant.colors,
          label,
        })
        optionMetaByKey.set(`${card.id}:${index}:${label}`, {
          manaColor: variant.manaColor,
          triggeredManaColors: Array.isArray(card.triggeredManaColorChoices) && card.triggeredManaColorChoices.length > 0
            ? card.triggeredManaColorChoices.flatMap((choice) =>
                Array.from({ length: choice.amount ?? 1 }, () => choice.colors?.[0] ?? 'green'))
            : undefined,
        })
      }
    })

    if (eligible.length === 0) continue

    const isLand = /\bLand\b/i.test(card.type_line ?? '')
    const isBasicLand = /\bBasic\b/i.test(card.type_line ?? '') && isLand
    const signature = eligible
      .map((o) => [...o.colors].sort().join('+'))
      .sort()
      .join('|')

    sources.push({
      cardId: card.id,
      name: card.name,
      imageUrl: card.isTransformed && card.backImageUrl ? card.backImageUrl : (card.imageUrl ?? ''),
      isBasicLand,
      isLand,
      options: eligible,
      signature,
    })
  }

  return { sources, optionMetaByKey }
}

export function parseManaCostString(manaCostStr, { extraGeneric = 0, xValue = 0, payPhyrexianWithLife = false } = {}) {
  const baseCost = {}
  const hybridChoices = []
  const phyrexianColors = []
  let hasX = false
  let xCount = 0

  const add = (key, amount) => {
    if (amount <= 0) return
    baseCost[key] = (baseCost[key] ?? 0) + amount
  }

  if (extraGeneric > 0) add('generic', extraGeneric)

  const tokens = typeof manaCostStr === 'string'
    ? [...manaCostStr.matchAll(/\{([^}]+)\}/g)].map((m) => m[1].trim().toUpperCase())
    : []

  for (const token of tokens) {
    if (token === 'X') {
      hasX = true
      xCount += 1
      if (xValue > 0) add('generic', xValue)
      continue
    }
    if (/^\d+$/.test(token)) {
      add('generic', Number(token))
      continue
    }
    if (token === 'S') {
      add('snow', 1)
      continue
    }
    if (SYMBOL_TO_COLOR[token]) {
      add(SYMBOL_TO_COLOR[token], 1)
      continue
    }
    if (token.includes('/')) {
      const parts = token.split('/')
      if (parts.includes('P')) {
        const colorPart = parts.find((p) => p !== 'P')
        const mapped = SYMBOL_TO_COLOR[colorPart]
        if (mapped) {
          phyrexianColors.push(mapped)
          if (!payPhyrexianWithLife) add(mapped, 1)
        }
        continue
      }
      const options = []
      for (const p of parts) {
        if (SYMBOL_TO_COLOR[p]) options.push({ key: SYMBOL_TO_COLOR[p], amount: 1 })
        else if (/^\d+$/.test(p)) options.push({ key: 'generic', amount: Number(p) })
      }
      if (options.length > 0) hybridChoices.push(options)
    }
  }

  return { cost: baseCost, hasX, xCount, hybridChoices, phyrexianColors }
}

function expandHybridCosts(baseCost, hybridChoices) {
  if (!hybridChoices || hybridChoices.length === 0) return [baseCost]
  let variants = [{ ...baseCost }]
  for (const options of hybridChoices) {
    const next = []
    for (const v of variants) {
      for (const opt of options) {
        const copy = { ...v }
        copy[opt.key] = (copy[opt.key] ?? 0) + opt.amount
        next.push(copy)
      }
    }
    // Cap combinatorial explosion on rare multi-hybrid cards
    variants = next.slice(0, 16)
  }
  return variants
}

function enrichSelections(selections, optionMetaByKey, seat) {
  return selections.map((sel) => {
    const label = sel.colors.map((c) => `{${COLOR_TO_SYMBOL[c]}}`).join('')
    const meta = optionMetaByKey.get(`${sel.cardId}:${sel.manaOptionIndex}:${label}`)
    const card = seat.battlefieldCards?.find((c) => c.id === sel.cardId)
    const triggeredManaColors = meta?.triggeredManaColors
      ?? (Array.isArray(card?.triggeredManaColorChoices) && card.triggeredManaColorChoices.length > 0
        ? card.triggeredManaColorChoices.flatMap((choice) =>
            Array.from({ length: choice.amount ?? 1 }, () => choice.colors?.[0] ?? 'green'))
        : undefined)
    return {
      cardId: sel.cardId,
      manaOptionIndex: sel.manaOptionIndex,
      colors: sel.colors,
      ...(meta?.manaColor ? { manaColor: meta.manaColor } : {}),
      ...(triggeredManaColors ? { triggeredManaColors } : {}),
    }
  })
}

function solveSingleNeededCost(seats, seat, neededCost, flags = {}, turnState = null, { minLifeBuffer = 2 } = {}) {
  const pool = seat?.manaCounters ?? {}
  if (canManaPayCost(pool, neededCost, flags)) {
    return { canPay: true, status: 'already-paid', selections: [], usedFallback: false }
  }

  // Pass 1: exact UI auto-tapper (downside-free mana sources)
  const primary = collectAiManaSources(seats, seat, { allowDownside: false, turnState, minLifeBuffer })
  const primaryPlan = planAutoTap(pool, primary.sources, neededCost, flags)
  if (primaryPlan.status === 'already-paid') {
    return { canPay: true, status: 'already-paid', selections: [], usedFallback: false }
  }
  if (primaryPlan.status === 'unambiguous') {
    return {
      canPay: true,
      status: 'unambiguous',
      selections: enrichSelections(primaryPlan.selections, primary.optionMetaByKey, seat),
      usedFallback: false,
    }
  }
  if (primaryPlan.status === 'ambiguous') {
    return {
      canPay: true,
      status: 'ambiguous',
      selections: enrichSelections(primaryPlan.suggested, primary.optionMetaByKey, seat),
      usedFallback: false,
    }
  }

  // Pass 2: allow pain lands & simple manaChoice lands/rocks (Command Tower, Arcane Signet, etc.)
  const fallback = collectAiManaSources(seats, seat, { allowDownside: true, turnState, minLifeBuffer })
  const fallbackPlan = planAutoTap(pool, fallback.sources, neededCost, flags)
  if (fallbackPlan.status === 'already-paid') {
    return { canPay: true, status: 'already-paid', selections: [], usedFallback: true }
  }
  if (fallbackPlan.status === 'unambiguous') {
    return {
      canPay: true,
      status: 'unambiguous',
      selections: enrichSelections(fallbackPlan.selections, fallback.optionMetaByKey, seat),
      usedFallback: true,
    }
  }
  if (fallbackPlan.status === 'ambiguous') {
    return {
      canPay: true,
      status: 'ambiguous',
      selections: enrichSelections(fallbackPlan.suggested, fallback.optionMetaByKey, seat),
      usedFallback: true,
    }
  }

  return { canPay: false, status: 'insufficient', selections: [], usedFallback: true }
}

export function solveManaForCost(seats, seat, costInput, { flags = {}, extraGeneric = 0, xValue = 0, turnState = null, minLifeBuffer = 2 } = {}) {
  if (!seat) return { canPay: false, status: 'insufficient', selections: [] }

  if (typeof costInput === 'string') {
    const parsed = parseManaCostString(costInput, { extraGeneric, xValue })
    const variants = expandHybridCosts(parsed.cost, parsed.hybridChoices)
    for (const variant of variants) {
      const result = solveSingleNeededCost(seats, seat, variant, flags, turnState, { minLifeBuffer })
      if (result.canPay) return { ...result, resolvedCost: variant, parsed }
    }
    return { canPay: false, status: 'insufficient', selections: [], parsed }
  }

  const normalized = { ...(costInput ?? {}) }
  if (extraGeneric > 0) normalized.generic = (normalized.generic ?? 0) + extraGeneric
  const hybridChoices = Array.isArray(normalized.hybrid)
    ? normalized.hybrid.map((pair) => pair.map((color) => ({ key: color, amount: 1 })))
    : []
  delete normalized.hybrid

  const variants = expandHybridCosts(normalized, hybridChoices)
  for (const variant of variants) {
    const result = solveSingleNeededCost(seats, seat, variant, flags, turnState, { minLifeBuffer })
    if (result.canPay) return { ...result, resolvedCost: variant }
  }
  return { canPay: false, status: 'insufficient', selections: [] }
}

export function estimateTotalAvailableMana(seats, seat, turnState = null) {
  const pool = clonePool(seat?.manaCounters)
  const poolTotal = ALL_MANA_COLORS.reduce((sum, c) => sum + pool[c], 0)
  const { sources } = collectAiManaSources(seats, seat, { allowDownside: true, turnState })
  const sourceMax = sources.reduce((sum, src) => {
    const best = Math.max(0, ...src.options.map((o) => o.colors.length))
    return sum + best
  }, 0)
  return poolTotal + sourceMax
}
