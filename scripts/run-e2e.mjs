import { spawnSync } from 'node:child_process'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const ROOT_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..')
export const TSC_BIN = resolve(ROOT_DIR, 'node_modules', 'typescript', 'bin', 'tsc')
export const VITE_BIN = resolve(ROOT_DIR, 'node_modules', 'vite', 'bin', 'vite.js')
export const PLAYWRIGHT_BIN = resolve(ROOT_DIR, 'node_modules', '@playwright', 'test', 'cli.js')

export function runNodeBin(binPath, args, env = process.env, execPath = process.execPath) {
  const result = spawnSync(execPath, [binPath, ...args], {
    cwd: ROOT_DIR,
    stdio: 'inherit',
    env,
  })
  if (result.error) {
    throw result.error
  }
  return result.status ?? 1
}

export function ensureFrontendBuilt({ skipBuild = false, logMessage = null, execPath = process.execPath } = {}) {
  if (skipBuild) return 0
  if (logMessage) console.log(logMessage)
  const tscStatus = runNodeBin(TSC_BIN, [], process.env, execPath)
  if (tscStatus !== 0) return tscStatus
  return runNodeBin(VITE_BIN, ['build'], process.env, execPath)
}

export function runPlaywrightTests(playwrightArgs = [], env = process.env, execPath = process.execPath) {
  return runNodeBin(PLAYWRIGHT_BIN, ['test', ...playwrightArgs], env, execPath)
}

const isMainModule = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMainModule) {
  const skipBuild = process.env.SKIP_BUILD === '1' || process.env.SKIP_BUILD === 'true'
  const buildStatus = ensureFrontendBuilt({ skipBuild })
  if (buildStatus !== 0) {
    process.exit(buildStatus)
  }
  process.exit(runPlaywrightTests(process.argv.slice(2)))
}
