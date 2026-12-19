import { getBattlefieldTriggeredAbilities } from '../../server/card-rules.mjs'
import { flattenTrigger } from '../../server/engine/card-definition.mjs'

// The triggers on the battlefield with their fields flat (`eventType`,
// `filterX`, `requiresX`, `instructions`), for tests that assert what a trigger
// holds in that form. The rules code reads the schema form.
export function flatBattlefieldTriggers(...args: any[]): any[] {
  return (getBattlefieldTriggeredAbilities as any)(...args)
    .map((trigger: any) => (trigger?.event ? flattenTrigger(trigger) : trigger))
}
