// Comprehensive Rules domain effect operations: triggers-events.

import { getRuntimeArray } from '../../../rules-state.mjs'
import { adjustPermanentCounter, getCounterAmount } from '../../../rules-state/rules-counters.mjs'
import { string } from '../../schema.mjs'
import { defineOp } from '../define.mjs'
import { randomUUID } from 'node:crypto'

export const tickErtaiDelay = defineOp({
  op: 'tickErtaiDelay',
  fields: {
    cardId: string({ maxLength: 64 }),
  },
  execute(ctx, step) {
    const owner = ctx.seats.find((s) => (s.exileCards ?? []).some((c) => c.id === step.cardId))
    if (!owner) return undefined
    const card = owner.exileCards.find((c) => c.id === step.cardId)
    if (!card || !card.ertaisMeddlingDelay) return undefined
    const before = getCounterAmount(card, 'delay')
    if (before <= 0) return undefined
    adjustPermanentCounter(card, 'delay', -1)
    const remaining = getCounterAmount(card, 'delay')
    ctx.events.push({ type: 'counter-removed', seatId: owner.id, cardId: card.id, counterType: 'delay', amount: 1 })
    if (remaining > 0) {
      // Re-arm for next upkeep of that player.
      getRuntimeArray(ctx.turnState, 'delayedTriggers').push({
        id: randomUUID(),
        controllerSeatId: card.ertaisMeddlingDelay.controllerSeatId,
        sourceCardId: card.id,
        sourceName: card.name ?? "Ertai's Meddling",
        label: `At the beginning of your upkeep, remove a delay counter from ${card.name ?? 'the exiled card'}.`,
        when: { events: ['turn-upkeep-begins'], seatId: card.ertaisMeddlingDelay.controllerSeatId },
        createdTurnNumber: ctx.turnState.turnNumber,
        program: [{ op: 'tickErtaiDelay', cardId: card.id }],
        bindings: {},
      })
      return undefined
    }
    // 0 delay counters: put onto the stack as a copy of the original spell.
    const meta = card.ertaisMeddlingDelay
    delete card.ertaisMeddlingDelay
    const idx = owner.exileCards.indexOf(card)
    if (idx >= 0) {
      owner.exileCards.splice(idx, 1)
      owner.exileCount = owner.exileCards.length
    }
    const stack = getRuntimeArray(ctx.turnState, 'stack')
    const restored = {
      id: randomUUID(),
      kind: 'spell',
      spellCopy: true,
      controllerSeatId: meta.controllerSeatId,
      ownerSeatId: meta.ownerSeatId,
      sourceCardId: card.id,
      cardSnapshot: structuredClone(card),
      label: meta.originalSpell.label ?? card.name,
      ...(meta.originalSpell.permanentType ? { permanentType: meta.originalSpell.permanentType } : {}),
      ...(meta.originalSpell.xValue !== undefined ? { xValue: meta.originalSpell.xValue } : {}),
      ...(meta.originalSpell.modeIndices ? { modeIndices: [...meta.originalSpell.modeIndices] } : {}),
      targets: structuredClone(meta.originalSpell.targets ?? []),
      instructions: structuredClone(meta.originalSpell.instructions ?? []),
    }
    stack.push(restored)
    ctx.events.push({ type: 'spell-copied', stackObjectId: restored.id, sourceCardId: card.id, seatId: meta.controllerSeatId })
    return undefined
  },
  describe: () => 'remove a delay counter and recast the delayed spell copy when 0 remain',
})

export const TRIGGERS_DELAY_OPS = [
  tickErtaiDelay,
]
