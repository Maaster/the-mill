// Activated, mana, equip, power-up, boast, forecast, and ninjutsu ability validation for card-script definitions.

import { QUANTITY } from '../quantities.mjs'
import { OBJECT_FILTER } from '../filters.mjs'
import { activationRestrictionError } from '../activation-restrictions.mjs'
import { anyOfRestrictionParts } from '../../rules-mana/mana-restrictions.mjs'
import { SPEND_KINDS, isXManaColor, isHybridKeywordCost } from '../mana-ability-helpers.mjs'
import { spellProgramSpendEffectError } from '../mana-spend-programs.mjs'
import { costChangeError, costPartError, costPartHasX } from '../costs.mjs'
import { HYBRID_COLORS, validManaCost } from './spell-and-cost-validator.mjs'
import { effectError, targetsError } from './trigger-and-target-validator.mjs'

// `costParts`: the shared cost parts beyond `cost` (server/engine/costs.mjs),
// such as "Sacrifice a Goblin" or "Exile two cards from your graveyard"; the
// mana stays in `cost.manaCost`.
const ACTIVATED_FIELDS = new Set(['kind', 'cost', 'costParts', 'additionalPermanentCost', 'allowSourceAdditionalCost',
  'activationZone', 'exileSource', 'discardSource', 'sorcerySpeed', 'oncePerTurn', 'restriction', 'targets', 'effect', 'mana',
  // KA6: an exhaust ability (702.177a).
  'exhaust',
  // DX6: "Any player may activate this ability" (602.2); A4F: "Only your opponents may activate this ability".
  'anyPlayer', 'opponentsOnly', 'onlyEnchantedCreatureController', 'witheringWispsSnowSwampLimit', 'requireSuspended',
  // P6.3D: modal activated abilities, opponent-chosen activation targets.
  'modes', 'opponentChoosesTarget', 'opponentChoiceFilter', 'opponentChoiceFromFirstTargetController',
  // P6.4E: hand reveal activation (Tetzimoc) & X fixed to linked exiled card MV (Elite Arcanist).
  'revealSource', 'activationXFromLinkedExiledMv',
  // P6.5B: Gogo ("This ability can't be copied").
  'cantBeCopied',
  'maxPerTurn', 'onlyOncePerObject'])

const MANA_COLORS = new Set(['white', 'blue', 'black', 'red', 'green', 'colorless'])

// SN3: "Spend this mana only to ..." on an imported mana ability (server/mana-restrictions.mjs).
const IMPORTED_MANA_RESTRICTIONS = new Set(['creature-spell', 'creature', 'instant-or-sorcery', 'artifact', 'artifact-spell',
  'activated-abilities-only', 'legendary', 'multicolored', 'kicked', 'planeswalker',
  // MX1
  'powerstone', 'noncreature-spell', 'artifact-ability', 'graveyard-cast', 'not-owned-spell', 'creature-4-or-x',
  // S4D: "Spend this mana only on costs that contain {X}" (the restriction the engine already reads).
  'x-cost',
  // D1: face-down spells, turning face up, enchantment spells, and unlocking Room doors.
  'turn-face-up', 'turn-creature-face-up', 'turn-manifested-face-up', 'morph-cost',
  'face-down-spell', 'face-down-creature-spell', 'enchantment-spell', 'unlock-door',
  // B4: engine/mana-spend-kinds.mjs.
  ...SPEND_KINDS,
  // P6.5F: Leyline Immersion ('spells') and Titans' Nest ('colored-without-x').
  'spells', 'colored-without-x',
  // P6.5A: Rivaz of the Claw ("Spend this mana only to cast Dragon creature spells").
  'dragon-creature'])

// PM4: a spell with a subtype ("Lesson spells"), a creature spell of a creature
// type ("an Elf creature spell"), or a spell or ability of a source with a
// creature type ("Elemental spells or abilities of Elementals").
const IMPORTED_TYPED_MANA_RESTRICTION = /^(?:subtype-spell|creature-spell-type|chosen-type):[a-z][a-z'-]{0,29}$/

// PN3: `powerUp` (a permanent's Power-up ability): cost { manaCost }, effect.
export function powerUpError(path, ability) {
  // EK6: a Boast may declare one target (also in its effect program).
  // B27: a Power-up may declare one target ("It deals 1 damage to any target", "up to one target ...") and hybrid symbols ({6}{G/W}).
  const fields = ability.kind === 'forecast' ? ['kind', 'cost', 'costParts', 'targets', 'effect']
    : ['boast', 'powerUp'].includes(ability.kind) ? ['kind', 'cost', 'targets', 'effect'] : ['kind', 'cost', 'effect']
  if (Object.keys(ability).some((key) => !fields.includes(key))
    || !ability.cost || Object.keys(ability.cost).some((key) => key !== 'manaCost' && !(ability.kind === 'powerUp' && key === 'manaX' && ability.cost.manaX === true))
    || !(validManaCost(ability.cost.manaCost)
      || (ability.kind === 'forecast' && Array.isArray(ability.costParts) && ability.costParts.length > 0 && ability.cost.manaCost?.generic === 0)
      || ability.kind === 'powerUp' && isHybridKeywordCost(ability.cost.manaCost))) {
    return `${path}: invalid power-up ability`
  }
  if (ability.targets !== undefined && (!Array.isArray(ability.targets) || ability.targets.length !== 1)) return `${path}.targets: one target`
  return ability.targets === undefined ? null : targetsError(path, ability.targets)
}

// KT1: `ninjutsu` (a creature card's Ninjutsu ability): cost { manaCost }.
export function ninjutsuError(path, ability) {
  return Object.keys(ability).some((key) => !['kind', 'cost'].includes(key)) || !ability.cost
    || Object.keys(ability.cost).some((key) => key !== 'manaCost') || !validManaCost(ability.cost.manaCost)
    ? `${path}: invalid ninjutsu ability` : null
}

export function equipError(path, ability) {
  if (Object.keys(ability).some((key) => !['kind', 'cost'].includes(key))
    || !ability.cost || Object.keys(ability.cost).some((key) => key !== 'manaCost' && key !== 'life')
    || !validManaCost(ability.cost.manaCost)
    || (ability.cost.life !== undefined && (!Number.isSafeInteger(ability.cost.life) || ability.cost.life < 1 || ability.cost.life > 99))) {
    return `${path}: invalid equip ability`
  }
  return null
}

// LB4: a mana amount given by a count the mana description reads
// (engine/ops/mana.mjs): devotion to the one color produced, or the source's
// +1/+1 counters.
// MA1: or any engine quantity ({ quantity }), one color for all of it.
function validCountedManaAmount(amount, colors) {
  if (!amount || typeof amount !== 'object' || Array.isArray(amount)) return false
  if (amount.quantity !== undefined) {
    return Object.keys(amount).length === 1 && amount.quantity !== null && typeof amount.quantity === 'object'
      && QUANTITY.check(amount.quantity, 'mana.amount.quantity') === null
  }
  if (amount.kind === 'devotion') return Object.keys(amount).length === 1 && colors.length === 1 && colors[0] !== 'colorless'
  return amount.kind === 'sourceCounterCount' && amount.counterType === '+1/+1' && Object.keys(amount).length === 2
}

export function activatedError(path, ability) {
  for (const key of Object.keys(ability)) {
    if (!ACTIVATED_FIELDS.has(key)) return `${path}.${key}: unknown activated ability field`
  }
  if (ability.oncePerTurn !== undefined && typeof ability.oncePerTurn !== 'boolean') {
    return `${path}.oncePerTurn: expected a boolean`
  }
  if (ability.onlyOncePerObject !== undefined && typeof ability.onlyOncePerObject !== 'boolean') {
    return `${path}.onlyOncePerObject: expected a boolean`
  }
  if (ability.maxPerTurn !== undefined && (!Number.isSafeInteger(ability.maxPerTurn) || ability.maxPerTurn < 2 || ability.maxPerTurn > 10)) {
    return `${path}.maxPerTurn: expected an integer 2-10`
  }
  if (ability.exhaust !== undefined && ability.exhaust !== true) return `${path}.exhaust: expected true`
  const cost = ability.cost
  if (!cost || typeof cost !== 'object' || Array.isArray(cost)
    || Object.keys(cost).some((key) => !['manaCost', 'tap', 'life', 'sacrificeSelf', 'discardCostCount', 'loyalty', 'loyaltyX',
      'manaX', 'xMultiplier', 'xColor', 'minimumX', 'hybridMana', 'phyrexianMana', 'removeCounter', 'removeAllCounters', 'addCounter', 'untapSource', 'returnSourceToHand', 'putSourceOnLibraryBottom', 'unattachEquipment', 'returnEquipmentToHand', 'energy', 'energyX', 'exert', 'reductionPerArtifact', 'reductionCount', 'reductions', 'reductionIfAllTargetsYouControl', 'exileTopLibraryCost', 'genericPerPlusOneCounter', 'genericPerSleightCounter', 'manaCostFromEnchantedCreature'].includes(key))
    // B11: general cost reductions on an activated ability (generic or colored, conditional).
    || cost.reductions !== undefined && (!cost.manaCost || !Array.isArray(cost.reductions) || cost.reductions.length < 1 || cost.reductions.length > 4
      || cost.reductions.some((change, index) => costChangeError(change, `${path}.cost.reductions[${index}]`) !== null))
    // O10H: "This ability costs {1} less to activate for each <counted thing>": an engine quantity.
    || cost.reductionCount !== undefined && (!cost.manaCost || QUANTITY.check(cost.reductionCount, 'reductionCount') !== null)
    // S7Q: "This ability costs {1} less to activate for each other artifact you control" (rules-stack reads it from the cost).
    || cost.reductionPerArtifact !== undefined && (!Number.isSafeInteger(cost.reductionPerArtifact) || cost.reductionPerArtifact < 1 || cost.reductionPerArtifact > 9 || !cost.manaCost)
    // SN4: "Put a -1/-1 counter on this creature".
    || cost.addCounter !== undefined && (!cost.addCounter || typeof cost.addCounter !== 'object'
      // O6L: or a -0/-1 counter (Wall of Roots).
      // O12: or a counter of a named kind (a verse counter, Yisan; the payment already adds any kind).
      || Object.keys(cost.addCounter).length !== 2 || typeof cost.addCounter.counterType !== 'string'
      || !/^(?:[+-]\d\/[+-]\d|[a-z][a-z ]{0,30})$/.test(cost.addCounter.counterType) || cost.addCounter.amount !== 1)
    || cost.untapSource !== undefined && cost.untapSource !== true
    // CW3: "Exert this creature", beside {T} or another cost (701.43a).
    || cost.exert !== undefined && (cost.exert !== true || cost.untapSource === true)
    || cost.returnSourceToHand !== undefined && cost.returnSourceToHand !== true
    || cost.putSourceOnLibraryBottom !== undefined && cost.putSourceOnLibraryBottom !== true
    || cost.unattachEquipment !== undefined && cost.unattachEquipment !== true
    || cost.returnEquipmentToHand !== undefined && cost.returnEquipmentToHand !== true
    // "Remove N (or X) <kind> counters from this" (C2).
    || cost.removeCounter !== undefined && (!cost.removeCounter || typeof cost.removeCounter !== 'object'
      || Object.keys(cost.removeCounter).some((key) => !['counterType', 'amount'].includes(key))
      || typeof cost.removeCounter.counterType !== 'string' || !/^(?:[+-][0-2]\/[+-][0-2]|[a-z][a-z ]{0,30})$/.test(cost.removeCounter.counterType)
      || !(cost.removeCounter.amount === 'x' || Number.isSafeInteger(cost.removeCounter.amount)
        && cost.removeCounter.amount >= 1 && cost.removeCounter.amount <= 99)
      // KC4: counters of any kinds on the source ("Remove a counter from this creature").
      || cost.removeCounter.counterType === 'any' && !(Number.isSafeInteger(cost.removeCounter.amount)
        && cost.removeCounter.amount <= 2 && ability.mana === undefined))
    // B13: "Remove all <kind> counters from this" (Sage of Hours, Vish Kal, Molten Hydra).
    || cost.removeAllCounters !== undefined && (!cost.removeAllCounters || typeof cost.removeAllCounters !== 'object'
      || Object.keys(cost.removeAllCounters).some((key) => !['counterType', 'allowZero'].includes(key))
      || typeof cost.removeAllCounters.counterType !== 'string' || !/^(?:[+-][0-2]\/[+-][0-2]|[a-z][a-z ]{0,30})$/.test(cost.removeAllCounters.counterType)
      || cost.removeAllCounters.allowZero !== undefined && cost.removeAllCounters.allowZero !== true
      || ability.mana !== undefined)
    // B13: minimum X for X-cost abilities (e.g. "Remove one or more +1/+1 counters").
    || cost.minimumX !== undefined && (!Number.isSafeInteger(cost.minimumX) || cost.minimumX < 1 || cost.minimumX > 20)
    // B13: "Pay X {E}" (Sphinx of the Revelation, Chthonian Nightmare).
    || cost.energyX !== undefined && (cost.energyX !== true || ability.mana !== undefined)
    // {X} and two-color hybrid symbols (C1), beside a mana cost.
    || cost.manaX !== undefined && (cost.manaX !== true || !cost.manaCost)
    // B4: "Spend only red mana on X".
    || cost.xColor !== undefined && (cost.manaX !== true || !isXManaColor(cost.xColor))
    // XC1: an X only its cost parts have ("sacrifice X lands"), or F1: "{X}{X}" activated costs (xMultiplier 2).
    || cost.xMultiplier !== undefined && (cost.manaX !== true
      || !((cost.xMultiplier === 0 && (ability.costParts ?? []).some(costPartHasX)) || cost.xMultiplier === 2))
    || cost.hybridMana !== undefined && (!Array.isArray(cost.hybridMana) || cost.hybridMana.length < 1 || cost.hybridMana.length > 6
      || !cost.manaCost || !cost.hybridMana.every((pair) => Array.isArray(pair) && pair.length === 2 && pair[0] !== pair[1]
        && pair.every((color) => ['white', 'blue', 'black', 'red', 'green', 'generic2'].includes(color))))
    // KC1: Phyrexian symbols ({W/P}: one mana of the color or 2 life), beside
    // a mana cost; never with two-color hybrid symbols or on a mana ability.
    || cost.phyrexianMana !== undefined && (!Array.isArray(cost.phyrexianMana) || cost.phyrexianMana.length < 1
      || cost.phyrexianMana.length > 4 || !cost.manaCost || cost.hybridMana !== undefined || ability.mana !== undefined
      || !cost.phyrexianMana.every((color) => HYBRID_COLORS.has(color)))
    || cost.tap !== undefined && cost.tap !== true
    || cost.life !== undefined && (!Number.isSafeInteger(cost.life) || cost.life < 1 || cost.life > 999)
    // EN2: "Pay {E}{E}", N energy counters.
    || cost.energy !== undefined && (!Number.isSafeInteger(cost.energy) || cost.energy < 1 || cost.energy > 999
      || ability.mana !== undefined)
    || cost.sacrificeSelf !== undefined && cost.sacrificeSelf !== true
    || cost.discardCostCount !== undefined && cost.discardCostCount !== 1
    || cost.manaCost !== undefined && !validManaCost(cost.manaCost)
    || cost.genericPerSleightCounter !== undefined && cost.genericPerSleightCounter !== true
    || cost.manaCostFromEnchantedCreature !== undefined && cost.manaCostFromEnchantedCreature !== true
    || !cost.tap && cost.life === undefined && cost.energy === undefined && cost.energyX !== true && !cost.sacrificeSelf
      && cost.discardCostCount === undefined && !cost.manaCost
      && cost.loyalty === undefined && cost.removeCounter === undefined && cost.removeAllCounters === undefined && cost.addCounter === undefined && cost.untapSource === undefined
      && cost.returnSourceToHand === undefined && cost.putSourceOnLibraryBottom === undefined && cost.exileTopLibraryCost !== true && cost.genericPerSleightCounter !== true && cost.manaCostFromEnchantedCreature !== true && ability.additionalPermanentCost === undefined
      && ability.exileSource !== true && ability.discardSource !== true && ability.costParts === undefined) {
    return `${path}.cost: invalid activation cost`
  }
  if (ability.costParts !== undefined) {
    if (!Array.isArray(ability.costParts) || ability.costParts.length < 1 || ability.costParts.length > 4
      || cost.loyalty !== undefined) {
      // B4: a mana ability may have cost parts too ("Tap two untapped Foods you control", "Exile a card from your graveyard").
      return `${path}.costParts: expected 1-4 cost parts on a non-loyalty ability`
    }
    for (const [index, part] of ability.costParts.entries()) {
      if (part?.mana !== undefined) return `${path}.costParts[${index}]: mana belongs in cost.manaCost`
      const error = costPartError(part, `${path}.costParts[${index}]`)
      if (error) return error
    }
  }
  if (ability.activationZone !== undefined
    && !(ability.activationZone === 'graveyard'
      || ability.activationZone === 'exile'
      || ability.activationZone === 'graveyardOrExile'
      || ability.activationZone === 'command'
      || (ability.activationZone === 'battlefield' && ability.exileSource === true)
      || (ability.activationZone === 'hand' && ability.discardSource === true)
      // B19: "Exile this card from your hand: ..." (a cost part the card itself pays from the hand, as Elvish Spirit Guide).
      || (ability.activationZone === 'hand' && ability.revealSource === true)
      || (ability.activationZone === 'hand' && ability.discardSource === undefined && Array.isArray(ability.costParts)
        && ability.costParts.some((part) => part?.exileFromHand?.filter?.isSource === true)))
    || ability.exileSource !== undefined && ability.exileSource !== true
    || ability.discardSource !== undefined && ability.discardSource !== true
    || ability.exileSource === true
      && ![undefined, 'graveyard', 'battlefield'].includes(ability.activationZone)
      || ability.exileSource === true && ability.discardSource === true
    || ability.discardSource === true && (ability.activationZone !== 'hand' || ability.exileSource === true)) {
    return `${path}: invalid source-zone activation`
  }
  if (ability.additionalPermanentCost !== undefined) {
    const additionalCost = ability.additionalPermanentCost
    if (!additionalCost || typeof additionalCost !== 'object' || Array.isArray(additionalCost)
      || Object.keys(additionalCost).some((key) => !['action', 'filter', 'count',
        ...(additionalCost.action === 'removeCounters' ? ['counterType', 'amount'] : []),
        ...(additionalCost.filter === 'subtype' ? ['subtype'] : [])].includes(key))
      || !(additionalCost.action === 'sacrifice' && ['creature', 'artifact', 'land'].includes(additionalCost.filter)
        // O6L: "Sacrifice a Food" (a permanent subtype the runtime cost already reads).
        || additionalCost.action === 'sacrifice' && additionalCost.filter === 'subtype'
          && typeof additionalCost.subtype === 'string' && /^[A-Z][A-Za-z'-]{0,39}$/.test(additionalCost.subtype)
        || additionalCost.action === 'tap' && additionalCost.filter === 'creature'
        // KC4: "Remove a +1/+1 (-1/-1) counter from a creature you control".
        || additionalCost.action === 'removeCounters' && additionalCost.filter === 'creature'
          && ['+1/+1', '-1/-1'].includes(additionalCost.counterType) && additionalCost.amount === 1
          && ability.mana === undefined)
      || additionalCost.count !== 1 || cost.loyalty !== undefined) {
      return `${path}.additionalPermanentCost: invalid additional permanent cost`
    }
  }
  if (ability.allowSourceAdditionalCost !== undefined
    && (ability.allowSourceAdditionalCost !== false || ability.additionalPermanentCost === undefined)) {
    return `${path}.allowSourceAdditionalCost: expected false with an additional permanent cost`
  }
  // A loyalty cost stands alone (optionally with `loyaltyX: true` for -X when loyalty is 0), and the ability is a sorcery-speed one.
  if (cost.loyaltyX !== undefined && (cost.loyaltyX !== true || cost.loyalty !== 0)) {
    return `${path}.cost.loyaltyX: expected true alongside loyalty: 0`
  }
  if (cost.loyalty !== undefined && (!Number.isSafeInteger(cost.loyalty) || Math.abs(cost.loyalty) > 99
    || Object.keys(cost).some((key) => key !== 'loyalty' && key !== 'loyaltyX') || ability.sorcerySpeed !== true || ability.mana !== undefined
    || ability.exileSource === true || ability.discardSource === true
    || ability.additionalPermanentCost !== undefined)) {
    return `${path}.cost.loyalty: invalid loyalty cost`
  }
  if (ability.sorcerySpeed !== undefined && ability.sorcerySpeed !== true) return `${path}.sorcerySpeed: expected true`
  if (ability.anyPlayer !== undefined && ability.anyPlayer !== true) return `${path}.anyPlayer: expected true`
  if (ability.opponentsOnly !== undefined && ability.opponentsOnly !== true) return `${path}.opponentsOnly: expected true`
  if (ability.onlyEnchantedCreatureController !== undefined && ability.onlyEnchantedCreatureController !== true) return `${path}.onlyEnchantedCreatureController: expected true`
  if (ability.witheringWispsSnowSwampLimit !== undefined && ability.witheringWispsSnowSwampLimit !== true) return `${path}.witheringWispsSnowSwampLimit: expected true`
  // Activation restrictions (A1, engine/activation-restrictions.mjs), not on a mana ability.
  if (ability.restriction !== undefined) {
    // B4: a mana ability may carry a condition ("Max speed —") or per-turn limits too.
    const error = activationRestrictionError(ability.restriction, `${path}.restriction`)
    if (error) return error
  }
  if (ability.mana !== undefined) {
    const { colors, amount, spellRestriction, choice, each, onlyColorsAmong, combination, spendEffect, ...rest } = ability.mana ?? {}
    // B4: "When you spend this mana to cast <a spell>, <effect>" (engine/mana-spend-programs.mjs).
    // A12: `{ type: 'uncounterable', spellType: 'any' }`: "Spend this mana only to cast <a spell>, and that spell can't be countered".
    const uncounterableSpend = spendEffect?.type === 'uncounterable' && spendEffect.spellType === 'any' && Object.keys(spendEffect).length === 2
      && typeof spellRestriction === 'string'
    if (spendEffect !== undefined && !uncounterableSpend && (spellProgramSpendEffectError(spendEffect) !== null || each !== undefined || combination !== undefined)) {
      return `${path}.mana.spendEffect: ${spellProgramSpendEffectError(spendEffect) ?? 'not with each or combination'}`
    }
    // B4: "Add X mana in any combination of <colors>": `combination: true`, the player picks each mana's color as it
    // is activated; `amount` a number or { quantity } (engine/mana-bundle.mjs).
    if (combination !== undefined && (combination !== true || each !== undefined || choice !== undefined || !Array.isArray(colors)
      || colors.length < 2 || colors.includes('colorless'))) return `${path}.mana.combination: expected true with 2-5 colors`
    // B4: with `each`, `onlyColorsAmong` (an object filter) keeps the colors among those objects ("For each color among
    // permanents you control, add one mana of that color").
    if (onlyColorsAmong !== undefined && (each !== true || OBJECT_FILTER.check(onlyColorsAmong, `${path}.mana.onlyColorsAmong`) !== null)) {
      return `${path}.mana.onlyColorsAmong: expected an object filter with each`
    }
    // B4: `each: true` adds one of each listed color ("Add {U}{B}{R}"), `amount` 1, no choice.
    if (each !== undefined && (each !== true || choice !== undefined || amount !== 1 || !Array.isArray(colors) || colors.length < 2)) {
      return `${path}.mana.each: expected true with 2-5 colors and amount 1`
    }
    // S1A: one mana of a color the game picks from the source ("the chosen color", "a color a land an opponent controls could produce"): `choice`, no `colors`.
    if (choice !== undefined) {
      return ['sourceChosenColor', 'opponentLandColor', 'controlledLandColor', 'controlledLandType'].includes(choice) && colors === undefined && amount === 1 && spellRestriction === undefined
        && Object.keys(rest).length === 0 && ability.effect === undefined && ability.targets === undefined && ability.sorcerySpeed === undefined
        && ability.activationZone === undefined && ability.discardSource === undefined ? null : `${path}.mana: invalid mana ability`
    }
    if (spellRestriction !== undefined && !IMPORTED_MANA_RESTRICTIONS.has(spellRestriction)
      && !IMPORTED_TYPED_MANA_RESTRICTION.test(spellRestriction) && anyOfRestrictionParts(spellRestriction) === null) {
      return `${path}.mana.spellRestriction: unknown mana restriction`
    }
    if (!Array.isArray(colors) || colors.length < 1 || colors.length > 5 || new Set(colors).size !== colors.length
      || !colors.every((color) => MANA_COLORS.has(color)) || colors.length > 1 && colors.includes('colorless') && each !== true
      || !(Number.isSafeInteger(amount) && amount >= 1 && amount <= 10 || validCountedManaAmount(amount, colors)
        // B4: amount 0 when the rider adds the mana itself ("Reveal any number of ... Add {C}{C} for each card revealed this way").
        || amount === 0 && ability.effect !== undefined && each === undefined && combination === undefined)
      || Object.keys(rest).length
      // B4: an untargeted rider after the mana ("Put a nest counter on this creature"): `effect`.
      || ability.effect !== undefined && effectError(`${path}.effect`, ability.effect) !== null
      || ability.targets !== undefined || ability.sorcerySpeed !== undefined
      || ability.activationZone !== undefined && ability.activationZone !== 'battlefield'
      || ability.discardSource !== undefined) {
      return `${path}.mana: invalid mana ability`
    }
  }
  return null
}
