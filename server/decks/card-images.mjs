import {
  createReadStream,
  existsSync,
  readdirSync,
  readFileSync,
  statSync,
} from 'node:fs'
import { mkdir, rename, unlink, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { readBoundedResponseBuffer } from '../app/site-auth.mjs'
import { SCRYFALL_USER_AGENT } from '../version.mjs'
import { writeFileAtomicSync } from '../util/atomic-file.mjs'

const SCRYFALL_IMAGE_RE = /^https:\/\/cards\.scryfall\.io\/(?:grid|normal)\/(front|back)\/([0-9a-f])\/([0-9a-f])\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.(?:webp|jpg)(?:\?(\d+))?$/i
const LOCAL_IMAGE_URL_RE = /^\/api\/card-images\/(front|back)\/([0-9a-f])\/([0-9a-f])\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.webp(?:\?v=(\d+))?$/i
const LOCAL_IMAGE_PATH_RE = /^\/api\/card-images\/(front|back)\/([0-9a-f])\/([0-9a-f])\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.webp$/i
const HEX_DIGIT_RE = /^[0-9a-f]$/
const WEBP_UUID_FILE_RE = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.webp$/i
const IMAGE_URL_KEYS = new Set(['imageUrl', 'backImageUrl', 'commanderImageUrl', 'peekImageUrl', 'grid', 'normal', 'jpeg'])
const VERSION_MANIFEST_FILENAME = '.image-versions.json'
const DEFAULT_CONCURRENCY = 4
const MAX_CONCURRENCY = 16
const DEFAULT_DELAY_MS = 50
const DEFAULT_RETRY_LIMIT = 3
const MANIFEST_FLUSH_INTERVAL = 500
const PROGRESS_THROTTLE_MS = 200

export function parseCardImageUrl(url) {
  if (typeof url !== 'string' || url.length === 0 || url.length > 512) return null
  const scryfallMatch = url.match(SCRYFALL_IMAGE_RE)
  if (scryfallMatch) {
    const face = scryfallMatch[1].toLowerCase()
    const h1 = scryfallMatch[2].toLowerCase()
    const h2 = scryfallMatch[3].toLowerCase()
    const id = scryfallMatch[4].toLowerCase()
    if (h1 !== id[0] || h2 !== id[1]) return null
    return {
      face,
      h1,
      h2,
      id,
      version: scryfallMatch[5] ?? null,
      source: 'scryfall',
    }
  }
  const localMatch = url.match(LOCAL_IMAGE_URL_RE)
  if (localMatch) {
    const face = localMatch[1].toLowerCase()
    const h1 = localMatch[2].toLowerCase()
    const h2 = localMatch[3].toLowerCase()
    const id = localMatch[4].toLowerCase()
    if (h1 !== id[0] || h2 !== id[1]) return null
    return {
      face,
      h1,
      h2,
      id,
      version: localMatch[5] ?? null,
      source: 'local',
    }
  }
  return null
}

export function toLocalCardImageUrl(descriptor) {
  const versionSuffix = descriptor.version ? `?v=${descriptor.version}` : ''
  return `/api/card-images/${descriptor.face}/${descriptor.h1}/${descriptor.h2}/${descriptor.id}.webp${versionSuffix}`
}

export function toUpstreamCardImageUrl(descriptor) {
  const versionSuffix = descriptor.version ? `?${descriptor.version}` : ''
  return `https://cards.scryfall.io/grid/${descriptor.face}/${descriptor.h1}/${descriptor.h2}/${descriptor.id}.webp${versionSuffix}`
}

export const SCRYFALL_CARD_BACK_URL = 'https://backs.scryfall.io/normal/0/a/0aeebaf5-8c7d-4636-9e82-8c27447861f7.jpg'

export function isValidCardImageUrl(url) {
  if (typeof url !== 'string' || url.length === 0 || url.length > 512) return false
  if (url.startsWith('https://cards.scryfall.io/') || url.startsWith('https://backs.scryfall.io/')) return true
  if (url.startsWith('/api/card-images/')) return parseCardImageUrl(url)?.source === 'local'
  return false
}

export function normalizeImageVersion(imageUpdatedAt, fallbackUrlVersion = null) {
  if (typeof imageUpdatedAt === 'string' && imageUpdatedAt.trim().length > 0) {
    const parsedMs = Date.parse(imageUpdatedAt)
    if (Number.isFinite(parsedMs) && parsedMs >= 0) {
      return String(Math.floor(parsedMs / 1000))
    }
  }
  return typeof fallbackUrlVersion === 'string' && /^\d+$/.test(fallbackUrlVersion)
    ? fallbackUrlVersion
    : null
}

export function isWebpBuffer(buffer) {
  return Boolean(buffer)
    && buffer.length >= 12
    && buffer[0] === 0x52 // R
    && buffer[1] === 0x49 // I
    && buffer[2] === 0x46 // F
    && buffer[3] === 0x46 // F
    && buffer[8] === 0x57 // W
    && buffer[9] === 0x45 // E
    && buffer[10] === 0x42 // B
    && buffer[11] === 0x50 // P
}

function imageKey(face, id) {
  return `${face}/${id}`
}

function scanLocalImagesDir(imagesDir) {
  const keys = new Set()
  if (!imagesDir || !existsSync(imagesDir)) return keys
  for (const face of ['front', 'back']) {
    const faceDir = join(imagesDir, face)
    if (!existsSync(faceDir)) continue
    let h1Entries
    try {
      h1Entries = readdirSync(faceDir, { withFileTypes: true })
    } catch {
      continue
    }
    for (const h1Entry of h1Entries) {
      if (!h1Entry.isDirectory() || !HEX_DIGIT_RE.test(h1Entry.name)) continue
      const h1Dir = join(faceDir, h1Entry.name)
      let h2Entries
      try {
        h2Entries = readdirSync(h1Dir, { withFileTypes: true })
      } catch {
        continue
      }
      for (const h2Entry of h2Entries) {
        if (!h2Entry.isDirectory() || !HEX_DIGIT_RE.test(h2Entry.name)) continue
        const h2Dir = join(h1Dir, h2Entry.name)
        let files
        try {
          files = readdirSync(h2Dir)
        } catch {
          continue
        }
        for (const filename of files) {
          const match = filename.match(WEBP_UUID_FILE_RE)
          if (!match) continue
          const id = match[1].toLowerCase()
          if (id[0] !== h1Entry.name || id[1] !== h2Entry.name) continue
          keys.add(imageKey(face, id))
        }
      }
    }
  }
  return keys
}

function loadVersionManifest(imagesDir) {
  if (!imagesDir) return new Map()
  const manifestPath = join(imagesDir, VERSION_MANIFEST_FILENAME)
  if (!existsSync(manifestPath)) return new Map()
  try {
    const parsed = JSON.parse(readFileSync(manifestPath, 'utf8'))
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return new Map()
    const versions = new Map()
    for (const [key, value] of Object.entries(parsed)) {
      if (typeof value === 'string' && /^\d+$/.test(value)) {
        versions.set(key, value)
      }
    }
    return versions
  } catch {
    return new Map()
  }
}

function saveVersionManifestSync(imagesDir, versions) {
  if (!imagesDir) return
  const manifestPath = join(imagesDir, VERSION_MANIFEST_FILENAME)
  const payload = Object.fromEntries(versions)
  writeFileAtomicSync(manifestPath, JSON.stringify(payload))
}

function sleep(ms, signal) {
  if (ms <= 0) return Promise.resolve()
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve()
      return
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    function onAbort() {
      clearTimeout(timer)
      resolve()
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

function parseRetryAfterMs(headerValue) {
  if (!headerValue) return null
  const seconds = Number(headerValue)
  if (Number.isFinite(seconds) && seconds >= 0) return Math.min(seconds * 1000, 60_000)
  const dateMs = Date.parse(headerValue)
  if (Number.isFinite(dateMs)) return Math.max(0, Math.min(dateMs - Date.now(), 60_000))
  return null
}

function normalizeSetCodes(setCodes) {
  if (!Array.isArray(setCodes)) return []
  const normalized = []
  const seen = new Set()
  for (const raw of setCodes) {
    if (typeof raw !== 'string') continue
    const code = raw.trim().toLowerCase()
    if (!code || !/^[a-z0-9]{2,12}$/.test(code) || seen.has(code)) continue
    seen.add(code)
    normalized.push(code)
  }
  return normalized
}

export function createCardImageStore(imagesDir, options = {}) {
  const {
    fetchImpl = globalThis.fetch,
    defaultConcurrency = DEFAULT_CONCURRENCY,
    defaultDelayMs = DEFAULT_DELAY_MS,
    retryLimit = DEFAULT_RETRY_LIMIT,
  } = options

  const enabled = typeof imagesDir === 'string' && imagesDir.trim().length > 0
  const localKeys = enabled ? scanLocalImagesDir(imagesDir) : new Set()
  let versionManifest = null
  let syncing = false
  let activeAbortController = null
  let syncState = {
    syncing: false,
    cancelled: false,
    reason: 'manual',
    setCodes: [],
    total: 0,
    processed: 0,
    downloaded: 0,
    skipped: 0,
    failed: 0,
    bytesDownloaded: 0,
    startedAt: null,
    finishedAt: null,
    lastError: null,
  }

  function getImageFilePath(face, id) {
    if (!enabled) return null
    const lowerId = id.toLowerCase()
    return join(imagesDir, face, lowerId[0], lowerId[1], `${lowerId}.webp`)
  }

  function hasImage(face, id) {
    if (!enabled) return false
    return localKeys.has(imageKey(face, id.toLowerCase()))
  }

  function refreshIndex() {
    localKeys.clear()
    if (!enabled) return 0
    for (const key of scanLocalImagesDir(imagesDir)) localKeys.add(key)
    return localKeys.size
  }

  function resolveImageUrl(url) {
    if (typeof url !== 'string' || url.length === 0) return url
    if (!url.startsWith('https://cards.scryfall.io/') && !url.startsWith('/api/card-images/')) {
      return url
    }
    const descriptor = parseCardImageUrl(url)
    if (!descriptor) return url
    if (hasImage(descriptor.face, descriptor.id)) {
      return toLocalCardImageUrl(descriptor)
    }
    return descriptor.source === 'local' ? toUpstreamCardImageUrl(descriptor) : url
  }

  function resolveCardImagesInValue(value) {
    if (value === null || value === undefined || typeof value !== 'object') return value
    const visited = new WeakMap()

    function walk(node) {
      if (node === null || node === undefined || typeof node !== 'object') return node
      if (visited.has(node)) return visited.get(node)
      if (Array.isArray(node)) {
        let changed = false
        const copy = new Array(node.length)
        visited.set(node, copy)
        for (let i = 0; i < node.length; i += 1) {
          const item = node[i]
          const next = walk(item)
          copy[i] = next
          if (next !== item) changed = true
        }
        if (!changed) {
          visited.set(node, node)
          return node
        }
        return copy
      }
      const proto = Object.getPrototypeOf(node)
      if (proto !== Object.prototype && proto !== null) return node

      let changed = false
      const copy = {}
      visited.set(node, copy)
      for (const [key, entryValue] of Object.entries(node)) {
        let next = entryValue
        if (typeof entryValue === 'string' && IMAGE_URL_KEYS.has(key)) {
          next = resolveImageUrl(entryValue)
        } else if (entryValue !== null && typeof entryValue === 'object') {
          next = walk(entryValue)
        }
        copy[key] = next
        if (next !== entryValue) changed = true
      }
      if (!changed) {
        visited.set(node, node)
        return node
      }
      return copy
    }

    return walk(value)
  }

  function getStatus(catalogStatus = null) {
    const totalCatalogImages = typeof catalogStatus?.imageCount === 'number'
      ? catalogStatus.imageCount
      : null
    return {
      enabled,
      imagesDir: enabled ? imagesDir : null,
      cachedCount: localKeys.size,
      totalCatalogImages,
      syncing,
      cancelled: syncState.cancelled,
      reason: syncState.reason,
      setCodes: [...syncState.setCodes],
      total: syncState.total,
      processed: syncState.processed,
      downloaded: syncState.downloaded,
      skipped: syncState.skipped,
      failed: syncState.failed,
      bytesDownloaded: syncState.bytesDownloaded,
      startedAt: syncState.startedAt,
      finishedAt: syncState.finishedAt,
      lastError: syncState.lastError,
    }
  }

  function handleHttpRequest(request, response, requestPath, requestUrl, extraHeaders = {}) {
    if (!requestPath.startsWith('/api/card-images/')) return false
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      response.writeHead(405, { Allow: 'GET, HEAD', ...extraHeaders }).end('Method not allowed')
      return true
    }

    const match = requestPath.match(LOCAL_IMAGE_PATH_RE)
    if (!match) {
      response.writeHead(404, { 'Cache-Control': 'no-store', ...extraHeaders }).end('Not found')
      return true
    }

    const face = match[1].toLowerCase()
    const h1 = match[2].toLowerCase()
    const h2 = match[3].toLowerCase()
    const id = match[4].toLowerCase()
    if (h1 !== id[0] || h2 !== id[1]) {
      response.writeHead(404, { 'Cache-Control': 'no-store', ...extraHeaders }).end('Not found')
      return true
    }

    const rawVersion = requestUrl.searchParams.get('v')
    const version = rawVersion && /^\d+$/.test(rawVersion) ? rawVersion : null
    const filePath = getImageFilePath(face, id)

    if (filePath && existsSync(filePath)) {
      let stats
      try {
        stats = statSync(filePath)
      } catch {
        stats = null
      }
      if (stats?.isFile()) {
        localKeys.add(imageKey(face, id))
        const headers = {
          'Content-Type': 'image/webp',
          'Content-Length': String(stats.size),
          'Cache-Control': version ? 'public, max-age=31536000, immutable' : 'public, max-age=86400',
          'X-Card-Image-Source': 'local',
          ...extraHeaders,
        }
        response.writeHead(200, headers)
        if (request.method === 'HEAD') {
          response.end()
        } else {
          const stream = createReadStream(filePath)
          stream.on('error', () => {
            if (!response.headersSent) response.writeHead(500, extraHeaders)
            response.end()
          })
          stream.pipe(response)
        }
        return true
      }
    }

    localKeys.delete(imageKey(face, id))
    const upstreamUrl = toUpstreamCardImageUrl({ face, h1, h2, id, version })
    response.writeHead(302, {
      Location: upstreamUrl,
      'Cache-Control': 'no-store',
      'X-Card-Image-Source': 'scryfall-redirect',
      ...extraHeaders,
    }).end()
    return true
  }

  async function downloadOneImage(entry, signal, delayMs) {
    let attempt = 0
    while (attempt <= retryLimit) {
      if (signal.aborted) return { status: 'cancelled' }
      try {
        const requestSignal = signal
          ? AbortSignal.any([signal, AbortSignal.timeout(15_000)])
          : AbortSignal.timeout(15_000)
        const res = await fetchImpl(entry.url, {
          headers: {
            Accept: 'image/webp,*/*;q=0.8',
            'User-Agent': SCRYFALL_USER_AGENT,
          },
          signal: requestSignal,
        })
        if (res.status === 429 || (res.status >= 500 && res.status <= 599)) {
          if (attempt < retryLimit) {
            const retryAfterMs = parseRetryAfterMs(res.headers?.get?.('retry-after'))
            const backoffMs = retryAfterMs ?? Math.min(500 * (2 ** attempt), 10_000)
            attempt += 1
            await sleep(backoffMs, signal)
            continue
          }
          return { status: 'failed', error: `HTTP ${res.status} for ${entry.url}` }
        }
        if (!res.ok) {
          return { status: 'failed', error: `HTTP ${res.status} for ${entry.url}` }
        }
        const bytes = await readBoundedResponseBuffer(res, 8_000_000)
        if (!isWebpBuffer(bytes)) {
          return { status: 'failed', error: `Invalid WebP response for ${entry.url}` }
        }

        const filePath = getImageFilePath(entry.face, entry.id)
        await mkdir(dirname(filePath), { recursive: true })
        const tempPath = `${filePath}.${process.pid}.${Math.random().toString(16).slice(2)}.tmp`
        try {
          await writeFile(tempPath, bytes)
          await rename(tempPath, filePath)
        } catch (writeError) {
          await unlink(tempPath).catch(() => {})
          throw writeError
        }
        if (delayMs > 0) await sleep(delayMs, signal)
        return { status: 'downloaded', bytes: bytes.length }
      } catch (error) {
        if (signal.aborted) return { status: 'cancelled' }
        if (attempt < retryLimit) {
          attempt += 1
          await sleep(Math.min(500 * (2 ** (attempt - 1)), 10_000), signal)
          continue
        }
        return {
          status: 'failed',
          error: error instanceof Error ? error.message : String(error),
        }
      }
    }
    return { status: 'failed', error: `Retry limit exceeded for ${entry.url}` }
  }

  async function syncFromCatalog(cardCatalog, syncOptions = {}) {
    if (!enabled) throw new Error('Local card image storage is disabled.')
    if (syncing) throw new Error('A card image sync is already running.')
    if (!cardCatalog?.getStatus?.().ready) {
      throw new Error('Import the local card catalog before syncing card images.')
    }

    const setCodes = normalizeSetCodes(syncOptions.setCodes)
    const cardIds = Array.isArray(syncOptions.cardIds)
      ? [...new Set(syncOptions.cardIds.filter((id) => typeof id === 'string' && id.trim().length > 0))]
      : []
    const forceCardIds = new Set(
      Array.isArray(syncOptions.forceCardIds)
        ? syncOptions.forceCardIds.map((id) => String(id ?? '').trim().toLowerCase()).filter(Boolean)
        : [],
    )
    const reason = typeof syncOptions.reason === 'string' && syncOptions.reason ? syncOptions.reason : 'manual'
    const force = syncOptions.force === true
    const concurrency = Math.max(1, Math.min(MAX_CONCURRENCY, Math.trunc(syncOptions.concurrency ?? defaultConcurrency) || DEFAULT_CONCURRENCY))
    const delayMs = Math.max(0, Math.trunc(syncOptions.delayMs ?? defaultDelayMs) || 0)
    const onProgress = typeof syncOptions.onProgress === 'function' ? syncOptions.onProgress : () => {}

    const entries = cardCatalog.listCardImages({ setCodes, cardIds })
    syncing = true
    activeAbortController = new AbortController()
    const { signal } = activeAbortController
    if (versionManifest === null) versionManifest = loadVersionManifest(imagesDir)

    syncState = {
      syncing: true,
      cancelled: false,
      reason,
      setCodes,
      total: entries.length,
      processed: 0,
      downloaded: 0,
      skipped: 0,
      failed: 0,
      bytesDownloaded: 0,
      startedAt: new Date().toISOString(),
      finishedAt: null,
      lastError: null,
    }

    let manifestDirty = false
    let downloadsSinceFlush = 0
    let lastProgressAt = 0

    const emitProgress = (forceEmit = false) => {
      const now = Date.now()
      if (!forceEmit && now - lastProgressAt < PROGRESS_THROTTLE_MS) return
      lastProgressAt = now
      onProgress(getStatus({ imageCount: cardCatalog.getImageCount?.() ?? null }))
    }

    const flushManifest = () => {
      if (!manifestDirty) return
      try {
        saveVersionManifestSync(imagesDir, versionManifest)
        manifestDirty = false
        downloadsSinceFlush = 0
      } catch {
        // Non-fatal: individual .webp files are already safely persisted on disk.
      }
    }

    try {
      emitProgress(true)
      let nextIndex = 0

      async function worker() {
        while (!signal.aborted) {
          const index = nextIndex
          if (index >= entries.length) return
          nextIndex += 1

          const entry = entries[index]
          const key = imageKey(entry.face, entry.id)
          const filePath = getImageFilePath(entry.face, entry.id)
          let alreadyCached = localKeys.has(key)
          if (alreadyCached && filePath && !existsSync(filePath)) {
            localKeys.delete(key)
            alreadyCached = false
          }
          const recordedVersion = versionManifest.get(key)
          const versionChanged = Boolean(entry.version && recordedVersion && recordedVersion !== entry.version)
          const forceThisCard = force || forceCardIds.has(entry.id.toLowerCase())

          if (alreadyCached && !forceThisCard && !versionChanged) {
            if (entry.version && !recordedVersion) {
              versionManifest.set(key, entry.version)
              manifestDirty = true
            }
            syncState.skipped += 1
            syncState.processed += 1
            emitProgress(false)
            continue
          }

          const result = await downloadOneImage(entry, signal, delayMs)
          if (result.status === 'cancelled') return
          if (result.status === 'downloaded') {
            localKeys.add(key)
            if (entry.version) {
              versionManifest.set(key, entry.version)
              manifestDirty = true
            }
            syncState.downloaded += 1
            syncState.bytesDownloaded += result.bytes
            downloadsSinceFlush += 1
            if (downloadsSinceFlush >= MANIFEST_FLUSH_INTERVAL) {
              flushManifest()
            }
          } else {
            syncState.failed += 1
            syncState.lastError = result.error ?? 'Unknown download error'
          }
          syncState.processed += 1
          emitProgress(false)
        }
      }

      if (entries.length > 0) {
        const workerCount = Math.min(concurrency, entries.length)
        await Promise.all(Array.from({ length: workerCount }, () => worker()))
      }

      syncing = false
      syncState.syncing = false
      syncState.cancelled = signal.aborted
      syncState.finishedAt = new Date().toISOString()
      flushManifest()
      return getStatus({ imageCount: cardCatalog.getImageCount?.() ?? null })
    } finally {
      flushManifest()
      syncing = false
      syncState.syncing = false
      activeAbortController = null
    }
  }

  function cancelSync() {
    if (!syncing || !activeAbortController) return false
    syncState.cancelled = true
    activeAbortController.abort()
    return true
  }

  return {
    enabled,
    imagesDir: enabled ? imagesDir : null,
    get cachedCount() {
      return localKeys.size
    },
    isSyncing: () => syncing,
    hasImage,
    getImageFilePath,
    refreshIndex,
    resolveImageUrl,
    resolveCardImagesInValue,
    getStatus,
    handleHttpRequest,
    syncFromCatalog,
    cancelSync,
  }
}
