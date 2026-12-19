import { literal, object, optional, string } from '../schema.mjs'

// Define a primitive operation. `fields` lists the step's parameters; every
// step also accepts `error`, a message override used when the operation fails
// (kept for legacy-compatible messages during migration).
//
// `execute(ctx, step)` mutates game state through the canonical helpers,
// pushes events to `ctx.events`, and returns an error message, undefined, or
// `{ halt: true }` when it opened a legacy pending choice that ends the program.
//
// An operation with `decides: true` may also return `{ decision, state }`:
// the program waits for the decision, keeps `state` in the frame, and calls
// `execute(ctx, step, { answer, state })` again with the player's answer.
export function defineOp({ op, fields, execute, describe, decides = false }) {
  if (typeof op !== 'string' || typeof execute !== 'function') {
    throw new Error('An effect operation needs a name and an execute function.')
  }
  return Object.freeze({
    op,
    decides,
    schema: object({ op: literal(op), ...fields, error: optional(string({ maxLength: 200 })) }),
    execute,
    describe: describe ?? (() => op),
  })
}
