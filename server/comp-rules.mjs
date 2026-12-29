// Offline Comprehensive Rules index backed by `docs/reference/MagicCompRules.txt`.
// Shared between the CLI (`scripts/cr-lookup.mjs`) and the Rules Judge server (`server/judge/`).

import { existsSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const serverDir = dirname(fileURLToPath(import.meta.url))
export const DEFAULT_CR_PATH = resolve(serverDir, '../docs/reference/MagicCompRules.txt')

export function resolveDefaultCrPath({ dataDir = null, env = process.env } = {}) {
  const configured = typeof env?.CR_PATH === 'string' ? env.CR_PATH.trim() : ''
  if (configured) return resolve(configured)
  if (dataDir) {
    const dataCrPath = resolve(dataDir, 'MagicCompRules.txt')
    if (existsSync(dataCrPath)) return dataCrPath
    if (existsSync(DEFAULT_CR_PATH)) return DEFAULT_CR_PATH
    return dataCrPath
  }
  if (existsSync(DEFAULT_CR_PATH)) return DEFAULT_CR_PATH
  const localDataCr = resolve(serverDir, '../data/MagicCompRules.txt')
  return existsSync(localDataCr) ? localDataCr : DEFAULT_CR_PATH
}

let cachedIndex = null
let cachedPath = null

export function parseCompRulesText(rawText) {
  const raw = String(rawText ?? '').replace(/\r\n/g, '\n').replace(/\r/g, '\n')
  const lines = raw.split('\n')

  const effectiveLine = lines.find((l) => /These rules are effective as of/i.test(l)) ?? ''
  // Locate the second "Glossary" heading (first is in Table of Contents)
  const glossaryIndices = []
  const creditsIndices = []
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim()
    if (trimmed === 'Glossary') glossaryIndices.push(i)
    else if (trimmed === 'Credits') creditsIndices.push(i)
  }
  const glossaryStart = glossaryIndices.length >= 2 ? glossaryIndices[glossaryIndices.length - 1] : lines.length
  const creditsStart = creditsIndices.length >= 2 ? creditsIndices[creditsIndices.length - 1] : lines.length

  // Locate body start: second occurrence of "1. Game Concepts" or first "100.1."
  let bodyStart = lines.findIndex((l) => /^100\.1\.\s/.test(l))
  if (bodyStart > 0) {
    // Back up to the "100. General" heading
    for (let i = bodyStart - 1; i >= 0; i--) {
      if (/^100\.\s/.test(lines[i])) {
        bodyStart = i
        break
      }
    }
  } else {
    bodyStart = 0
  }

  // Parse rules & headings in body
  const rules = []
  const byId = new Map()
  const sections = []
  let current = null

  for (let i = bodyStart; i < glossaryStart; i++) {
    const line = lines[i]
    const trimmed = line.trim()
    if (!trimmed) {
      if (current) {
        rules.push(current)
        byId.set(current.id.toLowerCase(), current)
        current = null
      }
      continue
    }
    const ruleMatch = trimmed.match(/^(\d{3}(?:\.\d+[a-z]*)?)\.?\s+(.*)$/)
    if (ruleMatch && (/^\d{3}\.\s/.test(trimmed) || /^\d{3}\.\d+\.\s/.test(trimmed) || /^\d{3}\.\d+[a-z]+\s/.test(trimmed))) {
      if (current) {
        rules.push(current)
        byId.set(current.id.toLowerCase(), current)
      }
      current = { id: ruleMatch[1], text: trimmed }
      if (/^\d{3}$/.test(ruleMatch[1])) sections.push(current)
    } else if (/^\d\.\s+[A-Z]/.test(trimmed)) {
      if (current) {
        rules.push(current)
        byId.set(current.id.toLowerCase(), current)
        current = null
      }
      sections.push({ id: trimmed.split('.')[0], text: trimmed })
    } else if (current) {
      current.text += `\n${trimmed}`
    }
  }
  if (current) {
    rules.push(current)
    byId.set(current.id.toLowerCase(), current)
  }

  // Parse Glossary entries (term line followed by 1+ definition lines, separated by blank lines)
  const glossary = []
  let gTerm = null
  let gLines = []
  for (let i = glossaryStart + 1; i < creditsStart; i++) {
    const trimmed = lines[i].trim()
    if (!trimmed) {
      if (gTerm) {
        glossary.push({ term: gTerm, definition: gLines.join('\n') })
        gTerm = null
        gLines = []
      }
      continue
    }
    if (!gTerm) gTerm = trimmed
    else gLines.push(trimmed)
  }
  if (gTerm) glossary.push({ term: gTerm, definition: gLines.join('\n') })

  return { effectiveLine, rules, byId, sections, glossary }
}

export function isCompRulesAvailable(crPath = DEFAULT_CR_PATH) {
  return existsSync(crPath)
}

export function loadCompRules(crPath = DEFAULT_CR_PATH) {
  if (cachedIndex && cachedPath === crPath) return cachedIndex
  const raw = readFileSync(crPath, 'utf8')
  cachedPath = crPath
  cachedIndex = parseCompRulesText(raw)
  return cachedIndex
}

function normalizeRuleId(query) {
  return String(query ?? '')
    .trim()
    .replace(/^CR\s+/i, '')
    .replace(/\.$/, '')
    .toLowerCase()
}

export function lookupRuleById(query, crPath = DEFAULT_CR_PATH) {
  const clean = normalizeRuleId(query)
  if (!clean) return null
  const { byId } = loadCompRules(crPath)
  return byId.get(clean) ?? null
}

export function lookupRule(query, crPath = DEFAULT_CR_PATH) {
  const { rules, byId } = loadCompRules(crPath)
  const clean = normalizeRuleId(query)
  if (!clean) return []
  const exact = byId.get(clean)
  // If exact subrule (ends with letters, e.g. 603.3c or 702.19a), return just that rule.
  if (exact && /[a-z]+$/.test(clean)) return [exact]
  // Otherwise return exact + direct children (e.g. 603.3 -> 603.3, 603.3a...; 603 -> 603, 603.1...)
  const matches = []
  if (exact) matches.push(exact)
  const isSection = /^\d{3}$/.test(clean)
  const prefix = isSection ? `${clean}.` : clean
  for (const r of rules) {
    const id = r.id.toLowerCase()
    if (id === clean) continue
    if (isSection ? id.startsWith(prefix) : id.startsWith(prefix) && /^[a-z]+$/.test(id.slice(prefix.length))) {
      matches.push(r)
    }
  }
  return matches
}

export function searchRules(term, { limit = 15, crPath = DEFAULT_CR_PATH } = {}) {
  const { rules } = loadCompRules(crPath)
  const needle = String(term ?? '').trim().toLowerCase()
  if (!needle) return []
  const hits = []
  for (const r of rules) {
    if (r.text.toLowerCase().includes(needle)) {
      hits.push(r)
      if (hits.length >= limit) break
    }
  }
  return hits
}

export function lookupGlossary(term, { limit = 10, crPath = DEFAULT_CR_PATH } = {}) {
  const { glossary } = loadCompRules(crPath)
  const needle = String(term ?? '').trim().toLowerCase()
  if (!needle) return []
  const exact = glossary.filter((g) => g.term.toLowerCase() === needle)
  if (exact.length > 0) return exact
  const starts = glossary.filter((g) => g.term.toLowerCase().startsWith(needle))
  if (starts.length > 0) return starts.slice(0, limit)
  return glossary.filter((g) => g.term.toLowerCase().includes(needle) || g.definition.toLowerCase().includes(needle)).slice(0, limit)
}
