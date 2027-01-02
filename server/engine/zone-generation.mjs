// CR 400.7 & CR 406.7: non-enumerable monotonic generation stamps for cards entering graveyards or exile,
// plus CR 122.2 counter stripping when an object changes zones without a counter-retaining rule (Skullbriar).
// Non-enumerable properties keep JSON.stringify / deep-equality snapshots completely unchanged.

let nextZoneGen = 1

function defineHidden(card, key, value) {
  if (!card || typeof card !== 'object') return value
  Object.defineProperty(card, key, {
    value,
    enumerable: false,
    writable: true,
    configurable: true,
  })
  return value
}

export function bumpGraveyardGen(card) {
  if (!card || typeof card !== 'object') return 0
  return defineHidden(card, '__gyGen', nextZoneGen++)
}

export function getGraveyardGen(card) {
  return Number.isSafeInteger(card?.__gyGen) ? card.__gyGen : 0
}

export function bumpExileGen(card) {
  if (!card || typeof card !== 'object') return 0
  return defineHidden(card, '__exileGen', nextZoneGen++)
}

export function getExileGen(card) {
  return Number.isSafeInteger(card?.__exileGen) ? card.__exileGen : 0
}

// CR 122.2: Counters on an object are not retained if that object moves from one zone to another.
export function stripZoneChangeCounters(card) {
  if (!card || typeof card !== 'object') return card
  delete card.counters
  delete card.keywordCounterTimestamps
  delete card.showPlusOneCounters
  delete card.showMinusOneCounters
  delete card.showNumberCounter
  delete card.numberCounter
  for (const key of Object.keys(card)) {
    if (key === 'plusOneCounters' || key === 'minusOneCounters' || key === 'chargeCounters') {
      card[key] = 0
    } else if (key.endsWith('Counters') && Number.isSafeInteger(card[key])) {
      delete card[key]
    }
  }
  return card
}
