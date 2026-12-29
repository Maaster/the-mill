// Downloads and updates the local Magic: The Gathering Comprehensive Rules
// (issue #83). Fetches https://magic.wizards.com/en/rules to discover the
// latest official MagicCompRules .txt link, or accepts `--url <url>`.

import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { diffCompRules, formatCompRulesDiffMarkdown } from './cr-diff.mjs'

const RULES_PAGE_URL = 'https://magic.wizards.com/en/rules'
const OUT_TXT = resolve(process.cwd(), 'docs/reference/MagicCompRules.txt')
const OUT_META = resolve(process.cwd(), 'docs/reference/cr-metadata.json')

const USER_AGENT = 'TheMill-CR-Updater/1.0 (+https://github.com/Maaster/the-mill)'

const MONTH_INDEX = {
  january: 1,
  february: 2,
  march: 3,
  april: 4,
  may: 5,
  june: 6,
  july: 7,
  august: 8,
  september: 9,
  october: 10,
  november: 11,
  december: 12,
}

export function parseArgs(argv) {
  const args = { url: null, checkOnly: false, showDiff: false, diffOut: null, force: false }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--url') {
      const value = argv[++i]
      if (!value || value.startsWith('--')) throw new Error('--url requires a URL value.')
      args.url = value
    } else if (arg === '--check') {
      args.checkOnly = true
    } else if (arg === '--diff') {
      args.showDiff = true
    } else if (arg === '--diff-out') {
      const value = argv[++i]
      if (!value || value.startsWith('--')) throw new Error('--diff-out requires a file path.')
      args.diffOut = value
    } else if (arg === '--force') {
      args.force = true
    } else if (arg.startsWith('-')) {
      throw new Error(`Unknown option: ${arg}`)
    }
  }
  return args
}

function extractUrlDateStamp(url) {
  if (typeof url !== 'string') return null
  let decoded = url
  try {
    decoded = decodeURIComponent(url)
  } catch {
    // Keep raw URL if percent-encoding is malformed.
  }
  const match = decoded.match(/(?:^|\D)((?:19|20)\d{6})(?:\D|$)/)
  return match ? match[1] : null
}

export function parseCrDateStamp(meta) {
  if (!meta || typeof meta !== 'object') return null
  if (typeof meta.effectiveDate === 'string') {
    const named = meta.effectiveDate.trim().match(
      /^(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{1,2}),\s*(\d{4})$/i,
    )
    if (named) {
      const month = MONTH_INDEX[named[1].toLowerCase()]
      const day = Number(named[2])
      const year = Number(named[3])
      if (month && day >= 1 && day <= 31 && year >= 1993) {
        return `${String(year).padStart(4, '0')}${String(month).padStart(2, '0')}${String(day).padStart(2, '0')}`
      }
    }
    const iso = meta.effectiveDate.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/)
    if (iso) return `${iso[1]}${iso[2]}${iso[3]}`
    const compact = meta.effectiveDate.trim().match(/^(\d{8})$/)
    if (compact) return compact[1]
  }
  return extractUrlDateStamp(meta.sourceUrl)
}

export function assertMonotonicCrUpdate(existingMeta, nextMeta, { force = false } = {}) {
  if (force || !existingMeta) return
  const existingStamp = parseCrDateStamp(existingMeta)
  const nextStamp = parseCrDateStamp(nextMeta)
  if (existingStamp && !nextStamp) {
    throw new Error(
      `Refusing to update Comprehensive Rules: could not determine effective date for incoming rules `
      + `(existing: ${existingMeta.effectiveDate ?? existingStamp} (${existingStamp})). Pass --force to override.`,
    )
  }
  if (existingStamp && nextStamp && nextStamp < existingStamp) {
    throw new Error(
      `Refusing to downgrade Comprehensive Rules from ${existingMeta.effectiveDate ?? existingStamp} (${existingStamp}) `
      + `to older ${nextMeta.effectiveDate ?? nextStamp} (${nextStamp}). Pass --force to override.`,
    )
  }
}

async function fetchText(url, fetchImpl = fetch) {
  const response = await fetchImpl(url, { headers: { 'User-Agent': USER_AGENT } })
  if (!response.ok) throw new Error(`HTTP ${response.status} fetching ${url}`)
  return await response.text()
}

export async function discoverLatestUrl(fetchImpl = fetch) {
  const html = await fetchText(RULES_PAGE_URL, fetchImpl)
  const matches = [...html.matchAll(/https:\/\/media\.wizards\.com\/\d{4}\/downloads\/MagicCompRules[^"'<>]*\.txt/gi)]
    .map((m) => m[0].replace(/ /g, '%20'))
  if (matches.length === 0) {
    throw new Error(`Could not discover a MagicCompRules .txt download URL from ${RULES_PAGE_URL}.`)
  }
  // Pick the link with the highest YYYYMMDD date if multiple appear
  matches.sort((a, b) => {
    const da = extractUrlDateStamp(a) ?? '0'
    const db = extractUrlDateStamp(b) ?? '0'
    return db.localeCompare(da)
  })
  return matches[0]
}

function normalizeText(raw) {
  return raw.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n')
}

export function extractMetadata(text, url) {
  const effectiveMatch = text.match(/These rules are effective as of ([^\n.]+)\.?/i)
  const effectiveDate = effectiveMatch ? effectiveMatch[1].trim() : 'unknown'
  const ruleLines = text.match(/^\d{3}\.\d+(?:[a-z]+|\.)\s/gm) ?? []
  return {
    sourceUrl: url,
    effectiveDate,
    fetchedAt: new Date().toISOString(),
    ruleCount: ruleLines.length,
    byteLength: Buffer.byteLength(text, 'utf8'),
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  const url = args.url ?? await discoverLatestUrl()
  console.log(`Fetching Comprehensive Rules from ${url} ...`)
  const raw = await fetchText(url)
  const text = normalizeText(raw)
  if (!text.includes('Magic: The Gathering Comprehensive Rules')) {
    throw new Error('Downloaded file does not appear to be the MTG Comprehensive Rules.')
  }
  const meta = extractMetadata(text, url)
  const existingMeta = existsSync(OUT_META) ? JSON.parse(readFileSync(OUT_META, 'utf8')) : null
  assertMonotonicCrUpdate(existingMeta, meta, { force: args.force })
  const existing = existsSync(OUT_TXT) ? normalizeText(readFileSync(OUT_TXT, 'utf8')) : null
  const metaUnchanged = Boolean(
    existingMeta
    && existingMeta.sourceUrl === meta.sourceUrl
    && existingMeta.effectiveDate === meta.effectiveDate
    && existingMeta.ruleCount === meta.ruleCount
    && existingMeta.byteLength === meta.byteLength,
  )
  if (existing === text || (existing === null && metaUnchanged)) {
    if (existing === null && !args.checkOnly) {
      mkdirSync(dirname(OUT_TXT), { recursive: true })
      writeFileSync(OUT_TXT, text, 'utf8')
    }
    console.log(`Comprehensive Rules already up to date (effective ${meta.effectiveDate}, ${meta.ruleCount} rules).`)
    return
  }
  if (args.checkOnly) {
    console.log(`Update available: effective ${meta.effectiveDate} (${meta.ruleCount} rules).`)
    if (existing && (args.showDiff || args.diffOut)) {
      const report = formatCompRulesDiffMarkdown(diffCompRules(existing, text))
      if (args.diffOut) {
        mkdirSync(dirname(resolve(args.diffOut)), { recursive: true })
        writeFileSync(resolve(args.diffOut), report, 'utf8')
        console.log(`Saved CR diff report to ${resolve(args.diffOut)}`)
      } else {
        console.log(`\n${report}`)
      }
    }
    process.exitCode = 2
    return
  }
  mkdirSync(dirname(OUT_TXT), { recursive: true })
  writeFileSync(OUT_TXT, text, 'utf8')
  writeFileSync(OUT_META, `${JSON.stringify(meta, null, 2)}\n`, 'utf8')
  console.log(`Saved ${OUT_TXT} (effective ${meta.effectiveDate}, ${meta.ruleCount} rules, ${meta.byteLength} bytes).`)
  if (existing) {
    const diff = diffCompRules(existing, text)
    const report = formatCompRulesDiffMarkdown(diff)
    if (args.diffOut) {
      mkdirSync(dirname(resolve(args.diffOut)), { recursive: true })
      writeFileSync(resolve(args.diffOut), report, 'utf8')
      console.log(`Saved CR diff report to ${resolve(args.diffOut)}`)
    } else {
      console.log(`\n${report}`)
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((err) => {
    console.error(err.message)
    process.exit(1)
  })
}
