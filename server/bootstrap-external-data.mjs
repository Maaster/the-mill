// First-startup & postinstall external data bootstrapper:
// Automatically downloads the English paper card catalog (from Scryfall bulk data)
// and Magic: The Gathering Comprehensive Rules (from Wizards.com) on the user's
// machine/container volume when absent, so neither copyrighted file needs to be
// committed to Git or bundled inside published Docker images.

import { existsSync, mkdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { SCRYFALL_USER_AGENT } from './version.mjs'

const serverDir = dirname(fileURLToPath(import.meta.url))
export const RULES_PAGE_URL = 'https://magic.wizards.com/en/rules'
export const DEFAULT_CR_METADATA_PATH = resolve(serverDir, '../docs/reference/cr-metadata.json')

function extractUrlDateStamp(url) {
  if (typeof url !== 'string') return null
  let decoded = url
  try {
    decoded = decodeURIComponent(url)
  } catch {
    // Keep raw URL if percent-encoding is malformed.
  }
  const match = decoded.match(/(?:^|\D)((?:19|20)\d{6})(?:\D|$)/)
  return match ? match[1] : null
}

function normalizeCrText(raw) {
  return String(raw ?? '').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n')
}

async function fetchCrText(url, fetchImpl = fetch) {
  const response = await fetchImpl(url, {
    headers: { 'User-Agent': SCRYFALL_USER_AGENT },
  })
  if (!response.ok) throw new Error(`HTTP ${response.status} fetching ${url}`)
  return await response.text()
}

export async function discoverLatestCompRulesUrl(fetchImpl = fetch) {
  const html = await fetchCrText(RULES_PAGE_URL, fetchImpl)
  const matches = [...html.matchAll(/https:\/\/media\.wizards\.com\/\d{4}\/downloads\/MagicCompRules[^"'<>]*\.txt/gi)]
    .map((m) => m[0].replace(/ /g, '%20'))
  if (matches.length === 0) {
    throw new Error(`Could not discover a MagicCompRules .txt download URL from ${RULES_PAGE_URL}.`)
  }
  matches.sort((a, b) => {
    const da = extractUrlDateStamp(a) ?? '0'
    const db = extractUrlDateStamp(b) ?? '0'
    return db.localeCompare(da)
  })
  return matches[0]
}

function readPinnedCrUrl(metadataPath) {
  if (!metadataPath || !existsSync(metadataPath)) return null
  try {
    const meta = JSON.parse(readFileSync(metadataPath, 'utf8'))
    return typeof meta?.sourceUrl === 'string' && meta.sourceUrl.startsWith('https://')
      ? meta.sourceUrl
      : null
  } catch {
    return null
  }
}

export async function ensureCompRulesFile({
  crPath,
  metadataPath = DEFAULT_CR_METADATA_PATH,
  fetchImpl = fetch,
} = {}) {
  if (!crPath) throw new Error('crPath is required.')
  const targetPath = resolve(crPath)
  if (existsSync(targetPath)) {
    try {
      if (statSync(targetPath).size > 10_000) {
        return { downloaded: false, path: targetPath, sourceUrl: null }
      }
    } catch {
      // Re-download if stat fails.
    }
  }

  const pinnedUrl = readPinnedCrUrl(metadataPath)
  let sourceUrl = pinnedUrl
  let rawText = null
  if (pinnedUrl) {
    try {
      rawText = await fetchCrText(pinnedUrl, fetchImpl)
    } catch {
      sourceUrl = null
    }
  }
  if (rawText === null) {
    sourceUrl = await discoverLatestCompRulesUrl(fetchImpl)
    rawText = await fetchCrText(sourceUrl, fetchImpl)
  }

  const normalized = normalizeCrText(rawText)
  if (!normalized.includes('Magic: The Gathering Comprehensive Rules')) {
    throw new Error(`Downloaded file from ${sourceUrl} does not appear to be the MTG Comprehensive Rules.`)
  }

  mkdirSync(dirname(targetPath), { recursive: true })
  const tmpPath = `${targetPath}.${process.pid}.${Date.now()}.tmp`
  try {
    writeFileSync(tmpPath, normalized, 'utf8')
    renameSync(tmpPath, targetPath)
  } catch (error) {
    try { if (existsSync(tmpPath)) unlinkSync(tmpPath) } catch {}
    throw error
  }

  return { downloaded: true, path: targetPath, sourceUrl }
}

export function bootstrapServerExternalData({
  cardCatalog,
  crPath,
  metadataPath = DEFAULT_CR_METADATA_PATH,
  io = null,
  fetchImpl = fetch,
  logger = console,
} = {}) {
  let catalogPromise = Promise.resolve({ bootstrapped: false, cardCount: 0 })
  let crPromise = Promise.resolve({ downloaded: false, path: crPath ?? null })

  const status = cardCatalog?.getStatus?.() ?? { ready: false, cardCount: 0 }
  const canImportCatalog = Boolean(
    cardCatalog
    && typeof cardCatalog.importAll === 'function'
    && !status.ready
    && !cardCatalog.isImporting?.(),
  )

  if (canImportCatalog) {
    logger?.log?.('[bootstrap] Local card catalog is empty; downloading English paper cards from Scryfall bulk data in background...')
    let addedCardIds = []
    catalogPromise = cardCatalog.importAll(
      (cardCount) => io?.emit?.('card-catalog-progress', { cardCount }),
      {
        replaceExisting: false,
        onComplete: (summary) => {
          addedCardIds = Array.isArray(summary?.addedCardIds) ? summary.addedCardIds : []
        },
      },
    )
      .then((cardCount) => {
        logger?.log?.(`[bootstrap] Imported ${Number(cardCount).toLocaleString('en-US')} cards into local catalog.`)
        io?.emit?.('card-catalog-complete', {
          cardCount,
          addedCardCount: addedCardIds.length,
          updatedImageCardCount: 0,
          autoSyncingImages: false,
        })
        return { bootstrapped: true, cardCount }
      })
      .catch((error) => {
        const message = error instanceof Error ? error.message : String(error)
        logger?.warn?.(`[bootstrap] Automatic card catalog download failed (you can retry from Deck Import): ${message}`)
        io?.emit?.('card-catalog-failed', { error: message })
        return { bootstrapped: false, cardCount: 0, error: message }
      })
  }

  if (crPath && !existsSync(crPath)) {
    logger?.log?.('[bootstrap] Local MagicCompRules.txt not found; downloading Comprehensive Rules in background...')
    crPromise = ensureCompRulesFile({ crPath, metadataPath, fetchImpl })
      .then((result) => {
        if (result.downloaded) {
          logger?.log?.(`[bootstrap] Saved Comprehensive Rules to ${result.path}.`)
        }
        return result
      })
      .catch((error) => {
        const message = error instanceof Error ? error.message : String(error)
        logger?.warn?.(`[bootstrap] Automatic Comprehensive Rules download failed (offline CR quotes unavailable until fetched): ${message}`)
        return { downloaded: false, path: crPath, error: message }
      })
  }

  return {
    catalogPromise,
    crPromise,
    done: Promise.all([catalogPromise, crPromise]),
  }
}
