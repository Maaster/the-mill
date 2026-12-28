// Pooled Worker-Thread runner for Hard AI lookahead (`selectHardActionInWorker`, #31).
// Offloads CPU-bound determinized beam search off the main Socket.IO event loop during
// live games (`ai-seat-manager.mjs`), keeps the idle worker `.unref()`ed so Node/Vitest
// processes exit cleanly without hanging handles, and enforces automatic timeout fallback
// to `chooseActionMedium`.

import { fileURLToPath } from 'node:url'
import { Worker, isMainThread, parentPort } from 'node:worker_threads'
import '../engine/index.mjs'
import '../card-rules.mjs'
import { createRng } from './rng.mjs'
import { HARD_DEFAULT_TIME_BUDGET_MS, chooseActionHard } from './hard-policy.mjs'
import { chooseActionMedium } from './medium-policy.mjs'

if (!isMainThread && parentPort) {
  parentPort.on('message', (msg) => {
    const id = msg?.id
    try {
      const rng = createRng(msg?.seed ?? 1)
      const rawOpts = msg?.options && typeof msg.options === 'object' ? msg.options : {}
      const workerOptions = {
        ...rawOpts,
        rng,
        failedActionKeys: Array.isArray(rawOpts.failedActionKeys)
          ? new Set(rawOpts.failedActionKeys)
          : (rawOpts.failedActionKeys instanceof Set ? rawOpts.failedActionKeys : undefined),
        failedPayCostIds: Array.isArray(rawOpts.failedPayCostIds)
          ? new Set(rawOpts.failedPayCostIds)
          : (rawOpts.failedPayCostIds instanceof Set ? rawOpts.failedPayCostIds : undefined),
        activationCounts: Array.isArray(rawOpts.activationCounts)
          ? new Map(rawOpts.activationCounts)
          : (rawOpts.activationCounts instanceof Map ? rawOpts.activationCounts : undefined),
        payCostAttempts: Array.isArray(rawOpts.payCostAttempts)
          ? new Map(rawOpts.payCostAttempts)
          : (rawOpts.payCostAttempts instanceof Map ? rawOpts.payCostAttempts : undefined),
      }
      const action = chooseActionHard(
        msg.seats,
        msg.turnState,
        msg.seatId,
        msg.candidates ?? null,
        workerOptions,
      )
      // Advance rng once to capture deterministic post-search state
      const rngState = rng.int(1, 0x7fffffff)
      parentPort.postMessage({ id, ok: true, action, rngState })
    } catch (err) {
      parentPort.postMessage({
        id,
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      })
    }
  })
  parentPort.postMessage({ type: 'worker-ready' })
}

const WORKER_FILE_PATH = fileURLToPath(import.meta.url)

let sharedWorker = null
let workerBooted = false
let nextRequestId = 1
const pendingRequests = new Map()

function syncWorkerRefState() {
  if (!sharedWorker) return
  if (pendingRequests.size > 0) {
    sharedWorker.ref()
  } else {
    sharedWorker.unref()
  }
}

function sanitizeOptionsForWorker(options = {}) {
  const out = {}
  for (const [key, val] of Object.entries(options)) {
    if (key === 'rng' || key === 'candidates' || typeof val === 'function') continue
    if (val instanceof Set) {
      out[key] = [...val]
    } else if (val instanceof Map) {
      out[key] = [...val.entries()]
    } else if (val !== undefined) {
      out[key] = val
    }
  }
  return out
}

function fallbackToMedium(seats, turnState, seatId, options = {}) {
  return chooseActionMedium(seats, turnState, seatId, options.candidates ?? null, options)
}

function getOrCreateHardWorker() {
  if (sharedWorker) return sharedWorker

  const worker = new Worker(WORKER_FILE_PATH)
  worker.unref()

  worker.on('message', (msg) => {
    if (msg?.type === 'worker-ready') return
    workerBooted = true
    const entry = pendingRequests.get(msg?.id)
    if (!entry) {
      syncWorkerRefState()
      return
    }
    pendingRequests.delete(msg.id)
    clearTimeout(entry.timer)
    syncWorkerRefState()

    if (msg?.ok) {
      entry.resolve(msg.action ?? null)
    } else {
      entry.resolve(entry.fallback())
    }
  })

  worker.on('error', () => {
    const active = [...pendingRequests.values()]
    pendingRequests.clear()
    if (sharedWorker === worker) {
      sharedWorker = null
      workerBooted = false
    }
    for (const entry of active) {
      clearTimeout(entry.timer)
      entry.resolve(entry.fallback())
    }
  })

  worker.on('exit', () => {
    const active = [...pendingRequests.values()]
    pendingRequests.clear()
    if (sharedWorker === worker) {
      sharedWorker = null
      workerBooted = false
    }
    for (const entry of active) {
      clearTimeout(entry.timer)
      entry.resolve(entry.fallback())
    }
  })

  sharedWorker = worker
  return worker
}

export async function terminateHardAiWorker() {
  const worker = sharedWorker
  sharedWorker = null
  workerBooted = false
  const active = [...pendingRequests.values()]
  pendingRequests.clear()
  for (const entry of active) {
    clearTimeout(entry.timer)
    entry.resolve(entry.fallback())
  }
  if (worker) {
    worker.unref()
    await worker.terminate()
  }
}

export function selectHardActionInWorker(seats, turnState, seatId, options = {}) {
  if (!Array.isArray(seats) || !turnState) {
    return Promise.resolve(null)
  }

  // Simulate deterministic delay hook for testing strict worker timeout fallback when requested
  const timeBudgetMs = Number.isFinite(Number(options.timeBudgetMs)) && Number(options.timeBudgetMs) > 0
    ? Number(options.timeBudgetMs)
    : HARD_DEFAULT_TIME_BUDGET_MS
  const hasExplicitWorkerTimeout = Number.isFinite(Number(options.workerTimeoutMs)) && Number(options.workerTimeoutMs) > 0
  const perMoveTimeoutMs = hasExplicitWorkerTimeout
    ? Number(options.workerTimeoutMs)
    : timeBudgetMs + 150
  const initialWaitMs = !hasExplicitWorkerTimeout && !workerBooted
    ? 20000
    : perMoveTimeoutMs

  const seed = options.rng && typeof options.rng.int === 'function'
    ? options.rng.int(1, 0x7fffffff)
    : (Number.isFinite(Number(options.seed)) ? Number(options.seed) : 1)

  const fallback = () => fallbackToMedium(seats, turnState, seatId, options)

  let worker
  try {
    worker = getOrCreateHardWorker()
  } catch {
    return Promise.resolve(fallback())
  }

  const id = nextRequestId
  nextRequestId += 1

  return new Promise((resolve) => {
    const entry = {
      resolve,
      timer: null,
      fallback,
      timeoutMs: perMoveTimeoutMs,
      hasExplicitWorkerTimeout,
    }
    entry.timer = setTimeout(() => {
      if (!pendingRequests.has(id)) return
      pendingRequests.delete(id)
      syncWorkerRefState()
      resolve(fallback())
    }, initialWaitMs)
    if (typeof entry.timer.unref === 'function') entry.timer.unref()

    pendingRequests.set(id, entry)
    syncWorkerRefState()

    try {
      worker.postMessage({
        id,
        seats,
        turnState,
        seatId,
        seed,
        options: sanitizeOptionsForWorker({ ...options, timeBudgetMs }),
      })
    } catch {
      pendingRequests.delete(id)
      clearTimeout(entry.timer)
      syncWorkerRefState()
      resolve(fallback())
    }
  })
}
