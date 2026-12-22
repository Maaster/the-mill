// Player-static, characteristic-change, combat-cost, and ability-grant static validators.

import { CONDITION, QUANTITY } from '../quantities.mjs'
import { OBJECT_FILTER } from '../filters.mjs'
import { castFromZonePermissionError, costPartError } from '../costs.mjs'
import { effectError, modesError, targetsError, triggeredError } from './trigger-and-target-validator.mjs'
import { activatedError } from './activated-validator.mjs'

const PLAYER_EFFECTS = Object.freeze({ hexproof: 'flag', shroud: 'flag', cantGainLife: 'flag', noMaximumHandSize: 'flag',
  cantPlayLands: 'flag',
  maximumHandSize: 'count', maximumHandSizeChange: 'change', additionalLandPlays: 'count', unlimitedLandPlays: 'flag',
  rollsExtraDice: 'count',
  rollsExtraPlanarDice: 'count',
  planeswalkLookTopTwo: 'flag',
  damageCantReduceLifeBelowOne: 'flag',
  damageCantReduceLifeBelow: 'count',
  castWithFlash: 'filter',
  cantCast: 'filter', spellsEachTurnLimit: 'count',
  cantActivate: 'filter',
  cantSacrifice: 'filter',
  cantActivateNonMana: 'filter',
  cantActivateNonManaNonLoyalty: 'filter',
  spendAnyColorForSpells: 'filter',
  noncreatureSpellsEachTurnLimit: 'count',
  grantSpellKeywords: 'spellKeywords',
  playLandsFromGraveyard: 'flag',
  lookAtTopOfLibrary: 'flag', revealTopOfLibrary: 'flag', playFromTopOfLibrary: 'topOfLibraryPlay',
  cantCastSharedTypeWithTopOfLibrary: 'flag',
  stickerKickerCreatures: 'flag',
  dieRollBonus: 'count',
  krarksOtherThumb: 'flag',
  clamRerollThree: 'flag',
  attackTax: 'attackTax',
  cantLoseGame: 'flag', cantWinGame: 'flag',
  noLossForZeroLife: 'flag',
  skipDrawStep: 'flag', skipUntapStep: 'flag',
  skipUpkeepStep: 'flag', skipExtraTurns: 'flag', radiationGainsLife: 'flag',
  cantSearchLibraries: 'flag',
  castOnlyAsSorcery: 'flag',
  uncounterableSpells: 'filter',
  graveyardCardsCantBeTargeted: 'flag',
  grantZoneKeyword: 'zoneKeyword',
  castFromGraveyard: 'graveyardCast',
  playLandFromGraveyard: 'graveyardLandPlay',
  castWithoutPayingManaCost: 'freeCastStatic',
  kindSpellsEachTurnLimit: 'kindLimit',
  protections: 'protectionList',
  hexproofFrom: 'stringList',
  playWithHandRevealed: 'flag',
  lifeTotalCantChange: 'flag',
  drawFromBottom: 'flag',
  maximumHandSizeCounter: 'counterType',
  playFromExile: 'exilePlay',
  specialActionCost: 'specialActionCost',
  grantHandForetell: 'grantHandForetell',
  plotFromLibraryTop: 'flag',
  unlockCostReduction: 'count',
  canBoastTwice: 'flag',
  permanentSpellsAddTypes: 'stringList' })

function specialActionCostValid(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).every((key) => ['action', 'generic', 'anyTurn'].includes(key))
    && ['plot', 'foretell'].includes(value.action)
    && (value.generic === undefined || Number.isSafeInteger(value.generic) && value.generic >= 1 && value.generic <= 20)
    && (value.anyTurn === undefined || value.anyTurn === true && value.action === 'foretell')
    && (value.generic !== undefined || value.anyTurn !== undefined)
}

function kindLimitError(value) {
  return value === null || typeof value !== 'object' || Array.isArray(value)
    || Object.keys(value).some((key) => !['cards', 'limit'].includes(key))
    || value.cards === null || typeof value.cards !== 'object' || Array.isArray(value.cards)
    || OBJECT_FILTER.check(value.cards, 'cards') !== null
    || !Number.isSafeInteger(value.limit) || value.limit < 1 || value.limit > 10
}

function graveyardCastError(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return true
  if (Object.keys(value).some((key) => !['cards', 'exileInstead', 'additionalCostParts', 'anyGraveyard', 'allowLandPlay', 'allowSideboard', 'landCards', 'grantDiesExileAndGainLife', 'unlimited', 'entryCounters', 'perPermanentType', 'entersTapped'].includes(key))) return true
  if (value.entersTapped !== undefined && value.entersTapped !== true) return true
  if (value.allowSideboard !== undefined && value.allowSideboard !== true) return true
  if (value.perPermanentType !== undefined && (value.perPermanentType !== true || value.unlimited !== undefined)) return true
  if (value.unlimited !== undefined && value.unlimited !== true) return true
  if (value.entryCounters !== undefined && castFromZonePermissionError({ zones: ['graveyard'], entryCounters: value.entryCounters }) !== null) return true
  if (value.cards === null || typeof value.cards !== 'object' || Array.isArray(value.cards)
    || OBJECT_FILTER.check(value.cards, 'cards') !== null) return true
  if (value.exileInstead !== undefined && value.exileInstead !== true) return true
  if (value.anyGraveyard !== undefined && value.anyGraveyard !== true) return true
  if (value.allowLandPlay !== undefined && value.allowLandPlay !== true) return true
  if (value.landCards !== undefined && (value.landCards === null || typeof value.landCards !== 'object' || Array.isArray(value.landCards)
    || OBJECT_FILTER.check(value.landCards, 'landCards') !== null)) return true
  if (value.grantDiesExileAndGainLife !== undefined && (!Number.isSafeInteger(value.grantDiesExileAndGainLife)
    || value.grantDiesExileAndGainLife < 1 || value.grantDiesExileAndGainLife > 20)) return true
  if (value.additionalCostParts !== undefined && (!Array.isArray(value.additionalCostParts)
    || value.additionalCostParts.length < 1 || value.additionalCostParts.length > 4
    || value.additionalCostParts.some((part, index) => costPartError(part, `additionalCostParts[${index}]`) !== null))) return true
  return false
}

function graveyardLandPlayError(value) {
  return value === null || typeof value !== 'object' || Array.isArray(value)
    || Object.keys(value).some((key) => !['cards', 'oncePerTurn', 'anyGraveyard'].includes(key))
    || value.cards === null || typeof value.cards !== 'object' || Array.isArray(value.cards)
    || OBJECT_FILTER.check(value.cards, 'cards') !== null
    || value.oncePerTurn !== undefined && value.oncePerTurn !== true
    || value.anyGraveyard !== undefined && value.anyGraveyard !== true
}

function freeCastStaticError(value) {
  return value === null || typeof value !== 'object' || Array.isArray(value)
    || Object.keys(value).some((key) => !['cards', 'fromHand', 'fromZones', 'oncePerTurn', 'asThoughFlash', 'manaCost', 'energy', 'costParts', 'payLifeEqualToManaValue', 'yourTurnOnly'].includes(key))
    || value.costParts !== undefined && (!Array.isArray(value.costParts) || value.costParts.length < 1 || value.costParts.length > 2
      || value.manaCost !== undefined || value.costParts.some((part, index) => costPartError(part, `costParts[${index}]`) !== null))
    || value.energy !== undefined && (!Number.isSafeInteger(value.energy) || value.energy < 1 || value.energy > 20 || value.manaCost !== undefined)
    || value.payLifeEqualToManaValue !== undefined && (value.payLifeEqualToManaValue !== true || value.manaCost !== undefined || value.energy !== undefined)
    || value.yourTurnOnly !== undefined && value.yourTurnOnly !== true
    || value.cards === null || typeof value.cards !== 'object' || Array.isArray(value.cards)
    || OBJECT_FILTER.check(value.cards, 'cards') !== null
    || value.fromHand !== undefined && value.fromHand !== true
    || value.fromZones !== undefined && (!Array.isArray(value.fromZones) || value.fromZones.length < 1
      || value.fromZones.some((z) => !['hand', 'libraryTop', 'graveyard', 'exile'].includes(z)))
    || value.oncePerTurn !== undefined && value.oncePerTurn !== true
    || value.asThoughFlash !== undefined && value.asThoughFlash !== true
    || value.manaCost !== undefined && costPartError({ mana: value.manaCost }, 'manaCost') !== null
}

function exilePlayError(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return true
  const allowed = ['linkedToSource', 'withCounter', 'cards', 'allowLandPlay', 'anyColorMana', 'anyTypeMana',
    'free', 'oncePerTurn', 'ownedByControllerOnly', 'notOwnedByController', 'exiledByYourAbility',
    'onlyExiledThisTurn', 'entersWithFinalityCounter', 'additionalCostParts', 'duringYourTurn', 'flash']
  if (Object.keys(value).some((key) => !allowed.includes(key))) return true
  if (value.cards !== undefined && (value.cards === null || typeof value.cards !== 'object' || Array.isArray(value.cards)
    || OBJECT_FILTER.check(value.cards, 'cards') !== null)) return true
  if (value.withCounter !== undefined && (typeof value.withCounter !== 'string' || !value.withCounter || value.withCounter.length > 40)) return true
  for (const flag of ['linkedToSource', 'allowLandPlay', 'anyColorMana', 'anyTypeMana', 'free', 'oncePerTurn',
    'ownedByControllerOnly', 'notOwnedByController', 'exiledByYourAbility', 'onlyExiledThisTurn', 'entersWithFinalityCounter',
    'duringYourTurn', 'flash']) {
    if (value[flag] !== undefined && value[flag] !== true) return true
  }
  if (value.additionalCostParts !== undefined && (!Array.isArray(value.additionalCostParts)
    || value.additionalCostParts.length < 1 || value.additionalCostParts.length > 4
    || value.additionalCostParts.some((part, index) => costPartError(part, `additionalCostParts[${index}]`) !== null))) return true
  return false
}

function topOfLibraryPlayError(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return true
  if (value.cards !== undefined) {
    return Object.keys(value).some((key) => !['cards', 'oncePerTurn', 'asThoughFlash', 'grantHasteUntilEndOfTurn', 'entryCounters', 'sharesTypeWithExiledWithSource', 'additionalCostParts'].includes(key))
      || value.cards === null || typeof value.cards !== 'object' || Array.isArray(value.cards)
      || OBJECT_FILTER.check(value.cards, 'cards') !== null
      || value.oncePerTurn !== undefined && value.oncePerTurn !== true
      || value.asThoughFlash !== undefined && value.asThoughFlash !== true
      || value.grantHasteUntilEndOfTurn !== undefined && value.grantHasteUntilEndOfTurn !== true
      || value.sharesTypeWithExiledWithSource !== undefined && value.sharesTypeWithExiledWithSource !== true
      || value.additionalCostParts !== undefined && (!Array.isArray(value.additionalCostParts)
        || value.additionalCostParts.length < 1 || value.additionalCostParts.length > 4
        || value.additionalCostParts.some((part, index) => costPartError(part, `additionalCostParts[${index}]`) !== null))
      || value.entryCounters !== undefined && castFromZonePermissionError({ zones: ['graveyard'], entryCounters: value.entryCounters }) !== null
  }
  return OBJECT_FILTER.check(value, 'playFromTopOfLibrary') !== null
}

const MANA_COST_KEYS = new Set(['generic', 'white', 'blue', 'black', 'red', 'green', 'colorless'])
function zoneKeywordGrantError(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return true
  if (Object.keys(value).some((key) => !['zone', 'cards', 'keyword', 'manaCost'].includes(key)) || value.zone !== 'graveyard') return true
  if (value.cards === null || typeof value.cards !== 'object' || Array.isArray(value.cards)
    || OBJECT_FILTER.check(value.cards, 'cards') !== null) return true
  if (['retrace', 'escape', 'mayhem', 'jumpStart', 'scavenge'].includes(value.keyword)) return value.manaCost !== undefined
  if (value.keyword === 'flashback') {
    if (value.manaCost === undefined) return false
    const cost = value.manaCost
    return cost === null || typeof cost !== 'object' || Array.isArray(cost) || !Object.keys(cost).length
      || Object.entries(cost).some(([key, amount]) => !MANA_COST_KEYS.has(key) || !Number.isSafeInteger(amount) || amount < 0 || amount > 20)
  }
  if (value.keyword !== 'unearth') return true
  const cost = value.manaCost
  return cost === null || typeof cost !== 'object' || Array.isArray(cost) || !Object.keys(cost).length
    || Object.entries(cost).some(([key, amount]) => !MANA_COST_KEYS.has(key) || !Number.isSafeInteger(amount) || amount < 1 || amount > 20)
}

const ATTACK_TAX_DEFENDERS = new Set(['player', 'planeswalkers', 'playerAndPlaneswalkers'])
function attackTaxError(value) {
  return value === null || typeof value !== 'object' || Array.isArray(value)
    || Object.keys(value).some((key) => !['generic', 'genericCount', 'attackers', 'attacking'].includes(key))
    || combatCostError({ ...(value.generic !== undefined ? { generic: value.generic } : {}),
      ...(value.genericCount !== undefined ? { genericCount: value.genericCount } : {}) }) !== null
    || value.attackers !== undefined && (!value.attackers || typeof value.attackers !== 'object' || Array.isArray(value.attackers)
      || OBJECT_FILTER.check(value.attackers, 'attackers') !== null)
    || !ATTACK_TAX_DEFENDERS.has(value.attacking)
}

export function combatCostError(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return 'expected an object'
  const keys = Object.keys(value)
  if (!keys.every((k) => ['generic', 'genericCount', 'sacrifice', 'attackerFilter'].includes(k))) return 'expected generic, genericCount, sacrifice, or attackerFilter'
  const coreKeys = keys.filter((k) => k !== 'attackerFilter')
  if (coreKeys.length !== 1) return 'expected generic, genericCount or sacrifice'
  if (value.attackerFilter !== undefined && (!value.attackerFilter || typeof value.attackerFilter !== 'object'
    || Array.isArray(value.attackerFilter) || OBJECT_FILTER.check(value.attackerFilter, 'attackerFilter') !== null)) {
    return 'expected an attackerFilter'
  }
  if (value.sacrifice !== undefined) return value.sacrifice && typeof value.sacrifice === 'object' && !Array.isArray(value.sacrifice)
    && OBJECT_FILTER.check(value.sacrifice, 'sacrifice') === null ? null : 'expected a sacrifice filter'
  if (value.generic !== undefined && !(Number.isSafeInteger(value.generic) && value.generic >= 1 && value.generic <= 20)) {
    return 'expected generic 1-20'
  }
  if (value.genericCount !== undefined && (value.genericCount === null || typeof value.genericCount !== 'object'
    || QUANTITY.check(value.genericCount, 'genericCount') !== null)) return 'expected a quantity'
  return null
}

const GRANTED_SPELL_KEYWORDS = new Set(['Cascade', 'Deathtouch', 'Rebound', 'Convoke', 'Lifelink', 'Improvise', 'Delve', 'Split second', 'Conspire', 'Demonstrate', 'Storm', 'Assist'])
function grantedSpellKeywordsError(value) {
  return value === null || typeof value !== 'object' || Array.isArray(value)
    || Object.keys(value).some((key) => !['spells', 'fromHand', 'fromExile', 'notFromHand', 'keywords', 'firstThisTurn', 'firstMatchingCategory', 'maxManaValue'].includes(key))
    || value.firstThisTurn !== undefined && value.firstThisTurn !== true
    || value.firstMatchingCategory !== undefined && !['fromExile', 'notFromHand', 'instantOrSorcery', 'nonlegendaryArtifact', 'nonlegendaryCreature'].includes(value.firstMatchingCategory)
    || value.maxManaValue !== undefined && QUANTITY.check(value.maxManaValue, 'maxManaValue') !== null
    || value.spells === null || typeof value.spells !== 'object' || Array.isArray(value.spells)
    || OBJECT_FILTER.check(value.spells, 'spells') !== null
    || value.fromHand !== undefined && value.fromHand !== true
    || value.fromExile !== undefined && value.fromExile !== true
    || value.notFromHand !== undefined && value.notFromHand !== true
    || !Array.isArray(value.keywords) || value.keywords.length < 1 || value.keywords.length > 4
    || !value.keywords.every((keyword) => GRANTED_SPELL_KEYWORDS.has(keyword))
}

export function playerStaticError(path, ability) {
  if (Object.keys(ability).some((key) => !['kind', 'affectedPlayers', 'playerEffect', 'condition'].includes(key))) {
    return `${path}: a player static has only players, an effect and a condition`
  }
  if (!['you', 'opponents', 'all', 'active', 'nonActive', 'enchantedController', 'enchantedControllerOpponents', 'enchantedPlayer', 'defendingOfSource', 'opponentsWhoAttackedYouOrPlaneswalkerThisTurn'].includes(ability.affectedPlayers)) {
    return `${path}.affectedPlayers: invalid players`
  }
  const entries = Object.entries(ability.playerEffect ?? {})
  if (entries.length !== 1 || !entries.every(([key, value]) => PLAYER_EFFECTS[key] === 'flag' ? value === true
    : PLAYER_EFFECTS[key] === 'filter' ? value !== null && typeof value === 'object' && !Array.isArray(value)
      && OBJECT_FILTER.check(value, key) === null
    : PLAYER_EFFECTS[key] === 'topOfLibraryPlay' ? !topOfLibraryPlayError(value)
    : PLAYER_EFFECTS[key] === 'spellKeywords' ? !grantedSpellKeywordsError(value)
    : PLAYER_EFFECTS[key] === 'attackTax' ? !attackTaxError(value)
    : PLAYER_EFFECTS[key] === 'zoneKeyword' ? !zoneKeywordGrantError(value)
    : PLAYER_EFFECTS[key] === 'graveyardCast' ? !graveyardCastError(value)
    : PLAYER_EFFECTS[key] === 'graveyardLandPlay' ? !graveyardLandPlayError(value)
    : PLAYER_EFFECTS[key] === 'freeCastStatic' ? !freeCastStaticError(value)
    : PLAYER_EFFECTS[key] === 'exilePlay' ? !exilePlayError(value)
    : PLAYER_EFFECTS[key] === 'specialActionCost' ? specialActionCostValid(value)
    : PLAYER_EFFECTS[key] === 'grantHandForetell' ? value !== null && typeof value === 'object' && !Array.isArray(value)
      && Object.keys(value).length === 1 && Number.isSafeInteger(value.costReduction) && value.costReduction >= 0 && value.costReduction <= 20
    : PLAYER_EFFECTS[key] === 'kindLimit' ? !kindLimitError(value)
    : PLAYER_EFFECTS[key] === 'protectionList' ? Array.isArray(value) && value.length >= 1 && value.length <= 8
      && value.every((entry) => typeof entry === 'string' || (entry && typeof entry === 'object' && !Array.isArray(entry) && typeof entry.kind === 'string'))
    : PLAYER_EFFECTS[key] === 'stringList' ? Array.isArray(value) && value.length >= 1 && value.length <= 8
      && value.every((entry) => typeof entry === 'string' && entry.length > 0 && entry.length <= 64)
    : PLAYER_EFFECTS[key] === 'count' ? Number.isSafeInteger(value) && value >= 0 && value <= 99
      : PLAYER_EFFECTS[key] === 'counterType' ? typeof value === 'string' && value.length > 0 && value.length <= 40
        : PLAYER_EFFECTS[key] === 'change' && Number.isSafeInteger(value) && value !== 0 && Math.abs(value) <= 99)) {
    return `${path}.playerEffect: invalid player effect`
  }
  if (ability.condition !== undefined) return CONDITION.check(ability.condition, `${path}.condition`)
  return null
}

const STATIC_CARD_TYPES = new Set(['Artifact', 'Creature', 'Enchantment', 'Land'])
const STATIC_SUBTYPE = /^[A-Z][A-Za-z'-]{1,30}$/
export function characteristicChangeError(path, ability) {
  for (const key of ['basePower', 'baseToughness']) {
    if (ability[key] !== undefined && !(Number.isSafeInteger(ability[key]) && ability[key] >= 0 && ability[key] <= 99)) {
      return `${path}.${key}: expected an integer from 0 to 99`
    }
  }
  const list = (value, valid, max) => Array.isArray(value) && value.length > 0 && value.length <= max
    && new Set(value).size === value.length && value.every(valid)
  if (ability.addTypes !== undefined && !list(ability.addTypes, (type) => STATIC_CARD_TYPES.has(type), 4)) {
    return `${path}.addTypes: expected card types`
  }
  if (ability.addSubtypes !== undefined && !list(ability.addSubtypes, (type) => typeof type === 'string' && STATIC_SUBTYPE.test(type), 8)) {
    return `${path}.addSubtypes: expected subtypes`
  }
  if (ability.setBasicLandSubtype !== undefined
    && !['Plains', 'Island', 'Swamp', 'Mountain', 'Forest'].includes(ability.setBasicLandSubtype)) {
    return `${path}.setBasicLandSubtype: expected a basic land type`
  }
  for (const key of ['setColors', 'addColors']) {
    if (ability[key] !== undefined && !(key === 'setColors' && Array.isArray(ability[key]) && ability[key].length === 0)
      && !list(ability[key], (color) => ['W', 'U', 'B', 'R', 'G'].includes(color), 5)) {
      return `${path}.${key}: expected colors`
    }
  }
  if (ability.setColors !== undefined && ability.addColors !== undefined) return `${path}.addColors: colors are set or added, not both`
  for (const key of ['replaceTypes', 'removeCreatureTypes', 'loseAllAbilities']) {
    if (ability[key] !== undefined && ability[key] !== true) return `${path}.${key}: expected true`
  }
  if (ability.replaceTypes && (!ability.addTypes || ability.removeCreatureTypes)) return `${path}.replaceTypes: needs addTypes`
  return null
}

export function grantAbilitiesError(path, ability) {
  if (ability.grantAbilities === undefined) return null
  if (!Array.isArray(ability.grantAbilities) || ability.grantAbilities.length < 1 || ability.grantAbilities.length > 4) {
    return `${path}.grantAbilities: expected 1-4 abilities`
  }
  for (const [index, granted] of ability.grantAbilities.entries()) {
    const grantPath = `${path}.grantAbilities[${index}]`
    if (!granted || typeof granted !== 'object' || !['activated', 'triggered'].includes(granted.kind)) {
      return `${grantPath}: expected an activated or triggered ability`
    }
    if (granted.grantedToAttached !== undefined) return `${grantPath}.grantedToAttached: not in a granted ability`
    const problem = (granted.kind === 'activated' ? activatedError(grantPath, granted) : triggeredError(grantPath, granted))
      ?? targetsError(grantPath, granted.targets)
      ?? (granted.modes !== undefined ? modesError(grantPath, granted) : granted.mana ? null : effectError(grantPath, granted.effect))
    if (problem) return problem
  }
  return null
}
