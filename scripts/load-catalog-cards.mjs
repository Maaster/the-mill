// The tracked cards of the local catalog (Commander-legal + feasible Commander-banned power cards), with their linked tokens.

import { withCardFaceFacts } from '../server/faces/face-facts.mjs'
import { existsSync } from 'node:fs'
import { ensureCardCatalogSync, openReadOnlySqlite } from '../server/sqlite-compat.mjs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  INCLUDED_COMMANDER_BANNED_CARDS,
  isNonPlayableCatalogType,
} from './seed-card-coverage-ledger.mjs'

const projectRoot = resolve(fileURLToPath(new URL('..', import.meta.url)))
const catalogPath = resolve(projectRoot, 'data', 'cards.sqlite')
const columns = [
  'id',
  'name',
  'type_line',
  'scryfall_uri',
  'cmc',
  'mana_cost',
  'colors',
  'keywords',
  'keyword_values',
  'keyword_costs',
  'loyalty',
  'defense',
  'oracle_text',
  'power',
  'toughness',
  'produced_mana',
  'legalities',
  'card_faces',
  'all_parts',
  'set_code',
  'released_at',
]

function parseJson(value, fallback, field, cardName) {
  if (typeof value !== 'string' || value.length === 0) return fallback
  try {
    return JSON.parse(value)
  } catch (error) {
    throw new Error(`Invalid ${field} JSON for "${cardName}".`, { cause: error })
  }
}

function normalizeToken(row) {
  const name = String(row.name)
  return {
    id: String(row.id),
    name,
    type_line: String(row.type_line ?? ''),
    scryfall_uri: row.scryfall_uri ?? null,
    mana_cost: row.mana_cost ?? null,
    cmc: Number(row.cmc),
    colors: parseJson(row.colors, [], 'colors', name),
    keywords: parseJson(row.keywords, [], 'keywords', name),
    keywordValues: parseJson(row.keyword_values, {}, 'keyword_values', name),
    keywordCosts: parseJson(row.keyword_costs, {}, 'keyword_costs', name),
    loyalty: row.loyalty ?? null,
    defense: row.defense ?? null,
    oracle_text: row.oracle_text ?? '',
    power: row.power ?? null,
    toughness: row.toughness ?? null,
    produced_mana: parseJson(row.produced_mana, [], 'produced_mana', name),
    card_faces: parseJson(row.card_faces, [], 'card_faces', name),
    all_parts: parseJson(row.all_parts, [], 'all_parts', name),
  }
}

export function normalizeCard(row, tokensById = new Map()) {
  const name = String(row.name)
  const allParts = parseJson(row.all_parts, [], 'all_parts', name)
  const tokens = []
  for (const part of allParts) {
    if (part?.component !== 'token') continue
    if (typeof part.id !== 'string' || part.id.length === 0) {
      throw new Error(`Missing local token ID referenced by "${name}".`)
    }
    const token = tokensById.get(part.id)
    if (!token) {
      throw new Error(`Missing local token "${String(part.name ?? part.id)}" referenced by "${name}".`)
    }
    tokens.push(normalizeToken(token))
  }

  return withCardFaceFacts({
    id: String(row.id),
    name,
    type_line: String(row.type_line ?? ''),
    scryfall_uri: row.scryfall_uri ?? null,
    cmc: Number(row.cmc),
    mana_cost: row.mana_cost ?? null,
    colors: parseJson(row.colors, [], 'colors', name),
    keywords: parseJson(row.keywords, [], 'keywords', name),
    keywordValues: parseJson(row.keyword_values, {}, 'keyword_values', name),
    keywordCosts: parseJson(row.keyword_costs, {}, 'keyword_costs', name),
    loyalty: row.loyalty ?? null,
    defense: row.defense ?? null,
    oracle_text: row.oracle_text ?? '',
    power: row.power ?? null,
    toughness: row.toughness ?? null,
    produced_mana: parseJson(row.produced_mana, [], 'produced_mana', name),
    legalities: parseJson(row.legalities, {}, 'legalities', name),
    card_faces: parseJson(row.card_faces, [], 'card_faces', name),
    all_parts: allParts,
    tokens,
    ...(typeof row.set_code === 'string' ? { set_code: row.set_code } : {}),
    ...(typeof row.released_at === 'string' ? { released_at: row.released_at } : {}),
  })
}

// The names of the other cards a deck can hold: not Commander-legal (banned
// cards among them), but not tokens, emblems or Art Series cards.
export async function loadOtherCardNames() {
  const database = await openReadOnlySqlite(catalogPath)
  try {
    const rows = database.prepare(`SELECT DISTINCT name FROM cards
      WHERE COALESCE(json_extract(legalities, '$.commander'), '') != 'legal'
        AND type_line NOT LIKE 'Token%' AND type_line NOT LIKE '%Emblem%' AND type_line != 'Card'
      ORDER BY name`).all()
    return rows.map((row) => String(row.name))
  } finally {
    database.close()
  }
}

export async function loadCatalogCards({ names, includePreReleaseSpoilers = true, distinctByName = false } = {}) {
  ensureCardCatalogSync(catalogPath)
  if (!existsSync(catalogPath)) throw new Error(`Local card catalog is missing: ${catalogPath}`)
  const database = await openReadOnlySqlite(catalogPath)
  const tokenRowsById = new Map()
  let cardRows = []
  try {
    let importedAtDate = null
    if (includePreReleaseSpoilers) {
      try {
        const metaRow = database.prepare("SELECT value FROM metadata WHERE key = 'imported_at'").get()
        if (typeof metaRow?.value === 'string' && metaRow.value.length >= 10) {
          importedAtDate = metaRow.value.slice(0, 10)
        }
      } catch {
        importedAtDate = null
      }
    }
    const bannedNames = [...INCLUDED_COMMANDER_BANNED_CARDS]
    const bannedClause = bannedNames.length > 0
      ? `OR (json_extract(legalities, '$.commander') = 'banned' AND name IN (${bannedNames.map(() => '?').join(', ')}))`
      : ''
    const spoilerClause = importedAtDate
      ? `OR (json_extract(legalities, '$.commander') = 'not_legal' AND released_at > ? AND type_line NOT LIKE 'Token%' AND type_line NOT LIKE '%Emblem%' AND type_line != 'Card' AND type_line != 'Card // Card')`
      : ''
    const nameFilter = names?.length
      ? `AND name IN (${names.map(() => '?').join(', ')})`
      : ''
    const cardStatement = database.prepare(`
      SELECT ${columns.join(', ')}
      FROM cards
      WHERE (json_extract(legalities, '$.commander') = 'legal' ${bannedClause} ${spoilerClause})
      ${nameFilter}
      ORDER BY id
    `)
    const params = [
      ...bannedNames,
      ...(importedAtDate ? [importedAtDate] : []),
      ...(names?.length ? names : []),
    ]
    cardRows = cardStatement.all(...params).filter((row) => !isNonPlayableCatalogType(row.type_line))
    if (distinctByName) {
      const seenNames = new Set()
      cardRows = cardRows.filter((row) => {
        const key = String(row.name)
        if (seenNames.has(key)) return false
        seenNames.add(key)
        return true
      })
    }

    const tokenIds = new Set()
    for (const row of cardRows) {
      const cardName = String(row.name)
      const parts = parseJson(row.all_parts, [], 'all_parts', cardName)
      for (const part of parts) {
        if (part?.component !== 'token') continue
        if (typeof part.id !== 'string' || part.id.length === 0) {
          throw new Error(`Missing local token ID referenced by "${cardName}".`)
        }
        tokenIds.add(part.id)
      }
    }

    const tokenLookup = database.prepare(`
      SELECT ${columns.join(', ')}
      FROM cards
      WHERE id = ?
    `)
    for (const tokenId of tokenIds) {
      const tokenRow = tokenLookup.get(tokenId)
      if (!tokenRow) {
        throw new Error(`Missing local token row "${tokenId}" in ${catalogPath}.`)
      }
      tokenRowsById.set(String(tokenRow.id), tokenRow)
    }
  } finally {
    database.close()
  }

  return cardRows.map((row) => normalizeCard(row, tokenRowsById))
}
