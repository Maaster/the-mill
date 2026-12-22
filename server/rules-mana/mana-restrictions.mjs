import { SPEND_KINDS } from '../engine/mana-ability-helpers.mjs'

const STATIC_MANA_RESTRICTIONS = new Set([
  'activated-abilities-only',
  'instant-or-sorcery',
  'instant-sorcery-demon-spirit',
  'second-spell',
  'kicked',
  'dragon-spell-or-ability',
  'dragon-creature',
  'dragon-or-omen',
  'creature',
  'exile',
  'multicolored',
  'artifact',
  'artifact-spell',
  'powerstone',
  'cleric-rogue-warrior-wizard',
  'legendary',
  'legendary-creature',
  'knight-or-equipment',
  'assassin-or-freerunning',
  'devoid',
  'colorless-eldrazi',
  'time-lord-or-alien',
  'colorless',
  'phyrexian-creature',
  'lesson-or-shrine',
  'planeswalker',
  'land-source',
  'ninja-or-turtle',
  'pilot-or-vehicle',
  'hero',
  'mount',
  'villain',
  'myr',
  'x-cost',
  'creature-chosen-type-spell',
  'creature-chosen-type-spell-uncounterable',
  'creature-chosen-type-spell-or-creature-ability',
  'chosen-type-spell-or-ability',
  'flashback-from-graveyard',
  // SN3: "Spend this mana only to cast a creature spell" (not creature abilities).
  'creature-spell',
  // MX1: noncreature spells, abilities of artifacts (not spells), spells cast from your
  // graveyard, spells you don't own, creature spells with mana value 4 or greater or {X}.
  'noncreature-spell',
  'artifact-ability',
  'graveyard-cast',
  'not-owned-spell',
  'creature-4-or-x',
  // D1: face-down spells, turning face up, enchantment spells, and unlocking Room doors.
  'turn-face-up',
  'turn-creature-face-up',
  'turn-manifested-face-up',
  'morph-cost',
  'face-down-spell',
  'face-down-creature-spell',
  'enchantment-spell',
  'unlock-door',
  // B4: engine/mana-spend-kinds.mjs.
  ...SPEND_KINDS,
])

const CHOSEN_TYPE_RESTRICTIONS = new Map([
  ['creature-chosen-type-spell', 'creature-spell-type'],
  ['creature-chosen-type-spell-uncounterable', 'creature-spell-type-uncounterable'],
  ['creature-chosen-type-spell-or-creature-ability', 'creature-type'],
  ['chosen-type-spell-or-ability', 'chosen-type'],
])

export function normalizeCreatureType(value) {
  if (typeof value !== 'string') return null
  const normalized = value.trim().replace(/\s+/g, ' ').toLocaleLowerCase('en')
  return normalized.length <= 40 && /^[a-z][a-z'’ -]*$/.test(normalized)
    ? normalized
    : null
}

// MX1: "... only to cast an artifact spell or activate an ability": `any-of:<a>|<b>`, spendable where one of its parts is.
// The parts, or null for any other restriction.
export function anyOfRestrictionParts(restriction) {
  const match = /^any-of:([a-z0-9:'|-]{3,120})$/.exec(restriction ?? '')
  const parts = match ? match[1].split('|') : []
  return parts.length >= 2 && parts.length <= 4 && parts.every((part) => !part.startsWith('any-of') && isValidManaRestriction(part)) ? parts : null
}

export function isValidManaRestriction(restriction) {
  if (String(restriction ?? '').startsWith('any-of:')) return anyOfRestrictionParts(restriction) !== null
  if (STATIC_MANA_RESTRICTIONS.has(restriction)) return true
  if (/^linkedCard:[A-Za-z0-9_.:-]{1,64}$/.test(restriction ?? '') || restriction === 'unspendable') return true
  if (/^monocolored-chosen-color:(white|blue|black|red|green)$/.test(restriction ?? '')) return true
  const match = /^(subtype-spell|creature-spell-type-uncounterable|creature-spell-type|creature-type|chosen-type):(.+)$/
    .exec(restriction ?? '')
  return Boolean(match && normalizeCreatureType(match[2]) === match[2])
}

export function getChosenTypeManaRestriction(definitionRestriction, chosenCreatureType) {
  const normalizedType = normalizeCreatureType(chosenCreatureType)
  if (typeof definitionRestriction === 'string' && definitionRestriction.startsWith('any-of:')) {
    const parts = anyOfRestrictionParts(definitionRestriction)
    if (parts && normalizedType && parts.some((part) => CHOSEN_TYPE_RESTRICTIONS.has(part))) {
      return `any-of:${parts.map((part) => CHOSEN_TYPE_RESTRICTIONS.has(part) ? `${CHOSEN_TYPE_RESTRICTIONS.get(part)}:${normalizedType}` : part).join('|')}`
    }
    return undefined
  }
  const prefix = CHOSEN_TYPE_RESTRICTIONS.get(definitionRestriction)
  return prefix && normalizedType ? `${prefix}:${normalizedType}` : undefined
}

export function parseChosenTypeManaRestriction(restriction) {
  if (!isValidManaRestriction(restriction)) return null
  const match = /^(subtype-spell|creature-spell-type-uncounterable|creature-spell-type|creature-type|chosen-type):(.+)$/
    .exec(restriction)
  return match ? { kind: match[1], creatureType: match[2] } : null
}

export function typeLineHasSubtype(typeLine, subtype) {
  if (typeof typeLine !== 'string' || typeof subtype !== 'string') return false
  const [, subtypeLine = ''] = typeLine.split(/\s+[—-]\s+/, 2)
  const escapedSubtype = subtype.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(`(?:^|\\s)${escapedSubtype}(?:\\s|$)`, 'i').test(subtypeLine)
}

// --- Mana spent records (CR 106.4a, Converge, Adamant, Cave/Desert provenance) ---
const SPENT_KINDS = ['white', 'blue', 'black', 'red', 'green', 'colorless']
const SPENT_COLORS = SPENT_KINDS.slice(0, 5)
const RECORD_FIELDS = [...SPENT_KINDS, 'snow', 'treasure', 'cave', 'desert']

export function manaSpentRecord(payment) {
  const snowFromPayment = payment?.snowManaByColor && typeof payment.snowManaByColor === 'object'
    ? Object.values(payment.snowManaByColor)
      .reduce((sum, amount) => sum + (Number.isSafeInteger(amount) && amount > 0 ? amount : 0), 0)
    : (Number.isSafeInteger(payment?.snow) && payment.snow > 0 ? payment.snow : 0)
  const entries = SPENT_KINDS.filter((kind) => Number.isSafeInteger(payment?.[kind]) && payment[kind] > 0)
    .map((kind) => [kind, Math.min(999, payment[kind])])
  if (snowFromPayment > 0) entries.push(['snow', Math.min(999, snowFromPayment)])
  if (Number.isSafeInteger(payment?.treasure) && payment.treasure > 0) {
    entries.push(['treasure', Math.min(999, payment.treasure)])
  }
  return Object.fromEntries(entries)
}

export function sanitizeManaSpent(record) {
  if (!record || typeof record !== 'object' || Array.isArray(record)) return null
  return Object.fromEntries(RECORD_FIELDS.filter((kind) => Number.isSafeInteger(record[kind]) && record[kind] > 0)
    .map((kind) => [kind, Math.min(999, record[kind])]))
}

export function rememberManaSpent(card, stackObject) {
  delete card.castManaSpent
  if (!stackObject?.castManaSpent || stackObject.spellCopy === true) return
  card.castManaSpent = { ...stackObject.castManaSpent, exits: card.battlefieldExits ?? 0 }
}

export function manaSpentOnSource(stackObject, source) {
  if (stackObject?.kind === 'spell') return stackObject.spellCopy === true ? null : stackObject.castManaSpent ?? null
  if (stackObject?.kind === 'activatedAbility' && stackObject.activatedManaSpent) return stackObject.activatedManaSpent
  const record = source?.castManaSpent
  return record && record.exits === (source.battlefieldExits ?? 0) ? record : null
}

export function wasCastAsAnEarlierObject(card) {
  return card?.castManaSpent !== undefined && card.castManaSpent.exits !== (card.battlefieldExits ?? 0)
}

export function manaSpentAmount(record, read) {
  if (!record) return 0
  if (read === 'total') return SPENT_KINDS.reduce((sum, kind) => sum + (record[kind] ?? 0), 0)
  if (read === 'colors') return SPENT_COLORS.filter((color) => (record[color] ?? 0) > 0).length
  if (read === 'mostOfAColor') return Math.max(...SPENT_COLORS.map((color) => record[color] ?? 0))
  return record[read] ?? 0
}

export function recordProvenanceManaSpent(stackObject, castHistoryEntry, spentLandMana) {
  const cave = Math.min(999, (spentLandMana ?? []).filter((source) => source?.fromCave === true).length)
  const desert = Math.min(999, (spentLandMana ?? []).filter((source) => source?.fromDesert === true).length)
  const kinds = { ...(cave > 0 ? { cave } : {}), ...(desert > 0 ? { desert } : {}) }
  if (Object.keys(kinds).length === 0) return
  if (stackObject) stackObject.castManaSpent = { ...(stackObject.castManaSpent ?? {}), ...kinds }
  if (castHistoryEntry) castHistoryEntry.manaSpent = { ...(castHistoryEntry.manaSpent ?? {}), ...kinds }
}
