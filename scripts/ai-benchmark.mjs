#!/usr/bin/env node
// Headless AI win-rate & decision-latency benchmark harness (#26).
// Runs balanced mirror / seat-swapped games across AI difficulty tiers so deck
// and starting-seat advantages cancel out, printing a clean Markdown summary table.

import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createTableServer } from '../server.mjs'
import { createReadOnlyCardCatalog } from '../server/card-catalog.mjs'
import { AI_POLICY_IDS, createRng, normalizeAiPolicy } from '../server/ai/bot-core.mjs'
import { getBuiltinFallbackDecks, loadDeckPool } from '../server/ai/deck-loader.mjs'
import { computeLatencyStats, runHeadlessGame } from '../server/ai/headless-runner.mjs'

function isCommanderReadyDeck(deck) {
  const cmdCount = deck?.commanderCards?.length ?? 0
  const expectedMain = cmdCount === 2 ? 98 : 99
  return cmdCount > 0 && (deck?.mainDeck?.length ?? 0) === expectedMain
}

export function parseBenchmarkArgs(argv = process.argv.slice(2)) {
  const opts = {
    tierA: null,
    tierB: null,
    tiers: null,
    games: 8,
    players: 2,
    decksDir: 'data/ai-decks',
    seed: 1,
    maxTurns: 35,
    jsonOut: null,
    verbose: false,
    help: false,
  }

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    const next = () => {
      i += 1
      return argv[i]
    }
    if (arg === '--help' || arg === '-h') {
      opts.help = true
    } else if (arg === '--tier-a') {
      opts.tierA = normalizeAiPolicy(next(), null)
    } else if (arg === '--tier-b') {
      opts.tierB = normalizeAiPolicy(next(), null)
    } else if (arg === '--tiers') {
      const raw = String(next() ?? '')
      const parsed = raw
        .split(',')
        .map((t) => normalizeAiPolicy(t, null))
        .filter(Boolean)
      if (parsed.length > 0) opts.tiers = parsed
    } else if (arg === '--games') {
      const n = Number(next())
      if (Number.isFinite(n) && n >= 1) opts.games = Math.floor(n)
    } else if (arg === '--players') {
      const n = Number(next())
      if (n === 2 || n === 4) opts.players = n
      else if (Number.isFinite(n) && n >= 2 && n <= 4) opts.players = Math.floor(n)
    } else if (arg === '--decks') {
      const dir = next()
      if (dir) opts.decksDir = dir
    } else if (arg === '--seed') {
      const n = Number(next())
      if (Number.isFinite(n)) opts.seed = Math.floor(n)
    } else if (arg === '--max-turns') {
      const n = Number(next())
      if (Number.isFinite(n) && n >= 1) opts.maxTurns = Math.floor(n)
    } else if (arg === '--json') {
      const file = next()
      if (file) opts.jsonOut = file
    } else if (arg === '--verbose' || arg === '-v') {
      opts.verbose = true
    }
  }

  const matchups = []
  if (Array.isArray(opts.tiers) && opts.tiers.length >= 2) {
    for (let i = 0; i < opts.tiers.length; i += 1) {
      for (let j = i + 1; j < opts.tiers.length; j += 1) {
        matchups.push({ tierA: opts.tiers[j], tierB: opts.tiers[i] })
      }
    }
  } else {
    const tierA = opts.tierA ?? 'medium'
    const tierB = opts.tierB ?? 'easy'
    opts.tierA = tierA
    opts.tierB = tierB
    matchups.push({ tierA, tierB })
  }

  return { ...opts, matchups }
}

function pickDistinctDecks(pool, count, rng) {
  const chosen = []
  let available = rng.shuffle(pool)
  for (let i = 0; i < count; i += 1) {
    if (available.length === 0) available = rng.shuffle(pool)
    chosen.push(available.pop())
  }
  return chosen
}

export function buildBalancedGamePlan({
  tierA = 'medium',
  tierB = 'easy',
  decks,
  games = 8,
  players = 2,
  seed = 1,
}) {
  if (!Array.isArray(decks) || decks.length === 0) {
    throw new Error('buildBalancedGamePlan requires at least one deck.')
  }
  const playerCount = Math.max(2, Math.min(4, Number(players) || 2))
  const rng = createRng(seed)
  const plan = []

  const basePolicies = Array.from({ length: playerCount }, (_, idx) => (idx % 2 === 0 ? tierA : tierB))
  const swappedPolicies = Array.from({ length: playerCount }, (_, idx) => (idx % 2 === 0 ? tierB : tierA))

  for (let pairStart = 0; pairStart < games; pairStart += 2) {
    const pairSeed = rng.int(1, 2_000_000_000)
    const pairDecks = pickDistinctDecks(decks, playerCount, rng)

    // Game 1 of pair: tierA occupies odd seats (1, 3) with pairDecks, Seat 1 starts
    plan.push({
      gameIndex: pairStart,
      seed: pairSeed,
      decks: pairDecks,
      policies: [...basePolicies],
      startingSeatId: 1,
    })

    // Game 2 of pair (mirror swap): tierB occupies odd seats (1, 3) with identical decks & seed, Seat 1 starts
    if (pairStart + 1 < games) {
      plan.push({
        gameIndex: pairStart + 1,
        seed: pairSeed,
        decks: pairDecks,
        policies: [...swappedPolicies],
        startingSeatId: 1,
      })
    }
  }

  return plan
}

export function summarizeBenchmarkResults(results = [], { tierA = null, tierB = null } = {}) {
  const totalGames = results.length
  const discoveredTiers = []
  const registerTier = (t) => {
    if (t && !discoveredTiers.includes(t)) discoveredTiers.push(t)
  }
  if (tierA) registerTier(tierA)
  if (tierB) registerTier(tierB)
  for (const r of results) {
    for (const p of r.policies ?? []) registerTier(String(p))
  }

  const samplesByTier = new Map(discoveredTiers.map((t) => [t, []]))
  const fallbackLatencyByTier = new Map(discoveredTiers.map((t) => [t, []]))
  const statsByTier = new Map(
    discoveredTiers.map((t) => [
      t,
      {
        tier: t,
        games: 0,
        wins: 0,
        losses: 0,
        draws: 0,
        errors: 0,
        winRate: 0,
        nonDrawWinRate: 0,
        latency: computeLatencyStats([]),
      },
    ]),
  )

  let completed = 0
  let draws = 0
  let errors = 0
  let totalTurns = 0
  let turnGames = 0
  let totalDurationMs = 0

  for (const r of results) {
    const isError = r.ok === false || r.outcome === 'error'
    const winnerSeatId = Number.isInteger(r.winnerSeatId) ? r.winnerSeatId : null
    const isCompletedWin = !isError && r.outcome === 'completed' && winnerSeatId !== null
    const isDraw = !isError && !isCompletedWin

    if (isError) errors += 1
    else if (isCompletedWin) completed += 1
    else draws += 1

    if (typeof r.turnNumber === 'number' && Number.isFinite(r.turnNumber)) {
      totalTurns += r.turnNumber
      turnGames += 1
    }
    if (typeof r.durationMs === 'number' && Number.isFinite(r.durationMs)) {
      totalDurationMs += r.durationMs
    }

    const gamePolicies = Array.isArray(r.policies) ? r.policies.map(String) : []
    const uniqueTiersInGame = [...new Set(gamePolicies)]
    const winningTier = isCompletedWin
      ? (r.winnerPolicy ? String(r.winnerPolicy) : gamePolicies[winnerSeatId - 1] ?? null)
      : null

    for (const t of uniqueTiersInGame) {
      const entry = statsByTier.get(t)
      if (!entry) continue
      entry.games += 1
      if (isError) entry.errors += 1
      else if (isDraw) entry.draws += 1
      else if (winningTier === t) entry.wins += 1
      else entry.losses += 1
    }

    gamePolicies.forEach((seatTier, idx) => {
      const seatKey = String(idx + 1)
      const rawSamples = r.decisionTimesMsBySeat?.[seatKey] ?? r.decisionTimesMsBySeat?.[idx + 1]
      if (Array.isArray(rawSamples) && rawSamples.length > 0) {
        const bucket = samplesByTier.get(seatTier)
        if (bucket) bucket.push(...rawSamples)
      } else {
        const pre = r.decisionLatencyBySeat?.[seatKey] ?? r.decisionLatencyBySeat?.[idx + 1]
        if (pre && typeof pre === 'object' && Number(pre.count) > 0) {
          fallbackLatencyByTier.get(seatTier)?.push(pre)
        }
      }
    })
  }

  for (const [tier, entry] of statsByTier.entries()) {
    entry.winRate = entry.games > 0 ? Number(((entry.wins / entry.games) * 100).toFixed(1)) : 0
    const decided = entry.wins + entry.losses
    entry.nonDrawWinRate = decided > 0 ? Number(((entry.wins / decided) * 100).toFixed(1)) : 0

    const rawSamples = samplesByTier.get(tier) ?? []
    if (rawSamples.length > 0) {
      entry.latency = computeLatencyStats(rawSamples)
    } else {
      const fallbacks = fallbackLatencyByTier.get(tier) ?? []
      if (fallbacks.length > 0) {
        const count = fallbacks.reduce((s, f) => s + (Number(f.count) || 0), 0)
        const totalMs = fallbacks.reduce((s, f) => s + (Number(f.totalMs) || 0), 0)
        const p50Ms = Number((fallbacks.reduce((s, f) => s + (Number(f.p50Ms) || 0), 0) / fallbacks.length).toFixed(3))
        const p95Ms = Number((fallbacks.reduce((s, f) => s + (Number(f.p95Ms) || 0), 0) / fallbacks.length).toFixed(3))
        const maxMs = Number(Math.max(...fallbacks.map((f) => Number(f.maxMs) || 0)).toFixed(3))
        entry.latency = {
          count,
          totalMs: Number(totalMs.toFixed(3)),
          avgMs: count > 0 ? Number((totalMs / count).toFixed(3)) : 0,
          p50Ms,
          p95Ms,
          maxMs,
        }
      }
    }
  }

  return {
    games: totalGames,
    completed,
    draws,
    errors,
    drawRate: totalGames > 0 ? Number(((draws / totalGames) * 100).toFixed(1)) : 0,
    avgTurns: turnGames > 0 ? Number((totalTurns / turnGames).toFixed(1)) : 0,
    avgDurationMs: totalGames > 0 ? Math.round(totalDurationMs / totalGames) : 0,
    tiers: discoveredTiers,
    byTier: Object.fromEntries(statsByTier.entries()),
  }
}

export function formatBenchmarkMarkdown(summary, { title = null } = {}) {
  const lines = []
  if (title) lines.push(`### ${title}`, '')
  lines.push(
    '| Tier | Games | Wins | Win % | Draw % | Avg Turns | Stalls/Errors | p50 (ms) | p95 (ms) | max (ms) |',
    '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
  )
  for (const tier of summary.tiers ?? []) {
    const row = summary.byTier?.[tier]
    if (!row) continue
    const drawPct = row.games > 0 ? ((row.draws / row.games) * 100).toFixed(1) : '0.0'
    lines.push(
      `| \`${row.tier}\` | ${row.games} | ${row.wins} | ${row.winRate.toFixed(1)}% | ${drawPct}% | ${summary.avgTurns.toFixed(1)} | ${row.errors} | ${row.latency.p50Ms.toFixed(2)} | ${row.latency.p95Ms.toFixed(2)} | ${row.latency.maxMs.toFixed(2)} |`,
    )
  }
  return lines.join('\n')
}

export async function runBenchmark(rawOptions = {}) {
  const opts = {
    tierA: 'medium',
    tierB: 'easy',
    games: 8,
    players: 2,
    decksDir: 'data/ai-decks',
    seed: 1,
    maxTurns: 35,
    jsonOut: null,
    verbose: false,
    ...rawOptions,
  }
  const matchups = Array.isArray(opts.matchups) && opts.matchups.length > 0
    ? opts.matchups
    : [{ tierA: opts.tierA, tierB: opts.tierB }]

  const cardDatabasePath = resolve('data/cards.sqlite')
  const catalog = existsSync(cardDatabasePath)
    ? await createReadOnlyCardCatalog(cardDatabasePath)
    : null

  const tempDir = join(tmpdir(), `the-mill-ai-bench-${process.pid}-${randomUUID().slice(0, 8)}`)
  mkdirSync(tempDir, { recursive: true })

  let server = null
  try {
    const resolvedDecksDir = opts.decksDir ? resolve(opts.decksDir) : null
    const loaded = resolvedDecksDir && existsSync(resolvedDecksDir) && catalog
      ? loadDeckPool({ decksDir: resolvedDecksDir, catalog, allowPartial: true }).decks.filter(isCommanderReadyDeck)
      : []
    const decks = loaded.length > 0
      ? loaded
      : getBuiltinFallbackDecks(catalog).filter(isCommanderReadyDeck)
    const deckSource = loaded.length > 0 ? resolvedDecksDir : 'builtin-fallback'

    server = await createTableServer({
      port: 0,
      host: '127.0.0.1',
      testMode: true,
      persistState: false,
      loadSavedTableState: false,
      loadSavedDecksFromDisk: false,
      savedDecksPath: join(tempDir, 'saved-decks.json'),
      tableStatePath: join(tempDir, 'table-state.json'),
      cardDatabasePath,
      ...(catalog ? { cardCatalog: catalog } : {}),
    })
    const port = await server.listen(0, '127.0.0.1')
    const serverUrl = `http://127.0.0.1:${port}`

    const matchupReports = []
    const allResults = []

    for (let mIdx = 0; mIdx < matchups.length; mIdx += 1) {
      const { tierA, tierB } = matchups[mIdx]
      const plan = buildBalancedGamePlan({
        tierA,
        tierB,
        decks,
        games: opts.games,
        players: opts.players,
        seed: opts.seed + mIdx * 10_007,
      })
      const matchupResults = []
      for (const item of plan) {
        const res = await runHeadlessGame({
          serverUrl,
          serverRef: server,
          decks: item.decks,
          seed: item.seed,
          policies: item.policies,
          startingSeatId: item.startingSeatId,
          maxTurns: opts.maxTurns,
          verbose: opts.verbose,
        })
        matchupResults.push(res)
        allResults.push(res)
      }
      const summary = summarizeBenchmarkResults(matchupResults, { tierA, tierB })
      const markdown = formatBenchmarkMarkdown(summary, {
        title: `${tierA} vs ${tierB} (${opts.players}P, ${opts.games} games, maxTurns=${opts.maxTurns})`,
      })
      matchupReports.push({ tierA, tierB, summary, markdown, results: matchupResults })
    }

    const overallSummary = summarizeBenchmarkResults(allResults)
    const report = {
      createdAt: new Date().toISOString(),
      config: {
        gamesPerMatchup: opts.games,
        players: opts.players,
        seed: opts.seed,
        maxTurns: opts.maxTurns,
        deckSource,
        deckCount: decks.length,
        availablePolicies: [...AI_POLICY_IDS],
      },
      matchups: matchupReports.map(({ tierA, tierB, summary, markdown }) => ({
        tierA,
        tierB,
        summary,
        markdown,
      })),
      overall: overallSummary,
    }

    if (opts.jsonOut) {
      const outPath = resolve(opts.jsonOut)
      mkdirSync(dirname(outPath), { recursive: true })
      writeFileSync(outPath, JSON.stringify(report, null, 2), 'utf8')
    }

    return report
  } finally {
    if (server) await server.close()
    if (catalog) catalog.close()
    try {
      rmSync(tempDir, { recursive: true, force: true })
    } catch {
      // Ignore Windows temp cleanup race
    }
  }
}

function printHelp() {
  console.log(`Usage: node scripts/ai-benchmark.mjs [options]

Options:
  --tier-a <policy>      First policy tier (v0|v1|easy|medium|hard, default: medium)
  --tier-b <policy>      Second policy tier (v0|v1|easy|medium|hard, default: easy)
  --tiers <a,b,c>        Round-robin benchmark across comma-separated tiers
  --games <N>            Games per matchup, alternating seats/decks (default: 8)
  --players <2|4>        Players per table (default: 2)
  --decks <dir>          Deck directory (default: data/ai-decks, falls back to builtin decks)
  --seed <N>             Base RNG seed (default: 1)
  --max-turns <N>        Turn limit before draw (default: 35)
  --json <outFile>       Write JSON benchmark report to file
  --verbose, -v          Log individual actions
  --help, -h             Show this help message`)
}

async function main() {
  const opts = parseBenchmarkArgs(process.argv.slice(2))
  if (opts.help) {
    printHelp()
    return
  }
  const report = await runBenchmark(opts)
  for (const m of report.matchups) {
    console.log(m.markdown)
    console.log('')
  }
  if (opts.jsonOut) {
    console.log(`Saved JSON benchmark report to ${resolve(opts.jsonOut)}`)
  }
}

const isMainModule = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMainModule) {
  main().catch((err) => {
    console.error(err)
    process.exitCode = 1
  })
}
