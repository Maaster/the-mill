// EQ1: the mana spent to cast a spell (106.4a), by kind, kept on its stack object
// (`castManaSpent`), on the permanent it becomes and in the cast history
// (engine/cast-history.mjs), for Converge, Adamant and "the amount of mana spent
// to cast".

const KINDS = ['white', 'blue', 'black', 'red', 'green', 'colorless']
const COLORS = KINDS.slice(0, 5)
// B4: `cave`, mana from a Cave spent.
const RECORD_FIELDS = [...KINDS, 'snow', 'treasure', 'cave', 'desert']

// The record of a payment ({ white: 2, colorless: 1, ... }, plus optional `snow`, `treasure`).
export function manaSpentRecord(payment) {
  const snowFromPayment = payment?.snowManaByColor && typeof payment.snowManaByColor === 'object'
    ? Object.values(payment.snowManaByColor)
      .reduce((sum, amount) => sum + (Number.isSafeInteger(amount) && amount > 0 ? amount : 0), 0)
    : (Number.isSafeInteger(payment?.snow) && payment.snow > 0 ? payment.snow : 0)
  const entries = KINDS.filter((kind) => Number.isSafeInteger(payment?.[kind]) && payment[kind] > 0)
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

// The permanent a spell becomes remembers the mana spent on it, as the object it
// is now (a permanent that left and came back wasn't cast, 400.7). A copy of a
// spell wasn't cast (707.10).
export function rememberManaSpent(card, stackObject) {
  delete card.castManaSpent
  if (!stackObject?.castManaSpent || stackObject.spellCopy === true) return
  card.castManaSpent = { ...stackObject.castManaSpent, exits: card.battlefieldExits ?? 0 }
}

// The record for the source of an ability or the spell itself, or null.
export function manaSpentOnSource(stackObject, source) {
  if (stackObject?.kind === 'spell') return stackObject.spellCopy === true ? null : stackObject.castManaSpent ?? null
  if (stackObject?.kind === 'activatedAbility' && stackObject.activatedManaSpent) return stackObject.activatedManaSpent
  const record = source?.castManaSpent
  return record && record.exits === (source.battlefieldExits ?? 0) ? record : null
}

// The card was cast, but as an object it no longer is: it left the battlefield and came back (400.7).
export function wasCastAsAnEarlierObject(card) {
  return card?.castManaSpent !== undefined && card.castManaSpent.exits !== (card.battlefieldExits ?? 0)
}

// What a quantity reads of a record: 'total', 'colors' (how many), 'mostOfAColor' or one kind.
export function manaSpentAmount(record, read) {
  if (!record) return 0
  if (read === 'total') return KINDS.reduce((sum, kind) => sum + (record[kind] ?? 0), 0)
  if (read === 'colors') return COLORS.filter((color) => (record[color] ?? 0) > 0).length
  if (read === 'mostOfAColor') return Math.max(...COLORS.map((color) => record[color] ?? 0))
  return record[read] ?? 0
}

// B4: mana from sources of a kind among the mana a spell's payment spent (the
// pool's provenance entries): { cave } for Caves. Recorded on the stack object and
// the cast history entry as treasure is.
export function recordProvenanceManaSpent(stackObject, castHistoryEntry, spentLandMana) {
  const cave = Math.min(999, (spentLandMana ?? []).filter((source) => source?.fromCave === true).length)
  // B29: { desert } for Deserts (Cataclysmic Prospecting).
  const desert = Math.min(999, (spentLandMana ?? []).filter((source) => source?.fromDesert === true).length)
  const kinds = { ...(cave > 0 ? { cave } : {}), ...(desert > 0 ? { desert } : {}) }
  if (Object.keys(kinds).length === 0) return
  if (stackObject) stackObject.castManaSpent = { ...(stackObject.castManaSpent ?? {}), ...kinds }
  if (castHistoryEntry) castHistoryEntry.manaSpent = { ...(castHistoryEntry.manaSpent ?? {}), ...kinds }
}
