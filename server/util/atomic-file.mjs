import { mkdirSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

let atomicWriteCounter = 0

/**
 * Atomically writes `data` to `filePath` via a unique sibling temporary file and
 * `renameSync`, ensuring parent directories exist and cleaning up `.tmp` on failure.
 */
export function writeFileAtomicSync(filePath, data, encoding = 'utf8') {
  mkdirSync(dirname(filePath), { recursive: true })
  atomicWriteCounter = (atomicWriteCounter + 1) % 1_000_000_000
  const temporaryPath = `${filePath}.${process.pid}.${atomicWriteCounter}.tmp`
  try {
    if (Buffer.isBuffer(data) || ArrayBuffer.isView(data)) {
      writeFileSync(temporaryPath, data)
    } else {
      writeFileSync(temporaryPath, data, encoding)
    }
    renameSync(temporaryPath, filePath)
  } catch (error) {
    try {
      unlinkSync(temporaryPath)
    } catch {
      // Best-effort cleanup if writeFileSync failed before creating temporaryPath.
    }
    throw error
  }
}
