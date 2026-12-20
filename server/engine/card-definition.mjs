import { isPermanentActiveFaceUp, storedSurfaces } from '../card-rules/surfaces.mjs'
import { hasLostAllAbilities } from '../rules-characteristics.mjs'
import { cardTypesIn } from './filters.mjs'
import { manaValueOf, spellFaceKind } from '../faces/spell-faces.mjs'
import { isModalPermanentBack } from '../faces/modal-faces.mjs'
import { getCardSpellDefinition } from '../card-rules.mjs'
// The unified card definition (docs/effect-engine-design.md, "Later: a unified
// definition schema"): what `generated/data/` stores for a card.
//
//   { abilities: [...],            abilities of the card as a whole
//     faces: [{ abilities: [...] }, ...],
//     properties: {...},           what isn't an ability yet
//     activatedProperties: {...}, triggers, textFacts }
//
// Each ability has a `kind`: `spell`, `adventure` and `land` on a face;
// `activated`, `triggered`, `static`, `replacement` and `keyword` on the card.
// A rule-modifying static is `{ kind: 'static', rule: name }`. A triggered
// ability has `event` (`type` and its filters), `requires` (the other conditions
// on the event), `zones` (where else it triggers from), `target`, `condition`
// (its intervening "if") and `effect`. An activated ability has `restrictions`
// (when and from where it can be activated), `cost`, `target`, `mana` (what marks
// it as a mana ability and the choice of mana) and `effect` beside its `body`,
// which holds the fields particular to its form. A land ability has `productions`,
// one entry per mana ability (`produces` and what differs from the default), its
// `activated` abilities and its `triggers` and `trigger` in those kinds' forms,
// `entry` and `onEntry` (how it enters and what happens as it does) and `rules`
// (its rule-modifying flags), beside its `body`. A spell or adventure has `cost`,
// `castOptions` (the costs and values of the ways to cast it), `target`, `effect`,
// `effects` (what the ways to cast it add or replace), `face` (which half, door or
// adventure it is), `permanent` (what it is and how it enters as a permanent),
// `statics` (what that permanent changes) and `traits` (keyword properties of the
// spell itself) beside its `body`.
// A continuous effect is a `static` ability with `affects`, `layer`, `operation`,
// `when`, `condition`, `duration`, `filter` (which of the affected objects) and
// `source` (what its source must have). A replacement effect has `event`, `requires`,
// `affects`, `operation`, `condition` and `addAmount`. Once a permanent's effects are
// collected they take the flat form of the effects spells create during play.
// A keyword ability has `name`, `zone`, `amount`, the activated groups, `search` and
// (for Equip) `attached`, what it does to the permanent it is attached to; Exhaust
// has `variants`, one per ability. Otherwise an
// ability's `body` is the form its kind had before the schema; each family's body
// moves to schema elements in its own batch.
//
// `toUnifiedDefinition` is the conversion the generator applies to the merged
// surfaces, and `surfacesFromDefinition` gives the rules code those surfaces
// back for the families that have not moved yet.

const lowerFirst = (text) => text[0].toLowerCase() + text.slice(1)
const upperFirst = (text) => text[0].toUpperCase() + text.slice(1)

// The flat fields of a trigger's target, by their name in `target`.
const TARGET_FIELDS = { optional: 'optionalTarget', multiple: 'multipleTargets', max: 'maxTargets', min: 'minimumTargets',
  singleGraveyard: 'singleGraveyard', excludeSource: 'excludeSourceCard', excludeSourceFromTarget: 'excludeSourceFromTarget',
  graveyardFilter: 'graveyardTargetFilter', graveyardController: 'graveyardTargetController' }
const TARGET_NAMES = Object.fromEntries(Object.entries(TARGET_FIELDS).map(([name, field]) => [field, name]))
const ZONE_FIELDS = { graveyard: 'triggerFromGraveyard', exile: 'triggerFromExile', hand: 'triggerFromHand',
  stack: 'triggerFromStack', any: 'triggerFromAnyZone',
  // B28: a commander's ability that works from the command zone (eminence, 'if this is in the command zone').
  command: 'triggerFromCommand' }
const ZONE_NAMES = Object.fromEntries(Object.entries(ZONE_FIELDS).map(([zone, field]) => [field, zone]))

// A trigger in schema form, from the flat form rules code writes triggers in:
// `eventType` and `filterX` become `event`, `requiresX` `requires`,
// `triggerFromX` `zones`, the target fields `target`, `interveningIf`
// `condition` and `instructions` `effect`. A trigger already in schema form, or
// an engine trigger ({ when, program }), comes back unchanged.
export function normalizeTrigger(trigger) {
  if (!trigger || trigger.event || trigger.eventType === undefined) return trigger
  const event = { type: trigger.eventType }
  const requires = {}
  const target = {}
  const zones = []
  const rest = {}
  for (const [field, value] of Object.entries(trigger)) {
    if (field === 'eventType') continue
    if (/^filter[A-Z]/.test(field)) event[lowerFirst(field.slice(6))] = value
    else if (/^requires[A-Z]/.test(field)) requires[lowerFirst(field.slice(8))] = value
    else if (ZONE_NAMES[field] && value === true) zones.push(ZONE_NAMES[field])
    else if (TARGET_NAMES[field]) target[TARGET_NAMES[field]] = value
    else if (/^target[A-Z]/.test(field)) target[lowerFirst(field.slice(6))] = value
    else if (field === 'interveningIf') rest.condition = value
    else if (field === 'instructions') rest.effect = value
    else rest[field] = value
  }
  return { ...rest, event, requires, target, zones }
}

// Whether a trigger in schema form triggers from a zone other than the battlefield.
export function triggersFromZone(trigger, zone) {
  return trigger.zones?.includes(zone) === true || trigger.zones?.includes('any') === true
}

// The flat form of a trigger in schema form.
export function flattenTrigger({ event, requires, target, zones, condition, effect, ...rest }) {
  const { type, ...filters } = event
  return {
    eventType: type,
    ...Object.fromEntries(Object.entries(filters).map(([name, value]) => [`filter${upperFirst(name)}`, value])),
    ...Object.fromEntries(Object.entries(requires ?? {}).map(([name, value]) => [`requires${upperFirst(name)}`, value])),
    ...Object.fromEntries(Object.entries(target ?? {}).map(([name, value]) =>
      [TARGET_FIELDS[name] ?? `target${upperFirst(name)}`, value])),
    ...Object.fromEntries((zones ?? []).map((zone) => [ZONE_FIELDS[zone], true])),
    ...(condition !== undefined ? { interveningIf: condition } : {}),
    ...(effect !== undefined ? { instructions: effect } : {}),
    ...rest,
  }
}

function storedTrigger(body) {
  const trigger = normalizeTrigger(body)
  if (!trigger.event) return { kind: 'triggered', body }
  const { requires, target, zones, ...rest } = trigger
  return { kind: 'triggered', ...rest, ...(Object.keys(requires).length > 0 ? { requires } : {}),
    ...(Object.keys(target).length > 0 ? { target } : {}), ...(zones.length > 0 ? { zones } : {}) }
}

// The flat fields of an activated ability's restrictions, by their name in
// `restrictions`.
const RESTRICTION_FIELDS = { zone: 'activationZone', condition: 'activationCondition', sorcerySpeed: 'sorcerySpeed',
  timing: 'timing', combatOnly: 'combatOnly', upkeepOnly: 'upkeepOnly', yourTurnOnly: 'yourTurnOnly',
  oncePerTurn: 'oncePerTurn', oncePerObject: 'oncePerObject', anyPlayer: 'anyPlayerMayActivate', opponentsOnly: 'opponentsOnlyMayActivate',
  onlyEnchantedCreatureController: 'onlyEnchantedCreatureController', witheringWispsSnowSwampLimit: 'witheringWispsSnowSwampLimit', cantBeCopied: 'cantBeCopied', requireSuspended: 'requireSuspended',
  // KA6: an exhaust ability (702.177a: activate only once; it counts as an exhaust ability).
  exhaust: 'exhaustAbility',
  minimumSourceCounters: 'minimumSourceCounterCount', beforeBlockers: 'beforeBlockersDeclared',
  controlledSinceTurnStart: 'sourceControlledSinceMostRecentTurnStart', creatureSource: 'requiresCreatureSource',
  noncreatureSource: 'requiresNoncreatureSource',
  defendingPlayerControlsSnowLand: 'requiresDefendingPlayerControlsSnowLand',
  noSpellCastThisTurn: 'requiresNoSpellCastThisTurn', controllerTurn: 'requiresControllerTurn',
  noncreatureSpellCastThisTurn: 'requiresNoncreatureSpellCastThisTurn',
  sourceCounterType: 'requiresSourceCounterType', sourceCounterAtLeast: 'requiresSourceCounterAtLeast',
  sagaGrant: 'requiresSagaGrant',
  // An imported ability's restrictions (engine/activation-restrictions.mjs).
  activation: 'activationRestriction' }
// The flat fields of an activated ability's costs, by their name in `cost`.
const COST_FIELDS = { mana: 'manaCost', manaX: 'manaCostX', xMultiplier: 'manaCostXMultiplier', xColor: 'manaCostXColor', xCostMultiplier:
  'xCostMultiplier', minimumX: 'minimumX', hybridMana: 'hybridManaSymbols', phyrexianHybridMana:
  'phyrexianHybridMana', tap: 'tapCost', tapSource: 'tapSource', sacrificeSource: 'sacrificeSource',
  exileSource: 'exileSource', discardSource: 'discardSource', revealSource: 'revealSource', unattachSource: 'unattachSource', putSourceOnLibraryBottom: 'putSourceOnLibraryBottom', life:
  'lifeCost', energy: 'energyCost', loyalty: 'loyaltyCost', additionalPermanent:
  'additionalPermanentCost', allowSourceAsAdditional: 'allowSourceAdditionalCost', removeCounter:
  'removeCounterCost', removeAllCounters: 'removeAllCountersCost', removeAnyCounters:
  'removeAnyCountersCost', addCounter: 'addCounterCost', sourceCounter: 'sourceCounterCost',
  removeCountersFromSecondTarget: 'removeCountersFromSecondTargetCost', removeCounterFromSecondTarget:
  'removeCounterFromSecondTargetCost', discardCount: 'discardCostCount', discardFilter:
  'discardCostFilter', randomDiscardCount: 'randomDiscardCostCount', discardHand: 'discardHandCost',
  discardLastDrawn: 'discardLastDrawnCardCost', exileTopCards: 'exileTopCardsCost', millTopCard:
  'millTopCardCost', revealTwoSameColor: 'revealTwoSameColorCardsCost', exileSpellYouControl:
  'exileSpellYouControlCost', graveyardCount: 'graveyardCostCount', graveyardFilter:
  'graveyardCostFilter', graveyardTotalManaValue: 'graveyardCostTotalManaValue', linkGraveyardCards:
  'linkGraveyardCostCardsToSource', sacrificeLand: 'sacrificeLandCost', sacrificeBasicLand:
  'sacrificeBasicLandCost', reductionPerLegendary: 'genericCostReductionPerLegendary', reductionPerDomain:
  'genericCostReductionPerDomain', increasePerHandCard: 'genericCostIncreasePerHandCard',
  reductionPerArtifact: 'genericCostReductionPerArtifact', reductionPerIsland:
  'genericCostReductionPerIsland', reductionPerAdditionalPermanent:
  'genericCostReductionPerAdditionalPermanentCost', reductionIfSpacecraftAttacked:
  'genericCostReductionIfSpacecraftAttackedThisTurn', reductionPerSourceCounter:
  'genericCostReductionPerSourceCounter', reductionOnYourTurn: 'genericCostReductionOnYourTurn',
  removeTimeCounters: 'removeTimeCountersCost', exileLandCard: 'exileLandCardCost', sacrificeDesert: 'sacrificeDesertCost',
  energyX: 'energyCostX', loyaltyX: 'loyaltyCostX', lifeByCommanderColorIdentity: 'lifeCostByCommanderColorIdentity', reductionPerRadCounter: 'genericCostReductionPerRadCounter',
  // O10H: "This ability costs {1} less to activate for each <counted thing>" (a quantity).
  reductionCount: 'genericCostReductionCount',
  // B11: general cost reductions on an activated ability.
  reductions: 'costReductions',
  reductionIfAllTargetsYouControl: 'reductionIfAllTargetsYouControl',
  reductionPerEquipment: 'genericCostReductionPerEquipment', reductionPerCreatureSubtype: 'genericCostReductionPerCreatureSubtype', reductionPerSourcePower: 'genericCostReductionPerSourcePower', genericPerPlusOneCounter: 'genericPerPlusOneCounter',
  genericPerSleightCounter: 'genericPerSleightCounter', manaCostFromEnchantedCreature: 'manaCostFromEnchantedCreature',
  waterbendDiscount: 'waterbendManaDiscount', untapSource: 'untapSource',
  // CW3: "Exert this creature" (701.43a).
  exert: 'exertCost', returnSourceToHand: 'returnSourceToHand',
  exileGrantedEquipment: 'exileGrantedEquipmentSource', sacrificeGrantedEquipment: 'sacrificeGrantedEquipmentSource', unattachEquipment: 'unattachEquipmentSource',
  returnEquipmentToHand: 'returnEquipmentSourceToHand',
  manaOptions: 'manaCosts', sacrificeCreature: 'sacrificeCreatureAsCost', sacrificeArtifact: 'sacrificeArtifactAsCost',
  sacrificeNonlandPermanent: 'sacrificeNonlandPermanentAsCost', discardCard: 'discardCardAsCost',
  reductionIfHandSizeAtMost: 'genericCostReductionIfHandSizeAtMost', reductionIfMonarch: 'genericCostReductionIfMonarch',
  reductionPerTargetPower: 'genericCostReductionPerTargetPower', reductionPerTargetColor: 'genericCostReductionPerTargetColor',
  reductionForColorlessTarget: 'genericCostReductionForColorlessTarget',
  reductionPerTargetPlusOneCounter: 'genericCostReductionPerTargetPlusOneCounter',
  // Shared cost parts (server/engine/costs.mjs), paid with `costPayments`.
  parts: 'costParts' }
// The flat fields of an activated ability's targets, by their name in `target`.
const ACTIVATED_TARGET_FIELDS = { restriction: 'targetRestriction', toughnessAtLeast: 'targetToughnessAtLeast', filter: 'targetFilter', kind: 'targetKind', controller: 'targetController', power: 'targetPower',
  manaValueAtMost: 'targetManaValueAtMost', count: 'targetCount', stackFilter: 'targetStackFilter',
  powerAtLeast: 'targetPowerAtLeast', keyword: 'targetKeyword', toughness: 'targetToughness', groups:
  'targetGroups', mustBeAttacking: 'targetMustBeAttacking', subtypes: 'targetSubtypes', noncreature:
  'targetNoncreature', artifact: 'targetArtifact', subtype: 'targetSubtype', playerChoice:
  'targetPlayerChoice', excludedSubtype: 'targetExcludedSubtype', powerMax: 'targetPowerMax', legendary:
  'targetLegendary', mustBeBlocking: 'targetMustBeBlocking', owner: 'targetOwner',
  mustBeAttackingOrBlocking: 'targetMustBeAttackingOrBlocking', mustHaveActivatedTapAbility:
  'targetMustHaveActivatedTapAbility', mustBeSnow: 'targetMustBeSnow', mustBeNonSnow:
  'targetMustBeNonSnow', mustBeBasic: 'targetMustBeBasic', powerEqualsX: 'targetPowerEqualsX', nonblack:
  'targetNonblack', nonToken: 'targetNonToken', manaValueEqualsX: 'targetManaValueEqualsX', flying:
  'targetFlying', powerAtMostX: 'targetPowerAtMostX', stackController: 'targetStackController',
  mustNotHaveFlying: 'targetMustNotHaveFlying', mustBlockAttachedCreature:
  'targetMustBlockAttachedCreature', stackManaValueXMultiplier: 'targetStackManaValueXMultiplier',
  powerAtMostIslandCount: 'targetPowerAtMostIslandCount', controlledSinceTurnStart:
  'targetControlledSinceTurnStart', seatExcludingSourceOwner: 'targetSeatExcludingSourceOwner', notSource:
  'targetNotSource', keywordByMode: 'targetKeywordByMode', mustHaveDamagedControllerThisTurn:
  'targetMustHaveDamagedControllerThisTurn', powerAtMost: 'targetPowerAtMost', excludesSource:
  'targetExcludesSource', mustBeOther: 'targetMustBeOther', mustBeAttackingController:
  'targetMustBeAttackingController', enteredThisTurn: 'targetEnteredThisTurn', commander:
  'targetCommander', colorless: 'targetColorless', attackedThisTurn: 'targetAttackedThisTurn',
  seatController: 'targetSeatController', mustHavePreparedKeyword: 'targetMustHavePreparedKeyword',
  mustBlockSourceCreature: 'targetMustBlockSourceCreature', hasAnyCounter: 'targetHasAnyCounter',
  multiple: 'multipleTargets', multipleBySubtype: 'multipleTargetsBySubtype', sharePermanentType:
  'targetsSharePermanentType', shareCreatureType: 'targetsShareCreatureType', optional: 'optionalTarget',
  optionalGraveyard: 'optionalGraveyardTarget', max: 'maxTargets', min: 'minTargets', excludeSource:
  'excludeSourceFromTarget', additionalDamage: 'additionalDamageTarget', graveyardFilter:
  'graveyardTargetFilter', graveyardController: 'graveyardTargetController',
  graveyardMaxManaValueFromAdditionalCost: 'graveyardTargetMaximumManaValueFromAdditionalPermanentCost',
  opponentChooses: 'opponentChoosesTarget', opponentChoiceFilter: 'opponentChoiceFilter',
  opponentChoiceFromFirstTargetController: 'opponentChoiceFromFirstTargetController',
  opponentChoosesRedirect: 'opponentChoosesRedirectTarget',
  opponentChoosesCreature: 'opponentChoosesCreatureTarget', secondFilter: 'secondTargetFilter',
  secondController: 'secondTargetController', secondOptional: 'secondTargetOptional', secondIsCost:
  'secondTargetIsCost', secondCanMatchTarget: 'secondTargetCanMatchTarget', secondMustDiffer:
  'secondTargetMustDiffer', secondMustBeBlocking: 'secondTargetMustBeBlocking', secondIfGraveyardCreature:
  'secondTargetIfGraveyardCreature' }
const ACTIVATED_MANA_FIELDS = { ability: 'manaAbility', choice: 'manaChoice', choiceColors: 'manaChoiceColors',
  choiceCount: 'manaChoiceCount', restriction: 'manaRestriction' }
const ACTIVATED_GROUPS = { restrictions: RESTRICTION_FIELDS, cost: COST_FIELDS, target: ACTIVATED_TARGET_FIELDS,
  mana: ACTIVATED_MANA_FIELDS }
const ACTIVATED_NAMES = Object.fromEntries(Object.entries(ACTIVATED_GROUPS).flatMap(([group, fields]) =>
  Object.entries(fields).map(([name, field]) => [field, [group, name]])))

// An activated ability in schema form, from the flat form: its restrictions,
// costs, targets and mana fields move to `restrictions`, `cost`, `target` and
// `mana`, and `instructions` becomes `effect`. One already in schema form comes
// back unchanged.
export function normalizeActivated(ability) {
  if (!ability || typeof ability !== 'object' || ability.restrictions) return ability
  const normalized = { restrictions: {}, cost: {}, target: {}, mana: {} }
  for (const [field, value] of Object.entries(ability)) {
    const place = ACTIVATED_NAMES[field]
    if (place) normalized[place[0]][place[1]] = value
    else normalized[field === 'instructions' ? 'effect' : field] = value
  }
  if (ability.activationXFromLinkedExiledMv === true) normalized.activationXFromLinkedExiledMv = true
  if (ability.revealSource === true) normalized.revealSource = true
  return normalized
}

// The flat form of an activated ability in schema form.
export function flattenActivated({ restrictions, cost, target, mana, effect, ...rest }) {
  const flat = { ...rest, ...(effect !== undefined ? { instructions: effect } : {}) }
  for (const [group, values] of Object.entries({ restrictions, cost, target, mana })) {
    for (const [name, value] of Object.entries(values ?? {})) flat[ACTIVATED_GROUPS[group][name]] = value
  }
  return flat
}

function storedActivated(kind, ability) {
  const { restrictions, cost, target, mana, effect, ...body } = normalizeActivated(ability)
  const filled = Object.entries({ restrictions, cost, target, mana }).filter(([, values]) => Object.keys(values).length > 0)
  return { kind, ...Object.fromEntries(filled), ...(effect !== undefined ? { effect } : {}), body }
}

// A land's mana productions: `manaProductions` and the arrays parallel to it, by
// the name of each array's entry in a production (`manaProductionX`).
const PRODUCTION_FIELDS = { cost: 'Costs', costAlternatives: 'CostAlternatives', choice: 'Choices', rhysticPayment:
  'RhysticPayments', requiresEmptyManaPool: 'RequiresEmptyManaPools', lifeCost: 'LifeCosts', damage:
  'Damages', damageIfNoSubtype: 'DamageIfNoSubtypes', nextBirdGetsCounter: 'NextBirdGetsCounters',
  sacrificeSource: 'SacrificeSources', removeChargeCounter: 'RemoveChargeCounters',
  removeDepletionCounter: 'RemoveDepletionCounters', removeMiningCounter: 'RemoveMiningCounters',
  sacrificeWhenNoDepletionCounters: 'SacrificeWhenNoDepletionCounters', sacrificeWhenNoMiningCounters:
  'SacrificeWhenNoMiningCounters', addDepletionCounter: 'AddsDepletionCounters', addHatchlingCounter:
  'AddsHatchlingCounters', skipNextUntap: 'SkipNextUntaps', excludeSourceLand: 'ExcludeSourceLands',
  tapCost: 'TapCosts', requiresSubtypes: 'RequiresSubtypes', requiresLandCount: 'RequiresLandCounts',
  requiresArtifactCount: 'RequiresArtifactCounts', requiresEntryTurnOrBasic: 'RequiresEntryTurnOrBasic',
  requiresEntryTurn: 'RequiresEntryTurn', tapCreatureForMana: 'TapCreatureCosts', perLandSubtype:
  'PerLandSubtypes', spellRestriction: 'SpellRestrictions', anyTypeFromControlledLand:
  'AnyTypeFromControlledLand', anyColorFromOpponentLand: 'AnyColorFromOpponentLand',
  anyColorAmongLegendaryCreatureCardsInGraveyard: 'AnyColorAmongLegendaryCreatureCardsInGraveyard',
  anyColorAmongExiledCards: 'AnyColorAmongExiledCards', anyColorAmongControlledGates:
  'AnyColorAmongControlledGates', anyColorAmongLegendaryPermanents: 'AnyColorAmongLegendaryPermanents',
  commanderColorIdentity: 'CommanderColorIdentities', anyTypeAmongControlledGates:
  'AnyTypeAmongControlledGates', scaling: 'Scalings', spendEffect: 'SpendEffects', sacrificeXSubtype:
  'SacrificeXSubtypes', amountX: 'AmountXs', exertSource: 'Exerts', removeStorageCountersX:
  'RemoveStorageCountersXs', lifeGainX: 'LifeGainXs', requiresLuckCounter: 'RequiresLuckCounters',
  requiresNoLuckCounter: 'RequiresNoLuckCounters', linkedExileCardCondition: 'LinkedExileCardConditions',
  urzaTronOutputCount: 'UrzaTronOutputCounts', energyCost: 'EnergyCosts', opponentLifeGain:
  'OpponentLifeGainAmounts', exileGraveyardCardCount: 'ExileGraveyardCardCounts',
  requiresNoSummoningSickness: 'RequiresNoSummoningSickness', sacrificeCreatureForMana:
  'SacrificeCreatureCosts', sacrificeSubtypeForMana: 'SacrificeSubtypeCosts', requiresMaxSpeed:
  'RequiresMaxSpeed', landPlayCondition: 'LandPlayConditions', activationCondition: 'ActivationConditions' }
// The entries that hold a value; the others are flags, false unless set.
const PRODUCTION_VALUES = new Set(['cost', 'costAlternatives', 'choice', 'rhysticPayment', 'lifeCost', 'damage', 'damageIfNoSubtype',
  'requiresSubtypes', 'requiresLandCount', 'requiresArtifactCount', 'perLandSubtype', 'spellRestriction',
  'scaling', 'spendEffect', 'sacrificeXSubtype', 'linkedExileCardCondition', 'urzaTronOutputCount',
  'energyCost', 'opponentLifeGain', 'exileGraveyardCardCount', 'sacrificeSubtypeForMana',
  'landPlayCondition', 'activationCondition'])
const LAND_MANA_FIELDS = { producesChosenColor: 'manaProductionChosenColor',
  producesCircledColors: 'manaProductionCircledColors',
  chosenColorFixedColor: 'manaProductionChosenColorFixedColor', requiresSagaGrant: 'manaProductionRequiresSagaGrant' }
const PRODUCTION_NAMES = Object.fromEntries(Object.entries(PRODUCTION_FIELDS).map(([name, field]) =>
  [`manaProduction${field}`, name]))
const LAND_MANA_NAMES = Object.fromEntries(Object.entries(LAND_MANA_FIELDS).map(([name, field]) => [field, name]))

// Flags of land rules that change the rules of the game, stored by name in `rules`.
const LAND_RULE_FLAGS = new Set([
  'mayChooseNotToUntap', 'doesNotUntapWithDepletionCounter', 'doesNotUntapDuringUntap',
  'branchFaceUpMana', 'grantsAnyColorManaToOtherCavesAtLifeCost',
  'prohibitsControllerCreaturesAttacking', 'preventsAllDamageToController',
  'preventsAttackIfAttackedLastTurn', 'replacesOpponentDiscardWithRevealAndLibraryTop',
  'prohibitsChosenNameNonManaAbilityActivation', 'grantsColorlessManaToChosenNameLands',
  'everyNonbasicLandType', 'rainbowValeEndStepTransfer', 'cantBeBlocked', 'grantsTabernacleUpkeep',
  'grantsAnyColorManaToControlledLandsAtSix', 'gatesEnterUntapped', 'mayhemLandPlay',
  'returnDuringNextUntap',
])
// What a land does as it enters, by name in `onEntry`.
const LAND_ENTRY_FIELDS = {
  chooseColor: 'chooseColorOnEntry', chooseColorExcluding: 'chooseColorExcluding', chooseCreatureType:
  'chooseCreatureTypeOnEntry', chooseCreatureTypeOptions: 'chooseCreatureTypeOptions',
  chooseBasicLandType: 'chooseBasicLandTypeOnEntry', sacrificeTwoUntappedLands:
  'sacrificeTwoUntappedLandsOnEntry', sacrificeUntappedMountain: 'sacrificeUntappedMountainOnEntry',
  sacrificeUntappedIsland: 'sacrificeUntappedIslandOnEntry', sacrificeForest:
  'sacrificeForestOnEntry', sacrificePlains: 'sacrificePlainsOnEntry', sacrificeSwamp:
  'sacrificeSwampOnEntry', sacrificeOtherSameNamePermanents:
  'sacrificeOtherSameNamePermanentsOnEntry', openingHandLuckCounter: 'openingHandLuckCounterEntry',
  startsEngines: 'startsEngines',
}
const LAND_ENTRY_NAMES = Object.fromEntries(Object.entries(LAND_ENTRY_FIELDS).map(([name, field]) => [field, name]))

// Whether land rules, in either form, have a rule-modifying flag.
export function landHasRule(land, rule) {
  return land?.[rule] === true || land?.rules?.includes(rule) === true
}

// Land rules in schema form, from the flat form. `productions` has one entry per
// mana production, holding only what differs from the default (a production taps
// the land unless `tapCost` is false). `invalidProductions` marks parallel arrays
// that don't match `manaProductions`. Land rules already in schema form come back
// unchanged.
export function normalizeLand(land) {
  if (!land || typeof land !== 'object' || land.rules) return land
  const normalized = { rules: [], onEntry: {} }
  const lists = {}
  for (const [field, value] of Object.entries(land)) {
    if (field === 'manaProductions') continue
    if (PRODUCTION_NAMES[field]) lists[PRODUCTION_NAMES[field]] = value
    else if (LAND_RULE_FLAGS.has(field) && value === true) normalized.rules.push(field)
    else if (LAND_ENTRY_NAMES[field]) normalized.onEntry[LAND_ENTRY_NAMES[field]] = value
    else normalized[LAND_MANA_NAMES[field] ?? field] = value
  }
  if (!Array.isArray(land.manaProductions)) return normalized
  normalized.productions = land.manaProductions.map((produces, index) => {
    const production = { produces }
    for (const [name, list] of Object.entries(lists)) {
      const value = Array.isArray(list) ? list[index] : undefined
      if (value === undefined || value === null) continue
      if (name === 'tapCost' ? value === true : value === false) continue
      production[name] = value
    }
    return production
  })
  if (Object.values(lists).some((list) => list !== undefined
    && (!Array.isArray(list) || list.length !== land.manaProductions.length))) normalized.invalidProductions = true
  return normalized
}

// The flat form of land rules in schema form, with every parallel array filled.
export function flattenLand({ productions, invalidProductions: _invalid, rules, onEntry, ...rest }) {
  const flat = {}
  for (const [name, value] of Object.entries(rest)) flat[LAND_MANA_FIELDS[name] ?? name] = value
  for (const rule of rules ?? []) flat[rule] = true
  for (const [name, value] of Object.entries(onEntry ?? {})) flat[LAND_ENTRY_FIELDS[name]] = value
  if (!productions) return flat
  flat.manaProductions = productions.map((production) => production.produces)
  if (productions.length === 0) return flat
  for (const [name, field] of Object.entries(PRODUCTION_FIELDS)) {
    const fallback = name === 'tapCost' ? true : PRODUCTION_VALUES.has(name) ? null : false
    flat[`manaProduction${field}`] = productions.map((production) => production[name] ?? fallback)
  }
  return flat
}

function storedLand(land) {
  const { productions, invalidProductions: _invalid, rules, onEntry, entry, activatedAbilities, triggeredAbilities,
    triggeredAbility, ...body } = normalizeLand(land)
  return {
    kind: 'land',
    ...(entry !== undefined ? { entry } : {}),
    ...(Object.keys(onEntry).length > 0 ? { onEntry } : {}),
    ...(rules.length > 0 ? { rules } : {}),
    ...(productions ? { productions } : {}),
    ...(activatedAbilities ? { activated: activatedAbilities.map((ability) => storedActivated('activated', ability)) } : {}),
    ...(triggeredAbilities ? { triggers: triggeredAbilities.map(storedTrigger) } : {}),
    ...(triggeredAbility ? { trigger: storedTrigger(triggeredAbility) } : {}),
    body,
  }
}

const flatStoredActivated = ({ kind: _kind, body, ...schema }) => flattenActivated({ ...body, ...schema })
const flatStoredTrigger = ({ kind: _kind, body, ...trigger }) => body ?? flattenTrigger(trigger)

function flatStoredLand({ kind: _kind, activated, triggers, trigger, body, ...schema }) {
  return {
    ...flattenLand({ ...body, ...schema }),
    ...(activated ? { activatedAbilities: activated.map(flatStoredActivated) } : {}),
    ...(triggers ? { triggeredAbilities: triggers.map(flatStoredTrigger) } : {}),
    ...(trigger ? { triggeredAbility: flatStoredTrigger(trigger) } : {}),
  }
}

// A spell's flat fields, by their name in each of its groups.
const SPELL_GROUPS = {
  cost: { mana: 'manaCost', noMana: 'noManaCost', x: 'variableManaCost', xMultiplier:
  'variableManaCostMultiplier', xColor: 'variableManaCostColor', hybridMana: 'hybridManaSymbols', phyrexianMana: 'phyrexianManaSymbols',
  compleated: 'compleated', affinityFor: 'affinityFor', reductionPerAttackingCreature:
  'genericCostReductionPerAttackingCreature', reductionByHistoricPermanentManaValue:
  'genericCostReductionByHistoricPermanentManaValue', additionalSacrifice: 'additionalSacrificeCost',
  // Cost parts (engine/costs.mjs): always paid, and "X or Y".
  additional: 'additionalCosts', additionalChoice: 'additionalCostChoices',
  // "This spell costs {N} less/more to cast ..." (engine/costs.mjs).
  reductions: 'costReductions', increases: 'costIncreases',
  // "You may pay ... rather than pay this spell's mana cost".
  alternatives: 'alternativeCosts',
  // Optional costs ("Kicker {2}{R}"): `{ id, parts }`.
  optional: 'optionalCosts' },
  target: { kind: 'targetKind', controller: 'targetController', aftermathKind: 'aftermathTargetKind',
    // SN5: an Aura's permanent target kind ('artifact', 'artifactOrCreature').
    permanentFilter: 'targetPermanentFilter',
    // AU1: what an Aura may enchant, as a filter.
    permanentWhere: 'targetPermanentWhere' },
  effects: { kicker: 'kickerInstructions', multikicker: 'multikickerInstructions', bargain: 'bargainInstructions', overload: 'overloadInstructions', aftermath: 'aftermathInstructions', cleave: 'cleaveInstructions', 
    fuse: 'fuseInstructions' },
  face: { split: 'splitSpell', splitIndex: 'splitFaceIndex', aftermath: 'aftermathSpell', room: 'roomSpell', roomDoor: 'roomDoorIndex',
    adventure: 'adventureSpell', adventureManaValue: 'adventureManaValue', adventureColors:
    'adventureColors' },
  permanent: { type: 'permanentType', aura: 'aura', entersTapped: 'entersTapped', turnedFaceUpCounters: 'turnedFaceUpCounters', entersPrepared: 'entersPrepared', entryCounters: 'entryCounters', entryRemoveAllCounters: 'entryRemoveAllCounters',
    entryCounterFromX: 'entryCounterFromX', entryCounterFromChosenTypeCreatureCount:
    'entryCounterFromChosenTypeCreatureCount', entryCounterFromGreatestCreatureCount:
    'entryCounterFromGreatestCreatureCount', entryCounterPerMultikicker: 'entryCounterPerMultikicker',
    chargeCountersFromX: 'chargeCountersFromX', chargeCountersFromLifeTotal:
    'chargeCountersFromLifeTotal', amplify: 'amplify', modular: 'modular', graft: 'graft', devour:
    'devour', devourFilter: 'devourFilter', devourX: 'devourX', tribute: 'tribute', ravenous: 'ravenous', riot: 'riot', backup: 'backup', livingWeapon:
    'livingWeapon', forMirrodin: 'forMirrodin', sunburst: 'sunburst', prototypePower: 'prototypePower',
    prototypeToughness: 'prototypeToughness', prototypeColors: 'prototypeColors',
    moxDiamondEntryReplacement: 'moxDiamondEntryReplacement',
    // P6.3E: entry replacement, commander tax, and graveyard-Aura fields.
    exileIfNotCastOrNoManaSpent: 'exileIfNotCastOrNoManaSpent',
    entersUnderOpponentControl: 'entersUnderOpponentControl',
    commanderTaxPaidWithLife: 'commanderTaxPaidWithLife',
    enchantGraveyardCard: 'enchantGraveyardCard',
    // P6.4C: Neverwinter Hydra & Sin, Unending Cataclysm.
    entryCountersFromRollX: 'entryCountersFromRollX',
    entryRemoveAllCountersChoice: 'entryRemoveAllCountersChoice',
    // P6.4A: Murktide Regent & Nine-Lives Familiar cast entry counters.
    delveInstantSorceryCounters: 'delveInstantSorceryCounters',
    entryCountersIfCast: 'entryCountersIfCast',
    // P6.4D: Mangara's Equity, Apex Observatory, Curse of Leeches.
    chooseColorFromList: 'chooseColorFromList',
    chooseCraftSharedCardType: 'chooseCraftSharedCardType',
    transformAttachToPlayer: 'transformAttachToPlayer',
    // P6.4E: Blaster Hulk, Emblazoned Golem, Dralnu's Pet, Firestorm Phoenix.
    reduceGenericByEnergyPaidOrLostThisTurn: 'reduceGenericByEnergyPaidOrLostThisTurn',
    kickerXDistinctColoredMana: 'kickerXDistinctColoredMana',
    entryFlyingAndCountersFromDiscardedKickerMv: 'entryFlyingAndCountersFromDiscardedKickerMv',
    firestormPhoenixDiesReplacement: 'firestormPhoenixDiesReplacement',
    additionalChooseCreatureTypeCost: 'additionalChooseCreatureTypeCost',
    entersCountersFromWebSlingingMv: 'entersCountersFromWebSlingingMv' },
  statics: { doesNotUntap: 'doesNotUntapDuringUntapStep', mayChooseNotToUntap: 'mayChooseNotToUntap', skipUntapStep: 'skipUntapStep',
    skipTurnToUntap: 'skipTurnToUntap',
    untapDuringEachOtherPlayersUntapStep: 'untapDuringEachOtherPlayersUntapStep', untapRestriction:
    'untapRestriction', preventsLegendaryCreaturesUntapping: 'preventsLegendaryCreaturesUntapping',
    entersLegendaryCreaturesTapped: 'entersLegendaryCreaturesTapped', additionalLandPlays:
    'additionalLandPlays', additionalLandPlaysAtCounterThreshold:
    'additionalLandPlaysAtCounterThreshold' },
  traits: { rebound: 'rebound', cantBeCountered: 'cantBeCountered', castCheck: 'castCheck', cantBeCounteredCondition: 'cantBeCounteredCondition', convokeCounterTrigger: 'convokeCounterTrigger',
    // "Cast this spell only if ..." and "... as though it had flash if ..." (SC1); A8A: X bounds (`xMin`, `xMax`).
    castCondition: 'castCondition', flashCondition: 'flashCondition', xMin: 'xMin', xMax: 'xMax',
    // A12: "Kicker {X}" (rules-casting reads it with the paid kicker); "This spell can't be copied".
    kickerX: 'kickerX', cantBeCopied: 'cantBeCopied',
    // KC5 / B1: "... as though it had flash if you pay {N} more / by <cost parts>", or flash with cleanup sacrifice.
    flashCost: 'flashCost', flashCostParts: 'flashCostParts', flashSacrificeAtCleanup: 'flashSacrificeAtCleanup',
    // B17: "... as though it had flash if it targets <a permanent>".
    flashIfTargets: 'flashIfTargets',
    // P6.3A: casting keywords & alternate costs traits.
    kickedSplitSecond: 'kickedSplitSecond',
    kickedDivideAmount: 'kickedDivideAmount',
    kickedAnyTarget: 'kickedAnyTarget',
    selfStackTargetTax: 'selfStackTargetTax',
    conditionalCascade: 'conditionalCascade',
    delveLinked: 'delveLinked',
    treasureOnlyAlternativeMana: 'treasureOnlyAlternativeMana',
    spliceTwoTargets: 'spliceTwoTargets',
    // P6.3E: per-extra-target cost (Fireball) & collect-evidence-from-targets (Urgent Necropsy).
    perExtraTargetManaCost: 'perExtraTargetManaCost',
    collectEvidenceFromTargets: 'collectEvidenceFromTargets',
    // P6.3F: spell/permanent traits.
    spendOnlyBasicLandMana: 'spendOnlyBasicLandMana',
    castWhileSearching: 'castWhileSearching',
    // P6.4D: Fatal Lore (opponent chooses mode).
    opponentChoosesMode: 'opponentChoosesMode',
    // P6.5A: Dazzling Beauty, Lethal Exploit, All Hallow's Eve.
    castOnlyDuringDeclareBlockers: 'castOnlyDuringDeclareBlockers',
    snapshotModifiedCreaturesAtCast: 'snapshotModifiedCreaturesAtCast',
    p65aExileSelfWithScreamCounters: 'p65aExileSelfWithScreamCounters',
    // P6.5E: Mandate of Peace, Camouflage, Mindbreak Trap.
    castOnlyDuringCombat: 'castOnlyDuringCombat',
    castOnlyDuringYourDeclareAttackers: 'castOnlyDuringYourDeclareAttackers',
    mindbreakTrapZeroCost: 'mindbreakTrapZeroCost',
    castTimeCreatureType: 'castTimeCreatureType',
    chooseObjectAsAdditionalCost: 'chooseObjectAsAdditionalCost',
    definedX: 'definedX',
    modeCountEqualsX: 'modeCountEqualsX',
    pawprintBudget: 'pawprintBudget',
    xMaxSnowLands: 'xMaxSnowLands',
    castOnlyCombatBeforeBlockers: 'castOnlyCombatBeforeBlockers',
    xSpendOnlyBlackOrRed: 'xSpendOnlyBlackOrRed',
    asEntersCoinFlip: 'asEntersCoinFlip',
    asEntersRollD6TwiceForPT: 'asEntersRollD6TwiceForPT',
    unearthEnergyCost: 'unearthEnergyCost',
    // P6.4B: additive costs, casting restrictions & mana spend traits.
    additionalRepeatableCosts: 'additionalRepeatableCosts',
    targetCountFromRepeatableCosts: 'targetCountFromRepeatableCosts',
    revealHandFreeCondition: 'revealHandFreeCondition',
    giftWidensStackTarget: 'giftWidensStackTarget',
    cleaveRemovesStackTargetCondition: 'cleaveRemovesStackTargetCondition',
    kickerWidensStackTarget: 'kickerWidensStackTarget',
    requireNotCastFromOwnersHand: 'requireNotCastFromOwnersHand',
    // P6.5B: mana value conditions, additional costs & targets.
    notOfThisWorldReduction: 'notOfThisWorldReduction',
    additionalChooseNumberCost: 'additionalChooseNumberCost',
    reapBlackPermanentTargets: 'reapBlackPermanentTargets',
    // P6.5D: Aphetto Dredging choose creature type for targets.
    chooseCreatureTypeForTargets: 'chooseCreatureTypeForTargets',
    // P6.5F: Steer Clear, Timeline Culler, Undead Sprinter, Deadpool.
    asCastMountCheck: 'asCastMountCheck',
    warpLifeCost: 'warpLifeCost',
    warpFromGraveyard: 'warpFromGraveyard',
    castFromGraveyardIfNonZombieDied: 'castFromGraveyardIfNonZombieDied',
    entersCounterIfCastFromGraveyard: 'entersCounterIfCastFromGraveyard',
    asEntersDeadpoolExchange: 'asEntersDeadpoolExchange',
    auraCastTargetFilter: 'auraCastTargetFilter',
    flashIfTeamwork: 'flashIfTeamwork',
    spendOnlyCreatureMana: 'spendOnlyCreatureMana',
    conditionalHybridAltCost: 'conditionalHybridAltCost',
    escapeLinkedExile: 'escapeLinkedExile',
    entryProgramOnUncast: 'entryProgramOnUncast',
    chooseTwoBasicLandTypesOnEntry: 'chooseTwoBasicLandTypesOnEntry',
    protectionFromSpellsAndCastThisTurnPermanents: 'protectionFromSpellsAndCastThisTurnPermanents' },
  castOptions: { jumpStart: 'jumpStart', retrace: 'retrace', castOnlyFaceDown: 'castOnlyFaceDown', gift: 'gift',
    // B1: self-cast permissions from graveyard or exile.
    castFromZones: 'castFromZones',
    flashback: 'flashbackCost', flashbackParts: 'flashbackCostParts', buyback: 'buybackCost', madness: 'madnessCost', mutate: 'mutateCost',
  foretell: 'foretellCost', foretellX: 'foretellX', foretellXMultiplier: 'foretellXMultiplier', kicker: 'kickerCost', morph: 'morphCost', morphCostParts: 'morphCostParts', morphX: 'morphX', morphXMultiplier: 'morphXMultiplier', disguise: 'disguiseCost', disguiseX: 'disguiseX', disguiseXMultiplier: 'disguiseXMultiplier', disguiseCostReduction: 'disguiseCostReduction', recover:
  'recoverCost', dash: 'dashCost', overload: 'overloadCost', evoke: 'evokeCost', surge: 'surgeCost',
  prototype: 'prototypeCost', mayhem: 'mayhemCost', spectacle: 'spectacleCost', blitz: 'blitzCost', warp:
  'warpCost', escape: 'escapeCost', emerge: 'emergeCost', offspring: 'offspringCost', freerunning:
  'freerunningCost', prowl: 'prowlCost', miracle: 'miracleCost', sneak: 'sneakCost', impending:
  'impendingCost', webSlinging: 'webSlingingCost', bestow: 'bestowCost', harmonize: 'harmonizeCost', beamMeUp: 'beamMeUpCost',
  squad: 'squadCost', disturb: 'disturbCost', moreThanMeetsTheEye: 'moreThanMeetsTheEyeCost', awaken:
  'awakenCost', aftermath: 'aftermathCost', entwine: 'entwineCost', escalate: 'escalateCost', fuse:
  'fuseCost', cleave: 'cleaveCost', confessionDialEscape: 'confessionDialEscapeCost', grimCaptainEscape:
  'grimCaptainEscapeCost', borderpost: 'borderpostAlternateCost', borderpostReturnBasicLand:
  'borderpostReturnBasicLand', blitzLifePayment: 'blitzLifePayment', escapeExileCount: 'escapeExileCount',
  impendingAmount: 'impendingAmount', awakenAmount: 'awakenAmount', confessionDialEscapeExileCount:
  'confessionDialEscapeExileCount', grimCaptainEscapeExileCount: 'grimCaptainEscapeExileCount',
    // PO1.
    plot: 'plotCost', strive: 'striveCost', splice: 'splice',
    // P6.3A: X/cost-part variants for madness, overload, cleave, freerunning, surge, emerge, splice.
    madnessX: 'madnessX', madnessLifePayment: 'madnessLifePayment',
    overloadXMultiplier: 'overloadXMultiplier', cleaveX: 'cleaveX',
    freerunningX: 'freerunningX', freerunningParts: 'freerunningParts',
    surgeXMultiplier: 'surgeXMultiplier', emergeFrom: 'emergeFrom',
    spliceParts: 'spliceParts',
    // P6.3F: non-mana keyword cost parts & graveyard bestow/blitz.
    replicateCostParts: 'replicateCostParts', escalateCostParts: 'escalateCostParts',
    bestowCostParts: 'bestowCostParts', castBestowFromGraveyard: 'castBestowFromGraveyard', bestowX: 'bestowX',
    blitzCostParts: 'blitzCostParts', castBlitzFromGraveyard: 'castBlitzFromGraveyard',
    squadCostParts: 'squadCostParts' },
}
const SPELL_NAMES = Object.fromEntries(Object.entries(SPELL_GROUPS).flatMap(([group, fields]) =>
  Object.entries(fields).map(([name, field]) => [field, [group, name]])))

// A spell in schema form, from the flat form. One already in schema form comes
// back unchanged.
export function normalizeSpell(spell) {
  if (!spell || typeof spell !== 'object' || spell.cost) return spell
  const normalized = Object.fromEntries(Object.keys(SPELL_GROUPS).map((group) => [group, {}]))
  for (const [field, value] of Object.entries(spell)) {
    const place = SPELL_NAMES[field]
    if (place) normalized[place[0]][place[1]] = value
    else normalized[field === 'instructions' ? 'effect' : field] = value
  }
  return normalized
}

// The flat form of a spell in schema form.
export function flattenSpell(spell) {
  const flat = {}
  for (const [field, value] of Object.entries(spell)) {
    if (!SPELL_GROUPS[field]) flat[field === 'effect' ? 'instructions' : field] = value
  }
  for (const [group, fields] of Object.entries(SPELL_GROUPS)) {
    for (const [name, value] of Object.entries(spell[group] ?? {})) flat[fields[name]] = value
  }
  return flat
}

function storedSpell(kind, spell) {
  const normalized = normalizeSpell(spell)
  const groups = {}
  const body = {}
  for (const [field, value] of Object.entries(normalized)) {
    if (field === 'effect') groups.effect = value
    else if (!SPELL_GROUPS[field]) body[field] = value
    else if (Object.keys(value).length > 0) groups[field] = value
  }
  return { kind, ...groups, body }
}

const flatStoredSpell = ({ kind: _kind, body, ...groups }) => flattenSpell({ ...body, ...groups })

const KEYWORD_SEARCH_FIELDS = { kind: 'searchKind', value: 'searchValue', label: 'searchLabel', landType: 'landType' }
const KEYWORD_SEARCH_NAMES = Object.fromEntries(Object.entries(KEYWORD_SEARCH_FIELDS).map(([name, field]) => [field, name]))

// A keyword ability in schema form, from the flat form. `keyword` is its key in
// the card's keyword abilities: what Equip does to the attached permanent is
// `attached`, under the same field names as an attachment profile.
export function normalizeKeyword(keyword, ability) {
  if (!ability || typeof ability !== 'object' || Array.isArray(ability) || ability.restrictions) return ability
  const { restrictions, cost, target, mana, effect, ...rest } = normalizeActivated(ability)
  const normalized = { restrictions, cost, target, mana, ...(effect !== undefined ? { effect } : {}), search: {}, attached: {} }
  for (const [field, value] of Object.entries(rest)) {
    if (field === 'keyword') normalized.name = value
    else if (field === 'sourceZone') normalized.zone = value
    else if (field === 'amount') normalized.amount = value
    else if (KEYWORD_SEARCH_NAMES[field]) normalized.search[KEYWORD_SEARCH_NAMES[field]] = value
    else if (keyword === 'equip') normalized.attached[field] = value
    else normalized[field] = value
  }
  return normalized
}

// The flat form of a keyword ability in schema form.
export function flattenKeyword({ name, zone, amount, search, attached, ...activated }) {
  return {
    ...(name !== undefined ? { keyword: name } : {}),
    ...(zone !== undefined ? { sourceZone: zone } : {}),
    ...(amount !== undefined ? { amount } : {}),
    ...Object.fromEntries(Object.entries(search ?? {}).map(([field, value]) => [KEYWORD_SEARCH_FIELDS[field], value])),
    ...flattenActivated(activated),
    ...attached,
  }
}

const GRANTED_FORMS = {
  grantedTriggeredAbilities: [storedTrigger, ({ kind: _kind, body, ...trigger }) => body ?? flattenTrigger(trigger)],
  grantedActivatedAbilities: [(ability) => storedActivated('activated', ability),
    ({ kind: _kind, body, ...schema }) => flattenActivated({ ...body, ...schema })],
}
const convertGranted = (attached, side) => Object.fromEntries(Object.entries(attached).map(([field, value]) =>
  [field, GRANTED_FORMS[field] && Array.isArray(value) ? value.map((entry) => GRANTED_FORMS[field][side](entry)) : value]))

function storedKeywordEntry(keyword, ability) {
  const { attached, ...normalized } = normalizeKeyword(keyword, ability)
  const filled = { ...normalized, attached: convertGranted(attached, 0) }
  return Object.fromEntries(Object.entries(filled).filter(([field, value]) =>
    !['restrictions', 'cost', 'target', 'mana', 'search', 'attached'].includes(field) || Object.keys(value).length > 0))
}

function storedKeyword(keyword, body) {
  return Array.isArray(body)
    ? { kind: 'keyword', keyword, variants: body.map((entry) => storedKeywordEntry(keyword, entry)) }
    : { kind: 'keyword', keyword, ...storedKeywordEntry(keyword, body) }
}

const flatKeywordEntry = ({ attached, ...entry }) => flattenKeyword({ ...entry, attached: convertGranted(attached ?? {}, 1) })
const flatStoredKeyword = ({ kind: _kind, keyword: _keyword, variants, ...entry }) =>
  variants ? variants.map(flatKeywordEntry) : flatKeywordEntry(entry)

// The stored form of continuous and replacement effects: fields by their schema
// name, directly on the ability (`top`) or in a group.
const EFFECT_FORMS = {
  static: {
    top: { affects: 'targetSelector', layer: 'layer', operation: 'operation', when: 'when', condition: 'condition',
      duration: 'duration' },
    groups: {
      filter: { subtype: 'requiredSubtype', color: 'requiredColor', creatureSubtype: 'filterCreatureSubtype',
        cardNames: 'cardNames' },
      source: { chosenCreatureType: 'requiredSourceChosenCreatureType', chosenColor: 'requiredSourceChosenColor',
        counterType: 'requiredSourceCounterType', counterAtLeast: 'requiredSourceCounterAtLeast',
        hasCounterType: 'requiresSourceCounterType' },
    },
  },
  replacement: {
    top: { affects: 'targetSelector', operation: 'operation', condition: 'condition', addAmount: 'addAmount' },
    groups: {
      event: { type: 'eventType', controller: 'filterEventController' },
      requires: { playerDamageOnly: 'playerDamageOnly', creatureDamageSource: 'requiresCreatureDamageSource',
        sourceUntapped: 'requiresSourceUntapped',
        redInstantSorceryOrPlaneswalkerSource: 'requiresRedInstantSorceryOrPlaneswalkerSource' },
    },
  },
}

// A continuous (`static`) or `replacement` effect in stored form, from the flat form.
export function storedEffect(kind, effect) {
  const { top, groups } = EFFECT_FORMS[kind]
  const stored = { kind }
  const body = { ...effect }
  for (const [name, field] of Object.entries(top)) {
    if (field in body) { stored[name] = body[field]; delete body[field] }
  }
  for (const [group, fields] of Object.entries(groups)) {
    for (const [name, field] of Object.entries(fields)) {
      if (field in body) { (stored[group] ??= {})[name] = body[field]; delete body[field] }
    }
  }
  return Object.keys(body).length > 0 ? { ...stored, body } : stored
}

// The flat form of a stored continuous or replacement effect.
export function flattenEffect({ kind, body, ...stored }) {
  const { top, groups } = EFFECT_FORMS[kind]
  const flat = { ...body }
  for (const [name, field] of Object.entries(top)) if (name in stored) flat[field] = stored[name]
  for (const [group, fields] of Object.entries(groups)) {
    for (const [name, value] of Object.entries(stored[group] ?? {})) flat[fields[name]] = value
  }
  return flat
}

const effectsOf = (abilities, kind) => abilities
  .filter((ability) => ability.kind === kind && ability.rule === undefined).map(flattenEffect)

const RULE_LISTS = [['continuousEffects', 'static'],
  ['replacementEffects', 'replacement'], ['activatedAbilities', 'ruleActivated']]
const isFilledList = (value) => Array.isArray(value) && value.length > 0
const isFilledObject = (value) => value && typeof value === 'object' && !Array.isArray(value)
  && Object.keys(value).length > 0

export function toUnifiedDefinition(surfaces) {
  if (!surfaces) return null
  const { back, rule, ruleStatics, spell, spellDoor1, adventure, activated, land, triggers, textFacts, roomDoors } = surfaces
  const faceCount = Math.max(land?.length ?? 1, adventure?.length ?? 0, 1)
  const faces = Array.from({ length: faceCount }, () => ({ abilities: [] }))
  const onFace = (index, kind, body) => { if (body) faces[index].abilities.push({ kind, body }) }
  const onFaceSpell = (index, kind, body) => { if (body) faces[index].abilities.push(storedSpell(kind, body)) }
  onFaceSpell(0, 'spell', spell)
  if (spellDoor1) onFaceSpell(1, 'spell', spellDoor1)
  ;(adventure ?? []).forEach((body, index) => onFaceSpell(index, 'adventure', body))
  ;(land ?? []).forEach((body, index) => { if (body) faces[index].abilities.push(storedLand(body)) })
  const abilities = []
  const definition = { abilities, faces }
  if (adventure) definition.multiFace = true
  if (faceCount !== (land?.length ?? 1)) definition.landFaces = land?.length ?? 1
  if (rule) {
    const properties = { ...rule }
    // Copies of the card's spell and land rules and its name labels aren't stored:
    // what the labels said is that a hand-written rule definition exists.
    if (rule.cardName || rule.cardId) properties.ruleOrigin = 'legacy'
    for (const field of ['spell', 'land', 'faceLandRules', 'cardName', 'cardId']) delete properties[field]
    if (isFilledList(rule.triggeredAbilities)) {
      abilities.push(...rule.triggeredAbilities.map(storedTrigger))
      delete properties.triggeredAbilities
    }
    for (const [field, kind] of RULE_LISTS) {
      if (!isFilledList(rule[field])) continue
      for (const body of rule[field]) abilities.push(kind === 'ruleActivated' ? storedActivated(kind, body) : storedEffect(kind, body))
      delete properties[field]
    }
    if (isFilledObject(rule.keywordAbilities)) {
      for (const [keyword, body] of Object.entries(rule.keywordAbilities)) abilities.push(storedKeyword(keyword, body))
      delete properties.keywordAbilities
    }
    // A flag on the rule definition is a rule-modifying static ability.
    for (const [field, value] of Object.entries(properties)) {
      if (value !== true) continue
      abilities.push({ kind: 'static', rule: field })
      delete properties[field]
    }
    for (const name of ruleStatics ?? []) abilities.push({ kind: 'static', rule: name })
    definition.properties = properties
  }
  if (activated) {
    const { activatedAbilities, ...rest } = activated
    if (isFilledList(activatedAbilities)) {
      for (const body of activatedAbilities) abilities.push(storedActivated('activated', body))
      if (Object.keys(rest).length > 0) definition.activatedProperties = rest
    } else {
      definition.activatedProperties = activated
    }
  }
  if (triggers) definition.triggers = triggers
  if (textFacts) definition.textFacts = textFacts
  // TD1: a transforming card's back face, a definition of its own.
  if (back) definition.back = toUnifiedDefinition(back)
  // TF3 (round 29): an authored Room's doors, each a definition of its own (card-rules adds the unlocked ones).
  if (Array.isArray(roomDoors)) definition.roomDoors = roomDoors.map(toUnifiedDefinition)
  return definition
}

const activatedOf = (abilities, kind) => abilities.filter((ability) => ability.kind === kind).map(flatStoredActivated)

export function surfacesFromDefinition(definition) {
  if (!definition) return null
  const { abilities, faces, properties, activatedProperties, triggers, textFacts } = definition
  const faceAbility = (index, kind) => {
    const ability = faces[index]?.abilities.find((entry) => entry.kind === kind)
    return ability ? flatStoredSpell(ability) : null
  }
  let rule = null
  if (properties) {
    rule = { ...properties }
    const triggers = abilities.filter((ability) => ability.kind === 'triggered')
      .map(flatStoredTrigger)
    if (triggers.length > 0) rule.triggeredAbilities = triggers
    for (const [field, kind] of RULE_LISTS) {
      const bodies = kind === 'ruleActivated' ? activatedOf(abilities, kind) : effectsOf(abilities, kind)
      if (bodies.length > 0) rule[field] = bodies
    }
    const keywords = abilities.filter((ability) => ability.kind === 'keyword')
    if (keywords.length > 0) rule.keywordAbilities = Object.fromEntries(keywords.map((ability) => [ability.keyword, flatStoredKeyword(ability)]))
  }
  const activatedBodies = activatedOf(abilities, 'activated')
  const activated = activatedBodies.length > 0 ? { ...(activatedProperties ?? {}), activatedAbilities: activatedBodies }
    : activatedProperties ?? null
  const multiFace = definition.multiFace === true
  return {
    rule,
    ruleStatics: abilities.filter((ability) => ability.rule !== undefined).map((ability) => ability.rule),
    spell: faceAbility(0, 'spell'),
    ...(multiFace ? {
      spellDoor1: faceAbility(1, 'spell'),
      adventure: faces.map((_, index) => faceAbility(index, 'adventure')),
    } : {}),
    activated,
    land: Array.from({ length: definition.landFaces ?? faces.length }, (_, index) => {
      const land = faces[index]?.abilities.find((ability) => ability.kind === 'land')
      return land ? flatStoredLand(land) : null
    }),
    ...(triggers ? { triggers } : {}),
    ...(textFacts ? { textFacts } : {}),
    ...(definition.back ? { back: surfacesFromDefinition(definition.back) } : {}),
    ...(Array.isArray(definition.roomDoors) ? { roomDoors: definition.roomDoors.map(surfacesFromDefinition) } : {}),
  }
}

// --- Merged from castable-faces.mjs ---
// The faces a card an effect offers may be cast with: which of them are the spell the effect speaks of ("an instant or sorcery spell
// with mana value 3 or less"; 709.3b, 712.11b, 715.3b). The cast (rules-casting.mjs) checks the face the player chooses.
// The front, the halves of a split card (an Aftermath half only from the graveyard with its own ability, 702.127a), an Adventure, a
// modal back face: each with its type line and mana value (202.3).
function castableFaces(card) {
  const [front, back] = card.card_faces ?? []
  const split = normalizeSpell(getCardSpellDefinition(card, 0))?.face.split === true
  const backSpell = getCardSpellDefinition(card, 1)
  const normBackSpell = backSpell ? normalizeSpell(backSpell) : null
  const spellKind = spellFaceKind(card, 1)
  const backIsCast = (spellKind !== null && spellKind !== 'vengeance') || isModalPermanentBack(card)
    || Boolean(normBackSpell) && normBackSpell.face.aftermath !== true
  return [{ typeLine: front?.type_line ?? String(card.type_line ?? '').split('//', 1)[0], manaValue: split ? manaValueOf(front?.mana_cost) : Number(card.cmc) || 0 },
    ...(backIsCast ? [{ typeLine: back?.type_line ?? '', manaValue: manaValueOf(back?.mana_cost) }] : [])]
}

// `limits`: `castTypes` (one of these card types), `castMinManaValue`, `castMaxManaValue`.
export const facesWithin = (card, limits) => castableFaces(card).filter((face) =>
  (!Array.isArray(limits.castTypes) || cardTypesIn(face.typeLine).some((type) => limits.castTypes.includes(type)))
  && (limits.castMinManaValue === undefined || face.manaValue >= limits.castMinManaValue)
  && (limits.castMaxManaValue === undefined || face.manaValue <= limits.castMaxManaValue))

// --- Merged from active-rules.mjs ---
// --- Merged from active-rules.mjs ---
// RV46R (613.1f): the rule lists of permanents that still have their abilities ("loses all abilities" takes a cost change, a casting
// prohibition or a trigger doubler away too). These are read for every cast, activation and event, so the definition is looked at
// first and the characteristics are derived only for a permanent that has the list.
const readRule = (card) => storedSurfaces(card).rule

// The entries of one list field of a permanent's rule definition; none once the permanent has lost all its abilities
// or is face-down / phased out.
export function activeRuleList(seats, turnState, permanent, field, ruleOf = readRule) {
  if (!isPermanentActiveFaceUp(permanent)) return []
  const list = ruleOf(permanent)?.[field]
  return Array.isArray(list) && list.length > 0 && !hasLostAllAbilities(permanent, seats, turnState) ? list : []
}

// The same as a `ruleOf(permanent)` for readers that take one: null for a permanent that is face-down / phased out
// or has the list and has lost all its abilities.
export const ruleOfActive = (seats, turnState, field) => (permanent) => {
  if (!isPermanentActiveFaceUp(permanent)) return null
  const rule = storedSurfaces(permanent).rule
  return Array.isArray(rule?.[field]) && rule[field].length > 0 && hasLostAllAbilities(permanent, seats, turnState) ? null : rule
}
