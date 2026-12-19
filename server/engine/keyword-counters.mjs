// B16 (round 42): keyword counters and keywords a static ability or an effect grants that the engine reads as triggers.
//
// - GRANTABLE_TRIGGER_KEYWORDS: keywords a static's `keywords` may grant ("All Sliver creatures have provoke",
//   "Creatures you control have myriad", "Enchanted creature has afterlife 1"); card-rules.mjs reads each from the
//   permanent's current characteristics (provoke through `hasCurrentKeyword`).
// - GRANTABLE_NUMERIC_KEYWORDS: the ones with a number (`keywordValues`), added to a printed number by getKeywordValue
//   (rules-characteristics.mjs); a creature that died reads its granted number from its last known information (603.10a).
// - KEYWORD_COUNTERS: counters that are an instance of a keyword each (122.1b: "an exalted counter").
import { deriveCardCharacteristics } from '../rules-characteristics.mjs'
import { getCounterAmount } from '../rules-state/rules-counters.mjs'

export const GRANTABLE_TRIGGER_KEYWORDS = new Set(['Provoke', 'Myriad', 'Afterlife', 'Rampage', 'Renown', 'Bushido', 'Afflict', 'Exploit', 'Living weapon'])
// A15: Afflict ("Sliver creatures you control have afflict 2").
export const GRANTABLE_NUMERIC_KEYWORDS = new Set(['Afterlife', 'Rampage', 'Renown', 'Bushido', 'Afflict'])

const lower = (value) => String(value).toLocaleLowerCase('en')

export function isGrantableNumericKeyword(keyword) {
  return [...GRANTABLE_NUMERIC_KEYWORDS].some((candidate) => lower(candidate) === lower(keyword))
}

// RV42: keywords of which each instance triggers separately (702.25d, 702.39b, 702.112c, 702.116b, 702.121b).
const SEPARATE_INSTANCES = new Set(['flanking', 'provoke', 'myriad', 'renown', 'melee', 'living weapon'])

// A grant of such a keyword, counted as the characteristics are derived (rules-characteristics.mjs).
export function noteKeywordInstance(derived, keyword, value) {
  const key = lower(keyword)
  if (!SEPARATE_INSTANCES.has(key)) return
  const instances = derived.grantedKeywordInstances[key] ??= []
  if (instances.length < 20) instances.push(Number.isSafeInteger(value) ? value : null)
}

// The instances of the keyword the permanent has now, each with its number (null without one): the printed one
// (`printedValue`) and one for each grant. One instance when the keyword comes from elsewhere (an Equipment, a counter).
export function keywordInstances(card, keyword, seats, turnState, printedValue = null) {
  const derived = deriveCardCharacteristics(card, turnState?.continuousEffects ?? [], seats, turnState ?? {})
  const key = lower(keyword)
  if (!(derived.keywords ?? []).some((candidate) => typeof candidate === 'string' && lower(candidate) === key)) return []
  const granted = derived.grantedKeywordInstances?.[key] ?? []
  const printed = derived.abilitiesRemoved !== true
    && (card.keywords ?? []).some((candidate) => typeof candidate === 'string' && lower(candidate) === key)
  const instances = [...(printed ? [printedValue] : []), ...granted]
  return instances.length > 0 ? instances : [printedValue]
}

// The permanent's current keywords (a granted one included).
export function hasCurrentKeyword(card, keyword, seats, turnState) {
  if (!card || !Array.isArray(seats)) return false
  return (deriveCardCharacteristics(card, turnState?.continuousEffects ?? [], seats, turnState ?? {}).keywords ?? [])
    .some((candidate) => typeof candidate === 'string' && lower(candidate) === lower(keyword))
}

// The number a static ability granted to a permanent as it last existed on the battlefield (a creature that died).
export function lastKnownGrantedKeywordValue(turnState, cardId, keyword) {
  const known = (turnState?.lastKnownInformation ?? []).findLast((entry) => entry.cardId === cardId)
  const values = known?.characteristics?.grantedKeywordValues
  if (!values || typeof values !== 'object') return 0
  const entry = Object.entries(values).find(([name]) => lower(name) === lower(keyword))
  return Number.isSafeInteger(entry?.[1]) && entry[1] > 0 ? entry[1] : 0
}

// 122.1b: each keyword counter is an instance of that keyword.
export const KEYWORD_COUNTERS = new Map([['exalted', 'Exalted']])

export function keywordCounterInstances(card, keyword) {
  const counterType = [...KEYWORD_COUNTERS].find(([, name]) => lower(name) === lower(keyword))?.[0]
  const amount = counterType ? getCounterAmount(card, counterType) : 0
  return Number.isSafeInteger(amount) && amount > 0 ? Math.min(amount, 20) : 0
}
