import { AUTHORED_CARD_DEFINITIONS } from '../../server/card-scripts/authored/index.mjs'

const BY_NAME = new Map<string, any>(AUTHORED_CARD_DEFINITIONS.map((def: any) => [def.name, def]))

export function authoredByName(name: string): any {
  const def = BY_NAME.get(name)
  if (!def) throw new Error(`Missing authored card definition: ${name}`)
  return def
}

export function authoredByNames(names: readonly string[]): any[] {
  return names.map(authoredByName)
}
