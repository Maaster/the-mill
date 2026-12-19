import { readdirSync, readFileSync } from 'node:fs'
import { availableParallelism } from 'node:os'
import { join } from 'node:path'
import { defineConfig } from 'vitest/config'
import { ensureCardCatalogSync } from './server/sqlite-compat.mjs'

ensureCardCatalogSync(join(process.cwd(), 'data', 'cards.sqlite'))

// Most test files share their worker's loaded modules (isolate: false): a
// file's own tests are cheap, but loading the rules modules again for every
// file cost more than three quarters of the suite's time (2026-11-30: 620 s
// isolated, about 140 s shared; docs/testing-strategy.md). A file that
// replaces modules or globals, or runs in jsdom, still gets a fresh module
// graph of its own: it is found by what it calls, so new files need no list.
// Module state that outlives a call is reset per file in
// tests/support/shared-worker-setup.ts.
const NEEDS_ISOLATION = /\bvi\.(mock|doMock|unmock|doUnmock|stubGlobal|stubEnv|resetModules|useFakeTimers)\b|@vitest-environment|\bnew\s+JSDOM\b|\bglobalThis\.\w+\s*=/

function testFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = `${dir}/${entry.name}`
    if (entry.isDirectory()) return testFiles(path)
    return entry.name.endsWith('.test.ts') ? [path] : []
  })
}

const isolatedFiles = testFiles('tests')
  .filter((file) => NEEDS_ISOLATION.test(readFileSync(join(process.cwd(), file), 'utf8')))

export default defineConfig({
  test: {
    environment: 'node',
    testTimeout: process.env.CI ? 30_000 : 10_000,
    hookTimeout: process.env.CI ? 30_000 : 10_000,
    maxWorkers: Number(process.env.VITEST_WORKERS) || Math.min(8, Math.max(2, Math.floor(availableParallelism() * 0.75))),
    // QUIET_TESTS=1: dots and the failures only (less output for agents).
    reporters: process.env.QUIET_TESTS ? ['dot'] : ['default', './scripts/vitest-progress-reporter.mjs'],
    restoreMocks: true,
    setupFiles: ['./tests/support/card-definitions-setup.ts', './tests/support/shared-worker-setup.ts'],
    unstubEnvs: true,
    unstubGlobals: true,
    projects: [
      {
        extends: true,
        test: { name: 'shared', include: ['tests/**/*.test.ts'], exclude: isolatedFiles, isolate: false },
      },
      {
        extends: true,
        test: { name: 'isolated', include: isolatedFiles.length ? isolatedFiles : ['<none>'] },
      },
    ],
  },
})
