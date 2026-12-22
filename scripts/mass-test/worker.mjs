// Worker thread for parallel Colab mass boardstate & interaction testing (`scripts/mass-test/run.mjs`).
// Streams per-task start & result events immediately, avoids eager 34k-task reproSpec IPC serialization,
// batches visited-card coverage back to the coordinator, and supports `startAtShardIndex` auto-respawn!

import { parentPort, workerData } from 'node:worker_threads'
import { loadCardNamesForSets, loadMassCatalog } from './harness.mjs'
import { buildTierATasks } from './tier-a-matrices.mjs'
import { buildTierBTasks } from './tier-b-cohorts.mjs'
import { buildTierCTasks } from './tier-c-fuzzer.mjs'
import { buildTierDTasks, closeWorkerTableServer } from './tier-d-ai-selfplay.mjs'
import { buildTierETasks } from './tier-e-persistence.mjs'

function extractSpecFullNames(spec, fullSet) {
  const names = []
  if (!spec?.seats) return names
  for (const s of spec.seats) {
    for (const z of ['battlefield', 'hand', 'graveyard', 'exile']) {
      for (const entry of s[z] ?? []) {
        const nm = typeof entry === 'string' ? entry : entry?.name
        if (nm && fullSet.has(nm)) names.push(nm)
      }
    }
    if (s.commander) {
      const nm = typeof s.commander === 'string' ? s.commander : s.commander.name
      if (nm && fullSet.has(nm)) names.push(nm)
    }
  }
  return names
}

async function runShard() {
  const {
    workerIndex,
    totalWorkers,
    startAtShardIndex = 0,
    tiers,
    tierBWave = 'all',
    setCodes = [],
    fuzzSeeds,
    fuzzActions,
    seedOffset,
    aiGames = 70,
    aiMaxTurns = 14,
    aiMaxActions = 450,
    persistenceCases = 1200,
    priorTierCVisited = [],
    priorTierDVisited = [],
    priorTierEVisited = [],
  } = workerData

  const t0 = performance.now()
  const catalog = await loadMassCatalog()
  const setFilterNames = Array.isArray(setCodes) && setCodes.length > 0 ? await loadCardNamesForSets(setCodes) : null

  const allTasks = []
  if (tiers.includes('A')) allTasks.push(...buildTierATasks(catalog))
  if (tiers.includes('B')) allTasks.push(...buildTierBTasks(catalog, { tierBWave, setFilterNames }))
  if (tiers.includes('C')) allTasks.push(...buildTierCTasks(catalog, { fuzzSeeds, fuzzActions, seedOffset, priorTierCVisited, setFilterNames }))
  if (tiers.includes('D') && aiGames > 0) {
    allTasks.push(
      ...buildTierDTasks(catalog, {
        aiGames,
        aiMaxTurns,
        aiMaxActions,
        seedOffset,
        priorTierDVisited,
        setFilterNames,
      }),
    )
  }
  if (tiers.includes('E') && persistenceCases > 0) {
    allTasks.push(
      ...buildTierETasks(catalog, {
        persistenceCases,
        seedOffset,
        priorTierEVisited,
        priorTierCVisited,
        setFilterNames,
      }),
    )
  }

  const myTasks = allTasks.filter((_, idx) => idx % totalWorkers === workerIndex)
  parentPort.postMessage({
    type: 'ready',
    workerIndex,
    totalTasks: allTasks.length,
    shardTasks: myTasks.length,
    totalFullCatalogCards: catalog.fullCards.length,
    startAtShardIndex,
    loadMs: Math.round(performance.now() - t0),
  })

  const pendingCoverage = { A: new Set(), B: new Set(), C: new Set(), D: new Set(), E: new Set() }
  let sinceFlush = 0
  const flushCoverage = () => {
    if (
      pendingCoverage.A.size === 0
      && pendingCoverage.B.size === 0
      && pendingCoverage.C.size === 0
      && pendingCoverage.D.size === 0
      && pendingCoverage.E.size === 0
    ) {
      return
    }
    parentPort.postMessage({
      type: 'coverage-batch',
      workerIndex,
      A: [...pendingCoverage.A],
      B: [...pendingCoverage.B],
      C: [...pendingCoverage.C],
      D: [...pendingCoverage.D],
      E: [...pendingCoverage.E],
    })
    pendingCoverage.A.clear()
    pendingCoverage.B.clear()
    pendingCoverage.C.clear()
    pendingCoverage.D.clear()
    pendingCoverage.E.clear()
    sinceFlush = 0
  }

  for (let i = startAtShardIndex; i < myTasks.length; i += 1) {
    const task = myTasks[i]
    // Only materialize reproSpec upfront for Tier C (or pre-attached Tier A) so 33,000 Tier B tasks have zero IPC clone overhead
    const startReproSpec = task.tier === 'C'
      ? (task.reproSpec ?? (typeof task.getReproSpec === 'function' ? task.getReproSpec() : null))
      : (task.reproSpec ?? null)

    parentPort.postMessage({
      type: 'task-start',
      workerIndex,
      shardIndex: i,
      id: task.id,
      tier: task.tier,
      suite: task.suite,
      title: task.title,
      reproSeed: task.reproSeed ?? null,
      reproSpec: startReproSpec,
    })

    try {
      const rawReturn = task.run()
      const returnedNames = rawReturn && typeof rawReturn.then === 'function' ? await rawReturn : rawReturn
      const tierBucket = pendingCoverage[task.tier]
      if (tierBucket) {
        if (Array.isArray(returnedNames)) {
          for (const n of returnedNames) if (catalog.fullSet.has(n)) tierBucket.add(n)
        }
        if (Array.isArray(task.cardNames)) {
          for (const n of task.cardNames) if (catalog.fullSet.has(n)) tierBucket.add(n)
        } else if (task.reproSpec) {
          for (const n of extractSpecFullNames(task.reproSpec, catalog.fullSet)) tierBucket.add(n)
        }
      }
      sinceFlush += 1
      if (sinceFlush >= 1000) flushCoverage()

      parentPort.postMessage({
        type: 'task-done',
        workerIndex,
        shardIndex: i,
        tier: task.tier,
        suite: task.suite,
        ok: true,
      })
    } catch (err) {
      const failureReproSpec = startReproSpec
        ?? (typeof task.getReproSpec === 'function' ? task.getReproSpec() : null)
      parentPort.postMessage({
        type: 'task-done',
        workerIndex,
        shardIndex: i,
        tier: task.tier,
        suite: task.suite,
        ok: false,
        failure: {
          id: task.id,
          tier: task.tier,
          suite: task.suite,
          title: task.title,
          reproSeed: task.reproSeed ?? null,
          error: err?.message ?? String(err),
          stack: typeof err?.stack === 'string' ? err.stack.split('\n').slice(0, 6).join('\n') : null,
          reproSpec: failureReproSpec,
        },
      })
    }
  }

  flushCoverage()
  await closeWorkerTableServer()
  parentPort.postMessage({
    type: 'done',
    workerIndex,
    durationMs: Math.round(performance.now() - t0),
  })
  process.exit(0)
}

runShard().catch(async (err) => {
  await closeWorkerTableServer()
  parentPort.postMessage({
    type: 'fatal',
    error: err?.stack ?? err?.message ?? String(err),
  })
  process.exit(1)
})
