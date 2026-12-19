import { registerCastingAndAbilityHandlers } from './casting-and-ability-handlers.mjs'
import { registerCombatAndPriorityHandlers } from './combat-and-priority-handlers.mjs'
import { registerPendingChoiceHandlers } from './pending-choice-handlers.mjs'
import { registerPregameAndVariantHandlers } from './pregame-and-variant-handlers.mjs'

export function registerRulesGameplayHandlers(socket, ctx) {
  registerCastingAndAbilityHandlers(socket, ctx)
  registerPregameAndVariantHandlers(socket, ctx)
  registerCombatAndPriorityHandlers(socket, ctx)
  registerPendingChoiceHandlers(socket, ctx)
}
