// Generalized protection, hexproof-from, and targeting-restriction predicates (B12).
// Kept in a dedicated module so server/rules-characteristics.mjs and
// server/rules-targeting.mjs stay localized.

import { getCounterAmount } from '../rules-state/rules-counters.mjs'
import { getCardStickers } from './stickers.mjs'

const COLOR_MAP = {
  white: 'w',
  blue: 'u',
  black: 'b',
  red: 'r',
  green: 'g',
}

const COLOR_LETTER_TO_NAME = {
  w: 'white',
  u: 'blue',
  b: 'black',
  r: 'red',
  g: 'green',
}

const CARD_TYPE_QUALITY_PATTERNS = {
  artifacts: /\bArtifact\b/i,
  artifact: /\bArtifact\b/i,
  enchantments: /\bEnchantment\b/i,
  enchantment: /\bEnchantment\b/i,
  planeswalkers: /\bPlaneswalker\b/i,
  planeswalker: /\bPlaneswalker\b/i,
  instants: /\bInstant\b/i,
  instant: /\bInstant\b/i,
  lands: /\bLand\b/i,
  land: /\bLand\b/i,
  sorceries: /\bSorcery\b/i,
  sorcery: /\bSorcery\b/i,
  battles: /\bBattle\b/i,
  battle: /\bBattle\b/i,
  kindred: /\b(?:Kindred|Tribal)\b/i,
  tribal: /\b(?:Kindred|Tribal)\b/i,
}

function normalizedSourceColors(sourceCard, sourceCharacteristics) {
  const raw = sourceCharacteristics?.colors ?? sourceCard?.colors ?? []
  const letters = new Set()
  for (const color of raw) {
    if (typeof color !== 'string') continue
    const lower = color.toLocaleLowerCase('en')
    const mapped = COLOR_MAP[lower] ?? lower
    if (/^[wubrg]$/.test(mapped)) letters.add(mapped)
  }
  return letters
}

function sourceManaValue(sourceCard) {
  if (Number.isSafeInteger(sourceCard?.cmc)) return sourceCard.cmc
  if (Number.isSafeInteger(sourceCard?.mana_value)) return sourceCard.mana_value
  return null
}

function resolveSourceControllerSeatId(sourceCard, context = {}) {
  if (Number.isSafeInteger(context.sourceSeatId)) return context.sourceSeatId
  if (Array.isArray(context.seats) && sourceCard?.id) {
    for (const seat of context.seats) {
      if ((seat.battlefieldCards ?? []).some((card) => card.id === sourceCard.id)) return seat.id
    }
    const stackObj = (context.turnState?.stack ?? []).find((item) => item.sourceCardId === sourceCard.id)
    if (Number.isSafeInteger(stackObj?.controllerSeatId)) return stackObj.controllerSeatId
    if (Number.isSafeInteger(sourceCard.ownerSeatId)) return sourceCard.ownerSeatId
  }
  return null
}

// Match a single protection entry (string quality or structured protection object)
// against `sourceCard` / `sourceCharacteristics` in `context`.
export function matchesStructuredProtection(entry, sourceCard, sourceCharacteristics, context = {}, helpers = {}) {
  if (!entry || !sourceCard) return false
  const sourceTypeLine = sourceCharacteristics?.typeLine ?? sourceCard.type_line ?? ''
  const isCreatureFn = helpers.isCreature ?? ((card, chars) => /\bCreature\b/i.test(chars?.typeLine ?? card?.type_line ?? ''))
  const hasSubtypeFn = helpers.hasCreatureSubtype ?? ((card, subtype, chars) =>
    new RegExp(`\\b${subtype}\\b`, 'i').test((chars?.typeLine ?? card?.type_line ?? '').split(/\s+[—-]\s+/, 2)[1] ?? ''))

  if (typeof entry === 'string') {
    const quality = entry.toLocaleLowerCase('en').trim()
    if (quality === 'everything') return true
    if (quality === 'creatures' || quality === 'creature') {
      return isCreatureFn(sourceCard, sourceCharacteristics ?? { typeLine: sourceTypeLine })
    }
    if (quality === 'non-human creatures' || quality === 'non-human creature') {
      return isCreatureFn(sourceCard, sourceCharacteristics ?? { typeLine: sourceTypeLine })
        && !hasSubtypeFn(sourceCard, 'Human', sourceCharacteristics)
    }
    if (Object.hasOwn(CARD_TYPE_QUALITY_PATTERNS, quality)) {
      return CARD_TYPE_QUALITY_PATTERNS[quality].test(sourceTypeLine)
    }
    if (quality === 'snow') return /\bSnow\b/i.test(sourceTypeLine)
    const colors = normalizedSourceColors(sourceCard, sourceCharacteristics)
    if (quality === 'multicolored') return colors.size >= 2
    if (quality === 'colorless') return colors.size === 0
    if (quality === 'monocolored') return colors.size === 1
    if (quality === 'multicolored') return colors.size >= 2
    if (quality === 'spells that are one or more colors') return context.sourceKind === 'spell' && colors.size >= 1
    if (quality === 'spells and from permanents that were cast this turn') {
      return context.sourceKind === 'spell'
        || (sourceCard.enteredTurnNumber === context.turnState?.turnNumber && sourceCard.wasCast === true)
    }
    if (quality === 'spells') return context.sourceKind === 'spell'
    if (quality === 'permanents that were cast this turn') {
      return sourceCard.enteredTurnNumber === context.turnState?.turnNumber && sourceCard.wasCast === true
    }
    if (quality === 'arcane') return /\bArcane\b/.test(sourceTypeLine)
    if (quality === 'ring-bearers' || quality === 'ring-bearer') {
      return Boolean(sourceCard.isRingBearer === true
        || (context.seats ?? []).some((s) => s?.ringBearerCardId === sourceCard.id))
    }
    if (quality === 'dice' || quality === 'die rolls') {
      return context.sourceKind === 'die' || /\broll\b.*\b(?:die|dice)\b/i.test(String(sourceCard.oracle_text ?? ''))
    }
    if (Object.hasOwn(COLOR_MAP, quality)) return colors.has(COLOR_MAP[quality])
    if (Object.hasOwn(COLOR_LETTER_TO_NAME, quality)) return colors.has(quality)
    // Singular or plural creature subtype (e.g. "salamanders" -> "Salamander", "werewolves" -> "Werewolf").
    const singular = quality.endsWith('ves') ? `${quality.slice(0, -3)}f`
      : quality.endsWith('s') ? quality.slice(0, -1) : quality
    if (/^[a-z][a-z'-]{1,30}$/.test(singular)) {
      const titled = singular[0].toUpperCase() + singular.slice(1)
      if (hasSubtypeFn(sourceCard, titled, sourceCharacteristics)) return true
    }
    return false
  }

  if (typeof entry !== 'object') return false
  if (entry.kind === 'player') {
    const srcSeat = resolveSourceControllerSeatId(sourceCard, context)
    return Number.isSafeInteger(entry.seatId) && srcSeat === entry.seatId
  }
  if (entry.kind === 'cardName') {
    const srcName = String(sourceCharacteristics?.name ?? sourceCard?.name ?? '').trim().toLocaleLowerCase('en')
    return typeof entry.name === 'string' && entry.name.length > 0 && srcName === entry.name.trim().toLocaleLowerCase('en')
  }
  if (entry.kind === 'opponents') {
    const srcSeat = resolveSourceControllerSeatId(sourceCard, context)
    return Number.isSafeInteger(entry.ofSeatId) && Number.isSafeInteger(srcSeat) && srcSeat !== entry.ofSeatId
  }
  if (entry.kind === 'opponentsCreatures') {
    const srcSeat = resolveSourceControllerSeatId(sourceCard, context)
    return Number.isSafeInteger(entry.ofSeatId) && Number.isSafeInteger(srcSeat) && srcSeat !== entry.ofSeatId
      && isCreatureFn(sourceCard, sourceCharacteristics ?? { typeLine: sourceTypeLine })
  }
  if (entry.kind === 'hasCounter') {
    return typeof entry.counterType === 'string' && getCounterAmount(sourceCard, entry.counterType) > 0
  }
  if (entry.kind === 'colors') {
    const colors = normalizedSourceColors(sourceCard, sourceCharacteristics)
    return (entry.colors ?? []).some((color) => {
      const lower = String(color).toLocaleLowerCase('en')
      return colors.has(COLOR_MAP[lower] ?? lower)
    })
  }
  if (entry.kind === 'cardTypes') {
    return (entry.cardTypes ?? []).some((cardType) => {
      const lower = String(cardType).toLocaleLowerCase('en')
      if (lower === 'creature' || lower === 'creatures') {
        return isCreatureFn(sourceCard, sourceCharacteristics ?? { typeLine: sourceTypeLine })
      }
      return CARD_TYPE_QUALITY_PATTERNS[lower]?.test(sourceTypeLine) ?? false
    })
  }
  if (entry.kind === 'creatureSubtype') {
    return typeof entry.subtype === 'string' && entry.subtype.length > 0
      && hasSubtypeFn(sourceCard, entry.subtype, sourceCharacteristics)
  }
  if (entry.kind === 'creatureOfSubtype') {
    return typeof entry.subtype === 'string' && entry.subtype.length > 0
      && isCreatureFn(sourceCard, sourceCharacteristics ?? { typeLine: sourceTypeLine })
      && hasSubtypeFn(sourceCard, entry.subtype, sourceCharacteristics)
  }
  if (entry.kind === 'manaValues') {
    const mv = sourceManaValue(sourceCard)
    return mv !== null && Array.isArray(entry.values) && entry.values.includes(mv)
  }
  if (entry.kind === 'manaValueNot') {
    const mv = sourceManaValue(sourceCard)
    return mv !== null && Number.isSafeInteger(entry.value) && mv !== entry.value
  }
  if (entry.kind === 'spellsAndCastThisTurn') {
    if (context.sourceKind === 'spell') return true
    if (Number.isSafeInteger(context.turnState?.turnNumber)
      && sourceCard.castTurnNumber === context.turnState.turnNumber) return true
    return false
  }
  if (entry.kind === 'nameStartingLetters') {
    const name = String(sourceCharacteristics?.name ?? sourceCard.name ?? '').trim()
    const first = name[0]?.toLocaleLowerCase('en')
    return Boolean(first) && Array.isArray(entry.letters) && entry.letters.includes(first)
  }
  if (entry.kind === 'filter' && entry.filter && helpers.matchesObject && Array.isArray(context.seats)) {
    const srcSeatId = resolveSourceControllerSeatId(sourceCard, context)
    const srcSeat = context.seats.find((seat) => seat.id === srcSeatId)
    if (!srcSeat) return false
    return helpers.matchesObject({
      seats: context.seats,
      turnState: context.turnState ?? {},
      bindings: {},
      subject: null,
      stackObject: { controllerSeatId: entry.controllerSeatId, sourceCardId: entry.sourceCardId },
    }, sourceCard, srcSeat, entry.filter)
  }
  return false
}

const isAbilitySourceKind = (kind) => kind === 'ability' || kind === 'activatedAbility' || kind === 'triggeredAbility'

// Generalized hexproof-from quality check (supports colors, card types,
// 'each color', 'monocolored', and 'activated and triggered abilities').
export function matchesHexproofFromQuality(quality, sourceCard, sourceCharacteristics, context = {}) {
  if (typeof quality !== 'string' || !sourceCard) return false
  const normalized = quality.toLocaleLowerCase('en').trim()
  if (normalized === 'activated and triggered abilities') {
    return isAbilitySourceKind(context.sourceKind)
  }
  const sourceColors = normalizedSourceColors(sourceCard, sourceCharacteristics)
  if (normalized === 'each color') return sourceColors.size > 0
  if (normalized === 'monocolored') return sourceColors.size === 1
  if (normalized === 'multicolored') return sourceColors.size >= 2
  if (Object.hasOwn(COLOR_MAP, normalized)) return sourceColors.has(COLOR_MAP[normalized])
  if (Object.hasOwn(COLOR_LETTER_TO_NAME, normalized)) return sourceColors.has(normalized)
  const sourceTypeLine = sourceCharacteristics?.typeLine ?? sourceCard.type_line ?? ''
  if (normalized === 'creatures' || normalized === 'creature') return /\bCreature\b/i.test(sourceTypeLine)
  if (Object.hasOwn(CARD_TYPE_QUALITY_PATTERNS, normalized)) {
    return CARD_TYPE_QUALITY_PATTERNS[normalized].test(sourceTypeLine)
  }
  return false
}

// Check whether a targeting restriction (`cantBeTargetedBy`) blocks the source.
// Supports `only: 'spells' | 'abilities'` in addition to `opponentsOnly` and `sourceFilter`.
export function matchesTargetingRestriction(restriction, seats, turnState, controllerSeatId, sourceCard, sourceKind, helpers) {
  if (!restriction) return false
  if (restriction.opponentsOnly && controllerSeatId === restriction.controllerSeatId) return false
  if (restriction.only === 'spells' && sourceKind !== 'spell') return false
  if (restriction.only === 'abilities' && !isAbilitySourceKind(sourceKind)) return false
  if (!restriction.sourceFilter) return true
  if (!sourceCard) return false
  const sourceSeat = helpers.findBattlefieldCard(seats, sourceCard.id)?.seat
    ?? seats.find((seat) => seat.id === controllerSeatId)
  return Boolean(sourceSeat) && helpers.matchesObject({
    seats,
    turnState,
    bindings: {},
    subject: null,
    stackObject: { controllerSeatId: restriction.controllerSeatId, sourceCardId: restriction.sourceCardId },
  }, sourceCard, sourceSeat, restriction.sourceFilter)
}

// Infer whether a targeting source is a spell or an ability when the caller
// didn't supply `sourceKind` explicitly.
export function inferTargetingSourceKind(seats, turnState, sourceCard, explicitKind) {
  if (explicitKind === 'spell' || explicitKind === 'ability'
    || explicitKind === 'activatedAbility' || explicitKind === 'triggeredAbility') {
    return explicitKind
  }
  if (!sourceCard) return undefined
  const stackObj = (turnState?.stack ?? []).findLast((item) => item.sourceCardId === sourceCard.id)
  if (stackObj) {
    return stackObj.kind === 'spell'
      ? 'spell'
      : (stackObj.kind === 'activatedAbility' || stackObj.kind === 'triggeredAbility' ? stackObj.kind : 'ability')
  }
  if (Array.isArray(seats) && seats.some((seat) => (seat.battlefieldCards ?? []).some((card) => card.id === sourceCard.id))) {
    return 'activatedAbility'
  }
  return 'spell'
}

// Compute the set of colors (as lowercase color names or letters) among permanents
// controlled by `seatId` (for Empty-Shrine Kannushi, Pledge of Loyalty).
// Uses a re-entrancy guard to prevent circular deriveCardCharacteristics recursion.
const activeColorSeatLookups = new Set()

export function colorsAmongControlledPermanents(seats, turnState, seatId, deriveCharacteristics) {
  const seat = (seats ?? []).find((item) => item.id === seatId)
  if (!seat) return []
  const reentrant = activeColorSeatLookups.has(seatId)
  if (!reentrant) activeColorSeatLookups.add(seatId)
  try {
    const colors = new Set()
    for (const permanent of seat.battlefieldCards ?? []) {
      const chars = !reentrant && deriveCharacteristics
        ? deriveCharacteristics(permanent, turnState?.continuousEffects ?? [], seats, turnState)
        : permanent
      for (const color of chars?.colors ?? permanent.colors ?? []) {
        const lower = String(color).toLocaleLowerCase('en')
        const letter = COLOR_MAP[lower] ?? lower
        if (/^[wubrg]$/.test(letter)) colors.add(letter)
      }
    }
    return [...colors]
  } finally {
    if (!reentrant) activeColorSeatLookups.delete(seatId)
  }
}

// Compute distinct mana values among artifacts controlled by `seatId` (for Rebbec).
// Reads printed type lines to avoid circular deriveCardCharacteristics recursion
// when Rebbec's static applies to every artifact you control.
export function manaValuesAmongControlledArtifacts(seats, _turnState, seatId) {
  const seat = (seats ?? []).find((item) => item.id === seatId)
  if (!seat) return []
  const values = new Set()
  for (const permanent of seat.battlefieldCards ?? []) {
    const typeLine = permanent.type_line ?? ''
    if (!/\bArtifact\b/i.test(typeLine)) continue
    const mv = sourceManaValue(permanent)
    if (mv !== null) values.add(mv)
  }
  return [...values]
}

// Resolve a protection spec (from a static ability, modify op, or player static)
// into a concrete protection entry for `matchesStructuredProtection`.
export function resolveProtectionSpec(spec, { seats = [], turnState = {}, controllerSeatId, sourceCardId, targetSeatId, deriveCharacteristics } = {}) {
  if (typeof spec === 'string') return spec
  if (!spec || typeof spec !== 'object') return null
  const sourceCard = sourceCardId
    ? seats.flatMap((seat) => seat.battlefieldCards ?? []).find((card) => card.id === sourceCardId)
    : null
  if (spec.kind === 'chosenPlayer') {
    const seatId = sourceCard?.chosenOpponentSeatId ?? sourceCard?.chosenPlayerSeatId
    return Number.isSafeInteger(seatId) ? { kind: 'player', seatId } : null
  }
  if (spec.kind === 'manaValueOtherThanChosenNumber') {
    const n = sourceCard?.chosenNumber
    return Number.isSafeInteger(n) ? { kind: 'manaValueNot', value: n } : null
  }
  if (spec.kind === 'opponents') {
    const ofSeatId = Number.isSafeInteger(spec.ofSeatId) ? spec.ofSeatId : (Number.isSafeInteger(controllerSeatId) ? controllerSeatId : targetSeatId)
    return Number.isSafeInteger(ofSeatId) ? { kind: 'opponents', ofSeatId } : null
  }
  if (spec.kind === 'opponentsCreatures') {
    const ofSeatId = Number.isSafeInteger(spec.ofSeatId) ? spec.ofSeatId : (Number.isSafeInteger(controllerSeatId) ? controllerSeatId : targetSeatId)
    return Number.isSafeInteger(ofSeatId) ? { kind: 'opponentsCreatures', ofSeatId } : null
  }
  if (spec.kind === 'colorsOfYourPermanents') {
    const seatId = Number.isSafeInteger(controllerSeatId) ? controllerSeatId : targetSeatId
    const colors = colorsAmongControlledPermanents(seats, turnState, seatId, deriveCharacteristics)
    return colors.length > 0 ? { kind: 'colors', colors } : null
  }
  if (spec.kind === 'manaValuesOfYourArtifacts') {
    const seatId = Number.isSafeInteger(controllerSeatId) ? controllerSeatId : targetSeatId
    const values = manaValuesAmongControlledArtifacts(seats, turnState, seatId, deriveCharacteristics)
    return values.length > 0 ? { kind: 'manaValues', values } : null
  }
  if (spec.kind === 'chosenCreatureType') {
    const subtype = sourceCard?.chosenCreatureType
    return typeof subtype === 'string' && subtype.length > 0
      ? { kind: spec.creaturesOnly ? 'creatureOfSubtype' : 'creatureSubtype', subtype } : null
  }
  if (spec.kind === 'chosenCardType') {
    const cardType = sourceCard?.chosenOption ?? sourceCard?.chosenCardType
    return typeof cardType === 'string' && cardType.length > 0
      ? { kind: 'cardTypes', cardTypes: [cardType] } : null
  }
  if (spec.kind === 'exiledCardTypes') {
    if (!sourceCardId) return null
    const exiled = seats.flatMap((seat) => seat.exileCards ?? [])
      .filter((card) => card.exiledWithCardId === sourceCardId)
    const types = new Set()
    for (const card of exiled) {
      const [front = ''] = String(card.type_line ?? '').split(/\s+[—-]\s+/, 1)
      for (const type of ['Artifact', 'Battle', 'Creature', 'Enchantment', 'Instant', 'Kindred', 'Land', 'Planeswalker', 'Sorcery']) {
        if (new RegExp(`\\b${type}\\b`, 'i').test(front)) types.add(type.toLocaleLowerCase('en'))
      }
    }
    return types.size > 0 ? { kind: 'cardTypes', cardTypes: [...types] } : null
  }
  if (spec.kind === 'nameStartsWithSameLetterAsNameSticker') {
    if (!sourceCard) return null
    const letters = [...new Set(
      getCardStickers(sourceCard, 'name')
        .map((s) => String(s?.text ?? '').trim()[0]?.toLocaleLowerCase('en'))
        .filter((ch) => typeof ch === 'string' && /^[a-z]$/.test(ch)),
    )]
    return letters.length > 0 ? { kind: 'nameStartingLetters', letters } : null
  }
  if (spec.kind === 'filter') {
    return { kind: 'filter', filter: spec.filter, controllerSeatId, sourceCardId }
  }
  return spec
}
