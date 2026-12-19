// Playwright E2E spec for automated 2-AI browser self-play (#358).
// Default `npm run test:e2e` runs 1 short deterministic game with baseline decks;
// pass env vars via `node scripts/ai-ui-selfplay.mjs --games N --decks data/ai-decks --headed`
// to fuzz your full deck pool in Chromium.

import { resolve } from 'node:path'
import { expect, test } from '@playwright/test'
import { createReadOnlyCardCatalog } from '../server/card-catalog.mjs'
import { loadDeckPool, parseFlexibleDecklist, resolveDeckFromCatalog } from '../server/ai/deck-loader.mjs'
import { createRng } from '../server/ai/rng.mjs'
import { runUiSelfPlayGame, type AiDeckSpec } from './helpers/ai-ui-driver.ts'

const BASELINE_GREEN = `
Commander
1 Omnath, Locus of Mana

Deck
40 Forest
15 Llanowar Elves
24 Grizzly Bears
20 Leatherback Baloth
`

const BASELINE_RED = `
Commander
1 Krenko, Mob Boss

Deck
40 Mountain
24 Goblin Piker
15 Lightning Bolt
20 Shivan Dragon
`

test.describe('AI Phase 3: Automated 2-AI Browser UI Self-Play', () => {
  test('plays AI-vs-AI games through real UI controls without errors or UI deadlocks', async ({ browser, request }) => {
    const games = Math.max(1, Number(process.env.AI_GAMES ?? 1) || 1)
    const players = Math.max(2, Math.min(4, Number(process.env.AI_PLAYERS ?? 2) || 2))
    const seed = Number(process.env.AI_SEED ?? 7) || 7
    const maxTurns = Math.max(1, Number(process.env.AI_MAX_TURNS ?? 4) || 4)
    const maxActions = Math.max(40, Number(process.env.AI_MAX_ACTIONS ?? 140) || 140)
    const decksDir = process.env.AI_DECKS ?? ''
    const outDir = resolve(process.env.AI_OUT ?? 'test-results/ai-ui-selfplay')

    test.setTimeout(Math.max(180_000, games * 180_000))

    const catalog = await createReadOnlyCardCatalog(resolve('data/cards.sqlite'))
    let pool: AiDeckSpec[] = []
    try {
      if (decksDir) {
        const loaded = loadDeckPool({ decksDir: resolve(decksDir), catalog, allowPartial: true })
        pool = loaded.decks as AiDeckSpec[]
      }
      if (pool.length === 0) {
        pool = [
          resolveDeckFromCatalog(parseFlexibleDecklist(BASELINE_GREEN), catalog, { deckName: 'Mono-Green Baseline' }) as AiDeckSpec,
          resolveDeckFromCatalog(parseFlexibleDecklist(BASELINE_RED), catalog, { deckName: 'Mono-Red Baseline' }) as AiDeckSpec,
        ]
      }
    } finally {
      catalog.close()
    }

    const rng = createRng(seed)
    const failures: Array<{ game: number; result: Awaited<ReturnType<typeof runUiSelfPlayGame>> }> = []

    for (let i = 0; i < games; i += 1) {
      const gameSeed = rng.int(1, 2_000_000_000)
      const seatDecks: AiDeckSpec[] = []
      let available = rng.shuffle(pool)
      for (let p = 0; p < players; p += 1) {
        if (available.length === 0) available = rng.shuffle(pool)
        seatDecks.push(available.pop()!)
      }

      const result = await runUiSelfPlayGame({
        browser,
        request,
        decks: seatDecks,
        seed: gameSeed,
        maxTurns,
        maxTotalActions: maxActions,
        artifactsRoot: outDir,
      })

      console.log(
        `[UI ${i + 1}/${games}] (${result.players}P) ${result.deckNames.join(' vs ')} (seed=${result.seed}) -> ${result.ok ? result.outcome.toUpperCase() : `ERROR(${result.errorKind})`} | T${result.turnNumber} | ${result.totalActions} actions | ${result.durationMs}ms${result.error ? ` — ${result.error}` : ''}`,
      )

      if (!result.ok) {
        failures.push({ game: i + 1, result })
      }
    }

    expect(failures, failures.map((f) => `Game ${f.game}: ${f.result.error} (artifacts: ${f.result.artifactDir})`).join('\n')).toEqual([])
  })
})
