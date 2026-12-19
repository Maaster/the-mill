// Comprehensive Rules domain effect operations: layers-pt-type-color.

import { deriveCardCharacteristics, findBattlefieldCard, isCreature } from '../../../rules-characteristics.mjs'
import { putPermanentCardOntoBattlefield } from '../../../rules-permanents.mjs'
import { adjustPermanentCounterForRules, exilePermanentForRules } from '../../../rules-state.mjs'
import { putCardIntoGraveyard } from '../../../rules-state/graveyard-moves.mjs'
import { addPlayerEffect } from '../../../rules-state/player-effects.mjs'
import { moveCardToExile } from '../../../table/card-movement.mjs'
import { getDimensionalBreachPoolById, registerDimensionalBreachPool } from '../../domains/zone-statics-and-locks.mjs'
import { BINDING_NAME, liveSourceEntry, PLAYER_REF, resolvePlayer } from '../../refs.mjs'
import { boolean, literal, optional, string } from '../../schema.mjs'
import { defineOp } from '../define.mjs'
import {
  getCardTypesFromLine,
  isPermanentTypeLine,
  readBoundCardIds,
  selectedIdsFromAnswer,
  targetCardIdsOf,
  typeHead,
} from './op-context-helpers.mjs'
import { addP65eCounter, findExileCard, putCardInExile, syncCounts } from './op-zone-helpers.mjs'

function creatureSubtypesOf(typeLine) {
  const parts = String(typeLine ?? '').split(/\s+[—-]\s+/, 2)
  if (parts.length < 2) return []
  return parts[1].trim().split(/\s+/).filter(Boolean)
}

// ---------------------------------------------------------------------------
// 55. Winter, Cynical Opportunist (#86): exile any number of GY cards with 4+ card types among them -> put permanent with finality counter
// ---------------------------------------------------------------------------
const p65dWinterEndStep = defineOp({
  op: 'p65dWinterEndStep',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller) return undefined
    const gy = controller.graveyardCards ?? []
    const allTypes = new Set()
    for (const c of gy) for (const t of getCardTypesFromLine(c.type_line)) allTypes.add(t)
    const st = resume.state ? structuredClone(resume.state) : { phase: 'exile', exiledIds: [] }

    if (!resume.state) {
      if (allTypes.size < 4) return undefined
      return {
        decision: {
          type: 'chooseObjects',
          chooserSeatId: controller.id,
          prompt: 'You may exile any number of cards from your graveyard with four or more card types among them (choose 0 to decline).',
          min: 0,
          max: gy.length,
          options: gy.map((c) => ({ id: c.id, name: `${c.name} (${getCardTypesFromLine(c.type_line).join('/')})`, seatId: controller.id })),
        },
        state: st,
      }
    }

    if (st.phase === 'exile') {
      const pickedIds = Array.isArray(resume.answer?.cardIds) ? resume.answer.cardIds : []
      if (pickedIds.length === 0) return undefined
      const pickedCards = pickedIds.map((id) => gy.find((c) => c.id === id)).filter(Boolean)
      const typeSet = new Set()
      for (const c of pickedCards) for (const t of getCardTypesFromLine(c.type_line)) typeSet.add(t)
      if (typeSet.size < 4) return undefined
      for (const c of pickedCards) {
        const idx = controller.graveyardCards.findIndex((g) => g.id === c.id)
        if (idx >= 0) {
          controller.graveyardCards.splice(idx, 1)
          putCardInExile(controller, c)
          st.exiledIds.push(c.id)
        }
      }
      controller.graveyardCount = controller.graveyardCards.length
      const perms = pickedCards.filter((c) => isPermanentTypeLine(c.type_line))
      if (perms.length === 0) return undefined
      if (perms.length === 1) {
        const card = perms[0]
        const exIdx = controller.exileCards.findIndex((e) => e.id === card.id)
        if (exIdx >= 0) {
          controller.exileCards.splice(exIdx, 1)
          controller.exileCount = controller.exileCards.length
          putPermanentCardOntoBattlefield(ctx.seats, ctx.turnState, controller, card, ctx.events, 'exile')
          const placed = findBattlefieldCard(ctx.seats, card.id)
          if (placed) adjustPermanentCounterForRules(placed.seat, placed.card, 'finality', 1, ctx.events, ctx.turnState)
        }
        return undefined
      }
      st.phase = 'pickPerm'
      return {
        decision: {
          type: 'chooseOption',
          chooserSeatId: controller.id,
          prompt: 'Choose a permanent card from among the exiled cards to put onto the battlefield with a finality counter.',
          options: perms.map((c) => ({ value: c.id, label: c.name })),
        },
        state: st,
      }
    }

    if (st.phase === 'pickPerm') {
      const val = resume.answer?.value
      if (typeof val === 'string' && st.exiledIds.includes(val)) {
        const exIdx = (controller.exileCards ?? []).findIndex((e) => e.id === val)
        if (exIdx >= 0) {
          const [card] = controller.exileCards.splice(exIdx, 1)
          controller.exileCount = controller.exileCards.length
          putPermanentCardOntoBattlefield(ctx.seats, ctx.turnState, controller, card, ctx.events, 'exile')
          const placed = findBattlefieldCard(ctx.seats, card.id)
          if (placed) adjustPermanentCounterForRules(placed.seat, placed.card, 'finality', 1, ctx.events, ctx.turnState)
        }
      }
    }
    return undefined
  },
  describe: () => 'exile any number of graveyard cards with 4+ card types among them, put a permanent from among them onto BF with finality counter',
})

// ============================================================================
// #68 Dimensional Breach:
//     Exile all permanents. For as long as any of those cards remain exiled,
//     at the beginning of each player's upkeep, that player returns one of the
//     exiled cards they own to the battlefield.
// ============================================================================
const p65eDimensionalBreach = defineOp({
  op: 'p65eDimensionalBreach',
  fields: {},
  execute(ctx) {
    const allPerms = (ctx.seats ?? []).flatMap((s) => (s.battlefieldCards ?? []).filter((c) => c.isPhasedOut !== true).map((c) => ({ seat: s, card: c })))
    const exiledIds = []
    for (const { seat, card } of allPerms) {
      const res = exilePermanentForRules(ctx.seats, ctx.turnState, card.id)
      if (res) {
        ctx.events.push({ type: 'permanent-exiled', seatId: seat.id, cardId: card.id })
        if (card.isToken !== true && findExileCard(ctx.seats, card.id)) {
          exiledIds.push(card.id)
        }
      }
    }
    if (exiledIds.length > 0) {
      registerDimensionalBreachPool(ctx.turnState, exiledIds, 'Dimensional Breach')
    }
    return undefined
  },
  describe: () => 'exile all permanents and register Dimensional Breach upkeep return pool',
})

const p65eDimensionalBreachUpkeep = defineOp({
  op: 'p65eDimensionalBreachUpkeep',
  decides: true,
  fields: { poolId: string({ maxLength: 64 }), player: PLAYER_REF },
  execute(ctx, step, resume = {}) {
    const seat = resolvePlayer(ctx, step.player)
    if (!seat || seat.isEliminated) return undefined
    const pool = getDimensionalBreachPoolById(ctx.turnState, step.poolId)
    if (!pool) return undefined
    const owned = []
    for (const id of pool.cardIds) {
      const found = findExileCard(ctx.seats, id)
      if (!found) continue
      const ownerId = Number.isSafeInteger(found.card.ownerSeatId) ? found.card.ownerSeatId : found.seat.id
      if (ownerId === seat.id) owned.push({ id: found.card.id, name: found.card.name, seatId: seat.id })
    }
    if (owned.length === 0) return undefined
    if (!resume?.state) {
      if (owned.length === 1) {
        const found = findExileCard(ctx.seats, owned[0].id)
        if (found) {
          const [card] = found.seat.exileCards.splice(found.index, 1)
          syncCounts(found.seat)
          putPermanentCardOntoBattlefield(ctx.seats, ctx.turnState, seat, card, ctx.events, 'exile')
        }
        return undefined
      }
      return {
        decision: {
          type: 'chooseObjects',
          chooserSeatId: seat.id,
          prompt: 'Dimensional Breach: Choose one of the exiled cards you own to return to the battlefield.',
          min: 1,
          max: 1,
          options: owned,
        },
        state: { ownedIds: owned.map((o) => o.id) },
      }
    }
    const [pickedId] = selectedIdsFromAnswer(resume.answer)
    const chosenId = resume.state.ownedIds.includes(pickedId) ? pickedId : resume.state.ownedIds[0]
    const found = findExileCard(ctx.seats, chosenId)
    if (found) {
      const [card] = found.seat.exileCards.splice(found.index, 1)
      syncCounts(found.seat)
      putPermanentCardOntoBattlefield(ctx.seats, ctx.turnState, seat, card, ctx.events, 'exile')
    }
    return undefined
  },
  describe: () => 'return one exiled card owned by upkeep player from Dimensional Breach pool',
})

// ============================================================================
// #76 Resplendent Marshal:
//     You may exile another creature card from your graveyard. When you do,
//     put a +1/+1 counter on each creature you control other than this creature
//     that shares a creature type with the exiled card.
// ============================================================================
const p65eResplendentMarshal = defineOp({
  op: 'p65eResplendentMarshal',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const you = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!you) return undefined
    const sourceId = ctx.stackObject.sourceCardId
    const gyCreatures = (you.graveyardCards ?? []).filter((c) => c.id !== sourceId && /\bCreature\b/i.test(typeHead(c)))
    if (!resume?.state) {
      if (gyCreatures.length === 0) return undefined
      return {
        decision: {
          type: 'chooseObjects',
          chooserSeatId: you.id,
          prompt: 'Resplendent Marshal: You may exile another creature card from your graveyard.',
          min: 0,
          max: 1,
          options: gyCreatures.map((c) => ({ id: c.id, name: c.name, seatId: you.id })),
        },
        state: { phase: 'pick' },
      }
    }
    const [pickedId] = selectedIdsFromAnswer(resume.answer)
    if (!pickedId) return undefined
    const card = gyCreatures.find((c) => c.id === pickedId)
    if (!card) return undefined
    const moved = moveCardToExile(ctx.seats, { id: card.id, sourceZone: 'graveyard', sourceSeatId: you.id, targetSeatId: you.id })
    if (!moved.ok) return undefined
    ctx.events.push({ type: 'card-exiled', seatId: you.id, cardId: card.id, fromZone: 'graveyard', from: 'graveyard' })
    const exiledTypes = new Set(creatureSubtypesOf(card.type_line).map((t) => t.toLowerCase()))
    const hasChangeling = (card.keywords ?? []).some((k) => String(k).toLowerCase() === 'changeling')
    for (const perm of you.battlefieldCards ?? []) {
      if (perm.id === sourceId || perm.isPhasedOut === true) continue
      const ch = deriveCardCharacteristics(perm, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
      if (!isCreature(perm, ch)) continue
      const permHasAll = ch.allCreatureTypes === true || (ch.keywords ?? []).some((k) => String(k).toLowerCase() === 'changeling')
      const permSubtypes = creatureSubtypesOf(ch.typeLine).map((t) => t.toLowerCase())
      if (hasChangeling || permHasAll || permSubtypes.some((t) => exiledTypes.has(t))) {
        addP65eCounter(ctx, perm.id, '+1/+1', 1)
      }
    }
    return undefined
  },
  describe: () => 'optionally exile another graveyard creature and buff creatures sharing a creature type',
})

const p65fBindDifferentPlayers = defineOp({
  op: 'p65fBindDifferentPlayers',
  fields: { a: PLAYER_REF, b: PLAYER_REF, bind: BINDING_NAME },
  execute(ctx, step) {
    const pa = resolvePlayer(ctx, step.a)
    const pb = resolvePlayer(ctx, step.b)
    ctx.bindings[step.bind] = { value: (pa && pb && pa.id !== pb.id) ? 1 : 0 }
    return undefined
  },
  describe: () => 'check whether two players are different',
})

// ---------------------------------------------------------------------------
// 21. #69 Bitter Feud: record two chosen players on source
// ---------------------------------------------------------------------------
const p65fSetBitterFeudPlayers = defineOp({
  op: 'p65fSetBitterFeudPlayers',
  fields: {
    firstPlayer: PLAYER_REF,
    secondPlayer: PLAYER_REF,
  },
  execute(ctx, step) {
    const targetCard = liveSourceEntry(ctx)?.card ?? (ctx.stackObject?.kind === 'spell' ? ctx.stackObject.cardSnapshot : null)
    const p1 = resolvePlayer(ctx, step.firstPlayer)
    const p2 = resolvePlayer(ctx, step.secondPlayer)
    if (!targetCard || !p1 || !p2) return undefined
    targetCard.chosenPlayerSeatId = p1.id
    targetCard.secondChosenPlayerSeatId = p2.id
    return undefined
  },
  describe: () => 'record two chosen players on Bitter Feud',
})

// #61 Stromgald Spy: defending player plays with hand revealed while source remains on battlefield; source assigns no combat damage this turn.
export const stromgaldSpyRevealHand = defineOp({
  op: 'stromgaldSpyRevealHand',
  fields: {
    player: PLAYER_REF,
  },
  execute(ctx, step) {
    const seat = resolvePlayer(ctx, step.player)
    const source = findBattlefieldCard(ctx.seats, ctx.stackObject?.sourceCardId)?.card
    if (seat && source) {
      addPlayerEffect(ctx.turnState, {
        kind: 'playWithHandRevealedWhileSourceOnBattlefield',
        seatId: seat.id,
        sourceCardId: source.id,
        sourceBattlefieldExits: source.battlefieldExits ?? 0,
        expires: 'game',
        createdTurnNumber: ctx.turnState.turnNumber,
      })
    }
    if (source) {
      source.assignsNoCombatDamageTurnNumber = ctx.turnState.turnNumber
    }
    return undefined
  },
  describe: () => 'defending player plays with hand revealed while source remains on battlefield',
})

export const LAYERS_BINDINGS_AND_REVEAL_OPS = [
  p65dWinterEndStep,
  p65eDimensionalBreach,
  p65eDimensionalBreachUpkeep,
  p65eResplendentMarshal,
  p65fBindDifferentPlayers,
  p65fSetBitterFeudPlayers,
  stromgaldSpyRevealHand,
]
