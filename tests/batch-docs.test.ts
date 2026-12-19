import { describe, expect, it } from 'vitest'
import { readBatches, staleBatchDocs } from '../scripts/docs-batches.mjs'

// Batch records (docs/batches/) and the doc regions generated from them
// (scripts/docs-batches.mjs).
describe('batch records', () => {
  it('parse, with a log entry each', () => {
    const batches = readBatches()
    expect(batches.length).toBeGreaterThan(0)
    for (const batch of batches) expect(batch.log.body.length, batch.file).toBeGreaterThan(0)
  }, 30000)

  it('match the generated regions of the shared docs (run npm run docs:batches)', () => {
    expect(staleBatchDocs()).toEqual([])
  }, 30000)
})
