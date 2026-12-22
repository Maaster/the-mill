import { hasPerSeatShroudBypass } from '../engine/domains/combat-statics.mjs'
import { matchesStructuredProtection } from '../engine/protection-helpers.mjs'
import {
  NUMERIC_KEYWORDS,
  hasCreatureSubtype,
  isCreature,
  state,
} from './shared.mjs'

// ZC23: the catalog lists "Hexproof" beside "Hexproof from" for every
// "hexproof from <quality>" card; such a card has only the narrower ability
// (702.11d), read from its hexproof-from qualities (rules-targeting.mjs).
const PLAIN_HEXPROOF = /(?:^|\n|, |; )hexproof(?! from)\b/i
export function withoutCatalogHexproofOfHexproofFrom(keywords, oracleText) {
  const lower = keywords.map((keyword) => typeof keyword === 'string' ? keyword.toLocaleLowerCase('en') : keyword)
  if (!lower.includes('hexproof from') || !lower.includes('hexproof') || PLAIN_HEXPROOF.test(oracleText ?? '')) return keywords
  return keywords.filter((keyword) => typeof keyword !== 'string' || keyword.toLocaleLowerCase('en') !== 'hexproof')
}

// RW5: the catalog lists every "protection from <quality>" of a creature's text as its keyword, those it only gives to others
// or gains too (Mystic Familiar, Hunted Horror); it has the ones of its keyword lines (702.16).
export function withOwnProtections(keywords, oracleText, typeLine) {
  if (!/\bCreature\b/.test(typeLine ?? '') || !/protection from /i.test(oracleText ?? '')
    || !keywords.some((keyword) => typeof keyword === 'string' && /^protection from /i.test(keyword))) return keywords
  const lines = String(oracleText).replace(/\([^)]*\)/g, '').replace(/"[^"]*"/g, '').split('\n')
    .map((line) => line.trim().replace(/^[^—]{1,40} — /, '').toLocaleLowerCase('en'))
    .filter((line) => !line.endsWith('.'))
  return keywords.map((keyword) => typeof keyword === 'string' && /^protection from /i.test(keyword) ? keyword.split(';', 1)[0].trim() : keyword)
    .filter((keyword) => typeof keyword !== 'string' || !/^protection from /i.test(keyword)
      || lines.some((line) => line.includes(keyword.toLocaleLowerCase('en'))))
}

export function hasKeyword(characteristics, keyword) {
  return characteristics.keywords.some((candidate) =>
    typeof candidate === 'string' && candidate.toLowerCase() === keyword.toLowerCase())
}

export function isValidKeywordValues(values) {
  return values === undefined || (values !== null
    && typeof values === 'object'
    && !Array.isArray(values)
    && Object.entries(values).length <= NUMERIC_KEYWORDS.size
    && Object.entries(values).every(([keyword, value]) =>
      NUMERIC_KEYWORDS.has(keyword) && Number.isSafeInteger(value) && value >= 0 && value <= 999))
}

const VALID_KEYWORD_COST_NAMES = new Set([
  'Echo', 'Unearth', 'Regenerate', 'Cumulative upkeep', 'Embalm', 'Eternalize',
  'Offspring', 'Prototype', 'Disguise', 'Exhaust', 'Cycling', 'Transmute',
  'Affinitycycling', 'Landcycling', 'Basic landcycling', 'Plainscycling',
  'Islandcycling', 'Swampcycling', 'Mountaincycling', 'Forestcycling',
  'Wizardcycling', 'Slivercycling', 'Halflingcycling', 'Warp', 'Level up',
  'Awaken', 'Megamorph', 'Morph', 'Squad', 'Bestow', 'Harmonize', 'Recover',
  'Aura Swap', 'Reconfigure', 'Disturb', 'More Than Meets the Eye', 'Craft',
  'Mutate', 'Splice onto Arcane',
])

export function isValidKeywordCosts(costs) {
  return costs === undefined || (costs !== null
    && typeof costs === 'object'
    && !Array.isArray(costs)
    && Object.keys(costs).every((keyword) => VALID_KEYWORD_COST_NAMES.has(keyword))
    && Object.entries(costs).every(([keyword, cost]) => {
      const validCost = (item) => item !== null
        && typeof item === 'object'
        && !Array.isArray(item)
        && Object.entries(item).every(([color, value]) =>
          (['generic', 'white', 'blue', 'black', 'red', 'green', 'colorless', 'snow'].includes(color)
            || keyword === 'Cumulative upkeep' && color === 'life')
          && Number.isSafeInteger(value) && value >= 0 && value <= 999)
      return ['Exhaust', 'Regenerate'].includes(keyword) && Array.isArray(cost)
        ? cost.length > 0 && cost.length <= 16 && cost.every(validCost)
        : validCost(cost)
    }))
}

const PROTECTION_CREATURE_SUBTYPES = new Map([
  ['angels', 'Angel'], ['archons', 'Archon'], ['assassins', 'Assassin'],
  ['beasts', 'Beast'], ['clerics', 'Cleric'], ['coyotes', 'Coyote'],
  ['demons', 'Demon'], ['dogs', 'Dog'], ['dragons', 'Dragon'], ['elves', 'Elf'],
  ['goblins', 'Goblin'], ['homarids', 'Homarid'], ['humans', 'Human'],
  ['kavus', 'Kavu'], ['kavu', 'Kavu'], ['robots', 'Robot'], ['spirits', 'Spirit'],
  ['vampires', 'Vampire'], ['werewolves', 'Werewolf'], ['wizards', 'Wizard'],
  ['zombies', 'Zombie'],
])

export function isProtectedFromCard(characteristics, sourceCard, sourceCharacteristics, context = {}) {
  if (!sourceCard) return false
  if (Number.isSafeInteger(characteristics.protectionFromManaValueAtMost)) {
    const manaValue = Number.isSafeInteger(sourceCard.cmc)
      ? sourceCard.cmc
      : Number.isSafeInteger(sourceCard.mana_value) ? sourceCard.mana_value : null
    if (manaValue !== null && manaValue <= characteristics.protectionFromManaValueAtMost) {
      return true
    }
  }
  const helpers = { isCreature, hasCreatureSubtype, matchesObject: state.engineStatics.matchesObject }
  if (Array.isArray(characteristics.protections) && characteristics.protections.length > 0
    && characteristics.protections.some((entry) =>
      matchesStructuredProtection(entry, sourceCard, sourceCharacteristics, context, helpers))) {
    return true
  }
  const protections = characteristics.keywords
    .filter((keyword) => typeof keyword === 'string' && /^protection from /i.test(keyword))
    .flatMap((keyword) => keyword.slice('protection from '.length).toLocaleLowerCase('en').split(/,? (?:and )?from /))
  if (protections.length === 0) return false
  const sourceColors = new Set((sourceCharacteristics?.colors ?? sourceCard.colors ?? [])
    .map((color) => color.toLocaleLowerCase('en')))
  const sourceTypeLine = sourceCharacteristics?.typeLine ?? sourceCard.type_line ?? ''
  return protections.some((quality) => {
    if (quality === 'everything') return true
    if (quality === 'creatures') return isCreature(sourceCard, sourceCharacteristics ?? { typeLine: sourceTypeLine })
    if (quality === 'artifacts') return /\bArtifact\b/i.test(sourceTypeLine)
    if (quality === 'enchantments') return /\bEnchantment\b/i.test(sourceTypeLine)
    if (quality === 'planeswalkers') return /\bPlaneswalker\b/i.test(sourceTypeLine)
    if (quality === 'instants') return /\bInstant\b/i.test(sourceTypeLine)
    if (quality === 'lands') return /\bLand\b/i.test(sourceTypeLine)
    if (quality === 'sorceries') return /\bSorcery\b/i.test(sourceTypeLine)
    if (quality === 'battles') return /\bBattle\b/i.test(sourceTypeLine)
    if (quality === 'kindred') return /\b(?:Kindred|Tribal)\b/i.test(sourceTypeLine)
    if (quality === 'snow') return /\bSnow\b/i.test(sourceTypeLine)
    const colorCount = new Set([...sourceColors].map((color) => ({ white: 'w', blue: 'u', black: 'b', red: 'r', green: 'g' })[color] ?? color)
      .filter((color) => /^[wubrg]$/.test(color))).size
    if (quality === 'multicolored') return colorCount >= 2
    if (quality === 'colorless') return colorCount === 0
    if (quality === 'monocolored') return colorCount === 1
    if (quality === 'arcane') return /\bArcane\b/.test(sourceTypeLine)
    if (quality === 'non-spirit creatures') {
      return isCreature(sourceCard, sourceCharacteristics ?? { typeLine: sourceTypeLine })
        && !hasCreatureSubtype(sourceCard, 'Spirit', sourceCharacteristics)
    }
    const protectedSubtype = PROTECTION_CREATURE_SUBTYPES.get(quality)
    if (protectedSubtype) return hasCreatureSubtype(sourceCard, protectedSubtype, sourceCharacteristics)
    const color = {
      white: 'w',
      blue: 'u',
      black: 'b',
      red: 'r',
      green: 'g',
    }[quality]
    if (color !== undefined) return sourceColors.has(color) || sourceColors.has(quality)
    return matchesStructuredProtection(quality, sourceCard, sourceCharacteristics, context, helpers)
  })
}

export function isTargetableCardFrom(
  found,
  controllerSeatId,
  characteristics,
  sourceCard,
  sourceCharacteristics,
  ignoreHexproof = false,
  context = {},
) {
  if (hasKeyword(characteristics, 'Shroud') && !hasPerSeatShroudBypass(context.turnState, found?.card, controllerSeatId)) return false
  if (isProtectedFromCard(characteristics, sourceCard, sourceCharacteristics, {
    ...context,
    sourceSeatId: context.sourceSeatId ?? controllerSeatId,
    targetSeatId: found?.seat?.id,
  })) return false
  return found.seat.id === controllerSeatId || ignoreHexproof
    || !hasKeyword(characteristics, 'Hexproof')
}
