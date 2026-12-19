import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { authoredCardsIndexIsStale } from '../scripts/authored-cards-index.mjs'

const SHARD_DIR = resolve('server/card-scripts/authored/cards')
const ALLOWED_SHARD_PATTERN = /^(?:[a-z]-\d{2}\.mjs|other\.mjs|index\.mjs)$/

const LEGACY_UNUSED_BIND_ALLOWLIST = new Set([
  'Desolation:desolationNone',
  'Netherese Puzzle-Ward:puzzleRoll',
  'Obstinate Familiar:skippedDraw',
  'Rushed Rebirth:rebirthValue',
  'Vivien on the Hunt:targetMv',
  "Vivien, Monsters' Advocate:castMv",
])

describe('authored card files', () => {
  it('are all imported by the generated index (run node scripts/authored-cards-index.mjs)', () => {
    expect(authoredCardsIndexIsStale()).toBe(false)
  })

  it('enforce alphabetical shard filenames, matching name prefixes, zero planeEffectResolved, and zero unused bind variables (#395, #409)', () => {
    const files = readdirSync(SHARD_DIR).filter((f) => f.endsWith('.mjs')).sort()
    const badNames = files.filter((f) => !ALLOWED_SHARD_PATTERN.test(f))
    expect(badNames).toEqual([])

    const prefixErrors: string[] = []
    const unusedBindErrors: string[] = []

    for (const file of files) {
      if (file === 'index.mjs') continue
      const fullPath = join(SHARD_DIR, file)
      const raw = readFileSync(fullPath, 'utf8')
      expect(raw, `${file} must not contain planeEffectResolved`).not.toContain('planeEffectResolved')

      const expectedPrefix = file === 'other.mjs' ? 'other' : file[0]
      // Fast per-card block scan (avoids 111 sequential ESM imports that time out on Windows).
      const blocks = raw.split(/\n  \{\r?\n/)
      for (let i = 1; i < blocks.length; i += 1) {
        const block = blocks[i]
        const nameMatch = /    name: ("(?:[^"\\]|\\.)*")/.exec(block)
        if (!nameMatch) continue
        const cardName: string = JSON.parse(nameMatch[1])
        const ch = cardName.trim()[0]?.toLowerCase() ?? ''
        const bucket = /^[a-z]$/.test(ch) ? ch : 'other'
        if (bucket !== expectedPrefix) {
          prefixErrors.push(`${cardName} in ${file} belongs in bucket ${bucket}`)
        }
        // Check for unused player-choice / die-roll / bindNumber bindings
        // (forEach / repeat / offerCast require a schema `bind` even when the loop counter or cast receipt isn't read).
        const choiceBindPattern = /"(?:do|op)":"(?:chooseOption|chooseName|choosePlayer|rollDie|bindNumber)"[^}]{0,220}?"bind":"([^"]+)"/g
        for (const m of block.matchAll(choiceBindPattern)) {
          const bindName = m[1]
          const token = `"${bindName}"`
          const firstIdx = block.indexOf(token)
          const secondIdx = firstIdx >= 0 ? block.indexOf(token, firstIdx + token.length) : -1
          if (secondIdx < 0 && !LEGACY_UNUSED_BIND_ALLOWLIST.has(`${cardName}:${bindName}`)) {
            unusedBindErrors.push(`${file} -> ${cardName}: unused bind "${bindName}"`)
          }
        }
      }
    }

    expect(prefixErrors).toEqual([])
    expect(unusedBindErrors).toEqual([])
  })
})
