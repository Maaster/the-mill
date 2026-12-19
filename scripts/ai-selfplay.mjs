// CLI for running fast headless AI-vs-AI self-play batches against server.mjs.
// Usage:
//   node scripts/ai-selfplay.mjs --games 20 --decks data/ai-decks --seed 1 --max-turns 35

import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createReadOnlyCardCatalog } from '../server/card-catalog.mjs'
import { loadDeckPool } from '../server/ai/deck-loader.mjs'
import { runHeadlessBatch } from '../server/ai/headless-runner.mjs'

export function parseArgs(argv) {
  const args = {
    decksDir: 'data/ai-decks',
    savedDecksPath: null,
    games: 10,
    players: 2,
    policy: 'v1',
    seed: 1,
    maxTurns: 35,
    maxActionsPerTurn: 120,
    maxTotalActions: 1500,
    outDir: 'test-results/ai-selfplay',
    verbose: false,
    strictDecks: false,
  }

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    const next = () => argv[++i]
    if (arg === '--decks' || arg === '-d') args.decksDir = next()
    else if (arg === '--saved-decks') {
      const candidate = argv[i + 1]
      if (candidate !== undefined && !candidate.startsWith('-')) {
        args.savedDecksPath = next()
      } else {
        args.savedDecksPath = 'data/saved-decks.json'
      }
    }
    else if (arg === '--games' || arg === '-g') args.games = Math.max(1, Number(next()) || 1)
    else if (arg === '--players' || arg === '-p') args.players = Math.max(2, Math.min(4, Number(next()) || 2))
    else if (arg === '--policy') args.policy = next() === 'v0' ? 'v0' : 'v1'
    else if (arg === '--seed' || arg === '-s') args.seed = Number(next()) || 1
    else if (arg === '--max-turns') args.maxTurns = Math.max(1, Number(next()) || 35)
    else if (arg === '--max-actions') args.maxTotalActions = Math.max(50, Number(next()) || 1500)
    else if (arg === '--out' || arg === '-o') args.outDir = next()
    else if (arg === '--verbose' || arg === '-v') args.verbose = true
    else if (arg === '--strict-decks') args.strictDecks = true
    else if (arg === '--help' || arg === '-h') {
      console.log(`Usage: node scripts/ai-selfplay.mjs [options]
  --decks <dir>        Folder of .txt/.dec/.json decks (default: data/ai-decks)
  --saved-decks [file] Also include saved-decks.json (optional)
  --games <N>          Number of games to play (default: 10)
  --players <2|3|4>    Number of AI players per game (default: 2)
  --seed <N>           Batch RNG seed (default: 1)
  --max-turns <N>      Max turns per game before draw (default: 35)
  --max-actions <N>    Max total actions per game (default: 1500)
  --out <dir>          Bug-bundle artifact output dir (default: test-results/ai-selfplay)
  --strict-decks       Skip decks with missing catalog cards
  --verbose            Log every action taken`)
      process.exit(0)
    }
  }
  return args
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  const dbPath = resolve('data/cards.sqlite')
  const catalog = await createReadOnlyCardCatalog(dbPath)

  try {
    const { decks, warnings } = loadDeckPool({
      decksDir: args.decksDir ? resolve(args.decksDir) : null,
      savedDecksPath: args.savedDecksPath ? resolve(args.savedDecksPath) : null,
      catalog,
      allowPartial: !args.strictDecks,
    })

    console.log(`Loaded ${decks.length} deck(s) from ${args.decksDir}:`)
    for (const d of decks) {
      const cmdLabel = d.commanderCards.length > 0
        ? ` [Commander: ${d.commanderCards.map((c) => c.name).join(' + ')}]`
        : ''
      console.log(`  - ${d.deckName}: ${d.mainDeck.length} main, ${d.sideboard.length} sb${cmdLabel}`)
    }
    if (warnings.length > 0) {
      console.log('Deck warnings:')
      for (const w of warnings) console.log(`  ! ${w}`)
    }
    if (decks.length === 0) {
      console.error('No playable decks loaded. Add .txt decklists to data/ai-decks/ or pass --decks <dir>.')
      process.exit(1)
    }

    console.log(`\nStarting ${args.games} headless ${args.players}-player AI game(s) (seed=${args.seed}, maxTurns=${args.maxTurns})...`)
    const summary = await runHeadlessBatch({
      decks,
      games: args.games,
      players: args.players,
      policy: args.policy,
      seed: args.seed,
      maxTurns: args.maxTurns,
      maxActionsPerTurn: args.maxActionsPerTurn,
      maxTotalActions: args.maxTotalActions,
      artifactsDir: resolve(args.outDir),
      verbose: args.verbose,
      onGameComplete: (res, idx, total) => {
        const tag = res.ok ? res.outcome.toUpperCase() : `ERROR(${res.errorKind})`
        const winner = res.winnerSeatId ? ` winner=S${res.winnerSeatId}` : ''
        const err = res.ok ? '' : ` — ${res.error}`
        const matchup = (res.deckNames ?? [res.deck1Name, res.deck2Name]).join(' vs ')
        console.log(
          `[${idx + 1}/${total}] (${res.players ?? args.players}P) ${matchup} (seed=${res.seed}) -> ${tag}${winner} | T${res.turnNumber} | ${res.totalActions} actions | ${res.durationMs}ms${err}`,
        )
      },
    })

    console.log('\n=== AI Self-Play Summary ===')
    console.log(`Games: ${summary.games} | Completed: ${summary.completed} | Turn-limit draws: ${summary.turnLimitDraws} | Action-limit draws: ${summary.actionLimitDraws} | Errors: ${summary.errors}`)
    if (summary.uniqueErrors.length > 0) {
      console.log('\nDeduplicated Errors:')
      for (const err of summary.uniqueErrors) {
        console.log(`  [${err.count}x] ${err.signature}`)
        console.log(`       Sample seed: ${err.sampleSeed}${err.sampleArtifact ? ` | Bundle: ${err.sampleArtifact}` : ''}`)
      }
      process.exitCode = 1
    }
  } finally {
    catalog.close()
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error(error)
    process.exit(1)
  })
}
