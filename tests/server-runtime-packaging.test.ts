import { existsSync, readFileSync, statSync } from 'node:fs'
import { dirname, relative, resolve, sep } from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT_DIR = process.cwd()
const IMPORT_PATTERN = /(?:import|export)\s+(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)/g

describe('Docker runtime server packaging', () => {
  it('keeps every module imported by server.mjs inside server/, shared/, and production dependencies', () => {
    const dockerfile = readFileSync(resolve(ROOT_DIR, 'Dockerfile'), 'utf8')
    expect(dockerfile).toMatch(/COPY (?:--chown=\S+ )?--from=build (?:--chown=\S+ )?\/app\/server \.\/server/)
    expect(dockerfile).toMatch(/COPY (?:--chown=\S+ )?--from=build (?:--chown=\S+ )?\/app\/shared \.\/shared/)

    const pkg = JSON.parse(readFileSync(resolve(ROOT_DIR, 'package.json'), 'utf8'))
    const prodDependencies = new Set(Object.keys(pkg.dependencies ?? {}))
    const visited = new Set<string>()
    const issues: string[] = []

    function walk(filePath: string) {
      const absPath = resolve(filePath)
      if (visited.has(absPath)) return
      visited.add(absPath)

      const source = readFileSync(absPath, 'utf8')
      const fromRel = relative(ROOT_DIR, absPath).split(sep).join('/')
      let match: RegExpExecArray | null
      IMPORT_PATTERN.lastIndex = 0
      while ((match = IMPORT_PATTERN.exec(source))) {
        const specifier = match[1] ?? match[2]
        if (!specifier || specifier.startsWith('node:')) continue
        if (specifier.startsWith('.')) {
          const target = resolve(dirname(absPath), specifier)
          const targetRel = relative(ROOT_DIR, target).split(sep).join('/')
          const inRuntimeTree = targetRel.startsWith('server/')
            || targetRel.startsWith('shared/')
            || targetRel === 'server.mjs'
          if (!inRuntimeTree) {
            issues.push(`outside Docker runtime image: ${fromRel} -> ${specifier} (${targetRel})`)
          } else if (targetRel.endsWith('.ts') && !targetRel.startsWith('shared/')) {
            issues.push(`TypeScript runtime import: ${fromRel} -> ${specifier}`)
          } else if (!existsSync(target) || !statSync(target).isFile()) {
            issues.push(`missing module: ${fromRel} -> ${specifier}`)
          } else {
            walk(target)
          }
        } else {
          const pkgName = specifier.startsWith('@')
            ? specifier.split('/').slice(0, 2).join('/')
            : specifier.split('/')[0]
          if (!prodDependencies.has(pkgName)) {
            issues.push(`non-production dependency: ${fromRel} -> ${specifier}`)
          }
        }
      }
    }

    walk(resolve(ROOT_DIR, 'server.mjs'))

    expect(visited.size).toBeGreaterThan(100)
    expect(issues).toEqual([])
  })

  it('installs su-exec and uses docker-entrypoint.sh with LF line endings to fix /data ownership and drop privileges', () => {
    const dockerfile = readFileSync(resolve(ROOT_DIR, 'Dockerfile'), 'utf8')
    expect(dockerfile).toMatch(/apk add --no-cache su-exec/)
    expect(dockerfile).toMatch(/COPY (?:--chown=\S+ )?docker-entrypoint\.sh \.\/docker-entrypoint\.sh/)
    expect(dockerfile).toMatch(/ENTRYPOINT \["\/app\/docker-entrypoint\.sh"\]/)
    expect(dockerfile).toMatch(/CMD \["node", "server\.mjs"\]/)

    const entrypointPath = resolve(ROOT_DIR, 'docker-entrypoint.sh')
    expect(existsSync(entrypointPath)).toBe(true)
    const entrypoint = readFileSync(entrypointPath, 'utf8')
    expect(entrypoint).not.toContain('\r')
    expect(entrypoint).toContain('su-exec')
    expect(entrypoint).toContain('PUID')
    expect(entrypoint).toContain('PGID')
    expect(entrypoint).toContain('exec "$@"')
  })
})
