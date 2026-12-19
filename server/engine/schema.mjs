// Small schema helper for effect-engine data. Each schema validates a value
// and returns an error message (or null). Schemas carry a `kind` so other code
// can inspect field metadata, for example to find player or object references.

function fail(path, message) {
  return `${path}: ${message}`
}

// Target slots of an `effectProgram` instruction. In a card definition a
// program refers to its targets as { slot: 'targetCardId' }; the existing
// casting and trigger code fills the instruction's slot fields, and the
// engine substitutes them before running the program.
export const TARGET_SLOTS = Object.freeze(['targetCardId', 'secondTargetCardId', 'choiceCardId', 'targetSeatId',
  // U2: the second target player of a spell ("two target players"), filled from the 'secondTargetSeat' placeholder.
  'secondTargetSeatId', 'targetStackObjectId',
  // B5: a target group's third single card (engine/target-groups.mjs).
  'thirdTargetCardId', 'thirdTargetSeatId', 'fourthTargetCardId', 'fifthTargetCardId',
  // The triggering event's card and player, filled by trigger queuing from
  // the 'eventCard' and 'eventSeat' placeholders, and the event card's name
  // (a cast spell's name), from 'eventCardName'.
  'eventCardId', 'eventSeatId', 'eventCardName',
  // A targeted spell or ability, filled from the 'targetSpell' placeholder.
  'stackObjectId',
  // The damage source chosen for the ability ("a source of your choice"),
  // filled from the 'chosenDamageSource' placeholder.
  'damageSourceCardId',
  // A combat trigger's attacking creature and defending player, filled by
  // trigger queuing ('attachedCreature', 'eventDefenderSeat', 'eventTargetSeat').
  'attackerCardId', 'defendingSeatId',
  // A clause's own card, damage source, or player field holding a
  // placeholder the casting, activation or trigger code fills ('sourceCard',
  // 'attachedCreature', 'eventOtherCard', 'eventDefenderSeat', ...).
  'sourceCardId', 'seatId'])

// Placeholders a slot field still holds when nothing was chosen for it.
export const UNFILLED_PLACEHOLDERS = Object.freeze(new Set(['targetCard', 'secondTargetCard', 'choiceCard', 'targetSeat', 'secondTargetSeat',
  'thirdTargetCard', 'thirdTargetSeat', 'fourthTargetCard', 'fifthTargetCard',
  'targetStackObject', 'eventCard', 'eventSeat', 'eventCardName', 'chosenDamageSource', 'targetCards',
  'attachedCreature', 'eventDefenderSeat', 'eventTargetSeat', 'targetSeats', 'eventCardSnapshot', 'opponentChoiceCard', 'eventStackObjectSnapshot', 'eventCombatCreatureCardIds', 'targetController']))

// Value slots: amounts that trigger queuing resolves in the instruction's own
// fields (for example 'eventDamageAmount' in `count`).
// `manaValue`: an X mana value filled by activation. `dividedAmount`: a target's
// share of an amount divided among several targets, filled per target.
export const VALUE_SLOTS = Object.freeze(['count', 'amount', 'manaValue', 'dividedAmount'])
// Slots holding a list of card ids ("any number of target cards"), filled
// from the 'targetCards' placeholder, or of seat ids ("any number of target
// players"), filled from 'targetSeats'.
export const LIST_SLOTS = Object.freeze(['targetCardIds', 'targetSeatIds', 'candidateCardIds',
  // B5: the lists of a spell's other counted target groups (engine/target-groups.mjs).
  'secondTargetCardIds', 'thirdTargetCardIds', 'targetStackObjectIds'])
// Event data the trigger template fills into instruction fields, read inside
// json data (a mark's data): the event creature's type line, the mana colors.
// A clause's continuous effect (`effect`), whose affected card and X amounts
// are filled inside it.
export const DATA_SLOTS = Object.freeze(['sharedCreatureTypeLine', 'manaColors', 'eventCardSnapshot', 'sourceStackObjectSnapshot',
  'effect'])

const TARGET_SLOTS_SET = new Set(TARGET_SLOTS)
const VALUE_SLOTS_SET = new Set(VALUE_SLOTS)
const LIST_SLOTS_SET = new Set(LIST_SLOTS)
const DATA_SLOTS_SET = new Set(DATA_SLOTS)

// A slot reference: { slot }, or for a value slot { slot, else }, where
// `else` is the quantity used when the fill left no amount in the slot (the
// source's counters, counted as the ability resolves).
export function isSlotReference(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const slot = value.slot
  if (typeof slot !== 'string') return false
  let count = 0
  let hasElse = false
  for (const key in value) {
    if (!Object.hasOwn(value, key)) continue
    count += 1
    if (count > 2) return false
    if (key === 'else') hasElse = true
  }
  if (count === 2 && hasElse && VALUE_SLOTS_SET.has(slot)) return true
  // B25: a target slot that may stay unchosen (the other side of a spell-or-permanent target): `unchosen` names no object.
  if (count === 2 && value.unchosen === 'none' && TARGET_SLOTS_SET.has(slot)) return true
  return count === 1 && (TARGET_SLOTS_SET.has(slot) || VALUE_SLOTS_SET.has(slot)
    || LIST_SLOTS_SET.has(slot) || DATA_SLOTS_SET.has(slot))
}

export function integer({ min = Number.MIN_SAFE_INTEGER, max = Number.MAX_SAFE_INTEGER } = {}) {
  return {
    kind: 'integer',
    check(value, path) {
      if (isSlotReference(value)) return null
      if (!Number.isSafeInteger(value)) return fail(path, 'expected an integer')
      if (value < min || value > max) return fail(path, `expected ${min}-${max}`)
      return null
    },
  }
}

export function string({ maxLength = 200, pattern } = {}) {
  return {
    kind: 'string',
    check(value, path) {
      if (isSlotReference(value)) return null
      if (typeof value !== 'string') return fail(path, 'expected a string')
      if (value.length > maxLength) return fail(path, `longer than ${maxLength}`)
      if (pattern && !pattern.test(value)) return fail(path, 'has an unsupported format')
      return null
    },
  }
}

export function boolean() {
  return {
    kind: 'boolean',
    check(value, path) {
      return typeof value === 'boolean' ? null : fail(path, 'expected a boolean')
    },
  }
}

export function literal(...values) {
  const valueSet = values.length > 4 ? new Set(values) : null
  return {
    kind: 'literal',
    values,
    check(value, path) {
      const ok = valueSet ? valueSet.has(value) : values.includes(value)
      return ok ? null : fail(path, `expected one of ${values.join(', ')}`)
    },
  }
}

export function optional(schema) {
  return {
    kind: 'optional',
    inner: schema,
    check(value, path) {
      return value === undefined ? null : schema.check(value, path)
    },
  }
}

export function arrayOf(schema, { min = 0, max = 100 } = {}) {
  return {
    kind: 'array',
    inner: schema,
    check(value, path) {
      if (isSlotReference(value) && (LIST_SLOTS_SET.has(value.slot) || DATA_SLOTS_SET.has(value.slot))) return null
      if (!Array.isArray(value)) return fail(path, 'expected an array')
      if (value.length < min || value.length > max) return fail(path, `expected ${min}-${max} entries`)
      for (let i = 0; i < value.length; i += 1) {
        const error = schema.check(value[i], `${path}[${i}]`)
        if (error) return error
      }
      return null
    },
  }
}

// An object with known fields. Unknown fields are rejected so typos and stale
// shapes fail visibly.
export function object(fields, { allowUnknown = false } = {}) {
  const fieldEntries = Object.entries(fields)
  return {
    kind: 'object',
    fields,
    check(value, path) {
      if (!value || typeof value !== 'object' || Array.isArray(value)) {
        return fail(path, 'expected an object')
      }
      if (!allowUnknown) {
        for (const key in value) {
          if (Object.hasOwn(value, key) && !Object.hasOwn(fields, key)) return fail(path, `unknown field "${key}"`)
        }
      }
      for (let i = 0; i < fieldEntries.length; i += 1) {
        const [key, schema] = fieldEntries[i]
        const fieldValue = value[key]
        if (fieldValue === undefined && schema.kind === 'optional') continue
        const error = schema.check(fieldValue, `${path}.${key}`)
        if (error) return error
      }
      return null
    },
  }
}

// A value matching any one of several schemas.
export function union(...schemas) {
  return {
    kind: 'union',
    options: schemas,
    check(value, path) {
      let firstError = null
      for (let i = 0; i < schemas.length; i += 1) {
        const error = schemas[i].check(value, path)
        if (!error) return null
        if (firstError === null) firstError = error
      }
      if (schemas.length === 1) return firstError
      // Slow path (only on invalid input): report the error of the shape that
      // best matches the value's keys, so a typo inside an object is not hidden.
      const keys = value && typeof value === 'object' && !Array.isArray(value) ? Object.keys(value) : []
      let bestScore = -1
      let bestError = firstError
      for (let i = 0; i < schemas.length; i += 1) {
        const schema = schemas[i]
        const score = schema.kind === 'object'
          ? keys.filter((key) => Object.hasOwn(schema.fields, key)).length
          : -1
        if (score > bestScore) {
          bestScore = score
          bestError = schema.check(value, path)
        }
      }
      return bestScore > 0 ? bestError : fail(path, `matched no allowed shape (${firstError})`)
    },
  }
}

// Lazily resolved schema, for recursive shapes such as nested programs.
export function lazy(resolve) {
  let resolved = null
  return {
    kind: 'lazy',
    check(value, path) {
      return (resolved ??= resolve()).check(value, path)
    },
  }
}

// Any JSON-serializable value. Used only for opaque, engine-produced data that
// is validated elsewhere (for example decision answers).
export function json({ maxLength = 20000 } = {}) {
  return {
    kind: 'json',
    check(value, path) {
      let text
      try {
        text = JSON.stringify(value)
      } catch {
        return fail(path, 'is not serializable')
      }
      if (text === undefined) return fail(path, 'is not serializable')
      if (text.length > maxLength) return fail(path, 'is too large')
      return null
    },
  }
}
