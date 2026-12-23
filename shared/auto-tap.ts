// Browser-safe, shared auto-tap mana planner used by both the client UI
// (src/ui/auto-tap.ts) and the server AI mana solver (server/ai/mana-solver.mjs).

import {
  ALL_MANA_COLORS,
  COLORED_MANA,
  formatManaBundleSymbols,
  formatNeededManaCost,
  type ManaColor,
} from './mana-cost.ts'

export { formatManaBundleSymbols, formatNeededManaCost }

export type AutoTapManaColor = ManaColor
export type NeededManaCost = Partial<Record<AutoTapManaColor | 'generic' | 'snow', number>>
export type ManaPool = Record<AutoTapManaColor, number>

export type AutoTapOption = {
  manaOptionIndex: number
  colors: AutoTapManaColor[]
  label: string
  kind?: 'land' | 'ability'
  abilityIndex?: number
  chosenManaColor?: AutoTapManaColor
  activationGenericCost?: number
  sacrificesSource?: boolean
}

export type AutoTapSource = {
  cardId: string
  name: string
  imageUrl: string
  isBasicLand: boolean
  isLand: boolean
  isSnow?: boolean
  isCreature?: boolean
  isFilter?: boolean
  isSacrifice?: boolean
  options: AutoTapOption[]
  signature: string
}

export type AutoTapSelection = {
  cardId: string
  manaOptionIndex: number
  colors: AutoTapManaColor[]
  kind?: 'land' | 'ability'
  abilityIndex?: number
  chosenManaColor?: AutoTapManaColor
  activationGenericCost?: number
  sacrificesSource?: boolean
}

export type AutoTapCostFlags = {
  allowAnyColor?: boolean
  allowAnyType?: boolean
  snowManaCounters?: Partial<ManaPool>
  usableRestrictedMana?: Partial<ManaPool>
}

export type AutoTapPlanResult =
  | { status: 'already-paid' }
  | { status: 'insufficient' }
  | { status: 'unambiguous'; selections: AutoTapSelection[] }
  | {
    status: 'ambiguous'
    sources: AutoTapSource[]
    suggested: AutoTapSelection[]
    remainingNeed: NeededManaCost
  }

function emptyPool(): ManaPool {
  return { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
}

export function clonePool(pool: Partial<ManaPool> | undefined): ManaPool {
  const next = emptyPool()
  if (!pool) return next
  for (const color of ALL_MANA_COLORS) {
    next[color] = Math.max(0, Number(pool[color] ?? 0))
  }
  return next
}

export function addManaToPool(pool: ManaPool, colors: readonly AutoTapManaColor[]): ManaPool {
  const next = clonePool(pool)
  for (const color of colors) next[color] += 1
  return next
}

const COLOR_TO_SYMBOL: Record<AutoTapManaColor, string> = {
  white: 'W',
  blue: 'U',
  black: 'B',
  red: 'R',
  green: 'G',
  colorless: 'C',
}

export function hasCardSubtype(
  card: {
    type_line?: string
    keywords?: readonly string[]
    isDisguisedFaceDown?: boolean
    isMorphedFaceDown?: boolean
    isCloakedFaceDown?: boolean
    isManifestedFaceDown?: boolean
  } | null | undefined,
  subtype: string,
): boolean {
  if (!card) return false
  const subtypeLine = (card.type_line ?? '').split(/\s+[—-]\s+/, 2)[1] ?? ''
  const escapedSubtype = subtype.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const isFaceDown = card.isDisguisedFaceDown === true
    || card.isMorphedFaceDown === true
    || card.isCloakedFaceDown === true
    || card.isManifestedFaceDown === true
  const hasChangeling = !isFaceDown
    && Array.isArray(card.keywords)
    && card.keywords.some((keyword) => String(keyword).toLocaleLowerCase('en') === 'changeling')
  return hasChangeling || new RegExp(`\\b${escapedSubtype}\\b`, 'i').test(subtypeLine)
}

export type AutoTapManaOptionLike = {
  colors?: readonly AutoTapManaColor[]
  amount?: number
  requiresEmptyManaPool?: boolean
  exileGraveyardCardCount?: number
  requiresLandCount?: number
  requiresSubtypes?: readonly string[]
  activationCondition?: { type?: string; minimum?: number }
  anyColorFromOpponentLand?: boolean
  anyColorAmongLegendaryCreatureCardsInGraveyard?: boolean
  anyColorAmongControlledGates?: boolean
  anyTypeAmongControlledGates?: boolean
  manaCost?: unknown
  manaCostAlternatives?: unknown
  lifeCost?: number
  damage?: number
  damageAmount?: unknown
  opponentLifeGain?: number
  energyCost?: number
  sacrificeCreatureForMana?: unknown
  sacrificeSubtypeForMana?: unknown
  sacrificeXSubtype?: unknown
  tapCreatureForMana?: unknown
  amountX?: unknown
  manaChoice?: unknown
  rhysticPayment?: unknown
  addDepletionCounter?: unknown
  removeMiningCounter?: unknown
  sacrificeWhenNoMiningCounters?: unknown
  scaling?: unknown
  spellRestriction?: unknown
  spendEffect?: unknown
}

export type AutoTapCardLike = {
  id: string
  name: string
  type_line?: string
  imageUrl?: string
  backImageUrl?: string
  isTransformed?: boolean
  isFlipped?: boolean
  rotation?: number
  triggeredManaColorChoices?: readonly unknown[]
  keywords?: readonly string[]
  isDisguisedFaceDown?: boolean
  isMorphedFaceDown?: boolean
  isCloakedFaceDown?: boolean
  isManifestedFaceDown?: boolean
  chargeCounters?: number
  counters?: Record<string, number | undefined>
  enteredTurnNumber?: number
  colors?: readonly string[]
  produced_mana?: readonly string[]
  color_identity?: readonly string[]
  mana_cost?: string
  oracle_text?: string
  landManaOptions?: AutoTapManaColor[]
  basicLandManaColor?: AutoTapManaColor
  landActivatedAbilities?: readonly AutoTapActivatedManaAbilityLike[]
}

export type AutoTapActivatedManaAbilityLike = {
  unpayable?: true
  manaAbility?: boolean
  tapCost?: boolean
  untapSource?: boolean
  sacrificeSource?: boolean
  manaCost?: Partial<Record<AutoTapManaColor | 'snow' | 'generic', number>>
  lifeCost?: number
  energyCost?: number
  discardCardCount?: number
  exileSource?: boolean
  sacrificeLandCost?: boolean
  sacrificeDesertCost?: boolean
  graveyardCostCount?: number
  additionalPermanentCost?: unknown
  manaChoice?: string
  manaChoiceColors?: readonly AutoTapManaColor[]
  instructions?: readonly Record<string, unknown>[]
}

export type AutoTapSourceContext = {
  includeActivatedManaAbilities?: boolean
  seats?: readonly {
    id: number
    isEliminated?: boolean
    battlefieldCards?: readonly AutoTapCardLike[]
    graveyardCards?: readonly AutoTapGraveyardCardLike[]
    commanderCard?: AutoTapCardLike | null
    partnerCommanderCard?: AutoTapCardLike | null
  }[]
  turnNumber?: number
}

export type AutoTapGraveyardCardLike = {
  isToken?: boolean
  type_line?: string
  colors?: readonly string[]
}

export function getLandManaAbilityChoices<TOption extends AutoTapManaOptionLike = AutoTapManaOptionLike>(
  card: {
    landManaAbilityOptions?: TOption[]
    landManaOptions?: AutoTapManaColor[]
    basicLandManaColor?: AutoTapManaColor
  } | null | undefined,
): TOption[] {
  if (Array.isArray(card?.landManaAbilityOptions) && card.landManaAbilityOptions.length > 0) {
    return card.landManaAbilityOptions
  }
  const options = card?.landManaOptions ?? (card?.basicLandManaColor ? [card.basicLandManaColor] : [])
  return options.map((color) => ({ colors: [color] }) as unknown as TOption)
}

export function isLandManaOptionAvailable(
  seats: readonly {
    id: number
    manaCounters?: Partial<Record<string, number>>
    battlefieldCards?: readonly AutoTapCardLike[]
    graveyardCards?: readonly AutoTapGraveyardCardLike[]
  }[],
  cardId: string,
  optionData: AutoTapManaOptionLike | null | undefined,
): boolean {
  const owner = seats.find((seat) => seat.battlefieldCards?.some((card) => card.id === cardId))
  if (!owner) return false
  if (optionData?.requiresEmptyManaPool
    && Object.values(owner.manaCounters ?? {}).some((amount) => (amount ?? 0) > 0)) {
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
      optionData.requiresSubtypes!.some((subtype) => hasCardSubtype(card, subtype)))
    if (!hasMatch) return false
  }
  if (optionData?.activationCondition?.type === 'chargeCountersAtLeast') {
    const card = owner.battlefieldCards?.find((c) => c.id === cardId)
    const charge = typeof card?.chargeCounters === 'number'
      ? card.chargeCounters
      : (card?.counters?.charge ?? 0)
    if (charge < (optionData.activationCondition.minimum ?? 0)) return false
  }
  if (!optionData?.anyColorFromOpponentLand
    && !optionData?.anyColorAmongLegendaryCreatureCardsInGraveyard
    && !optionData?.anyColorAmongControlledGates
    && !optionData?.anyTypeAmongControlledGates) {
    return true
  }

  const color = optionData.colors?.[0]
  if (!color || optionData.colors?.length !== 1) return false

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

export function mergeManaPools(
  base: Partial<ManaPool> | undefined,
  extra: Partial<ManaPool> | undefined,
): ManaPool {
  const next = clonePool(base)
  if (!extra) return next
  for (const color of ALL_MANA_COLORS) {
    next[color] += Math.max(0, Number(extra[color] ?? 0))
  }
  return next
}

export function mergeUsableRestrictedMana(
  basePool: Partial<ManaPool> | undefined,
  restrictedManaCounters: Partial<Record<string, Partial<ManaPool>>> | undefined,
  allowedRestrictions?: readonly string[] | string | null,
): ManaPool {
  const next = clonePool(basePool)
  if (!restrictedManaCounters) return next
  const keys = allowedRestrictions == null
    ? []
    : Array.isArray(allowedRestrictions)
      ? [...new Set(allowedRestrictions)]
      : [allowedRestrictions]
  for (const restriction of keys) {
    const pool = restrictedManaCounters[restriction]
    if (!pool) continue
    for (const color of ALL_MANA_COLORS) {
      next[color] += Math.max(0, Number(pool[color] ?? 0))
    }
  }
  return next
}

export function computeManaShortfall(
  pool: Partial<ManaPool> | undefined,
  cost: NeededManaCost,
  flags: AutoTapCostFlags = {},
): NeededManaCost {
  const available = mergeManaPools(pool, flags.usableRestrictedMana)
  const snowAvailable = emptyPool()
  if (flags.snowManaCounters) {
    for (const color of ALL_MANA_COLORS) {
      snowAvailable[color] = Math.min(available[color], Math.max(0, Number(flags.snowManaCounters[color] ?? 0)))
    }
  }
  const spendFromColor = (color: AutoTapManaColor, amount: number): number => {
    const used = Math.min(available[color], amount)
    const ordinaryAvailable = Math.max(0, available[color] - snowAvailable[color])
    const ordinaryUsed = Math.min(used, ordinaryAvailable)
    const snowUsed = used - ordinaryUsed
    available[color] -= used
    snowAvailable[color] -= snowUsed
    return used
  }

  const shortfall: NeededManaCost = {}

  let flexibleColoredNeed = 0
  for (const color of COLORED_MANA) {
    const need = Math.max(0, cost[color] ?? 0)
    if (need === 0) continue
    if (flags.allowAnyType) {
      flexibleColoredNeed += need
    } else if (flags.allowAnyColor) {
      flexibleColoredNeed += need
    } else {
      const used = spendFromColor(color, need)
      if (need - used > 0) shortfall[color] = need - used
    }
  }

  const colorlessNeed = Math.max(0, cost.colorless ?? 0)
  if (colorlessNeed > 0) {
    if (flags.allowAnyType) {
      flexibleColoredNeed += colorlessNeed
    } else {
      const used = spendFromColor('colorless', colorlessNeed)
      if (colorlessNeed - used > 0) shortfall.colorless = colorlessNeed - used
    }
  }

  let snowRemaining = Math.max(0, cost.snow ?? 0)
  if (snowRemaining > 0) {
    for (const color of ALL_MANA_COLORS) {
      if (snowRemaining <= 0) break
      const used = Math.min(snowAvailable[color], snowRemaining)
      if (used > 0) {
        snowAvailable[color] -= used
        available[color] -= used
        snowRemaining -= used
      }
    }
    if (snowRemaining > 0) shortfall.snow = snowRemaining
  }

  let genericNeed = Math.max(0, cost.generic ?? 0) + flexibleColoredNeed
  if (flags.allowAnyColor && !flags.allowAnyType && flexibleColoredNeed > 0) {
    // Any-color spend still requires colored mana for colored pips, while generic takes any mana.
    let coloredLeft = flexibleColoredNeed
    for (const color of COLORED_MANA) {
      const used = spendFromColor(color, coloredLeft)
      coloredLeft -= used
    }
    genericNeed = Math.max(0, cost.generic ?? 0) + coloredLeft
  }

  const totalRemainingPool = ALL_MANA_COLORS.reduce((sum, c) => sum + available[c], 0)
  if (genericNeed > totalRemainingPool) {
    shortfall.generic = genericNeed - totalRemainingPool
  }
  return shortfall
}

export function canManaPayCost(
  pool: Partial<ManaPool> | undefined,
  cost: NeededManaCost,
  flags: AutoTapCostFlags = {},
): boolean {
  const shortfall = computeManaShortfall(pool, cost, flags)
  return Object.values(shortfall).every((amount) => !amount || amount <= 0)
}

export function isSimpleDownsideFreeManaOption(option: AutoTapManaOptionLike): boolean {
  if (!Array.isArray(option.colors) || option.colors.length === 0) return false
  if (option.manaCost || option.manaCostAlternatives) return false
  if ((option.lifeCost ?? 0) > 0) return false
  if ((option.damage ?? 0) > 0 || option.damageAmount) return false
  if ((option.opponentLifeGain ?? 0) > 0) return false
  if ((option.energyCost ?? 0) > 0) return false
  if (option.sacrificeCreatureForMana || option.sacrificeSubtypeForMana || option.sacrificeXSubtype) return false
  if (option.tapCreatureForMana) return false
  if (option.exileGraveyardCardCount !== undefined) return false
  if (option.amountX || option.manaChoice || option.rhysticPayment) return false
  if (option.addDepletionCounter || option.removeMiningCounter || option.sacrificeWhenNoMiningCounters) return false
  if (option.scaling || option.spellRestriction || option.spendEffect) return false
  if (option.requiresEmptyManaPool) return false
  return true
}

function expandOptionColors(option: AutoTapManaOptionLike): AutoTapManaColor[] {
  const colors = option.colors ?? []
  if (typeof option.amount === 'number' && option.amount > 1 && colors.length === 1) {
    return Array.from({ length: option.amount }, () => colors[0])
  }
  return [...colors]
}

function getActivatedAbilityManaOptions(
  card: AutoTapCardLike,
  seat: {
    battlefieldCards: readonly AutoTapCardLike[]
    graveyardCards?: readonly AutoTapGraveyardCardLike[]
    commanderCard?: AutoTapCardLike | null
    partnerCommanderCard?: AutoTapCardLike | null
  },
  context: AutoTapSourceContext,
): AutoTapOption[] {
  const abilities = card.landActivatedAbilities
  if (!Array.isArray(abilities) || abilities.length === 0) return []

  const isCreature = /\bCreature\b/i.test(card.type_line ?? '')
  const hasHaste = (card.keywords ?? []).some((k) => String(k).toLocaleLowerCase('en') === 'haste')
  if (isCreature && !hasHaste && typeof context.turnNumber === 'number' && card.enteredTurnNumber === context.turnNumber) {
    return []
  }

  const SYMBOL_TO_COLOR: Record<string, AutoTapManaColor> = {
    W: 'white', U: 'blue', B: 'black', R: 'red', G: 'green', C: 'colorless',
  }
  const BASIC_SUBTYPE_COLOR: Record<string, AutoTapManaColor> = {
    plains: 'white', island: 'blue', swamp: 'black', mountain: 'red', forest: 'green',
  }
  const options: AutoTapOption[] = []
  const seen = new Set<string>()

  const pushOption = (opt: AutoTapOption) => {
    const key = `${[...opt.colors].sort().join('+')}:${opt.activationGenericCost ?? 0}:${opt.sacrificesSource ? 1 : 0}:${opt.chosenManaColor ?? ''}`
    if (seen.has(key)) return
    seen.add(key)
    options.push(opt)
  }

  abilities.forEach((ability, abilityIndex) => {
    if (!ability || ability.unpayable === true || ability.manaAbility !== true) return
    if (ability.untapSource === true) return
    if (ability.tapCost === false && ability.sacrificeSource !== true) return
    if ((ability.lifeCost ?? 0) > 0 || (ability.energyCost ?? 0) > 0) return
    if ((ability.discardCardCount ?? 0) > 0 || ability.exileSource === true) return
    if (ability.sacrificeLandCost === true || ability.sacrificeDesertCost === true) return
    if ((ability.graveyardCostCount ?? 0) > 0 || ability.additionalPermanentCost) return

    const mc = ability.manaCost ?? {}
    const hasColoredCost = ALL_MANA_COLORS.some((c) => (mc[c] ?? 0) > 0) || (mc.snow ?? 0) > 0
    if (hasColoredCost) return
    const activationGenericCost = Math.max(0, Number(mc.generic ?? 0))
    const sacrificesSource = ability.sacrificeSource === true

    if (ability.manaChoice) {
      let allowed: AutoTapManaColor[] = []
      if (ability.manaChoice === 'color') {
        allowed = [...COLORED_MANA]
      } else if (ability.manaChoice === 'colors') {
        allowed = Array.isArray(ability.manaChoiceColors) ? [...ability.manaChoiceColors] : [...COLORED_MANA]
      } else if (ability.manaChoice === 'commanderColor') {
        const found = new Set<AutoTapManaColor>()
        for (const cmd of [seat.commanderCard, seat.partnerCommanderCard].filter(Boolean)) {
          for (const sym of cmd!.color_identity ?? cmd!.colors ?? []) {
            const c = SYMBOL_TO_COLOR[sym.toUpperCase()]
            if (c && c !== 'colorless') found.add(c)
          }
          for (const m of String(cmd!.mana_cost ?? '').matchAll(/\{([^}]+)\}/g)) {
            for (const ch of m[1].toUpperCase().match(/[WUBRG]/g) ?? []) {
              const c = SYMBOL_TO_COLOR[ch]
              if (c && c !== 'colorless') found.add(c)
            }
          }
        }
        allowed = [...found]
      } else if (ability.manaChoice === 'legendaryPermanentColor') {
        const found = new Set<AutoTapManaColor>()
        for (const perm of seat.battlefieldCards) {
          const [types = ''] = (perm.type_line ?? '').split(/\s+[—-]\s+/, 2)
          if (!/\bLegendary\b/i.test(types) || !/\bCreature\b|\bPlaneswalker\b/i.test(types)) continue
          for (const sym of perm.colors ?? []) {
            const c = SYMBOL_TO_COLOR[sym.toUpperCase()]
            if (c && c !== 'colorless') found.add(c)
          }
        }
        allowed = [...found]
      } else if (ability.manaChoice === 'basicLandColor') {
        const found = new Set<AutoTapManaColor>()
        for (const land of seat.battlefieldCards) {
          const [types = '', subtypes = ''] = (land.type_line ?? '').split(/\s+[—-]\s+/, 2)
          if (!/\bBasic\b/i.test(types) || !/\bLand\b/i.test(types)) continue
          for (const st of subtypes.split(/\s+/)) {
            const c = BASIC_SUBTYPE_COLOR[st.toLocaleLowerCase('en')]
            if (c) found.add(c)
          }
        }
        allowed = [...found]
      } else if (ability.manaChoice === 'controlledLandColor' || ability.manaChoice === 'opponentLandColor') {
        const found = new Set<AutoTapManaColor>()
        const poolSeats = ability.manaChoice === 'controlledLandColor'
          ? [seat]
          : (context.seats ?? []).filter((s) => s.battlefieldCards !== seat.battlefieldCards && !s.isEliminated)
        for (const candidateSeat of poolSeats) {
          for (const land of candidateSeat.battlefieldCards ?? []) {
            const [types = '', subtypes = ''] = (land.type_line ?? '').split(/\s+[—-]\s+/, 2)
            if (!/\bLand\b/i.test(types)) continue
            for (const st of subtypes.split(/\s+/)) {
              const c = BASIC_SUBTYPE_COLOR[st.toLocaleLowerCase('en')]
              if (c) found.add(c)
            }
            for (const sym of land.produced_mana ?? []) {
              const c = SYMBOL_TO_COLOR[sym.toUpperCase()]
              if (c && c !== 'colorless') found.add(c)
            }
            for (const opt of land.landManaOptions ?? []) {
              if (opt !== 'colorless') found.add(opt)
            }
          }
        }
        allowed = [...found]
      } else if (ability.manaChoice === 'graveyardColor') {
        const found = new Set<AutoTapManaColor>()
        for (const gCard of seat.graveyardCards ?? []) {
          for (const sym of gCard.colors ?? []) {
            const c = SYMBOL_TO_COLOR[sym.toUpperCase()]
            if (c && c !== 'colorless') found.add(c)
          }
        }
        allowed = [...found]
      }
      for (const color of allowed) {
        pushOption({
          manaOptionIndex: abilityIndex,
          colors: [color],
          label: formatManaBundleSymbols([color]),
          kind: 'ability',
          abilityIndex,
          chosenManaColor: color,
          ...(activationGenericCost > 0 ? { activationGenericCost } : {}),
          ...(sacrificesSource ? { sacrificesSource: true } : {}),
        })
      }
      return
    }

    const produced: AutoTapManaColor[] = []
    for (const instr of ability.instructions ?? []) {
      const mana = instr?.mana as { color?: string; amount?: number } | undefined
      const col = mana?.color as AutoTapManaColor | undefined
      const amt = Number(mana?.amount ?? 0)
      if (!col || !ALL_MANA_COLORS.includes(col) || !Number.isFinite(amt) || amt <= 0) continue
      for (let i = 0; i < Math.trunc(amt); i += 1) produced.push(col)
    }
    if (produced.length === 0) return
    pushOption({
      manaOptionIndex: abilityIndex,
      colors: produced,
      label: formatManaBundleSymbols(produced),
      kind: 'ability',
      abilityIndex,
      ...(activationGenericCost > 0 ? { activationGenericCost } : {}),
      ...(sacrificesSource ? { sacrificesSource: true } : {}),
    })
  })

  return options
}

export function collectAutoTapSources<
  TCard extends AutoTapCardLike,
  TOption extends AutoTapManaOptionLike,
>(
  seat: {
    battlefieldCards: readonly TCard[]
    graveyardCards?: readonly AutoTapGraveyardCardLike[]
    commanderCard?: AutoTapCardLike | null
    partnerCommanderCard?: AutoTapCardLike | null
  },
  getChoices: (card: TCard) => TOption[],
  isOptionAvailable: (cardId: string, option: TOption) => boolean,
  context: AutoTapSourceContext = {},
): AutoTapSource[] {
  const sources: AutoTapSource[] = []

  for (const card of seat.battlefieldCards) {
    if (card.isFlipped) continue
    if ((card.rotation ?? 0) !== 0) continue
    if (card.triggeredManaColorChoices && card.triggeredManaColorChoices.length > 0) continue

    const rawOptions = getChoices(card)
    const eligible: AutoTapOption[] = []
    const seenBundles = new Set<string>()

    rawOptions.forEach((option, index) => {
      if (!isSimpleDownsideFreeManaOption(option)) return
      if (!isOptionAvailable(card.id, option)) return
      const colors = expandOptionColors(option)
      const bundleKey = [...colors].sort().join('+')
      if (seenBundles.has(bundleKey)) return
      seenBundles.add(bundleKey)
      eligible.push({
        manaOptionIndex: index,
        colors,
        label: formatManaBundleSymbols(colors),
        kind: 'land',
      })
    })

    if (context.includeActivatedManaAbilities === true && eligible.length === 0) {
      eligible.push(...getActivatedAbilityManaOptions(card, seat, context))
    }

    if (eligible.length === 0) continue

    const isLand = /\bLand\b/i.test(card.type_line ?? '')
    const isBasicLand = /\bBasic\b/i.test(card.type_line ?? '') && isLand
    const isSnow = /\bSnow\b/i.test(card.type_line ?? '')
    const isCreature = /\bCreature\b/i.test(card.type_line ?? '')
    const isFilter = eligible.some((o) => (o.activationGenericCost ?? 0) > 0)
    const isSacrifice = eligible.some((o) => o.sacrificesSource === true)
    const baseSignature = eligible
      .map((o) => `${[...o.colors].sort().join('+')}${o.activationGenericCost ? `@${o.activationGenericCost}` : ''}${o.sacrificesSource ? '!' : ''}`)
      .sort()
      .join('|')
    const signature = isSnow ? `S:${baseSignature}` : baseSignature

    sources.push({
      cardId: card.id,
      name: card.name,
      imageUrl: (card.isTransformed && card.backImageUrl ? card.backImageUrl : card.imageUrl) ?? '',
      isBasicLand,
      isLand,
      isSnow,
      ...(isCreature ? { isCreature: true } : {}),
      ...(isFilter ? { isFilter: true } : {}),
      ...(isSacrifice ? { isSacrifice: true } : {}),
      options: eligible,
      signature,
    })
  }

  return sources
}

type SourceGroup = {
  signature: string
  isSnow: boolean
  sources: AutoTapSource[]
  options: AutoTapOption[]
  priority: number
}

function scoreGroupPriority(group: SourceGroup): number {
  const sample = group.sources[0]
  // Lower score = preferred to tap first in Auto-pick heuristic:
  // basic lands < mono lands < mono rocks/dorks < dual lands < multi-color < Signets/filters < Treasures/sacrifices.
  let score = group.options.length * 10
  if (sample.isBasicLand) score -= 8
  else if (sample.isLand) score -= 4
  if (sample.isFilter) score += 12
  if (sample.isSacrifice) score += 30
  const maxProduced = Math.max(...group.options.map((o) => o.colors.length))
  if (maxProduced > 1) score += 6
  return score
}

function isMinimalPlan(
  pool: ManaPool,
  baseSnowPool: ManaPool,
  selections: readonly AutoTapSelection[],
  snowCardIds: ReadonlySet<string>,
  cost: NeededManaCost,
  flags: AutoTapCostFlags,
): boolean {
  for (let i = 0; i < selections.length; i++) {
    let without = clonePool(pool)
    let withoutSnow = clonePool(baseSnowPool)
    for (let j = 0; j < selections.length; j++) {
      if (i === j) continue
      without = addManaToPool(without, selections[j].colors)
      if (snowCardIds.has(selections[j].cardId)) {
        withoutSnow = addManaToPool(withoutSnow, selections[j].colors)
      }
    }
    if (canManaPayCost(without, cost, { ...flags, snowManaCounters: withoutSnow })) return false
  }
  return true
}

type CandidatePlan = {
  selections: AutoTapSelection[]
  planKey: string
  tappedCount: number
  overpay: number
  heuristicScore: number
}

export function planAutoTap(
  poolInput: Partial<ManaPool> | undefined,
  sources: readonly AutoTapSource[],
  cost: NeededManaCost,
  flags: AutoTapCostFlags = {},
): AutoTapPlanResult {
  const basePool = mergeManaPools(poolInput, flags.usableRestrictedMana)
  const baseSnowPool = clonePool(flags.snowManaCounters)
  const innerFlags: AutoTapCostFlags = {
    allowAnyColor: flags.allowAnyColor,
    allowAnyType: flags.allowAnyType,
    snowManaCounters: baseSnowPool,
  }
  if (canManaPayCost(basePool, cost, innerFlags)) return { status: 'already-paid' }

  const remainingNeed = computeManaShortfall(basePool, cost, innerFlags)
  const snowShortfall = remainingNeed.snow ?? 0
  if (snowShortfall > 0) {
    const maxSnowFromSources = sources.reduce(
      (sum, src) => sum + (src.isSnow ? Math.max(...src.options.map((o) => o.colors.length)) : 0),
      0,
    )
    if (maxSnowFromSources < snowShortfall) return { status: 'insufficient' }
  }

  const totalNeed = ALL_MANA_COLORS.reduce(
    (sum, c) => sum + (cost[c] ?? 0),
    (cost.generic ?? 0) + (cost.snow ?? 0),
  )
  const baseTotal = ALL_MANA_COLORS.reduce((sum, c) => sum + basePool[c], 0)
  const minManaNeeded = Math.max(0, totalNeed - baseTotal)

  const maxAvailableMana = sources.reduce(
    (sum, src) => sum + Math.max(...src.options.map((o) => o.colors.length)),
    0,
  )
  if (maxAvailableMana < minManaNeeded) return { status: 'insufficient' }

  const snowCardIds = new Set<string>(sources.filter((src) => src.isSnow === true).map((src) => src.cardId))

  // Group sources by equivalence signature so identical lands (e.g. 3 Forests) aren't ambiguous with each other.
  const groupMap = new Map<string, SourceGroup>()
  for (const source of sources) {
    const existing = groupMap.get(source.signature)
    if (existing) {
      existing.sources.push(source)
    } else {
      const group: SourceGroup = {
        signature: source.signature,
        isSnow: source.isSnow === true,
        sources: [source],
        options: source.options,
        priority: 0,
      }
      group.priority = scoreGroupPriority(group)
      groupMap.set(source.signature, group)
    }
  }
  const groups = [...groupMap.values()].sort((a, b) => a.priority - b.priority)

  // Precompute max mana remaining from group index i..end for fast pruning.
  const suffixMaxMana = new Array<number>(groups.length + 1).fill(0)
  for (let i = groups.length - 1; i >= 0; i--) {
    const perSource = Math.max(...groups[i].options.map((o) => o.colors.length))
    suffixMaxMana[i] = suffixMaxMana[i + 1] + perSource * groups[i].sources.length
  }

  const foundPlans = new Map<string, CandidatePlan>()
  let bestPlan: CandidatePlan | null = null
  let nodesVisited = 0
  const MAX_NODES = 6000
  let searchAborted = false

  // For each group, choose counts per option (sum <= group.sources.length).
  const chosenPerGroup = groups.map((g) => new Array<number>(g.options.length).fill(0))

  function recordCurrentPlan(addedMana: number, currentSnowPool: ManaPool): void {
    const selections: AutoTapSelection[] = []
    const keyParts: string[] = []
    let heuristicScore = 0

    for (let gi = 0; gi < groups.length; gi++) {
      const group = groups[gi]
      let srcIdx = 0
      const optParts: string[] = []
      for (let oi = 0; oi < group.options.length; oi++) {
        const count = chosenPerGroup[gi][oi]
        if (count === 0) continue
        const opt = group.options[oi]
        optParts.push(`${opt.label}x${count}`)
        heuristicScore += count * group.priority
        for (let k = 0; k < count; k++) {
          const src = group.sources[srcIdx++]
          const matchedOpt = src.options.find((o) => o.label === opt.label) ?? src.options[0]
          selections.push({
            cardId: src.cardId,
            manaOptionIndex: matchedOpt.manaOptionIndex,
            colors: matchedOpt.colors,
            ...(matchedOpt.kind ? { kind: matchedOpt.kind } : {}),
            ...(matchedOpt.abilityIndex !== undefined ? { abilityIndex: matchedOpt.abilityIndex } : {}),
            ...(matchedOpt.chosenManaColor ? { chosenManaColor: matchedOpt.chosenManaColor } : {}),
            ...(matchedOpt.activationGenericCost ? { activationGenericCost: matchedOpt.activationGenericCost } : {}),
            ...(matchedOpt.sacrificesSource ? { sacrificesSource: true } : {}),
          })
        }
      }
      if (optParts.length > 0) keyParts.push(`${group.signature}:${optParts.join(',')}`)
    }

    const filterCost = selections.reduce((sum, s) => sum + (s.activationGenericCost ?? 0), 0)
    const effectiveCost = filterCost > 0
      ? { ...cost, generic: (cost.generic ?? 0) + filterCost }
      : cost
    // Never allow a plan that relies solely on filter rocks with no non-filter source to pay their activation cost.
    if (filterCost > 0 && !selections.some((s) => (s.activationGenericCost ?? 0) === 0)) return
    if (!canManaPayCost(
      selections.reduce((p, s) => addManaToPool(p, s.colors), basePool),
      effectiveCost,
      { ...innerFlags, snowManaCounters: currentSnowPool },
    )) return
    if (filterCost === 0 && !isMinimalPlan(basePool, baseSnowPool, selections, snowCardIds, cost, innerFlags)) return

    // Tap non-filter sources first so Signet/filter activation mana ({1}) is already in the pool.
    const orderedSelections = filterCost > 0
      ? [...selections].sort((a, b) => (a.activationGenericCost ?? 0) - (b.activationGenericCost ?? 0))
      : selections

    const planKey = keyParts.join(';')
    if (foundPlans.has(planKey)) return

    const overpay = Math.max(0, baseTotal + addedMana - filterCost - totalNeed)
    const plan: CandidatePlan = {
      selections: orderedSelections,
      planKey,
      tappedCount: orderedSelections.length,
      overpay,
      heuristicScore: heuristicScore + overpay * 25 + orderedSelections.length * 5,
    }
    foundPlans.set(planKey, plan)
    if (!bestPlan || plan.heuristicScore < bestPlan.heuristicScore) {
      bestPlan = plan
    }
  }

  function dfs(
    groupIdx: number,
    optIdx: number,
    remainingInGroup: number,
    currentPool: ManaPool,
    currentSnowPool: ManaPool,
    addedMana: number,
  ): void {
    if (searchAborted) return
    nodesVisited += 1
    if (nodesVisited > MAX_NODES) {
      searchAborted = true
      return
    }
    const activeFilterCost = chosenPerGroup.reduce(
      (sum, counts, gi) => sum + counts.reduce((gs, c, oi) => gs + c * (groups[gi].options[oi].activationGenericCost ?? 0), 0),
      0,
    )
    const dfsCost = activeFilterCost > 0
      ? { ...cost, generic: (cost.generic ?? 0) + activeFilterCost }
      : cost
    if (canManaPayCost(currentPool, dfsCost, { ...innerFlags, snowManaCounters: currentSnowPool })) {
      recordCurrentPlan(addedMana, currentSnowPool)
      return
    }
    if (groupIdx >= groups.length) return

    // Prune if even tapping every remaining source cannot meet total mana requirement.
    const maxFromCurrentGroup = remainingInGroup * Math.max(...groups[groupIdx].options.map((o) => o.colors.length))
    if (addedMana + maxFromCurrentGroup + suffixMaxMana[groupIdx + 1] < minManaNeeded) return

    const group = groups[groupIdx]
    if (optIdx >= group.options.length) {
      dfs(
        groupIdx + 1,
        0,
        groupIdx + 1 < groups.length ? groups[groupIdx + 1].sources.length : 0,
        currentPool,
        currentSnowPool,
        addedMana,
      )
      return
    }

    const opt = group.options[optIdx]
    const maxCount = remainingInGroup
    // Try 0 up to maxCount for this option; stop early if we already found 2+ distinct plans and have a good heuristic plan.
    let nextPool = currentPool
    let nextSnowPool = currentSnowPool
    let nextAdded = addedMana
    for (let count = 0; count <= maxCount; count++) {
      if (foundPlans.size >= 4 && bestPlan) return
      chosenPerGroup[groupIdx][optIdx] = count
      dfs(groupIdx, optIdx + 1, remainingInGroup - count, nextPool, nextSnowPool, nextAdded)
      if (count < maxCount) {
        nextPool = addManaToPool(nextPool, opt.colors)
        if (group.isSnow) nextSnowPool = addManaToPool(nextSnowPool, opt.colors)
        nextAdded += opt.colors.length
      }
    }
    chosenPerGroup[groupIdx][optIdx] = 0
  }

  dfs(0, 0, groups[0]?.sources.length ?? 0, basePool, baseSnowPool, 0)

  if (foundPlans.size === 0 || !bestPlan) {
    return { status: 'insufficient' }
  }
  const resolvedBest: CandidatePlan = bestPlan
  if (foundPlans.size === 1 && !searchAborted) {
    return { status: 'unambiguous', selections: resolvedBest.selections }
  }
  return {
    status: 'ambiguous',
    sources: [...sources],
    suggested: resolvedBest.selections,
    remainingNeed,
  }
}
