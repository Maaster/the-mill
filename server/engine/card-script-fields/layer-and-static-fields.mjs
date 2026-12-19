// Characteristic layers, protection/hexproof, aura restrictions, graveyard
// statics, cycling grants, and rule-modifying static fields.
import { OBJECT_FILTER } from '../filters.mjs'
import { keywordActionCostRuleError } from '../keyword-action-costs.mjs'
import { BASIC_LAND_TYPES, SUPPORTED_SUPERTYPES } from '../layer-helpers.mjs'
import { CONDITION, QUANTITY } from '../quantities.mjs'

const CAST_PROHIBITED_ZONES = new Set(['graveyard', 'exile', 'library', 'command'])
const COST_KEYS = new Set(['generic', 'white', 'blue', 'black', 'red', 'green', 'colorless'])
const SEARCH_KINDS = new Set(['subtype', 'card-type', 'land-subtype', 'basic-land'])

const HEXPROOF_FROM_QUALITIES = new Set([
  'white', 'blue', 'black', 'red', 'green',
  'each color', 'monocolored', 'ownColors',
  'artifacts', 'creatures', 'enchantments', 'instants', 'sorceries', 'lands', 'planeswalkers', 'battles',
  'activated and triggered abilities',
])

const DYNAMIC_PROTECTION_KINDS = new Set([
  'chosenPlayer', 'opponents', 'colorsOfYourPermanents', 'manaValuesOfYourArtifacts',
  'chosenCreatureType', 'chosenCardType', 'exiledCardTypes', 'opponentsCreatures',
  'spellsAndCastThisTurn', 'creatureSubtype', 'cardTypes', 'colors', 'filter',
  'manaValueOtherThanChosenNumber', 'nameStartsWithSameLetterAsNameSticker',
])

const PLAYER_VENTURE_RULES = {
  ventureOncePerTurn: (value) => value === 'opponents' ? null : "expected 'opponents'",
  enchantedBlockTaxPerBlocker: (value) => Number.isSafeInteger(value) && value >= 1 && value <= 20 ? null : 'expected 1-20',
  cantBeSacrificed: (value) => value === 'self' ? null : "expected 'self'",
  cantAttackOwner: (value) => value === true ? null : 'expected true',
  spellCostPerTarget: (value) => value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).every((key) => ['scope', 'change'].includes(key))
    && ['you', 'opponents'].includes(value.scope) && Number.isSafeInteger(value.change) && value.change !== 0 && Math.abs(value.change) <= 5
    ? null : "expected { scope: 'you' | 'opponents', change }",
  damageCausesNoLifeLoss: (value) => value === 'whileMonarch' ? null : "expected 'whileMonarch'",
}

function playerAndPermanentRuleError(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return 'expected an object'
  const keys = Object.keys(value)
  if (keys.length !== 1 || !Object.hasOwn(PLAYER_VENTURE_RULES, keys[0])) return `expected one of ${Object.keys(PLAYER_VENTURE_RULES).join(', ')}`
  return PLAYER_VENTURE_RULES[keys[0]](value[keys[0]])
}

function isValidProtectionSpec(spec) {
  if (typeof spec === 'string') return spec.length > 0 && spec.length <= 64
  if (!spec || typeof spec !== 'object' || Array.isArray(spec)) return false
  if (spec.kind === 'hasCounter') return typeof spec.counterType === 'string' && spec.counterType.length > 0 && spec.counterType.length <= 40
  return DYNAMIC_PROTECTION_KINDS.has(spec.kind)
}

function isStringArrayFrom(value, allowed, max = 8) {
  return Array.isArray(value) && value.length >= 1 && value.length <= max
    && value.every((item) => typeof item === 'string' && allowed.includes(item))
}

function cyclingError(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return 'expected { grant } or { free }'
  const keys = Object.keys(value)
  if (keys.length !== 1 || !['grant', 'free'].includes(keys[0])) return 'expected { grant } or { free }'
  if (value.grant) {
    const { players, where, cost, search, ...rest } = value.grant
    if (Object.keys(rest).length || !['you', 'each'].includes(players)) return 'invalid cycling grant'
    if (where !== undefined && OBJECT_FILTER.check(where, 'where') !== null) return 'invalid cycling grant filter'
    if (!cost || typeof cost !== 'object' || !Object.keys(cost).length
      || Object.entries(cost).some(([key, amount]) => !COST_KEYS.has(key) || !Number.isSafeInteger(amount) || amount < 0 || amount > 20)) return 'invalid cycling grant cost'
    if (search !== undefined && (!search || !SEARCH_KINDS.has(search.searchKind) || typeof search.searchValue !== 'string'
      || typeof search.searchLabel !== 'string' || typeof search.keyword !== 'string' || Object.keys(search).length !== 4)) return 'invalid cycling grant search'
    return null
  }
  const { condition, firstEachTurn, ...rest } = value.free ?? {}
  if (Object.keys(rest).length || (firstEachTurn !== undefined && firstEachTurn !== true)) return 'invalid free cycling'
  return condition === undefined ? null : CONDITION.check(condition, 'condition')
}

const cdaQuantity = (value, ability) => (ability.affected !== 'self' ? 'a characteristic-defining ability defines its own object'
  : QUANTITY.check(value, 'quantity'))

const boolTrue = (value) => (value === true ? null : 'expected true')
const isPlainObj = (value) => Boolean(value && typeof value === 'object' && !Array.isArray(value))

export default {
  spell: {
    additionalBeholdCreatureCost: (value) => (isPlainObj(value)
      && (value.subtype === undefined || (typeof value.subtype === 'string' && value.subtype.length > 0 && value.subtype.length <= 40))
      && (value.optional === undefined || typeof value.optional === 'boolean')
      ? null : 'expected { subtype?, optional? }'),
    chooseCreatureTypeForTargets: boolTrue,
  },
  permanentSpell: {
    casualty: (value) => (value === 'X' ? null : 'expected "X"'),
  },
  static: {
    zone: (value) => (value === 'graveyard' ? null : 'expected graveyard'),
    cantEnterFromGraveyard: (value) => (value === 'creatures' || value === 'permanents'
      ? null : 'expected creatures or permanents'),
    cantCastFromZones: (value) => (value && typeof value === 'object' && !Array.isArray(value)
      && Object.keys(value).every((key) => key === 'zones' || key === 'noncreatureOnly' || key === 'opponentsOnly')
      && Array.isArray(value.zones) && value.zones.length > 0
      && value.zones.every((zone) => CAST_PROHIBITED_ZONES.has(zone))
      && (value.noncreatureOnly === undefined || value.noncreatureOnly === true)
      && (value.opponentsOnly === undefined || value.opponentsOnly === true)
      ? null : 'invalid cantCastFromZones'),
    addSupertypes: (value) => (isStringArrayFrom(value, SUPPORTED_SUPERTYPES, 2)
      ? null : `expected non-empty array of ${SUPPORTED_SUPERTYPES.join(' | ')}`),
    removeSupertypes: (value) => (isStringArrayFrom(value, SUPPORTED_SUPERTYPES, 2)
      ? null : `expected non-empty array of ${SUPPORTED_SUPERTYPES.join(' | ')}`),
    removeTypes: (value) => (Array.isArray(value) && value.length >= 1 && value.length <= 4
      && value.every((type) => ['Artifact', 'Creature', 'Enchantment', 'Land', 'Planeswalker'].includes(type)) ? null : 'expected card types'),
    setBasicLandSubtypes: (value) => (isStringArrayFrom(value, BASIC_LAND_TYPES, 5)
      ? null : 'expected non-empty array of basic land types'),
    loseAllLandTypes: boolTrue,
    allLandTypes: boolTrue,
    allCreatureTypes: boolTrue,
    addProtection: (value) => (Array.isArray(value) && value.length >= 1 && value.length <= 8
      && value.every(isValidProtectionSpec) ? null : 'expected non-empty array of protection specs'),
    addHexproofFrom: (value) => (Array.isArray(value) && value.length >= 1 && value.length <= 8
      && value.every((item) => typeof item === 'string' && HEXPROOF_FROM_QUALITIES.has(item))
      ? null : 'expected non-empty array of hexproof-from qualities'),
    cantBeEnchantedByOtherAuras: boolTrue,
    playerProtections: (value) => (Array.isArray(value) && value.length >= 1 && value.length <= 8
      && value.every(isValidProtectionSpec) ? null : 'expected non-empty array of player protection specs'),
    playerHexproofFrom: (value) => (Array.isArray(value) && value.length >= 1 && value.length <= 8
      && value.every((item) => typeof item === 'string' && HEXPROOF_FROM_QUALITIES.has(item))
      ? null : 'expected non-empty array of player hexproof-from qualities'),
    basePowerToughnessManaValue: boolTrue,
    basePowerToughnessQuantity: (value) => QUANTITY.check(value, 'basePowerToughnessQuantity'),
    cdaPower: cdaQuantity,
    cdaToughness: cdaQuantity,
    cycling: cyclingError,
    playerAndPermanentRule: playerAndPermanentRuleError,
    keywordActionCostRule: keywordActionCostRuleError,
    // Lands, transform, layers, text-change, clones, legend rule & choose/name statics (P6.2D/E, P6.3C, P6.5D).
    cantTransform: boolTrue,
    landsAndLibraryLandsAreBasic: boolTrue,
    setName: (value) => (typeof value === 'string' && value.length > 0 && value.length <= 100
      ? null : 'expected non-empty name string'),
    cantHaveCounters: boolTrue,
    cantHaveCounterTypes: (value) => (Array.isArray(value) && value.length > 0 && value.length <= 8
      && value.every((v) => typeof v === 'string' && v.length > 0 && v.length <= 40)
      ? null : 'expected non-empty array of counter types'),
    maxCounters: (value) => (value && typeof value === 'object' && !Array.isArray(value)
      && typeof value.counterType === 'string' && value.counterType.length > 0
      && Number.isSafeInteger(value.max) && value.max >= 0 && value.max <= 999
      ? null : 'expected { counterType, max }'),
    cantBecomeUntapped: boolTrue,
    cantChangeControl: boolTrue,
    cantBeEnchantedKeepExisting: boolTrue,
    basePtEqualToManaValue: boolTrue,
    ignoreEffectForCost: (value) => (value && typeof value === 'object' && !Array.isArray(value)
      && ['exileGraveyard3', 'sacrificePermanent'].includes(value.costKind)
      ? null : 'expected { costKind: "exileGraveyard3" | "sacrificePermanent" }'),
    stunCountersCantBeRemovedFromOpponentsPermanents: boolTrue,
    damageNotRemovedInCleanup: boolTrue,
    legendRuleExemptPair: boolTrue,
    brothersYamazakiLegendException: boolTrue,
    ignoresLegendRuleForController: boolTrue,
    ignoresLegendRuleForControllerTokens: boolTrue,
    ignoresLegendRuleForControllerCreatures: boolTrue,
    ignoresLegendRuleForControllerCreatureTokens: boolTrue,
    triggeredAbilitiesCantSacrificeOrExileCreatureTokens: boolTrue,
    proliferateTwice: boolTrue,
    replaceDestroyRemovePlusOneAndHeal: boolTrue,
    exploreTwice: boolTrue,
    scryBeforeExplore: boolTrue,
    countersRemainAcrossZones: boolTrue,
    meliraPoisonReplacement: boolTrue,
    paintersServantAllZonesColor: boolTrue,
    chosenCreatureTypeOutsideBattlefield: boolTrue,
    celestialDawnOffBattlefieldWhite: boolTrue,
    celestialDawnManaSpending: boolTrue,
    mairsilExileCageAbilities: boolTrue,
    chosenCreatureTypeToAffected: boolTrue,
    commonCauseStatic: boolTrue,
    countsAsCardNameInGraveyard: (value) => (typeof value === 'string' && value.length > 0 && value.length <= 80 ? null : 'expected card name string'),
    graxiplonEvasion: boolTrue,
    nullChamberBlockChosenNames: boolTrue,
    sanctumOfAllDoubler: boolTrue,
    sanctumPrelateLock: boolTrue,
    sanwellPreventDamage: boolTrue,
    centaurOfAttentionStatic: boolTrue,
    deificationPlaneswalkerStatic: boolTrue,
    shimmerChosenLandTypePhasing: boolTrue,
    swirlTheMistsColorWord: boolTrue,
    protectionFromOpponentsForController: boolTrue,
    cantActivateTapAbilitiesOnEnchanted: boolTrue,
    tazriGrantCreatureAbilityMana: boolTrue,
  },
  triggers: [
    'spellYouCastCountered',
    'chosenCreatureLeavesBattlefield',
    'chosenPlayerLosesGame',
    'youTapLandForColorless',
    'otherCreatureTargetedByNamedLandAbility',
    'youAttackWithThreeOrMoreFlyers',
    'opponentAttacksWithOneOrMoreCreatures',
    'selfDealsCombatDamageToPlayerOrPlaneswalker',
    'youCastPermanentSpellWithX',
    'youCastInstantOrSorceryOrActivateAbilityWithX',
    'otherPermanentYouControlWithCounterDies',
    'yourAttackingCreatureDies',
  ],
}
