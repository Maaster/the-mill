// Alternative & keyword cast-option fields: Harmonize, Prototype, Sneak,
// Freerunning, Mayhem, Prowl, Escape, Awaken, Recover, Plot, Overload,
// Strive, Splice, Impending, Disturb, Read Ahead, and catalog spell keywords.
import { isHybridKeywordCost } from '../mana-ability-helpers.mjs'

const MANA_KEYS = ['generic', 'white', 'blue', 'black', 'red', 'green', 'colorless']
const COLORS = ['W', 'U', 'B', 'R', 'G']
const size = (value) => Number.isSafeInteger(value) && value >= 0 && value <= 99

const plainManaCost = (cost) => (cost && typeof cost === 'object' && !Array.isArray(cost)
  && Object.entries(cost).every(([key, value]) => MANA_KEYS.includes(key) && Number.isSafeInteger(value) && value >= 0 && value <= 99)
  && Object.values(cost).some((value) => value > 0) ? null : 'expected a mana cost')

const plainManaOrZero = (cost) => (cost && typeof cost === 'object' && !Array.isArray(cost)
  && Object.entries(cost).every(([key, value]) => MANA_KEYS.includes(key) && Number.isSafeInteger(value) && value >= 0 && value <= 99)
  ? null : 'expected a mana cost')

const boolTrue = (value) => (value === true ? null : 'expected true')
const spellCastCostPart = (part) => (part && typeof part === 'object' && !Array.isArray(part) ? null : 'expected cost part')

const castKeywordGrantError = (grant) => {
  if (!grant || typeof grant !== 'object' || Array.isArray(grant)) return 'expected a keyword grant object'
  const allowed = ['keyword', 'cards', 'zone', 'manaCost', 'useManaCost', 'genericReduction', 'value', 'castFromGraveyard', 'firstMatchingCategory', 'affectedPlayers', 'yourTurnOnly', 'condition']
  if (Object.keys(grant).some((k) => !allowed.includes(k))) return 'unknown field in castKeywordGrant'
  if (!['emerge', 'evoke', 'madness', 'miracle', 'casualty', 'freerunning', 'prowl', 'warp', 'sneak'].includes(grant.keyword)) {
    return 'invalid castKeywordGrant.keyword'
  }
  if (grant.cards !== undefined && (!grant.cards || typeof grant.cards !== 'object' || Array.isArray(grant.cards))) return 'invalid castKeywordGrant.cards'
  if (grant.manaCost !== undefined && plainManaOrZero(grant.manaCost) !== null) return 'invalid castKeywordGrant.manaCost'
  if (grant.genericReduction !== undefined && (!Number.isSafeInteger(grant.genericReduction) || grant.genericReduction < 0 || grant.genericReduction > 20)) {
    return 'invalid genericReduction'
  }
  if (grant.value !== undefined && (!Number.isSafeInteger(grant.value) || grant.value < 1 || grant.value > 20)) return 'invalid value'
  return null
}

const hybridOrPlainManaCost = (cost) => (plainManaCost(cost) === null || isHybridKeywordCost(cost)
  ? null : 'expected a mana cost')

const subtypes = (list) => (Array.isArray(list) && list.length >= 1 && list.length <= 4
  && list.every((name) => typeof name === 'string' && /^[A-Z][a-z]+$/.test(name)) ? null : 'expected creature types')

const exileCount = (count) => (Number.isSafeInteger(count) && count >= 1 && count <= 10 ? null : 'expected a count from 1 to 10')

const spliceProblem = (splice) => (splice && typeof splice === 'object' && Object.keys(splice).length === 2
  && ['Arcane', 'instantOrSorcery'].includes(splice.onto) && plainManaCost(splice.cost) === null ? null : 'expected { cost, onto }')

export default {
  spell: {
    harmonizeCost: plainManaCost,
    beamMeUpCost: plainManaCost,
    sneakCost: hybridOrPlainManaCost,
    freerunningCost: hybridOrPlainManaCost,
    mayhemCost: hybridOrPlainManaCost,
    prowlCost: plainManaCost,
    prowlSubtypes: subtypes,
    escapeCost: plainManaCost,
    escapeExileCount: exileCount,
    awakenCost: plainManaCost,
    awakenAmount: (amount, _path, spell) => (Number.isSafeInteger(amount) && amount >= 1 && amount <= 10 && spell.awakenCost
      ? null : 'expected 1-10, with an awaken cost'),
    recoverCost: plainManaCost,
    plotCost: plainManaCost,
    overloadCost: plainManaCost,
    striveCost: plainManaCost,
    splice: spliceProblem,
    madnessX: boolTrue,
    madnessLifePayment: (v) => (Number.isSafeInteger(v) && v >= 1 && v <= 99 ? null : 'expected 1-99'),
    overloadXMultiplier: (v) => (Number.isSafeInteger(v) && v >= 1 && v <= 4 ? null : 'expected 1-4'),
    cleaveX: boolTrue,
    freerunningX: boolTrue,
    freerunningParts: (v) => (Array.isArray(v) && v.length >= 1 && v.length <= 4 && v.every((p) => spellCastCostPart(p) === null)
      ? null : 'expected 1-4 cost parts'),
    surgeXMultiplier: (v) => (Number.isSafeInteger(v) && v >= 1 && v <= 4 ? null : 'expected 1-4'),
    kickedSplitSecond: boolTrue,
    kickedDivideAmount: (v) => (Number.isSafeInteger(v) && v >= 1 && v <= 99 ? null : 'expected 1-99'),
    kickedAnyTarget: boolTrue,
    kickerEffect: (v) => (Array.isArray(v) && v.length >= 1 && v.length <= 8 ? null : 'expected kickerEffect instructions'),
    selfStackTargetTax: (v) => (Number.isSafeInteger(v) && v >= 1 && v <= 20 ? null : 'expected 1-20'),
    spliceParts: (v) => (Array.isArray(v) && v.length >= 1 && v.length <= 4 && v.every((p) => spellCastCostPart(p) === null)
      ? null : 'expected 1-4 splice cost parts'),
    spliceTwoTargets: boolTrue,
    demonstrate: boolTrue,
    treasureOnlyAlternativeMana: plainManaOrZero,
    asCastMountCheck: boolTrue,
  },
  permanentSpell: {
    prototype: (prototype, _path, spell) => (spell.permanentType === 'creature' && prototype && typeof prototype === 'object'
      && Object.keys(prototype).every((key) => ['cost', 'power', 'toughness', 'colors'].includes(key))
      && prototype.cost && typeof prototype.cost === 'object'
      && Object.entries(prototype.cost).every(([key, value]) => MANA_KEYS.includes(key) && Number.isSafeInteger(value) && value >= 0 && value <= 99)
      && size(prototype.power) && size(prototype.toughness)
      && Array.isArray(prototype.colors) && prototype.colors.every((color) => COLORS.includes(color))
      && new Set(prototype.colors).size === prototype.colors.length
      ? null : 'expected { cost, power, toughness, colors } on a creature'),
    sneak: hybridOrPlainManaCost,
    freerunning: hybridOrPlainManaCost,
    mayhem: hybridOrPlainManaCost,
    prowl: plainManaCost,
    prowlSubtypes: subtypes,
    escape: plainManaCost,
    escapeExileCount: exileCount,
    plot: plainManaCost,
    impending: (value) => (value && typeof value === 'object' && !Array.isArray(value)
      && Object.keys(value).every((key) => ['cost', 'amount'].includes(key))
      && Number.isSafeInteger(value.amount) && value.amount >= 1 && value.amount <= 20
      ? plainManaCost(value.cost) : 'expected { cost, amount }'),
    disturb: plainManaCost,
    readAhead: (chapter) => (Number.isSafeInteger(chapter) && chapter >= 2 && chapter <= 9
      ? null : 'expected the final chapter number (2-9)'),
    moreThanMeetsTheEye: plainManaCost,
    emerge: plainManaOrZero,
    emergeFrom: (v) => (['creature', 'artifact'].includes(v) ? null : 'expected creature or artifact'),
    madnessLifePayment: (v) => (Number.isSafeInteger(v) && v >= 1 && v <= 99 ? null : 'expected 1-99'),
    conditionalCascade: (v) => (v && typeof v === 'object' ? null : 'expected condition'),
    treasureOnlyAlternativeMana: plainManaOrZero,
    delveLinked: boolTrue,
    warpLifeCost: (value) => (Number.isSafeInteger(value) && value >= 1 && value <= 20 ? null : 'expected integer 1-20'),
    warpFromGraveyard: boolTrue,
    castFromGraveyardIfNonZombieDied: boolTrue,
    grantsBeamMeUpFromGraveyard: boolTrue,
    entersCounterIfCastFromGraveyard: boolTrue,
  },
  static: {
    delveKeywords: (v) => (Array.isArray(v) && v.length >= 1 && v.length <= 20 && v.every((k) => typeof k === 'string')
      ? null : 'expected keyword list'),
    avernaCascadeLand: boolTrue,
    artifactManaGivesSplitSecond: boolTrue,
    prohibitsLifeOrNonlandSacrificeCost: boolTrue,
    castKeywordGrant: castKeywordGrantError,
    warpFromGraveyard: boolTrue,
    castFromGraveyardIfNonZombieDied: boolTrue,
    grantsBeamMeUpFromGraveyard: boolTrue,
    grantsArtifactReplicate: plainManaCost,
    creaturesEnterTappedAndAttackingWhileAttacking: boolTrue,
    cantBeBeamedUp: boolTrue,
  },
  triggers: [
    'attachedCreatureTransforms',
    'selfSacrificedForEmerge',
    'selfTappedForTeamwork',
    'youDiscover',
    'stackObjectPutOnStack',
    'youCopySpell',
  ],
  catalogSpellKeywords: [
    'Harmonize', 'Beam me up', 'Replicate', 'Sneak', 'Freerunning', 'Mayhem',
    'Prowl', 'Dredge', 'Escape', 'Transmute', 'Recover', 'Awaken',
    'Plot', 'Overload', 'Strive', 'Splice',
    'Emerge', 'Madness', 'Cleave', 'Demonstrate', 'Delve', 'Convoke',
    'Bargain', 'Surge', 'Offering', 'Split second',
    'Haunt', 'Encore', 'Eternalize', 'Boast', 'Behold',
    'Escalate', 'Bestow', 'Blitz', 'Dash', 'Squad', 'Unearth', 'Gift',
    'Spree', 'Paradigm', 'Suspend', 'Firebending', 'Bushido', 'Ward',
  ],
}
