#!/usr/bin/env node
// Repeatable pruning and hygiene tool for `tests/fixtures/card-definitions/*.json`.
//
// Modes:
//   --check (default)      Verify fixtures have no empty/misplaced/unsorted/catalog-duplicate
//                          entries (and, with --trace or --from-trace <dir>, no unreferenced
//                          or on-the-fly oracle-compilable entries). Exits 1 if prunable.
//   --write                Prune flagged entries and rewrite sorted shard JSON files.
//   --trace                Run the full Vitest suite with `MTG_TRACE_TEST_DEFINITIONS` to
//                          collect exact live fixture hits and on-the-fly compiler parity.
//   --from-trace <dir>     Read an existing trace directory of `worker-*.jsonl` files.
//
// Usage:
//   node scripts/prune-test-definitions.mjs --check
//   node scripts/prune-test-definitions.mjs --write
//   node scripts/prune-test-definitions.mjs --trace --write
//   node scripts/prune-test-definitions.mjs --from-trace <dir> --write

import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { shardOf } from '../server/card-scripts/generated/index.mjs'

const FIXTURES_DIR = join(process.cwd(), 'tests', 'fixtures', 'card-definitions')
const VITEST_BIN = resolve(process.cwd(), 'node_modules', 'vitest', 'vitest.mjs')
const SHARD_KEYS = [...'abcdefghijklmnopqrstuvwxyz', 'other']

const args = process.argv.slice(2)
const hasFlag = (flag) => args.includes(flag)
const getArgValue = (flag) => {
  const idx = args.indexOf(flag)
  return idx >= 0 && idx + 1 < args.length ? args[idx + 1] : null
}

const writeMode = hasFlag('--write')
const checkMode = hasFlag('--check') || !writeMode
const runTrace = hasFlag('--trace')
const fromTraceDir = getArgValue('--from-trace')

const isEmptyValue = (value) => value === null || value === undefined
  || (Array.isArray(value) && value.every(isEmptyValue))

function isEmptySurfaces(surfaces) {
  if (!surfaces || typeof surfaces !== 'object') return true
  return Object.values(surfaces).every(isEmptyValue)
}

function loadFixtures(dir) {
  const shards = new Map()
  let totalEntries = 0
  let totalBytes = 0
  for (const file of readdirSync(dir).filter((f) => f.endsWith('.json')).sort()) {
    const key = file.slice(0, -'.json'.length)
    const fullPath = join(dir, file)
    totalBytes += statSync(fullPath).size
    const data = JSON.parse(readFileSync(fullPath, 'utf8'))
    shards.set(key, data)
    totalEntries += Object.keys(data).length
  }
  return { shards, totalEntries, totalBytes }
}

function readTraceDir(dir) {
  const hitKeys = new Set()
  const oracleCompilableKeys = new Set()
  for (const file of readdirSync(dir).filter((f) => f.endsWith('.jsonl'))) {
    const lines = readFileSync(join(dir, file), 'utf8').split(/\r?\n/).filter(Boolean)
    for (const line of lines) {
      const rec = JSON.parse(line)
      if (!rec?.defKey) continue
      hitKeys.add(rec.defKey)
      if (rec.compilableIdentically === true) {
        oracleCompilableKeys.add(rec.defKey)
      }
    }
  }
  return { hitKeys, oracleCompilableKeys }
}

function collectLiveTrace() {
  const dir = mkdtempSync(join(tmpdir(), 'mtg-fixture-trace-'))
  try {
    execFileSync(process.execPath, [VITEST_BIN, 'run'], {
      stdio: 'inherit',
      env: { ...process.env, MTG_TRACE_TEST_DEFINITIONS: dir, QUIET_TESTS: '1' },
    })
    return readTraceDir(dir)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

function main() {
  const { shards, totalEntries, totalBytes } = loadFixtures(FIXTURES_DIR)

  let trace = null
  if (runTrace) {
    trace = collectLiveTrace()
  } else if (fromTraceDir) {
    if (!existsSync(fromTraceDir)) {
      console.error(`Trace directory not found: ${fromTraceDir}`)
      process.exit(2)
    }
    trace = readTraceDir(fromTraceDir)
  }

  const reasons = {
    empty: 0,
    misplaced: 0,
    unsortedShards: 0,
    unreferenced: 0,
    oracleCompilable: 0,
  }

  const nextShards = new Map()
  for (const key of SHARD_KEYS) nextShards.set(key, {})

  for (const [shardKey, entries] of shards) {
    const keys = Object.keys(entries)
    const sortedKeys = [...keys].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
    if (keys.some((k, i) => k !== sortedKeys[i])) reasons.unsortedShards += 1

    for (const defKey of sortedKeys) {
      const surfaces = entries[defKey]
      const name = defKey.split('\0')[0]
      const expectedShard = shardOf(name)

      if (isEmptySurfaces(surfaces)) {
        reasons.empty += 1
        continue
      }
      if (expectedShard !== shardKey) {
        reasons.misplaced += 1
      }
      if (trace) {
        if (!trace.hitKeys.has(defKey)) {
          reasons.unreferenced += 1
          continue
        }
        if (trace.oracleCompilableKeys.has(defKey)) {
          reasons.oracleCompilable += 1
          continue
        }
      }
      nextShards.get(expectedShard)[defKey] = surfaces
    }
  }

  let afterEntries = 0
  let afterBytes = 0
  for (const [shardKey, entries] of nextShards) {
    const sorted = Object.fromEntries(
      Object.entries(entries).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
    )
    const count = Object.keys(sorted).length
    afterEntries += count
    const serialized = `${JSON.stringify(sorted, null, 0)}\n`
    if (count > 0) afterBytes += Buffer.byteLength(serialized, 'utf8')
    if (writeMode) {
      const outPath = join(FIXTURES_DIR, `${shardKey}.json`)
      if (count > 0) {
        writeFileSync(outPath, serialized, 'utf8')
      } else if (existsSync(outPath)) {
        rmSync(outPath)
      }
    }
  }

  const prunedTotal = totalEntries - afterEntries
  const hasIssues = prunedTotal > 0 || reasons.misplaced > 0 || reasons.unsortedShards > 0

  console.log(JSON.stringify({
    mode: writeMode ? 'write' : 'check',
    traceUsed: Boolean(trace),
    before: { entries: totalEntries, bytes: totalBytes, mb: Number((totalBytes / 1024 / 1024).toFixed(2)) },
    after: { entries: afterEntries, bytes: afterBytes, mb: Number((afterBytes / 1024 / 1024).toFixed(2)) },
    pruned: prunedTotal,
    reasons,
  }, null, 2))

  if (checkMode && !writeMode && hasIssues) {
    console.error(`Found ${prunedTotal} prunable entries (and ${reasons.misplaced} misplaced, ${reasons.unsortedShards} unsorted shards). Run with --write to update.`)
    process.exit(1)
  }
}

main()
