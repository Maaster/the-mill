import { existsSync, readFileSync } from 'node:fs'
import { writeFileAtomicSync } from '../util/atomic-file.mjs'

function isSavedDeck(value) {
  return value && typeof value.id === 'string' && typeof value.name === 'string'
    && Array.isArray(value.mainDeck) && Array.isArray(value.commanderCards) && Array.isArray(value.sideboard)
}

export function loadSavedDecks(filePath) {
  try {
    if (!existsSync(filePath)) return []
    const savedDecks = JSON.parse(readFileSync(filePath, 'utf8'))
    return Array.isArray(savedDecks) ? savedDecks.filter(isSavedDeck) : []
  } catch {
    return []
  }
}

function writeSavedDecks(filePath, savedDecks, nextDecks, persist = true) {
  if (persist && filePath) {
    writeFileAtomicSync(filePath, JSON.stringify(nextDecks))
  }
  savedDecks.splice(0, savedDecks.length, ...nextDecks)
}

const MAX_SAVED_DECKS = 500
const MAX_ASSIGNED_PLAYER_NAMES = 50

export function saveSavedDeck(filePath, savedDecks, deck, options = {}) {
  const existingDeck = savedDecks.find((savedDeck) => savedDeck.id === deck.id)
  const nextDeck = { ...deck }
  if (!Array.isArray(nextDeck.assignedPlayerNames) && Array.isArray(existingDeck?.assignedPlayerNames)) {
    nextDeck.assignedPlayerNames = existingDeck.assignedPlayerNames
  }
  if (Array.isArray(nextDeck.assignedPlayerNames)) {
    nextDeck.assignedPlayerNames = nextDeck.assignedPlayerNames.slice(0, MAX_ASSIGNED_PLAYER_NAMES)
  }
  let nextDecks = [...savedDecks.filter((savedDeck) => savedDeck.id !== deck.id), nextDeck]
  if (nextDecks.length > MAX_SAVED_DECKS) {
    nextDecks = [...nextDecks]
      .sort((a, b) => String(a.updatedAt ?? '').localeCompare(String(b.updatedAt ?? '')))
      .slice(-MAX_SAVED_DECKS)
  }
  writeSavedDecks(filePath, savedDecks, nextDecks, options.persist !== false)
  return nextDeck
}

export function deleteSavedDeck(filePath, savedDecks, deckId, options = {}) {
  const existingDeck = savedDecks.find((savedDeck) => savedDeck.id === deckId)
  if (!existingDeck) return null
  const nextDecks = savedDecks.filter((savedDeck) => savedDeck.id !== deckId)
  writeSavedDecks(filePath, savedDecks, nextDecks, options.persist !== false)
  return existingDeck
}

export function setSavedDeckPlayerAssignment(filePath, savedDecks, deckId, playerName, assigned, options = {}) {
  const deck = savedDecks.find((savedDeck) => savedDeck.id === deckId)
  if (!deck) return null

  const assignedPlayerNames = new Set(deck.assignedPlayerNames ?? [])
  if (assigned) assignedPlayerNames.add(playerName)
  else assignedPlayerNames.delete(playerName)

  return saveSavedDeck(filePath, savedDecks, {
    ...deck,
    assignedPlayerNames: [...assignedPlayerNames],
  }, options)
}

export function getSavedDeckSummary(deck) {
  const commander = deck.commanderCards[0]
  return {
    id: deck.id,
    name: deck.name,
    cardCount: deck.mainDeck.length + deck.commanderCards.length,
    sideboardCount: deck.sideboard.reduce((total, card) => total + card.quantity, 0),
    commanderName: commander?.name ?? null,
    commanderImageUrl: commander?.imageUrl ?? null,
    updatedAt: deck.updatedAt,
    assignedPlayerNames: deck.assignedPlayerNames ?? [],
  }
}
