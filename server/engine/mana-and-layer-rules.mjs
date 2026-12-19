// B29 (round 46): mana replacements of lands tapped for mana (106.12, 614.1a).
//
// A static's `manaAndLayerRule` (the rule definition's `manaAndLayerRules`):
//   { landMana: { color, lands: 'any' | 'yours', subtypeColors?, oneMana? } }
//     "If a land is tapped for mana, it produces {B} instead of any other type" (color 'black'),
//     "... produces colorless mana instead of any other type" (color 'colorless'),
//     "If tapped for mana, Plains produce {R}, Swamps produce {G}, ..." (`subtypeColors`, by basic land type; other lands unchanged),
//     "... instead of any other type and amount" (`oneMana`: one mana of that type, whatever the land would have produced).
//     `lands: 'yours'`: only lands the permanent's controller controls.
// Until end of turn (the op `landManaUntilEndOfTurn`, an enumerable Symbol key of turnState that step changes keep):
//   { color, oneMana? } or { chosenColor: true } ("one mana of a color of your choice instead of any other type and amount"),
//   for lands the player controls.
// RV46 (616.1): with more than one applicable replacement the land's controller chooses their order, so the land is offered one mana
// option for each outcome some order allows; each replacement applies once. A card's `landManaReplacements` (Naked Singularity) are
// such subtype replacements too.
import { cardHasRule, getCardRuleDefinition } from '../card-rules.mjs'
import { deriveCardCharacteristics, hasLostAllAbilities } from '../rules-characteristics.mjs'
import { matchesObject } from './filters.mjs'

export const LAND_MANA_COLORS = ['white', 'blue', 'black', 'red', 'green', 'colorless']
const PICKABLE = ['white', 'blue', 'black', 'red', 'green']
const UNTIL_END_OF_TURN = Symbol.for('b29.landManaUntilEndOfTurn')

export function addLandManaUntilEndOfTurn(turnState, seatId, replacement) {
  const list = (turnState[UNTIL_END_OF_TURN] ?? []).filter((entry) => entry.turnNumber === turnState.turnNumber)
  turnState[UNTIL_END_OF_TURN] = [...list, { ...replacement, seatId, turnNumber: turnState.turnNumber }]
}

function controllerOf(seats, cardId) {
  return seats.find((seat) => (seat.battlefieldCards ?? []).some((card) => card.id === cardId))
}

// The replacements that apply to this land tapped for mana, each kind once. Each entry lists the ways it can be applied (one for each
// matching basic land type of a subtype replacement): { color, oneMana?, from? } or { chosenColor: true }.
function landManaReplacements(land, seats, turnState) {
  const controller = controllerOf(seats, land.id)
  let subtypes
  const subtypeWays = (colors) => {
    subtypes ??= deriveCardCharacteristics(land, turnState?.continuousEffects ?? [], seats, turnState).typeLine
      .split(/\s+[—-]\s+/, 2)[1]?.split(/\s+/) ?? []
    return [...new Set(subtypes.map((type) => colors[type]).filter((color) => LAND_MANA_COLORS.includes(color)))].map((color) => ({ color }))
  }
  const found = []
  for (const seat of seats) {
    for (const permanent of seat.battlefieldCards ?? []) {
      const definition = getCardRuleDefinition(permanent)
      const printed = definition?.landManaReplacements
      const rules = Array.isArray(definition?.manaAndLayerRules) ? definition.manaAndLayerRules : []
      if (hasLostAllAbilities(permanent, seats, turnState)) continue
      // P6.3F (Pulse of Llanowar): "If a basic land you control is tapped for mana, it produces mana of a color of your choice instead of any other type."
      if (cardHasRule(permanent, 'basicLandsProduceAnyColor', seats, turnState) === true && seat.id === controller?.id) {
        const tl = String(deriveCardCharacteristics(land, turnState?.continuousEffects ?? [], seats, turnState).typeLine ?? land.type_line ?? '').split(/\s+[—-]\s+/, 1)[0]
        if (/\bBasic\b/i.test(tl) && /\bLand\b/i.test(tl)) {
          found.push(PICKABLE.map((color) => ({ color, keepAmount: true })))
        }
      }
      if (!printed && rules.length === 0) continue
      if (printed && typeof printed === 'object') found.push(subtypeWays(printed))
      for (const rule of rules) {
        const replacement = rule?.landMana
        if (!replacement || replacement.lands === 'yours' && seat.id !== controller?.id) continue
        found.push(replacement.subtypeColors ? subtypeWays(replacement.subtypeColors)
          : [{ color: replacement.color, ...(replacement.oneMana === true ? { oneMana: true } : {}) }])
      }
    }
  }
  for (const entry of turnState?.[UNTIL_END_OF_TURN] ?? []) {
    if (entry.turnNumber !== turnState.turnNumber) continue
    if (entry.allPlayers !== true && entry.seatId !== controller?.id) continue
    if (entry.nonbasicOnly === true) {
      const tl = String(deriveCardCharacteristics(land, turnState?.continuousEffects ?? [], seats, turnState).typeLine ?? land.type_line ?? '').split(/\s+[—-]\s+/, 1)[0]
      if (/\bBasic\b/i.test(tl)) continue
    }
    found.push([entry.chosenColor ? { chosenColor: true } : {
      color: entry.color,
      ...(entry.oneMana ? { oneMana: true } : {}),
      ...(entry.coloredOnly ? { coloredOnly: true } : {}),
    }])
  }
  // "If target Plains is tapped for mana, it produces colorless mana instead of white mana" (lasts indefinitely, on that object
  // only: a land that left the battlefield and came back is a new object, 400.7).
  const marked = land.b29LandManaReplacement
  if (marked && (marked.exits ?? 0) === (land.battlefieldExits ?? 0)) found.push([{ color: marked.color, from: marked.from }])
  return [...new Map(found.filter((ways) => ways.length > 0).map((ways) => [JSON.stringify(ways), ways])).values()]
}

// What a land can produce with its replacements applied in some order: outcomes { to, one }. `to` maps each mana type to the type it
// becomes; `one`: one mana, whatever the amount was.
const UNCHANGED = { to: Object.fromEntries(LAND_MANA_COLORS.map((color) => [color, color])), one: false }
function applyWay(outcome, way) {
  const colors = way.chosenColor ? PICKABLE : [way.color]
  return colors.map((color) => ({
    to: Object.fromEntries(LAND_MANA_COLORS.map((type) => {
      if (way.coloredOnly === true && outcome.to[type] === 'colorless') return [type, 'colorless']
      return [type, way.from === undefined || outcome.to[type] === way.from ? color : outcome.to[type]]
    })),
    one: outcome.one || way.oneMana === true || (way.chosenColor === true && way.keepAmount !== true),
  }))
}
const distinct = (outcomes) => [...new Map(outcomes.map((outcome) => [JSON.stringify(outcome), outcome])).values()]
function landManaOutcomes(replacements) {
  const all = 2 ** replacements.length
  // For each set of replacements (a bit mask), what applying them in any order gives.
  const bySet = [[UNCHANGED]]
  for (let set = 1; set < all; set += 1) {
    bySet.push(distinct(replacements.flatMap((ways, index) => ((set >> index) & 1) === 0 ? []
      : bySet[set - 2 ** index].flatMap((outcome) => ways.flatMap((way) => applyWay(outcome, way))))))
  }
  return bySet[all - 1]
}

const onlyColor = (outcome) => LAND_MANA_COLORS.every((type) => outcome.to[type] === outcome.to.white) ? outcome.to.white : null

// One mana option of a land with one outcome.
function optionWithOutcome(option, outcome, several) {
  const color = onlyColor(outcome)
  if (outcome.one) {
    const { scaling: _scaling, amount: _amount, amountX: _x, perLandSubtype: _per, manaChoice: _choice, ...one } = option
    return { ...one, colors: [color ?? outcome.to[option.colors[0]]] }
  }
  // Several outcomes: a choice of color that no longer matters isn't asked, so the options differ in what they make.
  if (several && color !== null && option.manaChoice === 'color' && !option.scaling && !option.amountX) {
    const { manaChoice: _choice, amount, ...fixed } = option
    return { ...fixed, colors: Array(amount ?? 1).fill(color) }
  }
  // Otherwise a choice of color still asks (the mana it makes is replaced as the land is tapped); a fixed bundle keeps its amount.
  return option.manaChoice !== undefined ? option : { ...option, colors: option.colors.map((type) => outcome.to[type]) }
}

// The outcome each option of `replaceLandManaAbilityOptions` stands for (read as the land is tapped with that option).
const OUTCOMES = new WeakMap()

// The mana options of a land, as the replacements make them.
export function replaceLandManaAbilityOptions(land, options, seats, turnState) {
  const replacements = landManaReplacements(land, seats, turnState)
  if (replacements.length === 0) return options
  if (replacements.length === 1 && replacements[0][0].chosenColor) {
    if (replacements[0][0].keepAmount === true) {
      return options.map((option) => ({ ...option, colors: [...PICKABLE], manaChoice: 'color' }))
    }
    return options.map(({ scaling: _scaling, amount: _amount, amountX: _x, perLandSubtype: _per, ...option }) => ({ ...option, colors: [...PICKABLE], manaChoice: 'color' }))
  }
  const outcomes = landManaOutcomes(replacements)
  const several = outcomes.length > 1
  const replaced = options.flatMap((option) => outcomes.map((outcome) => {
    const made = { ...optionWithOutcome(option, outcome, several) }
    OUTCOMES.set(made, outcome)
    return made
  }))
  if (!several) return replaced
  // Options that make the same mana in the same way are offered once (a choice of color differs by its outcome).
  return [...new Map(replaced.map((option) => [JSON.stringify([option, option.manaChoice === undefined ? null : OUTCOMES.get(option)]), option])).values()]
}

// The mana a land tapped for mana with one of those options produces (a list of mana types).
export function replaceTappedLandMana(land, seats, turnState, produced, requestedColor, option) {
  if (!Array.isArray(produced)) return produced
  const outcome = OUTCOMES.get(option)
  if (!outcome) {
    const first = landManaReplacements(land, seats, turnState)[0]?.[0]
    if (first?.chosenColor && PICKABLE.includes(requestedColor)) {
      return first.keepAmount === true ? produced.map(() => requestedColor) : [requestedColor]
    }
    return produced
  }
  // (A fixed option's colors are replaced already; replacing them again changes nothing.)
  const made = produced.map((type) => outcome.to[type] ?? type)
  return outcome.one ? [made[0] ?? onlyColor(outcome)].filter(Boolean) : made
}

// "Players don't lose unspent mana as steps and phases end" (Upwelling): a permanent's `manaAndLayerRule: { keepUnspentMana: 'allPlayers' }`
// (read where mana pools empty, combat-rules clearManaPools).
export function playersKeepUnspentMana(seats, turnState) {
  return seats.some((seat) => (seat.battlefieldCards ?? []).some((permanent) => (getCardRuleDefinition(permanent)?.manaAndLayerRules ?? [])
    .some((rule) => rule?.keepUnspentMana === 'allPlayers') && !hasLostAllAbilities(permanent, seats, turnState)))
}

// "You can spend mana of any type to cast creature spells" (Vizier of the Menagerie): a permanent's
// `manaAndLayerRule: { spendAnyTypeFor: <spell filter> }`, for its controller's spells matching the filter (read as rules-casting pays the spell).
export function spendsManaOfAnyType(seats, turnState, seatId, card) {
  const seat = seats.find((entry) => entry.id === seatId)
  return Boolean(seat) && (seat.battlefieldCards ?? []).some((permanent) => !hasLostAllAbilities(permanent, seats, turnState)
    && (getCardRuleDefinition(permanent)?.manaAndLayerRules ?? []).some((rule) => rule?.spendAnyTypeFor
      && matchesObject({ seats, turnState, bindings: {}, subject: null, stackObject: { controllerSeatId: seatId, sourceCardId: permanent.id } },
        card, seat, rule.spendAnyTypeFor)))
}

// "As long as you have 0 or less life, all damage is dealt to you as though its source had infect" (Phyrexian Unlife): a permanent's
// `manaAndLayerRule: { infectDamageAtZeroLife: true }` for its controller (read where damage is dealt to a player, rules-state).
export function damageToSeatAsThoughInfect(seats, turnState, seat) {
  if (!seat || !Number.isSafeInteger(seat.lifeTotal) || seat.lifeTotal > 0) return false
  return (seat.battlefieldCards ?? []).some((permanent) => (getCardRuleDefinition(permanent)?.manaAndLayerRules ?? [])
    .some((rule) => rule?.infectDamageAtZeroLife === true) && !hasLostAllAbilities(permanent, seats, turnState))
}

// The op landManaReplacementMark's change on one land (the ability's target).
export function markLandManaReplacement(card, from, color) {
  card.b29LandManaReplacement = { from, color, exits: card.battlefieldExits ?? 0 }
}

// "The first spell you cast each turn that mana from a Treasure was spent to cast has cascade" (Rain of Riches): a permanent's
// `manaAndLayerRule: { cascadeFirstTreasureSpell: true }`; the number of instances the spell just cast (`cardId`, the newest entry of the
// turn's cast history) gets: one per such permanent its caster controls, when it is that player's first spell this turn paid with
// Treasure mana (read where rules-casting counts cascade).
export function firstTreasureSpellCascadeCount(seats, turnState, seatId, cardId) {
  const seat = seats.find((entry) => entry.id === seatId)
  const instances = (seat?.battlefieldCards ?? []).filter((permanent) => !hasLostAllAbilities(permanent, seats, turnState)
    && (getCardRuleDefinition(permanent)?.manaAndLayerRules ?? []).some((rule) => rule?.cascadeFirstTreasureSpell === true)).length
  if (instances === 0) return 0
  const paidWithTreasure = (turnState.spellsCastThisTurn ?? []).filter((entry) => entry.seatId === seatId && (entry.manaSpent?.treasure ?? 0) > 0)
  const latest = (turnState.spellsCastThisTurn ?? []).findLast((entry) => entry.seatId === seatId)
  return paidWithTreasure.length === 1 && latest === paidWithTreasure[0] && latest.cardId === cardId ? instances : 0
}
