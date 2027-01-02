// Comprehensive Rules domain effect operations: zones-graveyard.

import { getRoomDoorFaces, getUnlockedRoomDoors, isRoomCard, setRoomDoorUnlocked } from '../../../faces/room-rules.mjs'
import { deriveCardCharacteristics, findBattlefieldCard } from '../../../rules-characteristics.mjs'
import { putPermanentCardOntoBattlefield } from '../../../rules-permanents.mjs'
import { canSacrificePermanentForRules, sacrificePermanentForRules } from '../../../rules-state.mjs'
import { putCardIntoGraveyard, putCardsIntoGraveyard, returnCardToGraveyardUnmoved } from '../../../rules-state/graveyard-moves.mjs'
import { addPlayerEffect } from '../../../rules-state/player-effects.mjs'
import { destroyForRules } from '../../../rules-state/rules-destruction.mjs'
import { moveCardToHand } from '../../../table/card-movement.mjs'
import { getCreaturesBlockedByCardThisTurn, getDiscardedOrCycledCardIdsThisTurn } from '../../domains/trigger-and-counter-statics.mjs'
import { evaluateQuantity, QUANTITY } from '../../quantities.mjs'
import { BINDING_NAME, PLAYER_REF, resolvePlayer } from '../../refs.mjs'
import { optional, string } from '../../schema.mjs'
import { defineOp } from '../define.mjs'
import {
  adaptP64fDecision,
  CARD_TYPES,
  defineAdaptedOp,
  extractCardTypes,
  isPermanentCard,
  normalizeP64fAnswer,
  readBoundCardIds,
  slotSeatId,
  slotVal,
  typeHead,
} from './op-context-helpers.mjs'
import {
  findGraveyardCard,
  lookupCardAcrossZones,
  putOntoBattlefieldClean,
  removeFromGraveyard,
  syncCounts,
} from './op-zone-helpers.mjs'

function askNextGlyphReturn(ctx, you, gySeatQueue, index) {
  while (index < gySeatQueue.length) {
    const gySeat = ctx.seats.find((s) => s.id === gySeatQueue[index])
    const candidates = (gySeat?.graveyardCards ?? [])
      .filter((c) => /\bCreature\b/i.test(String(c?.type_line ?? '')))
      .map((c) => ({ id: c.id, name: c.name, seatId: gySeat.id }))
    if (candidates.length === 0) {
      index += 1
      continue
    }
    if (candidates.length === 1) {
      const gIdx = gySeat.graveyardCards.findIndex((c) => c.id === candidates[0].id)
      if (gIdx >= 0) {
        const [card] = gySeat.graveyardCards.splice(gIdx, 1)
        gySeat.graveyardCount = gySeat.graveyardCards.length
        const ownerSeat = ctx.seats.find((s) => s.id === (card.ownerSeatId ?? gySeat.id)) ?? gySeat
        putPermanentCardOntoBattlefield(ctx.seats, ctx.turnState, ownerSeat, card, ctx.events, 'graveyard')
      }
      index += 1
      continue
    }
    return {
      decision: {
        type: 'chooseObjects',
        chooserSeatId: you.id,
        prompt: `Glyph of Reincarnation: Choose a creature card from Player ${gySeat.id}'s graveyard to put onto the battlefield.`,
        min: 1,
        max: 1,
        options: candidates,
      },
      state: { gySeatQueue, index },
    }
  }
  return undefined
}

// #47 Spellweaver Volute: bind the graveyard card currently enchanted by this Aura.
export const bindEnchantedGraveyardCard = defineOp({
  op: 'bindEnchantedGraveyardCard',
  fields: {
    bind: BINDING_NAME,
  },
  execute(ctx, step) {
    ctx.bindings[step.bind] = []
    const source = findBattlefieldCard(ctx.seats, ctx.stackObject?.sourceCardId)?.card
    const targetId = source?.attachedToGraveyardCardId
    if (typeof targetId !== 'string') return undefined
    for (const seat of ctx.seats) {
      const card = (seat.graveyardCards ?? []).find((c) => c.id === targetId)
      if (card) {
        ctx.bindings[step.bind] = [{ cardId: card.id, seatId: seat.id }]
        return undefined
      }
    }
    return undefined
  },
  describe: () => 'bind enchanted graveyard card',
})

// #63 Diluvian Primordial / #70 Geth's Summons: bind targeted graveyard cards
// as { cardId, seatId } entries so offerCast / returnCreatureFromGraveyard can act on them.
export const bindTargetGraveyardCards = defineOp({
  op: 'bindTargetGraveyardCards',
  fields: {
    bind: BINDING_NAME,
    slot: optional(string({ maxLength: 64 })),
  },
  execute(ctx, step) {
    const slotKey = step.slot ?? 'targetCardIds'
    const rawFromInstruction = ctx.legacyInstruction?.[slotKey] ?? ctx.stackObject?.[slotKey]
    const rawIds = Array.isArray(rawFromInstruction)
      ? rawFromInstruction
      : typeof rawFromInstruction === 'string'
        ? [rawFromInstruction]
        : typeof ctx.legacyInstruction?.targetCardId === 'string' && !step.slot
          ? [ctx.legacyInstruction.targetCardId]
          : []
    const entries = []
    for (const cardId of rawIds) {
      if (typeof cardId !== 'string') continue
      for (const seat of ctx.seats) {
        const card = (seat.graveyardCards ?? []).find((c) => c.id === cardId)
        if (card) {
          entries.push({ cardId: card.id, seatId: seat.id })
          break
        }
      }
    }
    ctx.bindings[step.bind] = entries
    return undefined
  },
  describe: () => 'bind targeted graveyard cards',
})

// ---------------------------------------------------------------------------
// 16. Eerie Ultimatum (#27): Return any number of permanent cards with
//     different names from your graveyard to the battlefield.
// ---------------------------------------------------------------------------
const p64eEerieUltimatum = defineOp({
  op: 'p64eEerieUltimatum',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const seat = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!seat) return undefined
    const perms = (seat.graveyardCards ?? []).filter(isPermanentCard)
    if (!resume?.state) {
      if (perms.length === 0) return undefined
      return {
        decision: {
          type: 'chooseObjects',
          chooserSeatId: seat.id,
          prompt: 'Eerie Ultimatum: choose any number of permanent cards with different names from your graveyard.',
          min: 0,
          max: perms.length,
          differentNames: true,
          options: perms.map((c) => ({ id: c.id, name: String(c.name ?? 'Card').slice(0, 200), seatId: seat.id })),
        },
        state: { asked: true },
      }
    }
    const pickedIds = resume.answer?.selectedValues ?? resume.answer?.cardIds ?? []
    const seenNames = new Set()
    const toReturn = []
    for (const id of pickedIds) {
      const c = (seat.graveyardCards ?? []).find((x) => x.id === id && isPermanentCard(x))
      if (!c) continue
      const norm = String(c.name ?? '').toLocaleLowerCase('en')
      if (seenNames.has(norm)) continue
      seenNames.add(norm)
      toReturn.push(c)
    }
    for (const c of toReturn) {
      const removed = removeFromGraveyard(seat, c.id)
      if (removed && !putOntoBattlefieldClean(ctx, removed, seat, 'graveyard')) {
        returnCardToGraveyardUnmoved(seat, removed)
      }
    }
    return undefined
  },
  describe: () => 'return any number of differently-named permanent cards from graveyard',
})

// ---------------------------------------------------------------------------
// 14. Harness Infinity (#21): Exchange your hand and graveyard. Exile this.
// ---------------------------------------------------------------------------
const p64eHarnessInfinity = defineOp({
  op: 'p64eHarnessInfinity',
  fields: {},
  execute(ctx) {
    const seat = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!seat) return undefined
    const oldHand = seat.handCards.splice(0)
    seat.handCount = 0
    const oldGy = seat.graveyardCards.splice(0)
    seat.graveyardCount = 0
    for (const c of oldGy) {
      seat.handCards.push(c)
    }
    seat.handCount = seat.handCards.length
    if (oldHand.length > 0) {
      putCardsIntoGraveyard(seat, oldHand, { from: 'hand', seats: ctx.seats, turnState: ctx.turnState })
    }
    if (ctx.stackObject && ctx.stackObject.kind === 'spell' && ctx.stackObject.spellCopy !== true) {
      ctx.stackObject.exileAsResolves = {}
    }
    return undefined
  },
  describe: () => 'exchange hand and graveyard',
})

// ---------------------------------------------------------------------------
// 19. Oath of Lim-Dûl (#37): For each 1 life lost, sacrifice a permanent other
//     than this enchantment unless you discard a card.
// ---------------------------------------------------------------------------
const p64eOathOfLimDul = defineOp({
  op: 'p64eOathOfLimDul',
  decides: true,
  fields: { amount: QUANTITY },
  execute(ctx, step, resume = {}) {
    const seat = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!seat) return undefined
    const state = resume?.state ?? {
      remaining: Math.max(0, Math.min(50, evaluateQuantity(ctx, step.amount))),
      phase: 'next',
    }
    if (resume?.state) {
      if (state.phase === 'chooseAction') {
        const action = resume.answer?.value ?? resume.answer?.selectedValues?.[0]
        if (action === 'discard' && (seat.handCards ?? []).length > 0) {
          return {
            decision: {
              type: 'chooseObjects',
              chooserSeatId: seat.id,
              prompt: 'Oath of Lim-Dûl: choose a card to discard.',
              min: 1,
              max: 1,
              options: seat.handCards.map((c) => ({ id: c.id, name: String(c.name ?? 'Card').slice(0, 200), seatId: c.ownerSeatId ?? ctx.stackObject.controllerSeatId ?? 1 })),
            },
            state: { remaining: state.remaining, phase: 'discard' },
          }
        }
        const otherPerms = (seat.battlefieldCards ?? []).filter((p) =>
          p.id !== ctx.stackObject.sourceCardId && canSacrificePermanentForRules(ctx.seats, p.id))
        if (otherPerms.length > 0) {
          return {
            decision: {
              type: 'chooseObjects',
              chooserSeatId: seat.id,
              prompt: 'Oath of Lim-Dûl: choose a permanent other than Oath of Lim-Dûl to sacrifice.',
              min: 1,
              max: 1,
              options: otherPerms.map((p) => ({ id: p.id, name: String(p.name ?? 'Card').slice(0, 200), seatId: p.ownerSeatId ?? ctx.stackObject.controllerSeatId ?? 1 })),
            },
            state: { remaining: state.remaining, phase: 'sacrifice' },
          }
        }
        state.remaining -= 1
      } else if (state.phase === 'discard') {
        const id = resume.answer?.selectedValues?.[0] ?? resume.answer?.cardIds?.[0]
        const idx = (seat.handCards ?? []).findIndex((c) => c.id === id)
        if (idx >= 0) {
          const [card] = seat.handCards.splice(idx, 1)
          seat.handCount = seat.handCards.length
          putCardIntoGraveyard(seat, card, { from: 'hand', seats: ctx.seats, turnState: ctx.turnState })
          ctx.events.push({ type: 'card-discarded', seatId: seat.id, cardId: card.id, cardName: card.name, sourceControllerSeatId: seat.id })
        }
        state.remaining -= 1
      } else if (state.phase === 'sacrifice') {
        const id = resume.answer?.selectedValues?.[0] ?? resume.answer?.cardIds?.[0]
        if (id && id !== ctx.stackObject.sourceCardId) {
          const sac = sacrificePermanentForRules(ctx.seats, ctx.turnState, id)
          if (sac?.event) ctx.events.push(sac.event)
        }
        state.remaining -= 1
      }
    }
    while (state.remaining > 0) {
      const canDiscard = (seat.handCards ?? []).length > 0
      const otherPerms = (seat.battlefieldCards ?? []).filter((p) =>
        p.id !== ctx.stackObject.sourceCardId && canSacrificePermanentForRules(ctx.seats, p.id))
      if (!canDiscard && otherPerms.length === 0) break
      if (canDiscard && otherPerms.length > 0) {
        return {
          decision: {
            type: 'chooseOption',
            chooserSeatId: seat.id,
            prompt: `Oath of Lim-Dûl (${state.remaining} remaining): discard a card or sacrifice another permanent?`,
            options: [
              { value: 'discard', label: 'Discard a card' },
              { value: 'sacrifice', label: 'Sacrifice a permanent' },
            ],
          },
          state: { remaining: state.remaining, phase: 'chooseAction' },
        }
      }
      if (canDiscard) {
        return {
          decision: {
            type: 'chooseObjects',
            chooserSeatId: seat.id,
            prompt: 'Oath of Lim-Dûl: choose a card to discard (or decline to sacrifice nothing).',
            min: 0,
            max: 1,
            options: seat.handCards.map((c) => ({ id: c.id, name: String(c.name ?? 'Card').slice(0, 200), seatId: c.ownerSeatId ?? ctx.stackObject.controllerSeatId ?? 1 })),
          },
          state: { remaining: state.remaining, phase: 'discard' },
        }
      }
      return {
        decision: {
          type: 'chooseObjects',
          chooserSeatId: seat.id,
          prompt: 'Oath of Lim-Dûl: choose a permanent other than Oath of Lim-Dûl to sacrifice.',
          min: 1,
          max: 1,
          options: otherPerms.map((p) => ({ id: p.id, name: String(p.name ?? 'Card').slice(0, 200), seatId: p.ownerSeatId ?? ctx.stackObject.controllerSeatId ?? 1 })),
        },
        state: { remaining: state.remaining, phase: 'sacrifice' },
      }
    }
    return undefined
  },
  describe: () => 'Oath of Lim-Dûl repeat sacrifice-unless-discard',
})

// ---------------------------------------------------------------------------
// 9. Rakdos Augermage (#15): Reveal your hand, discard a card of target
//    opponent's choice; then target opponent reveals hand, discards a card of your choice.
// ---------------------------------------------------------------------------
const p64eRakdosAugermage = defineOp({
  op: 'p64eRakdosAugermage',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    const opp = ctx.seats.find((s) => s.id === slotSeatId(ctx) && !s.isEliminated)
    if (!controller || !opp) return undefined
    const phase = resume?.state?.phase ?? 'start'
    if (phase === 'start') {
      if ((controller.handCards ?? []).length > 0) {
        return {
          decision: {
            type: 'chooseObjects',
            chooserSeatId: opp.id,
            prompt: `Rakdos Augermage: choose a card from Seat ${controller.id}'s hand for them to discard.`,
            min: 1,
            max: 1,
            options: controller.handCards.map((c) => ({ id: c.id, name: String(c.name ?? 'Card').slice(0, 200), seatId: c.ownerSeatId ?? ctx.stackObject.controllerSeatId ?? 1 })),
          },
          state: { phase: 'oppChoseControllerCard' },
        }
      }
      if ((opp.handCards ?? []).length > 0) {
        return {
          decision: {
            type: 'chooseObjects',
            chooserSeatId: controller.id,
            prompt: `Rakdos Augermage: choose a card from Seat ${opp.id}'s hand for them to discard.`,
            min: 1,
            max: 1,
            options: opp.handCards.map((c) => ({ id: c.id, name: String(c.name ?? 'Card').slice(0, 200), seatId: c.ownerSeatId ?? ctx.stackObject.controllerSeatId ?? 1 })),
          },
          state: { phase: 'controllerChoseOppCard' },
        }
      }
      return undefined
    }
    if (phase === 'oppChoseControllerCard') {
      const pickedId = resume.answer?.selectedValues?.[0] ?? resume.answer?.cardIds?.[0] ?? resume.answer?.value
      const idx = (controller.handCards ?? []).findIndex((c) => c.id === pickedId)
      if (idx >= 0) {
        const [card] = controller.handCards.splice(idx, 1)
        controller.handCount = controller.handCards.length
        putCardIntoGraveyard(controller, card, { from: 'hand', seats: ctx.seats, turnState: ctx.turnState })
        ctx.events.push({
          type: 'card-discarded',
          seatId: controller.id,
          cardId: card.id,
          cardName: card.name,
          causedByOpponent: false,
          sourceControllerSeatId: controller.id,
        })
      }
      if ((opp.handCards ?? []).length > 0) {
        return {
          decision: {
            type: 'chooseObjects',
            chooserSeatId: controller.id,
            prompt: `Rakdos Augermage: choose a card from Seat ${opp.id}'s hand for them to discard.`,
            min: 1,
            max: 1,
            options: opp.handCards.map((c) => ({ id: c.id, name: String(c.name ?? 'Card').slice(0, 200), seatId: c.ownerSeatId ?? ctx.stackObject.controllerSeatId ?? 1 })),
          },
          state: { phase: 'controllerChoseOppCard' },
        }
      }
      return undefined
    }
    if (phase === 'controllerChoseOppCard') {
      const pickedId = resume.answer?.selectedValues?.[0] ?? resume.answer?.cardIds?.[0] ?? resume.answer?.value
      const idx = (opp.handCards ?? []).findIndex((c) => c.id === pickedId)
      if (idx >= 0) {
        const [card] = opp.handCards.splice(idx, 1)
        opp.handCount = opp.handCards.length
        putCardIntoGraveyard(opp, card, { from: 'hand', seats: ctx.seats, turnState: ctx.turnState })
        ctx.events.push({
          type: 'card-discarded',
          seatId: opp.id,
          cardId: card.id,
          cardName: card.name,
          causedByOpponent: controller.id !== opp.id,
          sourceControllerSeatId: controller.id,
        })
      }
    }
    return undefined
  },
  describe: () => 'Rakdos Augermage mutual chosen discard',
})

const p64eReturnCardFromGraveyardUnderYourControl = defineOp({
  op: 'p64eReturnCardFromGraveyardUnderYourControl',
  fields: { cardId: string({ maxLength: 80 }) },
  execute(ctx, step) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller) return undefined
    for (const s of ctx.seats) {
      const card = removeFromGraveyard(s, step.cardId)
      if (card) {
        if (!putOntoBattlefieldClean(ctx, card, controller, 'graveyard')) {
          returnCardToGraveyardUnmoved(s, card)
        }
        break
      }
    }
    return undefined
  },
  describe: () => 'return specific graveyard card to battlefield under your control',
})

// ---------------------------------------------------------------------------
// 26. Shaman's Trance (#50): Other players can't play lands or cast spells from
//     their graveyards this turn; you may play lands and cast spells from other
//     players' graveyards this turn as though in your graveyard.
// ---------------------------------------------------------------------------
const p64eShamansTrance = defineOp({
  op: 'p64eShamansTrance',
  fields: {},
  execute(ctx) {
    const controllerId = ctx.stackObject.controllerSeatId
    addPlayerEffect(ctx.turnState, {
      kind: 'shamansTrancePlayOtherGraveyards',
      seatId: controllerId,
      turnNumber: ctx.turnState.turnNumber,
      sourceCardId: ctx.stackObject.sourceCardId,
    })
    for (const seat of ctx.seats) {
      if (seat.isEliminated || seat.id === controllerId) continue
      addPlayerEffect(ctx.turnState, {
        kind: 'shamansTranceBlockOwnGraveyard',
        seatId: seat.id,
        turnNumber: ctx.turnState.turnNumber,
        sourceCardId: ctx.stackObject.sourceCardId,
      })
    }
    return undefined
  },
  describe: () => "Shaman's Trance graveyard permissions and locks this turn",
})

const p64fReturnTargetGraveyardCardsToHand = defineAdaptedOp({
  op: 'p64fReturnTargetGraveyardCardsToHand',
  fields: {},
  execute(ctx) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller) return undefined
    const ids = (ctx.stackObject.targets ?? []).map((t) => t?.cardId).filter((id) => typeof id === 'string')
    controller.handCards ??= []
    for (const cid of ids) {
      const idx = (controller.graveyardCards ?? []).findIndex((c) => c.id === cid)
      if (idx === -1) continue
      const [card] = controller.graveyardCards.splice(idx, 1)
      controller.handCards.push(card)
      ctx.events.push({ type: 'card-returned-from-graveyard', cardId: card.id, seatId: controller.id, destination: 'hand' })
    }
    controller.graveyardCount = (controller.graveyardCards ?? []).length
    controller.handCount = controller.handCards.length
    return undefined
  },
  describe: () => 'return targeted graveyard cards to their owner hand',
})

// ============================================================================
// #76 Glyph of Reincarnation: Destroy all creatures that were blocked by target
//     Wall this turn. They can't be regenerated. For each creature that died
//     this way, put a creature card from the graveyard of the player who
//     controlled that creature the last time it became blocked by that Wall
//     onto the battlefield under its owner's control.
// ============================================================================
const p65aGlyphOfReincarnation = defineOp({
  op: 'p65aGlyphOfReincarnation',
  decides: true,
  fields: { wallCardId: string({ maxLength: 64 }) },
  execute(ctx, step, resume = {}) {
    const you = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!you) return undefined

    if (resume?.state) {
      const { gySeatQueue, index } = resume.state
      const pickedId = resume.answer?.cardIds?.[0] ?? resume.answer?.selectedCardIds?.[0] ?? resume.answer?.value
      const targetGySeatId = gySeatQueue[index]
      const gySeat = ctx.seats.find((s) => s.id === targetGySeatId)
      if (gySeat && typeof pickedId === 'string') {
        const gIdx = (gySeat.graveyardCards ?? []).findIndex((c) => c.id === pickedId)
        if (gIdx >= 0) {
          const [card] = gySeat.graveyardCards.splice(gIdx, 1)
          gySeat.graveyardCount = gySeat.graveyardCards.length
          const ownerSeat = ctx.seats.find((s) => s.id === (card.ownerSeatId ?? gySeat.id)) ?? gySeat
          putPermanentCardOntoBattlefield(ctx.seats, ctx.turnState, ownerSeat, card, ctx.events, 'graveyard')
        }
      }
      return askNextGlyphReturn(ctx, you, gySeatQueue, index + 1)
    }

    const wallId = step.wallCardId === 'targetCard' ? ctx.stackObject.targetCardId : step.wallCardId
    const blocked = getCreaturesBlockedByCardThisTurn(ctx.turnState, wallId)
    if (blocked.length === 0) return undefined

    const gySeatQueue = []
    for (const rec of blocked) {
      const live = findBattlefieldCard(ctx.seats, rec.attackerCardId)
      if (!live) continue
      if (rec.attackerExits !== undefined && (live.card.battlefieldExits ?? 0) !== rec.attackerExits) continue
      const evStart = ctx.events.length
      destroyForRules(ctx.seats, ctx.turnState, live, {
        cantBeRegenerated: true,
        destroyerSeatId: you.id,
        bySpellOrAbility: true,
      }, ctx.events)
      const died = ctx.events.slice(evStart).some((e) => e?.type === 'creature-died' && e.cardId === rec.attackerCardId)
      if (died) {
        gySeatQueue.push(rec.attackerControllerSeatId)
      }
    }
    if (gySeatQueue.length === 0) return undefined
    return askNextGlyphReturn(ctx, you, gySeatQueue, 0)
  },
})

// ============================================================================
// #84 Shadow of the Grave: Return to your hand all cards in your graveyard
//     that you cycled or discarded this turn.
// ============================================================================
const p65aReturnDiscardedThisTurn = defineOp({
  op: 'p65aReturnDiscardedThisTurn',
  fields: {},
  execute(ctx) {
    const seat = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!seat) return undefined
    const ids = new Set(getDiscardedOrCycledCardIdsThisTurn(ctx.turnState, seat.id))
    if (ids.size === 0) return undefined
    const matching = (seat.graveyardCards ?? []).filter((c) => ids.has(c.id))
    for (const card of matching) {
      const idx = seat.graveyardCards.indexOf(card)
      if (idx < 0) continue
      seat.graveyardCards.splice(idx, 1)
      seat.graveyardCount = seat.graveyardCards.length
      seat.handCards ??= []
      seat.handCards.push(card)
      seat.handCount = seat.handCards.length
      ctx.events.push({ type: 'card-moved', seatId: seat.id, cardId: card.id, cardName: card.name, from: 'graveyard', to: 'hand' })
    }
    return undefined
  },
})

// ============================================================================
// #44 Spirit-Sister's Call: Choose target permanent card in your graveyard.
//     You may sacrifice a permanent that shares a card type with the chosen card.
//     If you do, return the chosen card from your graveyard to the battlefield
//     and it gains "If this permanent would leave the battlefield, exile it
//     instead of putting it anywhere else."
// ============================================================================
const p65aSpiritSistersCall = defineOp({
  op: 'p65aSpiritSistersCall',
  decides: true,
  fields: { card: string({ maxLength: 64 }) },
  execute(ctx, step, resume = {}) {
    const seat = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!seat) return undefined
    const gyCardId = step.card === 'targetCard' ? ctx.stackObject.targetCardId : step.card
    const gyCard = (seat.graveyardCards ?? []).find((c) => c.id === gyCardId)
    if (!gyCard) return undefined

    if (resume?.state) {
      const pickedId = resume.answer?.cardIds?.[0] ?? resume.answer?.selectedCardIds?.[0] ?? resume.answer?.value
      if (!pickedId) return undefined
      const toSac = findBattlefieldCard(ctx.seats, pickedId)
      if (!toSac || toSac.seat.id !== seat.id || !canSacrificePermanentForRules(ctx.seats, toSac.card.id, ctx.turnState)) {
        return undefined
      }
      const sacRes = sacrificePermanentForRules(ctx.seats, ctx.turnState, toSac.card.id)
      if (sacRes?.event) ctx.events.push(sacRes.event); else if (sacRes?.events) ctx.events.push(...sacRes.events)

      // Return chosen graveyard card to battlefield and mark leave-battlefield-exile.
      const gIdx = (seat.graveyardCards ?? []).findIndex((c) => c.id === gyCardId)
      if (gIdx < 0) return undefined
      const [returned] = seat.graveyardCards.splice(gIdx, 1)
      seat.graveyardCount = seat.graveyardCards.length
      putPermanentCardOntoBattlefield(ctx.seats, ctx.turnState, seat, returned, ctx.events, 'graveyard')
      const entered = findBattlefieldCard(ctx.seats, returned.id)
      if (entered) {
        entered.card.leaveBattlefieldExileExits = entered.card.battlefieldExits ?? 0
        entered.card.leaveBattlefieldExile = true
      }
      return undefined
    }

    const gyTypes = extractCardTypes(gyCard.type_line)
    const candidates = (seat.battlefieldCards ?? [])
      .filter((perm) => {
        if (!canSacrificePermanentForRules(ctx.seats, perm.id, ctx.turnState)) return false
        const chars = deriveCardCharacteristics(perm, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
        const pTypes = extractCardTypes(chars?.typeLine ?? perm.type_line)
        for (const t of pTypes) if (gyTypes.has(t)) return true
        return false
      })
      .map((perm) => ({ id: perm.id, name: perm.name, seatId: seat.id }))

    if (candidates.length === 0) return undefined
    return {
      decision: {
        type: 'chooseObjects',
        chooserSeatId: seat.id,
        prompt: `Spirit-Sister's Call: You may sacrifice a permanent sharing a card type with ${gyCard.name}.`,
        min: 0,
        max: 1,
        options: candidates,
      },
      state: { gyCardId },
    }
  },
})

// ============================================================================
// 29. p65cGhostlyDancersEtb — Ghostly Dancers: return an enchantment card from
//     your graveyard to your hand OR unlock a locked door of a Room you control
// ============================================================================
const p65cGhostlyDancersEtb = defineOp({
  op: 'p65cGhostlyDancersEtb',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller) return undefined
    const gyEnchantments = (controller.graveyardCards ?? []).filter((c) =>
      /\bEnchantment\b/i.test(String(c.type_line ?? '').split('//', 1)[0].split(/\s+[—-]\s+/, 1)[0]))
    const lockedDoors = []
    for (const perm of controller.battlefieldCards ?? []) {
      if (!isRoomCard(perm)) continue
      const faces = getRoomDoorFaces(perm)
      const unlocked = getUnlockedRoomDoors(perm)
      for (let d = 0; d < faces.length; d += 1) {
        if (!unlocked.includes(d)) lockedDoors.push({ card: perm, door: d, label: `${perm.name} (${faces[d]?.name ?? `Door ${d + 1}`})` })
      }
    }
    if (!resume.state) {
      const options = [
        ...gyEnchantments.map((c) => ({ value: `gy:${c.id}`, label: `Return ${c.name} from graveyard to hand` })),
        ...lockedDoors.map((ld) => ({ value: `room:${ld.card.id}:${ld.door}`, label: `Unlock ${ld.label}` })),
      ]
      if (options.length === 0) return undefined
      return {
        decision: {
          type: 'chooseOption',
          chooserSeatId: controller.id,
          prompt: 'Ghostly Dancers: return an enchantment card from your graveyard to your hand or unlock a locked door of a Room you control.',
          options,
        },
        state: { waiting: true },
      }
    }
    const val = resume.answer?.value
    if (typeof val !== 'string') return undefined
    if (val.startsWith('gy:')) {
      const cid = val.slice(3)
      const card = gyEnchantments.find((c) => c.id === cid)
      if (card) {
        moveCardToHand(ctx.seats, { id: card.id, sourceZone: 'graveyard', sourceSeatId: controller.id, targetSeatId: controller.id })
        ctx.events.push({ type: 'card-returned-from-graveyard', seatId: controller.id, cardId: card.id, cardName: card.name, destination: 'hand' })
      }
    } else if (val.startsWith('room:')) {
      const [, cid, doorStr] = val.split(':')
      const door = Number(doorStr)
      const entry = lockedDoors.find((ld) => ld.card.id === cid && ld.door === door)
      if (entry && setRoomDoorUnlocked(entry.card, door, true)) {
        ctx.events.push({ type: 'room-door-unlocked', cardId: entry.card.id, seatId: controller.id, doorIndex: door })
      }
    }
    return undefined
  },
  describe: () => 'return an enchantment card from graveyard to hand or unlock a locked Room door',
})

// ============================================================================
// #15 Goblin Welder:
//     Choose target artifact a player controls and target artifact card in that
//     player's graveyard. If both targets are still legal as this ability resolves,
//     that player simultaneously sacrifices the artifact and returns the artifact
//     card to the battlefield.
// ============================================================================
const p65eGoblinWelder = defineOp({
  op: 'p65eGoblinWelder',
  fields: { battlefieldCard: string({ maxLength: 80 }), graveyardCard: string({ maxLength: 80 }) },
  execute(ctx, step) {
    const bfEntry = findBattlefieldCard(ctx.seats, step.battlefieldCard)
    const gyEntry = findGraveyardCard(ctx.seats, step.graveyardCard)
    if (!bfEntry || !gyEntry) return undefined
    if (bfEntry.seat.id !== gyEntry.seat.id) return undefined
    const bfChars = deriveCardCharacteristics(bfEntry.card, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
    if (!/\bArtifact\b/i.test(bfChars.typeLine ?? '')) return undefined
    if (!/\bArtifact\b/i.test(typeHead(gyEntry.card))) return undefined
    if (!canSacrificePermanentForRules(ctx.seats, bfEntry.card.id, ctx.turnState)) return undefined

    const playerSeat = bfEntry.seat
    // Remove graveyard card before sacrificing so the sacrifice doesn't disturb indices,
    // then sacrifice and enter simultaneously.
    const [returningCard] = playerSeat.graveyardCards.splice(gyEntry.index, 1)
    syncCounts(playerSeat)
    const sacRes = sacrificePermanentForRules(ctx.seats, ctx.turnState, bfEntry.card.id)
    if (sacRes?.event) ctx.events.push(sacRes.event); else if (sacRes?.events) ctx.events.push(...sacRes.events)
    putPermanentCardOntoBattlefield(ctx.seats, ctx.turnState, playerSeat, returningCard, ctx.events, 'graveyard')
    return undefined
  },
  describe: () => 'simultaneously sacrifice target artifact and return target graveyard artifact',
})

const p65eRescueReturnCards = defineOp({
  op: 'p65eRescueReturnCards',
  fields: { cardIdsCsv: string({ maxLength: 400 }) },
  execute(ctx, step) {
    const you = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!you) return undefined
    const ids = step.cardIdsCsv.split(',').filter(Boolean)
    for (const id of ids) {
      const found = findGraveyardCard(ctx.seats, id)
      if (!found) continue
      const [card] = found.seat.graveyardCards.splice(found.index, 1)
      syncCounts(found.seat)
      putPermanentCardOntoBattlefield(ctx.seats, ctx.turnState, you, card, ctx.events, 'graveyard')
    }
    return undefined
  },
  describe: () => 'return rescued creature cards from graveyard to battlefield',
})

export const ZONES_GRAVEYARD_OPS = [
  bindEnchantedGraveyardCard,
  bindTargetGraveyardCards,
  p64eEerieUltimatum,
  p64eHarnessInfinity,
  p64eOathOfLimDul,
  p64eRakdosAugermage,
  p64eReturnCardFromGraveyardUnderYourControl,
  p64eShamansTrance,
  p64fReturnTargetGraveyardCardsToHand,
  p65aGlyphOfReincarnation,
  p65aReturnDiscardedThisTurn,
  p65aSpiritSistersCall,
  p65cGhostlyDancersEtb,
  p65eGoblinWelder,
  p65eRescueReturnCards,
]
