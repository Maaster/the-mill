import { getCardRuleDefinition, getCardRuleStatics } from '../../server/card-rules.mjs'

// A card's rule definition with its rule-modifying statics as `name: true`,
// for tests that assert what a card's definition holds in one object.
export function ruleDefinitionWithStatics(card: any): any {
  const rule = getCardRuleDefinition(card)
  const statics = getCardRuleStatics(card)
  if (statics.length === 0) return rule
  return { ...(rule ?? {}), ...Object.fromEntries(statics.map((name: string) => [name, true])) }
}
