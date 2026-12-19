import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const skipBuild = process.env.SKIP_BUILD === '1' || process.env.SKIP_BUILD === 'true'
const tscBin = resolve(rootDir, 'node_modules', 'typescript', 'bin', 'tsc')
const viteBin = resolve(rootDir, 'node_modules', 'vite', 'bin', 'vite.js')
const playwrightBin = resolve(rootDir, 'node_modules', '@playwright', 'test', 'cli.js')

function runNodeBin(binPath, args) {
  const result = spawnSync(process.execPath, [binPath, ...args], {
    cwd: rootDir,
    stdio: 'inherit',
  })
  if (result.error) {
    throw result.error
  }
  return result.status ?? 1
}

if (!skipBuild) {
  const tscStatus = runNodeBin(tscBin, [])
  if (tscStatus !== 0) {
    process.exit(tscStatus)
  }
  const viteStatus = runNodeBin(viteBin, ['build'])
  if (viteStatus !== 0) {
    process.exit(viteStatus)
  }
}

process.exit(runNodeBin(playwrightBin, ['test', ...process.argv.slice(2)]))
