import {
  isValidKeywordCosts,
  isValidKeywordValues,
} from '../rules-characteristics.mjs'
import { isValidCardImageUrl } from '../decks/card-images.mjs'

const CARD_COLORS = new Set(['W', 'U', 'B', 'R', 'G'])
const BASIC_LAND_TYPES = ['Island', 'Forest', 'Swamp', 'Plains', 'Mountain', 'Wastes']
const VALID_CARD_TYPE_TAGS = new Set([
  'Land', 'Creature', 'Planeswalker', 'Artifact', 'Enchantment', 'Instant', 'Sorcery', 'Battle',
])

export function hasValidCardTags(tags) {
  return tags === undefined || (Array.isArray(tags)
    && tags.length <= 32
    && tags.every((tag) => typeof tag === 'string' && tag.length <= 40
      && (VALID_CARD_TYPE_TAGS.has(tag) || tag === 'Basic Land' || /^[\p{L}\p{N}'’\-]+$/u.test(tag)))
    && new Set(tags).size === tags.length
    && (!tags.includes('Basic Land') || tags.includes('Land')))
}

export function isValidCardKeywords(keywords) {
  return keywords === undefined || (Array.isArray(keywords)
    && keywords.length <= 64
    && keywords.every((keyword) => typeof keyword === 'string' && keyword.length > 0 && keyword.length <= 80))
}

export function hasValidCardManaValue(cmc) {
  return cmc == null || (typeof cmc === 'number' && Number.isFinite(cmc) && cmc >= 0)
}

export function hasValidCardStat(stat) {
  return stat == null || (typeof stat === 'string' && stat.length <= 24)
}

export function hasValidManaCost(manaCost) {
  return manaCost == null || (typeof manaCost === 'string' && manaCost.length <= 120)
}

export function isValidCardTokens(tokens) {
  return tokens === undefined || (Array.isArray(tokens)
    && tokens.length <= 32
    && tokens.every((token) => typeof token?.id === 'string'
      && token.id.length <= 64
      && typeof token.name === 'string'
      && token.name.trim().length > 0
      && token.name.length <= 120
      && typeof token.type_line === 'string'
      && token.type_line.length <= 120
      && typeof token.scryfall_uri === 'string'
      && (token.scryfall_uri.startsWith('https://scryfall.com/card/')
        || token.scryfall_uri.startsWith('https://api.scryfall.com/cards/'))
      && (token.imageUrl === undefined || isValidCardImageUrl(token.imageUrl))
      && (token.mana_cost === undefined || (typeof token.mana_cost === 'string' && token.mana_cost.length <= 120))
      && (token.power === undefined || (typeof token.power === 'string' && token.power.length <= 24))
      && (token.toughness === undefined || (typeof token.toughness === 'string' && token.toughness.length <= 24))
      && (token.loyalty === undefined || (typeof token.loyalty === 'string' && token.loyalty.length <= 24))
      && Array.isArray(token.colors)
      && token.colors.length <= 5
      && token.colors.every((color) => CARD_COLORS.has(color))
      && isValidCardKeywords(token.keywords)
      && isValidKeywordValues(token.keywordValues)
      && isValidKeywordCosts(token.keywordCosts)
      && (token.oracle_text === undefined || (typeof token.oracle_text === 'string' && token.oracle_text.length <= 4000))))
}

export function isValidSideboard(entries) {
  return Array.isArray(entries)
    && entries.every((entry) => typeof entry?.name === 'string'
      && entry.name.trim().length > 0
      && typeof entry.type_line === 'string'
      && hasValidCardManaValue(entry.cmc)
      && hasValidManaCost(entry.mana_cost)
      && hasValidCardTags(entry.tags)
      && isValidCardKeywords(entry.keywords)
      && isValidKeywordValues(entry.keywordValues)
      && isValidCardTokens(entry.tokens)
      && hasValidCardStat(entry.power)
      && hasValidCardStat(entry.toughness)
      && hasValidCardStat(entry.loyalty)
      && isValidCardImageUrl(entry.imageUrl)
      && (entry.backImageUrl === undefined || isValidCardImageUrl(entry.backImageUrl))
      && typeof entry.scryfall_uri === 'string'
      && entry.scryfall_uri.startsWith('https://scryfall.com/card/')
      && Number.isInteger(entry.quantity)
      && entry.quantity > 0
      && entry.quantity <= 250)
    && entries.reduce((count, entry) => count + entry.quantity, 0) <= 1000
}

export function isValidImportedCard(card) {
  return typeof card?.name === 'string'
    && card.name.trim().length > 0
    && typeof card.type_line === 'string'
    && hasValidCardManaValue(card.cmc)
    && hasValidManaCost(card.mana_cost)
    && hasValidCardTags(card.tags)
    && isValidCardKeywords(card.keywords)
    && isValidKeywordValues(card.keywordValues)
    && isValidCardTokens(card.tokens)
    && hasValidCardStat(card.power)
    && hasValidCardStat(card.toughness)
    && hasValidCardStat(card.loyalty)
    && hasValidCardStat(card.defense)
    && (card.oracle_text == null
      || (typeof card.oracle_text === 'string' && card.oracle_text.length <= 10000))
    && isValidCardImageUrl(card.imageUrl)
    && (card.backImageUrl == null || isValidCardImageUrl(card.backImageUrl))
    && typeof card.scryfall_uri === 'string'
    && card.scryfall_uri.startsWith('https://scryfall.com/card/')
}

export function isValidSpawnedCard(card) {
  return typeof card?.name === 'string'
    && card.name.length <= 200
    && typeof card?.type_line === 'string'
    && card.type_line.length <= 200
    && hasValidCardManaValue(card.cmc)
    && hasValidManaCost(card.mana_cost)
    && hasValidCardTags(card.tags)
    && isValidCardKeywords(card.keywords)
    && isValidKeywordValues(card.keywordValues)
    && isValidKeywordCosts(card.keywordCosts)
    && hasValidCardStat(card.power)
    && hasValidCardStat(card.toughness)
    && hasValidCardStat(card.loyalty)
    && hasValidCardStat(card.defense)
    && (card.oracle_text == null
      || (typeof card.oracle_text === 'string' && card.oracle_text.length <= 10000))
    && isValidCardImageUrl(card?.imageUrl)
    && (card.backImageUrl == null || isValidCardImageUrl(card.backImageUrl))
    && isValidCardTokens(card.tokens)
    && typeof card?.scryfall_uri === 'string'
    && card.scryfall_uri.startsWith('https://scryfall.com/card/')
}

export function sanitizeCardTokens(tokens) {
  if (!Array.isArray(tokens)) return undefined
  return tokens.map((token) => ({
    id: token.id,
    name: token.name.trim().slice(0, 120),
    type_line: token.type_line.slice(0, 120),
    scryfall_uri: token.scryfall_uri,
    imageUrl: token.imageUrl,
    mana_cost: token.mana_cost,
    power: token.power,
    toughness: token.toughness,
    loyalty: token.loyalty,
    keywords: token.keywords,
    ...(token.keywordValues ? { keywordValues: { ...token.keywordValues } } : {}),
    ...(token.keywordCosts ? { keywordCosts: structuredClone(token.keywordCosts) } : {}),
    colors: [...token.colors],
    oracle_text: token.oracle_text,
  }))
}

export function getFetchableBasicLands(cards) {
  const available = new Set()
  for (const card of Array.isArray(cards) ? cards : []) {
    if (!card.tags?.includes('Basic Land')) continue
    for (const landType of BASIC_LAND_TYPES) {
      if (card.tags.includes(landType)
        || (landType === 'Wastes' && /(?:^|\s)Wastes$/i.test(card.name ?? ''))) {
        available.add(landType)
      }
    }
  }
  return BASIC_LAND_TYPES.filter((landType) => available.has(landType))
}
