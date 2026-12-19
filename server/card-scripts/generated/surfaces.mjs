// Helpers for building and checking the stored card definitions: the catalog
// cards they are keyed by, and the tokens they build. Shared by the generator
// (scripts/generate-card-definitions.mjs) and tests/stored-card-definitions.test.ts.

import { createReadOnlyCardCatalog } from '../../card-catalog.mjs'
import { toDeckCard, withLocalCatalogData } from '../../decks/deck-cards.mjs'
import { createUndercityDungeonCard } from '../../../shared/dungeon-rooms.ts'

// Read-only view of the local card catalog (node:sqlite, zero copy/mutation).
export async function openCatalogCopy(databasePath) {
  return createReadOnlyCardCatalog(databasePath)
}

// The local catalog card as a deck import puts it into a game
// (server/deck-cards.mjs), with its catalog id.
export function storedDefinitionInput(localCard) {
  return toDeckCard(withLocalCatalogData(localCard, localCard), localCard.id)
}

function rawProfileKey(row) {
  const faces = Array.isArray(row?.card_faces)
    ? row.card_faces.map((face) => `${face?.name ?? ''}\x01${face?.oracle_text ?? ''}`).join('\x02')
    : ''
  return `${row?.name ?? ''}\0${row?.oracle_text ?? ''}\0${faces}`
}

// Every card with a stored definition, as a game holds it: the Commander-legal
// printings (`rows`), the other cards a deck can name (`otherNames`, by the card
// a deck import picks), and the cards the game creates itself.
export function definitionCards(catalog, rows, otherNames) {
  const seenRows = new Set()
  const uniqueRows = []
  for (const row of rows) {
    const key = rawProfileKey(row)
    if (seenRows.has(key)) continue
    seenRows.add(key)
    uniqueRows.push(row)
  }
  const rowCards = typeof catalog.findCardsByIds === 'function'
    ? catalog.findCardsByIds(uniqueRows.map((row) => row.id))
    : uniqueRows.map((row) => catalog.findCardById(row.id))
  return [
    ...rowCards.filter(Boolean).map(storedDefinitionInput),
    ...otherNames.map((name) => catalog.findPlayableCardByName(name))
      .filter((card) => typeof card?.type_line === 'string').map(storedDefinitionInput),
    ...systemDefinitionCards(),
  ]
}

// Cards the game creates itself and that are not in the Commander-legal
// catalog list, whose definitions are stored like a card's.
export const systemDefinitionCards = () => [createUndercityDungeonCard(0)]

// A token a definition builds from its own spec ({ name, typeLine, power,
// toughness, colors, keywords, oracleText, ... }), as rules-tokens.mjs makes it.
export function specTokenDefinitionInput(spec) {
  return {
    name: spec.name,
    type_line: spec.typeLine ?? spec.type_line,
    power: spec.power,
    toughness: spec.toughness,
    loyalty: spec.loyalty,
    oracle_text: spec.oracleText ?? spec.oracle_text,
    keywords: spec.keywords ?? [],
    keywordValues: spec.keywordValues,
    colors: spec.colors ?? [],
    isToken: true,
  }
}

// The token specs inside stored definitions: a `token`, or a legacy
// `tokenDefinition` with its `tokenName`.
export function tokenSpecs(storedSurfaces) {
  const specs = []
  const collect = (value) => {
    if (Array.isArray(value)) return value.forEach(collect)
    if (!value || typeof value !== 'object') return
    if (value.token && typeof value.token === 'object' && typeof value.token.name === 'string') specs.push(value.token)
    if (value.tokenDefinition && typeof value.tokenDefinition === 'object' && typeof value.tokenName === 'string') {
      specs.push({ ...value.tokenDefinition, name: value.tokenName })
    }
    Object.values(value).forEach(collect)
  }
  collect(storedSurfaces)
  return specs
}
