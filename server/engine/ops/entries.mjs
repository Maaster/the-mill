// Permanent entries and copies moved from the legacy executors: an
// Equipment token copy, becoming a copy until end of turn, putting the source
// from hand onto the battlefield, returns from a graveyard, and milling with
// permission to play the milled cards.

import { millWithPlayPermissionForRules } from '../../rules-state/rules-mill.mjs'
import {
  becomeCopyUntilEndOfTurnForRules,
  createEquipmentSourceCopyTokenForRules,
  putSourceFromHandOntoBattlefieldForRules,
  returnArtifactFromGraveyardForRules,
  returnGraveyardCardTappedForRules,
} from '../../rules-permanents.mjs'
import { PLAYER_REF, resolvePlayer } from '../refs.mjs'
import { boolean, literal, optional, string } from '../schema.mjs'
import { defineOp } from './define.mjs'
import { sameGraveyardObject } from '../source-object.mjs'

const MISSING_SEAT = -1

function run(helper, ctx, step, instruction) {
  const error = helper(ctx.seats, ctx.turnState, ctx.stackObject, instruction, ctx.events)
  return error ? step.error ?? error : undefined
}

// Create a token copy of the Equipment that granted this ability.
export const copyGrantingEquipment = defineOp({
  op: 'copyGrantingEquipment',
  fields: {},
  execute: (ctx, step) => run(createEquipmentSourceCopyTokenForRules, ctx, step, {}),
  describe: () => 'copy the Equipment',
})

// The source becomes a copy of a permanent until end of turn.
export const becomeCopyUntilEndOfTurn = defineOp({
  op: 'becomeCopyUntilEndOfTurn',
  fields: { card: string({ maxLength: 64 }), retainActivatedAbilityId: optional(literal('mizzium-transreliquat-copy')) },
  execute: (ctx, step) => run(becomeCopyUntilEndOfTurnForRules, ctx, step, { targetCardId: step.card,
    ...(step.retainActivatedAbilityId ? { retainActivatedAbilityId: step.retainActivatedAbilityId } : {}) }),
  describe: () => 'become a copy until end of turn',
})

// Put the source card from hand onto the battlefield.
export const putSourceFromHand = defineOp({
  op: 'putSourceFromHand',
  fields: { tapped: optional(boolean()) },
  execute: (ctx, step) => run(putSourceFromHandOntoBattlefieldForRules, ctx, step,
    step.tapped !== undefined ? { tapped: step.tapped } : {}),
  describe: () => 'put the source onto the battlefield',
})

// Return a card from a graveyard to the battlefield: an artifact (with an
// optional finality counter) or, `tapped`, any nontoken card tapped. The card
// is `card`, or with `source` the ability's own card ("return this card from
// your graveyard").
export const returnFromGraveyardToBattlefield = defineOp({
  op: 'returnFromGraveyardToBattlefield',
  fields: { card: optional(string({ maxLength: 64 })), source: optional(literal(true)),
    kind: literal('artifact', 'tapped'), finality: optional(boolean()) },
  execute: (ctx, step) => {
    const cardId = step.source ? ctx.stackObject.sourceCardId : step.card
    if (typeof cardId !== 'string') return 'The card to return is missing.'
    if (step.source && !sameGraveyardObject(ctx)) return undefined
    return step.kind === 'artifact'
      ? run(returnArtifactFromGraveyardForRules, ctx, step,
        { targetCardId: cardId, ...(step.finality !== undefined ? { finality: step.finality } : {}) })
      : run(returnGraveyardCardTappedForRules, ctx, step, { targetCardId: cardId })
  },
  describe: () => 'return a card from a graveyard to the battlefield',
})

// The player mills a card and may play the milled cards this turn.
export const millWithPlayPermission = defineOp({
  op: 'millWithPlayPermission',
  fields: { player: PLAYER_REF },
  execute: (ctx, step) => run(millWithPlayPermissionForRules, ctx, step,
    { seatId: resolvePlayer(ctx, step.player)?.id ?? MISSING_SEAT }),
  describe: () => 'mill with permission to play',
})
