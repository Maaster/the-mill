import { mkdirSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

/**
 * Atomically writes `data` to `filePath` via a sibling temporary file and
 * `renameSync`, ensuring parent directories exist.
 */
export function writeFileAtomicSync(filePath, data, encoding = 'utf8') {
  mkdirSync(dirname(filePath), { recursive: true })
  const temporaryPath = `${filePath}.${process.pid}.tmp`
  writeFileSync(temporaryPath, data, encoding)
  renameSync(temporaryPath, filePath)
}
