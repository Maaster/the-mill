// Spell, permanent-spell face, mana-cost, and cost-change validation for card-script definitions.

import { CONDITION, QUANTITY } from '../quantities.mjs'
import { OBJECT_FILTER } from '../filters.mjs'
import { isXManaColor, isHybridKeywordCost } from '../mana-ability-helpers.mjs'
import {
  alternativeCostError,
  castFromZonePermissionError,
  costChangeError,
  costPartError,
  costPartHasX,
  costPartKind,
  optionalCostError,
} from '../costs.mjs'
import { DEFINITION_FIELD_EXTENSIONS } from '../card-script-fields/index.mjs'
import { turnedFaceUpCountersError } from '../divided-and-entry-counters.mjs'

// SN1: `snow`, mana from a snow source ({S}, 107.4h).
export const COST_FIELDS = new Set(['generic', 'white', 'blue', 'black', 'red', 'green', 'colorless', 'snow'])

// Spell ability fields. Keyword costs and flags use the same fields as
// hand-written spell definitions; catalogKeywords names keywords the engine
// reads from the card's catalog data.
const PERMANENT_FACTS = ['cantBeCountered', 'entersTapped', 'entersPrepared', 'doesNotUntapDuringUntapStep', 'mayChooseNotToUntap', 'skipTurnToUntap']
// KE1: the kinds an imported "Affinity for ..." names (server/affinity.mjs):
// card types, or a subtype by its capitalized name.
const IMPORTED_AFFINITY = /^(?:artifacts|creatures|artifactCreatures|enchantments|planeswalkers|outlaws|[A-Z][a-z]+)$/
// KE3: entwineCost (702.42), only on a modal spell (checked below).
const KEYWORD_COST_FIELDS = ['flashbackCost', 'buybackCost', 'madnessCost', 'foretellCost', 'entwineCost']
// SB4: escalateCost (702.120a), only on a spell choosing one or more of its modes (checked below).
KEYWORD_COST_FIELDS.push('escalateCost')
// KW7: spectacleCost (702.137a) and surgeCost (702.117a), alternative costs of an instant or sorcery.
KEYWORD_COST_FIELDS.push('spectacleCost', 'surgeCost')

const SPELL_FIELDS = new Set(['kind', 'manaCost', 'hybridMana', 'phyrexianMana', 'targets', 'effect', 'modeCount', 'cantBeCountered', ...KEYWORD_COST_FIELDS, 'rebound',
  'affinityFor', 'catalogKeywords', 'variableManaCost', 'variableManaCostMultiplier', 'foretellX', 'foretellXMultiplier', 'modes',
  // B4: "Spend only <color> mana on X" (engine/x-mana-color.mjs).
  'variableManaCostColor',
  // Casting costs beyond the mana cost (engine/costs.mjs): parts always paid,
  // and "X or Y" (one list of parts chosen as the spell is cast).
  'additionalCosts', 'additionalCostChoices', 'costReductions', 'costIncreases', 'alternativeCosts', 'optionalCosts',
  // KW2: cast from the graveyard by discarding a land card / a card.
  'retrace', 'jumpStart',
  // NK1: the parts of a flashback cost beside its mana.
  'flashbackCostParts',
  // KW4: conspire, cipher and casualty N.
  'conspire', 'cipher', 'casualty',
  // KW2: "Gift a card" ({ kind, tokenName, tapped }), Multikicker, and Spree (a cost on every mode).
  'gift', 'multikicker', 'spree',
  // KT2: epic, paradigm and demonstrate.
  'epic', 'paradigm', 'demonstrate',
  // SC1: "Cast this spell only if ..." and "you may cast this spell as though
  // it had flash if ...": conditions checked for the caster as it is cast.
  'castCondition', 'flashCondition',
  // A8A: "X can't be 0", "X can't be greater than the number of players in the game".
  'xMin', 'xMax',
  // KC5 / B1: "... as though it had flash if you pay {N} more / by <cost parts>", or flash with cleanup sacrifice.
  'flashCost', 'flashCostParts', 'flashSacrificeAtCleanup',
  // B1: self-cast permissions from graveyard or exile.
  'castFromZones',
  // EK4: a split card's Aftermath half (the second) and Fuse (on the first).
  'aftermath', 'fuse'])

// DV1: Devoid is no color in every zone (derived from the keyword).
// KW1: Delve, Improvise and Undaunted, read from the card's keywords as it's cast.
// KW3: Split second, read from the keywords of the spell on the stack.
const CATALOG_SPELL_KEYWORDS = new Set(['Cycling', 'Convoke', 'Storm', 'Cascade', 'Devoid', 'Delve', 'Improvise', 'Undaunted',
  // KT2: Assist, Gravestorm and Ripple (its N is the catalog's keyword value).
  'Split second', 'Assist', 'Gravestorm', 'Ripple',
  // SN8: Bargain, the cast option rules-casting reads from the card's keywords.
  'Bargain'])
// SB4: Miracle, offered from the catalog's structured Miracle cost as the card is drawn.
CATALOG_SPELL_KEYWORDS.add('Miracle')
// KW6: Suspend, the hand action rules-casting reads from the card's keyword and Oracle keyword line.
CATALOG_SPELL_KEYWORDS.add('Suspend')

const PERMANENT_SPELL_EXTENSION_FIELDS = new Set()
for (const extension of DEFINITION_FIELD_EXTENSIONS) {
  for (const key of Object.keys(extension.spell ?? {})) SPELL_FIELDS.add(key)
  for (const key of Object.keys(extension.permanentSpell ?? {})) PERMANENT_SPELL_EXTENSION_FIELDS.add(key)
  for (const name of extension.catalogSpellKeywords ?? []) CATALOG_SPELL_KEYWORDS.add(name)
}

// The extensions' check of each field they add that the object has: an error or null.
export function extensionError(part, object, path) {
  for (const extension of DEFINITION_FIELD_EXTENSIONS) {
    for (const [key, check] of Object.entries(extension[part] ?? {})) {
      if (object[key] === undefined) continue
      const fieldPath = `${path}.${key}`
      const problem = check(object[key], fieldPath, object)
      if (problem) return problem.startsWith(fieldPath) ? problem : `${fieldPath}: ${problem}`
    }
  }
  return null
}

const PERMANENT_TYPES = new Set(['creature', 'artifact', 'enchantment', 'planeswalker', 'battle'])
const FACE_FIELDS = new Set(['name', 'oracleText', 'typeLine', 'manaCost', 'abilities', 'permanentSpell', 'catalogKeywords'])

export function validManaCost(cost) {
  return Boolean(cost) && typeof cost === 'object' && !Array.isArray(cost)
    && Object.entries(cost).every(([symbol, amount]) => COST_FIELDS.has(symbol) && Number.isSafeInteger(amount)
      && amount >= 0 && amount <= 20)
}

// KC5: generic mana only, {1}-{9}.
const validFlashCost = (cost) => Boolean(cost) && typeof cost === 'object' && !Array.isArray(cost)
  && Object.keys(cost).length === 1 && Number.isSafeInteger(cost.generic) && cost.generic >= 1 && cost.generic <= 9

const COST_CHANGE_FIELDS = ['costReductions', 'costIncreases', 'alternativeCosts', 'optionalCosts']
const CAST_CONDITION_FIELDS = ['castCondition', 'flashCondition']

function castConditionsError(path, owner) {
  for (const key of CAST_CONDITION_FIELDS) {
    if (owner[key] === undefined) continue
    const error = CONDITION.check(owner[key], `${path}.${key}`)
    if (error) return error
  }
  for (const key of ['xMin', 'xMax']) {
    if (owner[key] === undefined) continue
    const error = QUANTITY.check(owner[key], `${path}.${key}`)
    if (error) return error
  }
  return null
}

// "This spell costs {N} less/more to cast ...": 1-4 changes (engine/costs.mjs).
function costChangesError(path, owner) {
  for (const key of COST_CHANGE_FIELDS) {
    if (owner[key] === undefined) continue
    if (!Array.isArray(owner[key]) || owner[key].length < 1 || owner[key].length > 4) return `${path}.${key}: expected 1-4 changes`
    for (const [index, change] of owner[key].entries()) {
      const error = (key === 'alternativeCosts' ? alternativeCostError : key === 'optionalCosts' ? optionalCostError
        : costChangeError)(change, `${path}.${key}[${index}]`)
      if (error) return error
    }
  }
  return null
}

// "Enters with N <kind> counters" (`entryCounters`: [{ counterType, amount }]; EC1).
// KA6: `ifCostPaid: 'kicker'`: only if it was kicked.
// KC3: `ifAttackedThisTurn: true` (raid): only if its controller attacked with a creature this turn.
// KW5: `count` (a quantity) instead of `amount`: the number counted as it enters.
const COUNTER_TYPE = /^(?:[+-][0-2]\/[+-][0-2]|[a-z][a-z -]{0,29})$/
// V6: `ifCostPaid: 'kicker'` beside `count` ("if this was kicked, it enters with a +1/+1 counter for each ...").
function countedEntryCounter(entry) {
  return entry && Object.keys(entry).length === (entry.ifCostPaid === undefined ? 2 : 3) && (entry.ifCostPaid === undefined || entry.ifCostPaid === 'kicker')
    && COUNTER_TYPE.test(entry.counterType ?? '')
    && entry.count !== null && typeof entry.count === 'object' && QUANTITY.check(entry.count, 'count') === null
}

function entryCountersError(spell) {
  // EW1 / B13: `ifCastFrom` 'hand' ("if you cast it from your hand"), 'notHand' ("if you didn't cast it from your hand"), or 'escape' ("escapes with").
  return spell.entryCounters !== undefined && !(Array.isArray(spell.entryCounters) && spell.entryCounters.length > 0
    && spell.entryCounters.length <= 4 && spell.entryCounters.every((entry) => countedEntryCounter(entry) || entry
      && Object.keys(entry).every((key) => ['counterType', 'amount', 'ifCostPaid', 'ifAttackedThisTurn', 'ifCastFrom', 'unlessCastOtherSpellColor', 'orCastCheck'].includes(key))
      // A14: `orCastCheck: true` beside an optional cost's id: "if you revealed a Dragon card or controlled a Dragon as you cast this spell".
      && (entry.orCastCheck === undefined || entry.orCastCheck === true && typeof entry.ifCostPaid === 'string' && /^[A-Za-z][A-Za-z0-9]{0,39}$/.test(entry.ifCostPaid))
      // V9A: "unless you've cast another red spell this turn" (the color letter).
      && (entry.unlessCastOtherSpellColor === undefined || ['W', 'U', 'B', 'R', 'G'].includes(entry.unlessCastOtherSpellColor))
      && (entry.ifCastFrom === undefined || ['hand', 'notHand', 'escape', 'notEscape', 'noManaSpent'].includes(entry.ifCastFrom))
      && (entry.ifCostPaid === undefined || entry.orCastCheck === true || entry.ifCostPaid === 'kicker'
        // T1W: "kicked with its {1}{R} kicker": the optional costs `kickerA` and `kickerB` of a card with two kickers (as cc1-cost-targets.mjs names them).
        || entry.ifCostPaid === 'kickerA' || entry.ifCostPaid === 'kickerB')
      && (entry.ifAttackedThisTurn === undefined || entry.ifAttackedThisTurn === true && entry.ifCostPaid === undefined)
      && COUNTER_TYPE.test(entry.counterType ?? '') && Number.isSafeInteger(entry.amount) && entry.amount >= 1 && entry.amount <= 99))
}

// A card's hybrid mana symbols (HM1), beside its manaCost: { options: [two
// colors] } for {W/U}, { options: [one color], genericAmount: 2 } for {2/W}.
export const HYBRID_COLORS = new Set(['white', 'blue', 'black', 'red', 'green'])
const HYBRID_MANA_OPTIONS = new Set(['white', 'blue', 'black', 'red', 'green', 'colorless'])

function validHybridMana(hybridMana) {
  return Array.isArray(hybridMana) && hybridMana.length >= 1 && hybridMana.length <= 10
    && hybridMana.every((symbol) => symbol && typeof symbol === 'object'
      && Object.keys(symbol).every((key) => key === 'options' || key === 'genericAmount' || (key === 'phyrexian' && symbol.phyrexian === true))
      && Array.isArray(symbol.options) && symbol.options.every((color) => HYBRID_MANA_OPTIONS.has(color))
      && (symbol.genericAmount === undefined
        ? symbol.options.length === 2 && symbol.options[0] !== symbol.options[1]
        : symbol.genericAmount === 2 && symbol.options.length === 1))
}

// KC1: a card's Phyrexian symbols ({G/P}, 107.4f), beside its manaCost,
// which counts each symbol as one mana of its color: { green: 1 }, how many
// of each color's symbols may be paid with 2 life instead.
function validPhyrexianMana(phyrexianMana, manaCost) {
  return Boolean(phyrexianMana) && typeof phyrexianMana === 'object' && !Array.isArray(phyrexianMana)
    && Object.keys(phyrexianMana).length >= 1
    && Object.entries(phyrexianMana).every(([color, count]) => HYBRID_COLORS.has(color)
      && Number.isSafeInteger(count) && count >= 1 && count <= 10 && (manaCost?.[color] ?? 0) >= count)
}

export function spellError(path, ability) {
  if (!ability.manaCost || typeof ability.manaCost !== 'object') return `${path}: expected a spell ability with manaCost`
  if (ability.hybridMana !== undefined && !validHybridMana(ability.hybridMana)) return `${path}.hybridMana: invalid hybrid mana`
  if (ability.phyrexianMana !== undefined && !validPhyrexianMana(ability.phyrexianMana, ability.manaCost)) {
    return `${path}.phyrexianMana: invalid Phyrexian mana`
  }
  for (const [symbol, amount] of Object.entries(ability.manaCost)) {
    if (!COST_FIELDS.has(symbol) || !Number.isSafeInteger(amount) || amount < 0) return `${path}.manaCost.${symbol}: invalid mana cost`
  }
  if (!Number.isSafeInteger(ability.manaCost.generic) || ability.manaCost.generic < 0) return `${path}.manaCost.generic: expected a nonnegative integer`
  for (const key of Object.keys(ability)) {
    if (!SPELL_FIELDS.has(key)) return `${path}.${key}: unknown spell ability field`
  }
  const extensionProblem = extensionError('spell', ability, path)
  if (extensionProblem) return extensionProblem
  for (const key of KEYWORD_COST_FIELDS) {
    if (ability[key] !== undefined && !validManaCost(ability[key])
      && !(key === 'flashbackCost' && isHybridKeywordCost(ability[key]))) return `${path}.${key}: invalid mana cost`
  }
  // B27: or "Choose two" of more modes (Kaya's Guile: "Choose all if you pay the entwine cost.").
  if (ability.entwineCost !== undefined && !(Array.isArray(ability.modes) && ability.modes.length >= 2
    && (ability.modeCount === undefined || Object.keys(ability.modeCount).length === 2 && ability.modeCount.min === ability.modeCount.max
      && ability.modeCount.max < ability.modes.length))) return `${path}.entwineCost: expected a spell choosing one of its modes`
  if (ability.escalateCost !== undefined && !(Array.isArray(ability.modes) && ability.modes.length >= 2
    && ability.modeCount?.min === 1 && ability.modeCount.max === ability.modes.length && Object.keys(ability.modeCount).length === 2)) {
    return `${path}.escalateCost: expected a spell choosing one or more of its modes`
  }
  if (ability.additionalCosts !== undefined) {
    if (!Array.isArray(ability.additionalCosts) || ability.additionalCosts.length < 1 || ability.additionalCosts.length > 4) {
      return `${path}.additionalCosts: expected 1-4 cost parts`
    }
    for (const [index, part] of ability.additionalCosts.entries()) {
      const error = costPartError(part, `${path}.additionalCosts[${index}]`)
      if (error) return error
    }
  }
  if (ability.additionalCostChoices !== undefined) {
    if (!Array.isArray(ability.additionalCostChoices) || ability.additionalCostChoices.length < 2
      || ability.additionalCostChoices.length > 4) return `${path}.additionalCostChoices: expected 2-4 choices`
    for (const [index, choice] of ability.additionalCostChoices.entries()) {
      if (!Array.isArray(choice) || choice.length < 1 || choice.length > 3) return `${path}.additionalCostChoices[${index}]: expected 1-3 parts`
      for (const [partIndex, part] of choice.entries()) {
        const error = costPartError(part, `${path}.additionalCostChoices[${index}][${partIndex}]`)
        if (error) return error
      }
    }
  }
  const castConditions = castConditionsError(path, ability)
  if (castConditions) return castConditions
  const costChange = costChangesError(path, ability)
  if (costChange) return costChange
  if (ability.rebound !== undefined && ability.rebound !== true) return `${path}.rebound: expected true`
  if (ability.flashCost !== undefined && !validFlashCost(ability.flashCost)) return `${path}.flashCost: expected {1}-{9}`
  if (ability.flashCostParts !== undefined) {
    if (!Array.isArray(ability.flashCostParts) || ability.flashCostParts.length < 1 || ability.flashCostParts.length > 4) {
      return `${path}.flashCostParts: expected 1-4 cost parts`
    }
    for (const [index, part] of ability.flashCostParts.entries()) {
      const error = costPartError(part, `${path}.flashCostParts[${index}]`)
      if (error) return error
    }
  }
  if (ability.flashSacrificeAtCleanup !== undefined && ability.flashSacrificeAtCleanup !== true) return `${path}.flashSacrificeAtCleanup: expected true`
  if (ability.castFromZones !== undefined) {
    if (!Array.isArray(ability.castFromZones) || ability.castFromZones.length < 1 || ability.castFromZones.length > 2) {
      return `${path}.castFromZones: expected 1-2 permissions`
    }
    for (const [index, permission] of ability.castFromZones.entries()) {
      const error = castFromZonePermissionError(permission, `${path}.castFromZones[${index}]`)
      if (error) return error
    }
  }
  for (const flag of ['retrace', 'jumpStart', 'conspire', 'cipher', 'aftermath', 'fuse', 'epic', 'paradigm', 'demonstrate']) {
    if (ability[flag] !== undefined && ability[flag] !== true) return `${path}.${flag}: expected true`
  }
  if (ability.flashbackCostParts !== undefined) {
    if (!ability.flashbackCost || !Array.isArray(ability.flashbackCostParts) || ability.flashbackCostParts.length < 1 || ability.flashbackCostParts.length > 4) {
      return `${path}.flashbackCostParts: expected 1-4 cost parts beside a flashback cost`
    }
    for (const part of ability.flashbackCostParts) {
      const error = part?.mana !== undefined ? 'mana belongs to flashbackCost' : costPartError(part, `${path}.flashbackCostParts`)
      if (error) return error
    }
  }
  if (ability.casualty !== undefined && ability.casualty !== 'X' && !(Number.isSafeInteger(ability.casualty) && ability.casualty >= 1
    && ability.casualty <= 9)) return `${path}.casualty: expected 1-9 or "X"`
  if (ability.cantBeCountered !== undefined && ability.cantBeCountered !== true) return `${path}.cantBeCountered: expected true`
  if (ability.variableManaCost !== undefined && ability.variableManaCost !== true) return `${path}.variableManaCost: expected true`
  if (ability.variableManaCostColor !== undefined && !(ability.variableManaCost === true && isXManaColor(ability.variableManaCostColor))) {
    return `${path}.variableManaCostColor: expected a color with variableManaCost`
  }
  if (ability.variableManaCostMultiplier !== undefined && !(ability.variableManaCost === true
    // XC1: 0 when only an additional cost has the X ("discard X cards").
    && Number.isSafeInteger(ability.variableManaCostMultiplier) && (ability.variableManaCostMultiplier >= 2
    || ability.variableManaCostMultiplier === 0 && (ability.additionalCosts ?? []).some(costPartHasX))
    && ability.variableManaCostMultiplier <= 3)) return `${path}.variableManaCostMultiplier: expected 2 or 3`
  if (ability.foretellX !== undefined && !(ability.foretellX === true && ability.foretellCost !== undefined)) return `${path}.foretellX: expected true with foretellCost`
  if (ability.foretellXMultiplier !== undefined && !(ability.foretellX === true && Number.isSafeInteger(ability.foretellXMultiplier) && ability.foretellXMultiplier >= 1 && ability.foretellXMultiplier <= 3)) return `${path}.foretellXMultiplier: expected 1-3`
  if (ability.affinityFor !== undefined && !IMPORTED_AFFINITY.test(ability.affinityFor)) return `${path}.affinityFor: expected an affinity kind`
  if (ability.catalogKeywords !== undefined && !(Array.isArray(ability.catalogKeywords)
    && ability.catalogKeywords.length <= 8
    && ability.catalogKeywords.every((keyword) => CATALOG_SPELL_KEYWORDS.has(keyword)
      // TY1: typecycling on a spell ("Basic landcycling", "Islandcycling",
      // "Wizardcycling"), which the converter accepts only when the engine
      // supports that keyword (isSupportedKeywordOnlyAbility).
      || /^(?:Basic land|[A-Z][a-z]+)cycling$/.test(keyword)))) {
    return `${path}.catalogKeywords: expected catalog spell keywords`
  }
  return null
}

export function faceError(path, face) {
  for (const key of Object.keys(face)) {
    if (!FACE_FIELDS.has(key)) return `${path}.${key}: unknown face field`
  }
  if (face.permanentSpell !== undefined) {
    const spell = face.permanentSpell
    if (!spell || typeof spell !== 'object' || Array.isArray(spell)) {
      return `${path}.permanentSpell: invalid permanent spell`
    }
    const permExtError = extensionError('permanentSpell', spell, `${path}.permanentSpell`)
    if (permExtError) return permExtError
    if (!PERMANENT_TYPES.has(spell.permanentType) || !validManaCost(spell.manaCost)
      || Object.keys(spell).some((key) => !['permanentType', 'manaCost', 'hybridMana', 'phyrexianMana', 'enchant', 'entryCounters', 'affinityFor',
        'variableManaCost', 'variableManaCostMultiplier', 'entryCounterFromX', 'additionalCosts', 'offspring',
        // CW3: "Squad {cost}" (the engine's Squad cast option).
        'squad',
        // CW6 / D1: "Morph {cost}" (including {X} morph costs and cost parts).
        'morph', 'morphCostParts', 'morphX', 'morphXMultiplier',
        // FD1: "As this creature is turned face up, put N counters on it."
        'turnedFaceUpCounters',
        // KT4: "Warp {cost}" (the engine's Warp cast option).
        'warp',
        // KT6: "Blitz {cost}" (the engine's Blitz cast option).
        'blitz',
        // BE1: "Bestow {cost}" (the engine's Bestow cast option).
        'bestow',
        // KW2: "Multikicker {cost}" (the engine's Multikicker cast option; the cost is the catalog's).
        'multikicker',
        // KT8 / D1: "Disguise {cost}" (with optional quantity cost reduction and {X}).
        'disguise', 'disguiseCostReduction', 'disguiseX', 'disguiseXMultiplier',
        // DF7: "Mutate {cost}" with hybrid symbols (the catalog holds only plain costs).
        'mutate',
        // KC5 / B1: "... as though it had flash if you pay {N} more / by <cost parts>", or flash with cleanup sacrifice.
        'flashCost', 'flashCostParts', 'flashSacrificeAtCleanup',
        // B1: self-cast permissions from graveyard or exile.
        'castFromZones',
        // KE1: "Madness {cost}" (the engine's Madness cast option).
        'madness',
        // SB1: "Dash {cost}" and "Evoke {cost}" (the engine's Dash and Evoke cast options).
        'dash', 'evoke',
        // KW6: "Foretell {cost}" on a permanent card (the engine's Foretell action and cast).
        'foretell',
        // KW7: "Emerge {cost}" (a creature), "Spectacle {cost}", "Surge {cost}" (the engine's cast options).
        'emerge', 'spectacle', 'surge',
        ...PERMANENT_FACTS, ...COST_CHANGE_FIELDS, ...CAST_CONDITION_FIELDS].includes(key) && !PERMANENT_SPELL_EXTENSION_FIELDS.has(key))
      // PA1: "As an additional cost to cast this spell, ..." (cost parts, as on spells).
      || (spell.additionalCosts !== undefined && (!Array.isArray(spell.additionalCosts) || spell.additionalCosts.length < 1
        || spell.additionalCosts.length > 4
        || spell.additionalCosts.some((part, index) => costPartError(part, `${path}.permanentSpell.additionalCosts[${index}]`))))
      || (spell.hybridMana !== undefined && !validHybridMana(spell.hybridMana))
      || (spell.phyrexianMana !== undefined && !validPhyrexianMana(spell.phyrexianMana, spell.manaCost))
      // TC8: "Offspring {cost}" on a creature spell (a mana cost).
      || (spell.offspring !== undefined && !(spell.permanentType === 'creature' && validManaCost(spell.offspring)))
      || (spell.squad !== undefined && !(['creature', 'enchantment', 'artifact'].includes(spell.permanentType) && validManaCost(spell.squad)))
      || (spell.morph !== undefined && !validManaCost(spell.morph))
      || (spell.morphX !== undefined && !(spell.morph !== undefined && spell.morphX === true))
      || (spell.morphXMultiplier !== undefined && !(spell.morphX === true && [1, 2].includes(spell.morphXMultiplier)))
      || turnedFaceUpCountersError(spell.turnedFaceUpCounters) !== null
      // FD1 / D1: "Morph—<cost parts>" (one or two parts; the mana part of the cost stays `morph`).
      || (spell.morphCostParts !== undefined && !(spell.morph !== undefined && Array.isArray(spell.morphCostParts) && spell.morphCostParts.length >= 1
        && spell.morphCostParts.length <= 2 && spell.morphCostParts.every((part) => costPartKind(part) !== 'mana' && costPartError(part) === null)))
      || (spell.warp !== undefined && !(validManaCost(spell.warp) || isHybridKeywordCost(spell.warp)))
      || (spell.foretell !== undefined && !validManaCost(spell.foretell))
      || (spell.emerge !== undefined && !(spell.permanentType === 'creature' && validManaCost(spell.emerge)))
      || ['spectacle', 'surge'].some((key) => spell[key] !== undefined && !validManaCost(spell[key]))
      || (spell.multikicker !== undefined && spell.multikicker !== true)
      || (spell.bestow !== undefined && !(spell.permanentType === 'creature' && validManaCost(spell.bestow)))
      || (spell.blitz !== undefined && !(spell.permanentType === 'creature' && validManaCost(spell.blitz)))
      || (spell.disguise !== undefined && !(validManaCost(spell.disguise) || isHybridKeywordCost(spell.disguise)))
      || (spell.disguiseCostReduction !== undefined && !(spell.disguise !== undefined && QUANTITY.check(spell.disguiseCostReduction, `${path}.permanentSpell.disguiseCostReduction`) === null))
      || (spell.disguiseX !== undefined && !(spell.disguise !== undefined && spell.disguiseX === true))
      || (spell.disguiseXMultiplier !== undefined && !(spell.disguiseX === true && Number.isSafeInteger(spell.disguiseXMultiplier) && spell.disguiseXMultiplier >= 1 && spell.disguiseXMultiplier <= 3))
      || (spell.mutate !== undefined && !(spell.permanentType === 'creature' && (validManaCost(spell.mutate) || isHybridKeywordCost(spell.mutate))))
      || (spell.flashCost !== undefined && !validFlashCost(spell.flashCost))
      || (spell.flashCostParts !== undefined && (!Array.isArray(spell.flashCostParts) || spell.flashCostParts.length < 1 || spell.flashCostParts.length > 4
        || spell.flashCostParts.some((part, index) => costPartError(part, `${path}.permanentSpell.flashCostParts[${index}]`) !== null)))
      || (spell.flashSacrificeAtCleanup !== undefined && spell.flashSacrificeAtCleanup !== true)
      || (spell.castFromZones !== undefined && (!Array.isArray(spell.castFromZones) || spell.castFromZones.length < 1 || spell.castFromZones.length > 2
        || spell.castFromZones.some((permission, index) => castFromZonePermissionError(permission, `${path}.permanentSpell.castFromZones[${index}]`) !== null)))
      // "Affinity for artifacts" (AF1), and other kinds (KE1).
      || (spell.affinityFor !== undefined && !IMPORTED_AFFINITY.test(spell.affinityFor))
      // KE1: "Madness {cost}" on a permanent card (a mana cost).
      || (spell.madness !== undefined && !validManaCost(spell.madness))
      // SB1: Dash and Evoke on a creature spell (a mana cost).
      || ['dash', 'evoke'].some((key) => spell[key] !== undefined
        && !(spell.permanentType === 'creature' && (validManaCost(spell[key]) || isHybridKeywordCost(spell[key]))))
      // "Enters with X +1/+1 counters" with {X} in the cost (EX1).
      || ((spell.variableManaCost !== undefined || spell.entryCounterFromX !== undefined)
        // BC1: or an entry copy that reads X.
        && !(spell.variableManaCost === true && spell.entryCounterFromX === undefined && spell.entersAsCopy?.exceptions?.entryCounters)
        // L8A: an {X} permanent whose enter trigger reads X (it enters with no counters of X).
        && !(spell.variableManaCost === true && spell.entryCounterFromX === undefined)
        && !(spell.variableManaCost === true && spell.entryCounterFromX && Object.keys(spell.entryCounterFromX).length === 1
          && COUNTER_TYPE.test(spell.entryCounterFromX.counterType ?? '')))
      || (spell.variableManaCostMultiplier !== undefined && !(spell.variableManaCost === true
        && Number.isSafeInteger(spell.variableManaCostMultiplier) && spell.variableManaCostMultiplier >= 2
        && spell.variableManaCostMultiplier <= 3))
      || entryCountersError(spell)
      || costChangesError(`${path}.permanentSpell`, spell)
      || castConditionsError(`${path}.permanentSpell`, spell)
      || PERMANENT_FACTS.some((fact) => spell[fact] !== undefined && spell[fact] !== true)
      || (spell.enchant !== undefined && !((['creature', 'creatureYouControl', 'land', 'artifact', 'artifactOrCreature',
        // AP1: "Enchant player" / "Enchant opponent" (an Aura attached to a player).
        'player', 'opponent'].includes(spell.enchant)
        // AU1: any other "Enchant <permanent>": the filter of what it may enchant, 'you' being its controller.
        || spell.enchant && typeof spell.enchant === 'object' && Object.keys(spell.enchant).length === 1 && OBJECT_FILTER.check(spell.enchant.where, 'enchant') === null) && spell.permanentType === 'enchantment'))) {
      return `${path}.permanentSpell: invalid permanent spell`
    }
  }
  if (face.catalogKeywords !== undefined && !(Array.isArray(face.catalogKeywords) && face.catalogKeywords.length <= 20
    // KT5: or an apostrophe ("Doctor's companion").
    && face.catalogKeywords.every((keyword) => typeof keyword === 'string' && /^[A-Za-z][A-Za-z' -]{0,39}$/.test(keyword)))) {
    return `${path}.catalogKeywords: expected keyword names`
  }
  return null
}
