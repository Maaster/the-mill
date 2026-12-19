import { isPermanentActiveFaceUp } from '../../faces/face-down-identity.mjs'
import { getUnlockedRoomDoors, isRoomCard } from '../../faces/room-rules.mjs'

// Meld (CR 701.42 / 712.4 / 712.8g / 712.21), Land-face, Cryptic Spires,
// Rootpath Purifier, Rampaging Soulrager, and Mana Clash engine helpers.
// Kept as a pure leaf module (no cycles with rules-characteristics / filters / refs).


// ---------------------------------------------------------------------------
// 1. Meld (CR 701.42 / 712.4 / 712.8g / 712.21)
// ---------------------------------------------------------------------------

// Printed back-face characteristics for all 7 canonical Magic meld pairs,
// matching `data/cards.sqlite` so stored definitions resolve cleanly by name + oracle profile.
export const MELD_BACK_FACES = Object.freeze({
  'Brisela, Voice of Nightmares': Object.freeze({
    name: 'Brisela, Voice of Nightmares',
    type_line: 'Legendary Creature — Eldrazi Angel',
    mana_cost: '',
    cmc: 11,
    colors: [],
    power: '9',
    toughness: '10',
    keywords: ['Flying', 'Lifelink', 'Vigilance', 'First strike'],
    oracle_text: "Flying, first strike, vigilance, lifelink\nYour opponents can't cast spells with mana value 3 or less.",
  }),
  'Chittering Host': Object.freeze({
    name: 'Chittering Host',
    type_line: 'Creature — Eldrazi Horror',
    mana_cost: '',
    cmc: 7,
    colors: [],
    power: '5',
    toughness: '6',
    keywords: ['Haste', 'Menace'],
    oracle_text: "Haste\nMenace (This creature can't be blocked except by two or more creatures.)\nWhen this creature enters, other creatures you control get +1/+0 and gain menace until end of turn.",
  }),
  'Hanweir, the Writhing Township': Object.freeze({
    name: 'Hanweir, the Writhing Township',
    type_line: 'Legendary Creature — Eldrazi Ooze',
    mana_cost: '',
    cmc: 3,
    colors: [],
    power: '7',
    toughness: '4',
    keywords: ['Haste', 'Trample'],
    oracle_text: 'Trample, haste\nWhenever Hanweir attacks, create two 3/2 colorless Eldrazi Horror creature tokens that are tapped and attacking.',
  }),
  'Mishra, Lost to Phyrexia': Object.freeze({
    name: 'Mishra, Lost to Phyrexia',
    type_line: 'Legendary Artifact Creature — Phyrexian Artificer',
    mana_cost: '',
    cmc: 7,
    colors: ['B', 'R'],
    power: '9',
    toughness: '9',
    keywords: [],
    oracle_text: "Whenever Mishra enters or attacks, choose three —\n• Target opponent discards two cards.\n• Mishra deals 3 damage to any target.\n• Destroy target artifact or planeswalker.\n• Creatures you control gain menace and trample until end of turn.\n• Creatures you don't control get -1/-1 until end of turn.\n• Create two tapped Powerstone tokens.",
  }),
  'Urza, Planeswalker': Object.freeze({
    name: 'Urza, Planeswalker',
    type_line: 'Legendary Planeswalker — Urza',
    mana_cost: '',
    cmc: 8,
    colors: ['U', 'W'],
    loyalty: '7',
    keywords: [],
    oracle_text: 'You may activate the loyalty abilities of Urza twice each turn rather than only once.\n+2: Artifact, instant, and sorcery spells you cast this turn cost {2} less to cast. You gain 2 life.\n+1: Draw two cards, then discard a card.\n0: Create two 1/1 colorless Soldier artifact creature tokens.\n−3: Exile target nonland permanent.\n−10: Artifacts and planeswalkers you control gain indestructible until end of turn. Destroy all nonland permanents.',
  }),
  'Titania, Gaea Incarnate': Object.freeze({
    name: 'Titania, Gaea Incarnate',
    type_line: 'Legendary Creature — Elemental Avatar',
    mana_cost: '',
    cmc: 3,
    colors: ['G'],
    power: '*',
    toughness: '*',
    keywords: ['Reach', 'Vigilance', 'Haste', 'Trample'],
    oracle_text: "Reach, vigilance, trample, haste\nTitania's power and toughness are each equal to the number of lands you control.\nWhen Titania enters, return all land cards from your graveyard to the battlefield tapped.\n{3}{G}: Put four +1/+1 counters on target land you control. It becomes a 0/0 Elemental creature with haste. It's still a land.",
  }),
  'Ragnarok, Divine Deliverance': Object.freeze({
    name: 'Ragnarok, Divine Deliverance',
    type_line: 'Legendary Creature — Beast Avatar',
    mana_cost: '',
    cmc: 7,
    colors: ['B', 'G'],
    power: '7',
    toughness: '6',
    keywords: ['Reach', 'Vigilance', 'Haste', 'Trample', 'Menace'],
    oracle_text: 'Reach, vigilance, menace, trample, haste\nWhen Ragnarok dies, destroy target permanent and return target nonlegendary permanent card from your graveyard to the battlefield.',
  }),
})

export const MELD_PAIR_BY_RESULT = Object.freeze({
  'Brisela, Voice of Nightmares': Object.freeze(['Gisela, the Broken Blade', 'Bruna, the Fading Light']),
  'Chittering Host': Object.freeze(['Graf Rats', 'Midnight Scavengers']),
  'Hanweir, the Writhing Township': Object.freeze(['Hanweir Battlements', 'Hanweir Garrison']),
  'Mishra, Lost to Phyrexia': Object.freeze(['Mishra, Claimed by Gix', 'Phyrexian Dragon Engine']),
  'Urza, Planeswalker': Object.freeze(['Urza, Lord Protector', 'The Mightstone and Weakstone']),
  'Titania, Gaea Incarnate': Object.freeze(['Titania, Voice of Gaea', 'Argoth, Sanctum of Nature']),
  'Ragnarok, Divine Deliverance': Object.freeze(["Vanille, Cheerful l'Cie", "Fang, Fearless l'Cie"]),
})

function effectiveOwnerSeatId(card, controllerSeatId) {
  return Number.isSafeInteger(card?.ownerSeatId) ? card.ownerSeatId : controllerSeatId
}

function isOwnedAndControlledBy(card, seat, controllerSeatId) {
  return Boolean(card && seat && seat.id === controllerSeatId && effectiveOwnerSeatId(card, seat.id) === controllerSeatId)
}

function isAttackingPermanent(turnState, cardId) {
  return (turnState?.attackers ?? []).some((entry) => entry?.cardId === cardId)
}

function resetMeldedHalfState(card) {
  card.rotation = 0
  card.tapped = false
  if (card.damageMarked !== undefined) card.damageMarked = 0
  if (card.deathtouchDamageMarked !== undefined) card.deathtouchDamageMarked = false
  if (card.plusOneCounters !== undefined) card.plusOneCounters = 0
  if (card.minusOneCounters !== undefined) card.minusOneCounters = 0
  if (card.showPlusOneCounters !== undefined) card.showPlusOneCounters = false
  if (card.chargeCounters !== undefined) card.chargeCounters = 0
  delete card.counters
  delete card.isTransformed
  delete card.battlefieldTimestamp
  delete card.isMelded
  delete card.meldCards
}

export function buildMeldedPermanent(frontA, frontB, template, ownerSeatId, turnState, tapped) {
  const cleanA = structuredClone(frontA)
  const cleanB = structuredClone(frontB)
  const combinedCmc = (Number.isSafeInteger(cleanA.cmc) ? cleanA.cmc : 0)
    + (Number.isSafeInteger(cleanB.cmc) ? cleanB.cmc : 0)
  const melded = {
    id: cleanA.id,
    name: template.name,
    type_line: template.type_line,
    mana_cost: template.mana_cost ?? '',
    // CR 712.8g: mana value of a melded permanent is the sum of the mana values of its front faces.
    cmc: combinedCmc > 0 ? combinedCmc : (template.cmc ?? 0),
    colors: [...(template.colors ?? [])],
    keywords: [...(template.keywords ?? [])],
    oracle_text: template.oracle_text ?? '',
    ...(template.power !== undefined ? { power: template.power } : {}),
    ...(template.toughness !== undefined ? { toughness: template.toughness } : {}),
    ...(template.loyalty !== undefined ? { loyalty: template.loyalty } : {}),
    ownerSeatId,
    rotation: tapped ? 90 : 0,
    tapped: tapped === true,
    isMelded: true,
    meldCards: [cleanA, cleanB],
    enteredBattlefieldTurn: turnState?.turnNumber ?? 1,
    battlefieldExits: Math.max(cleanA.battlefieldExits ?? 0, cleanB.battlefieldExits ?? 0),
    battlefieldTimestamp: turnState?.nextEffectTimestamp ?? 1,
  }
  if (template.loyalty !== undefined) {
    const startLoyalty = Number(template.loyalty)
    if (Number.isSafeInteger(startLoyalty) && startLoyalty > 0) {
      melded.counters = { loyalty: startLoyalty }
    }
  }
  return melded
}

// CR 712.21: when a melded permanent leaves the battlefield, separate it back
// into its two physical front-face cards.
export function unmeldCards(card) {
  if (!card || card.isMelded !== true || !Array.isArray(card.meldCards) || card.meldCards.length !== 2) {
    return null
  }
  return card.meldCards.map((half) => {
    const restored = structuredClone(half)
    resetMeldedHalfState(restored)
    return restored
  })
}

// Replace a melded permanent entry inside a non-battlefield zone array with its two
// separated physical front-face cards, copying optional zone-link metadata (CR 712.21c).
export function unmeldCardInZone(zoneArray, card, copyFields = []) {
  if (!Array.isArray(zoneArray) || !card || card.isMelded !== true) return null
  const idx = zoneArray.indexOf(card)
  if (idx < 0) return null
  const halves = unmeldCards(card)
  if (!halves) return null
  for (const field of copyFields) {
    if (card[field] !== undefined) {
      for (const half of halves) half[field] = structuredClone(card[field])
    }
  }
  zoneArray.splice(idx, 1, ...halves)
  return halves
}

// SBA safety net called from `syncTransformedFaces(seats)`: ensures no melded
// permanent remains combined in any non-battlefield zone (CR 712.21).
export function unmeldNonBattlefieldZones(seats) {
  const zonePairs = [
    ['handCards', 'handCount'],
    ['graveyardCards', 'graveyardCount'],
    ['exileCards', 'exileCount'],
    ['mainDeck', 'deckCount'],
    ['commandZoneCards', 'commandZoneCount'],
  ]
  const exileLinkFields = [
    'exiledWithCardId', 'exiledWithExits', 'returnFromExileAtNextEndStep',
    'returnFromExileControllerSeatId', 'returnFromExileWith',
    'returnFromExileTapped', 'returnFromExilePlusOneCounters',
  ]
  for (const seat of seats ?? []) {
    for (const [zoneKey, countKey] of zonePairs) {
      const list = seat?.[zoneKey]
      if (!Array.isArray(list)) continue
      let changed = false
      for (let i = list.length - 1; i >= 0; i -= 1) {
        const entry = list[i]
        if (entry?.isMelded !== true || !Array.isArray(entry.meldCards) || entry.meldCards.length !== 2) continue
        unmeldCardInZone(list, entry, zoneKey === 'exileCards' ? exileLinkFields : [])
        changed = true
      }
      if (changed && countKey in seat) seat[countKey] = list.length
    }
  }
}

// ---------------------------------------------------------------------------
// 2. Cryptic Spires — Circled Colors (Deckbuilding / Pregame)
// ---------------------------------------------------------------------------

const WUBRG_TO_NAME = Object.freeze({
  W: 'white',
  U: 'blue',
  B: 'black',
  R: 'red',
  G: 'green',
})

const NAME_TO_WUBRG = Object.freeze({
  white: 'W',
  blue: 'U',
  black: 'B',
  red: 'R',
  green: 'G',
  W: 'W',
  U: 'U',
  B: 'B',
  R: 'R',
  G: 'G',
})

export function getCircledManaColorNames(card) {
  if (!Array.isArray(card?.circledColors)) return []
  const seen = []
  for (const raw of card.circledColors) {
    const code = NAME_TO_WUBRG[raw] ?? NAME_TO_WUBRG[String(raw ?? '').toLowerCase()]
    const name = code ? WUBRG_TO_NAME[code] : null
    if (name && !seen.includes(name)) seen.push(name)
  }
  return seen.slice(0, 2)
}

export function getCircledManaSymbols(card) {
  return getCircledManaColorNames(card).map((name) => NAME_TO_WUBRG[name])
}

// ---------------------------------------------------------------------------
// 3. Rampaging Soulrager — Unlocked Room Doors Count
// ---------------------------------------------------------------------------

export function unlockedRoomDoorsCount(seats, seatId) {
  const seat = (seats ?? []).find((item) => item.id === seatId)
  if (!seat) return 0
  let total = 0
  for (const permanent of seat.battlefieldCards ?? []) {
    if (!isRoomCard(permanent)) continue
    total += getUnlockedRoomDoors(permanent).length
  }
  return total
}

// ---------------------------------------------------------------------------
// 4. Rootpath Purifier — Basic supertype helper
// ---------------------------------------------------------------------------

export function withBasicSupertype(typeLine) {
  const raw = String(typeLine ?? '')
  const [typesPart, subtypesPart] = raw.split(/\s+[—-]\s+/, 2)
  if (!/\bLand\b/i.test(typesPart) || /\bBasic\b/i.test(typesPart)) return raw
  const nextTypes = `Basic ${typesPart.trim()}`
  return subtypesPart !== undefined ? `${nextTypes} — ${subtypesPart}` : nextTypes
}

// Layers, Text-Changing (CR 612), Clones, Counters, Legend Rule Exceptions,
// Aura Returns, Explore/Proliferate Replacements, and Off-Battlefield Type/Color Statics.
// Pure leaf module (NO `node:*` imports) so `server/rules-characteristics.mjs` remains browser-bundle safe.

// ---------------------------------------------------------------------------
// 1. CR 612 Text-Changing Effects (color words, basic land types, creature types)
// ---------------------------------------------------------------------------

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
    // Match standalone color words and "non<color>" prefixes, preserving case.
    const re = new RegExp(`\\b(non)?(${f})\\b`, 'gi')
    return text.replace(re, (full, nonPrefix, word) => {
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
    // Compound keywords like "Swampwalk", "Forestcycling", "Islandhome"
    const compRe = new RegExp(`\\b(${escapeRegExp(fLower)})(walk|cycling|home)\\b`, 'gi')
    next = next.replace(compRe, (_m, prefix, suffix) => `${matchCase(prefix, tLower)}${suffix}`)
    // Plural form (if distinct from singular, e.g. Islands -> Plains / Swamps)
    if (fPlural.toLowerCase() !== fLower) {
      const pluralRe = new RegExp(`\\b(${escapeRegExp(fPlural)})\\b`, 'gi')
      next = next.replace(pluralRe, (_m, word) => matchCase(word, tPlural))
    }
    // Singular form (e.g. Swamp -> Plains, Plains -> Swamp)
    const singRe = new RegExp(`\\b(${escapeRegExp(change.from)})\\b`, 'gi')
    next = next.replace(singRe, (_m, word) => matchCase(word, change.to))
    return next
  }

  if (change.kind === 'creatureType') {
    const f = escapeRegExp(change.from)
    let next = text
    // Plural form "<Type>s" -> "<To>s" (basic English regular plural for Oracle lines)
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

// Keys representing mana symbols or card names — CR 612.2: never modified by color/type text changes.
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
      // CR 612.2a: creature types used as token names are also changed.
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

// CR 400.7a: Text-changing effects on a permanent spell on the stack continue to apply
// to the permanent that spell becomes.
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

// ---------------------------------------------------------------------------
// 2. CR 612.5 Exchange of Words (text box exchange while source on battlefield)
// ---------------------------------------------------------------------------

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

// ---------------------------------------------------------------------------
// 3. Snapshot-safe per-turn tracking (enumerable Symbols on turnState per RV42)
// ---------------------------------------------------------------------------

export const STARTED_TURN_UNTAPPED = Symbol('p63c.startedTurnUntapped')
export const CANT_GET_ADDITIONAL_POISON = Symbol('p63c.cantGetAdditionalPoison')
export const IGNORED_AURA_EFFECTS = Symbol('p63c.ignoredAuraEffects')

export function recordStartedTurnUntapped(seats, turnState) {
  if (!Array.isArray(seats) || !turnState || typeof turnState !== 'object') return
  const ids = []
  for (const seat of seats) {
    for (const card of seat.battlefieldCards ?? []) {
      if (card.rotation !== 90) ids.push(`${card.id}:${card.battlefieldExits ?? 0}`)
    }
  }
  turnState[STARTED_TURN_UNTAPPED] = { turnNumber: turnState.turnNumber, ids }
}

export function didStartTurnUntapped(card, turnState) {
  if (!card || !turnState) return false
  const rec = turnState[STARTED_TURN_UNTAPPED]
  if (!rec || rec.turnNumber !== turnState.turnNumber || !Array.isArray(rec.ids)) return false
  return rec.ids.includes(`${card.id}:${card.battlefieldExits ?? 0}`)
}

export function cantGetAdditionalPoisonThisTurn(turnState, seatId) {
  if (!turnState || !Number.isSafeInteger(seatId)) return false
  const rec = turnState[CANT_GET_ADDITIONAL_POISON]
  return Boolean(rec && rec.turnNumber === turnState.turnNumber && Array.isArray(rec.seatIds) && rec.seatIds.includes(seatId))
}

export function markCantGetAdditionalPoisonThisTurn(turnState, seatId) {
  if (!turnState || !Number.isSafeInteger(seatId)) return
  const existing = turnState[CANT_GET_ADDITIONAL_POISON]
  const seatIds = existing && existing.turnNumber === turnState.turnNumber && Array.isArray(existing.seatIds)
    ? [...new Set([...existing.seatIds, seatId])]
    : [seatId]
  turnState[CANT_GET_ADDITIONAL_POISON] = { turnNumber: turnState.turnNumber, seatIds }
}

export function isAuraEffectIgnoredThisTurn(turnState, auraCardId, playerSeatId, auraExits = 0) {
  if (!turnState || typeof auraCardId !== 'string' || !Number.isSafeInteger(playerSeatId)) return false
  const rec = turnState[IGNORED_AURA_EFFECTS]
  if (!rec || rec.turnNumber !== turnState.turnNumber || !Array.isArray(rec.entries)) return false
  return rec.entries.some((e) =>
    e.auraCardId === auraCardId && e.playerSeatId === playerSeatId && e.auraExits === auraExits)
}

export function markAuraEffectIgnoredThisTurn(turnState, auraCardId, playerSeatId, auraExits = 0) {
  if (!turnState || typeof auraCardId !== 'string' || !Number.isSafeInteger(playerSeatId)) return
  const existing = turnState[IGNORED_AURA_EFFECTS]
  const entries = existing && existing.turnNumber === turnState.turnNumber && Array.isArray(existing.entries)
    ? [...existing.entries]
    : []
  if (!entries.some((e) => e.auraCardId === auraCardId && e.playerSeatId === playerSeatId && e.auraExits === auraExits)) {
    entries.push({ auraCardId, playerSeatId, auraExits })
  }
  turnState[IGNORED_AURA_EFFECTS] = { turnNumber: turnState.turnNumber, entries }
}

export function expireIgnoredAuraEffects(turnState) {
  if (turnState && Object.hasOwn(turnState, IGNORED_AURA_EFFECTS)) {
    delete turnState[IGNORED_AURA_EFFECTS]
  }
}

// ---------------------------------------------------------------------------
// 4. Counter Placement & Removal Restrictions (CR 122.6 / 122.1d)
// ---------------------------------------------------------------------------

export function clampCountersForDerived(derived, currentCount, counterType, amount) {
  if (!Number.isSafeInteger(amount) || amount <= 0) return 0
  if (!derived || typeof derived !== 'object') return amount
  const normalized = String(counterType ?? '').trim().toLowerCase()
  if (derived.cantHaveCounters === true) return 0
  if (Array.isArray(derived.cantHaveCounterTypes)
    && derived.cantHaveCounterTypes.some((t) => String(t).trim().toLowerCase() === normalized)) {
    return 0
  }
  if (derived.maxCounters && typeof derived.maxCounters === 'object') {
    let cap = null
    for (const [k, maxVal] of Object.entries(derived.maxCounters)) {
      if (k.trim().toLowerCase() === normalized && Number.isSafeInteger(maxVal)) {
        cap = cap === null ? maxVal : Math.min(cap, maxVal)
      }
    }
    if (cap !== null) {
      const cur = Number.isSafeInteger(currentCount) ? currentCount : 0
      return Math.max(0, Math.min(amount, cap - cur))
    }
  }
  return amount
}

export function isStunCounterRemovalProhibited(seats, turnState, permanentControllerSeatId, cardHasRuleFn) {
  if (!Array.isArray(seats) || !Number.isSafeInteger(permanentControllerSeatId) || typeof cardHasRuleFn !== 'function') {
    return false
  }
  return seats.some((seat) =>
    !seat.isEliminated
    && seat.id !== permanentControllerSeatId
    && (seat.battlefieldCards ?? []).some((permanent) =>
      cardHasRuleFn(permanent, 'stunCountersCantBeRemovedFromOpponentsPermanents', seats, turnState) === true))
}

// ---------------------------------------------------------------------------
// 5. Legend Rule Exceptions (CR 704.5j)
// ---------------------------------------------------------------------------

export function isExemptFromLegendRule(seats, turnState, controllerSeat, card, characteristics, cardHasRuleFn, deriveFn = null) {
  if (!controllerSeat || !card || typeof cardHasRuleFn !== 'function') return false
  const permanents = controllerSeat.battlefieldCards ?? []
  const isToken = card.isToken === true
  const isCreature = /\bCreature\b/i.test(characteristics?.typeLine ?? card.type_line ?? '')

  // Cadric, Soul Kindler: "The 'legend rule' doesn't apply to tokens you control."
  if (isToken && permanents.some((source) =>
    cardHasRuleFn(source, 'ignoresLegendRuleForControllerTokens', seats, turnState) === true)) {
    return true
  }
  // Council of Reeds: "The 'legend rule' doesn't apply to creatures you control."
  if (isCreature && permanents.some((source) =>
    cardHasRuleFn(source, 'ignoresLegendRuleForControllerCreatures', seats, turnState) === true)) {
    return true
  }
  // The Master, Multiplied: "The 'legend rule' doesn't apply to creature tokens you control."
  if (isToken && isCreature && permanents.some((source) =>
    cardHasRuleFn(source, 'ignoresLegendRuleForControllerCreatureTokens', seats, turnState) === true)) {
    return true
  }
  // Pair legend-rule exemption (CR 704.5j): "If there are exactly two permanents with this
  // name on the battlefield, the 'legend rule' doesn't apply to them."
  const hasPairRule = isPermanentActiveFaceUp(card) && (
    cardHasRuleFn(card, 'legendRuleExemptPair', seats, turnState) === true
    || cardHasRuleFn(card, 'brothersYamazakiLegendException', seats, turnState) === true
  )
  if (hasPairRule) {
    const name = characteristics?.name ?? card.name ?? ''
    if (name) {
      const allMatching = seats.flatMap((s) => s.battlefieldCards ?? []).filter((p) => {
        if (!isPermanentActiveFaceUp(p)) return false
        const derivedName = typeof deriveFn === 'function'
          ? deriveFn(p, turnState?.continuousEffects ?? [], seats, turnState)?.name
          : null
        return (derivedName ?? p.name ?? '') === name
      })
      if (allMatching.length === 2) {
        return true
      }
    }
  }
  return false
}

// ---------------------------------------------------------------------------
// 6. Counters Remain Across Zones (Me, the Immortal — CR 122.2)
// ---------------------------------------------------------------------------

export function shouldKeepCountersOnMove(card, destinationZone, cardHasRuleFn) {
  if (!card || typeof destinationZone !== 'string') return false
  if (destinationZone === 'hand' || destinationZone === 'library') return false
  if (typeof cardHasRuleFn === 'function' && cardHasRuleFn(card, 'countersRemainAcrossZones') === true) {
    return true
  }
  return card.countersRemainAcrossZones === true
}

// ---------------------------------------------------------------------------
// 7. Off-Battlefield Color & Creature-Type Statics (Painter's Servant,
//    Arcane Adaptation, Rukarumel, Celestial Dawn)
// ---------------------------------------------------------------------------

export function getOffBattlefieldStaticColors(card, zone, seats, turnState, cardHasRuleFn, isLostFn) {
  if (!card || !Array.isArray(seats) || typeof cardHasRuleFn !== 'function') return { setColors: null, addColors: [] }
  const addColors = []
  let setColors = null
  const isLand = /\bLand\b/i.test((card.type_line ?? '').split('//', 1)[0])
  const ownerSeatId = card.ownerSeatId

  for (const seat of seats) {
    if (seat.isEliminated) continue
    for (const source of seat.battlefieldCards ?? []) {
      // Painter's Servant: "All cards that aren't on the battlefield, spells, and permanents
      // are the chosen color in addition to their other colors."
      const chosen = source.chosenColor ?? source.chosenManaColor
      if (chosen !== undefined && cardHasRuleFn(source, 'paintersServantAllZonesColor') === true && !isLostFn?.(source, seats, turnState)) {
        const code = COLOR_WORD_TO_CODE[String(chosen ?? '').toLowerCase()] ?? (/^[WUBRG]$/.test(String(chosen ?? '')) ? chosen : null)
        if (code && !addColors.includes(code)) addColors.push(code)
      }
      // Celestial Dawn: "Nonland permanents you control are white. The same is true for spells
      // you control and nonland cards you own that aren't on the battlefield."
      if (zone !== 'battlefield' && !isLand && cardHasRuleFn(source, 'celestialDawnOffBattlefieldWhite') === true && !isLostFn?.(source, seats, turnState)) {
        const applies = zone === 'stack'
          ? (card.controllerSeatId ?? ownerSeatId) === seat.id
          : ownerSeatId === seat.id
        if (applies) setColors = ['W']
      }
    }
  }
  return { setColors, addColors }
}

export function getOffBattlefieldStaticCreatureTypes(card, zone, seats, turnState, cardHasRuleFn, isLostFn) {
  if (!card || !Array.isArray(seats) || typeof cardHasRuleFn !== 'function') return []
  const isCreature = /\bCreature\b/i.test((card.type_line ?? '').split('//', 1)[0])
  if (!isCreature) return []
  const extra = []
  const ownerSeatId = card.ownerSeatId
  for (const seat of seats) {
    if (seat.isEliminated) continue
    for (const source of seat.battlefieldCards ?? []) {
      if (cardHasRuleFn(source, 'chosenCreatureTypeOutsideBattlefield') === true && !isLostFn?.(source, seats, turnState)) {
        const applies = zone === 'stack'
          ? (card.controllerSeatId ?? ownerSeatId) === seat.id
          : ownerSeatId === seat.id
        const chosen = source.chosenCreatureType
        if (applies && typeof chosen === 'string' && chosen.length > 0 && !extra.includes(chosen)) {
          extra.push(chosen)
        }
      }
    }
  }
  return extra
}

// ---------------------------------------------------------------------------
// 8. Mana Replacement & Spending Rules (False Dawn, Celestial Dawn)
// ---------------------------------------------------------------------------

export function hasColoredManaToWhiteReplacement(seats, turnState, seatId, hasPlayerEffectFn) {
  if (!turnState || !Number.isSafeInteger(seatId)) return false
  if (typeof hasPlayerEffectFn === 'function' && hasPlayerEffectFn(turnState, 'coloredManaToWhite', seatId)) {
    return true
  }
  return false
}

export function hasSpendWhiteAsAnyColor(seats, turnState, seatId, cardHasRuleFn, hasPlayerEffectFn) {
  if (!Number.isSafeInteger(seatId)) return false
  if (turnState && typeof hasPlayerEffectFn === 'function' && hasPlayerEffectFn(turnState, 'spendWhiteAsAnyColor', seatId)) {
    return true
  }
  const seat = Array.isArray(seats) ? seats.find((s) => s.id === seatId && !s.isEliminated) : null
  if (seat && typeof cardHasRuleFn === 'function') {
    return (seat.battlefieldCards ?? []).some((p) =>
      cardHasRuleFn(p, 'celestialDawnManaSpending', seats, turnState) === true)
  }
  return false
}

export function hasSpendOtherManaOnlyAsColorless(seats, turnState, seatId, cardHasRuleFn) {
  if (!Number.isSafeInteger(seatId) || !Array.isArray(seats) || typeof cardHasRuleFn !== 'function') return false
  const seat = seats.find((s) => s.id === seatId && !s.isEliminated)
  if (!seat) return false
  return (seat.battlefieldCards ?? []).some((p) =>
    cardHasRuleFn(p, 'celestialDawnManaSpending', seats, turnState) === true)
}

// ---------------------------------------------------------------------------
// 9. Explore & Proliferate Replacements (Topography Tracker, Twists & Turns, Tekuthal)
// ---------------------------------------------------------------------------

export function countRuleStaticOnController(seats, turnState, controllerSeatId, ruleName, cardHasRuleFn) {
  if (!Array.isArray(seats) || !Number.isSafeInteger(controllerSeatId) || typeof cardHasRuleFn !== 'function') return 0
  const seat = seats.find((s) => s.id === controllerSeatId && !s.isEliminated)
  if (!seat) return 0
  let count = 0
  for (const permanent of seat.battlefieldCards ?? []) {
    if (cardHasRuleFn(permanent, ruleName, seats, turnState) === true) count += 1
  }
  return count
}

// ---------------------------------------------------------------------------
// 10. Dynamic Aura Enchant / Non-Aura Return Overrides (Bronzehide Lion,
//     Harold and Bob, Old-Growth Troll, Necromancy, Takklemaggot)
// ---------------------------------------------------------------------------

export function getDynamicAuraEnchantFilter(card) {
  if (!card?.dynamicAuraEnchant || typeof card.dynamicAuraEnchant !== 'object') return null
  const exits = Number.isSafeInteger(card.battlefieldExits) ? card.battlefieldExits : 0
  if (card.dynamicAuraEnchant.exits !== undefined && card.dynamicAuraEnchant.exits !== exits) return null
  return card.dynamicAuraEnchant.where ?? null
}

export function isDynamicNonAura(card) {
  if (!card?.dynamicNonAura) return false
  const exits = Number.isSafeInteger(card.battlefieldExits) ? card.battlefieldExits : 0
  return card.dynamicNonAura.exits === undefined || card.dynamicNonAura.exits === exits
}

// Copies, Custom Tokens & Deck-Construction Rules helpers.
// Browser-bundle safe (no node: imports). Uses enumerable Symbol keys on turnState
// so JSON snapshots stay clean and `{ ...turnState }` step transitions preserve them.

const P65C_HISTORY = Symbol('p65cTurnHistory')
const P65C_CRAFTY_CUTPURSE = Symbol('p65cCraftyCutpurse')
const RECORDED_P65C = new WeakSet()

function ensureHistory(turnState) {
  if (!turnState || !Object.isExtensible(turnState)) return null
  if (!turnState[P65C_HISTORY]) {
    turnState[P65C_HISTORY] = {
      noncombatDamagedByTurn: {},
      creaturesExiledByTurn: {},
    }
  }
  return turnState[P65C_HISTORY]
}

function pruneMap(map, currentTurn) {
  const keys = Object.keys(map)
  if (keys.length <= 4) return
  for (const k of keys) {
    const n = Number(k)
    if (Number.isFinite(n) && n < currentTurn - 2) delete map[k]
  }
}

// Record turn history from emitted rules events:
// - Command the Stage: noncombat damage dealt to each seat per turn (queried on next turn)
// - Vren, the Relentless: creatures exiled from battlefield under each seat's control this turn
export function recordP65cTurnHistory(seats, turnState, events) {
  if (!turnState || !Array.isArray(events) || events.length === 0) return
  const hist = ensureHistory(turnState)
  if (!hist) return
  const turn = Number.isSafeInteger(turnState.turnNumber) ? turnState.turnNumber : 1
  for (const event of events) {
    if (!event || typeof event !== 'object' || RECORDED_P65C.has(event)) continue
    RECORDED_P65C.add(event)
    if (event.type === 'damage-dealt' && event.combat !== true
      && Number.isSafeInteger(event.targetSeatId) && Number(event.amount) > 0) {
      hist.noncombatDamagedByTurn[turn] ??= {}
      hist.noncombatDamagedByTurn[turn][event.targetSeatId] = true
      pruneMap(hist.noncombatDamagedByTurn, turn)
    }
    if (event.type === 'creature-exiled' && Number.isSafeInteger(event.seatId)) {
      hist.creaturesExiledByTurn[turn] ??= {}
      hist.creaturesExiledByTurn[turn][event.seatId] = (hist.creaturesExiledByTurn[turn][event.seatId] ?? 0) + 1
      pruneMap(hist.creaturesExiledByTurn, turn)
    } else if (event.type === 'permanent-exiled' && Number.isSafeInteger(event.seatId)
      && typeof event.typeLine === 'string' && /\bCreature\b/i.test(event.typeLine.split(/\s+[—-]\s+/, 1)[0])) {
      hist.creaturesExiledByTurn[turn] ??= {}
      hist.creaturesExiledByTurn[turn][event.seatId] = (hist.creaturesExiledByTurn[turn][event.seatId] ?? 0) + 1
      pruneMap(hist.creaturesExiledByTurn, turn)
    }
  }
}

// Command the Stage: "if an opponent was dealt noncombat damage last turn"
export function wasOpponentDealtNoncombatDamageLastTurn(seats, turnState, controllerSeatId) {
  if (!turnState || !Number.isSafeInteger(controllerSeatId)) return false
  const hist = turnState[P65C_HISTORY]
  if (!hist) return false
  const prevTurn = (Number.isSafeInteger(turnState.turnNumber) ? turnState.turnNumber : 1) - 1
  if (prevTurn < 1) return false
  const damaged = hist.noncombatDamagedByTurn?.[prevTurn]
  if (!damaged) return false
  for (const seat of seats ?? []) {
    if (seat.id !== controllerSeatId && damaged[seat.id] === true) return true
  }
  return false
}

// Vren, the Relentless: "the number of creatures that were exiled under your opponents' control this turn"
export function countCreaturesExiledUnderOpponentsControlThisTurn(seats, turnState, controllerSeatId, pendingEvents = []) {
  if (!turnState || !Number.isSafeInteger(controllerSeatId)) return 0
  if (Array.isArray(pendingEvents) && pendingEvents.length > 0) {
    recordP65cTurnHistory(seats, turnState, pendingEvents)
  }
  const hist = turnState[P65C_HISTORY]
  const turn = Number.isSafeInteger(turnState.turnNumber) ? turnState.turnNumber : 1
  const counts = hist?.creaturesExiledByTurn?.[turn]
  if (!counts) return 0
  let total = 0
  for (const seat of seats ?? []) {
    if (seat.id !== controllerSeatId) total += counts[seat.id] ?? 0
  }
  return total
}

// ============================================================================
// Crafty Cutpurse: "each token that would be created under an opponent's
// control this turn is created under your control instead."
// ============================================================================
export function registerCraftyCutpurseThisTurn(turnState, thiefSeatId, sourceCardId = null) {
  if (!turnState || !Object.isExtensible(turnState) || !Number.isSafeInteger(thiefSeatId)) return
  const turn = Number.isSafeInteger(turnState.turnNumber) ? turnState.turnNumber : 1
  const prev = turnState[P65C_CRAFTY_CUTPURSE]?.turnNumber === turn ? turnState[P65C_CRAFTY_CUTPURSE].entries : []
  turnState[P65C_CRAFTY_CUTPURSE] = {
    turnNumber: turn,
    entries: [...prev, { thiefSeatId, sourceCardId }],
  }
}

export function resolveCraftyCutpurseSeat(seats, turnState, originalSeat) {
  if (!turnState || !originalSeat) return originalSeat
  const turn = Number.isSafeInteger(turnState.turnNumber) ? turnState.turnNumber : 1
  const data = turnState[P65C_CRAFTY_CUTPURSE]
  if (!data || data.turnNumber !== turn || !Array.isArray(data.entries) || data.entries.length === 0) {
    return originalSeat
  }
  let current = originalSeat
  const applied = new Set()
  for (const entry of data.entries) {
    if (applied.has(entry.thiefSeatId)) continue
    if (entry.thiefSeatId !== current.id) {
      const thief = (seats ?? []).find((s) => s.id === entry.thiefSeatId && !s.isEliminated)
      if (thief) {
        applied.add(entry.thiefSeatId)
        current = thief
      }
    }
  }
  return current
}

// ============================================================================
// Peri Brown: "The first historic spell you cast each turn has convoke."
// ============================================================================
export function isHistoricCardTypeLine(typeLine) {
  const front = String(typeLine ?? '').split('//', 1)[0]
  return /\bArtifact\b/i.test(front) || /\bLegendary\b/i.test(front) || /\bSaga\b/i.test(front)
}

export function getHistoricSpellsCastThisTurn(turnState, seatId) {
  return (turnState?.spellsCastThisTurn ?? []).filter(
    (entry) => entry.seatId === seatId && isHistoricCardTypeLine(entry.typeLine),
  ).length
}

export function hasFirstHistoricSpellConvoke(seats, turnState, actorSeatId, card, cardHasRuleFn, hasLostFn) {
  if (!card || !isHistoricCardTypeLine(card.type_line)) return false
  if (getHistoricSpellsCastThisTurn(turnState, actorSeatId) > 0) return false
  const seat = (seats ?? []).find((s) => s.id === actorSeatId && !s.isEliminated)
  if (!seat) return false
  return (seat.battlefieldCards ?? []).some((p) =>
    cardHasRuleFn(p, 'firstHistoricSpellHasConvoke', seats, turnState) === true
    && (!hasLostFn || !hasLostFn(p, seats, turnState)))
}

// ============================================================================
// Drana and Linvala: "Drana and Linvala has all activated abilities of all
// creatures your opponents control. You may spend mana as though it were mana
// of any color to activate those abilities."
// ============================================================================
export function getP65cInheritedActivatedAbilities(card, seats, turnState, deps) {
  if (!card || !Array.isArray(seats)) return []
  const { cardHasRule, hasLostAllAbilities, deriveCharacteristics, getStoredActivated } = deps
  if (cardHasRule(card, 'inheritsOpponentCreatureActivatedAbilities', seats, turnState) !== true) return []
  if (hasLostAllAbilities?.(card, seats, turnState)) return []
  const ownerSeat = seats.find((s) => (s.battlefieldCards ?? []).some((p) => p.id === card.id))
  if (!ownerSeat) return []
  const inherited = []
  for (const seat of seats) {
    if (seat.id === ownerSeat.id || seat.isEliminated) continue
    for (const oppPerm of seat.battlefieldCards ?? []) {
      const chars = deriveCharacteristics(oppPerm, turnState?.continuousEffects ?? [], seats, turnState)
      const frontType = String(chars?.typeLine ?? oppPerm.type_line ?? '').split(/\s+[—-]\s+/, 1)[0]
      if (!/\bCreature\b/i.test(frontType)) continue
      const abilities = [
        ...(getStoredActivated(oppPerm) ?? []),
        ...(Array.isArray(oppPerm.copiedActivatedAbilities) ? oppPerm.copiedActivatedAbilities : []),
      ]
      for (const ability of abilities) {
        if (!ability || typeof ability !== 'object') continue
        // Only battlefield activated abilities (not hand/graveyard-only abilities)
        if (ability.zone && ability.zone !== 'battlefield') continue
        if (ability.activationZone && ability.activationZone !== 'battlefield') continue
        inherited.push({
          ...structuredClone(ability),
          manaAsAnyColor: true,
          inheritedFromCardId: oppPerm.id,
        })
      }
    }
  }
  return inherited
}

// ============================================================================
// Graveyard entry this turn lookup (Reenact the Crime, The Fourteenth Doctor)
// ============================================================================
export function wasCardPutIntoGraveyardThisTurn(turnState, cardId, requiredFrom = null) {
  if (!turnState || typeof cardId !== 'string') return false
  const entries = turnState.turnHistory?.turnNumber === turnState.turnNumber
    ? (turnState.turnHistory.entries ?? [])
    : []
  for (const entry of entries) {
    if (entry.event !== 'putIntoGraveyard' || entry.cardId !== cardId) continue
    if (requiredFrom !== null && entry.from !== requiredFrom) continue
    return true
  }
  return false
}

// ============================================================================
// Opponent to your left (Barroom Brawl)
// ============================================================================
export function getOpponentToYourLeft(seats, controllerSeatId) {
  const alive = (seats ?? []).filter((s) => !s.isEliminated)
  if (alive.length < 2) return null
  const idx = alive.findIndex((s) => s.id === controllerSeatId)
  if (idx < 0) return null
  return alive[(idx + 1) % alive.length]
}

// ============================================================================
// Esix, Fractal Bloom helper: checks if a seat can use Esix on this token event
// ============================================================================
export function findAvailableEsixForSeat(seats, turnState, seat, cardHasRuleFn, hasLostFn) {
  if (!seat || !turnState) return null
  // "during each of your turns"
  if (turnState.activeSeatId !== seat.id) return null
  // "The first time you would create one or more tokens during each of your turns"
  if (turnState.tokensCreatedThisTurnBySeatId?.[seat.id] === turnState.turnNumber) return null
  return (seat.battlefieldCards ?? []).find((p) =>
    cardHasRuleFn(p, 'esixFirstTokenReplacement', seats, turnState) === true
    && (!hasLostFn || !hasLostFn(p, seats, turnState))) ?? null
}

// ============================================================================
// Steamflogger Boss: assemble-contraption replacement
// ============================================================================
export function applyAssembleContraptionReplacements(seats, turnState, event, cardHasRuleFn, hasLostFn, deriveCharacteristics) {
  if (!event || event.type !== 'assemble-contraption') return event
  const seat = (seats ?? []).find((s) => s.id === event.seatId && !s.isEliminated)
  if (!seat) return event
  const sourceCard = (seat.battlefieldCards ?? []).find((p) => p.id === event.sourceCardId)
  if (!sourceCard) return event
  const sourceChars = deriveCharacteristics(sourceCard, turnState?.continuousEffects ?? [], seats, turnState)
  const typeLine = String(sourceChars?.typeLine ?? sourceCard.type_line ?? '')
  const hasChangeling = (sourceChars?.keywords ?? []).some((k) => typeof k === 'string' && /^changeling$/i.test(k))
    || (sourceCard.keywords ?? []).some((k) => typeof k === 'string' && /^changeling$/i.test(k))
  if (!/\bRigger\b/i.test(typeLine) && sourceChars?.allCreatureTypes !== true && !hasChangeling) return event
  let amount = Number.isSafeInteger(event.amount) ? event.amount : 1
  for (const perm of seat.battlefieldCards ?? []) {
    if (cardHasRuleFn(perm, 'assembleContraptionDouble', seats, turnState) === true
      && (!hasLostFn || !hasLostFn(perm, seats, turnState))) {
      amount *= 2
    }
  }
  return amount === event.amount ? event : { ...event, amount }
}
