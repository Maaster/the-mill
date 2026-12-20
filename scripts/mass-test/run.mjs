// Multi-core mass boardstate & interaction runner designed for Google Colab High-RAM runtimes.
// Usage:
//   node scripts/mass-test/run.mjs [--workers auto|N] [--tiers A,B,C] [--fuzz-seeds 250] [--fuzz-actions 60] [--seed-offset 1] [--out test-results/mass-test]

import { mkdirSync, writeFileSync } from 'node:fs'
import { cpus, totalmem } from 'node:os'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Worker } from 'node:worker_threads'

const workerPath = fileURLToPath(new URL('./worker.mjs', import.meta.url))

function parseArgs(argv) {
  const detectedCpus = Math.max(1, cpus().length)
  const opts = {
    workers: detectedCpus,
    tiers: ['A', 'B', 'C'],
    fuzzSeeds: 250,
    fuzzActions: 60,
    seedOffset: 1,
    watchdogMs: 30_000,
    maxFailuresPerSuite: 25,
    outDir: 'test-results/mass-test',
  }

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    const next = () => argv[++i]
    if (arg === '--workers' || arg === '-w') {
      const v = next()
      opts.workers = v === 'auto' ? detectedCpus : Math.max(1, Number(v) || detectedCpus)
    } else if (arg === '--tiers' || arg === '-t') {
      opts.tiers = String(next() ?? 'A,B,C')
        .split(',')
        .map((s) => s.trim().toUpperCase())
        .filter((s) => ['A', 'B', 'C'].includes(s))
    } else if (arg === '--fuzz-seeds') {
      opts.fuzzSeeds = Math.max(0, Number(next()) ?? 250)
    } else if (arg === '--fuzz-actions') {
      opts.fuzzActions = Math.max(10, Number(next()) || 60)
    } else if (arg === '--seed-offset') {
      opts.seedOffset = Math.max(1, Number(next()) || 1)
    } else if (arg === '--watchdog-ms') {
      opts.watchdogMs = Math.max(5_000, Number(next()) || 30_000)
    } else if (arg === '--out' || arg === '-o') {
      opts.outDir = next()
    }
  }
  return opts
}

function collectCardNamesFromSpec(spec) {
  const names = new Set(['Island'])
  if (!spec?.seats) return names
  for (const s of spec.seats) {
    for (const z of ['battlefield', 'hand', 'graveyard', 'exile', 'library']) {
      for (const entry of s[z] ?? []) {
        const name = typeof entry === 'string' ? entry : entry?.name
        if (name) names.add(name)
      }
    }
    if (s.commander) {
      const name = typeof s.commander === 'string' ? s.commander : s.commander.name
      if (name) names.add(name)
    }
  }
  return names
}

function generateVitestReproFile(failures) {
  const withSpecs = failures.filter((f) => f.reproSpec).slice(0, 40)
  const allNames = new Set(['Island'])
  for (const f of withSpecs) {
    for (const n of collectCardNamesFromSpec(f.reproSpec)) allNames.add(n)
  }

  const lines = [
    '// Auto-generated Vitest reproduction suite from Colab Mass Boardstate Runner (`scripts/mass-test/run.mjs`).',
    "import { beforeAll, describe, expect, it } from 'vitest'",
    "import { createBoardstate } from './support/boardstate-builder'",
    "import { loadCommanderCardMap } from './support/game-fixtures'",
    '',
    `const CARD_NAMES = ${JSON.stringify([...allNames].sort(), null, 2)}`,
    '',
    'let cards: Map<string, any>',
    'beforeAll(async () => {',
    '  cards = await loadCommanderCardMap(CARD_NAMES)',
    '})',
    '',
    "describe('Colab Mass-Test Reproductions (#3)', () => {",
  ]

  for (const f of withSpecs) {
    lines.push(`  // Failure observed: ${f.error.replace(/\r?\n/g, ' ')}`)
    lines.push(`  it(${JSON.stringify(`[${f.suite}] ${f.title}`)}, () => {`)
    lines.push(`    const game = createBoardstate(cards, ${JSON.stringify(f.reproSpec, null, 2).replace(/\n/g, '\n    ')})`)
    lines.push('    game.sba()')
    lines.push('    expect(game.seats.length).toBeGreaterThanOrEqual(2)')
    lines.push('  })')
    lines.push('')
  }

  lines.push('})')
  lines.push('')
  return lines.join('\n')
}

function buildMarkdownReport(summary) {
  const lines = [
    '# The Mill — Mass Boardstate & Interaction Report',
    '',
    `- **Total Boardstates / Cases Tested:** ${summary.totalCases.toLocaleString('en-US')}`,
    `- **Passed:** ${summary.passed.toLocaleString('en-US')} | **Failed:** ${summary.failed.toLocaleString('en-US')}`,
    `- **Wall Time:** ${(summary.wallTimeMs / 1000).toFixed(2)}s (${summary.casesPerSecond.toFixed(1)} cases/sec across ${summary.workers} worker threads)`,
    `- **Tiers Run:** ${summary.tiers.join(', ')}`,
    '',
    '## Suite Breakdown',
    '',
    '| Tier | Suite | Passed | Failed | Total |',
    '| :--- | :--- | ---: | ---: | ---: |',
  ]

  for (const s of summary.suites) {
    lines.push(`| ${s.tier} | \`${s.suite}\` | ${s.passed} | ${s.failed} | ${s.passed + s.failed} |`)
  }

  if (summary.failures.length > 0) {
    lines.push('', '## Failures Captured', '')
    for (const f of summary.failures.slice(0, 60)) {
      lines.push(`- **[${f.suite}] ${f.title}**`)
      lines.push(`  - Error: \`${f.error.replace(/\r?\n/g, ' ')}\``)
    }
  } else {
    lines.push('', '## Result: 100% Green (0 Failures)')
  }

  lines.push('')
  return lines.join('\n')
}

async function main() {
  const opts = parseArgs(process.argv.slice(2))
  const ramGb = (totalmem() / 1024 ** 3).toFixed(1)
  console.log(
    `[mass-test] Starting ${opts.workers} parallel Node worker(s) | System: ${cpus().length} vCPUs, ${ramGb} GB RAM | Tiers: ${opts.tiers.join(',')}`,
  )

  const wallStart = performance.now()
  const workerProgress = new Array(opts.workers).fill(0)
  const workerLastSeen = new Array(opts.workers).fill(performance.now())
  const workerCurrentTask = new Array(opts.workers).fill(null)
  const workerPartialCounts = Array.from({ length: opts.workers }, () => ({ passed: 0, failed: 0 }))

  let totalPlanned = 0
  let readyWorkers = 0
  let lastPrintTime = 0

  const results = await Promise.all(
    Array.from({ length: opts.workers }, (_, workerIndex) => {
      return new Promise((resolveWorker) => {
        let settled = false
        const worker = new Worker(workerPath, {
          workerData: {
            workerIndex,
            totalWorkers: opts.workers,
            tiers: opts.tiers,
            fuzzSeeds: opts.fuzzSeeds,
            fuzzActions: opts.fuzzActions,
            seedOffset: opts.seedOffset,
            maxFailuresPerSuite: opts.maxFailuresPerSuite,
          },
        })

        // Watchdog timer: if a single task stalls a worker for > watchdogMs (after catalog load),
        // record the exact stalling card/seed as a failure and terminate the stuck worker cleanly!
        let isReady = false
        const watchdog = setInterval(() => {
          if (settled || !isReady) return
          const idleMs = performance.now() - workerLastSeen[workerIndex]
          if (idleMs > opts.watchdogMs) {
            settled = true
            clearInterval(watchdog)
            const cur = workerCurrentTask[workerIndex]
            const partial = workerPartialCounts[workerIndex]
            console.error(
              `[mass-test] WATCHDOG: Worker ${workerIndex} stalled for ${(idleMs / 1000).toFixed(1)}s on "${cur?.title ?? 'unknown'}". Terminating worker.`,
            )
            worker.terminate().catch(() => {})
            const suiteName = cur?.suite ?? 'Watchdog-Timeout'
            resolveWorker({
              workerIndex,
              passed: partial.passed,
              failed: partial.failed + 1,
              suiteStats: {
                [suiteName]: {
                  tier: cur?.tier ?? 'C',
                  suite: suiteName,
                  passed: partial.passed,
                  failed: partial.failed + 1,
                },
              },
              failures: [
                {
                  id: cur?.id ?? `watchdog-w${workerIndex}`,
                  tier: cur?.tier ?? 'C',
                  suite: suiteName,
                  title: cur?.title ?? `Worker ${workerIndex} stall`,
                  error: `Worker stalled > ${(opts.watchdogMs / 1000).toFixed(0)}s (likely infinite engine loop on this boardstate)`,
                  reproSpec: null,
                },
              ],
            })
          }
        }, 2000)

        const finish = (payload) => {
          if (settled) return
          settled = true
          clearInterval(watchdog)
          worker.terminate().catch(() => {})
          resolveWorker(payload)
        }

        worker.on('message', (msg) => {
          workerLastSeen[workerIndex] = performance.now()
          if (msg.type === 'ready') {
            isReady = true
            readyWorkers += 1
            totalPlanned = msg.totalTasks
            console.log(
              `[mass-test] Worker ${workerIndex + 1}/${opts.workers} ready (${msg.loadMs}ms, ${msg.shardTasks} tasks)`,
            )
            if (readyWorkers === opts.workers) {
              console.log(
                `[mass-test] All ${opts.workers} workers loaded! Executing ${totalPlanned.toLocaleString('en-US')} complex boardstates...`,
              )
            }
          } else if (msg.type === 'heartbeat') {
            workerProgress[workerIndex] = msg.completed
            workerPartialCounts[workerIndex] = { passed: msg.passed, failed: msg.failed }
            workerCurrentTask[workerIndex] = {
              id: msg.currentTaskId,
              title: msg.currentTitle,
              suite: msg.currentSuite,
              tier: msg.currentTier,
            }
          } else if (msg.type === 'progress') {
            workerProgress[workerIndex] = msg.completed
            workerPartialCounts[workerIndex] = { passed: msg.passed, failed: msg.failed }
            const now = performance.now()
            if (now - lastPrintTime >= 2000) {
              lastPrintTime = now
              const done = workerProgress.reduce((a, b) => a + b, 0)
              const elapsedSec = (now - wallStart) / 1000
              const rate = elapsedSec > 0 ? (done / elapsedSec).toFixed(0) : '0'
              const failSum = workerPartialCounts.reduce((a, b) => a + b.failed, 0)
              console.log(`[mass-test] Progress: ${done}/${totalPlanned} (${rate} cases/sec | failures so far: ${failSum})`)
            }
          } else if (msg.type === 'done') {
            finish(msg)
          } else if (msg.type === 'fatal') {
            finish({
              workerIndex,
              passed: workerPartialCounts[workerIndex].passed,
              failed: workerPartialCounts[workerIndex].failed + 1,
              suiteStats: {},
              failures: [{ id: `fatal-w${workerIndex}`, tier: '?', suite: 'Worker-Fatal', title: `Worker ${workerIndex}`, error: msg.error }],
            })
          }
        })

        worker.on('error', (err) => {
          finish({
            workerIndex,
            passed: workerPartialCounts[workerIndex].passed,
            failed: workerPartialCounts[workerIndex].failed + 1,
            suiteStats: {},
            failures: [{ id: `err-w${workerIndex}`, tier: '?', suite: 'Worker-Error', title: `Worker ${workerIndex}`, error: err.message }],
          })
        })
      })
    }),
  )

  const wallTimeMs = Math.round(performance.now() - wallStart)
  let passed = 0
  let failed = 0
  const suiteMap = new Map()
  const failures = []

  for (const r of results) {
    passed += r.passed
    failed += r.failed
    failures.push(...r.failures)
    for (const st of Object.values(r.suiteStats)) {
      const cur = suiteMap.get(st.suite) ?? { tier: st.tier, suite: st.suite, passed: 0, failed: 0 }
      cur.passed += st.passed
      cur.failed += st.failed
      suiteMap.set(st.suite, cur)
    }
  }

  const suites = [...suiteMap.values()].sort((a, b) => a.tier.localeCompare(b.tier) || a.suite.localeCompare(b.suite))
  const totalCases = passed + failed
  const casesPerSecond = wallTimeMs > 0 ? totalCases / (wallTimeMs / 1000) : 0

  const summary = {
    timestamp: new Date().toISOString(),
    workers: opts.workers,
    tiers: opts.tiers,
    fuzzSeeds: opts.fuzzSeeds,
    fuzzActions: opts.fuzzActions,
    seedOffset: opts.seedOffset,
    totalCases,
    passed,
    failed,
    wallTimeMs,
    casesPerSecond: Number(casesPerSecond.toFixed(2)),
    suites,
    failures,
  }

  const outDir = resolve(process.cwd(), opts.outDir)
  mkdirSync(outDir, { recursive: true })
  writeFileSync(resolve(outDir, 'summary.json'), JSON.stringify(summary, null, 2))
  writeFileSync(resolve(outDir, 'report.md'), buildMarkdownReport(summary))
  if (failures.length > 0) {
    writeFileSync(resolve(outDir, 'repros.test.ts'), generateVitestReproFile(failures))
  }

  console.log('\n====================================================================')
  console.log(`  MASS TEST COMPLETE: ${totalCases.toLocaleString('en-US')} boardstates in ${(wallTimeMs / 1000).toFixed(2)}s (${casesPerSecond.toFixed(0)} cases/sec)`)
  console.log(`  PASSED: ${passed.toLocaleString('en-US')} | FAILED: ${failed.toLocaleString('en-US')}`)
  console.log('====================================================================')
  for (const s of suites) {
    const status = s.failed === 0 ? 'PASS' : 'FAIL'
    console.log(`  [${status}] ${s.suite.padEnd(36)} ${String(s.passed).padStart(5)} passed | ${String(s.failed).padStart(3)} failed`)
  }
  console.log(`\nArtifacts written to: ${outDir}`)
  if (failures.length > 0) {
    console.log(`  - Repro suite: ${resolve(outDir, 'repros.test.ts')}`)
  }

  process.exit(failed > 0 ? 1 : 0)
}

main().catch((err) => {
  console.error('[mass-test] Fatal error:', err)
  process.exit(1)
})
