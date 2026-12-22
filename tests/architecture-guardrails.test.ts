import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { getRegisteredInstructionTypes } from '../server/rules-instructions.mjs'
import { PENDING_KEYWORD_CHOICE_KINDS } from '../shared/pending-choice-kinds.ts'

const ROOT = process.cwd()
const FRONTEND_MAX_LINES = 700
const SERVER_MAX_LINES = 900

// Card-definition directories exempt from the server logic line cap and numbered-shard ban.
const SERVER_CARD_DATA_PREFIXES = [
  'server/card-scripts/generated/data/',
  'server/card-scripts/base/',
  'server/card-scripts/authored/cards/',
]

// Card-script directories exempt from numbered-shard filename checks (a-01.mjs..z-01.mjs, generated data).
const NUMBERED_SHARD_EXEMPT_PREFIXES = [
  'server/card-scripts/authored/cards/',
  'server/card-scripts/base/',
  'server/card-scripts/generated/',
]

// Pure static data registries explicitly exempt from the server logic line cap.
const SERVER_DATA_ALLOWLIST = new Set([
  'server/engine/sticker-sheets-data.mjs',
  'server/engine/supplemental-card-metadata.mjs',
])

// Stable public facade modules exempt from the pure pass-through shim ban.
const PUBLIC_FACADE_ALLOWLIST = new Set([
  'server/rules-engine.mjs',
  'server/rules-resolution.mjs',
  'server/rules-permanents.mjs',
  'server/rules-targeting.mjs',
  'server/rules-state.mjs',
  'server/rules-mana.mjs',
  'server/rules-characteristics.mjs',
  'server/table/table-store.mjs',
])

function isPureSingleSourceShim(source: string): boolean {
  const stripped = source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/[^\n]*/g, '')
    .trim()
  if (stripped.length === 0) return false
  const withoutReexports = stripped
    .replace(/export\s+(?:\*(?:\s+as\s+\w+)?|\{[^}]*\})\s+from\s+['"][^'"]+['"]\s*;?/g, '')
    .trim()
  if (withoutReexports.length > 0) return false
  const sources = new Set(
    [...stripped.matchAll(/\bfrom\s+['"]([^'"]+)['"]/g)].map((match) => match[1]),
  )
  return sources.size <= 1
}

const NUMBERED_SHARD_PATTERN = /-\d+(-ops)?\.(mjs|ts)$/
const EXTENDED_OVERFLOW_PATTERN = /-extended\.(mjs|ts)$/

function collectFiles(
  dir: string,
  extensions: string[],
  excludePrefixes: string[] = [],
): string[] {
  const results: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const fullPath = join(dir, entry.name)
    const rel = toPosixRel(fullPath)
    if (entry.isDirectory()) {
      const dirRel = `${rel}/`
      if (excludePrefixes.some((prefix) => dirRel === prefix || dirRel.startsWith(prefix))) {
        continue
      }
      results.push(...collectFiles(fullPath, extensions, excludePrefixes))
    } else if (extensions.some((ext) => entry.name.endsWith(ext))) {
      results.push(fullPath)
    }
  }
  return results
}

function countLines(filePath: string): number {
  const content = readFileSync(filePath, 'utf8')
  if (content.length === 0) return 0
  return content.split(/\r?\n/).length
}

function toPosixRel(filePath: string): string {
  return relative(ROOT, filePath).replace(/\\/g, '/')
}

function resolveLocalImport(fromFile: string, specifier: string): string | null {
  const base = resolve(dirname(fromFile), specifier)
  const candidates = [
    base,
    `${base}.ts`,
    `${base}.mjs`,
    join(base, 'index.ts'),
    join(base, 'index.mjs'),
  ]
  for (const candidate of candidates) {
    if (existsSync(candidate) && statSync(candidate).isFile()) return candidate
  }
  return null
}

function findCircularImports(files: string[]): string[] {
  const fileSet = new Set(files.map((file) => resolve(file)))
  const graph = new Map<string, string[]>()
  const importExportRe = /(?:import|export)\s+(?:[\s\S]*?\s+from\s+)?['"](\.[^'"]+)['"]/g

  for (const file of fileSet) {
    const source = readFileSync(file, 'utf8')
    const deps: string[] = []
    let match: RegExpExecArray | null
    while ((match = importExportRe.exec(source)) !== null) {
      const target = resolveLocalImport(file, match[1])
      if (target && fileSet.has(target)) {
        deps.push(target)
      }
    }
    graph.set(file, deps)
  }

  const visited = new Set<string>()
  const inStack = new Set<string>()
  const cycles: string[] = []

  function dfs(node: string, trail: string[]) {
    visited.add(node)
    inStack.add(node)
    for (const dep of graph.get(node) ?? []) {
      if (inStack.has(dep)) {
        const startIndex = trail.indexOf(dep)
        const cyclePath = [...trail.slice(startIndex), dep].map(toPosixRel).join(' -> ')
        cycles.push(cyclePath)
      } else if (!visited.has(dep)) {
        dfs(dep, [...trail, dep])
      }
    }
    inStack.delete(node)
  }

  for (const file of fileSet) {
    if (!visited.has(file)) {
      dfs(file, [file])
    }
  }

  return cycles
}

describe('Architecture Guardrails (#393 / #399 / #409 / #418)', () => {
  it(`keeps every frontend src/**/*.{ts,css} file under ${FRONTEND_MAX_LINES} lines`, () => {
    const files = collectFiles(join(ROOT, 'src'), ['.ts', '.css'])
    const violations: string[] = []
    for (const file of files) {
      const lines = countLines(file)
      if (lines >= FRONTEND_MAX_LINES) {
        violations.push(`${toPosixRel(file)}: ${lines} lines (limit < ${FRONTEND_MAX_LINES})`)
      }
    }
    expect(violations).toEqual([])
  })

  it(`keeps every server/**/*.mjs logic file under ${SERVER_MAX_LINES} lines`, () => {
    const files = collectFiles(join(ROOT, 'server'), ['.mjs'], SERVER_CARD_DATA_PREFIXES)
    const violations: string[] = []
    for (const file of files) {
      const rel = toPosixRel(file)
      if (SERVER_DATA_ALLOWLIST.has(rel)) continue
      const lines = countLines(file)
      if (lines >= SERVER_MAX_LINES) {
        violations.push(`${rel}: ${lines} lines (limit < ${SERVER_MAX_LINES})`)
      }
    }
    expect(violations).toEqual([])
  })

  it('forbids numbered shard filenames across server/ and src/', () => {
    const files = [
      ...collectFiles(join(ROOT, 'server'), ['.mjs', '.ts'], NUMBERED_SHARD_EXEMPT_PREFIXES),
      ...collectFiles(join(ROOT, 'src'), ['.mjs', '.ts']),
    ]
    const violations = files
      .map(toPosixRel)
      .filter((rel) => NUMBERED_SHARD_PATTERN.test(rel))
    expect(violations).toEqual([])
  })

  it('forbids -extended overflow filenames across server/ and src/', () => {
    const files = [
      ...collectFiles(join(ROOT, 'server'), ['.mjs', '.ts'], SERVER_CARD_DATA_PREFIXES),
      ...collectFiles(join(ROOT, 'src'), ['.mjs', '.ts']),
    ]
    const violations = files
      .map(toPosixRel)
      .filter((rel) => EXTENDED_OVERFLOW_PATTERN.test(rel))
    expect(violations).toEqual([])
  })

  it('forbids circular imports in server/engine/ops/domains/', () => {
    const domainFiles = collectFiles(join(ROOT, 'server', 'engine', 'ops', 'domains'), ['.mjs'])
    expect(domainFiles.length).toBeGreaterThan(0)
    expect(findCircularImports(domainFiles)).toEqual([])
  })

  it('forbids circular imports across decomposed server/ subdirectories', () => {
    const groups: Array<{ label: string; files: string[] }> = [
      {
        label: 'server/rules-resolution*',
        files: [
          join(ROOT, 'server', 'rules-resolution.mjs'),
          ...collectFiles(join(ROOT, 'server', 'rules-resolution'), ['.mjs']),
        ],
      },
      {
        label: 'server/rules-stack*',
        files: [
          join(ROOT, 'server', 'rules-stack.mjs'),
          ...collectFiles(join(ROOT, 'server', 'rules-stack'), ['.mjs']),
        ],
      },
      {
        label: 'server/rules-casting*',
        files: [
          join(ROOT, 'server', 'rules-casting.mjs'),
          ...collectFiles(join(ROOT, 'server', 'rules-casting'), ['.mjs']),
        ],
      },
      {
        label: 'server/rules-state*',
        files: [
          join(ROOT, 'server', 'rules-state.mjs'),
          ...collectFiles(join(ROOT, 'server', 'rules-state'), ['.mjs']),
        ],
      },
      {
        label: 'server/card-rules*',
        files: [
          join(ROOT, 'server', 'card-rules.mjs'),
          ...collectFiles(join(ROOT, 'server', 'card-rules'), ['.mjs']),
        ],
      },
      {
        label: 'server/ai/*',
        files: collectFiles(join(ROOT, 'server', 'ai'), ['.mjs']),
      },
      {
        label: 'server/rules-permanents*',
        files: [
          join(ROOT, 'server', 'rules-permanents.mjs'),
          ...collectFiles(join(ROOT, 'server', 'rules-permanents'), ['.mjs']),
        ],
      },
      {
        label: 'server/rules-targeting*',
        files: [
          join(ROOT, 'server', 'rules-targeting.mjs'),
          ...collectFiles(join(ROOT, 'server', 'rules-targeting'), ['.mjs']),
        ],
      },
      {
        label: 'server/rules-library/*',
        files: collectFiles(join(ROOT, 'server', 'rules-library'), ['.mjs']),
      },
      {
        label: 'server/table/*',
        files: collectFiles(join(ROOT, 'server', 'table'), ['.mjs']),
      },
      {
        label: 'server/view/*',
        files: collectFiles(join(ROOT, 'server', 'view'), ['.mjs']),
      },
      {
        label: 'server/app/**',
        files: collectFiles(join(ROOT, 'server', 'app'), ['.mjs']),
      },
      {
        label: 'server/decks/*',
        files: collectFiles(join(ROOT, 'server', 'decks'), ['.mjs']),
      },
      {
        label: 'server/catalog/*',
        files: collectFiles(join(ROOT, 'server', 'catalog'), ['.mjs']),
      },
      {
        label: 'server/judge/**',
        files: collectFiles(join(ROOT, 'server', 'judge'), ['.mjs']),
      },
      {
        label: 'server/faces/*',
        files: collectFiles(join(ROOT, 'server', 'faces'), ['.mjs']),
      },
      {
        label: 'server/combat-rules*',
        files: [
          join(ROOT, 'server', 'combat-rules.mjs'),
          ...collectFiles(join(ROOT, 'server', 'combat-rules'), ['.mjs']),
        ],
      },
      {
        label: 'server/rules-mana*',
        files: [
          join(ROOT, 'server', 'rules-mana.mjs'),
          ...collectFiles(join(ROOT, 'server', 'rules-mana'), ['.mjs']),
        ],
      },
      {
        label: 'server/rules-characteristics*',
        files: [
          join(ROOT, 'server', 'rules-characteristics.mjs'),
          ...collectFiles(join(ROOT, 'server', 'rules-characteristics'), ['.mjs']),
        ],
      },
      {
        label: 'server/rules-keyword-activations*',
        files: [
          join(ROOT, 'server', 'rules-keyword-activations.mjs'),
          ...collectFiles(join(ROOT, 'server', 'rules-keyword-activations'), ['.mjs']),
        ],
      },
      {
        label: 'server/rules-triggers/*',
        files: collectFiles(join(ROOT, 'server', 'rules-triggers'), ['.mjs']),
      },
      {
        label: 'server/card-scripts/oracle-compiler/**',
        files: collectFiles(join(ROOT, 'server', 'card-scripts', 'oracle-compiler'), ['.mjs']),
      },
    ]

    const violations: string[] = []
    for (const group of groups) {
      expect(group.files.length, `${group.label} should contain files`).toBeGreaterThan(0)
      for (const cycle of findCircularImports(group.files)) {
        violations.push(`${group.label}: ${cycle}`)
      }
    }
    expect(violations).toEqual([])
  })

  it('forbids pure pass-through shim files in server/ outside public facades', () => {
    const files = collectFiles(join(ROOT, 'server'), ['.mjs'], SERVER_CARD_DATA_PREFIXES)
    const violations: string[] = []
    for (const file of files) {
      const rel = toPosixRel(file)
      if (PUBLIC_FACADE_ALLOWLIST.has(rel)) continue
      const source = readFileSync(file, 'utf8')
      if (isPureSingleSourceShim(source)) {
        violations.push(rel)
      }
    }
    expect(violations).toEqual([])
  })

  it('forbids circular imports across all frontend src/**/*.ts files', () => {
    const frontendTsFiles = collectFiles(join(ROOT, 'src'), ['.ts'])
    expect(frontendTsFiles.length).toBeGreaterThan(0)
    expect(findCircularImports(frontendTsFiles)).toEqual([])
  })

  it('ratchets the Phase 2 Freeze: only 1 instruction type and 1 pending choice kind remain', () => {
    const instructionTypes = getRegisteredInstructionTypes()
    expect(instructionTypes).toEqual(['effectProgram'])
    expect(instructionTypes).toHaveLength(1)

    expect([...PENDING_KEYWORD_CHOICE_KINDS]).toEqual(['effect-decision'])
    expect(PENDING_KEYWORD_CHOICE_KINDS).toHaveLength(1)
  })
})
