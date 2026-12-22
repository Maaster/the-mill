// Pure mana cost & symbol helpers shared between client UI and server rules/AI.

export const COLORED_MANA = ['white', 'blue', 'black', 'red', 'green'] as const
export const ALL_MANA_COLORS = ['white', 'blue', 'black', 'red', 'green', 'colorless'] as const
export const MANA_COLORS = ALL_MANA_COLORS

export type ColoredMana = (typeof COLORED_MANA)[number]
export type ManaColor = (typeof ALL_MANA_COLORS)[number]

export const MANA_SYMBOL: Readonly<Record<ManaColor, string>> = Object.freeze({
  white: 'W',
  blue: 'U',
  black: 'B',
  red: 'R',
  green: 'G',
  colorless: 'C',
})

export const MANA_SYMBOL_BY_COLOR = MANA_SYMBOL

export const COLORED_MANA_SYMBOL_BY_COLOR: Readonly<Record<ColoredMana, string>> = Object.freeze({
  white: 'W',
  blue: 'U',
  black: 'B',
  red: 'R',
  green: 'G',
})

export const MANA_COLOR_LABELS: Readonly<Record<ManaColor, string>> = Object.freeze({
  white: 'White',
  blue: 'Blue',
  black: 'Black',
  red: 'Red',
  green: 'Green',
  colorless: 'Colorless',
})

export const MANA_COLOR_BY_SYMBOL: Readonly<Record<string, ManaColor>> = Object.freeze({
  W: 'white',
  U: 'blue',
  B: 'black',
  R: 'red',
  G: 'green',
  C: 'colorless',
})

export const MANA_SYMBOL_WITH_SNOW_BY_SYMBOL: Readonly<Record<string, ManaColor | 'snow'>> = Object.freeze({
  ...MANA_COLOR_BY_SYMBOL,
  S: 'snow',
})

export function createEmptyManaCounters(): Record<ManaColor, number> {
  return {
    white: 0,
    blue: 0,
    black: 0,
    red: 0,
    green: 0,
    colorless: 0,
  }
}

export const MANA_SYMBOL_LABELS: Readonly<Record<string, string>> = Object.freeze({
  W: 'White',
  U: 'Blue',
  B: 'Black',
  R: 'Red',
  G: 'Green',
  C: 'Colorless',
})

export type ManaCostLike = Partial<Record<'generic' | ManaColor | 'snow' | 'life', number>> & {
  hybrid?: readonly (readonly string[])[]
}

function manaSymbolOf(color: string): string {
  return MANA_SYMBOL[color as ManaColor] ?? color
}

export function isValidManaCost(cost: ManaCostLike | Record<string, unknown> | null | undefined): boolean {
  if (!cost || typeof cost !== 'object' || Array.isArray(cost)) return false
  return Object.keys(cost).length > 0
    && Object.values(cost).every((amount) =>
      amount === undefined
      || Array.isArray(amount)
      || (typeof amount === 'number' && Number.isSafeInteger(amount) && amount >= 0 && amount <= 999))
}

export function formatManaBundleSymbols(colors: readonly ManaColor[]): string {
  return colors.map((c) => `{${MANA_SYMBOL[c]}}`).join('')
}

// Formats a needed mana cost in standard order: {generic}{S}{W}{U}{B}{R}{G}{C}, or "{0}" when empty.
export function formatNeededManaCost(cost: ManaCostLike): string {
  const parts: string[] = []
  const generic = cost.generic ?? 0
  if (generic > 0) parts.push(`{${generic}}`)
  const snow = cost.snow ?? 0
  for (let i = 0; i < snow; i++) parts.push('{S}')
  for (const color of ALL_MANA_COLORS) {
    const count = cost[color] ?? 0
    for (let i = 0; i < count; i++) parts.push(`{${MANA_SYMBOL[color]}}`)
  }
  return parts.length > 0 ? parts.join('') : '{0}'
}

// A mana cost as text: {W}{W}{R/G}{3}. A cost with nothing to pay is "no mana".
export function manaCostText(cost: ManaCostLike | undefined): string {
  if (!cost) return ''
  const symbols: string[] = []
  for (const color of ALL_MANA_COLORS) {
    const symbol = MANA_SYMBOL[color]
    for (let count = 0; count < (cost[color] ?? 0); count += 1) symbols.push(`{${symbol}}`)
  }
  for (const pair of cost.hybrid ?? []) symbols.push(`{${pair.map(manaSymbolOf).join('/')}}`)
  for (let count = 0; count < (cost.snow ?? 0); count += 1) symbols.push('{S}')
  if ((cost.generic ?? 0) > 0) symbols.push(`{${cost.generic}}`)
  return symbols.join('') || 'no mana'
}

// Formats a land-activation mana cost record (e.g. { generic: 1, white: 1 } -> "{1}{W}").
export function formatManaCostEntries(cost: Partial<Record<ManaColor | 'generic', number>>): string {
  return Object.entries(cost).flatMap(([color, amount]) => {
    const count = amount ?? 0
    if (count <= 0) return []
    const symbol = color === 'generic'
      ? String(count)
      : manaSymbolOf(color)
    return Array.from({ length: color === 'generic' ? 1 : count }, () => `{${symbol}}`)
  }).join('')
}
