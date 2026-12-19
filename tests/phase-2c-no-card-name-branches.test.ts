import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const SERVER_DIR = path.resolve(process.cwd(), 'server')

// Directories excluded from this guard:
// - `card-scripts`: card definitions themselves (legitimately keyed by card name)
// - `engine/domains` & `engine/ops/domains`: owned by Wave 2C-1 (separate guard)
const EXCLUDED_DIR_PREFIXES = [
  'card-scripts',
  'engine/domains',
  'engine/ops/domains',
]

// Legitimate generic token, system-object, basic-land, error, and internal field names.
const ALLOWED_GENERIC_NAMES = new Set([
  'Spirit',
  'Clue',
  'Undercity',
  'Face-down card',
  'Food',
  'Treasure',
  'Blood',
  'Map',
  'Powerstone',
  'Junk',
  'Role',
  'Incubator',
  'Shard',
  'Copy',
  'Wastes',
  'AbortError',
  'chosenCreatureType',
  'chosenCreatureType:normalized',
  'tapCost',
])

// Legitimate CR 201.3 Oracle-text card-name references (cards whose Oracle text
// literally names another card, rather than engine behavior dispatch by source name).
const ALLOWED_ORACLE_NAME_REFS: Array<{ filePrefix: string, literal: string }> = [
  { filePrefix: 'engine/ops/marks/procedure-clone-and-cast-marks', literal: 'Eye of Vecna' },
  { filePrefix: 'engine/ops/marks/procedure-clone-and-cast-marks', literal: 'Hand of Vecna' },
]

function walkServerFiles(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    const rel = path.relative(SERVER_DIR, full).replace(/\\/g, '/')
    if (entry.isDirectory()) {
      if (EXCLUDED_DIR_PREFIXES.some((prefix) => rel === prefix || rel.startsWith(`${prefix}/`))) continue
      walkServerFiles(full, out)
    } else if (/\.(?:mjs|js|ts)$/.test(entry.name)) {
      out.push(full)
    }
  }
  return out
}

function isAllowedLiteral(rel: string, literal: string): boolean {
  if (ALLOWED_GENERIC_NAMES.has(literal)) return true
  return ALLOWED_ORACLE_NAME_REFS.some((entry) => rel.startsWith(entry.filePrefix) && entry.literal === literal)
}

describe('Phase 2C-2: no hardcoded card-name behavior branches in server/', () => {
  it('has 0 hardcoded card-name .name === / .includes(.name) / regex checks outside server/card-scripts/', () => {
    const files = walkServerFiles(SERVER_DIR)
    const violations: string[] = []

    const eqRe = /\.name\s*[!=]==?\s*(?:'([^']+)'|"([^"]+)")/g
    const revEqRe = /(?:'([^']+)'|"([^"]+)")\s*[!=]==?\s*[\w?.]+\.name\b/g
    const includesRe = /\[([^\]]+)\]\.includes\([^)]*\.name\b/g
    const regexNameRe = /\/([^/\n]+)\/[gimsuy]*\.test\([^)]*\.name\b/g

    for (const file of files) {
      const rel = path.relative(SERVER_DIR, file).replace(/\\/g, '/')
      const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/)

      lines.forEach((line, index) => {
        const trimmed = line.trim()
        if (trimmed.startsWith('//') || trimmed.startsWith('*')) return
        if (/typeof\s+[^\s=!]+\.name\s*[!=]==?\s*'string'/.test(trimmed)) return

        for (const match of trimmed.matchAll(eqRe)) {
          const literal = match[1] ?? match[2] ?? ''
          if (!isAllowedLiteral(rel, literal)) {
            violations.push(`server/${rel}:${index + 1}: ${trimmed}`)
          }
        }
        for (const match of trimmed.matchAll(revEqRe)) {
          const literal = match[1] ?? match[2] ?? ''
          if (!isAllowedLiteral(rel, literal)) {
            violations.push(`server/${rel}:${index + 1}: ${trimmed}`)
          }
        }
        for (const match of trimmed.matchAll(includesRe)) {
          const items = [...match[1].matchAll(/(?:'([^']+)'|"([^"]+)")/g)].map((m) => m[1] ?? m[2] ?? '')
          if (items.some((literal) => !isAllowedLiteral(rel, literal))) {
            violations.push(`server/${rel}:${index + 1}: ${trimmed}`)
          }
        }
        for (const match of trimmed.matchAll(regexNameRe)) {
          const pattern = match[1] ?? ''
          // Allow Wastes basic land search regex, Clue token regex, and hex directory entry regex.
          if (/Wastes|HEX_DIGIT|\\bClue\\b/.test(trimmed) || pattern.includes('Wastes') || pattern.includes('Clue')) continue
          violations.push(`server/${rel}:${index + 1}: ${trimmed}`)
        }
      })
    }

    expect(violations).toEqual([])
  })
})
