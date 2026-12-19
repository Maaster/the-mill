// Comprehensive Rules domain effect operations: planeswalkers-sagas-classes.

import { isSeatCommanderCard } from '../../../rules-characteristics.mjs'
import { putPermanentCardOntoBattlefield } from '../../../rules-permanents.mjs'
import { getRuntimeArray } from '../../../rules-state.mjs'
import { clearBattlefieldState } from '../../../table/card-movement.mjs'
import { applyStaticEntryCounters, placePrintedEntryCounters } from '../../entry-counters.mjs'
import { BINDING_NAME, liveSourceEntry, PLAYER_REF, resolvePlayer } from '../../refs.mjs'
import { integer, optional } from '../../schema.mjs'
import { defineOp } from '../define.mjs'
import { removeCardFromCommandZone } from './op-zone-helpers.mjs'
import { randomUUID } from 'node:crypto'

function listCommandersInCommandZone(seat) {
  const out = []
  if (seat?.commanderCard) out.push(seat.commanderCard)
  if (seat?.partnerCommanderCard) out.push(seat.partnerCommanderCard)
  for (const card of seat?.commandZoneCards ?? []) {
    if (!out.some((c) => c.id === card.id) && isSeatCommanderCard(seat, card)) out.push(card)
  }
  return out
}

// ---------------------------------------------------------------------------
// 7. #22 Leadership Vacuum: return each commander target player controls to command zone
// ---------------------------------------------------------------------------
const p65fReturnCommandersToCommandZone = defineOp({
  op: 'p65fReturnCommandersToCommandZone',
  fields: { player: PLAYER_REF },
  execute(ctx, step) {
    const seat = resolvePlayer(ctx, step.player)
    if (!seat) return undefined
    const commanders = (seat.battlefieldCards ?? []).filter((card) =>
      ctx.seats.some((ownerSeat) => isSeatCommanderCard(ownerSeat, card)))
    for (const card of commanders) {
      const owner = ctx.seats.find((s) => s.id === (card.ownerSeatId ?? seat.id)) ?? seat
      seat.battlefieldCards = seat.battlefieldCards.filter((c) => c.id !== card.id)
      clearBattlefieldState(card)
      card.battlefieldExits = (card.battlefieldExits ?? 0) + 1
      if (owner.commanderCardId === card.id || owner.commanderCard?.id === card.id) {
        owner.commanderCard = card
      } else if (owner.partnerCommanderCardId === card.id || owner.partnerCommanderCard?.id === card.id) {
        owner.partnerCommanderCard = card
      } else {
        owner.commandZoneCards ??= []
        if (!owner.commandZoneCards.some((c) => c.id === card.id)) {
          owner.commandZoneCards.push(card)
        }
      }
      ctx.events.push({
        type: 'permanent-put-into-command-zone',
        cardId: card.id,
        seatId: owner.id,
        controllerSeatId: seat.id,
      })
      ctx.events.push({
        type: 'commander-put-into-command-zone',
        cardId: card.id,
        seatId: owner.id,
        controllerSeatId: seat.id,
      })
    }
    return undefined
  },
  describe: () => 'return each commander controlled by target player to the command zone',
})

export const putAllCommandersOntoBattlefield = defineOp({
  op: 'putAllCommandersOntoBattlefield',
  fields: {},
  execute(ctx) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller) return undefined
    controller.battlefieldCards ??= []
    const entering = []
    for (const seat of ctx.seats) {
      if (seat.isEliminated) continue
      for (const field of ['commanderCard', 'partnerCommanderCard']) {
        const card = seat[field]
        if (!card) continue
        const inOtherZone = ctx.seats.some((s) =>
          (s.battlefieldCards ?? []).some((c) => c.id === card.id)
          || (s.handCards ?? []).some((c) => c.id === card.id)
          || (s.graveyardCards ?? []).some((c) => c.id === card.id)
          || (s.exileCards ?? []).some((c) => c.id === card.id)
          || (s.mainDeck ?? []).some((c) => c.id === card.id))
        if (inOtherZone) continue
        card.ownerSeatId = Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : seat.id
        card.controllerSeatId = controller.id
        card.enteredBattlefieldTurnNumber = ctx.turnState.turnNumber
        card.summoningSick = true
        card.rotation = 0
        controller.battlefieldCards.push(card)
        controller.battlefieldCount = controller.battlefieldCards.length
        entering.push(card)
      }
    }
    const enteringIds = new Set(entering.map((c) => c.id))
    for (const card of entering) {
      placePrintedEntryCounters(ctx.seats, ctx.turnState, controller, card)
      const entryEvents = applyStaticEntryCounters(ctx.seats, ctx.turnState, controller, card, enteringIds)
      ctx.events.push(...entryEvents)
      ctx.events.push({
        type: 'permanent-entered',
        seatId: controller.id,
        ownerSeatId: card.ownerSeatId,
        cardId: card.id,
        cardName: card.name,
        typeLine: card.type_line ?? '',
      })
    }
    return undefined
  },
  describe: () => 'put all commanders from command zones onto the battlefield under your control',
})

// #20 Hellkite Courser: You may put a commander you own from the command zone onto the battlefield.
// It gains haste. Return it to the command zone at the beginning of the next end step.
export const putCommanderFromCommandZoneToBattlefield = defineOp({
  op: 'putCommanderFromCommandZoneToBattlefield',
  decides: true,
  fields: {
    bind: optional(BINDING_NAME),
  },
  execute(ctx, step, resume = {}) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller) return undefined
    const candidates = listCommandersInCommandZone(controller)
    if (candidates.length === 0) {
      if (step.bind) ctx.bindings[step.bind] = []
      return undefined
    }
    let chosenId = resume.answer?.value ?? null
    if (!resume.answer) {
      return {
        decision: {
          type: 'chooseOption',
          chooserSeatId: controller.id,
          prompt: 'You may put a commander you own from the command zone onto the battlefield.',
          options: [
            ...candidates.map((c) => ({ value: c.id, label: c.name ?? 'Commander' })),
            { value: 'decline', label: 'Decline' },
          ],
        },
        state: {},
      }
    }
    if (!chosenId || chosenId === 'decline') {
      if (step.bind) ctx.bindings[step.bind] = []
      return undefined
    }
    const card = removeCardFromCommandZone(controller, chosenId)
    if (!card) {
      if (step.bind) ctx.bindings[step.bind] = []
      return undefined
    }
    card.ownerSeatId = controller.id
    const beforeLen = ctx.events.length
    const placed = putPermanentCardOntoBattlefield(ctx.seats, ctx.turnState, controller, card, ctx.events, 'command')
    if (!placed.ok || !placed.entered) {
      if (step.bind) ctx.bindings[step.bind] = []
      return undefined
    }
    const perm = card
    const ev = ctx.events.slice(beforeLen).find((e) => e?.type === 'permanent-entered' && e.cardId === card.id)
    if (ev) { ev.wasCast = false; ev.enteredFromZone = 'command'; ev.enteredFromSeatId = controller.id }
    const ts = ctx.turnState.nextEffectTimestamp ?? 1
    ctx.turnState.nextEffectTimestamp = ts + 1
    getRuntimeArray(ctx.turnState, 'continuousEffects').push({
      id: randomUUID(),
      sourceCardId: ctx.stackObject.sourceCardId,
      controllerSeatId: controller.id,
      targetCardId: perm.id,
      targetBattlefieldExits: perm.battlefieldExits ?? 0,
      layer: 'ability',
      duration: 'untilEndOfTurn',
      timestamp: ts,
      operation: { type: 'addKeyword', keyword: 'Haste' },
    })
    if (step.bind) {
      ctx.bindings[step.bind] = [{ cardId: perm.id, seatId: controller.id, exits: perm.battlefieldExits ?? 0 }]
    }
    return undefined
  },
  describe: () => 'put a commander you own from the command zone onto the battlefield',
})

// ---------------------------------------------------------------------------
// 2. setSourceMinLoyaltyActivations (Kaito, Dancing Shadow)
// ---------------------------------------------------------------------------
export const setSourceMinLoyaltyActivations = defineOp({
  op: 'setSourceMinLoyaltyActivations',
  fields: {
    amount: integer({ min: 2, max: 10 }),
  },
  execute(ctx, step) {
    const found = liveSourceEntry(ctx)
    if (!found) return undefined
    const card = found.card
    const prev = card.loyaltyAbilityMinLimitTurnNumber === ctx.turnState.turnNumber
      && Number.isSafeInteger(card.loyaltyAbilityMinLimitThisTurn)
      ? card.loyaltyAbilityMinLimitThisTurn
      : 1
    card.loyaltyAbilityMinLimitTurnNumber = ctx.turnState.turnNumber
    card.loyaltyAbilityMinLimitThisTurn = Math.max(prev, step.amount)
    return undefined
  },
  describe: (step) => `allow up to ${step.amount} loyalty activations of source this turn`,
})

export const PLANESWALKERS_COMMANDERS_AND_LOYALTY_OPS = [
  p65fReturnCommandersToCommandZone,
  putAllCommandersOntoBattlefield,
  putCommanderFromCommandZoneToBattlefield,
  setSourceMinLoyaltyActivations,
]
