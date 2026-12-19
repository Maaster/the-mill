// Comprehensive Rules domain effect operations: monarch-dungeon-ring.

import { deriveCardCharacteristics } from '../../../rules-characteristics.mjs'
import { noteLinkedControl } from '../../../rules-state/control-effects.mjs'
import { OBJECT_SET, PLAYER_REF, resolveObjects, resolvePlayer } from '../../refs.mjs'
import { adaptP64fDecision, defineAdaptedOp, normalizeP64fAnswer } from './op-context-helpers.mjs'
import { lookupCardAcrossZones } from './op-zone-helpers.mjs'

// ---------------------------------------------------------------------------
// 24. Garland, Royal Kidnapper (#49): gain control while opponent is monarch
// ---------------------------------------------------------------------------
const p64fGainControlWhileMonarch = defineAdaptedOp({
  op: 'p64fGainControlWhileMonarch',
  fields: {
    monarchPlayer: PLAYER_REF,
    objects: OBJECT_SET,
  },
  execute(ctx, step) {
    const monarch = resolvePlayer(ctx, step.monarchPlayer)
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!monarch || !controller) return undefined
    // CR 611.2b: if that player is no longer the monarch on resolution, control doesn't change.
    if (ctx.turnState.monarchSeatId !== monarch.id) return undefined
    for (const { card, seat } of resolveObjects(ctx, step.objects)) {
      if (seat.id !== controller.id
        && deriveCardCharacteristics(card, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState).cantChangeControl === true) {
        continue
      }
      noteLinkedControl(card, seat.id, controller.id, ctx.stackObject.sourceCardId, {
        controlLinkedWhileMonarchSeatId: monarch.id,
      })
      if (seat.id !== controller.id) {
        const idx = (seat.battlefieldCards ?? []).findIndex((c) => c.id === card.id)
        if (idx !== -1) seat.battlefieldCards.splice(idx, 1)
        seat.battlefieldCount = (seat.battlefieldCards ?? []).length
        controller.battlefieldCards ??= []
        controller.battlefieldCards.push(card)
        controller.battlefieldCount = controller.battlefieldCards.length
        if (Array.isArray(ctx.turnState.attackers)) {
          ctx.turnState.attackers = ctx.turnState.attackers.filter((a) => a.cardId !== card.id)
        }
        if (Array.isArray(ctx.turnState.blockers)) {
          ctx.turnState.blockers = ctx.turnState.blockers.filter((b) => b.cardId !== card.id && b.attackerId !== card.id)
        }
        ctx.events.push({ type: 'permanent-control-changed', cardId: card.id, previousSeatId: seat.id, seatId: controller.id })
      }
    }
    return undefined
  },
  describe: () => 'gain control of permanent for as long as target opponent is the monarch',
})

export const MONARCH_DUNGEON_RING_OPS = [
  p64fGainControlWhileMonarch,
]
