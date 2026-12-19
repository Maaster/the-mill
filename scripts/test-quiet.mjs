// `npm run test:quiet -- <files>`: vitest with only dots and the failures
// (QUIET_TESTS, vitest.config.ts), for runs read by agents.
import { spawnSync } from 'node:child_process'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const run = spawnSync(process.execPath, [resolve(root, 'node_modules/vitest/vitest.mjs'), 'run', ...process.argv.slice(2)],
  { cwd: root, stdio: 'inherit', env: { ...process.env, QUIET_TESTS: '1' } })
process.exit(run.status ?? 1)
