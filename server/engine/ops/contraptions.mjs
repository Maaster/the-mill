// Effect-engine operations for Unstable Contraptions (#386):
// - `assembleContraption`: choose Sprocket 1, 2, or 3 and put top card of
//   contraptionPile onto the battlefield on that sprocket.
// - `reassembleContraption`: gain control of a Contraption (if not already controlled) and move it onto a sprocket.
// - `moveCrankCounter`: move the CRANK! counter forward/backward (e.g. Clock of DOOOOOOOOOOOOM!).

import { deriveCardCharacteristics } from '../../rules-characteristics.mjs'
import { findAvailableBattlefieldPosition } from '../../rules-permanents.mjs'
import { noteLastingControl } from '../../rules-state/control-effects.mjs'
import { removePermanentFromCombat } from '../combat-restrictions.mjs'
import { evaluateQuantity, QUANTITY } from '../quantities.mjs'
import { OBJECT_SET, PLAYER_REF, resolveObjects, resolvePlayer } from '../refs.mjs'
import { boolean, integer, literal, optional } from '../schema.mjs'
import {
  ensureSeatContraptionDeck,
  getNextCrankSprocket,
  isContraptionCard,
} from '../contraptions.mjs'
import { defineOp } from './define.mjs'

const SPROCKET_OPTIONS = Object.freeze([
  { value: '1', label: 'Sprocket 1' },
  { value: '2', label: 'Sprocket 2' },
  { value: '3', label: 'Sprocket 3' },
])

export const assembleContraption = defineOp({
  op: 'assembleContraption',
  decides: true,
  fields: {
    player: optional(PLAYER_REF),
    count: optional(QUANTITY),
    sprocket: optional(integer({ min: 1, max: 3 })),
  },
  execute(ctx, step, { state, answer }) {
    const seat = resolvePlayer(ctx, step.player ?? 'you')
    if (!seat) return undefined
    const total = state?.total ?? (step.count !== undefined ? Math.max(0, evaluateQuantity(ctx, step.count)) : 1)
    let done = state?.done ?? 0
    const deck = ensureSeatContraptionDeck(seat)
    if (done >= total || !Array.isArray(deck) || deck.length === 0) return undefined

    const placeOnSprocket = (sprocketNum) => {
      const card = deck.pop()
      if (!card) return
      card.ownerSeatId = Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : seat.id
      card.controllerSeatId = seat.id
      card.sprocket = sprocketNum
      card.enteredBattlefieldTurnNumber = ctx.turnState?.turnNumber ?? 0
      card.rotation = 0
      const pos = findAvailableBattlefieldPosition(seat)
      card.x = pos.x
      card.y = pos.y
      seat.battlefieldCards ??= []
      seat.battlefieldCards.push(card)
      ctx.events.push({
        type: 'permanent-entered',
        cardId: card.id,
        cardName: card.name,
        seatId: seat.id,
        sourceCardId: ctx.stackObject?.sourceCardId,
      })
      ctx.events.push({
        type: 'contraption-assembled',
        seatId: seat.id,
        cardId: card.id,
        cardName: card.name,
        sprocket: sprocketNum,
      })
      done += 1
    }

    if (Number.isSafeInteger(step.sprocket)) {
      while (done < total && deck.length > 0) placeOnSprocket(step.sprocket)
      return undefined
    }

    if (state && answer) {
      if (answer.type !== 'chooseOption' || !['1', '2', '3'].includes(answer.value)) {
        return 'Choose Sprocket 1, 2, or 3.'
      }
      placeOnSprocket(Number(answer.value))
      if (done >= total || deck.length === 0) return undefined
    }

    return {
      decision: {
        type: 'chooseOption',
        chooserSeatId: seat.id,
        prompt: 'Choose a Sprocket (1, 2, or 3) to assemble this Contraption onto.',
        options: [...SPROCKET_OPTIONS],
      },
      state: { total, done },
    }
  },
  describe: () => 'assemble a Contraption',
})

export const reassembleContraption = defineOp({
  op: 'reassembleContraption',
  decides: true,
  fields: {
    objects: OBJECT_SET,
    player: optional(PLAYER_REF),
    sprocket: optional(integer({ min: 1, max: 3 })),
    mustChangeSprocket: optional(boolean()),
  },
  execute(ctx, step, { state, answer } = {}) {
    const toSeat = resolvePlayer(ctx, step.player ?? 'you')
    if (!toSeat) return undefined
    const entries = state?.entries ?? resolveObjects(ctx, step.objects)
      .filter(({ card }) => isContraptionCard(card))
      .map(({ card, seat }) => ({ cardId: card.id, fromSeatId: seat.id }))
    let index = state?.index ?? 0
    if (index >= entries.length) return undefined

    const locate = (cardId) => {
      for (const s of ctx.seats) {
        const c = (s.battlefieldCards ?? []).find((item) => item.id === cardId)
        if (c) return { card: c, seat: s }
      }
      return null
    }

    const applyReassemble = (card, fromSeat, sprocketNum) => {
      if (fromSeat.id !== toSeat.id) {
        if (deriveCardCharacteristics(card, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState).cantChangeControl === true) {
          return
        }
        noteLastingControl(card, fromSeat.id, toSeat.id)
        const pos = (fromSeat.battlefieldCards ?? []).indexOf(card)
        if (pos >= 0) fromSeat.battlefieldCards.splice(pos, 1)
        fromSeat.battlefieldCount = (fromSeat.battlefieldCards ?? []).length
        toSeat.battlefieldCards ??= []
        toSeat.battlefieldCards.push(card)
        toSeat.battlefieldCount = toSeat.battlefieldCards.length
        card.controllerSeatId = toSeat.id
        removePermanentFromCombat(ctx.turnState, card.id)
        ctx.events.push({ type: 'permanent-control-changed', cardId: card.id, fromSeatId: fromSeat.id, toSeatId: toSeat.id })
      }
      card.sprocket = sprocketNum
      ctx.events.push({
        type: 'contraption-reassembled',
        seatId: toSeat.id,
        cardId: card.id,
        cardName: card.name,
        sprocket: sprocketNum,
      })
    }

    const optionsFor = (card, fromSeat) => {
      const sameController = fromSeat.id === toSeat.id
      const excludeCurrent = sameController && step.mustChangeSprocket !== false && Number.isSafeInteger(card.sprocket)
      return excludeCurrent
        ? SPROCKET_OPTIONS.filter((opt) => Number(opt.value) !== card.sprocket)
        : [...SPROCKET_OPTIONS]
    }

    if (Number.isSafeInteger(step.sprocket)) {
      while (index < entries.length) {
        const found = locate(entries[index].cardId)
        if (found) applyReassemble(found.card, found.seat, step.sprocket)
        index += 1
      }
      return undefined
    }

    if (state && answer) {
      const found = locate(entries[index]?.cardId)
      if (found) {
        const allowed = optionsFor(found.card, found.seat)
        if (answer.type !== 'chooseOption' || !allowed.some((opt) => opt.value === answer.value)) {
          return 'Choose a valid Sprocket.'
        }
        applyReassemble(found.card, found.seat, Number(answer.value))
      }
      index += 1
    }

    while (index < entries.length) {
      const found = locate(entries[index].cardId)
      if (!found) {
        index += 1
        continue
      }
      const options = optionsFor(found.card, found.seat)
      return {
        decision: {
          type: 'chooseOption',
          chooserSeatId: toSeat.id,
          prompt: `Choose a Sprocket to reassemble ${found.card.name ?? 'this Contraption'} onto.`,
          options,
        },
        state: { entries, index },
      }
    }
    return undefined
  },
  describe: () => 'reassemble a Contraption',
})

export const moveCrankCounter = defineOp({
  op: 'moveCrankCounter',
  fields: {
    player: optional(PLAYER_REF),
    direction: optional(literal('forward', 'backward')),
  },
  execute(ctx, step) {
    const seat = resolvePlayer(ctx, step.player ?? 'you')
    if (!seat) return undefined
    const cur = seat.crankSprocket ?? 1
    const next = step.direction === 'backward'
      ? (cur === 1 ? 3 : cur - 1)
      : getNextCrankSprocket(cur)
    seat.crankSprocket = next
    ctx.events.push({ type: 'crank-counter-moved', seatId: seat.id, sprocket: next })
    for (const c of (seat.battlefieldCards ?? []).filter(isContraptionCard)) {
      if (c.sprocket !== next) continue
      ctx.events.push({
        type: 'contraption-cranked',
        seatId: seat.id,
        cardId: c.id,
        cardName: c.name,
        sprocket: next,
      })
    }
    return undefined
  },
  describe: () => 'move the CRANK! counter',
})
