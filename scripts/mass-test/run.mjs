// Multi-core mass boardstate & interaction runner designed for Google Colab High-RAM runtimes.
// Reserves 1 vCPU for the coordinator event loop (`cpus().length - 1`), streams per-task results live,
// tracks per-tier & cumulative `full` card coverage (`coverage-ledger.json`), enforces a 60s per-task
// watchdog, and automatically respawns a worker past any infinite-loop task!

import { execSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { cpus, totalmem } from 'node:os'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Worker } from 'node:worker_threads'

const workerPath = fileURLToPath(new URL('./worker.mjs', import.meta.url))

export function parseIntOption(raw, fallback) {
  if (raw === undefined || raw === null || String(raw).trim() === '') return fallback
  const n = Number(raw)
  return Number.isFinite(n) ? Math.trunc(n) : fallback
}

export function parseArgs(argv) {
  const detectedCpus = Math.max(1, cpus().length)
  // Leave 1 vCPU free on 4+ core machines so the coordinator's watchdog & progress timer are never starved!
  const defaultWorkers = detectedCpus >= 4 ? detectedCpus - 1 : detectedCpus
  const opts = {
    workers: defaultWorkers,
    tiers: ['A', 'B', 'C', 'D', 'E'],
    tierBWave: 'all',
    setCodes: [],
    fuzzSeeds: 2500,
    fuzzActions: 50,
    seedOffset: 13751,
    aiGames: 80,
    aiMaxTurns: 14,
    aiMaxActions: 450,
    persistenceCases: 1200,
    taskTimeoutMs: 90_000,
    maxFailuresPerSuite: 30,
    resetLedger: false,
    outDir: 'test-results/mass-test',
  }

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    const next = () => argv[++i]
    if (arg === '--workers' || arg === '-w') {
      const v = next()
      opts.workers = v === 'auto' ? defaultWorkers : Math.max(1, parseIntOption(v, defaultWorkers))
    } else if (arg === '--tiers' || arg === '-t') {
      opts.tiers = String(next() ?? 'A,B,C,D,E')
        .split(',')
        .map((s) => s.trim().toUpperCase())
        .filter((s) => ['A', 'B', 'C', 'D', 'E'].includes(s))
    } else if (arg === '--tier-b-wave') {
      const w = String(next() ?? 'all').trim().toLowerCase()
      opts.tierBWave = ['all', '1-2', '3'].includes(w) ? w : 'all'
    } else if (arg === '--set' || arg === '--sets') {
      opts.setCodes = String(next() ?? '')
        .split(',')
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean)
    } else if (arg === '--fuzz-seeds') {
      opts.fuzzSeeds = Math.max(0, parseIntOption(next(), 2500))
    } else if (arg === '--fuzz-actions') {
      opts.fuzzActions = Math.max(10, parseIntOption(next(), 50))
    } else if (arg === '--seed-offset') {
      opts.seedOffset = Math.max(1, parseIntOption(next(), 13751))
    } else if (arg === '--ai-games') {
      opts.aiGames = Math.max(0, parseIntOption(next(), 80))
    } else if (arg === '--ai-max-turns') {
      opts.aiMaxTurns = Math.max(3, parseIntOption(next(), 14))
    } else if (arg === '--ai-max-actions') {
      opts.aiMaxActions = Math.max(40, parseIntOption(next(), 450))
    } else if (arg === '--persistence-cases') {
      opts.persistenceCases = Math.max(0, parseIntOption(next(), 1200))
    } else if (arg === '--task-timeout-ms') {
      opts.taskTimeoutMs = Math.max(3_000, parseIntOption(next(), 90_000))
    } else if (arg === '--reset-ledger') {
      opts.resetLedger = true
    } else if (arg === '--out' || arg === '-o') {
      opts.outDir = next()
    }
  }
  return opts
}

function loadCoverageLedger(ledgerPath, resetLedger = false) {
  if (!resetLedger && existsSync(ledgerPath)) {
    try {
      const raw = JSON.parse(readFileSync(ledgerPath, 'utf8'))
      return {
        runsCompleted: Number(raw.runsCompleted ?? 0),
        seedRangesTested: Array.isArray(raw.seedRangesTested) ? raw.seedRangesTested : [],
        A: new Set(Array.isArray(raw.tierA) ? raw.tierA : []),
        B: new Set(Array.isArray(raw.tierB) ? raw.tierB : []),
        C: new Set(Array.isArray(raw.tierC) ? raw.tierC : []),
        D: new Set(Array.isArray(raw.tierD) ? raw.tierD : []),
        E: new Set(Array.isArray(raw.tierE) ? raw.tierE : []),
      }
    } catch {
      // Ignore corrupt ledger and start fresh
    }
  }
  return { runsCompleted: 0, seedRangesTested: [], A: new Set(), B: new Set(), C: new Set(), D: new Set(), E: new Set() }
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

function summarizeSpecCards(spec) {
  if (!spec?.seats) return ''
  return spec.seats
    .map((s) => {
      const bf = (s.battlefield ?? []).map((c) => (typeof c === 'string' ? c : c.name)).join(', ')
      const hand = (s.hand ?? []).map((c) => (typeof c === 'string' ? c : c.name)).join(', ')
      return `Seat ${s.id} [BF: ${bf}]${hand ? ` [Hand: ${hand}]` : ''}`
    })
    .join(' | ')
}

function generateVitestReproFile(failures) {
  const withSpecs = failures.filter((f) => f.reproSpec).slice(0, 50)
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

function getRepoRevisionInfo() {
  let version = '?'
  try {
    const pkg = JSON.parse(readFileSync(resolve(process.cwd(), 'package.json'), 'utf8'))
    version = pkg.version ?? '?'
  } catch {
    // ignore
  }
  try {
    const shortHash = execSync('git rev-parse --short HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim()
    const fullHash = execSync('git rev-parse HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim()
    const branch = execSync('git rev-parse --abbrev-ref HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim()
    const subject = execSync('git log -1 --format=%s', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim()
    return { version, shortHash, fullHash, branch, subject }
  } catch {
    return { version, shortHash: 'unknown', fullHash: 'unknown', branch: 'unknown', subject: '' }
  }
}

function pct(num, den) {
  if (!den || den <= 0) return '0.0%'
  return `${((num / den) * 100).toFixed(1)}%`
}

function buildMarkdownReport(summary) {
  const cov = summary.coverage
  const rev = summary.revision
  const lines = [
    '# The Mill — Mass Boardstate & Interaction Report',
    '',
    ...(rev
      ? [`- **Revision Tested:** \`v${rev.version}\` @ \`${rev.shortHash}\` (branch \`${rev.branch}\`${rev.subject ? ` — ${rev.subject}` : ''})`]
      : []),
    `- **Total Boardstates / Cases Tested:** ${summary.totalCases.toLocaleString('en-US')} / ${summary.totalPlanned.toLocaleString('en-US')}`,
    `- **Passed:** ${summary.passed.toLocaleString('en-US')} | **Failed:** ${summary.failed.toLocaleString('en-US')}`,
    `- **Wall Time:** ${(summary.wallTimeMs / 1000).toFixed(2)}s (${summary.casesPerSecond.toFixed(1)} cases/sec across ${summary.workers} worker threads)`,
    `- **Tiers Run:** ${summary.tiers.join(', ')}${summary.tiers.includes('B') ? ` (Tier B Wave: ${summary.tierBWave})` : ''}${summary.setCodes?.length ? ` (Sets: ${summary.setCodes.map((s) => s.toUpperCase()).join(', ')})` : ''}${summary.tiers.includes('C') ? ` (Fuzz Seeds: ${summary.seedOffset}..${summary.seedOffset + summary.fuzzSeeds - 1})` : ''}${summary.tiers.includes('D') ? ` (Socket.IO AI Games: ${summary.aiGames})` : ''}${summary.tiers.includes('E') ? ` (Persistence Cases: ${summary.persistenceCases})` : ''}`,
  ]

  if (cov && cov.totalFullCatalogCards > 0) {
    const tot = cov.totalFullCatalogCards
    lines.push(
      '',
      '## Catalog Card Coverage (`full` Cards)',
      '',
      '| Scope | This Run | Cumulative Ledger (`coverage-ledger.json`) |',
      '| :--- | ---: | ---: |',
      `| **All Tiers (Union)** | **${cov.thisRun.all.toLocaleString('en-US')} / ${tot.toLocaleString('en-US')} (${pct(cov.thisRun.all, tot)})** | **${cov.cumulative.all.toLocaleString('en-US')} / ${tot.toLocaleString('en-US')} (${pct(cov.cumulative.all, tot)})** |`,
      `| Tier A (CR Seam Matrices \`A1\`–\`A30\`) | ${cov.thisRun.A.toLocaleString('en-US')} (${pct(cov.thisRun.A, tot)}) | ${cov.cumulative.A.toLocaleString('en-US')} (${pct(cov.cumulative.A, tot)}) |`,
      `| Tier B (\`A -> B -> C\` Live Cohorts) | ${cov.thisRun.B.toLocaleString('en-US')} (${pct(cov.thisRun.B, tot)}) | ${cov.cumulative.B.toLocaleString('en-US')} (${pct(cov.cumulative.B, tot)}) |`,
      `| Tier C (Chaos Commander Fuzzer) | ${cov.thisRun.C.toLocaleString('en-US')} (${pct(cov.thisRun.C, tot)}) | ${cov.cumulative.C.toLocaleString('en-US')} (${pct(cov.cumulative.C, tot)}) |`,
      `| Tier D (Full-Stack Socket.IO AI Self-Play) | ${(cov.thisRun.D ?? 0).toLocaleString('en-US')} (${pct(cov.thisRun.D ?? 0, tot)}) | ${(cov.cumulative.D ?? 0).toLocaleString('en-US')} (${pct(cov.cumulative.D ?? 0, tot)}) |`,
      `| Tier E (Save/Load Persistence Round-Trips) | ${(cov.thisRun.E ?? 0).toLocaleString('en-US')} (${pct(cov.thisRun.E ?? 0, tot)}) | ${(cov.cumulative.E ?? 0).toLocaleString('en-US')} (${pct(cov.cumulative.E ?? 0, tot)}) |`,
    )
  }

  lines.push(
    '',
    '## Suite Breakdown',
    '',
    '| Tier | Suite | Passed | Failed | Total |',
    '| :--- | :--- | ---: | ---: | ---: |',
  )

  for (const s of summary.suites) {
    lines.push(`| ${s.tier} | \`${s.suite}\` | ${s.passed} | ${s.failed} | ${s.passed + s.failed} |`)
  }

  if (summary.failures.length > 0) {
    lines.push('', `## Failures Captured (${summary.failures.length} shown)`, '')
    for (const f of summary.failures.slice(0, 80)) {
      lines.push(`- **[${f.suite}] ${f.title}**`)
      lines.push(`  - Error: \`${f.error.replace(/\r?\n/g, ' ')}\``)
      if (f.reproSpec) {
        lines.push(`  - Board: ${summarizeSpecCards(f.reproSpec)}`)
      }
    }
  } else {
    lines.push('', '## Result: 100% Green (0 Failures)')
  }

  lines.push('')
  return lines.join('\n')
}

async function main() {
  const opts = parseArgs(process.argv.slice(2))
  const outDir = resolve(process.cwd(), opts.outDir)
  mkdirSync(outDir, { recursive: true })
  const ledgerPath = resolve(outDir, 'coverage-ledger.json')
  const ledger = loadCoverageLedger(ledgerPath, opts.resetLedger)
  const priorTierCVisited = [...ledger.C]
  const priorTierDVisited = [...ledger.D]
  const priorTierEVisited = [...ledger.E]
  const revision = getRepoRevisionInfo()

  const ramGb = (totalmem() / 1024 ** 3).toFixed(1)
  console.log(
    `[mass-test] Revision: v${revision.version} @ ${revision.shortHash} (${revision.branch})${revision.subject ? ` — ${revision.subject}` : ''}`,
  )
  console.log(
    `[mass-test] Spawning ${opts.workers} worker threads (1 vCPU reserved for coordinator) | System: ${cpus().length} vCPUs, ${ramGb} GB RAM | Tiers: ${opts.tiers.join(',')} (TierB=${opts.tierBWave}${opts.setCodes.length ? `, Sets=${opts.setCodes.join(',')}` : ''}${opts.tiers.includes('D') ? `, AIGames=${opts.aiGames}` : ''}, Prior TierC=${priorTierCVisited.length}, Prior TierE=${priorTierEVisited.length})`,
  )

  const wallStart = performance.now()
  let totalPlanned = 0
  let totalFullCatalogCards = 0
  let passed = 0
  let failed = 0
  const suiteMap = new Map()
  const suiteFailureCounts = new Map()
  const failures = []
  const runCoverage = { A: new Set(), B: new Set(), C: new Set(), D: new Set(), E: new Set() }

  const recordResult = (tier, suite, ok, failureObj = null) => {
    const cur = suiteMap.get(suite) ?? { tier, suite, passed: 0, failed: 0 }
    if (ok) {
      passed += 1
      cur.passed += 1
    } else {
      failed += 1
      cur.failed += 1
      if (failureObj) {
        const cnt = (suiteFailureCounts.get(suite) ?? 0) + 1
        suiteFailureCounts.set(suite, cnt)
        if (cnt <= opts.maxFailuresPerSuite) {
          failures.push(failureObj)
        }
      }
    }
    suiteMap.set(suite, cur)
  }

  // Periodic live progress printer every 2.5 seconds
  const progressTimer = setInterval(() => {
    const done = passed + failed
    if (totalPlanned === 0) return
    const elapsedSec = (performance.now() - wallStart) / 1000
    const rate = elapsedSec > 0 ? (done / elapsedSec).toFixed(1) : '0.0'
    console.log(
      `[mass-test] ${elapsedSec.toFixed(1)}s | ${done}/${totalPlanned} (${rate} cases/sec) | Passed: ${passed} | Failed: ${failed}`,
    )
  }, 2500)

  const runShardWithRespawn = async (workerIndex) => {
    let nextShardIndex = 0
    let shardTotal = Infinity
    let respawns = 0

    while (nextShardIndex < shardTotal && respawns <= 15) {
      const outcome = await new Promise((resolveAttempt) => {
        let settled = false
        let isReady = false
        let taskStartedAt = performance.now()
        let activeTask = null

        const worker = new Worker(workerPath, {
          workerData: {
            workerIndex,
            totalWorkers: opts.workers,
            startAtShardIndex: nextShardIndex,
            tiers: opts.tiers,
            tierBWave: opts.tierBWave,
            setCodes: opts.setCodes,
            fuzzSeeds: opts.fuzzSeeds,
            fuzzActions: opts.fuzzActions,
            seedOffset: opts.seedOffset,
            aiGames: opts.aiGames,
            aiMaxTurns: opts.aiMaxTurns,
            aiMaxActions: opts.aiMaxActions,
            persistenceCases: opts.persistenceCases,
            priorTierCVisited,
            priorTierDVisited,
            priorTierEVisited,
          },
        })

        const watchdog = setInterval(() => {
          if (settled || !isReady || !activeTask) return
          const taskElapsed = performance.now() - taskStartedAt
          // Tier D runs full-stack 4-player WebSocket games (with its own internal 8s per-step watchdog),
          // so allow 240s of wall time under 7-worker CPU contention before terminating a worker.
          const effectiveTimeoutMs = activeTask.tier === 'D'
            ? Math.max(opts.taskTimeoutMs, 240_000)
            : opts.taskTimeoutMs
          if (taskElapsed > effectiveTimeoutMs) {
            settled = true
            clearInterval(watchdog)
            worker.terminate().catch(() => {})
            resolveAttempt({ type: 'stalled', stalledTask: activeTask, taskElapsed })
          }
        }, 1000)

        const finishAttempt = (res) => {
          if (settled) return
          settled = true
          clearInterval(watchdog)
          worker.terminate().catch(() => {})
          resolveAttempt(res)
        }

        worker.on('message', (msg) => {
          if (msg.type === 'ready') {
            isReady = true
            totalPlanned = msg.totalTasks
            shardTotal = msg.shardTasks
            if (msg.totalFullCatalogCards) totalFullCatalogCards = msg.totalFullCatalogCards
            taskStartedAt = performance.now()
            if (respawns === 0) {
              console.log(
                `[mass-test] Worker ${workerIndex + 1}/${opts.workers} ready (${msg.loadMs}ms, ${msg.shardTasks} tasks)`,
              )
            }
          } else if (msg.type === 'task-start') {
            taskStartedAt = performance.now()
            activeTask = msg
            nextShardIndex = msg.shardIndex
          } else if (msg.type === 'task-done') {
            activeTask = null
            nextShardIndex = msg.shardIndex + 1
            recordResult(msg.tier, msg.suite, msg.ok, msg.failure)
          } else if (msg.type === 'coverage-batch') {
            for (const n of msg.A ?? []) runCoverage.A.add(n)
            for (const n of msg.B ?? []) runCoverage.B.add(n)
            for (const n of msg.C ?? []) runCoverage.C.add(n)
            for (const n of msg.D ?? []) runCoverage.D.add(n)
            for (const n of msg.E ?? []) runCoverage.E.add(n)
          } else if (msg.type === 'done') {
            nextShardIndex = shardTotal
            finishAttempt({ type: 'completed' })
          } else if (msg.type === 'fatal') {
            finishAttempt({ type: 'fatal', error: msg.error, activeTask })
          }
        })

        worker.on('error', (err) => {
          finishAttempt({ type: 'fatal', error: err.message, activeTask })
        })
      })

      if (outcome.type === 'completed') {
        break
      }

      if (outcome.type === 'stalled') {
        const t = outcome.stalledTask
        respawns += 1
        console.warn(
          `[mass-test] TIMEOUT (${(outcome.taskElapsed / 1000).toFixed(1)}s) on Worker ${workerIndex + 1}: [${t.suite}] ${t.title} — recording repro & respawning worker at next task (${t.shardIndex + 1}/${shardTotal})`,
        )
        recordResult(t.tier, t.suite, false, {
          id: t.id,
          tier: t.tier,
          suite: t.suite,
          title: t.title,
          reproSeed: t.reproSeed ?? null,
          error: `Task timed out after ${(outcome.taskElapsed / 1000).toFixed(1)}s (infinite loop or pathological complexity)`,
          reproSpec: t.reproSpec ?? null,
        })
        nextShardIndex = t.shardIndex + 1
      } else if (outcome.type === 'fatal') {
        respawns += 1
        const t = outcome.activeTask
        recordResult(t?.tier ?? '?', t?.suite ?? 'Worker-Fatal', false, {
          id: t?.id ?? `fatal-w${workerIndex}`,
          tier: t?.tier ?? '?',
          suite: t?.suite ?? 'Worker-Fatal',
          title: t?.title ?? `Worker ${workerIndex + 1} fatal crash`,
          error: outcome.error,
          reproSpec: t?.reproSpec ?? null,
        })
        nextShardIndex += 1
      }
    }
  }

  await Promise.all(Array.from({ length: opts.workers }, (_, idx) => runShardWithRespawn(idx)))
  clearInterval(progressTimer)

  // Merge run coverage into cumulative coverage ledger
  for (const n of runCoverage.A) ledger.A.add(n)
  for (const n of runCoverage.B) ledger.B.add(n)
  for (const n of runCoverage.C) ledger.C.add(n)
  for (const n of runCoverage.D) ledger.D.add(n)
  for (const n of runCoverage.E) ledger.E.add(n)
  ledger.runsCompleted += 1
  if (opts.tiers.includes('C') && opts.fuzzSeeds > 0) {
    ledger.seedRangesTested.push(`${opts.seedOffset}..${opts.seedOffset + opts.fuzzSeeds - 1}`)
  }

  const runUnion = new Set([...runCoverage.A, ...runCoverage.B, ...runCoverage.C, ...runCoverage.D, ...runCoverage.E])
  const cumUnion = new Set([...ledger.A, ...ledger.B, ...ledger.C, ...ledger.D, ...ledger.E])

  const coverageSummary = {
    totalFullCatalogCards,
    thisRun: {
      A: runCoverage.A.size,
      B: runCoverage.B.size,
      C: runCoverage.C.size,
      D: runCoverage.D.size,
      E: runCoverage.E.size,
      all: runUnion.size,
    },
    cumulative: {
      runsCompleted: ledger.runsCompleted,
      seedRangesTested: ledger.seedRangesTested,
      A: ledger.A.size,
      B: ledger.B.size,
      C: ledger.C.size,
      D: ledger.D.size,
      E: ledger.E.size,
      all: cumUnion.size,
    },
  }

  writeFileSync(
    ledgerPath,
    JSON.stringify(
      {
        updatedAt: new Date().toISOString(),
        totalFullCatalogCards,
        runsCompleted: ledger.runsCompleted,
        seedRangesTested: ledger.seedRangesTested,
        counts: coverageSummary.cumulative,
        tierA: [...ledger.A].sort(),
        tierB: [...ledger.B].sort(),
        tierC: [...ledger.C].sort(),
        tierD: [...ledger.D].sort(),
        tierE: [...ledger.E].sort(),
      },
      null,
      2,
    ),
  )

  const wallTimeMs = Math.round(performance.now() - wallStart)
  const suites = [...suiteMap.values()].sort((a, b) => a.tier.localeCompare(b.tier) || a.suite.localeCompare(b.suite))
  const totalCases = passed + failed
  const casesPerSecond = wallTimeMs > 0 ? totalCases / (wallTimeMs / 1000) : 0

  const summary = {
    timestamp: new Date().toISOString(),
    revision,
    workers: opts.workers,
    tiers: opts.tiers,
    tierBWave: opts.tierBWave,
    setCodes: opts.setCodes,
    fuzzSeeds: opts.fuzzSeeds,
    fuzzActions: opts.fuzzActions,
    seedOffset: opts.seedOffset,
    aiGames: opts.aiGames,
    aiMaxTurns: opts.aiMaxTurns,
    aiMaxActions: opts.aiMaxActions,
    persistenceCases: opts.persistenceCases,
    totalPlanned,
    totalCases,
    passed,
    failed,
    wallTimeMs,
    casesPerSecond: Number(casesPerSecond.toFixed(2)),
    coverage: coverageSummary,
    suites,
    failures,
  }

  writeFileSync(resolve(outDir, 'summary.json'), JSON.stringify(summary, null, 2))
  writeFileSync(resolve(outDir, 'report.md'), buildMarkdownReport(summary))
  if (failures.length > 0) {
    writeFileSync(resolve(outDir, 'repros.test.ts'), generateVitestReproFile(failures))
  }

  console.log('\n====================================================================')
  console.log(`  MASS TEST COMPLETE: ${totalCases.toLocaleString('en-US')}/${totalPlanned.toLocaleString('en-US')} boardstates in ${(wallTimeMs / 1000).toFixed(2)}s (${casesPerSecond.toFixed(1)} cases/sec)`)
  console.log(`  PASSED: ${passed.toLocaleString('en-US')} | FAILED: ${failed.toLocaleString('en-US')}`)
  if (totalFullCatalogCards > 0) {
    console.log(`  CATALOG COVERAGE (THIS RUN): ${runUnion.size.toLocaleString('en-US')} / ${totalFullCatalogCards.toLocaleString('en-US')} full cards (${pct(runUnion.size, totalFullCatalogCards)})`)
    console.log(`  CATALOG COVERAGE (LEDGER):   ${cumUnion.size.toLocaleString('en-US')} / ${totalFullCatalogCards.toLocaleString('en-US')} full cards (${pct(cumUnion.size, totalFullCatalogCards)})`)
  }
  console.log('====================================================================')
  for (const s of suites) {
    const status = s.failed === 0 ? 'PASS' : 'FAIL'
    console.log(`  [${status}] ${s.suite.padEnd(44)} ${String(s.passed).padStart(5)} passed | ${String(s.failed).padStart(3)} failed`)
  }
  console.log(`\nArtifacts written to: ${outDir}`)
  console.log(`  - Coverage ledger: ${ledgerPath}`)
  if (failures.length > 0) {
    console.log(`  - Repro suite: ${resolve(outDir, 'repros.test.ts')}`)
  }

  process.exit(failed > 0 ? 1 : 0)
}

const isMainModule = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMainModule) {
  main().catch((err) => {
    console.error('[mass-test] Fatal error:', err)
    process.exit(1)
  })
}
