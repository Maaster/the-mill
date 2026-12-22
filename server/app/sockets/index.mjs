import { registerCastingAndAbilityHandlers } from './casting-and-ability-handlers.mjs'
import { registerCombatAndPriorityHandlers } from './combat-and-priority-handlers.mjs'
import { registerManualLibraryAndCounterHandlers } from './manual-library-and-counter-handlers.mjs'
import { registerManualPermanentHandlers } from './manual-permanent-handlers.mjs'
import { registerManualZoneMoveHandlers } from './manual-zone-move-handlers.mjs'
import { registerPendingChoiceHandlers } from './pending-choice-handlers.mjs'
import { registerPregameAndVariantHandlers } from './pregame-and-variant-handlers.mjs'
import { registerSessionAndDeckHandlers, respond } from './session-and-deck-handlers.mjs'

export { respond }

export function registerManualSandboxHandlers(socket, ctx) {
  registerManualLibraryAndCounterHandlers(socket, ctx)
  registerManualZoneMoveHandlers(socket, ctx)
  registerManualPermanentHandlers(socket, ctx)
}

export function registerTableSocketHandlers(socket, ctx) {
  registerSessionAndDeckHandlers(socket, ctx)
  registerCastingAndAbilityHandlers(socket, ctx)
  registerPregameAndVariantHandlers(socket, ctx)
  registerCombatAndPriorityHandlers(socket, ctx)
  registerPendingChoiceHandlers(socket, ctx)
  registerManualSandboxHandlers(socket, ctx)
}
