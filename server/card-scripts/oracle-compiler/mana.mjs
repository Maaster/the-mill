// Clean-room mana cost parser for Scryfall Oracle mana symbol strings.
// Strictly derived from MTG Comprehensive Rules (107.4) and native engine schema.

import {
  COLORED_MANA_SYMBOL_BY_COLOR as COLOR_WORD_TO_LETTER,
  MANA_SYMBOL_WITH_SNOW_BY_SYMBOL as MANA_SYMBOL_TO_COLOR,
} from '../../../shared/mana-cost.ts'

export { COLOR_WORD_TO_LETTER, MANA_SYMBOL_TO_COLOR }

/**
 * Parse a spell or permanent casting mana cost string such as "{2}{W}{U}",
 * "{X}{R}", "{W/U}{2/B}", "{G/P}", or "" (no mana cost).
 * Returns null if any symbol is unsupported.
 */
export function parseSpellManaCost(manaString, { allowNoManaCost = false } = {}) {
  const raw = String(manaString ?? '').trim()
  if (raw === '') {
    if (!allowNoManaCost) return null
    return { manaCost: { generic: 0 }, noManaCost: true }
  }
  const stripped = raw.replace(/\{[^}]+\}/g, '')
  if (stripped.trim() !== '') return null

  const symbols = [...raw.matchAll(/\{([^}]+)\}/g)].map((m) => m[1])
  if (symbols.length === 0) return null

  const manaCost = { generic: 0 }
  const hybridMana = []
  const phyrexianMana = {}
  let xCount = 0

  for (const sym of symbols) {
    if (/^\d+$/.test(sym)) {
      const n = Number(sym)
      if (!Number.isSafeInteger(n) || n < 0 || n > 100) return null
      manaCost.generic += n
      continue
    }
    if (MANA_SYMBOL_TO_COLOR[sym]) {
      const key = MANA_SYMBOL_TO_COLOR[sym]
      manaCost[key] = (manaCost[key] ?? 0) + 1
      continue
    }
    if (sym === 'X') {
      xCount += 1
      continue
    }
    // Single-color Phyrexian: {W/P}, {U/P}, {B/P}, {R/P}, {G/P}
    const phyMatch = /^([WUBRG])\/P$/.exec(sym)
    if (phyMatch) {
      const color = MANA_SYMBOL_TO_COLOR[phyMatch[1]]
      manaCost[color] = (manaCost[color] ?? 0) + 1
      phyrexianMana[color] = (phyrexianMana[color] ?? 0) + 1
      continue
    }
    // Hybrid Phyrexian: {G/W/P}, etc.
    const hybPhyMatch = /^([WUBRG])\/([WUBRG])\/P$/.exec(sym)
    if (hybPhyMatch) {
      const c1 = MANA_SYMBOL_TO_COLOR[hybPhyMatch[1]]
      const c2 = MANA_SYMBOL_TO_COLOR[hybPhyMatch[2]]
      if (c1 === c2) return null
      hybridMana.push({ options: [c1, c2], phyrexian: true })
      continue
    }
    // Two-color or colorless hybrid: {W/U}, {C/W}, etc.
    const hybMatch = /^([WUBRGC])\/([WUBRGC])$/.exec(sym)
    if (hybMatch) {
      const c1 = MANA_SYMBOL_TO_COLOR[hybMatch[1]]
      const c2 = MANA_SYMBOL_TO_COLOR[hybMatch[2]]
      if (c1 === c2) return null
      hybridMana.push({ options: [c1, c2] })
      continue
    }
    // Twobrid: {2/W}, {2/U}, etc.
    const twoMatch = /^2\/([WUBRG])$/.exec(sym)
    if (twoMatch) {
      const color = MANA_SYMBOL_TO_COLOR[twoMatch[1]]
      hybridMana.push({ options: [color], genericAmount: 2 })
      continue
    }
    return null
  }

  if (Object.keys(manaCost).length === 0) manaCost.generic = 0
  if (xCount > 2) return null
  if (hybridMana.length > 10) return null

  const result = { manaCost }
  if (hybridMana.length > 0) result.hybridMana = hybridMana
  if (Object.keys(phyrexianMana).length > 0) result.phyrexianMana = phyrexianMana
  if (xCount >= 1) result.variableManaCost = true
  if (xCount === 2) result.variableManaCostMultiplier = 2
  return result
}

/**
 * Parse a plain mana cost string (no X, no hybrid, no Phyrexian).
 * Returns `{ generic?, white?, blue?, black?, red?, green?, colorless?, snow? }` or null.
 */
export function parsePlainManaCost(manaString) {
  const parsed = parseSpellManaCost(manaString, { allowNoManaCost: false })
  if (!parsed || parsed.hybridMana || parsed.phyrexianMana || parsed.variableManaCost || parsed.noManaCost) {
    return null
  }
  return parsed.manaCost
}

/**
 * Parse a mana cost that may include {X} (for keyword costs like Morph {X}{G}, Foretell {X}{R}, etc.).
 */
export function parseManaCostWithOptionalX(manaString) {
  const parsed = parseSpellManaCost(manaString, { allowNoManaCost: false })
  if (!parsed || parsed.hybridMana || parsed.phyrexianMana || parsed.noManaCost) return null
  return {
    manaCost: parsed.manaCost,
    hasX: parsed.variableManaCost === true,
    xMultiplier: parsed.variableManaCostMultiplier,
  }
}

/**
 * Parse an activated-ability mana cost segment (may include plain mana, {X}, hybrid pairs, Phyrexian).
 */
export function parseActivatedManaCost(manaString) {
  const raw = String(manaString ?? '').trim()
  if (raw === '' || raw.replace(/\{[^}]+\}/g, '').trim() !== '') return null
  const symbols = [...raw.matchAll(/\{([^}]+)\}/g)].map((m) => m[1])
  if (symbols.length === 0) return null

  const manaCost = { generic: 0 }
  const hybridMana = []
  const phyrexianMana = []
  let xCount = 0

  for (const sym of symbols) {
    if (/^\d+$/.test(sym)) {
      const n = Number(sym)
      if (!Number.isSafeInteger(n) || n < 0 || n > 100) return null
      manaCost.generic += n
      continue
    }
    if (MANA_SYMBOL_TO_COLOR[sym]) {
      const key = MANA_SYMBOL_TO_COLOR[sym]
      manaCost[key] = (manaCost[key] ?? 0) + 1
      continue
    }
    if (sym === 'X') {
      xCount += 1
      continue
    }
    const phyMatch = /^([WUBRG])\/P$/.exec(sym)
    if (phyMatch) {
      phyrexianMana.push(MANA_SYMBOL_TO_COLOR[phyMatch[1]])
      continue
    }
    const hybMatch = /^([WUBRG])\/([WUBRG])$/.exec(sym)
    if (hybMatch) {
      const c1 = MANA_SYMBOL_TO_COLOR[hybMatch[1]]
      const c2 = MANA_SYMBOL_TO_COLOR[hybMatch[2]]
      if (c1 === c2) return null
      hybridMana.push([c1, c2])
      continue
    }
    const twoMatch = /^2\/([WUBRG])$/.exec(sym)
    if (twoMatch) {
      hybridMana.push(['generic2', MANA_SYMBOL_TO_COLOR[twoMatch[1]]])
      continue
    }
    return null
  }

  if (xCount > 2) return null
  if (hybridMana.length > 0 && phyrexianMana.length > 0) return null
  if (hybridMana.length > 6 || phyrexianMana.length > 4) return null
  if (Object.keys(manaCost).length === 0) manaCost.generic = 0

  const result = { manaCost }
  if (xCount >= 1) result.manaX = true
  if (xCount === 2) result.xMultiplier = 2
  if (hybridMana.length > 0) result.hybridMana = hybridMana
  if (phyrexianMana.length > 0) result.phyrexianMana = phyrexianMana
  return result
}

const NUMBER_WORDS = Object.freeze({
  a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5,
  six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15,
  sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20,
})

export function parseSmallInt(token, { min = 0, max = 100 } = {}) {
  const lower = String(token ?? '').trim().toLocaleLowerCase('en')
  const val = Object.hasOwn(NUMBER_WORDS, lower) ? NUMBER_WORDS[lower]
    : /^\d+$/.test(lower) ? Number(lower) : null
  if (val === null || !Number.isSafeInteger(val) || val < min || val > max) return null
  return val
}
