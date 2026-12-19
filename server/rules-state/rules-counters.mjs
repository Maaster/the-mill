const COUNTER_PROPERTIES = new Map([
  ['+1/+1', 'plusOneCounters'],
  ['-1/-1', 'minusOneCounters'],
  ['+0/+1', 'plusZeroOneCounters'],
  // LT3: +2/+2 counters (Baron Sengir, the Chimeras): +2/+2 each (613.4c).
  ['+2/+2', 'plusTwoCounters'],
  // S1H: +1/+2 (Armor Thrull) and -0/-1 (Essence Flare) counters.
  ['+1/+2', 'plusOneTwoCounters'],
  ['-0/-1', 'minusZeroOneCounters'],
  // S3G: -2/-1 counters (Contagion).
  ['-2/-1', 'minusTwoOneCounters'],
  // A6I: -2/-2 counters (Ebon Praetor).
  ['-2/-2', 'minusTwoCounters'],
  // A1B: +1/+0 (Balduvian Hydra, Dwarven Armorer) and -0/-2 (Spirit Shackle, Greater Werewolf) counters.
  ['+1/+0', 'plusOneZeroCounters'],
  ['-0/-2', 'minusZeroTwoCounters'],
  // P6.3E: +2/+0 and +0/+2 counters (Frankenstein's Monster).
  ['+2/+0', 'plusTwoZeroCounters'],
  ['+0/+2', 'plusZeroTwoCounters'],
  // P6.4C: -1/-0 counters (Jabari's Influence).
  ['-1/-0', 'minusOneZeroCounters'],
  ['energy', 'energyCounters'],
  ['poison', 'poisonCounters'],
])

const COUNTER_PROPERTY_CACHE = new Map()

export function getCounterProperty(counterType) {
  if (typeof counterType !== 'string' || counterType.length === 0 || counterType.length > 40) {
    return null
  }
  const cached = COUNTER_PROPERTY_CACHE.get(counterType)
  if (cached !== undefined) return cached
  const normalized = counterType.trim().toLocaleLowerCase('en')
  let result
  if (COUNTER_PROPERTIES.has(normalized)) {
    result = COUNTER_PROPERTIES.get(normalized)
  } else if (!/^[a-z][a-z -]*$/i.test(normalized)) {
    result = null
  } else {
    result = `${normalized.replace(/[\s-]+(.)?/g, (_match, letter) =>
      letter ? letter.toLocaleUpperCase('en') : '').replace(/^./, (letter) =>
      letter.toLocaleLowerCase('en'))}Counters`
  }
  if (COUNTER_PROPERTY_CACHE.size >= 4096) COUNTER_PROPERTY_CACHE.clear()
  COUNTER_PROPERTY_CACHE.set(counterType, result)
  return result
}

export function getPermanentCounterTypes(card) {
  if (!card || typeof card !== 'object') return []
  const propertyTypes = Object.entries(card)
    .filter(([property, amount]) =>
      property.endsWith('Counters') && Number.isSafeInteger(amount) && amount > 0)
    .map(([property]) => property === 'plusOneCounters'
      ? '+1/+1'
      : property === 'minusOneCounters'
        ? '-1/-1'
        : property === 'plusZeroOneCounters'
          ? '+0/+1'
        : property === 'plusTwoCounters'
          ? '+2/+2'
        : property === 'plusOneTwoCounters'
          ? '+1/+2'
        : property === 'minusZeroOneCounters'
          ? '-0/-1'
        : property === 'minusTwoOneCounters'
          ? '-2/-1'
        : property === 'minusTwoCounters'
          ? '-2/-2'
        : property === 'plusOneZeroCounters'
          ? '+1/+0'
        : property === 'minusZeroTwoCounters'
          ? '-0/-2'
        : property === 'plusTwoZeroCounters'
          ? '+2/+0'
        : property === 'plusZeroTwoCounters'
          ? '+0/+2'
        : property === 'minusOneZeroCounters'
          ? '-1/-0'
        : property.slice(0, -'Counters'.length))
  if (/\bPlaneswalker\b/i.test(card.type_line ?? '')
    && Number.isSafeInteger(card.numberCounter) && card.numberCounter > 0) {
    propertyTypes.push('loyalty')
  }
  const nestedTypes = card.counters && typeof card.counters === 'object'
    ? Object.entries(card.counters)
      .filter(([, amount]) => Number.isSafeInteger(amount) && amount > 0)
      .map(([counterType]) => counterType)
    : []
  return [...new Set([...propertyTypes, ...nestedTypes])]
}

export function getPlayerCounterTypes(seat) {
  if (!seat || typeof seat !== 'object') return []
  const propertyTypes = Object.entries(seat)
    .filter(([property, amount]) =>
      property.endsWith('Counters') && Number.isSafeInteger(amount) && amount > 0)
    .map(([property]) => property === 'plusOneCounters'
      ? '+1/+1'
      : property === 'minusOneCounters'
        ? '-1/-1'
        : property === 'plusZeroOneCounters'
          ? '+0/+1'
        : property === 'plusTwoCounters'
          ? '+2/+2'
        : property === 'plusOneTwoCounters'
          ? '+1/+2'
        : property === 'minusZeroOneCounters'
          ? '-0/-1'
        : property === 'minusTwoOneCounters'
          ? '-2/-1'
        : property === 'minusTwoCounters'
          ? '-2/-2'
        : property === 'plusOneZeroCounters'
          ? '+1/+0'
        : property === 'minusZeroTwoCounters'
          ? '-0/-2'
        : property === 'plusTwoZeroCounters'
          ? '+2/+0'
        : property === 'plusZeroTwoCounters'
          ? '+0/+2'
        : property === 'minusOneZeroCounters'
          ? '-1/-0'
        : property.slice(0, -'Counters'.length))
  const nestedTypes = seat.counters && typeof seat.counters === 'object'
    ? Object.entries(seat.counters)
      .filter(([, amount]) => Number.isSafeInteger(amount) && amount > 0)
      .map(([counterType]) => counterType)
    : []
  return [...new Set([...propertyTypes, ...nestedTypes])]
}

export function getCounterAmount(object, counterType) {
  const property = getCounterProperty(counterType)
  if (!object || !property) return 0
  if (Number.isSafeInteger(object[property])) return object[property]
  const nested = object.counters
  if (nested && typeof nested === 'object') {
    const direct = nested[counterType]
    if (Number.isSafeInteger(direct)) return direct
    const normalized = counterType.trim().toLocaleLowerCase('en')
    const directLower = nested[normalized]
    if (Number.isSafeInteger(directLower)) return directLower
    for (const type in nested) {
      if (Object.hasOwn(nested, type) && type.toLocaleLowerCase('en') === normalized) {
        if (Number.isSafeInteger(nested[type])) return nested[type]
        break
      }
    }
  }
  if (Number.isSafeInteger(object.numberCounter)
    && property === 'loyaltyCounters'
    && /\bPlaneswalker\b/i.test(object.type_line ?? '')) {
    return object.numberCounter
  }
  return 0
}

// T2-B3 (CR 613.7f): keyword counters that grant keywords in Layer 6 at the timestamp they were put on the permanent.
export const KEYWORD_COUNTER_TYPES = new Map([
  ['indestructible', 'Indestructible'],
  ['haste', 'Haste'],
  ['flying', 'Flying'],
  ['first strike', 'First strike'],
  ['double strike', 'Double strike'],
  ['deathtouch', 'Deathtouch'],
  ['hexproof', 'Hexproof'],
  ['lifelink', 'Lifelink'],
  ['menace', 'Menace'],
  ['reach', 'Reach'],
  ['trample', 'Trample'],
  ['vigilance', 'Vigilance'],
  ['decayed', 'Decayed'],
  ['shadow', 'Shadow'],
])

export function noteKeywordCounterTimestamp(card, counterType, turnState) {
  if (!card || typeof counterType !== 'string' || !turnState) return
  const normalized = counterType.trim().toLocaleLowerCase('en')
  if (!KEYWORD_COUNTER_TYPES.has(normalized)) return
  // Only need an explicit timestamp when an ability-removal effect is already present or effects have been timestamped;
  // counters placed before any ability removal naturally fall back to `card.battlefieldTimestamp ?? 0` (< removal timestamp).
  const hasAbilityRemoval = (turnState.continuousEffects ?? []).some((effect) => effect?.operation?.type === 'removeAllAbilities')
  if (!hasAbilityRemoval && !(Number.isSafeInteger(turnState.nextEffectTimestamp) && turnState.nextEffectTimestamp > 1)) return
  const ts = turnState.nextEffectTimestamp ?? 1
  turnState.nextEffectTimestamp = ts + 1
  card.keywordCounterTimestamps = { ...(card.keywordCounterTimestamps ?? {}), [normalized]: ts }
}

export function adjustPermanentCounter(card, counterType, amount) {
  const property = getCounterProperty(counterType)
  if (!card || !property || !Number.isSafeInteger(amount)) return 0
  // LT7: a planeswalker's loyalty counters are its loyalty (`numberCounter`,
  // falling back to the printed loyalty), as getCounterAmount reads them.
  if (property === 'loyaltyCounters' && /\bPlaneswalker\b/i.test(card.type_line ?? '')
    && !Number.isSafeInteger(card.loyaltyCounters)) {
    const parsedLoyalty = Number.parseInt(card.loyalty ?? '', 10)
    const current = Number.isSafeInteger(card.numberCounter) ? card.numberCounter
      : (Number.isSafeInteger(parsedLoyalty) ? parsedLoyalty : 0)
    const adjusted = Math.max(0, Math.min(999, current + amount))
    if (adjusted === current) return 0
    card.numberCounter = adjusted
    card.showNumberCounter = true
    return adjusted - current
  }
  const normalized = counterType.trim().toLocaleLowerCase('en')
  const nested = card.counters && typeof card.counters === 'object'
    ? Object.keys(card.counters).find((type) =>
      type.toLocaleLowerCase('en') === normalized)
    : undefined
  const current = Number.isSafeInteger(card[property])
    ? card[property]
    : nested && Number.isSafeInteger(card.counters[nested])
      ? card.counters[nested]
      : 0
  const adjusted = Math.max(0, Math.min(999, current + amount))
  if (adjusted === current) return 0
  if (nested) {
    if (adjusted === 0) delete card.counters[nested]
    else card.counters[nested] = adjusted
  } else if (adjusted === 0) delete card[property]
  else card[property] = adjusted
  if (adjusted === 0 && card.keywordCounterTimestamps?.[normalized] !== undefined) {
    delete card.keywordCounterTimestamps[normalized]
  }
  if (property === 'plusOneCounters') card.showPlusOneCounters = adjusted > 0
  if (property === 'minusOneCounters') card.showMinusOneCounters = adjusted > 0
  return adjusted - current
}
