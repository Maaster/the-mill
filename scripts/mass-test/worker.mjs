// Worker thread for parallel Colab mass boardstate & interaction testing (`scripts/mass-test/run.mjs`).
// Uses strided sharding (`idx % totalWorkers === workerIndex`) so tasks stay zero-copy in worker memory.

import { parentPort, workerData } from 'node:worker_threads'
import { loadMassCatalog } from './harness.mjs'
import { buildTierATasks } from './tier-a-matrices.mjs'
import { buildTierBTasks } from './tier-b-cohorts.mjs'
import { buildTierCTasks } from './tier-c-fuzzer.mjs'

async function runShard() {
  const { workerIndex, totalWorkers, tiers, fuzzSeeds, fuzzActions, seedOffset, maxFailuresPerSuite } = workerData
  const t0 = performance.now()
  const catalog = await loadMassCatalog()

  const allTasks = []
  if (tiers.includes('A')) allTasks.push(...buildTierATasks(catalog))
  if (tiers.includes('B')) allTasks.push(...buildTierBTasks(catalog))
  if (tiers.includes('C')) allTasks.push(...buildTierCTasks(catalog, { fuzzSeeds, fuzzActions, seedOffset }))

  const myTasks = allTasks.filter((_, idx) => idx % totalWorkers === workerIndex)
  parentPort.postMessage({
    type: 'ready',
    workerIndex,
    totalTasks: allTasks.length,
    shardTasks: myTasks.length,
    loadMs: Math.round(performance.now() - t0),
  })

  let passed = 0
  let failed = 0
  const suiteStats = {}
  const failures = []
  const suiteFailureCounts = {}

  let lastHeartbeat = performance.now()

  for (let i = 0; i < myTasks.length; i += 1) {
    const task = myTasks[i]
    const now = performance.now()
    if (i === 0 || now - lastHeartbeat >= 500) {
      lastHeartbeat = now
      parentPort.postMessage({
        type: 'heartbeat',
        workerIndex,
        currentTaskId: task.id,
        currentTitle: task.title,
        currentSuite: task.suite,
        currentTier: task.tier,
        completed: i,
        total: myTasks.length,
        passed,
        failed,
      })
    }
    if (!suiteStats[task.suite]) {
      suiteStats[task.suite] = { tier: task.tier, suite: task.suite, passed: 0, failed: 0 }
    }
    try {
      task.run()
      passed += 1
      suiteStats[task.suite].passed += 1
    } catch (err) {
      failed += 1
      suiteStats[task.suite].failed += 1
      suiteFailureCounts[task.suite] = (suiteFailureCounts[task.suite] ?? 0) + 1
      if (suiteFailureCounts[task.suite] <= (maxFailuresPerSuite ?? 25)) {
        const reproSpec = task.reproSpec ?? (typeof task.getReproSpec === 'function' ? task.getReproSpec() : null)
        failures.push({
          id: task.id,
          tier: task.tier,
          suite: task.suite,
          title: task.title,
          reproSeed: task.reproSeed ?? null,
          error: err?.message ?? String(err),
          stack: typeof err?.stack === 'string' ? err.stack.split('\n').slice(0, 6).join('\n') : null,
          reproSpec,
        })
      }
    }

    if ((i + 1) % 50 === 0 || i + 1 === myTasks.length) {
      parentPort.postMessage({
        type: 'progress',
        workerIndex,
        completed: i + 1,
        total: myTasks.length,
        passed,
        failed,
      })
    }
  }

  parentPort.postMessage({
    type: 'done',
    workerIndex,
    totalTasks: allTasks.length,
    passed,
    failed,
    suiteStats,
    failures,
    durationMs: Math.round(performance.now() - t0),
  })
  process.exit(0)
}

runShard().catch((err) => {
  parentPort.postMessage({
    type: 'fatal',
    error: err?.stack ?? err?.message ?? String(err),
  })
  process.exit(1)
})
