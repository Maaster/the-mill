// CR 612 Text-Changing Effects (color words, basic land types, creature types)
// and CR 612.5 Exchange of Words text-box exchange helpers.
// Pure leaf module (NO `node:*` imports) so `server/rules-characteristics.mjs` stays browser-bundle safe.

export const COLOR_WORDS = Object.freeze(['white', 'blue', 'black', 'red', 'green'])
export const COLOR_WORD_TO_CODE = Object.freeze({
  white: 'W',
  blue: 'U',
  black: 'B',
  red: 'R',
  green: 'G',
})
export const COLOR_CODE_TO_WORD = Object.freeze({
  W: 'white',
  U: 'blue',
  B: 'black',
  R: 'red',
  G: 'green',
})
export const BASIC_LAND_WORDS = Object.freeze(['Plains', 'Island', 'Swamp', 'Mountain', 'Forest'])

const BASIC_LAND_PLURAL = Object.freeze({
  Plains: 'Plains',
  Island: 'Islands',
  Swamp: 'Swamps',
  Mountain: 'Mountains',
  Forest: 'Forests',
})

const BASIC_LAND_LOWER_TO_TITLE = Object.freeze({
  plains: 'Plains',
  island: 'Island',
  swamp: 'Swamp',
  mountain: 'Mountain',
  forest: 'Forest',
})

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function matchCase(source, replacement) {
  if (!source) return replacement
  if (source === source.toUpperCase() && source !== source.toLowerCase()) return replacement.toUpperCase()
  if (source[0] === source[0].toUpperCase()) {
    return replacement[0].toUpperCase() + replacement.slice(1).toLowerCase()
  }
  return replacement.toLowerCase()
}

export function normalizeTextChange(change) {
  if (!change || typeof change !== 'object') return null
  const { kind, from, to } = change
  if (kind === 'color') {
    const f = String(from ?? '').trim().toLowerCase()
    const t = String(to ?? '').trim().toLowerCase()
    if (!COLOR_WORD_TO_CODE[f] || !COLOR_WORD_TO_CODE[t]) return null
    return { ...change, kind: 'color', from: f, to: t, fromCode: COLOR_WORD_TO_CODE[f], toCode: COLOR_WORD_TO_CODE[t] }
  }
  if (kind === 'basicLandType') {
    const f = BASIC_LAND_LOWER_TO_TITLE[String(from ?? '').trim().toLowerCase()]
    const t = BASIC_LAND_LOWER_TO_TITLE[String(to ?? '').trim().toLowerCase()]
    if (!f || !t) return null
    return { ...change, kind: 'basicLandType', from: f, to: t }
  }
  if (kind === 'creatureType') {
    const clean = (s) => String(s ?? '').trim().replace(/\s+/g, ' ')
      .replace(/(^|[ -])([a-z])/g, (_, gap, ch) => `${gap}${ch.toUpperCase()}`)
    const f = clean(from)
    const t = clean(to)
    if (!f || !t) return null
    return { ...change, kind: 'creatureType', from: f, to: t }
  }
  return null
}

export function activeTextChangeEffects(card, turnState) {
  const list = card?.textChangeEffects
  if (!Array.isArray(list) || list.length === 0) return []
  const exits = Number.isSafeInteger(card.battlefieldExits) ? card.battlefieldExits : 0
  const turnNumber = turnState?.turnNumber
  const out = []
  for (const entry of list) {
    if (!entry || typeof entry !== 'object') continue
    if (entry.exits !== undefined && entry.exits !== exits) continue
    if (entry.untilTurnNumber !== undefined && Number.isSafeInteger(turnNumber) && turnNumber > entry.untilTurnNumber) {
      continue
    }
    const normalized = normalizeTextChange(entry)
    if (normalized) out.push(normalized)
  }
  return out
}

export function applyTextChangeToString(text, rawChange) {
  if (typeof text !== 'string' || text.length === 0) return text
  const change = normalizeTextChange(rawChange)
  if (!change || change.from.toLowerCase() === change.to.toLowerCase()) return text

  if (change.kind === 'color') {
    const f = escapeRegExp(change.from)
    const re = new RegExp(`\\b(non)?(${f})\\b`, 'gi')
    return text.replace(re, (_full, nonPrefix, word) => {
      if (nonPrefix) {
        const prefix = nonPrefix[0] === nonPrefix[0].toUpperCase() ? 'Non' : 'non'
        return `${prefix}${change.to.toLowerCase()}`
      }
      return matchCase(word, change.to)
    })
  }

  if (change.kind === 'basicLandType') {
    const fLower = change.from.toLowerCase()
    const tLower = change.to.toLowerCase()
    const fPlural = BASIC_LAND_PLURAL[change.from]
    const tPlural = BASIC_LAND_PLURAL[change.to]
    let next = text
    const compRe = new RegExp(`\\b(${escapeRegExp(fLower)})(walk|cycling|home)\\b`, 'gi')
    next = next.replace(compRe, (_m, prefix, suffix) => `${matchCase(prefix, tLower)}${suffix}`)
    if (fPlural.toLowerCase() !== fLower) {
      const pluralRe = new RegExp(`\\b(${escapeRegExp(fPlural)})\\b`, 'gi')
      next = next.replace(pluralRe, (_m, word) => matchCase(word, tPlural))
    }
    const singRe = new RegExp(`\\b(${escapeRegExp(change.from)})\\b`, 'gi')
    next = next.replace(singRe, (_m, word) => matchCase(word, change.to))
    return next
  }

  if (change.kind === 'creatureType') {
    const f = escapeRegExp(change.from)
    let next = text
    const pluralRe = new RegExp(`\\b(${f})s\\b`, 'gi')
    next = next.replace(pluralRe, (_m, word) => `${matchCase(word, change.to)}s`)
    const singRe = new RegExp(`\\b(${f})\\b`, 'gi')
    next = next.replace(singRe, (_m, word) => matchCase(word, change.to))
    return next
  }

  return text
}

export function applyTextChangesToString(text, changes) {
  if (typeof text !== 'string' || !Array.isArray(changes) || changes.length === 0) return text
  let next = text
  for (const change of changes) next = applyTextChangeToString(next, change)
  return next
}

export function applyTextChangesToTypeLine(typeLine, changes) {
  if (typeof typeLine !== 'string' || !Array.isArray(changes) || changes.length === 0) return typeLine
  const relevant = changes.map(normalizeTextChange).filter((c) => c && (c.kind === 'basicLandType' || c.kind === 'creatureType'))
  if (relevant.length === 0) return typeLine
  const dashMatch = typeLine.match(/^(.+?)\s+[—-]\s+(.+)$/)
  if (!dashMatch) return typeLine
  const [, left, right] = dashMatch
  const subtypes = right.split(/\s+/).filter(Boolean)
  const nextSubtypes = []
  for (let sub of subtypes) {
    for (const change of relevant) {
      if (sub.toLowerCase() === change.from.toLowerCase()) {
        sub = change.to
      }
    }
    if (!nextSubtypes.some((existing) => existing.toLowerCase() === sub.toLowerCase())) {
      nextSubtypes.push(sub)
    }
  }
  return `${left} — ${nextSubtypes.join(' ')}`
}

export function applyTextChangesToKeywords(keywords, changes) {
  if (!Array.isArray(keywords) || !Array.isArray(changes) || changes.length === 0) return keywords
  const out = []
  for (const kw of keywords) {
    const next = typeof kw === 'string' ? applyTextChangesToString(kw, changes) : kw
    if (!out.includes(next)) out.push(next)
  }
  return out
}

const COLOR_CODE_KEYS = new Set([
  'colors', 'setColors', 'addColors', 'excludeColors', 'lacksColors', 'notColors',
  'requireColors', 'requireNotColors', 'color', 'requireColor', 'excludeColor',
  'requiredColor', 'requiredColors', 'hasColor', 'colorAmong', 'requireSpellColor', 'requireNotColor',
])

const COLOR_WORD_KEYS = new Set([
  'protections', 'addProtection', 'hexproofFrom', 'addHexproofFrom', 'qualities',
  'keywords', 'addKeywords', 'removeKeywords', 'oracleText', 'oracle_text', 'label',
])

const SUBTYPE_KEYS = new Set([
  'subtype', 'subtypes', 'addSubtypes', 'removeSubtypes', 'lacksSubtype', 'requireSubtype',
  'setBasicLandSubtype', 'setBasicLandSubtypes', 'basicLandType', 'creatureType',
  'landwalk', 'typeLine', 'type_line',
])

const UNCHANGED_KEYS = new Set([
  'name', 'names', 'cardName', 'cardNames', 'manaCost', 'mana', 'cost', 'payMana',
  'flashbackCost', 'buybackCost', 'kickerCost', 'escapeCost', 'equipCost',
  'sourceCardId', 'cardId', 'id', 'op', 'do', 'kind', 'eventType', 'type',
])

function rewriteStringForKey(key, val, change, insideToken) {
  if (typeof val !== 'string') return val
  if (change.kind === 'color') {
    if (COLOR_CODE_KEYS.has(key)) {
      if (val === change.fromCode) return change.toCode
      if (val.toLowerCase() === change.from) return matchCase(val, change.to)
      return val
    }
    if (COLOR_WORD_KEYS.has(key)) return applyTextChangeToString(val, change)
    return val
  }
  if (change.kind === 'basicLandType' || change.kind === 'creatureType') {
    if (key === 'name' && insideToken && change.kind === 'creatureType') {
      return val.toLowerCase() === change.from.toLowerCase() ? change.to : applyTextChangeToString(val, change)
    }
    if (key === 'typeLine' || key === 'type_line') return applyTextChangesToTypeLine(val, [change])
    if (SUBTYPE_KEYS.has(key)) {
      if (val.toLowerCase() === change.from.toLowerCase()) return change.to
      return applyTextChangeToString(val, change)
    }
    if (COLOR_WORD_KEYS.has(key)) return applyTextChangeToString(val, change)
    return val
  }
  return val
}

function rewriteDefinitionSingle(node, change, parentKey = '', insideToken = false) {
  if (node === null || node === undefined) return node
  if (typeof node === 'string') return rewriteStringForKey(parentKey, node, change, insideToken)
  if (typeof node !== 'object') return node
  if (Array.isArray(node)) {
    return node.map((item) => rewriteDefinitionSingle(item, change, parentKey, insideToken))
  }
  const next = {}
  const nowToken = insideToken || parentKey === 'token'
  for (const [k, v] of Object.entries(node)) {
    if (UNCHANGED_KEYS.has(k) && !(k === 'name' && nowToken && change.kind === 'creatureType')) {
      next[k] = v
      continue
    }
    next[k] = rewriteDefinitionSingle(v, change, k, nowToken)
  }
  return next
}

export function applyTextChangesToDefinition(definition, changes) {
  if (!definition || typeof definition !== 'object' || !Array.isArray(changes) || changes.length === 0) {
    return definition
  }
  let current = definition
  for (const raw of changes) {
    const change = normalizeTextChange(raw)
    if (!change || change.from.toLowerCase() === change.to.toLowerCase()) continue
    current = rewriteDefinitionSingle(current, change)
  }
  return current
}

export function carrySpellTextChanges(stackObject, card, turnState) {
  if (!stackObject || !card || !Array.isArray(stackObject.textChangeEffects) || stackObject.textChangeEffects.length === 0) {
    return false
  }
  const exits = Number.isSafeInteger(card.battlefieldExits) ? card.battlefieldExits : 0
  const turnNumber = turnState?.turnNumber
  const carried = stackObject.textChangeEffects
    .filter((entry) => entry && (entry.untilTurnNumber === undefined || !Number.isSafeInteger(turnNumber) || turnNumber <= entry.untilTurnNumber))
    .map((entry) => ({ ...entry, exits }))
  if (carried.length === 0) return false
  card.textChangeEffects = [...(Array.isArray(card.textChangeEffects) ? card.textChangeEffects : []), ...carried]
  return true
}

export function expireTextChangeEffects(seats, turnState) {
  const turnNumber = turnState?.turnNumber
  if (!Array.isArray(seats) || !Number.isSafeInteger(turnNumber)) return
  for (const seat of seats) {
    for (const card of seat.battlefieldCards ?? []) {
      if (!Array.isArray(card?.textChangeEffects) || card.textChangeEffects.length === 0) continue
      const kept = card.textChangeEffects.filter((entry) =>
        entry && (entry.untilTurnNumber === undefined || entry.untilTurnNumber > turnNumber))
      if (kept.length === 0) delete card.textChangeEffects
      else if (kept.length !== card.textChangeEffects.length) card.textChangeEffects = kept
    }
  }
}

export function getActiveTextBoxExchange(card, seats = null) {
  const exchange = card?.textBoxExchange
  if (!exchange || typeof exchange !== 'object') return null
  const exits = Number.isSafeInteger(card.battlefieldExits) ? card.battlefieldExits : 0
  if (exchange.targetExits !== undefined && exchange.targetExits !== exits) return null
  if (exchange.indefinite !== true && Array.isArray(seats) && seats.length > 0 && typeof exchange.sourceCardId === 'string') {
    const source = seats.flatMap((seat) => seat.battlefieldCards ?? [])
      .find((permanent) => permanent.id === exchange.sourceCardId)
    if (!source) return null
    if (exchange.sourceExits !== undefined && (source.battlefieldExits ?? 0) !== exchange.sourceExits) return null
  }
  return exchange
}

export function pruneStaleTextBoxExchanges(seats) {
  if (!Array.isArray(seats)) return
  for (const seat of seats) {
    for (const card of seat.battlefieldCards ?? []) {
      if (!card?.textBoxExchange) continue
      if (!getActiveTextBoxExchange(card, seats)) {
        delete card.textBoxExchange
      }
    }
  }
}
