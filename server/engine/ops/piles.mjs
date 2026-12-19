// Operations for dividing listed library cards into two piles and resolving
// the common choose-one-pile/search-the-other pattern.
import { moveCardToExile, moveCardToHand } from '../../table/card-movement.mjs'
import { shuffleLibraryForEffect } from '../../table/library-actions.mjs'
import { BINDING_NAME } from '../refs.mjs'
import { arrayOf, integer, object, optional, string } from '../schema.mjs'
import { defineOp } from './define.mjs'
import { recordGuessOrPileAction } from '../domains/zone-and-target-rules.mjs'
import { linkExiledCard } from '../exile-and-escape-helpers.mjs'

const PILE_CARD = object({ id: string({ maxLength: 64 }), name: optional(string({ maxLength: 200 })),
  seatId: integer({ min: 1 }) })

export const splitCardBindings = defineOp({
  op: 'splitCardBindings',
  // `cards`, or `cardsFrom`: a binding holding the whole set.
  fields: { cards: optional(arrayOf(PILE_CARD, { min: 2, max: 10 })), cardsFrom: optional(BINDING_NAME),
    selected: BINDING_NAME, bind: BINDING_NAME },
  execute(ctx, step) {
    const selected = ctx.bindings[step.selected] ?? []
    const ids = new Set((Array.isArray(selected) ? selected : [selected]).map((entry) => entry.cardId))
    const bound = step.cardsFrom === undefined ? null : ctx.bindings[step.cardsFrom]
    const all = step.cards ?? (Array.isArray(bound) ? bound : bound ? [bound] : [])
      .map((entry) => ({ id: entry.cardId, seatId: entry.seatId }))
    ctx.bindings[step.bind] = all.filter((card) => !ids.has(card.id))
      .map((card) => ({ cardId: card.id, seatId: card.seatId }))
    return undefined
  },
  describe: () => 'record the other library pile',
})

export const selectOppositeCardPile = defineOp({
  op: 'selectOppositeCardPile',
  fields: { choice: BINDING_NAME, pileOne: BINDING_NAME, pileTwo: BINDING_NAME,
    exile: BINDING_NAME, search: BINDING_NAME },
  execute(ctx, step) {
    const value = ctx.bindings[step.choice]?.value
    if (value !== 'pile-one' && value !== 'pile-two') return 'Choose one of the two library piles.'
    const first = ctx.bindings[step.pileOne] ?? []
    const second = ctx.bindings[step.pileTwo] ?? []
    ctx.bindings[step.exile] = value === 'pile-one' ? first : second
    ctx.bindings[step.search] = value === 'pile-one' ? second : first
    return undefined
  },
  describe: () => 'select which card pile to exile',
})

export const resolveLibraryCardPiles = defineOp({
  op: 'resolveLibraryCardPiles',
  fields: { search: BINDING_NAME, exile: BINDING_NAME },
  execute(ctx, step) {
    const controller = ctx.seats.find((seat) => seat.id === ctx.stackObject.controllerSeatId && !seat.isEliminated)
    const selected = ctx.bindings[step.search]
    const chosenId = (Array.isArray(selected) ? selected[0] : selected)?.cardId
    const chosen = controller?.mainDeck?.find((card) => card.id === chosenId)
    if (!controller || !chosen) return 'The selected library card is no longer available.'
    const owner = ctx.seats.find((seat) => seat.id === (chosen.ownerSeatId ?? controller.id) && !seat.isEliminated)
    if (!owner) return 'The selected card owner is unavailable.'
    const movedToHand = moveCardToHand(ctx.seats, { id: chosen.id, sourceZone: 'library',
      sourceSeatId: controller.id, targetSeatId: owner.id })
    if (!movedToHand.ok) return movedToHand.error
    const exileEntries = ctx.bindings[step.exile] ?? []
    for (const entry of exileEntries) {
      const card = controller.mainDeck?.find((item) => item.id === entry.cardId)
      if (!card || card.id === chosen.id) return 'A card in the pile chosen for exile is unavailable.'
      linkExiledCard(card, ctx.stackObject)
      const cardOwner = ctx.seats.find((seat) => seat.id === (card.ownerSeatId ?? controller.id)) ?? controller
      const moved = moveCardToExile(ctx.seats, { id: card.id, sourceZone: 'library',
        sourceSeatId: controller.id, targetSeatId: cardOwner.id })
      if (!moved.ok) return moved.error
    }
    ctx.events.push({ type: 'phyrexian-portal-search', seatId: ctx.stackObject.controllerSeatId,
      sourceCardId: ctx.stackObject.sourceCardId, chosenCardId: chosen.id, cardName: chosen.name })
    recordGuessOrPileAction(ctx.turnState, ctx.stackObject?.id)
    shuffleLibraryForEffect(controller, ctx.events)
    return undefined
  },
  describe: () => 'put the searched card into hand and exile the other pile',
})
