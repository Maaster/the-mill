// Searching a library through the canonical library-search path.

import { shuffleLibraryForEffect } from '../../table/library-actions.mjs'
import { searchLibraryForRules } from '../../rules-stack/library-search.mjs'
import { QUANTITY, evaluateQuantity } from '../quantities.mjs'
import { isFaceDownObject, resolveFilterQuantities } from '../filters.mjs'
import { BINDING_NAME, PLAYER_REF, resolvePlayer } from '../refs.mjs'
import { json, literal, optional } from '../schema.mjs'
import { defineOp } from './define.mjs'

// Legacy form only for now: the legacy search instruction being executed is
// the search description. When the search opens the library-search choice
// (`seat.pendingLandcycling`), the program stops (`halt`); stack resolution
// continues with the next instruction once the choice is resolved. Until
// library search becomes an engine decision, it must be a program's last step.
export const searchLibrary = defineOp({
  op: 'searchLibrary',
  // `spec`: the legacy search description, embedded when the search is a
  // nested step (otherwise the instruction being executed is used).
  // `player`: the searching player, resolved when the program runs (an
  // embedded spec cannot name the controller's seat in advance).
  // `nameFrom`: search for the name of the card bound to it ("a card with the
  // same name as that card").
  // `value`: the search value is this quantity as the program runs ("mana
  // value equal to the number of harmony counters"); `{value}` in the search
  // label is replaced by it.
  // `count`: the number of cards to search for is this quantity as the
  // program runs ("up to X basic land cards, where X is ..."; CQ2). Below one,
  // the player searches for nothing and shuffles.
  // ZC14: `bindFound`: the cards found are bound under this name for the steps
  // after the search ("put it onto the battlefield, then shuffle. It gains
  // haste"): the search's choice halts the program, and its rest resumes with
  // the binding once the choice is made (resolveLandcycling, library-actions.mjs).
  fields: { fromInstruction: optional(literal(true)), spec: optional(json({ maxLength: 4000 })),
    player: optional(PLAYER_REF), nameFrom: optional(BINDING_NAME), value: optional(QUANTITY), count: optional(QUANTITY),
    bindFound: optional(BINDING_NAME) },
  execute(ctx, step) {
    let spec = step.spec ?? ctx.legacyInstruction
    if (!spec) return step.error ?? 'The search description is missing.'
    // XR1: "with mana value X or less": the filter's quantities as the program runs.
    if (spec.searchKind === 'filter' && typeof spec.searchValue === 'string' && spec.searchValue.includes('"statCompare"')) {
      spec = { ...spec, searchValue: JSON.stringify(resolveFilterQuantities(ctx, JSON.parse(spec.searchValue))) }
    }
    if (step.bindFound !== undefined) {
      // Nothing found yet: an empty binding until the choice is made.
      ctx.bindings[step.bindFound] = []
      spec = { ...spec, bindFoundAs: step.bindFound }
    }
    if (step.nameFrom !== undefined) {
      const entry = [ctx.bindings?.[step.nameFrom]].flat()[0]
      const cardId = entry?.cardId ?? entry?.value
      const card = ctx.seats.flatMap((seat) => [...(seat.handCards ?? []), ...(seat.battlefieldCards ?? []),
        ...(seat.graveyardCards ?? []), ...(seat.exileCards ?? [])]).find((item) => item.id === cardId)
      if (typeof card?.name !== 'string' || isFaceDownObject(card)) return undefined
      // B18: with a 'filter' search, the name is added to the filter ("a creature card with the same name as that creature").
      spec = spec.searchKind === 'filter'
        ? { ...spec, searchValue: JSON.stringify({ ...JSON.parse(spec.searchValue), name: card.name }), searchLabel: `${spec.searchLabel ?? 'card'} named ${card.name}` }
        : { ...spec, searchValue: card.name, searchLabel: `card named ${card.name}` }
    }
    if (step.value !== undefined) {
      const value = String(Math.max(0, evaluateQuantity(ctx, step.value) || 0))
      spec = { ...spec, searchValue: value,
        ...(typeof spec.searchLabel === 'string' ? { searchLabel: spec.searchLabel.replaceAll('{value}', value) } : {}) }
    }
    if (step.player !== undefined) {
      const seat = resolvePlayer(ctx, step.player)
      if (!seat) return step.error ?? 'The searching player is no longer in the game.'
      spec = { ...spec, seatId: seat.id }
    }
    if (step.count !== undefined) {
      const count = Math.min(100, Math.max(0, evaluateQuantity(ctx, step.count) || 0))
      if (count < 1) {
        const seat = ctx.seats.find((item) => item.id === spec.seatId)
        if (!seat) return step.error ?? 'The searching player is no longer in the game.'
        shuffleLibraryForEffect(seat, ctx.events, Math.random, true)
        return undefined
      }
      spec = { ...spec, searchCount: count }
    }
    const error = searchLibraryForRules(ctx.seats, ctx.turnState, ctx.stackObject, spec, ctx.events)
    if (error) return step.error ?? error
    const searching = ctx.seats.find((seat) => seat.id === spec.seatId)?.pendingLandcycling
    return searching ? { halt: true } : undefined
  },
  describe: () => 'search a library',
})
