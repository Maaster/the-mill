import {
  isValidKeywordCosts,
  isValidKeywordValues,
} from '../rules-characteristics.mjs'
import { isValidCardImageUrl } from '../decks/card-images.mjs'

const CARD_COLORS = new Set(['W', 'U', 'B', 'R', 'G'])
const BASIC_LAND_TYPES = ['Island', 'Forest', 'Swamp', 'Plains', 'Mountain', 'Wastes']

export function isValidCardKeywords(keywords) {
  return keywords === undefined || (Array.isArray(keywords)
    && keywords.length <= 64
    && keywords.every((keyword) => typeof keyword === 'string' && keyword.length > 0 && keyword.length <= 80))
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
