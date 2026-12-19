// Activated abilities defined for the effect engine.
//
// { cost: { mana?, tap?, sacrificeSelf?, life?, removeCounters?, sacrifice? },
//   sorcerySpeed?, targetKind?, targets?, label?, program }
//
// `toActivatedAbility` maps the native form onto the existing activation
// pipeline (`activateAbilityWithRequest`), which plans every cost, checks
// them all before paying anything, and puts the ability on the stack. The
// effect runs as an `effectProgram`.

import { MANA_COST } from './decisions.mjs'
import { OBJECT_FILTER } from './filters.mjs'
import { QUANTITY } from './quantities.mjs'
import { validateProgram } from './interpreter.mjs'
import { CONDITION } from './quantities.mjs'
import { arrayOf, boolean, integer, json, lazy, literal, object, optional, string } from './schema.mjs'

const SACRIFICE_FILTER = literal('creature', 'artifact', 'land', 'enchantment', 'permanent', 'nonlandPermanent',
  'creatureOrArtifact', 'token')

export const ACTIVATED_ABILITY = object({
  cost: object({
    mana: optional(MANA_COST),
    tap: optional(boolean()),
    sacrificeSelf: optional(boolean()),
    life: optional(integer({ min: 1, max: 99 })),
    removeCounters: optional(object({ counterType: string({ maxLength: 40 }), amount: integer({ min: 1, max: 99 }) })),
    sacrifice: optional(object({ filter: SACRIFICE_FILTER, count: integer({ min: 1, max: 10 }) })),
  }),
  sorcerySpeed: optional(boolean()),
  targetKind: optional(literal('creature', 'permanent', 'player', 'any')),
  targets: optional(arrayOf(json({ maxLength: 2000 }), { max: 8 })),
  label: optional(string({ maxLength: 200 })),
  program: json({ maxLength: 20000 }),
})

export function validActivatedAbility(ability) {
  return ACTIVATED_ABILITY.check(ability, 'ability') === null && validateProgram(ability.program) === null
}

export function toActivatedAbility(ability) {
  const error = ACTIVATED_ABILITY.check(ability, 'ability') ?? validateProgram(ability.program)
  if (error) throw new Error(`Invalid activated ability: ${error}`)
  const { cost } = ability
  const targets = ability.targets ?? []
  return {
    kind: 'ruleSequence',
    manaCost: { ...(cost.mana ?? {}) },
    tapCost: cost.tap === true,
    sacrificeSource: cost.sacrificeSelf === true,
    ...(cost.life ? { lifeCost: cost.life } : {}),
    ...(cost.removeCounters ? { removeCounterCost: { ...cost.removeCounters } } : {}),
    ...(cost.sacrifice
      ? { additionalPermanentCost: { action: 'sacrifice', filter: cost.sacrifice.filter, count: cost.sacrifice.count } }
      : {}),
    ...(ability.sorcerySpeed ? { sorcerySpeed: true } : {}),
    ...(ability.targetKind ? { targetKind: ability.targetKind } : {}),
    ...(ability.label ? { label: ability.label } : {}),
    instructions: [{
      type: 'effectProgram',
      ...(ability.label ? { label: ability.label } : {}),
      program: structuredClone(ability.program),
      ...(targets.length ? {
        targets: structuredClone(targets),
        ...(targets.some((target) => target.cardId === 'targetCard') ? { targetCardId: 'targetCard' } : {}),
        ...(targets.some((target) => target.seatId === 'targetSeat') ? { targetSeatId: 'targetSeat' } : {}),
      } : {}),
    }],
  }
}

// Static abilities defined for the effect engine:
// { affected: object filter, power?, toughness? (quantities), addKeywords?,
//   setColors?, allCreatureTypes?, loseAllAbilities?, setPowerToughness? }
// `loseAllAbilities`: the affected permanents lose all abilities (layer 6).
// `setPowerToughness`: their base power and toughness become fixed values
// (layer 7b).
// `toStaticEffects` produces continuous effects in the stored shape for a
// card definition's `continuousEffects`. They apply while the source is on
// the battlefield, to every permanent matching `affected` at any moment, and
// quantities are evaluated whenever characteristics are worked out.
export const STATIC_ABILITY = object({
  affected: OBJECT_FILTER,
  power: optional(QUANTITY),
  toughness: optional(QUANTITY),
  addKeywords: optional(arrayOf(string({ maxLength: 64 }), { min: 1, max: 16 })),
  setColors: optional(arrayOf(literal('W', 'U', 'B', 'R', 'G'), { max: 5 })),
  allCreatureTypes: optional(boolean()),
  loseAllAbilities: optional(literal(true)),
  setPowerToughness: optional(object({ power: integer({ min: -999, max: 999 }),
    toughness: integer({ min: -999, max: 999 }) })),
})

// `key` names the ability: its effects share it, so an effect that began to
// apply in one layer keeps applying in later layers if the ability is
// removed (613.6).
export function toStaticEffects(ability, key) {
  const error = STATIC_ABILITY.check(ability, 'ability')
  if (error) throw new Error(`Invalid static ability: ${error}`)
  const base = { affected: structuredClone(ability.affected), duration: 'whileSourceOnBattlefield',
    ...(typeof key === 'string' ? { ability: key } : {}) }
  const effects = []
  if (ability.setPowerToughness) {
    effects.push({ ...base, layer: 'powerToughnessSet', operation: { type: 'setPowerToughness',
      power: ability.setPowerToughness.power, toughness: ability.setPowerToughness.toughness } })
  }
  if (ability.loseAllAbilities) {
    effects.push({ ...base, layer: 'ability', operation: { type: 'removeAllAbilities' } })
  }
  if (ability.power !== undefined || ability.toughness !== undefined) {
    const fixed = [ability.power, ability.toughness].every((amount) => amount === undefined || Number.isSafeInteger(amount))
    effects.push({
      ...base,
      layer: 'powerToughnessModify',
      operation: fixed
        ? { type: 'modifyPowerToughness', ...(ability.power !== undefined ? { power: ability.power } : {}),
          ...(ability.toughness !== undefined ? { toughness: ability.toughness } : {}) }
        : { type: 'modifyPowerToughnessBy', ...(ability.power !== undefined ? { power: ability.power } : {}),
          ...(ability.toughness !== undefined ? { toughness: ability.toughness } : {}) },
    })
  }
  if (ability.addKeywords) {
    effects.push({ ...base, layer: 'ability', operation: { type: 'addKeywords', keywords: [...ability.addKeywords] } })
  }
  if (ability.setColors) {
    effects.push({ ...base, layer: 'color', operation: { type: 'setColors', colors: [...ability.setColors] } })
  }
  if (ability.allCreatureTypes === true) {
    effects.push({ ...base, layer: 'type', operation: { type: 'addAllCreatureTypes' } })
  }
  return effects
}

// MY6: 'counter-placement', one or more counters of a kind put on a permanent.
// RM1: 'dies', a creature that would be put into a graveyard from the battlefield (700.4).
// MV1: 'graveyard-entry', a card or token that would be put into a graveyard from anywhere
// (server/graveyard-moves.mjs reads it before the move).
const REPLACEMENT_EVENTS = literal('draw', 'damage', 'life-gain', 'mill', 'mana-produced', 'token-creation', 'counter-placement',
  'dies', 'graveyard-entry', 'scry',
  // B24: "you may look at an additional two cards each time you surveil" (modifyAmount, ops/library.mjs).
  'surveil',
  // P6.1B: "if you would learn, you may instead return this card to the battlefield" (Retriever Phoenix, ops/sideboard.mjs).
  'learn')
const REPLACEMENT_MODIFICATIONS = new Set([
  'prevent', 'preventToOne', 'preventOne', 'preventUpToAmount', 'setAmount', 'modifyAmount',
  // S6C: "all damage that would be dealt to you is dealt to this creature instead" (the replacement's own permanent).
  'redirectToSource',
  // V2: the same for an Aura: "All damage that would be dealt to you is dealt to enchanted creature instead" (the permanent the source is attached to).
  'redirectToAttached',
  // B10: damage redirection to source/target controller, per-1-damage counter prevention, heal-prior-damage, and counter-scaled damage bonus.
  'redirectToSourceController', 'redirectToTargetController',
  'preventEachOneRemoveCounter', 'healPriorDamageInstead', 'modifyAmountBySourceCounters', 'preventBySourceCounters', 'modifyAmountBySourcePower', 'modifyAmountByD6Roll', 'lifeGainToDraw',
  'halve', 'doubleLifeGain', 'doubleDrawExceptFirstDrawStep', 'replaceWithAttachedCreatureCopies',
  // B28: "If an opponent would gain life, that player loses that much life instead" ('life-gain' only).
  'lifeGainToLoss',
  // "Deals double (triple) that damage instead": the amount times `amount`.
  'multiplyAmount',
  // PV2: "prevent that damage and remove a +1/+1 counter (that many +1/+1
  // counters) from it": `amount` 1, or none for "that many".
  'preventAndRemoveCounters',
  // RM1: "exile it [put it on top of its owner's library] instead" ('dies' only), with `to`.
  'moveInstead',
  // Card-shaped operations of the shared replacement store, kept until they
  // are expressed with engine primitives.
  'exileCardsForDamage', 'ubaMaskDraw', 'immortalCoilDamagePrevention',
  // SH1: "prevent N of that damage" each time.
  'preventAmount',
  // SH1: "prevent that damage [and / if you do / for each 1 prevented] ..." and "... instead": a
  // program run as the damage is prevented (replaced), with the amount bound as `prevented`, the
  // damaged permanent as `damaged` and the damage source's controller as `sourceController`.
  'preventThen', 'insteadThen', 'alsoThen', 'setMinAmountToSourcePower', 'optionalPreventBySubtypeCount',
  // A5C: token-creation replacements ("that many 4/4 Angels instead", "those tokens plus a 1/1 Soldier").
  'replaceToken', 'addBonusToken',
  // A14: "If you would create a Clue, Food, or Treasure token, instead create one of each" (`tokens`: the kinds).
  'oneOfEachToken',
  // A8N: optional choice among replacement tokens (Jinnie Fay) and scry-to-draw replacement (Eligeth).
  'replaceTokenChoice', 'scryToDraw',
  // B15: "if <a player> would draw a card, <program> instead"; "can't draw more than one card each turn" (engine/draw-replacements.mjs).
  'insteadProgram', 'cantDrawMoreThanOne',
  // P6.1B: graveyard learn replacement (Retriever Phoenix).
  'returnSelfFromGraveyard',
])
const REPLACEMENT_CONDITION = object({
  amount: optional(object({ min: optional(integer({ min: 0, max: 999999 })),
    max: optional(integer({ min: 0, max: 999999 })) })),
  combatDamage: optional(boolean()),
  // Damage events only: the damage is dealt to a player.
  toPlayer: optional(literal(true)),
  // Damage events only: what deals the damage.
  damageSource: optional(literal('creature', 'redInstantSorceryOrPlaneswalkerYouControl')),
  // The replacement's source is untapped.
  sourceUntapped: optional(literal(true)),
  // SH1: only while this engine condition holds ("as long as ...", "during your turn").
  while: optional(lazy(() => CONDITION)),
  // SH1: the damage is dealt by a spell.
  sourceIsSpell: optional(literal(true)),
  // B10: "if they share a color" between source and recipient permanent (Well-Laid Plans).
  sourceSharesColorWithRecipient: optional(literal(true)),
  sourceOtherThanRecipient: optional(literal(true)),
  // Damage events only (RE1): what deals the damage, as an object filter read
  // from the replacement's controller ("a source you control": controller you),
  // or the replacement's own permanent.
  source: optional(OBJECT_FILTER),
  sourceIsSelf: optional(literal(true)),
  // Damage events only: who or what is dealt the damage. `players`: 'any',
  // 'you' or 'opponents'; `permanents`: true for any, or an object filter. An
  // absent part matches nothing when the other is given.
  recipient: optional(object({
    // AP1: 'enchantedPlayer', the player the source Aura enchants; A4D: 'chosenPlayer', chosen as the source entered.
    // A13: 'chosenPlayers', one of the players chosen as the source entered.
    players: optional(literal('any', 'you', 'opponents', 'enchantedPlayer', 'chosenPlayer', 'chosenPlayers')),
    permanents: optional(json({ maxLength: 4000 })),
  })),
  recipientIsSelf: optional(literal(true)),
  // Counter-placement events only (MY6): the kind of counter ('+1/+1'), and
  // the permanent they would be put on, an object filter read from the
  // replacement's controller or the replacement's own permanent.
  counterType: optional(string({ maxLength: 40 })),
  counterRecipient: optional(OBJECT_FILTER),
  counterRecipientIsSelf: optional(literal(true)),
  // A4D/A5D/P6.4C: counters put on the replacement's controller ("if you would get one or more counters"), any player, or permanent/player, and who puts them ("if you/an opponent would put").
  counterRecipientPlayer: optional(literal('you', 'any', 'permanentOrPlayer')),
  counterPutter: optional(literal('you', 'opponent')),
  // "If an effect would put one or more counters": not a cost (a loyalty ability's) or a turn-based action (a Saga's lore counter, 714.3b).
  counterFromEffect: optional(literal(true)),
  // 'dies' events only (RM1): the creature that would die, an object filter
  // read from the replacement's controller, or the replacement's own permanent.
  dying: optional(OBJECT_FILTER),
  dyingIsSelf: optional(literal(true)),
  // 'graveyard-entry' events only (MV1): the card that would be put into a
  // graveyard, an object filter read from the replacement's controller, or the
  // replacement's own card wherever it is ("if this would be put into a graveyard
  // from anywhere", a self-replacement).
  entering: optional(OBJECT_FILTER),
  enteringIsSelf: optional(literal(true)),
  // U1: only a card that would be put into a graveyard from the battlefield ("if a permanent would be put into a graveyard").
  enteringFrom: optional(literal('battlefield')),
  // MV2: only when a spell or ability an opponent controls makes its owner discard it.
  discardedByOpponent: optional(literal(true)),
  // A5C: token-creation replacements limited to creature or artifact tokens.
  tokenType: optional(literal('creature', 'artifact')),
  // B22: token-creation replacements limited to tokens with one of these subtypes ("if you would create one or more Treasure tokens").
  tokenSubtypes: optional(arrayOf(string({ maxLength: 40 }), { min: 1, max: 4 })),
  // B15: draw events only: every draw except the first one the player draws in their own draw step,
  // first time this replacement applies each turn, and batch draw minimum ("would draw two or more cards").
  exceptFirstDrawStepDraw: optional(literal(true)),
  firstThisTurn: optional(literal(true)),
  drawBatchMin: optional(integer({ min: 2, max: 100 })),
})

// Native replacement ability data. `modification` currently maps to the
// existing canonical replacement operations; callers and operation behavior
// remain shared while definitions move off hand-built legacy records.
export const REPLACEMENT_ABILITY = object({
  eventType: REPLACEMENT_EVENTS,
  // 'controller': only events that affect the source's controller ("you").
  affects: optional(literal('controller', 'opponents')),
  filterEventController: optional(literal('controller', 'opponent')),
  condition: optional(REPLACEMENT_CONDITION),
  modification: json({ maxLength: 2000 }),
  selfReplacement: optional(boolean()),
})

export function validReplacementAbility(ability) {
  if (REPLACEMENT_ABILITY.check(ability, 'replacementAbility')) return false
  const modification = ability.modification
  if (!REPLACEMENT_MODIFICATIONS.has(modification?.type)
    || Object.keys(modification).some((key) => !['type', 'amount', ...(['preventThen', 'insteadThen', 'alsoThen', 'preventUpToAmount', 'insteadProgram'].includes(modification.type) ? ['program', 'label'] : []), ...(modification.type === 'preventThen' ? ['evenIfNotPrevented'] : []), ...(modification.type === 'moveInstead' ? ['to'] : []),
      // B18: a 'dies' exile replacement links the card to its source / puts counters on it (server/engine/zone-replacements.mjs).
      ...(ability.eventType === 'dies' && modification.to === 'exile' ? ['linkToSource', 'counters', 'program', 'label'] : []),
      ...(['replaceToken', 'addBonusToken'].includes(modification.type) ? ['token'] : []),
      ...(['modifyAmountBySourceCounters', 'preventBySourceCounters', 'preventEachOneRemoveCounter'].includes(modification.type) ? ['counterType'] : []),
      // B24: "while it has a +1/+1 counter on it" (rules-state preventAndRemoveCounters); P6.3B Magma Pummeler optional program/label.
      ...(modification.type === 'preventAndRemoveCounters' ? ['whileHasCounter', 'program', 'label'] : []),
      ...(modification.type === 'optionalPreventBySubtypeCount' ? ['subtype'] : []),
      ...(modification.type === 'replaceTokenChoice' ? ['tokens', 'optional'] : []),
      ...(modification.type === 'oneOfEachToken' ? ['tokens'] : []),
      ...(ability.eventType === 'graveyard-entry' && ['battlefield', 'exile'].includes(modification.to) ? ['withCounters', 'linkToSource'] : [])].includes(key))) return false
  if (['replaceToken', 'addBonusToken'].includes(modification.type)) {
    const tok = modification.token
    if (ability.eventType !== 'token-creation' || !tok || typeof tok !== 'object'
      || typeof tok.name !== 'string' || typeof tok.typeLine !== 'string'
      || !Array.isArray(tok.colors) || !Array.isArray(tok.keywords)) return false
    if (modification.type === 'addBonusToken' && modification.amount !== undefined
      && modification.amount !== 'createdCount'
      && (!Number.isSafeInteger(modification.amount) || modification.amount < 1 || modification.amount > 10)) return false
  }
  if (modification.type === 'oneOfEachToken' && (ability.eventType !== 'token-creation' || !Array.isArray(modification.tokens)
    || modification.tokens.length < 2 || modification.tokens.length > 4 || modification.tokens.some((tok) => !tok || typeof tok !== 'object'
      || typeof tok.name !== 'string' || typeof tok.typeLine !== 'string' || !Array.isArray(tok.colors) || !Array.isArray(tok.keywords)))) return false
  if (modification.type === 'replaceTokenChoice') {
    if (ability.eventType !== 'token-creation' || !Array.isArray(modification.tokens)
      || modification.tokens.length < 1 || modification.tokens.length > 4
      || (modification.optional !== undefined && typeof modification.optional !== 'boolean')
      || modification.tokens.some((tok) => !tok || typeof tok !== 'object'
        || typeof tok.name !== 'string' || typeof tok.typeLine !== 'string'
        || !Array.isArray(tok.colors) || !Array.isArray(tok.keywords))) return false
  }
  if (ability.eventType === 'scry' && !['modifyAmount', 'scryToDraw'].includes(modification.type)) return false
  if (modification.type === 'scryToDraw' && ability.eventType !== 'scry') return false
  if (ability.eventType === 'learn' && modification.type !== 'returnSelfFromGraveyard') return false
  if (modification.type === 'returnSelfFromGraveyard' && ability.eventType !== 'learn') return false
  // RM1: a 'dies' replacement moves the creature, and only it does; MV1: a
  // 'graveyard-entry' one exiles the card or shuffles it into its owner's library.
  const moves = ['dies', 'graveyard-entry'].includes(ability.eventType)
  if (moves !== (modification.type === 'moveInstead')) return false
  // B6: 'libraryBottom' ("put it on the bottom of its owner's library instead").
  // A13: 'hand' ("return it to its owner's hand instead").
  if (ability.eventType === 'dies' && !['exile', 'libraryTop', 'libraryBottom', 'hand'].includes(modification.to)) return false
  if (modification.linkToSource !== undefined && modification.linkToSource !== true) return false
  if (modification.type === 'moveInstead' && modification.program !== undefined && validateProgram(modification.program) !== null) return false
  if (modification.counters !== undefined && (typeof modification.counters?.type !== 'string' || !/^[a-z][a-z -]{0,30}$/.test(modification.counters.type)
    || !Number.isSafeInteger(modification.counters.amount) || modification.counters.amount < 1 || modification.counters.amount > 20
    || Object.keys(modification.counters).length !== 2)) return false
  // A12: 'libraryBottom' ("instead that card is revealed and put on the bottom of that player's library").
  if (ability.eventType === 'graveyard-entry' && !['exile', 'libraryShuffle', 'battlefield', 'libraryBottom'].includes(modification.to)) return false
  // MV2: "If a spell or ability an opponent controls causes you to discard this card, put it onto the
  // battlefield instead [with N +1/+1 counters on it]": the card's own, on a discard only.
  if ((modification.to === 'battlefield') !== (ability.condition?.discardedByOpponent === true)
    && ability.eventType === 'graveyard-entry') return false
  if (ability.condition?.discardedByOpponent === true && (ability.eventType !== 'graveyard-entry'
    || ability.condition.enteringIsSelf !== true)) return false
  if (modification.withCounters !== undefined && (typeof modification.withCounters?.type !== 'string'
    || (modification.to === 'battlefield' && modification.withCounters.type !== '+1/+1')
    || (modification.to === 'exile' && !/^[a-z][a-z -]{0,30}$/.test(modification.withCounters.type))
    || !Number.isSafeInteger(modification.withCounters.amount) || modification.withCounters.amount < 1
    || modification.withCounters.amount > 20 || Object.keys(modification.withCounters).length !== 2)) return false
  if (ability.eventType !== 'graveyard-entry' && ['entering', 'enteringIsSelf', 'enteringFrom'].some((key) => ability.condition?.[key] !== undefined)) return false
  if (ability.eventType === 'graveyard-entry' && (ability.condition?.entering === undefined) === (ability.condition?.enteringIsSelf !== true)) return false
  if (ability.eventType === 'graveyard-entry' && (ability.condition?.enteringIsSelf === true) !== (ability.selfReplacement === true)) return false
  if (ability.eventType !== 'dies' && ['dying', 'dyingIsSelf'].some((key) => ability.condition?.[key] !== undefined)) return false
  if (ability.eventType === 'dies' && ability.condition?.dying === undefined && ability.condition?.dyingIsSelf !== true) return false
  if (['preventThen', 'insteadThen', 'alsoThen'].includes(modification.type) && (ability.eventType !== 'damage' || validateProgram(modification.program) !== null)) return false
  if (modification.type === 'insteadProgram' && (ability.eventType !== 'draw' || validateProgram(modification.program) !== null)) return false
  if (modification.type === 'cantDrawMoreThanOne' && ability.eventType !== 'draw') return false
  if ((ability.condition?.exceptFirstDrawStepDraw !== undefined || ability.condition?.firstThisTurn !== undefined
    || ability.condition?.drawBatchMin !== undefined) && ability.eventType !== 'draw') return false
  if (modification.type === 'preventUpToAmount' && modification.program !== undefined && (ability.eventType !== 'damage' || validateProgram(modification.program) !== null)) return false
  if (['modifyAmountBySourceCounters', 'preventBySourceCounters', 'modifyAmountBySourcePower', 'modifyAmountByD6Roll', 'preventEachOneRemoveCounter', 'healPriorDamageInstead', 'redirectToTargetController', 'redirectToSourceController'].includes(modification.type) && ability.eventType !== 'damage') return false
  if (modification.type === 'preventAmount' && (ability.eventType !== 'damage' || modification.amount <= 0)) return false
  const amountTypes = new Set(['preventAmount', 'preventUpToAmount', 'setAmount', 'modifyAmount', 'multiplyAmount'])
  if (amountTypes.has(modification.type)
    && (!Number.isSafeInteger(modification.amount) || Math.abs(modification.amount) > 999999)) return false
  if (!amountTypes.has(modification.type) && modification.amount !== undefined
    && !(modification.type === 'preventAndRemoveCounters' && modification.amount === 1)
    && modification.type !== 'addBonusToken') return false
  if (modification.type === 'preventAndRemoveCounters' && ability.eventType !== 'damage') return false
  if (modification.type === 'preventAndRemoveCounters' && modification.program !== undefined && validateProgram(modification.program) !== null) return false
  if (modification.type === 'optionalPreventBySubtypeCount' && (ability.eventType !== 'damage' || typeof modification.subtype !== 'string' || !modification.subtype)) return false
  if (modification.whileHasCounter !== undefined && modification.whileHasCounter !== true) return false
  if (modification.type === 'preventUpToAmount' && modification.amount <= 0) return false
  if (modification.type === 'multiplyAmount' && (modification.amount < 2 || modification.amount > 4)) return false
  const permanents = ability.condition?.recipient?.permanents
  if (permanents !== undefined && permanents !== true
    && (permanents === null || typeof permanents !== 'object' || OBJECT_FILTER.check(permanents, 'permanents'))) return false
  const damageOnly = ['source', 'sourceIsSelf', 'recipient', 'recipientIsSelf']
  if (ability.eventType !== 'damage' && damageOnly.some((key) => ability.condition?.[key] !== undefined)) return false
  const counterOnly = ['counterType', 'counterRecipient', 'counterRecipientIsSelf', 'counterRecipientPlayer', 'counterPutter', 'counterFromEffect']
  if (ability.eventType !== 'counter-placement' && counterOnly.some((key) => ability.condition?.[key] !== undefined)) return false
  if (ability.eventType === 'counter-placement' && !['modifyAmount', 'multiplyAmount', 'setAmount', 'halve'].includes(modification.type)) return false
  const amount = ability.condition?.amount
  if (amount && amount.min !== undefined && amount.max !== undefined && amount.min > amount.max) return false
  return true
}

export function toReplacementEffects(abilities) {
  if (!Array.isArray(abilities) || abilities.some((ability) => !validReplacementAbility(ability))) {
    throw new Error('Invalid replacement ability')
  }
  return abilities.map((ability) => {
    const { toPlayer, damageSource, sourceUntapped, source, sourceIsSelf, recipient, recipientIsSelf, ...condition }
      = ability.condition ?? {}
    const modification = ability.modification
    // Mill replacements add to the milled count (getMillReplacementBonus);
    // no mill event goes through the shared operations.
    const millBonus = ability.eventType === 'mill' && modification.type === 'modifyAmount'
    return {
      eventType: ability.eventType,
      ...(millBonus ? { addAmount: modification.amount } : { operation: structuredClone(modification) }),
      ...(ability.affects === 'controller' ? { targetSelector: 'sourceController' } : {}),
      ...(ability.affects === 'opponents' ? { filterEventController: 'opponent' } : {}),
      ...(ability.filterEventController ? { filterEventController: ability.filterEventController } : {}),
      ...(Object.keys(condition).length ? { condition: structuredClone(condition) } : {}),
      // The shared store's matcher flags for the other conditions.
      ...(toPlayer ? { playerDamageOnly: true } : {}),
      ...(damageSource === 'creature' ? { requiresCreatureDamageSource: true } : {}),
      ...(damageSource === 'redInstantSorceryOrPlaneswalkerYouControl'
        ? { requiresRedInstantSorceryOrPlaneswalkerSource: true } : {}),
      ...(sourceUntapped ? { requiresSourceUntapped: true } : {}),
      // RE1: damage source and recipient conditions.
      ...(source ? { damageSourceFilter: structuredClone(source) } : {}),
      ...(sourceIsSelf ? { damageSourceIsEffectSource: true } : {}),
      ...(recipient ? { damageRecipient: structuredClone(recipient) } : {}),
      ...(recipientIsSelf ? { damageRecipientIsEffectSource: true } : {}),
      ...(ability.selfReplacement ? { selfReplacement: true } : {}),
    }
  })
}
