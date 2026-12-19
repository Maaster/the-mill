// Download Scryfall .webp card images for the local catalog to local disk (#82).
//
// Usage:
//   node scripts/sync-card-images.mjs [--set trk,trc] [--dir <path>] [--db <path>]
//                                     [--concurrency 4] [--delay-ms 50] [--force] [--status]

import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createReadOnlyCardCatalog } from '../server/card-catalog.mjs'
import { createCardImageStore } from '../server/decks/card-images.mjs'

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')

function defaultPaths() {
  const tableStatePath = process.env.TABLE_STATE_PATH || join(projectRoot, 'data', 'table-state.json')
  const dbPath = process.env.CARD_DATABASE_PATH || join(dirname(tableStatePath), 'cards.sqlite')
  const imagesDir = process.env.CARD_IMAGES_DIR || join(dirname(tableStatePath), 'card-images')
  return { dbPath, imagesDir }
}

export function parseSyncCardImagesArgs(argv = process.argv.slice(2)) {
  const defaults = defaultPaths()
  const options = {
    dbPath: defaults.dbPath,
    imagesDir: defaults.imagesDir,
    setCodes: [],
    concurrency: 4,
    delayMs: 50,
    force: false,
    statusOnly: false,
    help: false,
  }

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--help' || arg === '-h') {
      options.help = true
    } else if (arg === '--status') {
      options.statusOnly = true
    } else if (arg === '--force') {
      options.force = true
    } else if (arg === '--set' || arg === '--sets') {
      const value = argv[++i] ?? ''
      for (const code of value.split(/[\s,]+/).map((item) => item.trim().toLowerCase()).filter(Boolean)) {
        if (!options.setCodes.includes(code)) options.setCodes.push(code)
      }
    } else if (arg === '--db') {
      options.dbPath = resolve(argv[++i] ?? options.dbPath)
    } else if (arg === '--dir') {
      options.imagesDir = resolve(argv[++i] ?? options.imagesDir)
    } else if (arg === '--concurrency') {
      const value = Number(argv[++i])
      if (Number.isFinite(value) && value >= 1) options.concurrency = Math.min(16, Math.trunc(value))
    } else if (arg === '--delay-ms') {
      const value = Number(argv[++i])
      if (Number.isFinite(value) && value >= 0) options.delayMs = Math.trunc(value)
    } else {
      throw new Error(`Unknown option: ${arg}`)
    }
  }
  return options
}

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`
}

function printHelp() {
  console.log(`Usage: node scripts/sync-card-images.mjs [options]

Options:
  --set <codes>       Comma-separated set codes to sync (e.g. --set trk,trc). Omit for all sets.
  --dir <path>        Directory for local .webp images (default: CARD_IMAGES_DIR or <data>/card-images).
  --db <path>         Path to cards.sqlite (default: CARD_DATABASE_PATH or <data>/cards.sqlite).
  --concurrency <n>   Parallel downloads (1-16, default: 4).
  --delay-ms <n>      Delay between requests per worker in ms (default: 50).
  --force             Re-download images even if already cached with a matching version.
  --status            Print cached vs. missing catalog image counts and exit.
  -h, --help          Show this help text.`)
}

export async function runSyncCardImages(options, { fetchImpl = globalThis.fetch, log = console.log } = {}) {
  const catalog = await createReadOnlyCardCatalog(options.dbPath)
  try {
    const store = createCardImageStore(options.imagesDir, {
      fetchImpl,
      defaultConcurrency: options.concurrency,
      defaultDelayMs: options.delayMs,
    })

    const entries = catalog.listCardImages({ setCodes: options.setCodes })
    const totalCatalogImages = catalog.getImageCount()
    let cachedInScope = 0
    for (const entry of entries) {
      if (store.hasImage(entry.face, entry.id)) cachedInScope += 1
    }

    if (options.statusOnly) {
      const scopeLabel = options.setCodes.length > 0
        ? `sets [${options.setCodes.join(', ')}]`
        : 'all catalog printings'
      log(`Image directory: ${options.imagesDir}`)
      log(`Scope (${scopeLabel}): ${cachedInScope.toLocaleString()} / ${entries.length.toLocaleString()} cached (${(entries.length - cachedInScope).toLocaleString()} missing)`)
      log(`Total local cache: ${store.cachedCount.toLocaleString()} / ${totalCatalogImages.toLocaleString()} catalog images`)
      return { cachedInScope, totalInScope: entries.length, cachedTotal: store.cachedCount, totalCatalogImages }
    }

    const scopeLabel = options.setCodes.length > 0
      ? `sets [${options.setCodes.join(', ')}]`
      : 'all catalog printings'
    log(`Syncing .webp images for ${scopeLabel} (${entries.length.toLocaleString()} total, ${cachedInScope.toLocaleString()} already local) -> ${options.imagesDir}`)

    const onSignal = () => {
      log('\nStopping image sync cleanly (progress saved)...')
      store.cancelSync()
    }
    process.once('SIGINT', onSignal)
    process.once('SIGTERM', onSignal)

    let lastPrinted = -1
    try {
      const result = await store.syncFromCatalog(catalog, {
        setCodes: options.setCodes,
        force: options.force,
        concurrency: options.concurrency,
        delayMs: options.delayMs,
        onProgress: (status) => {
          if (status.processed === lastPrinted) return
          if (status.processed === status.total || status.processed - lastPrinted >= 250 || lastPrinted < 0) {
            lastPrinted = status.processed
            log(`  [${status.processed.toLocaleString()} / ${status.total.toLocaleString()}] saved=${status.downloaded.toLocaleString()} skipped=${status.skipped.toLocaleString()} failed=${status.failed.toLocaleString()} (${formatBytes(status.bytesDownloaded)})`)
          }
        },
      })
      const verb = result.cancelled ? 'Stopped' : 'Done'
      log(`${verb}: saved ${result.downloaded.toLocaleString()}, skipped ${result.skipped.toLocaleString()}, failed ${result.failed.toLocaleString()}, downloaded ${formatBytes(result.bytesDownloaded)}. Total cached: ${result.cachedCount.toLocaleString()} / ${totalCatalogImages.toLocaleString()}.`)
      return result
    } finally {
      process.off('SIGINT', onSignal)
      process.off('SIGTERM', onSignal)
    }
  } finally {
    catalog.close()
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    const options = parseSyncCardImagesArgs()
    if (options.help) {
      printHelp()
      process.exit(0)
    }
    const result = await runSyncCardImages(options)
    if (result?.failed > 0) process.exitCode = 1
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exit(1)
  }
}
