// Driver-agnostic AI mana solver built directly on shared/auto-tap.ts
// so UI auto-tap and AI mana planning share one source of truth.

import {
  addManaToPool,
  canManaPayCost,
  clonePool,
  collectAutoTapSources,
  computeManaShortfall,
  getLandManaAbilityChoices,
  hasCardSubtype,
  isLandManaOptionAvailable,
  isSimpleDownsideFreeManaOption,
  planAutoTap,
} from '../../shared/auto-tap.ts'

import {
  ALL_MANA_COLORS,
  COLORED_MANA,
  MANA_COLOR_BY_SYMBOL as SYMBOL_TO_COLOR,
  MANA_SYMBOL_BY_COLOR as COLOR_TO_SYMBOL,
} from '../../shared/mana-cost.ts'
import { getPlayerStatics } from '../card-rules.mjs'
import { hasSummoningSickness } from '../rules-state/serialized-action-helpers.mjs'

export {
  addManaToPool,
  canManaPayCost,
  clonePool,
  COLORED_MANA,
  computeManaShortfall,
  getLandManaAbilityChoices,
  hasCardSubtype,
  isLandManaOptionAvailable,
  isSimpleDownsideFreeManaOption,
  planAutoTap,
}

const VALID_MANA_COST_KEYS = new Set([...ALL_MANA_COLORS, 'generic', 'snow'])

export function isLifePaymentProhibited(seats, turnState, seat, options = {}) {
  if (!seat) return true
  if (options?.prohibitLifePayment === true || options?.allowLifePayment === false) return true
  if (seat.cantPayLife === true || seat.cantLoseLife === true || seat.lifeTotalCantChange === true) {
    return true
  }
  const playerEffects = Array.isArray(turnState?.playerEffects) ? turnState.playerEffects : []
  if (playerEffects.some((eff) =>
    eff
    && (eff.seatId === undefined || eff.seatId === seat.id)
    && (eff.kind === 'cantLoseLife'
      || eff.kind === 'lifeTotalCantChange'
      || eff.kind === 'lifeTotalCantChangeUntilYourNextTurn'))) {
    return true
  }
  if (Array.isArray(seats) && turnState && turnState.rulesEnabled !== false && Number.isInteger(seat.id)) {
    try {
      const statics = getPlayerStatics(seats, turnState, seat.id)
      if (statics?.cantLoseLife === true || statics?.lifeTotalCantChange === true) {
        return true
      }
    } catch {
      // Ignore static evaluation errors on minimal unit-test states.
    }
  }
  return false
}

function getChoiceColorsForManaOption(seats, seat, option) {
  if (option.manaChoice === 'color' || option.manaChoice === 'colors') {
    return Array.isArray(option.colors) && option.colors.length > 0
      ? option.colors.filter((c) => COLORED_MANA.includes(c))
      : [...COLORED_MANA]
  }
  if (option.manaChoice === 'commanderColor') {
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

  const autoTapContext = {
    includeActivatedManaAbilities: true,
    seats: Array.isArray(seats) ? seats : [],
    turnNumber: turnState?.turnNumber,
  }
  const filteredSeat = {
    ...seat,
    battlefieldCards: (seat?.battlefieldCards ?? []).filter((c) => !hasSummoningSickness(c, turnState)),
  }

  if (!allowDownside) {
    const sources = collectAutoTapSources(filteredSeat, getChoices, isAvailable, autoTapContext)
    return { sources, optionMetaByKey: new Map() }
  }

  const activatedSourcesById = new Map(
    collectAutoTapSources(filteredSeat, () => [], () => false, autoTapContext).map((src) => [src.cardId, src]),
  )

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

    if (eligible.length === 0) {
      const actSrc = activatedSourcesById.get(card.id)
      if (actSrc) sources.push(actSrc)
      continue
    }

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
        const colorParts = parts.filter((p) => p !== 'P').map((p) => SYMBOL_TO_COLOR[p]).filter(Boolean)
        if (colorParts.length === 1) {
          phyrexianColors.push(colorParts[0])
          if (!payPhyrexianWithLife) add(colorParts[0], 1)
        } else if (colorParts.length > 1) {
          const options = colorParts.map((col) => ({ key: col, amount: 1, wayToken: col }))
          if (payPhyrexianWithLife) options.push({ key: null, amount: 0, lifeCost: 2, wayToken: 'life2' })
          hybridChoices.push(options)
        }
        continue
      }
      const options = []
      for (const p of parts) {
        if (SYMBOL_TO_COLOR[p]) {
          const col = SYMBOL_TO_COLOR[p]
          options.push({ key: col, amount: 1, wayToken: col })
        } else if (/^\d+$/.test(p)) {
          const amt = Number(p)
          options.push({ key: 'generic', amount: amt, wayToken: amt === 2 ? 'generic2' : 'generic' })
        }
      }
      if (options.length > 0) hybridChoices.push(options)
    }
  }

  return { cost: baseCost, hasX, xCount, hybridChoices, phyrexianColors }
}

function normalizeHybridGroup(group) {
  if (!Array.isArray(group)) return []
  const normalized = []
  for (const token of group) {
    if (token === 'life2') {
      normalized.push({ key: null, amount: 0, lifeCost: 2, wayToken: 'life2' })
    } else if (token === 'generic2') {
      normalized.push({ key: 'generic', amount: 2, lifeCost: 0, wayToken: 'generic2' })
    } else if (typeof token === 'string' && VALID_MANA_COST_KEYS.has(token)) {
      normalized.push({ key: token, amount: 1, lifeCost: 0, wayToken: token })
    } else if (token && typeof token === 'object' && ('key' in token || 'lifeCost' in token)) {
      normalized.push({
        key: token.key ?? null,
        amount: token.amount ?? 0,
        lifeCost: token.lifeCost ?? 0,
        wayToken: token.wayToken ?? token.key ?? 'pay',
      })
    }
  }
  return normalized
}

function expandHybridCostVariants(baseCost, hybridChoices, { lifeTotal = 20, lifePaymentProhibited = false } = {}) {
  if (!hybridChoices || hybridChoices.length === 0) {
    return [{ cost: { ...baseCost }, wayTokens: [], wayValue: 'pay', lifeCost: 0 }]
  }
  let variants = [{ cost: { ...baseCost }, wayTokens: [], lifeCost: 0 }]
  for (const rawOptions of hybridChoices) {
    const options = normalizeHybridGroup(rawOptions)
    if (options.length === 0) continue
    const next = []
    for (const v of variants) {
      for (const opt of options) {
        const nextLife = v.lifeCost + (opt.lifeCost ?? 0)
        if ((opt.lifeCost ?? 0) > 0) {
          // Phyrexian 'life2': 0 mana only when lifeTotal >= 3 (or nextLife + 1 for multi-Phyrexian) and life payment is allowed.
          if (lifePaymentProhibited || lifeTotal < nextLife + 1) continue
        }
        const copy = { ...v.cost }
        if (opt.key && opt.amount > 0) {
          copy[opt.key] = (copy[opt.key] ?? 0) + opt.amount
        }
        next.push({
          cost: copy,
          wayTokens: [...v.wayTokens, opt.wayToken],
          lifeCost: nextLife,
        })
      }
    }
    variants = next.slice(0, 24)
    if (variants.length === 0) return []
  }
  return variants.map((v) => ({
    ...v,
    wayValue: v.wayTokens.length > 0 ? v.wayTokens.join('+') : 'pay',
  }))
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
    const chosenColor = sel.chosenManaColor ?? meta?.manaColor
    return {
      cardId: sel.cardId,
      manaOptionIndex: sel.manaOptionIndex,
      colors: sel.colors,
      ...(sel.kind ? { kind: sel.kind } : {}),
      ...(typeof sel.abilityIndex === 'number' ? { abilityIndex: sel.abilityIndex } : {}),
      ...(chosenColor ? { manaColor: chosenColor, chosenManaColor: chosenColor } : {}),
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

export function solveManaForCost(
  seats,
  seat,
  costInput,
  {
    flags = {},
    extraGeneric = 0,
    xValue = 0,
    turnState = null,
    minLifeBuffer = 2,
    prohibitLifePayment = false,
    allowLifePayment = true,
  } = {},
) {
  if (!seat) return { canPay: false, status: 'insufficient', selections: [] }
  const lifeTotal = Number(seat.lifeTotal ?? 20)
  const lifePaymentProhibited = isLifePaymentProhibited(seats, turnState, seat, {
    prohibitLifePayment,
    allowLifePayment,
  })

  if (typeof costInput === 'string') {
    const parsed = parseManaCostString(costInput, { extraGeneric, xValue })
    const variants = expandHybridCostVariants(parsed.cost, parsed.hybridChoices, {
      lifeTotal,
      lifePaymentProhibited,
    })
    for (const variant of variants) {
      const result = solveSingleNeededCost(seats, seat, variant.cost, flags, turnState, { minLifeBuffer })
      if (result.canPay) {
        return {
          ...result,
          resolvedCost: variant.cost,
          chosenWay: variant.wayValue,
          lifeCost: variant.lifeCost,
          parsed,
        }
      }
    }
    // If printed string had Phyrexian mana ({W/P}) and mana payment couldn't afford it, allow life payment if safe
    if (parsed.phyrexianColors.length > 0 && !lifePaymentProhibited && lifeTotal >= parsed.phyrexianColors.length * 2 + 1) {
      const parsedWithLife = parseManaCostString(costInput, { extraGeneric, xValue, payPhyrexianWithLife: true })
      const lifeVariants = expandHybridCostVariants(parsedWithLife.cost, parsedWithLife.hybridChoices, {
        lifeTotal,
        lifePaymentProhibited,
      })
      for (const variant of lifeVariants) {
        const result = solveSingleNeededCost(seats, seat, variant.cost, flags, turnState, { minLifeBuffer })
        if (result.canPay) {
          return {
            ...result,
            resolvedCost: variant.cost,
            chosenWay: 'life2',
            lifeCost: parsed.phyrexianColors.length * 2 + variant.lifeCost,
            parsed,
          }
        }
      }
    }
    return { canPay: false, status: 'insufficient', selections: [], parsed }
  }

  const rawCost = costInput ?? {}
  const normalized = {}
  for (const [k, v] of Object.entries(rawCost)) {
    if (k === 'hybrid') continue
    if (VALID_MANA_COST_KEYS.has(k) && typeof v === 'number' && v > 0) {
      normalized[k] = v
    }
  }
  if (extraGeneric > 0) normalized.generic = (normalized.generic ?? 0) + extraGeneric
  const hybridGroups = Array.isArray(rawCost.hybrid) ? rawCost.hybrid : []

  const variants = expandHybridCostVariants(normalized, hybridGroups, {
    lifeTotal,
    lifePaymentProhibited,
  })
  for (const variant of variants) {
    const result = solveSingleNeededCost(seats, seat, variant.cost, flags, turnState, { minLifeBuffer })
    if (result.canPay) {
      return {
        ...result,
        resolvedCost: variant.cost,
        chosenWay: variant.wayValue,
        lifeCost: variant.lifeCost,
      }
    }
  }
  return { canPay: false, status: 'insufficient', selections: [] }
}

export { solveManaForCost as planManaForCost }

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
