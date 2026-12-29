// CLI catalog updater & diff report (#342):
//   1. Snapshots the current tracked universe from data/cards.sqlite (Commander-legal,
//      38 playable Commander-banned cards, and future-released pre-release spoilers).
//   2. Refreshes data/cards.sqlite from Scryfall's `default_cards` bulk JSONL via
//      createCardCatalog(...).importAll({ replaceExisting: true }).
//   3. Re-compresses plain-Git data/cards.sqlite.gz so fresh clones / postinstall match.
//   4. Prints a structured diff report: newly tracked cards grouped by set (separating
//      released vs. pre-release spoilers), graduated spoilers, removed/newly-banned cards,
//      Oracle-profile drift on existing `full` cards, and newly introduced keywords.
//
// Usage:
//   node scripts/update-catalog.mjs [--report <file.md>] [--json]
//   node scripts/update-catalog.mjs --pack-only
//   node scripts/update-catalog.mjs --diff-against <old-cards.sqlite> [--report <file.md>] [--json]

import { existsSync, mkdirSync, readFileSync, renameSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { gzipSync } from 'node:zlib'
import { createCardCatalog } from '../server/card-catalog.mjs'
import { getOracleProfileHash } from '../server/card-rules/oracle-text-normalization.mjs'
import { ensureCardCatalogSync, openReadOnlySqlite } from '../server/sqlite-compat.mjs'
import {
  isTrackedLedgerCard,
  isVanillaCreatureCard,
  parseCardCoverageCsv,
} from './seed-card-coverage-ledger.mjs'

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const DEFAULT_DB_PATH = join(projectRoot, 'data', 'cards.sqlite')
const DEFAULT_GZ_PATH = `${DEFAULT_DB_PATH}.gz`
const LEDGER_PATH = join(projectRoot, 'docs', 'card-coverage-ledger.csv')

function parseJson(value, fallback) {
  if (typeof value !== 'string' || !value) return fallback
  try {
    return JSON.parse(value)
  } catch {
    return fallback
  }
}

function hasOracleText(text) {
  return typeof text === 'string' && text.trim().length > 0
}

export async function snapshotCatalogUniverse(databasePath) {
  const db = await openReadOnlySqlite(databasePath)
  try {
    let importedAt = null
    try {
      const row = db.prepare("SELECT value FROM metadata WHERE key = 'imported_at'").get()
      importedAt = typeof row?.value === 'string' ? row.value : null
    } catch {
      importedAt = null
    }
    const importedAtDate = importedAt && importedAt.length >= 10 ? importedAt.slice(0, 10) : null
    const countRow = db.prepare('SELECT COUNT(*) AS total FROM cards').get()
    const totalRows = Number(countRow?.total ?? 0)

    const rows = db.prepare(`
      SELECT name, type_line, keywords, oracle_text, card_faces, legalities, set_code, released_at
      FROM cards
      ORDER BY name, id
    `).all()

    const tracked = new Map()
    const allKeywords = new Set()

    for (const row of rows) {
      const name = String(row.name ?? '')
      if (!name) continue
      const legalities = parseJson(row.legalities, {})
      const commander = typeof legalities?.commander === 'string' ? legalities.commander : ''
      const spoilerContext = importedAtDate
        ? { typeLine: row.type_line, releasedAt: row.released_at, importedAtDate }
        : null
      if (!isTrackedLedgerCard(name, commander, spoilerContext)) continue

      const faces = parseJson(row.card_faces, [])
      const keywords = parseJson(row.keywords, [])
      if (!hasOracleText(row.oracle_text)
        && !faces.some((face) => hasOracleText(face?.oracle_text))
        && !isVanillaCreatureCard({
          type_line: row.type_line,
          keywords,
          oracle_text: row.oracle_text,
          card_faces: faces,
        })) continue

      const profile = getOracleProfileHash({
        oracle_text: row.oracle_text,
        card_faces: faces,
      })

      let entry = tracked.get(name)
      if (!entry) {
        entry = {
          name,
          profiles: new Set(),
          setCodes: new Set(),
          legalities: new Set(),
          typeLines: new Set(),
          maxReleasedAt: '',
          hasNonSpoiler: false,
        }
        tracked.set(name, entry)
      }
      entry.profiles.add(profile)
      if (row.set_code) entry.setCodes.add(String(row.set_code).toLowerCase())
      entry.legalities.add(commander)
      if (row.type_line) entry.typeLines.add(String(row.type_line))
      const rel = String(row.released_at ?? '')
      if (rel > entry.maxReleasedAt) entry.maxReleasedAt = rel
      if (commander === 'legal' || commander === 'banned') entry.hasNonSpoiler = true
      for (const kw of keywords) {
        if (typeof kw === 'string' && kw.trim()) allKeywords.add(kw.trim())
      }
    }

    return { importedAt, importedAtDate, totalRows, tracked, allKeywords }
  } finally {
    db.close()
  }
}

function sameSet(a, b) {
  if (a.size !== b.size) return false
  for (const item of a) if (!b.has(item)) return false
  return true
}

export function diffCatalogSnapshots(before, after, fullNames = new Set()) {
  const added = []
  const removed = []
  const graduatedSpoilers = []
  const oracleDrift = []
  const fullCardDrift = []

  for (const [name, afterEntry] of after.tracked) {
    const beforeEntry = before.tracked.get(name)
    if (!beforeEntry) {
      added.push({
        name,
        setCodes: [...afterEntry.setCodes].sort(),
        isSpoilerOnly: !afterEntry.hasNonSpoiler,
        maxReleasedAt: afterEntry.maxReleasedAt,
        typeLine: [...afterEntry.typeLines][0] ?? '',
      })
      continue
    }
    if (!beforeEntry.hasNonSpoiler && afterEntry.hasNonSpoiler) {
      graduatedSpoilers.push({
        name,
        setCodes: [...afterEntry.setCodes].sort(),
        maxReleasedAt: afterEntry.maxReleasedAt,
      })
    }
    if (!sameSet(beforeEntry.profiles, afterEntry.profiles)) {
      const drift = {
        name,
        isFull: fullNames.has(name),
        setCodes: [...afterEntry.setCodes].sort(),
        beforeProfiles: beforeEntry.profiles.size,
        afterProfiles: afterEntry.profiles.size,
      }
      oracleDrift.push(drift)
      if (drift.isFull) fullCardDrift.push(drift)
    }
  }

  for (const [name, beforeEntry] of before.tracked) {
    if (!after.tracked.has(name)) {
      removed.push({
        name,
        wasFull: fullNames.has(name),
        setCodes: [...beforeEntry.setCodes].sort(),
        wasSpoilerOnly: !beforeEntry.hasNonSpoiler,
      })
    }
  }

  const bySet = new Map()
  for (const item of added) {
    const primarySet = item.setCodes[0] ?? 'unknown'
    let bucket = bySet.get(primarySet)
    if (!bucket) {
      bucket = { setCode: primarySet, releasedCount: 0, spoilerCount: 0, maxReleasedAt: '', names: [] }
      bySet.set(primarySet, bucket)
    }
    if (item.isSpoilerOnly) bucket.spoilerCount += 1
    else bucket.releasedCount += 1
    if (item.maxReleasedAt > bucket.maxReleasedAt) bucket.maxReleasedAt = item.maxReleasedAt
    bucket.names.push(item.name)
  }

  const newKeywords = [...after.allKeywords]
    .filter((kw) => !before.allKeywords.has(kw))
    .sort((a, b) => a.localeCompare(b, 'en'))

  return {
    beforeImportedAt: before.importedAt,
    afterImportedAt: after.importedAt,
    beforeTotalRows: before.totalRows,
    afterTotalRows: after.totalRows,
    beforeTrackedCount: before.tracked.size,
    afterTrackedCount: after.tracked.size,
    added: added.sort((a, b) => a.name.localeCompare(b.name, 'en')),
    addedBySet: [...bySet.values()].sort((a, b) =>
      (b.releasedCount + b.spoilerCount) - (a.releasedCount + a.spoilerCount)
      || b.maxReleasedAt.localeCompare(a.maxReleasedAt)),
    removed: removed.sort((a, b) => a.name.localeCompare(b.name, 'en')),
    graduatedSpoilers: graduatedSpoilers.sort((a, b) => a.name.localeCompare(b.name, 'en')),
    oracleDrift: oracleDrift.sort((a, b) => a.name.localeCompare(b.name, 'en')),
    fullCardDrift: fullCardDrift.sort((a, b) => a.name.localeCompare(b.name, 'en')),
    newKeywords,
  }
}

export function formatCatalogDiffMarkdown(diff) {
  const lines = [
    '# Card Catalog Update Diff Report',
    '',
    `- **Previous import:** ${diff.beforeImportedAt ?? '(none)'} (${diff.beforeTotalRows.toLocaleString('en-US')} rows, ${diff.beforeTrackedCount.toLocaleString('en-US')} tracked names)`,
    `- **Updated import:** ${diff.afterImportedAt ?? '(none)'} (${diff.afterTotalRows.toLocaleString('en-US')} rows, ${diff.afterTrackedCount.toLocaleString('en-US')} tracked names)`,
    `- **Newly tracked names:** **+${diff.added.length}** (${diff.added.filter((c) => !c.isSpoilerOnly).length} released, ${diff.added.filter((c) => c.isSpoilerOnly).length} pre-release spoilers)`,
    `- **Graduated spoilers (spoiler -> Commander-legal):** ${diff.graduatedSpoilers.length}`,
    `- **Removed / no-longer-tracked names:** ${diff.removed.length}`,
    `- **Oracle-profile drift:** ${diff.oracleDrift.length} total (**${diff.fullCardDrift.length} on existing \`full\` cards**)`,
    `- **New catalog keywords:** ${diff.newKeywords.length}`,
    '',
  ]

  if (diff.addedBySet.length > 0) {
    lines.push('## Newly Tracked Names by Set', '')
    lines.push('| Set | Released | Pre-release Spoilers | Total | Latest Release Date | Sample / Names |')
    lines.push('| --- | ---: | ---: | ---: | --- | --- |')
    for (const s of diff.addedBySet) {
      const sortedNames = [...s.names].sort((a, b) => a.localeCompare(b, 'en'))
      const sample = sortedNames.slice(0, 5).join(', ') + (sortedNames.length > 5 ? ', …' : '')
      lines.push(`| \`${s.setCode}\` | ${s.releasedCount} | ${s.spoilerCount} | ${s.releasedCount + s.spoilerCount} | ${s.maxReleasedAt || '—'} | ${sample} |`)
    }
    lines.push('')
  }

  if (diff.fullCardDrift.length > 0) {
    lines.push('## Action Required: Oracle-Profile Drift on Existing `full` Cards', '')
    lines.push('These previously `full` cards changed Oracle wording in Scryfall and must be checked against `authored/` and `base/`:', '')
    for (const item of diff.fullCardDrift.slice(0, 80)) {
      lines.push(`- **${item.name}** (\`${item.setCodes.join(', ')}\`) — profiles ${item.beforeProfiles} -> ${item.afterProfiles}`)
    }
    if (diff.fullCardDrift.length > 80) {
      lines.push(`- _…and ${diff.fullCardDrift.length - 80} more._`)
    }
    lines.push('')
  }

  if (diff.removed.length > 0) {
    lines.push('## Removed / No-Longer-Tracked Names', '')
    lines.push('Check if any card below was newly banned in Commander (and belongs in `INCLUDED_COMMANDER_BANNED_CARDS`):', '')
    for (const item of diff.removed) {
      lines.push(`- **${item.name}** (${item.wasFull ? 'was `full`' : 'not full'}${item.wasSpoilerOnly ? ', was spoiler' : ''}; sets: \`${item.setCodes.join(', ')}\`)`)
    }
    lines.push('')
  }

  if (diff.newKeywords.length > 0) {
    lines.push('## New Catalog Keywords', '')
    lines.push('Check `NUMERIC_KEYWORDS` and `extractKeywordCosts` in `server/card-catalog.mjs` and the updated Comprehensive Rules:', '')
    for (const kw of diff.newKeywords) lines.push(`- \`${kw}\``)
    lines.push('')
  }

  if (diff.graduatedSpoilers.length > 0) {
    lines.push(`## Graduated Spoilers (${diff.graduatedSpoilers.length})`, '')
    for (const item of diff.graduatedSpoilers.slice(0, 40)) {
      lines.push(`- ${item.name} (\`${item.setCodes.join(', ')}\`, ${item.maxReleasedAt})`)
    }
    if (diff.graduatedSpoilers.length > 40) {
      lines.push(`- _…and ${diff.graduatedSpoilers.length - 40} more._`)
    }
    lines.push('')
  }

  return `${lines.join('\n')}\n`
}

export function compressCatalogGz(sqlitePath = DEFAULT_DB_PATH, gzPath = DEFAULT_GZ_PATH) {
  mkdirSync(dirname(gzPath), { recursive: true })
  const compressed = gzipSync(readFileSync(sqlitePath), { level: 9 })
  const tmpPath = `${gzPath}.${process.pid}.tmp`
  writeFileSync(tmpPath, compressed)
  renameSync(tmpPath, gzPath)
  // Keep data/cards.sqlite mtime >= data/cards.sqlite.gz mtime so ensureCardCatalogSync
  // does not redundantly re-unpack the file we just compressed.
  const gzStat = statSync(gzPath)
  utimesSync(sqlitePath, gzStat.atime, gzStat.mtime)
  return compressed.byteLength
}

function loadFullLedgerNames(ledgerPath = LEDGER_PATH) {
  if (!existsSync(ledgerPath)) return new Set()
  const rows = parseCardCoverageCsv(readFileSync(ledgerPath, 'utf8'))
  return new Set(rows.filter((r) => r.coverage_status === 'full').map((r) => r.card_name))
}

async function main() {
  const argv = process.argv.slice(2)
  const packOnly = argv.includes('--pack-only')
  const packGz = packOnly || argv.includes('--pack')
  const asJson = argv.includes('--json')
  const reportIdx = argv.indexOf('--report')
  const reportPath = reportIdx >= 0 ? argv[reportIdx + 1] : null
  const diffAgainstIdx = argv.indexOf('--diff-against')
  const diffAgainstPath = diffAgainstIdx >= 0 ? argv[diffAgainstIdx + 1] : null

  ensureCardCatalogSync(DEFAULT_DB_PATH)

  if (packOnly) {
    const bytes = compressCatalogGz(DEFAULT_DB_PATH, DEFAULT_GZ_PATH)
    console.log(`Compressed ${DEFAULT_DB_PATH} -> ${DEFAULT_GZ_PATH} (${(bytes / 1e6).toFixed(2)} MB).`)
    return
  }

  const fullNames = loadFullLedgerNames()

  if (diffAgainstPath) {
    const before = await snapshotCatalogUniverse(resolve(diffAgainstPath))
    const after = await snapshotCatalogUniverse(DEFAULT_DB_PATH)
    const diff = diffCatalogSnapshots(before, after, fullNames)
    const output = asJson ? `${JSON.stringify(diff, null, 2)}\n` : formatCatalogDiffMarkdown(diff)
    if (reportPath) {
      mkdirSync(dirname(resolve(reportPath)), { recursive: true })
      writeFileSync(resolve(reportPath), output, 'utf8')
      console.log(`Wrote catalog diff report to ${resolve(reportPath)}`)
    } else {
      process.stdout.write(output)
    }
    return
  }

  const before = existsSync(DEFAULT_DB_PATH)
    ? await snapshotCatalogUniverse(DEFAULT_DB_PATH)
    : { importedAt: null, importedAtDate: null, totalRows: 0, tracked: new Map(), allKeywords: new Set() }

  console.log('Downloading latest Scryfall default_cards bulk data into data/cards.sqlite ...')
  const catalog = await createCardCatalog(DEFAULT_DB_PATH)
  let lastLogged = 0
  let importedCount
  try {
    importedCount = await catalog.importAll((count) => {
      if (count - lastLogged >= 20000) {
        lastLogged = count
        console.log(`  imported ${count.toLocaleString('en-US')} English paper cards...`)
      }
    }, { replaceExisting: true })
  } finally {
    catalog.close?.()
  }
  console.log(`Imported ${importedCount.toLocaleString('en-US')} English paper cards into ${DEFAULT_DB_PATH}.`)

  if (packGz) {
    const gzBytes = compressCatalogGz(DEFAULT_DB_PATH, DEFAULT_GZ_PATH)
    console.log(`Updated ${DEFAULT_GZ_PATH} (${(gzBytes / 1e6).toFixed(2)} MB).`)
  }

  const after = await snapshotCatalogUniverse(DEFAULT_DB_PATH)
  const diff = diffCatalogSnapshots(before, after, fullNames)
  const output = asJson ? `${JSON.stringify(diff, null, 2)}\n` : formatCatalogDiffMarkdown(diff)
  if (reportPath) {
    mkdirSync(dirname(resolve(reportPath)), { recursive: true })
    writeFileSync(resolve(reportPath), output, 'utf8')
    console.log(`Wrote catalog diff report to ${resolve(reportPath)}`)
  } else {
    process.stdout.write(`\n${output}`)
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error(error?.stack || error?.message || String(error))
    process.exit(1)
  })
}
