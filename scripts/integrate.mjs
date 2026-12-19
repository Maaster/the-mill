// Regenerate everything a batch derives, in order, so a batch (or a merge of
// several) ends with consistent generated files:
//   1. the index of authored card modules (server/card-scripts/authored/cards/index.mjs);
//   2. the stored card definitions (server/card-scripts/generated/data/);
//   3. the batch-record regions of the shared docs (scripts/docs-batches.mjs).
//
// After merging branches, resolve conflicts in these generated files by taking
// either side, then run `npm run integrate` again.
//
// Usage: npm run integrate
import { spawnSync } from 'node:child_process'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const projectRoot = resolve(fileURLToPath(new URL('..', import.meta.url)))

const runStep = (label, args) => {
  console.log(`== ${label}`)
  const result = spawnSync(process.execPath, args, { cwd: projectRoot, stdio: ['ignore', 'ignore', 'inherit'] })
  if (result.status !== 0) {
    console.error(`${label} failed (exit ${result.status}).`)
    process.exit(result.status ?? 1)
  }
}

runStep('Authored card index', ['scripts/authored-cards-index.mjs'])
runStep('Stored card definitions', ['scripts/generate-card-definitions.mjs'])
runStep('Batch records', ['scripts/docs-batches.mjs'])
spawnSync('git', ['status', '--short'], { cwd: projectRoot, stdio: 'inherit' })
