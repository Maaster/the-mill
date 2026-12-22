// Cost-part zone definitions, cost-part shape schemas, X substitution, and
// cost-change / alternative-cost / optional-cost / cast-from-zone validators.

import { getCounterProperty } from '../rules-state/rules-counters.mjs'
import { OBJECT_FILTER } from './filters.mjs'
import { CONDITION, QUANTITY } from './quantities.mjs'
import { waterbendPartError } from './mana-ability-helpers.mjs'

export const COST_PART_ZONES = Object.freeze({
  sacrifice: 'battlefield',
  tapUntapped: 'battlefield',
  returnToHand: 'battlefield',
  discard: 'hand',
  exileFromHand: 'hand',
  putOnLibraryFromHand: 'hand',
  putOnLibraryBottomFromGraveyard: 'graveyard',
  putOpponentExiledIntoGraveyard: 'opponentExile',
  putLinkedExiledIntoGraveyard: 'linkedExile',
  putCounter: 'battlefield',
  removeCounters: 'battlefield',
  exileFromGraveyard: 'graveyard',
  behold: 'battlefieldOrHand',
  reveal: 'hand',
  waterbend: 'battlefield',
  exilePermanent: 'battlefield',
  untapTapped: 'battlefield',
  forage: 'forage',
  unattachEquipmentFromSource: 'battlefield',
  exileSpell: 'stack',
})

export const COST_PART_KINDS = Object.freeze([
  'mana', 'payLife', 'payEnergy', 'mill', 'exileTopLibrary', 'rollDie',
  'opponentGainsLife', 'othersGainLife', ...Object.keys(COST_PART_ZONES),
])

const MANA_KEYS = ['generic', 'white', 'blue', 'black', 'red', 'green', 'colorless']

export function costPartKind(part) {
  if (!part || typeof part !== 'object' || Array.isArray(part)) return null
  const keys = Object.keys(part)
  return keys.length === 1 && COST_PART_KINDS.includes(keys[0]) ? keys[0] : null
}

export function costPartError(part, path = 'cost') {
  const kind = costPartKind(part)
  if (!kind) return `${path}: unknown cost part`
  const value = part[kind]
  if (kind === 'mill' || kind === 'exileTopLibrary') return Number.isSafeInteger(value) && value >= 1 && value <= 99 ? null : `${path}.${kind}: expected 1-99`
  if (kind === 'payEnergy') return Number.isSafeInteger(value) && value >= 1 && value <= 99 ? null : `${path}.payEnergy: expected 1-99`
  if (kind === 'rollDie') return value && typeof value === 'object' && Number.isSafeInteger(value.sides) && value.sides >= 2 && value.sides <= 100 ? null : `${path}.rollDie: expected { sides: 2-100 }`
  if (kind === 'forage' || kind === 'unattachEquipmentFromSource') return value === true ? null : `${path}.${kind}: expected true`
  if (kind === 'opponentGainsLife' || kind === 'othersGainLife') return Number.isSafeInteger(value) && value >= 1 && value <= 99 ? null : `${path}.${kind}: expected 1-99`
  if (kind === 'payLife' && value && typeof value === 'object') {
    return Object.keys(value).every((key) => ['perSourceCounter', 'each'].includes(key)) && getCounterProperty(value.perSourceCounter) !== null
      && Number.isSafeInteger(value.each) && value.each >= 1 && value.each <= 99 ? null : `${path}.payLife: expected { perSourceCounter, each }`
  }
  if (kind === 'payLife') return value === 'X' || value === 'half' || Number.isSafeInteger(value) && value >= 1 && value <= 99 ? null : `${path}.payLife: expected 1-99`
  if (kind === 'mana') {
    return value && typeof value === 'object' && Object.keys(value).length > 0 && Object.entries(value).every(([key, amount]) =>
      MANA_KEYS.includes(key) && Number.isSafeInteger(amount) && amount >= 0 && amount <= 20) ? null : `${path}.mana: invalid mana`
  }
  if (kind === 'waterbend') return waterbendPartError(value, path)
  if (!value || typeof value !== 'object' || Array.isArray(value)) return `${path}.${kind}: expected an object`
  if (value.all !== undefined || value.half !== undefined) {
    const field = value.all !== undefined ? 'all' : 'half'
    if (value[field] !== true || value.all !== undefined && value.half !== undefined || !(field === 'all' ? ['sacrifice', 'discard'] : ['sacrifice']).includes(kind)
      || Object.keys(value).some((key) => ![field, 'filter'].includes(key))) return `${path}.${kind}.${field}: expected true (sacrifice${field === 'all' ? ' or discard' : ''}), with a filter only`
    return value.filter === undefined ? (kind === 'discard' ? null : `${path}.${kind}.filter: required`) : OBJECT_FILTER.check(value.filter, `${path}.${kind}.filter`)
  }
  const allowed = kind === 'discard' ? ['filter', 'count', 'random', 'differentNames', 'sameName', 'manaValueX']
    : kind === 'sacrifice' ? ['filter', 'count', 'anyNumber', 'oneOrMore', 'atMost', 'manaValueX']
    : kind === 'behold' ? ['filter', 'count', 'exile']
    : kind === 'putCounter' ? ['filter', 'count', 'counterType', 'amount']
    : kind === 'removeCounters' ? ['filter', 'count', 'counterType', 'counterTypes', 'among', 'anyNumber', 'includeSuspendedExile', 'minX']
    : kind === 'exileFromGraveyard' ? ['filter', 'count', 'anyNumber', 'top', 'totalAtLeast', 'link', 'anyGraveyard', 'sameGraveyard', 'oneOrMore', 'atMost', 'manaValueX', 'payExiledCardManaCost']
    : kind === 'tapUntapped' ? ['filter', 'count', 'anyNumber', 'totalAtLeast', 'sharesCreatureType']
    : ['filter', 'count', 'anyNumber', 'oneOrMore', 'atMost', ...(kind === 'exileFromHand' ? ['setsX'] : [])]
  if (Object.keys(value).some((key) => !allowed.includes(key))) return `${path}.${kind}: unknown field`
  if (value.anyNumber !== undefined) {
    if (value.anyNumber !== true || value.count !== undefined || !['sacrifice', 'tapUntapped', 'exileFromHand', 'exileFromGraveyard', 'removeCounters', 'reveal']
      .includes(kind)) return `${path}.${kind}.anyNumber: expected true, without a count`
  } else if (value.count !== 'X' && !(kind === 'exileFromGraveyard' && value.count === 'opponentCount') && (!Number.isSafeInteger(value.count) || value.count < 1 || value.count > 10)) {
    return `${path}.${kind}.count: expected 1-10`
  }
  if (kind === 'discard' && value.differentNames !== undefined && value.differentNames !== true) return `${path}.discard.differentNames: expected true`
  if (kind === 'discard' && value.sameName !== undefined && (value.sameName !== true || value.differentNames !== undefined)) return `${path}.discard.sameName: expected true`
  if (value.sharesCreatureType !== undefined && (value.sharesCreatureType !== true || !Number.isSafeInteger(value.count) || value.count < 2)) return `${path}.${kind}.sharesCreatureType: expected true with a count of 2 or more`
  if (kind === 'putCounter' && !['-1/-1'].includes(value.counterType)) return `${path}.putCounter.counterType: expected -1/-1`
  if (kind === 'putCounter' && value.amount !== undefined && value.amount !== 'X' && (!Number.isSafeInteger(value.amount) || value.amount < 1 || value.amount > 10)) return `${path}.putCounter.amount: expected 1-10 or 'X'`
  if (kind === 'removeCounters' && value.counterType !== undefined && getCounterProperty(value.counterType) === null) return `${path}.removeCounters.counterType: invalid counter type`
  if (kind === 'removeCounters' && value.counterTypes !== undefined && (!Array.isArray(value.counterTypes) || value.counterTypes.length < 2 || value.counterTypes.length > 6 || value.counterTypes.some((type) => getCounterProperty(type) === null))) return `${path}.removeCounters.counterTypes: expected 2-6 valid counter types`
  if (kind === 'removeCounters' && value.among !== undefined && value.among !== true) return `${path}.removeCounters.among: expected true`
  if (kind === 'removeCounters' && value.includeSuspendedExile !== undefined && value.includeSuspendedExile !== true) return `${path}.removeCounters.includeSuspendedExile: expected true`
  if (kind === 'removeCounters' && value.minX !== undefined && (!Number.isSafeInteger(value.minX) || value.minX < 1 || value.minX > 10 || value.count !== 'X')) return `${path}.removeCounters.minX: expected 1-10 with count 'X'`
  if (value.top !== undefined && (value.top !== true || !Number.isSafeInteger(value.count))) return `${path}.${kind}.top: expected true with a numeric count`
  if (value.totalAtLeast !== undefined && !(value.anyNumber === true && value.totalAtLeast !== null && typeof value.totalAtLeast === 'object'
    && ['power', 'manaValue', 'cardTypes'].includes(value.totalAtLeast.stat) && Number.isSafeInteger(value.totalAtLeast.amount) && value.totalAtLeast.amount >= 1
    && value.totalAtLeast.amount <= 99 && Object.keys(value.totalAtLeast).length === 2)) return `${path}.${kind}.totalAtLeast: expected { stat, amount } on an anyNumber part`
  if (value.oneOrMore !== undefined && (value.oneOrMore !== true || value.anyNumber !== true)) return `${path}.${kind}.oneOrMore: expected true on an anyNumber part`
  if (value.atMost !== undefined && (!Number.isSafeInteger(value.atMost) || value.atMost < 1 || value.atMost > 10 || value.anyNumber !== true)) return `${path}.${kind}.atMost: expected 1-10 on an anyNumber part`
  if (value.manaValueX !== undefined && (value.manaValueX !== true || !['exileFromGraveyard', 'sacrifice', 'discard'].includes(kind) || value.anyNumber !== undefined || value.random !== undefined)) return `${path}.${kind}.manaValueX: expected true`
  if (value.payExiledCardManaCost !== undefined && (value.payExiledCardManaCost !== true || kind !== 'exileFromGraveyard')) return `${path}.${kind}.payExiledCardManaCost: expected true`
  if (value.setsX !== undefined && (value.setsX !== true || value.count !== 1)) return `${path}.${kind}.setsX: expected true with a count of 1`
  if (value.random !== undefined && value.random !== true) return `${path}.${kind}.random: expected true`
  if (value.exile !== undefined && value.exile !== true) return `${path}.${kind}.exile: expected true`
  if (value.link !== undefined && value.link !== true) return `${path}.${kind}.link: expected true`
  if (value.anyGraveyard !== undefined && (value.anyGraveyard !== true || value.top !== undefined)) return `${path}.${kind}.anyGraveyard: expected true (without top)`
  if (value.sameGraveyard !== undefined && (value.sameGraveyard !== true || value.anyGraveyard !== true)) return `${path}.${kind}.sameGraveyard: expected true with anyGraveyard`
  if (value.filter === undefined) return ['discard', 'putOnLibraryBottomFromGraveyard', 'putOpponentExiledIntoGraveyard', 'putLinkedExiledIntoGraveyard'].includes(kind) ? null : `${path}.${kind}.filter: required`
  return OBJECT_FILTER.check(value.filter, `${path}.${kind}.filter`)
}

export function costPartHasX(part) {
  const kind = costPartKind(part)
  return Boolean(kind) && (part[kind] === 'X' || part[kind]?.count === 'X' || part[kind]?.amount === 'X' || part[kind]?.manaValueX === true)
}

export function costPartsForX(parts, x) {
  const amount = Number.isSafeInteger(x) && x > 0 ? x : 0
  return parts.map((part) => {
    if (!costPartHasX(part)) return part
    const kind = costPartKind(part)
    if (part[kind]?.manaValueX === true) {
      const { manaValueX: _x, ...rest } = part[kind]
      return { [kind]: { ...rest, filter: { ...(rest.filter ?? {}), manaValueIs: amount } } }
    }
    if (part[kind]?.amount === 'X') {
      return { [kind]: { ...part[kind], amount, count: amount > 0 ? (part[kind].count ?? 1) : 0 } }
    }
    return { [kind]: part[kind] === 'X' ? amount : { ...part[kind], count: amount } }
  })
}

export function costPartNeedsChoice(part) {
  const kind = costPartKind(part)
  return Boolean(kind && COST_PART_ZONES[kind] && !(kind === 'discard' && part.discard.random === true) && part[kind].all !== true)
}

export function costChangeError(change, path = 'costChange') {
  if (!change || typeof change !== 'object' || Array.isArray(change)) return `${path}: expected an object`
  if (Object.keys(change).some((key) => !['amount', 'condition', 'ifTarget', 'mana', 'flashbackOnly', 'max', 'life', 'perTarget'].includes(key))) return `${path}: unknown field`
  if (change.life !== undefined && (change.life !== true || change.perTarget !== true || !Number.isSafeInteger(change.amount))) return `${path}.life: expected true with perTarget and a number amount`
  if (change.perTarget !== undefined && change.life !== true) return `${path}.perTarget: expected with life`
  if (change.flashbackOnly !== undefined && change.flashbackOnly !== true) return `${path}.flashbackOnly: expected true`
  if (change.max !== undefined && (!Number.isSafeInteger(change.max) || change.max < 1 || change.max > 20)) return `${path}.max: expected 1-20`
  if (change.mana !== undefined && (!change.mana || typeof change.mana !== 'object' || Array.isArray(change.mana)
    || !Object.keys(change.mana).length || Object.entries(change.mana).some(([key, amount]) =>
    !MANA_KEYS.includes(key) || !Number.isSafeInteger(amount) || amount < 1 || amount > 20))) return `${path}.mana: invalid mana`
  if (Number.isSafeInteger(change.amount) && (change.amount < 1 || change.amount > 20)) return `${path}.amount: expected 1-20`
  return QUANTITY.check(change.amount, `${path}.amount`)
    ?? (change.condition === undefined ? null : CONDITION.check(change.condition, `${path}.condition`))
    ?? (change.ifTarget === undefined ? null : OBJECT_FILTER.check(change.ifTarget, `${path}.ifTarget`))
}

export function alternativeCostError(alternative, path = 'alternativeCost') {
  if (!alternative || typeof alternative !== 'object' || Array.isArray(alternative)) return `${path}: expected an object`
  if (Object.keys(alternative).some((key) => !['id', 'parts', 'condition'].includes(key))) return `${path}: unknown field`
  if (alternative.id !== undefined && !/^[a-z][A-Za-z]{0,30}$/.test(alternative.id)) return `${path}.id: expected a name`
  if (!Array.isArray(alternative.parts) || alternative.parts.length < 1 || alternative.parts.length > 4) return `${path}.parts: expected 1-4 parts`
  for (const [index, part] of alternative.parts.entries()) {
    const error = costPartError(part, `${path}.parts[${index}]`)
    if (error) return error
  }
  return alternative.condition === undefined ? null : CONDITION.check(alternative.condition, `${path}.condition`)
}

export function optionalCostError(cost, path = 'optionalCost') {
  if (!cost || typeof cost !== 'object' || Array.isArray(cost)) return `${path}: expected an object`
  if (Object.keys(cost).some((key) => !['id', 'parts'].includes(key))) return `${path}: unknown field`
  if (typeof cost.id !== 'string' || !/^[A-Za-z][A-Za-z0-9]{0,39}$/.test(cost.id)) return `${path}.id: expected a name`
  if (!Array.isArray(cost.parts) || cost.parts.length < 1 || cost.parts.length > 4) return `${path}.parts: expected 1-4 parts`
  for (const [index, part] of cost.parts.entries()) {
    const error = costPartError(part, `${path}.parts[${index}]`)
    if (error) return error
  }
  return null
}

const SELF_CAST_ZONES = new Set(['graveyard', 'exile'])
const SELF_CAST_FIELDS = new Set(['zones', 'condition', 'additionalCostParts', 'additionalCostIncreases', 'alternativeCost', 'exileInstead', 'entryCounters', 'only', 'mutateOnly'])
export function castFromZonePermissionError(permission, path = 'castFromZones') {
  if (!permission || typeof permission !== 'object' || Array.isArray(permission)) return `${path}: expected an object`
  for (const key of Object.keys(permission)) {
    if (!SELF_CAST_FIELDS.has(key)) return `${path}.${key}: unknown field`
  }
  if (!Array.isArray(permission.zones) || permission.zones.length < 1 || permission.zones.length > 2
    || new Set(permission.zones).size !== permission.zones.length
    || permission.zones.some((zone) => !SELF_CAST_ZONES.has(zone))) {
    return `${path}.zones: expected 1-2 unique zones ('graveyard', 'exile')`
  }
  if (permission.only !== undefined && permission.only !== true) return `${path}.only: expected true`
  if (permission.mutateOnly !== undefined && permission.mutateOnly !== true) return `${path}.mutateOnly: expected true`
  if (permission.condition !== undefined) {
    const error = CONDITION.check(permission.condition, `${path}.condition`)
    if (error) return error
  }
  if (permission.additionalCostParts !== undefined) {
    if (!Array.isArray(permission.additionalCostParts) || permission.additionalCostParts.length < 1 || permission.additionalCostParts.length > 4) {
      return `${path}.additionalCostParts: expected 1-4 parts`
    }
    for (const [index, part] of permission.additionalCostParts.entries()) {
      const error = costPartError(part, `${path}.additionalCostParts[${index}]`)
      if (error) return error
    }
  }
  if (permission.additionalCostIncreases !== undefined) {
    if (!Array.isArray(permission.additionalCostIncreases) || permission.additionalCostIncreases.length < 1 || permission.additionalCostIncreases.length > 2) {
      return `${path}.additionalCostIncreases: expected 1-2 increases`
    }
    for (const [index, change] of permission.additionalCostIncreases.entries()) {
      const error = costChangeError(change, `${path}.additionalCostIncreases[${index}]`)
      if (error) return error
    }
  }
  if (permission.alternativeCost !== undefined) {
    const alt = permission.alternativeCost
    if (!alt || typeof alt !== 'object' || Array.isArray(alt)
      || Object.keys(alt).some((key) => !['mana', 'parts'].includes(key))
      || (alt.mana === undefined && alt.parts === undefined)) {
      return `${path}.alternativeCost: expected { mana?, parts? }`
    }
    if (alt.mana !== undefined) {
      const error = costPartError({ mana: alt.mana }, `${path}.alternativeCost`)
      if (error) return error
    }
    if (alt.parts !== undefined) {
      if (!Array.isArray(alt.parts) || alt.parts.length < 1 || alt.parts.length > 4) return `${path}.alternativeCost.parts: expected 1-4 parts`
      for (const [index, part] of alt.parts.entries()) {
        const error = part?.mana !== undefined ? `${path}.alternativeCost.parts[${index}]: mana belongs in alternativeCost.mana`
          : costPartError(part, `${path}.alternativeCost.parts[${index}]`)
        if (error) return error
      }
    }
  }
  if (permission.exileInstead !== undefined && permission.exileInstead !== true) return `${path}.exileInstead: expected true`
  if (permission.entryCounters !== undefined) {
    if (!Array.isArray(permission.entryCounters) || permission.entryCounters.length < 1 || permission.entryCounters.length > 4) {
      return `${path}.entryCounters: expected 1-4 counter specs`
    }
    for (const [index, entry] of permission.entryCounters.entries()) {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)
        || Object.keys(entry).some((key) => !['counterType', 'amount'].includes(key))
        || typeof entry.counterType !== 'string' || !/^(?:\+1\/\+1|-1\/-1|[a-z][a-z -]{0,30})$/.test(entry.counterType)
        || !Number.isSafeInteger(entry.amount) || entry.amount < 1 || entry.amount > 20) {
        return `${path}.entryCounters[${index}]: expected { counterType, amount }`
      }
    }
  }
  return null
}
