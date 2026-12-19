// Drop-in read-only sql.js compatibility shim for legacy catalog tests.
// Uses one shared native `node:sqlite` connection per Vitest worker (0.9 ms open,
// zero 203 MB WASM reads), rewrites `FROM cards WHERE name ...` to use the
// `card_names` covering index, and caches immutable query results per worker.
import { resolve } from 'node:path'
import { openReadOnlySqlite } from '../../server/sqlite-compat.mjs'

type SqliteDb = Awaited<ReturnType<typeof openReadOnlySqlite>>
type ExecResult = { columns: string[]; values: any[][] }

let sharedDbPromise: Promise<SqliteDb> | null = null
const execCache = new Map<string, ExecResult[]>()
const preparedStmtCache = new Map<string, ReturnType<SqliteDb['prepare']>>()

function getSharedDb(): Promise<SqliteDb> {
  if (!sharedDbPromise) {
    sharedDbPromise = openReadOnlySqlite(resolve(process.cwd(), 'data', 'cards.sqlite'))
  }
  return sharedDbPromise!
}

function getPrepared(db: SqliteDb, sql: string) {
  let stmt = preparedStmtCache.get(sql)
  if (!stmt) {
    stmt = db.prepare(sql)
    if (preparedStmtCache.size >= 512) preparedStmtCache.clear()
    preparedStmtCache.set(sql, stmt)
  }
  return stmt
}

function sqlEscape(value: string): string {
  return `'${value.replaceAll("'", "''")}'`
}

// Parse comma-separated SQL string literals `'foo', 'Urza''s Chalice'` inside `IN (...)`.
function parseSqlStringList(inner: string): string[] | null {
  const values: string[] = []
  let i = 0
  const len = inner.length
  while (i < len) {
    while (i < len && /\s/.test(inner[i])) i += 1
    if (i >= len) break
    if (inner[i] !== "'") return null
    i += 1
    let val = ''
    let closed = false
    while (i < len) {
      if (inner[i] === "'") {
        if (inner[i + 1] === "'") {
          val += "'"
          i += 2
        } else {
          i += 1
          closed = true
          break
        }
      } else {
        val += inner[i]
        i += 1
      }
    }
    if (!closed) return null
    values.push(val)
    while (i < len && /\s/.test(inner[i])) i += 1
    if (i < len) {
      if (inner[i] !== ',') return null
      i += 1
    }
  }
  return values.length > 0 ? values : null
}

// Rewrite unindexed `FROM cards WHERE name IN ('...', ...)` or `WHERE name = '...'`
// to hit the covering `card_names(name_key)` index without duplicating rows.
function rewriteLiteralNameFilter(sql: string): string {
  if (!/\bFROM\s+cards\b/i.test(sql) || /\bJOIN\b/i.test(sql)) return sql
  const inMatch = sql.match(/(\bWHERE\s+)(name\s+IN\s*\()((?:[^')]|'(?:''|[^'])*')*)(\))/i)
  if (inMatch) {
    const names = parseSqlStringList(inMatch[3])
    if (names) {
      const keys = [...new Set(names.map((n) => sqlEscape(n.trim().toLocaleLowerCase('en'))))].join(', ')
      return sql.replace(
        inMatch[0],
        `${inMatch[1]}id IN (SELECT card_id FROM card_names WHERE name_key IN (${keys})) AND ${inMatch[2]}${inMatch[3]}${inMatch[4]}`,
      )
    }
  }
  const eqMatch = sql.match(/(\bWHERE\s+)(name\s*=\s*)('(?:''|[^'])*')/i)
  if (eqMatch) {
    const parsed = parseSqlStringList(eqMatch[3])
    if (parsed && parsed.length === 1) {
      const key = sqlEscape(parsed[0].trim().toLocaleLowerCase('en'))
      return sql.replace(
        eqMatch[0],
        `${eqMatch[1]}id IN (SELECT card_id FROM card_names WHERE name_key = ${key}) AND ${eqMatch[2]}${eqMatch[3]}`,
      )
    }
  }
  return sql
}

// Rewrite parameterized `FROM cards WHERE name = ?` or `WHERE name IN (?, ...)`
// for `.prepare(sql)`.
function rewriteParameterizedNameFilter(sql: string): {
  sql: string
  transformParams: (params: unknown[]) => unknown[]
} {
  if (!/\bFROM\s+cards\b/i.test(sql) || /\bJOIN\b/i.test(sql)) {
    return { sql, transformParams: (p) => p }
  }
  const eqMatch = sql.match(/(\bWHERE\s+)(name\s*=\s*\?)/i)
  if (eqMatch) {
    const beforeWhere = sql.slice(0, eqMatch.index ?? 0)
    const paramIndex = (beforeWhere.match(/\?/g) ?? []).length
    const rewritten = sql.replace(
      eqMatch[0],
      `${eqMatch[1]}id IN (SELECT card_id FROM card_names WHERE name_key = ?) AND ${eqMatch[2]}`,
    )
    return {
      sql: rewritten,
      transformParams: (params) => {
        const val = params[paramIndex]
        const key = typeof val === 'string' ? val.trim().toLocaleLowerCase('en') : val
        return [...params.slice(0, paramIndex), key, ...params.slice(paramIndex)]
      },
    }
  }
  const inMatch = sql.match(/(\bWHERE\s+)(name\s+IN\s*\()(\s*\?(?:\s*,\s*\?)*\s*)(\))/i)
  if (inMatch) {
    const beforeWhere = sql.slice(0, inMatch.index ?? 0)
    const startIdx = (beforeWhere.match(/\?/g) ?? []).length
    const count = (inMatch[3].match(/\?/g) ?? []).length
    const rewritten = sql.replace(
      inMatch[0],
      `${inMatch[1]}id IN (SELECT card_id FROM card_names WHERE name_key IN (${inMatch[3]})) AND ${inMatch[2]}${inMatch[3]}${inMatch[4]}`,
    )
    return {
      sql: rewritten,
      transformParams: (params) => {
        const slice = params.slice(startIdx, startIdx + count)
        const keys = slice.map((val) => (typeof val === 'string' ? val.trim().toLocaleLowerCase('en') : val))
        return [...params.slice(0, startIdx), ...keys, ...params.slice(startIdx)]
      },
    }
  }
  return { sql, transformParams: (p) => p }
}

function rowsToExecResult(rows: Record<string, unknown>[]): ExecResult[] {
  if (rows.length === 0) return []
  const columns = Object.keys(rows[0])
  const values = rows.map((row) => columns.map((col) => row[col]))
  return [{ columns, values }]
}

function cloneExecResult(results: ExecResult[]): ExecResult[] {
  return results.map(({ columns, values }) => ({
    columns: [...columns],
    values: values.map((row) => [...row]),
  }))
}

export class CatalogSqlCompatDatabase {
  private readonly db: SqliteDb

  constructor(db: SqliteDb) {
    this.db = db
  }

  exec(sql: string, params?: unknown[]): ExecResult[] {
    if (Array.isArray(params) && params.length > 0) {
      const cacheKey = `${sql}\0${JSON.stringify(params)}`
      const cached = execCache.get(cacheKey)
      if (cached !== undefined) return cloneExecResult(cached)
      const { sql: rewritten, transformParams } = rewriteParameterizedNameFilter(sql)
      const stmt = getPrepared(this.db, rewritten)
      const rows = stmt.all(...transformParams(params)) as Record<string, unknown>[]
      const result = rowsToExecResult(rows)
      if (execCache.size < 4096) execCache.set(cacheKey, result)
      return cloneExecResult(result)
    }
    const cached = execCache.get(sql)
    if (cached !== undefined) return cloneExecResult(cached)
    const rewritten = rewriteLiteralNameFilter(sql)
    const rows = this.db.prepare(rewritten).all() as Record<string, unknown>[]
    const result = rowsToExecResult(rows)
    if (execCache.size < 4096) execCache.set(sql, result)
    return cloneExecResult(result)
  }

  prepare(sql: string) {
    const { sql: rewritten, transformParams } = rewriteParameterizedNameFilter(sql)
    const stmt = getPrepared(this.db, rewritten)
    let boundParams: unknown[] = []
    let rows: Record<string, unknown>[] | null = null
    let cursor = -1
    const execute = (params?: unknown[]) => {
      if (params !== undefined) boundParams = params
      const finalParams = transformParams(boundParams)
      rows = stmt.all(...finalParams) as Record<string, unknown>[]
      cursor = -1
    }
    return {
      bind(params?: unknown[] | Record<string, unknown>) {
        if (Array.isArray(params)) {
          boundParams = params
        } else if (params && typeof params === 'object') {
          boundParams = [params]
        } else {
          boundParams = []
        }
        rows = null
        cursor = -1
        return true
      },
      step() {
        if (rows === null) execute()
        cursor += 1
        return rows !== null && cursor < rows.length
      },
      get(params?: unknown[]) {
        if (params !== undefined) {
          execute(params)
          cursor = 0
        }
        if (!rows || cursor < 0 || cursor >= rows.length) return []
        return Object.values(rows[cursor])
      },
      getAsObject(params?: unknown[]) {
        if (params !== undefined) {
          execute(params)
          cursor = 0
        }
        if (!rows || cursor < 0 || cursor >= rows.length) return {}
        return { ...rows[cursor] }
      },
      free() {
        rows = null
        cursor = -1
        return true
      },
    }
  }

  close() {
    // Shared read-only connection stays open for the Vitest worker lifetime.
  }
}

export async function initCatalogSqlJs() {
  const db = await getSharedDb()
  class Database extends CatalogSqlCompatDatabase {
    constructor(_bytes?: unknown) {
      super(db)
    }
  }
  return { Database }
}

export async function openCatalogSqlCompat() {
  const db = await getSharedDb()
  return new CatalogSqlCompatDatabase(db)
}
