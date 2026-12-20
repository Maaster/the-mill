// Worker thread for parallel Colab mass boardstate & interaction testing (`scripts/mass-test/run.mjs`).
// Streams per-task start & result events immediately so no prior failures or stats are ever lost if a later task hits the watchdog,
// and supports `startAtShardIndex` so the coordinator can auto-respawn past any infinite-loop boardstate!

import { parentPort, workerData } from 'node:worker_threads'
import { loadMassCatalog } from './harness.mjs'
import { buildTierATasks } from './tier-a-matrices.mjs'
import { buildTierBTasks } from './tier-b-cohorts.mjs'
import { buildTierCTasks } from './tier-c-fuzzer.mjs'

async function runShard() {
  const {
    workerIndex,
    totalWorkers,
    startAtShardIndex = 0,
    tiers,
    fuzzSeeds,
    fuzzActions,
    seedOffset,
  } = workerData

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
    startAtShardIndex,
    loadMs: Math.round(performance.now() - t0),
  })

  for (let i = startAtShardIndex; i < myTasks.length; i += 1) {
    const task = myTasks[i]
    const reproSpec = task.reproSpec ?? (typeof task.getReproSpec === 'function' ? task.getReproSpec() : null)

    parentPort.postMessage({
      type: 'task-start',
      workerIndex,
      shardIndex: i,
      id: task.id,
      tier: task.tier,
      suite: task.suite,
      title: task.title,
      reproSeed: task.reproSeed ?? null,
      reproSpec,
    })

    try {
      task.run()
      parentPort.postMessage({
        type: 'task-done',
        workerIndex,
        shardIndex: i,
        tier: task.tier,
        suite: task.suite,
        ok: true,
      })
    } catch (err) {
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
          reproSpec,
        },
      })
    }
  }

  parentPort.postMessage({
    type: 'done',
    workerIndex,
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
