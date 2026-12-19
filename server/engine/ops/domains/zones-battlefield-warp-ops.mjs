// Comprehensive Rules domain effect operations: zones-battlefield.

import { findBattlefieldCard } from '../../../rules-characteristics.mjs'
import { putPermanentCardOntoBattlefield } from '../../../rules-permanents.mjs'
import { clearCardAttachments, countBattlefieldExit } from '../../../rules-state.mjs'
import { shuffleLibraryForEffect } from '../../../table/library-actions.mjs'
import { BINDING_NAME, liveSourceEntry } from '../../refs.mjs'
import { literal } from '../../schema.mjs'
import { defineOp } from '../define.mjs'
import { readFirstCardId } from './op-context-helpers.mjs'
import { cleanCardForLibrary } from './op-zone-helpers.mjs'

// ---------------------------------------------------------------------------
// 9. Scheming Fence / Koh: store chosen card id on source permanent
// ---------------------------------------------------------------------------
export const setSourceChosenCard = defineOp({
  op: 'setSourceChosenCard',
  fields: {
    field: literal('schemingFence', 'koh'),
    cardFrom: BINDING_NAME,
  },
  execute(ctx, step) {
    let live = liveSourceEntry(ctx)
    if (!live && ctx.stackObject?.controllerSeatId !== undefined) {
      const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId)
      const pending = (controller?.battlefieldCards ?? []).find((c) => c.entryProgramPending === true)
      if (pending) live = { seat: controller, card: pending }
    }
    const targetHolder = live?.card ?? ctx.stackObject?.cardSnapshot
    if (!targetHolder) return undefined
    const cardId = readFirstCardId(ctx, step.cardFrom)
    if (!cardId) return undefined
    if (step.field === 'schemingFence') {
      const target = findBattlefieldCard(ctx.seats, cardId)
      if (!target) return undefined
      targetHolder.schemingFenceChosenCardId = target.card.id
      targetHolder.schemingFenceChosenExits = target.card.battlefieldExits ?? 0
    } else if (step.field === 'koh') {
      targetHolder.kohChosenExiledCardId = cardId
    }
    return undefined
  },
  describe: () => 'record chosen linked card on source permanent',
})

// #10 Warp World: Each player shuffles all permanents they own into library, reveals that many,
// puts all artifact/creature/land cards onto BF simultaneously, then enchantments onto BF simultaneously, rest on bottom.
export const warpWorldResolve = defineOp({
  op: 'warpWorldResolve',
  fields: {},
  execute(ctx) {
    const activeSeats = ctx.seats.filter((s) => !s.isEliminated)
    const ownedCounts = new Map(activeSeats.map((s) => [s.id, 0]))
    for (const controller of activeSeats) {
      const bf = controller.battlefieldCards ?? []
      for (let i = bf.length - 1; i >= 0; i -= 1) {
        const card = bf[i]
        const ownerSeatId = Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : controller.id
        const owner = ctx.seats.find((s) => s.id === ownerSeatId && !s.isEliminated) ?? controller
        clearCardAttachments(ctx.seats, card.id)
        countBattlefieldExit(card)
        bf.splice(i, 1)
        controller.battlefieldCount = bf.length
        ownedCounts.set(owner.id, (ownedCounts.get(owner.id) ?? 0) + 1)
        if (card.isToken !== true) {
          owner.mainDeck ??= []
          owner.mainDeck.push(cleanCardForLibrary(card))
          owner.deckCount = owner.mainDeck.length
        }
        ctx.events.push({
          type: 'permanent-left-battlefield',
          cardId: card.id,
          seatId: controller.id,
          ownerSeatId: owner.id,
          cardName: card.name,
          destination: 'library',
        })
      }
    }
    const revealedBySeat = new Map()
    for (const seat of activeSeats) {
      const n = ownedCounts.get(seat.id) ?? 0
      if (n > 0) shuffleLibraryForEffect(seat, ctx.events)
      seat.mainDeck ??= []
      const take = Math.min(n, seat.mainDeck.length)
      const revealed = take > 0 ? seat.mainDeck.splice(seat.mainDeck.length - take, take).reverse() : []
      seat.deckCount = seat.mainDeck.length
      if (revealed.length > 0) {
        ctx.events.push({
          type: 'cards-revealed',
          seatId: seat.id,
          cardIds: revealed.map((c) => c.id),
          cardNames: revealed.map((c) => c.name),
        })
      }
      revealedBySeat.set(seat.id, revealed)
    }
    // Stage 1: Artifact, Creature, and Land cards enter simultaneously.
    const stage1 = []
    const stage2 = []
    const stage3 = []
    for (const seat of activeSeats) {
      for (const card of revealedBySeat.get(seat.id) ?? []) {
        const frontTypes = (card.type_line ?? '').split('//', 1)[0]
        if (/\b(Artifact|Creature|Land)\b/i.test(frontTypes)) stage1.push({ seat, card })
        else if (/\bEnchantment\b/i.test(frontTypes)) stage2.push({ seat, card })
        else stage3.push({ seat, card })
      }
    }
    const placeStage = (items) => {
      const ids = items.map(({ card }) => card.id)
      for (const { seat, card } of items) {
        card.ownerSeatId = seat.id
        const beforeLen = ctx.events.length
        const placed = putPermanentCardOntoBattlefield(ctx.seats, ctx.turnState, seat, card, ctx.events, 'library')
        if (!placed.ok || !placed.entered) continue
        const ev = ctx.events.slice(beforeLen).find((e) => e?.type === 'permanent-entered' && e.cardId === card.id)
        if (ev) {
          ev.wasCast = false
          ev.enteredFromZone = 'library'
          ev.enteredFromSeatId = seat.id
          if (ids.length > 1) {
            Object.defineProperty(ev, 'enteredWith', { value: ids.filter((id) => id !== card.id), enumerable: false, configurable: true })
          }
        }
      }
    }
    placeStage(stage1)
    placeStage(stage2)
    // Stage 3: Remaining cards go on the bottom of their owners' libraries.
    for (const { seat, card } of stage3) {
      seat.mainDeck ??= []
      seat.mainDeck.unshift(card)
      seat.deckCount = seat.mainDeck.length
    }
    return undefined
  },
  describe: () => 'resolve Warp World',
})

export const ZONES_BATTLEFIELD_WARP_OPS = [
  setSourceChosenCard,
  warpWorldResolve,
]
