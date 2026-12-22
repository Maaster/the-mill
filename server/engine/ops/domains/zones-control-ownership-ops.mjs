// Comprehensive Rules domain effect operations: zones-control-ownership.

import { deriveCardCharacteristics, findBattlefieldCard, isCreature } from '../../../rules-characteristics.mjs'
import { findAvailableBattlefieldPosition } from '../../../rules-permanents.mjs'
import { canSacrificePermanentForRules, getRuntimeArray, sacrificePermanentForRules } from '../../../rules-state.mjs'
import { noteLinkedControl, noteTemporaryControl } from '../../../rules-state/control-effects.mjs'
import { createDelayedTrigger } from '../../delayed.mjs'
import { matchesObject, OBJECT_FILTER } from '../../filters.mjs'
import { BINDING_NAME, OBJECT_SET, PLAYER_REF, resolveObjects, resolvePlayer } from '../../refs.mjs'
import { optional, string } from '../../schema.mjs'
import { defineOp } from '../define.mjs'
import { defineAdaptedOp, liveSeatsInTurnOrder, slotCardId } from './op-context-helpers.mjs'
import { movePermanentControl, pushContinuous, transferLastingControl } from './op-zone-helpers.mjs'
import { randomUUID } from 'node:crypto'

// ---------------------------------------------------------------------------
// 18. Magus of the Unseen (#54): Untap, gain control EOT, haste EOT, delayed trigger on lose control -> tap it.
// ---------------------------------------------------------------------------
const p64aMagusOfTheUnseen = defineOp({
  op: 'p64aMagusOfTheUnseen',
  fields: {
    objects: OBJECT_SET,
  },
  execute(ctx, step) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller) return undefined
    for (const entry of resolveObjects(ctx, step.objects)) {
      const card = entry.card
      const exits = card.battlefieldExits ?? 0
      card.rotation = 0
      // Transfer control until end of turn
      if (entry.seat.id !== controller.id) {
        const idx = entry.seat.battlefieldCards.findIndex((c) => c.id === card.id)
        if (idx >= 0) {
          noteTemporaryControl(card, entry.seat.id, controller.id, ctx.turnState.turnNumber ?? 1)
          entry.seat.battlefieldCards.splice(idx, 1)
          entry.seat.battlefieldCount = entry.seat.battlefieldCards.length
          const pos = findAvailableBattlefieldPosition(controller)
          card.x = pos.x
          card.y = pos.y
          controller.battlefieldCards.push(card)
          controller.battlefieldCount = controller.battlefieldCards.length
          ctx.events.push({
            type: 'temporary-control-changed',
            cardId: card.id,
            seatId: controller.id,
            previousSeatId: entry.seat.id,
          })
        }
      }
      pushContinuous(ctx, {
        targetCardId: card.id,
        targetExits: exits,
        duration: 'untilEndOfTurn',
        layer: 'ability',
        operation: { type: 'addKeywords', keywords: ['Haste'] },
      })
      // Delayed trigger: When you lose control of the artifact, tap it.
      createDelayedTrigger(ctx, {
        label: 'Magus of the Unseen: When you lose control of the artifact, tap it.',
        when: {
          events: ['permanent-control-changed', 'temporary-control-changed'],
          card: { cardId: card.id },
          p64aLostControlFromSeatId: controller.id,
        },
        program: [{ op: 'tap', objects: { card: card.id } }],
      })
    }
    return undefined
  },
})

// ---------------------------------------------------------------------------
// 11. Rootwater Matriarch (#18): Gain control of target creature for as long
//     as that creature is enchanted.
// ---------------------------------------------------------------------------
const p64eRootwaterMatriarch = defineOp({
  op: 'p64eRootwaterMatriarch',
  fields: {},
  execute(ctx) {
    const live = findBattlefieldCard(ctx.seats, slotCardId(ctx))
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!live || !controller) return undefined
    const allBf = ctx.seats.flatMap((s) => s.battlefieldCards ?? [])
    const isEnchanted = allBf.some((p) => p.attachedToCardId === live.card.id && /\bAura\b/i.test(p.type_line ?? ''))
    if (!isEnchanted) return undefined
    const prevSeatId = live.seat.id
    if (live.seat.id !== controller.id) {
      const idx = live.seat.battlefieldCards.findIndex((c) => c.id === live.card.id)
      if (idx >= 0) {
        live.seat.battlefieldCards.splice(idx, 1)
        live.seat.battlefieldCount = live.seat.battlefieldCards.length
        controller.battlefieldCards.push(live.card)
        controller.battlefieldCount = controller.battlefieldCards.length
      }
    }
    pushContinuous(ctx, {
      sourceCardId: ctx.stackObject.sourceCardId,
      controllerSeatId: controller.id,
      duration: 'permanent',
      whileTargetEnchantedCardId: live.card.id,
      whileTargetEnchantedExits: live.card.battlefieldExits ?? 0,
      previousControllerSeatId: prevSeatId,
      affectedCardIds: [live.card.id],
      affectedExits: { [live.card.id]: live.card.battlefieldExits ?? 0 },
      layer: 'control',
      operation: { type: 'setController', controllerSeatId: controller.id },
    })
    return undefined
  },
  describe: () => 'gain control of target creature while it is enchanted',
})

// ---------------------------------------------------------------------------
// 13. Order of Succession (#33): left/right chained player creature control
// ---------------------------------------------------------------------------
const p64fOrderOfSuccession = defineAdaptedOp({
  op: 'p64fOrderOfSuccession',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller) return undefined
    const ordered = liveSeatsInTurnOrder(ctx.seats, ctx.turnState, controller.id)
    if (ordered.length < 2) return undefined

    const state = resume.state
      ? { ...resume.state, picks: [...resume.state.picks] }
      : { phase: 'dir', order: [], idx: 0, picks: [] }

    if (state.phase === 'dir') {
      if (resume.stage !== 'dirChosen') {
        return {
          suspend: {
            stage: 'dirChosen',
            state,
            decision: {
              kind: 'chooseOption',
              chooserSeatId: controller.id,
              prompt: 'Order of Succession: choose left or right.',
              options: [
                { value: 'left', label: 'Left' },
                { value: 'right', label: 'Right' },
              ],
            },
          },
        }
      }
      const dir = resume.answer?.value === 'right' ? 'right' : 'left'
      // 'left' = turn order [p0, p1, p2, ...]; 'right' = [p0, pN-1, ..., p1]
      state.order = dir === 'left'
        ? ordered.map((s) => s.id)
        : [ordered[0].id, ...ordered.slice(1).reverse().map((s) => s.id)]
      state.phase = 'pick'
      state.idx = 0
    } else if (resume.stage === 'creaturePicked') {
      const chooserId = state.order[state.idx]
      const pickedId = Array.isArray(resume.answer?.cardIds) ? resume.answer.cardIds[0] : null
      if (typeof pickedId === 'string') state.picks.push({ gainerSeatId: chooserId, cardId: pickedId })
      state.idx += 1
    }

    while (state.idx < state.order.length) {
      const chooserId = state.order[state.idx]
      const nextSeatId = state.order[(state.idx + 1) % state.order.length]
      const nextSeat = ctx.seats.find((s) => s.id === nextSeatId && !s.isEliminated)
      const creatures = (nextSeat?.battlefieldCards ?? []).filter((c) =>
        isCreature(c, deriveCardCharacteristics(c, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)))
      if (creatures.length === 0) { state.idx += 1; continue }
      return {
        suspend: {
          stage: 'creaturePicked',
          state,
          decision: {
            kind: 'chooseObjects',
            chooserSeatId: chooserId,
            prompt: `Order of Succession: choose a creature controlled by ${nextSeat.playerName ?? `Player ${nextSeatId}`}.`,
            min: 1,
            max: 1,
            cardIds: creatures.map((c) => c.id),
          },
        },
      }
    }

    // Apply all control changes simultaneously after all players have chosen.
    for (const { gainerSeatId, cardId } of state.picks) {
      const found = findBattlefieldCard(ctx.seats, cardId)
      const gainer = ctx.seats.find((s) => s.id === gainerSeatId && !s.isEliminated)
      if (found && gainer) {
        transferLastingControl(ctx, found.card, found.seat, gainer)
      }
    }
    return undefined
  },
  describe: () => 'Order of Succession chained left/right control exchange',
})

// ============================================================================
// #57 Eriette, the Beguiler: Gain control of that permanent for as long as
//     that Aura is attached to it.
// ============================================================================
const p65aErietteGainControl = defineOp({
  op: 'p65aErietteGainControl',
  fields: {
    auraFrom: BINDING_NAME,
    targetFrom: BINDING_NAME,
  },
  execute(ctx, step) {
    const auraBound = [ctx.bindings?.[step.auraFrom]].flat()[0]
    const targetBound = [ctx.bindings?.[step.targetFrom]].flat()[0]
    const auraId = auraBound?.cardId ?? ctx.stackObject.eventCardId
    const targetId = targetBound?.cardId ?? ctx.stackObject.eventTargetCardId
    if (typeof auraId !== 'string' || typeof targetId !== 'string') return undefined
    const auraEntry = findBattlefieldCard(ctx.seats, auraId)
    const targetEntry = findBattlefieldCard(ctx.seats, targetId)
    if (!auraEntry || !targetEntry) return undefined
    // If Aura is no longer attached to target on resolution, duration never starts (CR 611.2b).
    if (auraEntry.card.attachedToCardId !== targetEntry.card.id) return undefined
    const youSeat = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!youSeat) return undefined
    const prevSeat = targetEntry.seat
    if (prevSeat.id !== youSeat.id) {
      if (deriveCardCharacteristics(targetEntry.card, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState).cantChangeControl === true) {
        return undefined
      }
      noteLinkedControl(targetEntry.card, prevSeat.id, youSeat.id, auraEntry.card.id)
      if (!movePermanentControl(prevSeat, youSeat, targetEntry.card, ctx)) return undefined
      targetEntry.card.position = findAvailableBattlefieldPosition(youSeat)
      targetEntry.card.summoningSick = true
    }
    pushContinuous(ctx, {
      targetCardId: targetEntry.card.id,
      targetExits: targetEntry.card.battlefieldExits ?? 0,
      duration: 'whileAuraAttached',
      linkedAuraCardId: auraEntry.card.id,
      linkedAuraExits: auraEntry.card.battlefieldExits ?? 0,
      layer: 'control',
      operation: { type: 'gainControl', controllerSeatId: youSeat.id },
    })
    return undefined
  },
})

// ============================================================================
// #9 Gilded Drake: Exchange control of this creature and up to one target
//    creature an opponent controls. If you don't or can't make an exchange,
//    sacrifice this creature. (Still resolves if target becomes illegal.)
// ============================================================================
const p65aGildedDrakeExchange = defineOp({
  op: 'p65aGildedDrakeExchange',
  fields: {
    targetCardId: optional(string({ maxLength: 64 })),
  },
  execute(ctx, step) {
    const youSeatId = ctx.stackObject.controllerSeatId
    const drake = findBattlefieldCard(ctx.seats, ctx.stackObject.sourceCardId)
    const instrTargetId = (ctx.stackObject.instructions ?? []).find(
      (i) => typeof i?.targetCardId === 'string' && i.targetCardId && i.targetCardId !== 'targetCard',
    )?.targetCardId
    const targetId = typeof step.targetCardId === 'string' && step.targetCardId && step.targetCardId !== 'targetCard'
      ? step.targetCardId
      : (typeof instrTargetId === 'string'
        ? instrTargetId
        : (typeof ctx.stackObject.targetCardId === 'string' ? ctx.stackObject.targetCardId : null))
    const oppEntry = targetId ? findBattlefieldCard(ctx.seats, targetId) : null

    const drakeChars = drake ? deriveCardCharacteristics(drake.card, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState) : null
    const oppChars = oppEntry ? deriveCardCharacteristics(oppEntry.card, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState) : null
    const targetIsLegalCreature = Boolean(
      oppEntry
      && oppEntry.seat.id !== youSeatId
      && drake
      && drake.seat.id === youSeatId
      && isCreature(oppEntry.card, oppChars)
      && drakeChars?.cantChangeControl !== true
      && oppChars?.cantChangeControl !== true
      && ctx.stackObject.targetBecameIllegal !== true,
    )

    if (targetIsLegalCreature && drake && oppEntry) {
      const oppSeat = oppEntry.seat
      const youSeat = drake.seat
      if (transferLastingControl(ctx, drake.card, youSeat, oppSeat)
        && transferLastingControl(ctx, oppEntry.card, oppSeat, youSeat)) {
        drake.card.position = findAvailableBattlefieldPosition(oppSeat)
        oppEntry.card.position = findAvailableBattlefieldPosition(youSeat)
        drake.card.summoningSick = true
        oppEntry.card.summoningSick = true
        return undefined
      }
    }

    // Didn't or couldn't make an exchange: sacrifice Gilded Drake if still controlled by you.
    if (drake && drake.seat.id === youSeatId && canSacrificePermanentForRules(ctx.seats, drake.card.id, ctx.turnState)) {
      const res = sacrificePermanentForRules(ctx.seats, ctx.turnState, drake.card.id)
      if (res?.events) ctx.events.push(...res.events)
    }
    return undefined
  },
})

export const rotateControl = defineOp({
  op: 'rotateControl',
  fields: {
    directionFrom: BINDING_NAME,
    where: optional(OBJECT_FILTER),
  },
  execute(ctx, step) {
    const raw = ctx.bindings?.[step.directionFrom]
    const dir = String(typeof raw === 'string' ? raw : (Array.isArray(raw) ? raw[0] : raw)?.value ?? '').toLocaleLowerCase('en')
    if (dir !== 'left' && dir !== 'right') return undefined
    const allSeats = ctx.seats ?? []
    const anyClaimed = allSeats.some((seat) => Boolean(seat?.resumeToken))
    const liveSeats = allSeats.filter((seat) => seat && !seat.isEliminated && (!anyClaimed || Boolean(seat.resumeToken))).sort((a, b) => a.id - b.id)
    if (liveSeats.length < 2) return undefined
    const snapshots = liveSeats.map((seat) => ({
      seat,
      cards: (seat.battlefieldCards ?? []).filter((card) =>
        step.where === undefined || matchesObject(ctx, card, seat, step.where)),
    }))
    const n = liveSeats.length
    const assignments = []
    for (let i = 0; i < n; i += 1) {
      const donorIdx = dir === 'left' ? (i + 1) % n : (i - 1 + n) % n
      const recipient = liveSeats[i]
      const donor = snapshots[donorIdx]
      for (const card of donor.cards) {
        assignments.push({ card, fromSeat: donor.seat, toSeat: recipient })
      }
    }
    const effects = getRuntimeArray(ctx.turnState, 'continuousEffects')
    for (const { card, fromSeat, toSeat } of assignments) {
      if (fromSeat.id === toSeat.id) continue
      if (!transferLastingControl(ctx, card, fromSeat, toSeat)) continue
      card.controllerSeatId = toSeat.id
      card.summoningSick = true
      effects.push({
        id: randomUUID(),
        sourceCardId: ctx.stackObject.sourceCardId ?? card.id,
        controllerSeatId: toSeat.id,
        targetCardId: card.id,
        layer: 'control',
        duration: 'permanent',
        operation: { type: 'gainControl', seatId: toSeat.id },
        timestamp: ctx.turnState.nextEffectTimestamp ?? 1,
      })
      ctx.turnState.nextEffectTimestamp = (ctx.turnState.nextEffectTimestamp ?? 1) + 1
    }
    return undefined
  },
  describe: () => 'rotate control of permanents in chosen direction',
})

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

export const ZONES_CONTROL_OWNERSHIP_OPS = [
  p64aMagusOfTheUnseen,
  p64eRootwaterMatriarch,
  p64fGainControlWhileMonarch,
  p64fOrderOfSuccession,
  p65aErietteGainControl,
  p65aGildedDrakeExchange,
  rotateControl,
]
