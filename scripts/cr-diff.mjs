// Structured diff for Magic: The Gathering Comprehensive Rules updates (#342).
// Compares two CR texts by rule ID and rule body, separating:
//   - pure renumbering (including whole-section shifts like 713..733 -> 714..734)
//   - cross-reference-only edits (only `rule NNN.x` citations shifted)
// from substantive rule additions, removals, modifications, and glossary changes
// so engine/rules implications (e.g. CR 903.3 Commander eligibility, SBA, layers,
// keyword actions/abilities) are reviewed explicitly on every CR update.
//
// Usage:
//   node scripts/cr-diff.mjs <old-cr.txt> <new-cr.txt> [--json] [--out <file.md>]
//   node scripts/cr-diff.mjs --git [ref] [--json] [--out <file.md>]

import { spawnSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { DEFAULT_CR_PATH, parseCompRulesText } from './cr-lookup.mjs'

function stripRuleId(rule) {
  return String(rule?.text ?? '')
    .replace(/^\d{3}(?:\.\d+[a-z]*)?\.?\s+/, '')
    .replace(/\s+/g, ' ')
    .trim()
}

// Normalizes rule cross-references ("rule 717", "rules 715.2a–d", "714") so we can
// detect edits that only updated renumbered cross-references without changing rules text.
function normalizeCrossRefs(text) {
  return String(text ?? '')
    .replace(/\brules?\s+\d{3}(?:\.\d+[a-z]*)?(?:[–-](?:\d{3}(?:\.\d+[a-z]*)?|[a-z]+))?(?:(?:,\s*|\s+and\s+)\d{3}(?:\.\d+[a-z]*)?)*/gi, 'rule <REF>')
}

function sectionOf(ruleId) {
  return String(ruleId ?? '').slice(0, 3)
}

function sectionTitleMap(parsed) {
  const map = new Map()
  for (const section of parsed.sections ?? []) {
    if (/^\d{3}$/.test(section.id)) {
      map.set(section.id, section.text)
    }
  }
  return map
}

// High-impact CR sections where rule edits frequently require engine or client adjustments.
// Matched by section number OR by section title keywords (so section shifts like 714->715 still match).
const ENGINE_IMPACT_BY_NUMBER = Object.freeze({
  103: 'Starting the Game / pregame actions / mulligans',
  104: 'Ending the Game / win-loss conditions',
  106: 'Mana production & spending',
  107: 'Numbers, symbols, X values',
  111: 'Tokens',
  112: 'Spells',
  113: 'Abilities',
  114: 'Emblems',
  115: 'Targets',
  116: 'Special Actions',
  117: 'Timing and Priority',
  118: 'Costs',
  119: 'Life',
  120: 'Damage',
  121: 'Drawing a Card',
  122: 'Counters',
  205: 'Type Line / card types & subtypes',
  208: 'Power/Toughness',
  300: 'Card Types',
  301: 'Artifacts / Equipment / Vehicles / Spacecraft',
  302: 'Creatures',
  305: 'Lands',
  306: 'Planeswalkers',
  310: 'Battles',
  400: 'Zones',
  500: 'Turn Structure',
  506: 'Combat Phase',
  508: 'Declare Attackers',
  509: 'Declare Blockers',
  510: 'Combat Damage',
  601: 'Casting Spells',
  602: 'Activating Abilities',
  603: 'Triggered Abilities',
  604: 'Static Abilities',
  605: 'Mana Abilities',
  608: 'Resolving Spells and Abilities',
  611: 'Continuous Effects',
  613: 'Layers / Interaction of Continuous Effects',
  614: 'Replacement Effects',
  615: 'Prevention Effects',
  701: 'Keyword Actions',
  702: 'Keyword Abilities',
  704: 'State-Based Actions',
  707: 'Copying Objects',
  708: 'Face-Down Spells and Permanents',
  709: 'Split / Room Cards',
  712: 'Double-Faced / Transforming Cards',
  903: 'Commander Format Rules (e.g. commander eligibility, command zone, color identity)',
})

function impactHintFor(sectionNumber, title) {
  if (ENGINE_IMPACT_BY_NUMBER[sectionNumber]) return ENGINE_IMPACT_BY_NUMBER[sectionNumber]
  if (/Saga|Adventurer|Class|Prototype|Case|Omen|Spacecraft|Room|Meld|Mutat|Rad Counter|Day and Night/i.test(title)) {
    return `Card-layout / special-mechanic rules (${title})`
  }
  return null
}

export function diffCompRules(oldText, newText) {
  const oldParsed = parseCompRulesText(oldText)
  const newParsed = parseCompRulesText(newText)

  const oldTitles = sectionTitleMap(oldParsed)
  const newTitles = sectionTitleMap(newParsed)

  const unchangedIds = new Set()
  const crossRefOnlyIds = new Set()
  const crossRefOnly = []

  // Pass 1: exact same rule ID with identical body, or cross-reference-only body change.
  for (const rule of oldParsed.rules) {
    const idKey = rule.id.toLowerCase()
    const next = newParsed.byId.get(idKey)
    if (!next) continue
    const oldBody = stripRuleId(rule)
    const newBody = stripRuleId(next)
    if (oldBody === newBody) {
      unchangedIds.add(idKey)
    } else if (normalizeCrossRefs(oldBody) === normalizeCrossRefs(newBody)) {
      crossRefOnlyIds.add(idKey)
      crossRefOnly.push({ id: next.id, section: sectionOf(next.id) })
    }
  }

  // Pass 2: pure renumbering across ANY section (handles whole-section shifts like 713..733 -> 714..734
  // as well as intra-section shifts like 701.65 -> 701.66), matching on exact body first, then cross-ref-normalized body.
  const renumberedOldIds = new Set()
  const renumberedNewIds = new Set()
  const renumbered = []

  const matchRenumbered = (keyFn) => {
    const oldByKey = new Map()
    const newByKey = new Map()
    for (const rule of oldParsed.rules) {
      const idKey = rule.id.toLowerCase()
      if (unchangedIds.has(idKey) || crossRefOnlyIds.has(idKey) || renumberedOldIds.has(idKey)) continue
      const k = keyFn(rule)
      const list = oldByKey.get(k) ?? []
      list.push(rule.id)
      oldByKey.set(k, list)
    }
    for (const rule of newParsed.rules) {
      const idKey = rule.id.toLowerCase()
      if (unchangedIds.has(idKey) || crossRefOnlyIds.has(idKey) || renumberedNewIds.has(idKey)) continue
      const k = keyFn(rule)
      const list = newByKey.get(k) ?? []
      list.push(rule.id)
      newByKey.set(k, list)
    }
    for (const [k, oldIds] of oldByKey) {
      const newIds = newByKey.get(k)
      if (!newIds) continue
      const pairCount = Math.min(oldIds.length, newIds.length)
      for (let i = 0; i < pairCount; i += 1) {
        renumberedOldIds.add(oldIds[i].toLowerCase())
        renumberedNewIds.add(newIds[i].toLowerCase())
        renumbered.push({ from: oldIds[i], to: newIds[i], section: sectionOf(newIds[i]) })
      }
    }
  }

  matchRenumbered((r) => stripRuleId(r))
  matchRenumbered((r) => normalizeCrossRefs(stripRuleId(r)))

  const added = []
  const removed = []
  const modified = []

  const allOldSubstantive = oldParsed.rules.filter((r) => {
    const k = r.id.toLowerCase()
    return !unchangedIds.has(k) && !crossRefOnlyIds.has(k) && !renumberedOldIds.has(k)
  })
  const allNewSubstantive = newParsed.rules.filter((r) => {
    const k = r.id.toLowerCase()
    return !unchangedIds.has(k) && !crossRefOnlyIds.has(k) && !renumberedNewIds.has(k)
  })

  const newSubById = new Map(allNewSubstantive.map((r) => [r.id.toLowerCase(), r]))
  const oldSubById = new Map(allOldSubstantive.map((r) => [r.id.toLowerCase(), r]))

  for (const oldRule of allOldSubstantive) {
    const idKey = oldRule.id.toLowerCase()
    const newRule = newSubById.get(idKey)
    if (newRule) {
      modified.push({
        id: newRule.id,
        section: sectionOf(newRule.id),
        oldText: stripRuleId(oldRule),
        newText: stripRuleId(newRule),
      })
    } else {
      removed.push({
        id: oldRule.id,
        section: sectionOf(oldRule.id),
        text: stripRuleId(oldRule),
      })
    }
  }

  for (const newRule of allNewSubstantive) {
    if (!oldSubById.has(newRule.id.toLowerCase())) {
      added.push({
        id: newRule.id,
        section: sectionOf(newRule.id),
        text: stripRuleId(newRule),
      })
    }
  }

  // Glossary diff (also filter cross-ref-only glossary edits separately)
  const oldGlossary = new Map(oldParsed.glossary.map((g) => [g.term.toLowerCase(), g]))
  const newGlossary = new Map(newParsed.glossary.map((g) => [g.term.toLowerCase(), g]))
  const glossaryAdded = []
  const glossaryRemoved = []
  const glossaryModified = []
  let glossaryCrossRefOnly = 0

  for (const [key, entry] of newGlossary) {
    const prev = oldGlossary.get(key)
    const cleanNew = entry.definition.replace(/\s+/g, ' ').trim()
    if (!prev) {
      glossaryAdded.push(entry)
    } else {
      const cleanOld = prev.definition.replace(/\s+/g, ' ').trim()
      if (cleanOld === cleanNew) continue
      if (normalizeCrossRefs(cleanOld) === normalizeCrossRefs(cleanNew)) {
        glossaryCrossRefOnly += 1
      } else {
        glossaryModified.push({ term: entry.term, oldDefinition: prev.definition, newDefinition: entry.definition })
      }
    }
  }
  for (const [key, entry] of oldGlossary) {
    if (!newGlossary.has(key)) glossaryRemoved.push(entry)
  }

  // Group substantive changes by 3-digit section
  const sectionMap = new Map()
  const ensureSection = (sec) => {
    if (!sectionMap.has(sec)) {
      const title = newTitles.get(sec) ?? oldTitles.get(sec) ?? `${sec}.`
      sectionMap.set(sec, {
        section: sec,
        title,
        impactHint: impactHintFor(sec, title),
        added: [],
        removed: [],
        modified: [],
      })
    }
    return sectionMap.get(sec)
  }
  for (const entry of added) ensureSection(entry.section).added.push(entry)
  for (const entry of removed) ensureSection(entry.section).removed.push(entry)
  for (const entry of modified) ensureSection(entry.section).modified.push(entry)

  const sections = [...sectionMap.values()].sort((a, b) => a.section.localeCompare(b.section))

  return {
    oldEffective: oldParsed.effectiveLine,
    newEffective: newParsed.effectiveLine,
    totals: {
      oldRules: oldParsed.rules.length,
      newRules: newParsed.rules.length,
      added: added.length,
      removed: removed.length,
      modified: modified.length,
      renumbered: renumbered.length,
      crossRefOnly: crossRefOnly.length,
      glossaryAdded: glossaryAdded.length,
      glossaryRemoved: glossaryRemoved.length,
      glossaryModified: glossaryModified.length,
      glossaryCrossRefOnly,
    },
    sections,
    renumbered,
    crossRefOnly,
    glossary: {
      added: glossaryAdded,
      removed: glossaryRemoved,
      modified: glossaryModified,
    },
  }
}

function truncate(text, max = 320) {
  const clean = String(text ?? '').replace(/\s+/g, ' ').trim()
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean
}

// Show a window around the first differing character so edits at the end of a long rule are visible.
function diffWindow(oldStr, newStr, radius = 140) {
  const a = String(oldStr ?? '').replace(/\s+/g, ' ').trim()
  const b = String(newStr ?? '').replace(/\s+/g, ' ').trim()
  if (a.length <= radius * 2 && b.length <= radius * 2) return { before: a, after: b }
  let prefix = 0
  const maxPrefix = Math.min(a.length, b.length)
  while (prefix < maxPrefix && a[prefix] === b[prefix]) prefix += 1
  const start = Math.max(0, prefix - 60)
  const slice = (s) => {
    const head = start > 0 ? '…' : ''
    const body = s.slice(start, start + radius * 2)
    const tail = start + radius * 2 < s.length ? '…' : ''
    return `${head}${body}${tail}`
  }
  return { before: slice(a), after: slice(b) }
}

export function formatCompRulesDiffMarkdown(diff, { maxPerSection = 40 } = {}) {
  const t = diff.totals
  const lines = [
    '# Comprehensive Rules Diff Report',
    '',
    `- **Previous:** ${diff.oldEffective || '(unknown)'}`,
    `- **Updated:** ${diff.newEffective || '(unknown)'}`,
    `- **Rules:** ${t.oldRules} -> ${t.newRules} (**+${t.added}** added, **-${t.removed}** removed, **~${t.modified}** modified; ignored ${t.renumbered} renumbered, ${t.crossRefOnly} cross-ref-only)`,
    `- **Glossary:** **+${t.glossaryAdded}** added, **-${t.glossaryRemoved}** removed, **~${t.glossaryModified}** modified (ignored ${t.glossaryCrossRefOnly} cross-ref-only)`,
    '',
  ]

  if (t.added === 0 && t.removed === 0 && t.modified === 0
    && t.glossaryAdded === 0 && t.glossaryRemoved === 0 && t.glossaryModified === 0) {
    lines.push('No substantive rule or glossary changes detected.')
    return `${lines.join('\n')}\n`
  }

  const flaggedSections = diff.sections.filter((s) => s.impactHint)
  if (flaggedSections.length > 0) {
    lines.push('## Engine-Impact Review Checklist', '')
    lines.push('Inspect every changed section below against `server/` and `src/` before implementing new cards:', '')
    for (const sec of flaggedSections) {
      lines.push(`- [ ] **${sec.title}** (+${sec.added.length} / -${sec.removed.length} / ~${sec.modified.length}) — ${sec.impactHint}`)
    }
    lines.push('')
  }

  lines.push('## Changed Sections', '')
  for (const sec of diff.sections) {
    lines.push(`### ${sec.title} (+${sec.added.length} / -${sec.removed.length} / ~${sec.modified.length})`)
    if (sec.impactHint) lines.push(`> Engine area: ${sec.impactHint}`)
    lines.push('')
    let shown = 0
    for (const item of sec.added) {
      if (shown++ >= maxPerSection) break
      lines.push(`- **ADDED \`${item.id}\`:** ${truncate(item.text)}`)
    }
    for (const item of sec.modified) {
      if (shown++ >= maxPerSection) break
      const { before, after } = diffWindow(item.oldText, item.newText)
      lines.push(`- **MODIFIED \`${item.id}\`:**`)
      lines.push(`  - Before: ${before}`)
      lines.push(`  - After: ${after}`)
    }
    for (const item of sec.removed) {
      if (shown++ >= maxPerSection) break
      lines.push(`- **REMOVED \`${item.id}\`:** ${truncate(item.text)}`)
    }
    const total = sec.added.length + sec.modified.length + sec.removed.length
    if (total > maxPerSection) {
      lines.push(`- _…and ${total - maxPerSection} more changes in section ${sec.section}._`)
    }
    lines.push('')
  }

  if (t.glossaryAdded + t.glossaryRemoved + t.glossaryModified > 0) {
    lines.push('## Glossary Changes', '')
    for (const entry of diff.glossary.added) {
      lines.push(`- **ADDED \`${entry.term}\`:** ${truncate(entry.definition)}`)
    }
    for (const entry of diff.glossary.modified) {
      const { before, after } = diffWindow(entry.oldDefinition, entry.newDefinition)
      lines.push(`- **MODIFIED \`${entry.term}\`:**`)
      lines.push(`  - Before: ${before}`)
      lines.push(`  - After: ${after}`)
    }
    for (const entry of diff.glossary.removed) {
      lines.push(`- **REMOVED \`${entry.term}\`:** ${truncate(entry.definition)}`)
    }
    lines.push('')
  }

  return `${lines.join('\n')}\n`
}

function readGitFile(ref, relPath) {
  const result = spawnSync('git', ['show', `${ref}:${relPath}`], {
    cwd: process.cwd(),
    encoding: 'utf8',
    maxBuffer: 20 * 1024 * 1024,
  })
  if (result.status !== 0) {
    throw new Error(`git show ${ref}:${relPath} failed: ${result.stderr?.trim() || `exit ${result.status}`}`)
  }
  return result.stdout
}

function main() {
  const argv = process.argv.slice(2)
  const asJson = argv.includes('--json')
  const outIdx = argv.indexOf('--out')
  let outPath = null
  if (outIdx >= 0) {
    const candidate = argv[outIdx + 1]
    if (!candidate || !candidate.trim() || candidate.startsWith('--')) {
      console.error('Error: --out requires a non-empty file path argument.')
      process.exit(1)
    }
    outPath = candidate
  }
  const gitIdx = argv.indexOf('--git')

  let oldText
  let newText
  if (gitIdx >= 0) {
    const ref = argv[gitIdx + 1] && !argv[gitIdx + 1].startsWith('--') ? argv[gitIdx + 1] : 'HEAD'
    oldText = readGitFile(ref, 'docs/reference/MagicCompRules.txt')
    newText = readFileSync(DEFAULT_CR_PATH, 'utf8')
  } else {
    const files = argv.filter((arg, idx) => !arg.startsWith('--') && idx !== outIdx + 1)
    if (files.length !== 2) {
      console.error('Usage: node scripts/cr-diff.mjs <old.txt> <new.txt> [--json] [--out <file.md>]')
      console.error('   or: node scripts/cr-diff.mjs --git [ref] [--json] [--out <file.md>]')
      process.exit(1)
    }
    oldText = readFileSync(resolve(files[0]), 'utf8')
    newText = readFileSync(resolve(files[1]), 'utf8')
  }

  const diff = diffCompRules(oldText, newText)
  const output = asJson ? `${JSON.stringify(diff, null, 2)}\n` : formatCompRulesDiffMarkdown(diff)
  if (outPath) {
    const resolvedOut = resolve(outPath)
    mkdirSync(dirname(resolvedOut), { recursive: true })
    writeFileSync(resolvedOut, output, 'utf8')
    console.log(`Wrote CR diff report to ${resolvedOut}`)
  } else {
    process.stdout.write(output)
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main()
}
