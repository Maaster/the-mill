// New-cards triage & work-package generator (#342):
// Scans unassessed (or open) rows in docs/card-coverage-ledger.csv against the
// local catalog and classifies them into:
//   1. autoExcluded (Draft-specific, Conspiracy, Archenemy/Schemes, Vanguard, Ante, Dexterity, etc.;
//      Stickers/Tickets, Attractions, Contraptions, Host/Augment, Subgames, Planechase, and
//      digitally feasible Silver-bordered/Acorn cards are supported)
//   2. autoFull (already passes scripts/audit-card-coverage.mjs)
//   3. needsImplementation (grouped by mechanic/type, with unfamiliar keywords &
//      uncovered token definitions highlighted)
// Recommends the Fast Single-Batch Track (1-20 cards) or Staged Multi-Batch
// Track (21+ cards), and optionally emits thematic package files for parallel
// or sequential authoring (--emit-packages <dir>).
//
// Usage:
//   node scripts/new-cards-triage.mjs [--set trk,trc] [--spoilers-only] [--include-partial]
//                                     [--apply-exclusions] [--emit-packages <dir>]
//                                     [--max-per-package 30] [--json]

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { getOracleProfileHash } from '../server/card-rules/oracle-text-normalization.mjs'
import { assessSupportedCard } from './audit-card-coverage.mjs'
import { loadCatalogCards } from './load-catalog-cards.mjs'
import {
  classifyPhase6Exclusion,
  formatCardCoverageCsv,
  parseCardCoverageCsv,
} from './seed-card-coverage-ledger.mjs'

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const LEDGER_PATH = join(projectRoot, 'docs', 'card-coverage-ledger.csv')
const STORED_TOKENS_PATH = join(projectRoot, 'server', 'card-scripts', 'generated', 'data', 'tokens.json')

const SMALL_RELEASE_THRESHOLD = 20

function fullOracleText(card) {
  if (Array.isArray(card.card_faces) && card.card_faces.length > 0) {
    return card.card_faces
      .map((f) => `${f.name ?? ''} (${f.mana_cost ?? ''} | ${f.type_line ?? ''})\n${f.oracle_text ?? ''}`)
      .join('\n//\n')
  }
  return String(card.oracle_text ?? '')
}

function classifyRoutingGroup(card, unfamiliarKeywords) {
  const faces = Array.isArray(card.card_faces) ? card.card_faces : []
  const typeLine = [card.type_line, ...faces.map((f) => f.type_line)].filter(Boolean).join(' // ')
  if (unfamiliarKeywords.length > 0) {
    return `New Mechanic: ${unfamiliarKeywords[0]}`
  }
  if (/\bSpacecraft\b/i.test(typeLine) || (card.keywords ?? []).some((k) => k.toLowerCase() === 'station')) {
    return 'Spacecraft & Station'
  }
  if (faces.length > 1 || typeLine.includes('//')) return 'Multi-face & Split'
  if (/\b(?:Planeswalker|Battle)\b/i.test(typeLine)) return 'Planeswalkers & Battles'
  if (/\bLand\b/i.test(typeLine)) return 'Lands'
  if (/\b(?:Instant|Sorcery)\b/i.test(typeLine)) return 'Instants & Sorceries'
  if (/\b(?:Artifact|Enchantment)\b/i.test(typeLine) && !/\bCreature\b/i.test(typeLine)) {
    return 'Artifacts & Enchantments'
  }
  return 'Creatures'
}

export function triageOpenCards({
  ledgerRows,
  catalogCards,
  storedTokenKeys = new Set(),
  setFilter = null,
  spoilersOnly = false,
  includePartial = false,
}) {
  const statusByName = new Map(ledgerRows.map((row) => [row.card_name, row.coverage_status]))
  const targetStatuses = new Set(includePartial ? ['unassessed', 'partial', 'unsupported'] : ['unassessed'])

  // Collect keywords already proven on `full` cards so brand-new set mechanics stand out.
  const knownFullKeywords = new Set()
  const printingsByName = new Map()
  for (const card of catalogCards) {
    const status = statusByName.get(card.name)
    if (status === 'full') {
      for (const kw of card.keywords ?? []) {
        if (typeof kw === 'string' && kw.trim()) knownFullKeywords.add(kw.trim().toLowerCase())
      }
    }
    let list = printingsByName.get(card.name)
    if (!list) {
      list = []
      printingsByName.set(card.name, list)
    }
    list.push(card)
  }

  const autoExcluded = []
  const autoFull = []
  const needsImplementation = []
  const newKeywordCounts = new Map()
  const uncoveredTokens = new Map()

  for (const row of ledgerRows) {
    if (!targetStatuses.has(row.coverage_status)) continue
    const printings = printingsByName.get(row.card_name) ?? []
    if (printings.length === 0) continue

    const setCodes = [...new Set(printings.map((p) => String(p.set_code ?? '').toLowerCase()).filter(Boolean))].sort()
    if (setFilter && !setCodes.some((sc) => setFilter.has(sc))) continue

    const isSpoilerOnly = printings.every((p) => p.legalities?.commander !== 'legal' && p.legalities?.commander !== 'banned')
    if (spoilersOnly && !isSpoilerOnly) continue

    const representative = printings[0]
    const exclusionReason = printings.map((p) => classifyPhase6Exclusion(p)).find(Boolean)
    if (exclusionReason) {
      autoExcluded.push({
        name: row.card_name,
        setCodes,
        isSpoilerOnly,
        reason: exclusionReason,
      })
      continue
    }

    const assessments = printings.map((p) => assessSupportedCard(p))
    if (assessments.every(Boolean)) {
      autoFull.push({
        name: row.card_name,
        setCodes,
        isSpoilerOnly,
        categories: [...new Set(assessments.map((a) => a.category))].sort(),
      })
      continue
    }

    const keywords = [...new Set(printings.flatMap((p) => p.keywords ?? []).filter((k) => typeof k === 'string' && k.trim()))]
    const unfamiliarKeywords = keywords.filter((kw) => !knownFullKeywords.has(kw.toLowerCase())).sort()
    for (const kw of unfamiliarKeywords) {
      newKeywordCounts.set(kw, (newKeywordCounts.get(kw) ?? 0) + 1)
    }

    const cardUncoveredTokens = []
    for (const p of printings) {
      for (const token of p.tokens ?? []) {
        if (!token?.oracle_text || !String(token.oracle_text).trim()) continue
        const tokenKey = `${token.name}\0${getOracleProfileHash(token)}`
        if (!storedTokenKeys.has(tokenKey)) {
          cardUncoveredTokens.push(token.name)
          if (!uncoveredTokens.has(tokenKey)) {
            uncoveredTokens.set(tokenKey, {
              name: token.name,
              typeLine: token.type_line ?? '',
              oracleText: token.oracle_text,
              referencedBy: [],
            })
          }
          const entry = uncoveredTokens.get(tokenKey)
          if (!entry.referencedBy.includes(row.card_name)) entry.referencedBy.push(row.card_name)
        }
      }
    }

    needsImplementation.push({
      name: row.card_name,
      status: row.coverage_status,
      setCodes,
      releasedAt: representative.released_at ?? '',
      isSpoilerOnly,
      manaCost: representative.mana_cost ?? '',
      typeLine: representative.type_line ?? '',
      power: representative.power ?? null,
      toughness: representative.toughness ?? null,
      loyalty: representative.loyalty ?? null,
      keywords,
      unfamiliarKeywords,
      uncoveredTokens: [...new Set(cardUncoveredTokens)].sort(),
      oracleText: fullOracleText(representative),
      group: classifyRoutingGroup(representative, unfamiliarKeywords),
    })
  }

  const groups = new Map()
  for (const item of needsImplementation) {
    const list = groups.get(item.group) ?? []
    list.push(item)
    groups.set(item.group, list)
  }

  const remaining = needsImplementation.length
  const recommendedTrack = remaining === 0
    ? 'done-no-authoring'
    : remaining <= SMALL_RELEASE_THRESHOLD
      ? 'fast-single-batch'
      : 'staged-multi-batch'

  return {
    recommendedTrack,
    totals: {
      openScanned: autoExcluded.length + autoFull.length + needsImplementation.length,
      autoExcluded: autoExcluded.length,
      autoFull: autoFull.length,
      needsImplementation: needsImplementation.length,
      spoilersNeedingImplementation: needsImplementation.filter((c) => c.isSpoilerOnly).length,
    },
    newKeywords: [...newKeywordCounts.entries()]
      .map(([keyword, count]) => ({ keyword, count }))
      .sort((a, b) => b.count - a.count || a.keyword.localeCompare(b.keyword)),
    uncoveredTokens: [...uncoveredTokens.values()].sort((a, b) => a.name.localeCompare(b.name)),
    autoExcluded,
    autoFull,
    groups: [...groups.entries()]
      .map(([group, cards]) => ({ group, count: cards.length, cards }))
      .sort((a, b) => b.count - a.count || a.group.localeCompare(b.group)),
    needsImplementation,
  }
}

export function formatTriageMarkdown(report) {
  const trackLabel = report.recommendedTrack === 'done-no-authoring'
    ? 'Done (reprints / auto-audit / exclusions only)'
    : report.recommendedTrack === 'fast-single-batch'
      ? `Fast Single-Batch Track (1–${SMALL_RELEASE_THRESHOLD} cards -> 1–2 commits)`
      : `Staged Multi-Batch Track (${SMALL_RELEASE_THRESHOLD + 1}+ cards -> Stage A mechanics, Stage B packages, Stage C verification)`

  const lines = [
    '# New Cards Triage Report',
    '',
    `- **Recommended track:** ${trackLabel}`,
    `- **Open cards scanned:** ${report.totals.openScanned}`,
    `- **Auto-excluded (excluded mechanics: Draft/Conspiracy/Ante/Dexterity/etc.):** ${report.totals.autoExcluded}`,
    `- **Auto-full via \`audit-card-coverage.mjs\`:** ${report.totals.autoFull}`,
    `- **Needs implementation:** **${report.totals.needsImplementation}** (${report.totals.spoilersNeedingImplementation} pre-release spoilers)`,
    '',
  ]

  if (report.newKeywords.length > 0) {
    lines.push('## Unfamiliar Keywords / Potential Set Mechanics (Stage A)', '')
    lines.push('Look up each in `docs/reference/MagicCompRules.txt` (`npm run cr:lookup`) and check `server/card-catalog.mjs`:', '')
    for (const { keyword, count } of report.newKeywords) {
      lines.push(`- **${keyword}** (${count} card${count === 1 ? '' : 's'})`)
    }
    lines.push('')
  }

  if (report.uncoveredTokens.length > 0) {
    lines.push('## Tokens With Rules Text Needing `authored/tokens.mjs`', '')
    for (const token of report.uncoveredTokens) {
      lines.push(`- **${token.name}** (\`${token.typeLine}\`): ${token.oracleText.replace(/\s+/g, ' ')} _(used by ${token.referencedBy.slice(0, 5).join(', ')})_`)
    }
    lines.push('')
  }

  if (report.autoExcluded.length > 0) {
    lines.push('## Auto-Excluded Candidates (`--apply-exclusions`)', '')
    for (const item of report.autoExcluded) {
      lines.push(`- **${item.name}** (\`${item.setCodes.join(', ')}\`) — ${item.reason}`)
    }
    lines.push('')
  }

  if (report.groups.length > 0) {
    lines.push('## Implementation Groups', '')
    lines.push('| Group | Cards | Spoilers | Sample Cards |')
    lines.push('| --- | ---: | ---: | --- |')
    for (const g of report.groups) {
      const spoilers = g.cards.filter((c) => c.isSpoilerOnly).length
      const sample = g.cards.slice(0, 4).map((c) => c.name).join(', ')
      lines.push(`| ${g.group} | ${g.count} | ${spoilers} | ${sample}${g.count > 4 ? ', …' : ''} |`)
    }
    lines.push('')
  }

  return `${lines.join('\n')}\n`
}

function slugify(text) {
  return String(text).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'batch'
}

export function emitWorkPackages(report, outDir, { maxPerPackage = 30 } = {}) {
  mkdirSync(outDir, { recursive: true })
  const packages = []
  let pkgIndex = 1

  for (const g of report.groups) {
    const chunks = []
    for (let i = 0; i < g.cards.length; i += maxPerPackage) {
      chunks.push(g.cards.slice(i, i + maxPerPackage))
    }
    chunks.forEach((cards, chunkIdx) => {
      const id = `P${String(pkgIndex).padStart(2, '0')}`
      pkgIndex += 1
      const suffix = chunks.length > 1 ? `-${chunkIdx + 1}` : ''
      const slug = `${id.toLowerCase()}-${slugify(g.group)}${suffix}`
      const fileName = `${slug}.md`
      packages.push({ id, slug, fileName, group: g.group, cards })

      const body = [
        `# Package ${id}: ${g.group}${chunks.length > 1 ? ` (part ${chunkIdx + 1}/${chunks.length})` : ''}`,
        '',
        `- **Card count:** ${cards.length}`,
        '- **Rules:** Follow `docs/new-set-workflow.md` and `docs/agent-packages/RULES.md`.',
        '- **Validation:** Author each card in `server/card-scripts/authored/cards/`, add real-catalog behavior + client-cast tests, mark `full` in `docs/card-coverage-ledger.csv`, run `npm run integrate`, `npm run cards:sweeps`, and `npm run validate`.',
        '',
      ]
      for (const card of cards) {
        const pt = card.power !== null && card.toughness !== null ? ` | ${card.power}/${card.toughness}` : ''
        const loy = card.loyalty !== null ? ` | Loyalty ${card.loyalty}` : ''
        const tag = card.isSpoilerOnly ? ' `[PRE-RELEASE SPOILER]`' : ''
        body.push(`## ${card.name}${tag}`)
        body.push(`- **Set:** \`${card.setCodes.join(', ')}\` (${card.releasedAt || 'unknown'})`)
        body.push(`- **Cost / Type:** ${card.manaCost || '(none)'} — ${card.typeLine}${pt}${loy}`)
        if (card.keywords.length) body.push(`- **Keywords:** ${card.keywords.join(', ')}`)
        if (card.uncoveredTokens.length) body.push(`- **Uncovered tokens:** ${card.uncoveredTokens.join(', ')}`)
        body.push('', '```text', card.oracleText || '(no oracle text)', '```', '')
      }
      writeFileSync(join(outDir, fileName), `${body.join('\n')}\n`, 'utf8')
    })
  }

  const listLines = []
  for (const pkg of packages) {
    for (const card of pkg.cards) {
      listLines.push(`${pkg.id}\t${card.name}`)
    }
  }
  writeFileSync(join(outDir, 'list.txt'), `${listLines.join('\n')}\n`, 'utf8')

  const readme = [
    '# New-Set Work Packages',
    '',
    formatTriageMarkdown(report).trim(),
    '',
    '## Packages',
    '',
    '| Package | Group | Cards | File |',
    '| --- | --- | ---: | --- |',
    ...packages.map((p) => `| ${p.id} | ${p.group} | ${p.cards.length} | \`${p.fileName}\` |`),
    '',
  ]
  writeFileSync(join(outDir, 'README.md'), `${readme.join('\n')}\n`, 'utf8')
  return packages
}

async function main() {
  const argv = process.argv.slice(2)
  const asJson = argv.includes('--json')
  const spoilersOnly = argv.includes('--spoilers-only')
  const includePartial = argv.includes('--include-partial')
  const applyExclusions = argv.includes('--apply-exclusions')
  const setIdx = argv.indexOf('--set')
  const setFilter = setIdx >= 0 && argv[setIdx + 1]
    ? new Set(argv[setIdx + 1].split(',').map((s) => s.trim().toLowerCase()).filter(Boolean))
    : null
  const emitIdx = argv.indexOf('--emit-packages')
  const emitDir = emitIdx >= 0 && argv[emitIdx + 1] ? resolve(argv[emitIdx + 1]) : null
  const maxIdx = argv.indexOf('--max-per-package')
  const maxPerPackage = maxIdx >= 0 && Number(argv[maxIdx + 1]) > 0 ? Number(argv[maxIdx + 1]) : 30

  const ledgerRows = parseCardCoverageCsv(readFileSync(LEDGER_PATH, 'utf8'))
  const catalogCards = await loadCatalogCards()
  const storedTokenKeys = existsSync(STORED_TOKENS_PATH)
    ? new Set(Object.keys(JSON.parse(readFileSync(STORED_TOKENS_PATH, 'utf8'))))
    : new Set()

  const report = triageOpenCards({
    ledgerRows,
    catalogCards,
    storedTokenKeys,
    setFilter,
    spoilersOnly,
    includePartial,
  })

  if (applyExclusions && report.autoExcluded.length > 0) {
    const excludeByName = new Map(report.autoExcluded.map((item) => [item.name, item.reason]))
    let updated = 0
    for (const row of ledgerRows) {
      const reason = excludeByName.get(row.card_name)
      if (!reason || row.coverage_status === 'intentionally-excluded') continue
      row.coverage_status = 'intentionally-excluded'
      row.exclusion_reason = reason
      updated += 1
    }
    if (updated > 0) {
      writeFileSync(LEDGER_PATH, formatCardCoverageCsv(ledgerRows), 'utf8')
      console.log(`Marked ${updated} card(s) intentionally-excluded in ${LEDGER_PATH}.`)
    }
  }

  if (emitDir) {
    const packages = emitWorkPackages(report, emitDir, { maxPerPackage })
    console.log(`Emitted ${packages.length} package(s) to ${emitDir}`)
  }

  if (asJson) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`)
  } else {
    process.stdout.write(formatTriageMarkdown(report))
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error(error?.stack || error?.message || String(error))
    process.exit(1)
  })
}
