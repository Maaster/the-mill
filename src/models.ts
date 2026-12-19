// Thin compatibility re-export barrel for shared and frontend UI types.
import { COLORED_MANA, MANA_COLOR_LABELS, MANA_SYMBOL } from '../shared/mana-cost.ts'

export type * from '../shared/types/index.ts'
export type * from './types/ui.ts'

export const manaColors = COLORED_MANA.map((id) => ({
  id,
  symbol: MANA_SYMBOL[id],
  label: MANA_COLOR_LABELS[id],
})) as readonly { id: (typeof COLORED_MANA)[number]; symbol: string; label: string }[]
