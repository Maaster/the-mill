// Recorded rules state that existing rules code reads: flags and turn
// numbers on permanents, graveyard cards, and players, and grants recorded
// for the controller. Handlers live by domain under ./marks/ so packages can
// inspect and edit smaller files without loading 5,600+ lines at once.

import { evaluateQuantity, QUANTITY } from '../quantities.mjs'
import { BINDING_NAME, OBJECT_SET, PLAYER_REF, resolveObjects, resolvePlayer } from '../refs.mjs'
import { json, literal, optional, string } from '../schema.mjs'
import { defineOp } from './define.mjs'
import { PERMANENT_MARKS } from './marks/permanent-marks.mjs'
import { PLAYER_MARKS } from './marks/player-marks.mjs'
import { CONTROLLER_GRANTS } from './marks/controller-grants.mjs'
import { PROCEDURE_MARKS } from './marks/procedure-marks.mjs'
import { LIBRARY_MARKS } from './marks/library-marks.mjs'
import { COPY_AND_IMPRINT_MARKS } from './marks/copy-and-imprint-marks.mjs'
import { KEYWORD_AND_TOKEN_MARKS } from './marks/keyword-and-token-marks.mjs'
import { EQUIPMENT_AND_CONTROL_MARKS } from './marks/equipment-and-control-marks.mjs'
import { GRAVEYARD_ZONE_MARKS } from './marks/graveyard-marks.mjs'
import { LINKED_EXILE_MARKS } from './marks/linked-exile-marks.mjs'
import { HAND_AND_ENTRY_MARKS } from './marks/hand-and-entry-marks.mjs'
export { libraryCardOntoBattlefield } from './marks/shared.mjs'

const GRAVEYARD_MARKS = {
  ...PROCEDURE_MARKS,
  ...LIBRARY_MARKS,
  ...COPY_AND_IMPRINT_MARKS,
  ...KEYWORD_AND_TOKEN_MARKS,
  ...EQUIPMENT_AND_CONTROL_MARKS,
  ...GRAVEYARD_ZONE_MARKS,
  ...LINKED_EXILE_MARKS,
  ...HAND_AND_ENTRY_MARKS,
}

export const MARKS = [
  ...Object.keys(PERMANENT_MARKS), ...Object.keys(PLAYER_MARKS),
  ...Object.keys(CONTROLLER_GRANTS), ...Object.keys(GRAVEYARD_MARKS),
]

export const mark = defineOp({
  op: 'mark',
  fields: {
    mark: literal(...MARKS),
    objects: optional(OBJECT_SET),
    player: optional(PLAYER_REF),
    card: optional(string({ maxLength: 64 })),
    // The card chosen earlier in the program ({ value } or { cardId } binding);
    // nothing happens when nothing was chosen.
    cardFrom: optional(BINDING_NAME),
    // Cards chosen earlier (a chooseObjects binding), passed as
    // data.selectedCardIds.
    cardsFrom: optional(BINDING_NAME),
    // Cards bound earlier, passed as data.cardIds.
    cardIdsFrom: optional(BINDING_NAME),
    amount: optional(QUANTITY),
    value: optional(string({ maxLength: 64 })),
    // Snapshot data the legacy instruction carried (a card snapshot, chosen ids).
    data: optional(json({ maxLength: 20000 })),
    // Data fields computed when the mark runs: { field: quantity }.
    dataQuantities: optional(json({ maxLength: 2000 })),
  },
  execute(ctx, rawStep) {
    let step = rawStep
    if (rawStep.dataQuantities && typeof rawStep.dataQuantities === 'object') {
      step = { ...step, data: { ...(step.data ?? {}), ...Object.fromEntries(Object.entries(rawStep.dataQuantities)
        .map(([field, quantity]) => [field, evaluateQuantity(ctx, quantity)])) } }
    }
    if (rawStep.cardFrom !== undefined) {
      // A single entry, or the first of a list (a chosen object).
      const bound = ctx.bindings?.[rawStep.cardFrom]
      const entry = Array.isArray(bound) ? bound[0] : bound
      const cardId = entry?.cardId ?? entry?.value
      if (typeof cardId !== 'string') {
        if (!(rawStep.mark === 'instructionCardChosen' && Number.isSafeInteger(entry?.seatId))) return undefined
      } else {
        step = { ...step, card: cardId }
      }
    }
    if (rawStep.cardsFrom !== undefined) {
      const bound = ctx.bindings?.[rawStep.cardsFrom]
      const entries = Array.isArray(bound) ? bound : bound ? [bound] : []
      step = { ...step, data: { ...(step.data ?? {}),
        selectedCardIds: entries.map((entry) => entry?.cardId).filter((id) => typeof id === 'string') } }
    }
    if (rawStep.cardIdsFrom !== undefined) {
      const bound = ctx.bindings?.[rawStep.cardIdsFrom]
      const entries = Array.isArray(bound) ? bound : bound ? [bound] : []
      step = { ...step, data: { ...(step.data ?? {}),
        cardIds: entries.map((entry) => entry?.cardId).filter((id) => typeof id === 'string') } }
    }
    if (PERMANENT_MARKS[step.mark]) {
      if (!step.objects) return 'The mark needs permanents.'
      for (const { card, seat } of resolveObjects(ctx, step.objects)) {
        const error = PERMANENT_MARKS[step.mark](ctx, card, step, seat)
        if (error) return error
      }
      return undefined
    }
    if (PLAYER_MARKS[step.mark]) {
      // A missing player fails only when the step names an error.
      const seat = resolvePlayer(ctx, step.player ?? 'you')
      if (!seat) return step.error
      return PLAYER_MARKS[step.mark](ctx, seat, step) ?? undefined
    }
    if (CONTROLLER_GRANTS[step.mark]) {
      CONTROLLER_GRANTS[step.mark](ctx, step)
      return undefined
    }
    return GRAVEYARD_MARKS[step.mark](ctx, step)
  },
  describe: (step) => `mark ${step.mark}`,
})
