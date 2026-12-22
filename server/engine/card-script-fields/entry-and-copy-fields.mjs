// Entry replacement, copy-on-entry, entry counter, and entry choice fields.
import { CONDITION, QUANTITY } from '../quantities.mjs'
import { validateProgram } from '../interpreter.mjs'

const TYPE_WORD = /^[A-Z][A-Za-z'-]{0,39}$/
const COLORS = new Set(['W', 'U', 'B', 'R', 'G'])
const COUNTER_TYPE = /^(?:[+-]1\/[+-]1|[a-z][a-z -]{0,29})$/
const ENTRY_CHOICE_KINDS = new Set(['color', 'creatureType', 'opponent', 'player', 'basicLandType', 'protector', 'landType', 'twoPlayers', 'number', 'numberGreaterThanZero', 'letter', 'consonantNoNRST', 'word', 'word4Plus', 'word5Plus'])
const CHOICE_WORD = /^[A-Z][A-Za-z' -]{0,39}$/

const words = (value, max) => Array.isArray(value) && value.length >= 1 && value.length <= max
  && value.every((word) => typeof word === 'string' && TYPE_WORD.test(word))

function filterOk(filter, depth = 0) {
  if (!filter || typeof filter !== 'object' || Array.isArray(filter) || depth > 2) return false
  return Object.entries(filter).every(([key, value]) => {
    if (key === 'types' || key === 'anyTypes') return words(value, 4)
    if (key === 'subtype') return typeof value === 'string' && TYPE_WORD.test(value)
    if (key === 'controller') return value === 'you' || value === 'opponents'
    if (key === 'enteredThisTurn') return value === true
    if (key === 'putIntoGraveyardFromBattlefieldThisTurn') return value === true
    if (key === 'not') return filterOk(value, depth + 1)
    if (key === 'statCompare') return value && typeof value === 'object' && Object.keys(value).sort().join() === 'compare,stat,to'
      && value.stat === 'manaValue' && ['lte', 'lt'].includes(value.compare) && value.to?.manaSpent === 'total' && Object.keys(value.to).length === 1
    if (key === 'anyOf') return Array.isArray(value) && value.length >= 1 && value.length <= 4
      && value.every((item) => filterOk(item, depth + 1))
    if (key === 'power') return value && typeof value === 'object'
      && Object.entries(value).every(([op, n]) => ['gte', 'lte'].includes(op) && Number.isSafeInteger(n) && n >= 0 && n <= 99)
    return false
  })
}

function exceptionsOk(exceptions) {
  if (exceptions === undefined) return true
  if (!exceptions || typeof exceptions !== 'object' || Array.isArray(exceptions)) return false
  return Object.entries(exceptions).every(([key, value]) => {
    if (['addTypes', 'addSubtypes', 'removeSupertypes', 'addKeywords'].includes(key)) return words(value, 6)
    if (key === 'power' || key === 'toughness') return Number.isSafeInteger(value) && value >= 0 && value <= 99
    if (key === 'setColors' || key === 'addColors') return Array.isArray(value) && value.length <= 5 && value.every((color) => COLORS.has(color))
    if (key === 'name') return typeof value === 'string' && value.length >= 1 && value.length <= 100
    if (key === 'addTriggers') return Array.isArray(value) && value.length >= 1 && value.length <= 4 && value.every((ability) => ability?.kind === 'triggered')
    if (key === 'addActivated') return Array.isArray(value) && value.length >= 1 && value.length <= 4 && value.every((ability) => ability?.kind === 'activated')
    if (key === 'entryCounters') {
      return Array.isArray(value) && value.length >= 1 && value.length <= 3 && value.every((entry) => entry && typeof entry === 'object'
        && typeof entry.counterType === 'string' && Object.keys(entry).every((name) => ['counterType', 'x', 'ifType', 'ifYouControl'].includes(name)))
    }
    if (key === 'graveyards') return value === true
    if (key === 'goadsOthersWithSameName') return value === true
    if (key === 'exileWithCounter') return typeof value === 'string' && /^[a-z][a-z -]{0,30}$/.test(value)
    if (key === 'addKeywordsIfType') return value && typeof value === 'object' && Object.keys(value).sort().join() === 'keywords,type'
      && TYPE_WORD.test(value.type ?? '') && words(value.keywords, 4)
    if (key === 'ifEmbalmed') return exceptionsOk(value)
    if (key === 'noManaCost') return value === true
    if (key === 'keepOriginalColors') return value === true
    if (key === 'keepOwnRuleStatics') return value === true
    if (key === 'keepOwnPowerToughness') return value === true
    if (key === 'vanishingIfLacks') return Number.isSafeInteger(value) && value >= 1 && value <= 20
    if (key === 'entersTapped') return value === true
    if (key === 'copyTargetCounters') return value === true
    if (key === 'cdaPower' || key === 'cdaToughness') return QUANTITY.check(value, key) === null
    return false
  })
}

const entersAsCopy = (value) => (value && typeof value === 'object' && !Array.isArray(value)
  && Object.keys(value).every((key) => ['from', 'prompt', 'exceptions', 'condition', 'whenYouDo'].includes(key))
  && (value.whenYouDo === undefined || value.whenYouDo === 'exileCopiedCard' || value.whenYouDo === 'tapAndLockCopiedWhileControlled')
  && (value.condition === undefined || CONDITION.check(value.condition, 'condition') === null)
  && filterOk(value.from) && typeof value.prompt === 'string' && value.prompt.length >= 1 && value.prompt.length <= 200
  && exceptionsOk(value.exceptions) ? null : 'expected { from, prompt, exceptions? }')

const entersWithCounters = (value) => (value && typeof value === 'object' && !Array.isArray(value)
  && COUNTER_TYPE.test(value.counterType ?? '')
  && Object.keys(value).every((key) => ['counterType', 'amount', 'count', 'ifCastFrom'].includes(key))
  && (value.amount === undefined) !== (value.count === undefined)
  && (value.amount === undefined || Number.isSafeInteger(value.amount) && value.amount >= 1 && value.amount <= 20)
  && (value.count === undefined || value.count !== null && typeof value.count === 'object' && QUANTITY.check(value.count, 'count') === null)
  && (value.ifCastFrom === undefined || value.ifCastFrom === 'notHand')
  ? null : 'expected { counterType, amount | count, ifCastFrom? }')

const entryCounterChoice = (value) => (value && typeof value === 'object' && !Array.isArray(value)
  && Object.keys(value).length === 1 && Array.isArray(value.choices) && value.choices.length >= 2 && value.choices.length <= 10
  && value.choices.every((kinds) => Array.isArray(kinds) && kinds.length >= 1 && kinds.length <= 3
    && kinds.every((kind) => COUNTER_TYPE.test(kind)))
  ? null : 'expected { choices: [[counter type, ...], ...] }')

const entryCardName = (value) => (['any', 'nonland', 'noncreatureNonland'].includes(value)
  ? null : "expected 'any', 'nonland', or 'noncreatureNonland'")

const entryChoice = (value) => (ENTRY_CHOICE_KINDS.has(value) || value && typeof value === 'object' && Object.keys(value).length === 1
  && (Array.isArray(value.options) && value.options.length >= 2 && value.options.length <= 10 && value.options.every((option) => CHOICE_WORD.test(option))
    || Array.isArray(value.eachPlayer) && value.eachPlayer.length >= 2 && value.eachPlayer.length <= 10 && value.eachPlayer.every((option) => CHOICE_WORD.test(option)))
  ? null : 'expected a kind of choice or { options }')

const entryRemoveAllCounters = (value) => (value && typeof value === 'object' && !Array.isArray(value)
  && Object.keys(value).length === 1 && COUNTER_TYPE.test(value.counterType ?? '')
  ? null : 'expected { counterType }')

const boolTrue = (value) => (value === true ? null : 'expected true')
const smallPosInt = (value) => (Number.isSafeInteger(value) && value >= 1 && value <= 20
  ? null : 'expected integer between 1 and 20')

export default {
  spell: {
    afterCombatOnly: boolTrue,
  },
  permanentSpell: {
    entersAsCopy,
    entryProgram: (value) => {
      if (!value || typeof value !== 'object' || Array.isArray(value) || value.type !== 'effectProgram'
        || typeof value.label !== 'string' || !Array.isArray(value.program) || value.program.length < 1 || value.program.length > 20
        || Object.keys(value).some((key) => !['type', 'label', 'program', 'alsoOnTurnFaceUp'].includes(key))
        || (value.alsoOnTurnFaceUp !== undefined && value.alsoOnTurnFaceUp !== true)) {
        return 'expected an effectProgram instruction { type, label, program }'
      }
      return validateProgram(value.program)
    },
    turnedFaceUpProgram: (value) => {
      if (!value || typeof value !== 'object' || Array.isArray(value) || value.type !== 'effectProgram'
        || typeof value.label !== 'string' || !Array.isArray(value.program) || value.program.length < 1 || value.program.length > 20
        || Object.keys(value).some((key) => !['type', 'label', 'program'].includes(key))) {
        return 'expected an effectProgram instruction { type, label, program }'
      }
      return validateProgram(value.program)
    },
    entryCounterChoice,
    entryCardName,
    entryChoice,
    entryRemoveAllCounters,
    entryCountersFromRollX: (value) => (value && typeof value === 'object' && !Array.isArray(value)
      && Number.isSafeInteger(value.sides) && value.sides >= 2 && value.sides <= 20
      && typeof value.counterType === 'string' && value.counterType.length > 0
      ? null : 'expected { sides, counterType }'),
    entryRemoveAllCountersChoice: (value) => (value && typeof value === 'object' && !Array.isArray(value)
      && typeof value.counterType === 'string' && value.counterType.length > 0
      && Number.isSafeInteger(value.multiplier) && value.multiplier >= 1 && value.multiplier <= 10
      ? null : 'expected { counterType, multiplier, where? }'),
    asEntersDeadpoolExchange: boolTrue,
  },
  static: {
    entersUntapped: boolTrue,
    entersWithCounters,
    entersWithCountersCopySourceKinds: boolTrue,
    // Tokens, counters, copy replacements, and entry statics (P6.4C, P6.5C, P6.5F).
    offBattlefieldCreatureInsect11: boolTrue,
    doubleCountersPutByController: boolTrue,
    halveCountersPutByOpponents: boolTrue,
    spaceSculptor: boolTrue,
    grantModular: smallPosInt,
    grantBloodthirst: smallPosInt,
    tapPermanentManaTriple: boolTrue,
    rayamiBloodCounterKeywords: boolTrue,
    bludgeonBrawlEquipment: boolTrue,
    echoZeroAlternative: boolTrue,
    entryPlusOneEqualSourcePowerAndMutant: boolTrue,
    moonlitMeditationTokenReplacement: boolTrue,
    cantBeBlockedIfPowerAtMost: (value) => (Number.isSafeInteger(value) && value >= 0 && value <= 20
      ? null : 'expected integer 0..20'),
    selfEquipCostReduction: smallPosInt,
    extraBushido: smallPosInt,
    esixFirstTokenReplacement: boolTrue,
    inheritsOpponentCreatureActivatedAbilities: boolTrue,
    firstHistoricSpellHasConvoke: boolTrue,
    assembleContraptionDouble: boolTrue,
    diligentZookeeperStatic: boolTrue,
    zinniaBasePowerOneBonus: boolTrue,
    grantCreatureSpellsOffspringTwo: boolTrue,
    ignoresLegendRuleForControllerSpiders: boolTrue,
    opponentsCantForceSacrifice: boolTrue,
    landsCantEnterBattlefield: boolTrue,
  },
  triggers: [
    'p65cYouActivateAbilityTargetingCreatureOrPlayer',
    'p65cPermanentBecomesTargetOfSingleTargetAbility',
    'p65cPermanentTransformsIntoPhyrexian',
    'p65cAnotherNonlandReturnedToHand',
    'p65cYouSacrificeNontokenElemental',
  ],
}
