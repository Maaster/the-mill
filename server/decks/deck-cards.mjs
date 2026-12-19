// The card objects a game is played with, as a deck import builds them from
// a requested card and the local catalog. Shared by the deck import
// (server.mjs) and the stored card definitions (Phase 5, step B), which are
// derived from exactly this shape.

import { getCardLandRulesDefinitions } from '../card-rules.mjs'
import { sanitizeCardTokens } from '../table/card-movement.mjs'
import { getScryfallImageUrl } from '../card-catalog.mjs'

// The rules data a game reads from the local catalog's playable card.
const RULES_FIELDS = ['name', 'type_line', 'oracle_text', 'mana_cost', 'cmc', 'keywords', 'keywordValues',
  'keywordCosts', 'power', 'toughness', 'loyalty', 'card_faces']

// A requested card with its rules data from the local catalog's playable
// card for that name (`localCard`, from findPlayableCardByName): name, types,
// text, costs, stats, faces, produced mana, defense and land rules. What the
// player imported to show stays: the printing's image, back image and link
// (an alternate-art or Art Series printing included), and its tokens.
export function withLocalCatalogData(card, localCard) {
  const landRulesDefinitions = localCard ? getCardLandRulesDefinitions(localCard) : []
  return {
    ...card,
    ...(localCard ? Object.fromEntries(RULES_FIELDS.map((field) => [field, localCard[field]])) : {}),
    defense: localCard?.defense ?? card.defense,
    card_faces: localCard?.card_faces,
    produced_mana: localCard?.produced_mana ?? [],
    landRulesDefinitions,
    landRulesDefinition: landRulesDefinitions[0] ?? null,
  }
}

// Combine a specific printing's art/link/set metadata with the playable card's
// rules data (#334, #337). Alternate-art, showcase, reversible Secret Lair, and
// Art Series printings keep their images and Scryfall URI while taking all rules
// fields from the playable card for that name.
export function mergePrintingWithPlayableCard(printing, playable) {
  if (!printing) return playable
  if (!playable || playable.id === printing.id) return printing
  const frontImageUris = printing.image_uris ?? printing.card_faces?.[0]?.image_uris
  const backImageUrl = getScryfallImageUrl(printing.card_faces?.[1]?.image_uris) ?? undefined
  const mergedFaces = Array.isArray(playable.card_faces) && playable.card_faces.length > 0
    ? playable.card_faces.map((face, index) => {
      const printingFaceImages = printing.card_faces?.[index]?.image_uris
      return printingFaceImages ? { ...face, image_uris: printingFaceImages } : face
    })
    : playable.card_faces
  return {
    ...playable,
    id: printing.id,
    set: printing.set,
    ...(printing.collector_number ? { collector_number: printing.collector_number } : {}),
    ...(printing.rarity ? { rarity: printing.rarity } : {}),
    scryfall_uri: printing.scryfall_uri,
    ...(printing.image_updated_at ? { image_updated_at: printing.image_updated_at } : {}),
    ...(frontImageUris ? { image_uris: frontImageUris } : {}),
    ...(backImageUrl ? { backImageUrl } : {}),
    card_faces: mergedFaces,
    tokens: printing.tokens?.length ? printing.tokens : playable.tokens,
  }
}

// Resolve a collection entry ({ name, set?, collectorNumber?, id? } or plain name)
// against the local catalog: look up the chosen printing first, merge its art
// with the playable card's rules data, and fall back to the oldest playable
// printing by name when the requested printing isn't in the catalog.
export function resolveCatalogCollectionEntry(cardCatalog, entry) {
  const name = typeof entry === 'string' ? entry : entry?.name
  const set = typeof entry === 'object' ? entry?.set : undefined
  const collectorNumber = typeof entry === 'object' ? entry?.collectorNumber : undefined
  const id = typeof entry === 'object' ? entry?.id : undefined
  let printing
  if (typeof id === 'string' && id.trim() && typeof cardCatalog.findCardById === 'function') {
    printing = cardCatalog.findCardById(id.trim())
  }
  if (!printing && typeof set === 'string' && set.trim() && typeof cardCatalog.findCardByPrinting === 'function') {
    printing = cardCatalog.findCardByPrinting(name, set, collectorNumber)
  }
  if (printing) {
    const playable = cardCatalog.findPlayableCardByName(printing.name)
      ?? (typeof name === 'string' ? cardCatalog.findPlayableCardByName(name) : undefined)
    return mergePrintingWithPlayableCard(printing, playable)
  }
  return typeof name === 'string' ? cardCatalog.findPlayableCardByName(name) : undefined
}

// A main-deck card with the given instance id.
export function toDeckCard(card, id) {
  return {
    id,
    catalogId: card.catalogId ?? card.scryfallId ?? card.id ?? null,
    name: card.name.trim().slice(0, 120),
    type_line: card.type_line.slice(0, 120),
    imageUrl: card.imageUrl,
    cmc: card.cmc,
    mana_cost: card.mana_cost,
    backImageUrl: card.backImageUrl,
    scryfall_uri: card.scryfall_uri,
    tags: card.tags,
    keywords: card.keywords,
    card_faces: card.card_faces,
    keywordValues: card.keywordValues,
    keywordCosts: card.keywordCosts,
    oracle_text: card.oracle_text,
    produced_mana: card.produced_mana,
    landRulesDefinitions: card.landRulesDefinitions,
    landRulesDefinition: card.landRulesDefinition,
    tokens: sanitizeCardTokens(card.tokens),
    power: card.power,
    toughness: card.toughness,
    loyalty: card.loyalty,
    ...(typeof card.rarity === 'string' ? { rarity: card.rarity } : {}),
  }
}

// A sideboard card entry hydrated with the same rules/art fields as `toDeckCard`.
export function toSideboardEntry(entry) {
  return {
    name: entry.name.trim(),
    type_line: entry.type_line.slice(0, 120),
    imageUrl: entry.imageUrl,
    cmc: entry.cmc,
    mana_cost: entry.mana_cost,
    colors: entry.colors,
    color_identity: entry.color_identity,
    card_faces: entry.card_faces,
    layout: entry.layout,
    backImageUrl: entry.backImageUrl,
    scryfall_uri: entry.scryfall_uri,
    tags: entry.tags,
    keywords: entry.keywords,
    keywordValues: entry.keywordValues,
    keywordCosts: entry.keywordCosts,
    oracle_text: entry.oracle_text,
    produced_mana: entry.produced_mana,
    landRulesDefinitions: entry.landRulesDefinitions,
    landRulesDefinition: entry.landRulesDefinition,
    tokens: sanitizeCardTokens(entry.tokens),
    power: entry.power,
    toughness: entry.toughness,
    loyalty: entry.loyalty,
    defense: entry.defense,
    quantity: entry.quantity,
  }
}

// An Attraction / Contraption extra-deck card with the given instance id.
export function toExtraDeckCard(card, id) {
  return {
    id,
    name: card.name,
    type_line: card.type_line,
    scryfall_uri: card.scryfall_uri,
    imageUrl: card.imageUrl,
    backImageUrl: card.backImageUrl,
    cmc: card.cmc,
    mana_cost: card.mana_cost,
    power: card.power,
    toughness: card.toughness,
  }
}
