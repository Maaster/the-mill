import { getCardActivatedAbilities, getCardRuleDefinition, grantedAbilitiesOf } from '../card-rules.mjs'
import { getActiveDerivationCache, getLandManaAbilityOptions, hasLostAllAbilities } from '../rules-characteristics.mjs'
import { state as characteristicState } from '../rules-characteristics/shared.mjs'
import { OBJECT_FILTER, matchesObject } from './filters.mjs'
// --- Merged from activated-mana-abilities.mjs ---
// PRE45: which activated abilities are mana abilities (605.1a): no target, not a loyalty ability, and the effect could add
// mana as it resolves. The definition needn't say so (`mana.ability`): it is read off the effect, so a back face's, a
// granted or a token's ability counts too. Mana abilities don't use the stack (605.3b): rules-stack resolves one right
// after its activation.

// Steps whose content happens later or is another object's ability: mana they add isn't added as this ability resolves.
const LATER = new Set(['grantAbilities', 'grantAbility', 'tokenDefinition', 'token', 'tokens', 'abilities', 'triggeredAbilities',
  'activatedAbilities'])

function addsMana(value) {
  if (Array.isArray(value)) return value.some(addsMana)
  if (!value || typeof value !== 'object') return false
  // RV46R: "Double the amount of each type of unspent mana you have" (Doubling Cube) adds mana.
  if (value.op === 'addMana' || value.type === 'addMana'
    || value.op === 'addManaFromDynamicTypes' || value.op === 'addIceCauldronNotedMana'
    || value.op === 'addManaFromSacrificedLand'
    || value.op === 'mark' && value.mark === 'manaPoolDoubled') return true
  if (value.do === 'delayedTrigger' || value.op === 'delayedTrigger') return false
  return Object.entries(value).some(([key, nested]) => !LATER.has(key) && addsMana(nested))
}

const hasTarget = (ability) => (ability.target?.kind !== undefined && ability.target.kind !== 'playerChoice')
  || (ability.effect ?? []).some((instruction) => (instruction?.targets?.length ?? 0) > 0
    || typeof instruction?.targetCardId === 'string' || instruction?.targetSeatId === 'targetSeat')

// RV46R: a triggered mana ability (605.1b): no target, it triggers from mana being made, and it adds mana.
export const isTriggeredManaAbility = (ability) => (ability?.event?.type ?? ability?.eventType) === 'mana-produced' && !hasTarget(ability) && addsMana(ability.effect ?? ability.instructions)

// The ability (schema form) with `mana.ability` set when it is a mana ability.
export function withManaAbility(ability) {
  if (!ability || typeof ability !== 'object' || ability.mana?.ability === true || ability.cost?.loyalty !== undefined
    || hasTarget(ability) || !addsMana(ability.effect)) return ability
  return { ...ability, mana: { ...ability.mana, ability: true } }
}

// --- Merged from mana-abilities.mjs ---
// B19 (round 43): mana-ability shapes and their durations.
//
// - `untilSourceCastFromExile` (a `modify` duration): "Target land gains '{T}: Add {B}, {R}, or {G}' until this card is cast
//   from exile" (the New Capenna hand-exile cycle, Emrakul, the Exigent Doom). The effect lasts while its source card is
//   anywhere; casting that card from exile ends it (rules-casting calls endEffectsUntilCastFromExile). If the card leaves
//   exile some other way, the effect lasts (the card was never cast from exile).

// Remove the continuous effects whose duration ends when `cardId` is cast from exile.
export function endEffectsUntilCastFromExile(turnState, cardId) {
  const effects = turnState?.continuousEffects
  if (!Array.isArray(effects) || typeof cardId !== 'string') return
  for (let index = effects.length - 1; index >= 0; index -= 1) {
    const effect = effects[index]
    if (effect?.duration === 'untilSourceCastFromExile' && effect.sourceCardId === cardId) effects.splice(index, 1)
  }
}

// - A mana ability granted by a resolving effect (`modify` with `grantAbilities`, "target land gains '{T}: Add {C}{C}'"):
//   normalizes any raw `addMana` instruction into an `effectProgram` carrying `mana` and `{ op: 'addMana', fromMana: true }`.
export function lowerGrantedManaInstructions(ability) {
  if (ability?.manaAbility !== true || !Array.isArray(ability.instructions)) return ability
  return { ...ability, instructions: ability.instructions.map((instruction) => {
    if (instruction?.type !== 'addMana') return instruction
    const { type: _type, ...mana } = instruction
    const seat = typeof mana.seatId === 'string' && mana.seatId !== 'controller' ? { seatId: mana.seatId } : {}
    return { type: 'effectProgram', ...seat, mana, program: [{ op: 'addMana', fromMana: true }] }
  }) }
}

// --- Merged from mana-ability-check.mjs ---
// RV46R: whether a permanent has a mana ability (605.1): an activated one of its own or granted to it (605.1a, activated-mana-abilities.mjs),
// the mana abilities lands and other permanents are stored with, or a triggered one (605.1b): no target, it triggers from a permanent
// being tapped for mana or a mana ability, and it adds mana ("whenever enchanted land is tapped for mana, its controller adds an additional
// {G}", stored as the static operation `addManaWhenTapped`). What matters is the ability, not whether it could be activated now.
// A static that asks this of its objects ("creatures you control with mana abilities get +2/+2", Raggadragga) is read while their
// characteristics are derived, and whether an ability was lost or granted is read from those: asked again for the same permanent
// meanwhile, the answer is no, which only leaves that static's later-layer change out of the inner reading.
const asking = characteristicState.hasManaAbilityAskingIds
export function hasManaAbility(card, seats, turnState) {
  if (asking.has(card.id)) return false
  const rootCache = getActiveDerivationCache(seats, turnState)?.root ?? null
  if (rootCache && asking.size === 0 && rootCache.byHasManaAbility.has(card)) {
    return rootCache.byHasManaAbility.get(card)
  }
  const effectiveTurnState = rootCache ? rootCache.turnState : turnState
  asking.add(card.id)
  try {
    const result = readManaAbility(card, seats, effectiveTurnState)
    if (rootCache && asking.size === 1) {
      rootCache.byHasManaAbility.set(card, result)
    }
    return result
  } finally {
    asking.delete(card.id)
  }
}

function readManaAbility(card, seats, turnState) {
  if (getLandManaAbilityOptions(card, seats, turnState).length > 0) return true
  if (grantedAbilitiesOf(card, seats, turnState).some((grant) => (grant.triggeredAbilities ?? []).some(isTriggeredManaAbility))) return true
  const lost = hasLostAllAbilities(card, seats, turnState)
  if (getCardActivatedAbilities(card, seats, { turnState }).some((ability) => ability.mana?.ability === true
    && (!lost || typeof ability.grantedByStaticCardId === 'string'))) return true
  const own = lost ? null : getCardRuleDefinition(card)
  return (own?.triggeredAbilities ?? []).some(isTriggeredManaAbility)
    || (own?.continuousEffects ?? []).some((effect) => effect?.operation?.type === 'addManaWhenTapped')
}

// --- Merged from mana-ability-costs.mjs ---
// RV46: what the mana abilities of a land or mana rock cost to activate now: "Activated abilities of artifacts cost {1} less to
// activate" counts for mana abilities too, unless the card says otherwise (Training Grounds, Power Artifact; not Zirda). The same
// options are offered to the player and paid.
// This module imports nothing: rules-mana.mjs reads it while the modules of the cost helper are still loading, so the cost helper
// (b11-cost-helpers.mjs) registers itself here.
var costHelper
costHelper ??= {}
export function registerActivationCostChanges(apply) { (costHelper ??= {}).apply = apply }

// RV47: whether a permanent's static raises the costs of mana abilities ("Activated abilities of white enchantments cost {3} more to
// activate" with no "unless they're mana abilities": Gloom, Oppressive Rays, Skyseer's Chariot). Cheap: most games have none.
export const taxesManaAbilities = (seats, getCardRuleDefinition) => seats.some((seat) => (seat.battlefieldCards ?? []).some((permanent) => {
  const rule = getCardRuleDefinition(permanent)
  return rule?.activationCostIncreases?.some((increase) => increase.includesManaAbilities === true)
    || rule?.increasesActivatedAbilityCostForChosenName > 0
}))

export function reduceManaAbilityCosts(card, options, seats, turnState, getCardRuleDefinition) {
  if (!costHelper.apply || !turnState || !options.length) return options
  const taxed = taxesManaAbilities(seats, getCardRuleDefinition)
  if (!taxed && !options.some((option) => option.manaCost || option.manaCostAlternatives)) return options
  const controller = seats.find((seat) => (seat.battlefieldCards ?? []).some((permanent) => permanent.id === card.id))
  if (!controller) return options
  let otherCostAdded = false
  const reduced = (cost) => {
    const manaCost = { ...cost }
    const changed = costHelper.apply({ seats, turnState, actorSeatId: controller.id, card, sourceZone: 'battlefield', isManaAbility: true, manaCost, getCardRuleDefinition })
    if (changed?.additionalParts?.length) otherCostAdded = true
    return Object.fromEntries(Object.entries(manaCost).filter(([, amount]) => amount > 0))
  }
  const changedOptions = options.map((option) => {
    if (!taxed && !option.manaCost && !option.manaCostAlternatives) return option
    const { manaCost, manaCostAlternatives, ...rest } = option
    const costs = (manaCostAlternatives ?? [manaCost ?? {}]).map(reduced)
    // Nothing left to pay: the option has no mana cost.
    if (costs.some((cost) => Object.keys(cost).length === 0)) return rest
    return manaCostAlternatives ? { ...rest, manaCostAlternatives: costs } : { ...rest, manaCost: costs[0] }
  })
  // An added cost that isn't mana ("Sacrifice a land", Brutal Suppression) can't be paid on this path: the ability isn't offered.
  return otherCostAdded ? [] : changedOptions
}

// --- Merged from mana-spend-kinds.mjs ---
// B4: further mana spend restriction kinds (server/mana-restrictions.mjs), the
// spells and abilities each one may pay for.
//   'spell'          — "Spend this mana only to cast spells".
//   'mv5-or-x'       — "... spells with mana value 5 or greater or spells with {X} in their mana costs".
//   'nonhand-spell'  — "... only to cast a spell from anywhere other than your hand".
//   'not-hand-spell' — "This mana can't be spent to cast spells from your hand" (abilities too).
//   'creature-ability' — "... only to activate abilities of creature sources".
//   'equip-ability'  — "... activate equip abilities".
//   'power-up-ability' — "... activate power-up abilities" (B27).
//   'aura-or-equipment' — "... only to cast Aura and/or Equipment spells".
//   'disturb-cost'   — "... only to pay a disturb cost" (a spell cast with disturb).
//   'equipment-spell' — "... only to cast Equipment spells".
//   'colored-costs-only' — "This mana can't be spent to pay generic mana costs" (any spell or ability, its colored symbols only;
//                       server/rules-mana.mjs leaves it out of the generic part).
//   'outlaw'          — "... only to cast outlaw spells or activate abilities of outlaw sources" (Assassins, Mercenaries,
//                       Pirates, Rogues and Warlocks).
export const COLORED_COSTS_ONLY = 'colored-costs-only'
//   'foretell'        — A14: "... only to foretell a card from your hand" (the foretell special action's {2}).
export const SPEND_KINDS = Object.freeze(['spell', 'mv4-or-greater', 'mv5-or-x', 'nonhand-spell', 'not-hand-spell', 'creature-ability',
  'creature-or-creature-ability', 'equip-ability', 'aura-or-equipment', 'disturb-cost', 'equipment-spell', COLORED_COSTS_ONLY, 'outlaw', 'foretell', 'foretell-spell', 'foretell-or-foretell-spell', 'power-up-ability', 'commander', 'cost-with-colorless-mana', 'cumulative-upkeep',
  'creature-no-abilities-spell', 'class-level', 'three-color-spell'])
const OUTLAW = /\b(?:Assassin|Mercenary|Pirate|Rogue|Warlock)\b/
const subtypesOf = (typeLine) => String(typeLine ?? '').split(/\s+[—-]\s+/, 2)[1] ?? ''

// The kinds a spell being cast may be paid with: `castZone` the zone it is cast from,
// `manaValue` its mana value, `hasX` an {X} in its mana cost.
export function spellSpendKinds({ castZone, manaValue, hasX, typeLine, isCommander, keywords, hasNoAbilities, colorCount }) {
  const fromHand = castZone === undefined || castZone === 'hand'
  const subtypes = subtypesOf(typeLine)
  const hasForetell = Array.isArray(keywords) && keywords.some((k) => String(k).toLocaleLowerCase('en') === 'foretell')
  return [
    'spell', COLORED_COSTS_ONLY,
    ...(isCommander === true ? ['commander'] : []),
    ...(hasForetell ? ['foretell-spell', 'foretell-or-foretell-spell'] : []),
    ...(Number.isSafeInteger(manaValue) && manaValue >= 4 ? ['mv4-or-greater'] : []),
    ...((Number.isSafeInteger(manaValue) && manaValue >= 5) || hasX ? ['mv5-or-x'] : []),
    ...(fromHand ? [] : ['nonhand-spell', 'not-hand-spell']),
    ...(castZone === 'disturb' ? ['disturb-cost'] : []),
    ...(/\b(?:Aura|Equipment)\b/.test(subtypes) ? ['aura-or-equipment'] : []),
    ...(/\bEquipment\b/.test(subtypes) ? ['equipment-spell'] : []),
    ...(OUTLAW.test(subtypes) ? ['outlaw'] : []),
    ...(hasNoAbilities === true && /\bCreature\b/i.test(String(typeLine ?? '').split(/\s+[—-]\s+/, 1)[0]) ? ['creature-no-abilities-spell'] : []),
    ...(colorCount === 3 ? ['three-color-spell'] : []),
  ]
}

// The kinds an activated ability may be paid with: `creatureSource` its source is a
// creature, `equip` it is an equip ability, `typeLine` the source's.
// B27: `powerUp` it is a power-up ability ("Spend this mana only to activate power-up abilities").
export function abilitySpendKinds({ creatureSource, equip, typeLine, foretell, powerUp, classLevel }) {
  return ['not-hand-spell', COLORED_COSTS_ONLY, ...(creatureSource ? ['creature-ability', 'creature-or-creature-ability'] : []), ...(equip ? ['equip-ability'] : []),
    ...(foretell ? ['foretell', 'foretell-or-foretell-spell'] : []),
    ...(powerUp ? ['power-up-ability'] : []),
    ...(classLevel ? ['class-level'] : []),
    ...(OUTLAW.test(subtypesOf(typeLine)) ? ['outlaw'] : [])]
}

// --- Merged from restricted-mana-pool.mjs ---
// B4: restricted mana (a "Spend this mana only to ..." pool, seat.restrictedManaCounters)
// empties as steps and phases end like other mana (500.4), except mana added with
// "until end of turn, you don't lose this mana" (kept until the turn's cleanup) and
// colors the player doesn't lose ("You don't lose unspent red mana").
// The amounts kept until end of turn live under a Symbol on the seat (not serialized).
const PERSISTENT = Symbol('restrictedEndOfTurnMana')
const RESTRICTED_POOL_COLORS = ['white', 'blue', 'black', 'red', 'green', 'colorless']

export function keepRestrictedManaUntilEndOfTurn(seat, restriction, color, amount) {
  if (!seat || !Number.isSafeInteger(amount) || amount <= 0) return
  if (!seat[PERSISTENT]) Object.defineProperty(seat, PERSISTENT, { value: {}, writable: true, enumerable: false, configurable: true })
  seat[PERSISTENT][restriction] ??= {}
  seat[PERSISTENT][restriction][color] = (seat[PERSISTENT][restriction][color] ?? 0) + amount
}

// As the step or phase ends: `endOfTurnKept` true while the turn goes on (false at cleanup);
// `keptColors` the colors the player doesn't lose.
export function emptyRestrictedManaPools(seat, { endOfTurnKept = false, keptColors = new Set() } = {}) {
  const persistent = seat?.[PERSISTENT] ?? {}
  for (const [restriction, pool] of Object.entries(seat?.restrictedManaCounters ?? {})) {
    if (!pool || typeof pool !== 'object') continue
    for (const color of RESTRICTED_POOL_COLORS) {
      const current = Number.isSafeInteger(pool[color]) ? Math.max(0, pool[color]) : 0
      const kept = keptColors.has(color) ? current
        : endOfTurnKept ? Math.min(current, persistent[restriction]?.[color] ?? 0) : 0
      pool[color] = kept
      if (persistent[restriction]) persistent[restriction][color] = endOfTurnKept ? Math.min(kept, persistent[restriction][color] ?? 0) : 0
    }
  }
  if (!endOfTurnKept && seat?.[PERSISTENT]) seat[PERSISTENT] = {}
}

// --- Merged from x-mana-color.mjs ---
// B4: "Spend only <color> mana on X": an {X} paid with mana of one color only,
// added to that color's part of the cost instead of the generic part (107.3).
const X_COLORS = new Set(['white', 'blue', 'black', 'red', 'green'])

export const isXManaColor = (color) => X_COLORS.has(color)

// Adds `amount` for {X} to `manaCost` (mutated): to `color` when it is one, else to generic.
export function addXMana(manaCost, amount, color) {
  const key = isXManaColor(color) ? color : 'generic'
  manaCost[key] = (manaCost[key] ?? 0) + amount
  return manaCost
}

// --- Merged from hybrid-keyword-cost.mjs ---
// FD1: two-color hybrid symbols in a keyword cost that turns a permanent face up
// ("Disguise {1}{U/B}{U/B}", 702.168, 107.4e). The cost is a mana cost with a
// `hybrid` list beside its fixed symbols: { generic: 1, hybrid: [['blue', 'black'], ['blue', 'black']] }.
// Each hybrid symbol is paid with one mana of either of its colors; the payer's
// first combination that the available mana pays is used.

const HYBRID_MANA_COLORS = new Set(['white', 'blue', 'black', 'red', 'green'])
const FIXED_FIELDS = new Set(['generic', 'white', 'blue', 'black', 'red', 'green', 'colorless', 'snow'])

export function isHybridKeywordCost(cost) {
  if (!cost || typeof cost !== 'object' || Array.isArray(cost)) return false
  const { hybrid, ...fixed } = cost
  return Array.isArray(hybrid) && hybrid.length >= 1 && hybrid.length <= 4
    && hybrid.every((pair) => Array.isArray(pair) && pair.length === 2 && pair[0] !== pair[1]
      && pair.every((color) => HYBRID_MANA_COLORS.has(color)))
    && Object.entries(fixed).every(([symbol, amount]) => FIXED_FIELDS.has(symbol)
      && Number.isSafeInteger(amount) && amount >= 0 && amount <= 20)
}

// Every fixed cost the hybrid cost can be paid as (at most 16).
export function hybridCostCombinations(cost) {
  if (!isHybridKeywordCost(cost)) return [cost]
  const { hybrid, ...fixed } = cost
  let combinations = [{ ...fixed }]
  for (const pair of hybrid) {
    combinations = combinations.flatMap((partial) => pair.map((color) =>
      ({ ...partial, [color]: (partial[color] ?? 0) + 1 })))
  }
  return combinations
}

// The first combination `pay` accepts: { cost, payment }, or null when none does.
export function payHybridKeywordCost(cost, pay) {
  for (const fixed of hybridCostCombinations(cost)) {
    const payment = pay(fixed)
    if (payment) return { cost: fixed, payment }
  }
  return null
}

// --- Merged from waterbend.mjs ---
// B3: waterbend as a shared cost part (CR 701.67, "Waterbend {N}"): `{ waterbend: { count: N | 'X' } }`.
// While paying it, its payer may tap any number (up to N) of untapped artifacts and/or creatures they control;
// each one pays for {1} of the {N} (a creature with summoning sickness may help: it is not a {T} cost, 302.6).
// The rest of the {N} is paid as generic mana together with the mana cost. Used by spells' (optional) additional
// costs and by imported activated abilities' `cost.parts`; the older `additionalPermanentCost` form
// (`count: 'waterbend'`) stays for authored ruleSequence abilities.

export const WATERBEND_HELPER_FILTER = Object.freeze({ anyTypes: ['Artifact', 'Creature'] })

export function isWaterbendPart(part) {
  return Boolean(part && typeof part === 'object' && !Array.isArray(part)
    && Object.keys(part).length === 1 && Object.hasOwn(part, 'waterbend'))
}

// An error message for the part's value, or null.
export function waterbendPartError(value, path) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return `${path}.waterbend: expected an object`
  if (Object.keys(value).some((key) => key !== 'count')) return `${path}.waterbend: unknown field`
  return value.count === 'X' || Number.isSafeInteger(value.count) && value.count >= 0 && value.count <= 20
    ? null : `${path}.waterbend.count: expected 0-20 or X`
}

// The helpers chosen for the part: an array of 0..count distinct card ids.
export function waterbendHelperIds(part, payment) {
  return Array.isArray(payment?.cardIds) ? payment.cardIds : []
}

// The generic mana left to pay after the chosen helpers ({N} minus one per tapped helper).
export function waterbendGenericMana(part, payment) {
  const count = Number.isSafeInteger(part?.waterbend?.count) ? part.waterbend.count : 0
  return Math.max(0, count - new Set(waterbendHelperIds(part, payment)).size)
}

// The generic mana all waterbend parts of `parts` add, given the payments (same indexes).
export function waterbendPartsGenericMana(parts, payments = []) {
  return (parts ?? []).reduce((total, part, index) =>
    isWaterbendPart(part) ? total + waterbendGenericMana(part, payments?.[index]) : total, 0)
}

// --- Mana spend programs & riders (B4 / RV46R) ---
export const SPELL_PROGRAM = 'spellProgram'
export const SPELL_RIDER = 'spellRider'

export function spellProgramSpendEffectError(effect) {
  if (!effect || typeof effect !== 'object' || ![SPELL_PROGRAM, SPELL_RIDER].includes(effect.type)) return 'expected a spellProgram or spellRider spend effect'
  const { type, where, label, program, entryCounters, haste, riot, ...rest } = effect
  if (Object.keys(rest).length) return 'unknown spend effect field'
  if (OBJECT_FILTER.check(where, 'where') !== null) return 'invalid spend effect filter'
  if (typeof label !== 'string' || !label || label.length > 200) return 'invalid spend effect label'
  if (type === SPELL_RIDER) {
    const riderKinds = [entryCounters !== undefined, haste !== undefined, riot !== undefined].filter(Boolean).length
    if (program !== undefined || riderKinds !== 1) return 'expected entryCounters, haste, or riot'
    if (riot !== undefined) return riot === true ? null : 'invalid riot'
    return haste === undefined ? Number.isSafeInteger(entryCounters) && entryCounters >= 1 && entryCounters <= 99 ? null : 'invalid entryCounters'
      : haste === 'untilEndOfTurn' ? null : 'invalid haste'
  }
  if (entryCounters !== undefined || haste !== undefined || riot !== undefined) return 'unknown spellProgram field'
  return Array.isArray(program) && program.length >= 1 && program.length <= 20 ? null : 'invalid spellProgram program'
}

const matchesSpell = (seats, turnState, effect, spell, controllerSeatId, sourceCardId) => matchesObject({ seats, turnState, bindings: {}, subject: null,
  stackObject: { controllerSeatId, sourceCardId } }, spell, seats.find((entry) => entry.id === controllerSeatId), effect.where)

export function spellProgramInstructions(seats, turnState, effect, spell, controllerSeatId, sourceCardId) {
  if (effect?.type !== SPELL_PROGRAM || !matchesSpell(seats, turnState, effect, spell, controllerSeatId, sourceCardId)) return null
  return [{ type: 'effectProgram', label: effect.label, stackObjectId: 'targetSpell', program: structuredClone(effect.program) }]
}

const addRiderEntryCounters = (stackObject, amount) => {
  stackObject.entryPlusOneCounters = Math.min(999, (Number.isSafeInteger(stackObject.entryPlusOneCounters) ? stackObject.entryPlusOneCounters : 0) + amount)
}

const RIDERS = {
  [SPELL_RIDER]: (stackObject, effect) => {
    if (effect.riot === true) {
      stackObject.instructions = [
        ...(Array.isArray(stackObject.instructions) ? stackObject.instructions : []),
        {
          type: 'effectProgram',
          label: 'Riot',
          program: [
            { do: 'chooseOption', chooser: 'you', bind: 'riot', prompt: 'Riot: choose a +1/+1 counter or haste.',
              from: { values: [{ value: 'counter', label: 'A +1/+1 counter' }, { value: 'haste', label: 'Haste' }] } },
            { do: 'if', condition: { chosen: 'riot', value: 'counter' },
              then: [{ op: 'mark', mark: 'riotChosen', data: { choice: 'counter' } }],
              else: [{ op: 'mark', mark: 'riotChosen', data: { choice: 'haste' } }] },
          ],
        },
      ]
    } else if (effect.haste === 'untilEndOfTurn') stackObject.landManaGrantedHasteUntilEndOfTurn = true
    else addRiderEntryCounters(stackObject, effect.entryCounters)
  },
  plusOneCounterOnCreature: (stackObject, effect) => addRiderEntryCounters(stackObject, effect.amount ?? 1),
  commanderCastCounters: (stackObject, effect, facts) => addRiderEntryCounters(stackObject, facts.commanderCasts),
  hasteSpellCreature: (stackObject) => { stackObject.landManaGrantedHaste = true },
  hasteSpellCreatureUntilEndOfTurn: (stackObject) => { stackObject.landManaGrantedHasteUntilEndOfTurn = true },
}
const RIDER_APPLIES = {
  plusOneCounterOnCreature: (facts, spell) => facts.isCreatureSpell && (spell.colors?.length ?? 0) > 1,
  commanderCastCounters: (facts) => facts.isCommander && facts.commanderCasts > 0,
  hasteSpellCreature: (facts) => facts.isCreatureSpell,
  hasteSpellCreatureUntilEndOfTurn: (facts) => facts.isCreatureSpell,
}

export const isSpendRider = (effect) => Object.hasOwn(RIDERS, effect?.type)
export function applySpendRider(seats, turnState, source, spell, stackObject, facts) {
  const { effect } = source
  const applies = effect.type === SPELL_RIDER
    ? matchesSpell(seats, turnState, effect, spell, source.sourceSeatId, source.sourceCardId) : RIDER_APPLIES[effect.type](facts, spell)
  if (applies && stackObject) RIDERS[effect.type](stackObject, effect, facts)
}

const ACTIVATIONS = new WeakMap()
export function manaActivation(seat, activationObject) {
  const known = ACTIVATIONS.get(activationObject)
  if (known) return known
  const activation = 1 + Math.max(0, ...(seat.landManaProvenance ?? []).map((entry) => entry.activation ?? 0))
  ACTIVATIONS.set(activationObject, activation)
  return activation
}
export const spendEffectKey = (source) => [source.sourceSeatId, source.sourceCardId, source.activation ?? 0, source.effect?.type].join(':')
