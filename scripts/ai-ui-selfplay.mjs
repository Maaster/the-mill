#!/usr/bin/env node
// CLI wrapper for running Playwright 2-AI browser UI self-play (#358).
// Usage:
//   node scripts/ai-ui-selfplay.mjs --games 2 --decks data/ai-decks --max-turns 8 --headed

import { spawnSync } from 'node:child_process'
import { resolve } from 'node:path'

const TSC_BIN = resolve(process.cwd(), 'node_modules', 'typescript', 'bin', 'tsc')
const VITE_BIN = resolve(process.cwd(), 'node_modules', 'vite', 'bin', 'vite.js')
const PLAYWRIGHT_BIN = resolve(process.cwd(), 'node_modules', '@playwright', 'test', 'cli.js')

function parseArgs(argv) {
  const args = {
    decksDir: 'data/ai-decks',
    games: 1,
    players: 2,
    seed: 7,
    maxTurns: 8,
    maxActions: 240,
    outDir: 'test-results/ai-ui-selfplay',
    headed: false,
    skipBuild: false,
  }

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    const next = () => argv[++i]
    if (arg === '--decks' || arg === '-d') args.decksDir = next()
    else if (arg === '--games' || arg === '-g') args.games = Math.max(1, Number(next()) || 1)
    else if (arg === '--players' || arg === '-p') args.players = Math.max(2, Math.min(4, Number(next()) || 2))
    else if (arg === '--seed' || arg === '-s') args.seed = Number(next()) || 7
    else if (arg === '--max-turns') args.maxTurns = Math.max(1, Number(next()) || 8)
    else if (arg === '--max-actions') args.maxActions = Math.max(40, Number(next()) || 240)
    else if (arg === '--out' || arg === '-o') args.outDir = next()
    else if (arg === '--headed') args.headed = true
    else if (arg === '--skip-build') args.skipBuild = true
    else if (arg === '--help' || arg === '-h') {
      console.log(`Usage: node scripts/ai-ui-selfplay.mjs [options]
  --decks <dir>       Folder of .txt/.dec/.json decks (default: data/ai-decks)
  --games <N>         Number of UI games to play (default: 1)
  --players <2|3|4>   Number of AI players / browser contexts (default: 2)
  --seed <N>          RNG seed (default: 7)
  --max-turns <N>     Max turns per game (default: 8)
  --max-actions <N>   Max UI actions per game (default: 240)
  --out <dir>         Failure artifact output dir (default: test-results/ai-ui-selfplay)
  --headed            Watch the Chromium browser windows live
  --skip-build        Skip running \`npm run build\` before launching Playwright`)
      process.exit(0)
    }
  }
  return args
}

const args = parseArgs(process.argv.slice(2))

if (!args.skipBuild) {
  console.log('Building frontend bundle for Playwright server...')
  const typecheck = spawnSync(process.execPath, [TSC_BIN], { stdio: 'inherit' })
  if (typecheck.status !== 0) process.exit(typecheck.status ?? 1)
  const build = spawnSync(process.execPath, [VITE_BIN, 'build'], { stdio: 'inherit' })
  if (build.status !== 0) process.exit(build.status ?? 1)
}

const pwArgs = [PLAYWRIGHT_BIN, 'test', 'e2e/ai-ui-selfplay.spec.ts']
if (args.headed) pwArgs.push('--headed')

const result = spawnSync(process.execPath, pwArgs, {
  stdio: 'inherit',
  env: {
    ...process.env,
    AI_GAMES: String(args.games),
    AI_PLAYERS: String(args.players),
    AI_DECKS: args.decksDir,
    AI_SEED: String(args.seed),
    AI_MAX_TURNS: String(args.maxTurns),
    AI_MAX_ACTIONS: String(args.maxActions),
    AI_OUT: args.outDir,
  },
})

process.exit(result.status ?? 1)
